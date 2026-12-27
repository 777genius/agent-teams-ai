import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  operations: [] as string[],
  abortNext: false,
  failNextGetKey: null as string | null,
  unavailable: false,
  pauseNextGetKey: null as string | null,
  pauseNextGet: null as Promise<void> | null,
  pauseNextGetStarted: null as (() => void) | null,
  prefixScans: 0,
}));

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => {
    if (database.unavailable) throw new Error('IndexedDB unavailable');
    if (database.failNextGetKey === key) {
      database.failNextGetKey = null;
      throw new Error('IndexedDB read failed');
    }
    const value = database.values.get(key);
    if (database.pauseNextGetKey === key) {
      database.pauseNextGetKey = null;
      database.pauseNextGetStarted?.();
      await database.pauseNextGet;
    }
    return value;
  }),
}));

vi.mock('@renderer/services/composerDraftIndexedDb', () => ({
  requestValue: async (request: { result: unknown }) => request.result,
  composerDraftEntriesByPrefix: async (_store: IDBObjectStore, prefix: string) => {
    database.prefixScans += 1;
    return [...database.values.entries()].filter(([key]) => key.startsWith(prefix));
  },
  composerDraftReadwrite: async <T>(callback: (store: IDBObjectStore) => Promise<T>) => {
    if (database.unavailable) throw new Error('IndexedDB unavailable');
    const staged = new Map(database.values);
    const store = {
      get: (key: string) => {
        database.operations.push(`get:${key}`);
        return { result: staged.get(key) };
      },
      put: (value: unknown, key: string) => {
        database.operations.push(`put:${key}`);
        staged.set(key, value);
      },
      delete: (key: string) => {
        database.operations.push(`delete:${key}`);
        staged.delete(key);
      },
    } as unknown as IDBObjectStore;
    const result = await callback(store);
    if (database.abortNext) {
      database.abortNext = false;
      throw new Error('transaction aborted');
    }
    database.values = staged;
    return result;
  },
}));

import {
  composerDraftAddressKey,
  composerRecoveryIndexKey,
  composerRecoveryKey,
  composerWorkingIndexKey,
  composerWorkingIndexMigrationKey,
  legacyComposerKeys,
} from '@renderer/utils/composerDraftIdentity';

import { IndexedDbComposerDraftRepository } from './composerDraftRepository';

import type { ComposerDraftAddress, PreparedComposerAttempt } from '@renderer/types/composerDraft';

const alice: ComposerDraftAddress = {
  contextId: 'context-a',
  teamName: 'team-a',
  target: { kind: 'direct', participant: 'alice' },
};
const bob: ComposerDraftAddress = {
  contextId: 'context-a',
  teamName: 'team-a',
  target: { kind: 'direct', participant: 'bob' },
};

function attempt(id: string): PreparedComposerAttempt {
  return {
    attemptId: id,
    snapshot: {
      content: { text: 'alice send', chips: [], attachments: [], actionMode: 'do' },
      editorContext: { kind: 'plain' },
    },
    preparedRequest: {
      kind: 'local',
      teamName: 'team-a',
      request: { member: 'alice', text: 'alice send' },
    },
    createdAt: 1,
  };
}

describe('IndexedDbComposerDraftRepository', () => {
  beforeEach(() => {
    database.values = new Map();
    database.operations = [];
    database.abortNext = false;
    database.failNextGetKey = null;
    database.unavailable = false;
    database.pauseNextGetKey = null;
    database.pauseNextGet = null;
    database.pauseNextGetStarted = null;
    database.prefixScans = 0;
  });

  it.each([
    { label: 'cleared duration', autonomousGoal: { durationHours: 0, maxAttempts: 100 } },
    { label: 'cleared attempts', autonomousGoal: { durationHours: 12, maxAttempts: 0 } },
    { label: 'fractional limits', autonomousGoal: { durationHours: 1.5, maxAttempts: 2.5 } },
    { label: 'excessive limits', autonomousGoal: { durationHours: 25, maxAttempts: 1001 } },
  ])('keeps an editable goal draft after reopening with $label', async ({ autonomousGoal }) => {
    const repository = new IndexedDbComposerDraftRepository();
    const plain = { ...attempt('goal-draft').snapshot.content, text: 'Keep this unfinished draft' };
    const draft = { ...plain, autonomousGoal };
    expect(
      await repository.saveWorking(alice, '0', 'goal-editing', draft, { kind: 'plain' })
    ).toEqual(
      expect.objectContaining({ kind: 'saved', status: 'durable', workingRevision: 'goal-editing' })
    );

    const reopened = new IndexedDbComposerDraftRepository();
    const loaded = await reopened.loadWorking(alice);
    expect(loaded.status).toBe('durable');
    expect(loaded.writeBlocked).not.toBe(true);
    expect(loaded.readError).toBeUndefined();
    expect(loaded.working.workingRevision).toBe('goal-editing');
    expect(loaded.working.content).toEqual(draft);

    const corrected = { ...plain, autonomousGoal: { durationHours: 12, maxAttempts: 100 } };
    expect(
      await reopened.saveWorking(
        alice,
        loaded.working.workingRevision,
        'goal-corrected',
        corrected,
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'durable' }));

    const nextSession = new IndexedDbComposerDraftRepository();
    const correctedRead = await nextSession.loadWorking(alice);
    expect(correctedRead.working.content).toEqual(corrected);
    expect(
      await nextSession.saveWorking(
        alice,
        correctedRead.working.workingRevision,
        'goal-disabled',
        plain,
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'durable' }));

    const disabled = await new IndexedDbComposerDraftRepository().loadWorking(alice);
    expect(disabled.status).toBe('durable');
    expect(disabled.writeBlocked).not.toBe(true);
    expect(disabled.working.workingRevision).toBe('goal-disabled');
    expect(disabled.working.content).toEqual(plain);
    expect(disabled.working.content?.autonomousGoal).toBeUndefined();
  });

  it('restores a displaced draft with unfinished goal limits and allows disabling them', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const plain = {
      ...attempt('goal-displaced').snapshot.content,
      text: 'Keep the displaced draft',
    };
    const draft = { ...plain, autonomousGoal: { durationHours: 0, maxAttempts: 0 } };
    expect(
      await repository.saveWorking(alice, '0', 'goal-editing', draft, { kind: 'plain' })
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'durable' }));
    expect(await repository.stashWorking(alice, 'goal-editing', 'goal-displaced')).toEqual(
      expect.objectContaining({ kind: 'restored', status: 'durable' })
    );

    const reopened = new IndexedDbComposerDraftRepository();
    const recovery = await reopened.loadRecovery('context-a', 'team-a', 'goal-displaced');
    expect(recovery?.reason).toBe('displaced-draft');
    expect(recovery?.snapshot.content).toEqual(draft);
    const empty = await reopened.loadWorking(alice);
    expect(empty.working.content).toBeNull();
    expect(
      await reopened.restoreRecovery(
        'context-a',
        'team-a',
        'goal-displaced',
        alice,
        empty.working.workingRevision
      )
    ).toEqual(expect.objectContaining({ kind: 'restored', status: 'durable' }));
    expect(database.values.has(composerRecoveryKey(alice, 'goal-displaced'))).toBe(false);

    const nextSession = new IndexedDbComposerDraftRepository();
    const restored = await nextSession.loadWorking(alice);
    expect(restored.status).toBe('durable');
    expect(restored.writeBlocked).not.toBe(true);
    expect(restored.working.content).toEqual(expect.objectContaining(draft));
    expect(restored.working.content?.restoredOrigin).toBeUndefined();
    expect(
      await nextSession.saveWorking(
        alice,
        restored.working.workingRevision,
        'goal-restored-disabled',
        plain,
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'durable' }));
    const disabled = await new IndexedDbComposerDraftRepository().loadWorking(alice);
    expect(disabled.writeBlocked).not.toBe(true);
    expect(disabled.working.workingRevision).toBe('goal-restored-disabled');
    expect(disabled.working.content).toEqual(plain);
  });

  it('atomically clears matching working and writes recovery plus its index', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'alice send', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const result = await repository.beginAttempt(alice, 'alice-1', attempt('attempt-1'));
    expect(result).toEqual(
      expect.objectContaining({ kind: 'prepared', workingCleared: true, status: 'durable' })
    );
    expect(
      (database.values.get(composerDraftAddressKey(alice)) as { content: unknown }).content
    ).toBeNull();
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-1'))).toBe(true);
    expect(
      (
        database.values.get(composerRecoveryIndexKey('context-a', 'team-a')) as {
          summaries: { id: string }[];
        }
      ).summaries.map((summary) => summary.id)
    ).toEqual(['attempt-1']);
  });

  it('retains accepted sends until their exact canonical message id is observed', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('accepted-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('accepted-1'));
    await repository.settleAttempt(alice, 'accepted-1', {
      kind: 'accepted',
      messageId: 'message-exact',
    });

    expect(await repository.loadRecovery('context-a', 'team-a', 'accepted-1')).toEqual(
      expect.objectContaining({
        reason: 'accepted-awaiting-echo',
        outcome: { kind: 'accepted', messageId: 'message-exact' },
      })
    );
    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([
      expect.objectContaining({ id: 'accepted-1', reason: 'accepted-awaiting-echo' }),
    ]);
    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'accepted-1', 'message-other')
    ).toBe('mismatch');
    expect(database.values.has(composerRecoveryKey(alice, 'accepted-1'))).toBe(true);

    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'accepted-1', 'message-exact')
    ).toBe('reconciled');
    expect(database.values.has(composerRecoveryKey(alice, 'accepted-1'))).toBe(false);
    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([]);
  });

  it('retains an unconfirmed send even when an inbox echo has the same message id', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('unknown-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('unknown-1'));
    await repository.settleAttempt(alice, 'unknown-1', {
      kind: 'unconfirmed',
      messageId: 'message-later',
    });

    expect(await repository.reconcileRecovery('context-a', 'team-a', 'unknown-1', '   ')).toBe(
      'mismatch'
    );
    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'unknown-1', 'message-later')
    ).toBe('mismatch');
    expect(await repository.loadRecovery('context-a', 'team-a', 'unknown-1')).toEqual(
      expect.objectContaining({ reason: 'unconfirmed-send' })
    );
    expect(database.values.has(composerRecoveryKey(alice, 'unknown-1'))).toBe(true);
  });

  it('keeps both recovery record and index when exact reconciliation aborts', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      attempt('accepted-abort').snapshot.content,
      {
        kind: 'plain',
      }
    );
    await repository.beginAttempt(alice, 'alice-1', attempt('accepted-abort'));
    await repository.settleAttempt(alice, 'accepted-abort', {
      kind: 'accepted',
      messageId: 'message-abort',
    });
    const before = new Map(database.values);
    database.abortNext = true;

    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'accepted-abort', 'message-abort')
    ).toBe('blocked');
    expect(database.values).toEqual(before);
  });

  it('retains and reconciles accepted sends in the memory-only overlay', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    database.abortNext = true;
    expect(
      await repository.saveWorking(
        alice,
        '0',
        'alice-memory',
        attempt('accepted-memory').snapshot.content,
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'memory-only' }));
    await repository.beginAttempt(alice, 'alice-memory', attempt('accepted-memory'));
    await repository.settleAttempt(alice, 'accepted-memory', {
      kind: 'accepted',
      messageId: 'message-memory',
    });
    expect(await repository.loadRecovery('context-a', 'team-a', 'accepted-memory')).toEqual(
      expect.objectContaining({ reason: 'accepted-awaiting-echo' })
    );
    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'accepted-memory', 'message-memory')
    ).toBe('reconciled');
    expect(await repository.loadRecovery('context-a', 'team-a', 'accepted-memory')).toBeNull();
  });

  it('refreshes cached indexes before falling back so a newer durable recovery stays available', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('old').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('old'));
    await repository.settleAttempt(alice, 'old', { kind: 'accepted', messageId: 'old-message' });
    await repository.reconcileRecovery('context-a', 'team-a', 'old', 'old-message');

    await repository.beginAttempt(bob, '0', attempt('newer'));
    database.abortNext = true;
    expect(
      await repository.settleAttempt(bob, 'newer', {
        kind: 'unconfirmed',
        messageId: 'newer-message',
      })
    ).toBe('memory-only');

    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([
      expect.objectContaining({ id: 'newer', reason: 'unconfirmed-send' }),
    ]);
    expect(await repository.loadRecovery('context-a', 'team-a', 'newer')).toEqual(
      expect.objectContaining({ id: 'newer', reason: 'unconfirmed-send' })
    );
  });

  it('keeps older durable recoveries available after storage fails during a later send', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previousSession = new IndexedDbComposerDraftRepository();
    await previousSession.beginAttempt(alice, '0', attempt('older'));
    await previousSession.settleAttempt(alice, 'older', {
      kind: 'unconfirmed',
      messageId: 'older-message',
    });

    const repository = new IndexedDbComposerDraftRepository();
    await repository.beginAttempt(bob, '0', attempt('newer'));
    database.unavailable = true;
    expect(
      await repository.settleAttempt(bob, 'newer', {
        kind: 'unconfirmed',
        messageId: 'newer-message',
      })
    ).toBe('memory-only');

    const summaries = (await repository.listRecoveries('context-a', 'team-a')).recoveries;
    expect(summaries.map((summary) => summary.id).sort()).toEqual(['newer', 'older']);
    expect(await repository.loadRecovery('context-a', 'team-a', 'older')).toEqual(
      expect.objectContaining({ id: 'older', reason: 'unconfirmed-send' })
    );
  });

  it('keeps a recovery already viewed before storage becomes unavailable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previousSession = new IndexedDbComposerDraftRepository();
    await previousSession.beginAttempt(alice, '0', attempt('viewed'));
    await previousSession.settleAttempt(alice, 'viewed', {
      kind: 'unconfirmed',
      messageId: 'viewed-message',
    });

    const repository = new IndexedDbComposerDraftRepository();
    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toHaveLength(1);
    expect(await repository.loadRecovery('context-a', 'team-a', 'viewed')).toEqual(
      expect.objectContaining({ id: 'viewed' })
    );
    database.unavailable = true;

    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([
      expect.objectContaining({ id: 'viewed' }),
    ]);
    expect(await repository.loadRecovery('context-a', 'team-a', 'viewed')).toEqual(
      expect.objectContaining({ id: 'viewed' })
    );
  });

  it('keeps a recovery when a working-index refresh overtakes its cache prime', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.beginAttempt(alice, '0', attempt('pending-recovery'));
    await durable.settleAttempt(alice, 'pending-recovery', {
      kind: 'unconfirmed',
      messageId: 'pending-message',
    });
    const repository = new IndexedDbComposerDraftRepository();
    let releaseRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const readStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerRecoveryKey(alice, 'pending-recovery');
    const prime = repository.listRecoveries('context-a', 'team-a');
    await readStarted;
    await repository.listWorkingSummaries('context-a', 'team-a');
    releaseRead();
    await prime;
    database.unavailable = true;

    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([
      expect.objectContaining({ id: 'pending-recovery' }),
    ]);
    expect(await repository.loadRecovery('context-a', 'team-a', 'pending-recovery')).toEqual(
      expect.objectContaining({ id: 'pending-recovery' })
    );
  });

  it('does not revive a reconciled recovery from an older in-flight cache read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previousSession = new IndexedDbComposerDraftRepository();
    await previousSession.beginAttempt(alice, '0', attempt('consumed'));
    await previousSession.settleAttempt(alice, 'consumed', {
      kind: 'accepted',
      messageId: 'consumed-message',
    });
    await previousSession.beginAttempt(bob, '0', attempt('survivor'));
    await previousSession.settleAttempt(bob, 'survivor', {
      kind: 'unconfirmed',
      detail: 'Delivery is unknown.',
    });
    const repository = new IndexedDbComposerDraftRepository();
    let releaseRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const readStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerRecoveryKey(alice, 'consumed');

    const listing = repository.listRecoveries('context-a', 'team-a');
    await readStarted;
    expect(
      await repository.reconcileRecovery('context-a', 'team-a', 'consumed', 'consumed-message')
    ).toBe('reconciled');
    database.unavailable = true;
    releaseRead();
    await listing;

    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toEqual([
      expect.objectContaining({ id: 'survivor' }),
    ]);
    expect(await repository.loadRecovery('context-a', 'team-a', 'survivor')).toEqual(
      expect.objectContaining({ id: 'survivor' })
    );
    expect(await repository.loadRecovery('context-a', 'team-a', 'consumed')).toBeNull();
  });

  it('does not replace a newer working draft with an older recovery-cache read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previousSession = new IndexedDbComposerDraftRepository();
    await previousSession.saveWorking(
      alice,
      '0',
      'older-working',
      { text: 'old text', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    let releaseRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const readStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerDraftAddressKey(alice);

    const listing = repository.listRecoveries('context-a', 'team-a');
    await readStarted;
    expect(
      await repository.saveWorking(
        alice,
        'older-working',
        'newer-working',
        { text: 'new text', chips: [], attachments: [], actionMode: 'do' },
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved' }));
    releaseRead();
    await listing;
    database.unavailable = true;

    const loaded = await repository.loadWorking(alice);
    expect(loaded.status).toBe('memory-only');
    expect(loaded.working.workingRevision).toBe('newer-working');
    expect(loaded.working.content?.text).toBe('new text');
  });

  it('keeps an unopened draft when priming overlaps another chat save before storage fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previousSession = new IndexedDbComposerDraftRepository();
    await previousSession.saveWorking(
      alice,
      '0',
      'alice-durable',
      { text: 'unopened Alice draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    let releaseRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const readStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerDraftAddressKey(alice);

    const listing = repository.listRecoveries(alice.contextId, alice.teamName);
    await readStarted;
    expect(
      await repository.saveWorking(
        bob,
        '0',
        'bob-durable',
        { text: 'Bob draft', chips: [], attachments: [], actionMode: 'do' },
        { kind: 'plain' }
      )
    ).toMatchObject({ kind: 'saved' });
    releaseRead();
    await listing;
    database.unavailable = true;

    expect((await repository.loadWorking(alice)).working.content?.text).toBe(
      'unopened Alice draft'
    );
    expect((await repository.loadWorking(bob)).working.content?.text).toBe('Bob draft');
  });

  it('does not let an older prime replace a newer prime of the same draft', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.saveWorking(
      alice,
      '0',
      'alice-old',
      { text: 'old draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    let releaseOldRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseOldRead = resolve;
    });
    const oldReadStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerDraftAddressKey(alice);
    const oldPrime = repository.listRecoveries(alice.contextId, alice.teamName);
    await oldReadStarted;
    await durable.saveWorking(
      alice,
      'alice-old',
      'alice-new',
      { text: 'new draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    await repository.listRecoveries(alice.contextId, alice.teamName);
    releaseOldRead();
    await oldPrime;
    database.unavailable = true;

    expect((await repository.loadWorking(alice)).working.content?.text).toBe('new draft');
  });

  it('keeps a newer working-index refresh and draft body when an older prime completes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.saveWorking(
      alice,
      '0',
      'alice-old',
      { text: 'old draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    let releaseOldRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseOldRead = resolve;
    });
    const oldReadStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerDraftAddressKey(alice);
    const oldPrime = repository.listRecoveries(alice.contextId, alice.teamName);
    await oldReadStarted;
    await durable.saveWorking(
      alice,
      'alice-old',
      'alice-new',
      { text: 'new draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([
      expect.objectContaining({ workingRevision: 'alice-new' }),
    ]);
    releaseOldRead();
    await oldPrime;
    database.unavailable = true;

    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([
      expect.objectContaining({ workingRevision: 'alice-new' }),
    ]);
    expect((await repository.loadWorking(alice)).working.content?.text).toBe('new draft');
  });

  it('does not retain a deleted draft body after refreshing the working index', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.saveWorking(
      alice,
      '0',
      'alice-old',
      { text: 'old draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    await repository.loadWorking(alice);
    await durable.saveWorking(alice, 'alice-old', 'alice-cleared', null, { kind: 'plain' });
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([]);
    database.unavailable = true;

    expect((await repository.loadWorking(alice)).working.content).toBeNull();
  });

  it('preserves the revision of an empty draft across a summary refresh and storage failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-old', attempt('clear').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-old', attempt('clear'));
    const cleared = (await repository.loadWorking(alice)).working;
    expect(cleared.content).toBeNull();
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([]);
    database.unavailable = true;

    expect(
      await repository.saveWorking(
        alice,
        cleared.workingRevision,
        'alice-new',
        { text: 'new draft', chips: [], attachments: [], actionMode: 'do' },
        { kind: 'plain' }
      )
    ).toMatchObject({ kind: 'saved', status: 'memory-only' });
  });

  it('keeps a freshly loaded empty revision when the cached summary is stale', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.saveWorking(alice, '0', 'alice-old', attempt('clear').snapshot.content, {
      kind: 'plain',
    });
    const repository = new IndexedDbComposerDraftRepository();
    await repository.listWorkingSummaries('context-a', 'team-a');
    await durable.saveWorking(alice, 'alice-old', 'alice-cleared', null, { kind: 'plain' });
    const cleared = (await repository.loadWorking(alice)).working;
    expect(cleared.content).toBeNull();
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([]);
    database.unavailable = true;

    expect(
      await repository.saveWorking(
        alice,
        cleared.workingRevision,
        'alice-new',
        { text: 'new draft', chips: [], attachments: [], actionMode: 'do' },
        { kind: 'plain' }
      )
    ).toMatchObject({ kind: 'saved', status: 'memory-only' });
  });

  it('does not revive a draft removed by a later prime', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const durable = new IndexedDbComposerDraftRepository();
    await durable.saveWorking(
      alice,
      '0',
      'alice-old',
      { text: 'old draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const repository = new IndexedDbComposerDraftRepository();
    let releaseOldRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseOldRead = resolve;
    });
    const oldReadStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerDraftAddressKey(alice);
    const oldPrime = repository.listRecoveries(alice.contextId, alice.teamName);
    await oldReadStarted;
    await durable.saveWorking(alice, 'alice-old', 'alice-cleared', null, { kind: 'plain' });
    let releaseNewRead!: () => void;
    database.pauseNextGet = new Promise<void>((resolve) => {
      releaseNewRead = resolve;
    });
    const newReadStarted = new Promise<void>((resolve) => {
      database.pauseNextGetStarted = resolve;
    });
    database.pauseNextGetKey = composerWorkingIndexKey(alice.contextId, alice.teamName);
    const newPrime = repository.listRecoveries(alice.contextId, alice.teamName);
    await newReadStarted;
    await repository.saveWorking(
      bob,
      '0',
      'bob-new',
      { text: 'Bob draft', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    releaseNewRead();
    await newPrime;
    releaseOldRead();
    await oldPrime;
    database.unavailable = true;

    expect((await repository.loadWorking(alice)).working.content).toBeNull();
    expect((await repository.loadWorking(bob)).working.content?.text).toBe('Bob draft');
  });

  it('retains an unconfirmed recovery with a matching inbox echo in memory-only mode', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    database.abortNext = true;
    await repository.saveWorking(
      alice,
      '0',
      'unknown-memory-working',
      attempt('unknown-memory').snapshot.content,
      { kind: 'plain' }
    );
    await repository.beginAttempt(alice, 'unknown-memory-working', attempt('unknown-memory'));
    await repository.settleAttempt(alice, 'unknown-memory', {
      kind: 'unconfirmed',
      messageId: 'message-in-inbox',
    });

    expect(
      await repository.reconcileRecovery(
        'context-a',
        'team-a',
        'unknown-memory',
        'message-in-inbox'
      )
    ).toBe('mismatch');
    expect(await repository.loadRecovery('context-a', 'team-a', 'unknown-memory')).toEqual(
      expect.objectContaining({ reason: 'unconfirmed-send' })
    );
  });

  it('autosaving Bob never reads or rewrites Alice recovery body', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    database.values.set(composerRecoveryKey(alice, 'attempt-1'), { opaqueLargePayload: true });
    database.operations = [];
    await repository.saveWorking(
      bob,
      '0',
      'bob-1',
      { text: 'bob text', chips: [], attachments: [], actionMode: 'ask' },
      { kind: 'plain' }
    );
    expect(database.operations).toEqual([
      `get:${composerDraftAddressKey(bob)}`,
      `get:${composerWorkingIndexKey('context-a', 'team-a')}`,
      `put:${composerDraftAddressKey(bob)}`,
      `put:${composerWorkingIndexKey('context-a', 'team-a')}`,
    ]);
  });

  it('preserves a future durable working record across save and begin attempts', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const key = composerDraftAddressKey(alice);
    const futureRaw = {
      version: 99,
      address: alice,
      workingRevision: 'future-1',
      opaquePayload: { text: 'must survive' },
    };
    database.values.set(key, futureRaw);

    const save = await repository.saveWorking(
      alice,
      'future-1',
      'alice-2',
      { text: 'overwrite', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const begin = await repository.beginAttempt(alice, 'future-1', attempt('attempt-future'));

    expect(save.kind).toBe('blocked');
    expect(begin.kind).toBe('blocked');
    expect(database.values.get(key)).toBe(futureRaw);
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-future'))).toBe(false);
  });

  it('leaves a future recovery index and its records intact when beginning an attempt', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const indexKey = composerRecoveryIndexKey('context-a', 'team-a');
    const futureIndex = { version: 3, summaries: [{ opaqueRecovery: 'future-1' }] };
    database.values.set(indexKey, futureIndex);

    const result = await repository.beginAttempt(alice, '0', attempt('attempt-future-index'));

    expect(result.kind).toBe('blocked');
    expect(database.values.get(indexKey)).toBe(futureIndex);
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-future-index'))).toBe(false);
  });

  it('blocks malformed nested v2 working content before hydration', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const key = composerDraftAddressKey(alice);
    const malformed = {
      version: 2,
      address: alice,
      workingRevision: 'bad-content',
      content: {},
      editorContext: { kind: 'plain' },
      updatedAt: 1,
    };
    database.values.set(key, malformed);

    const loaded = await repository.loadWorking(alice);

    expect(loaded).toEqual(expect.objectContaining({ writeBlocked: true, status: 'durable' }));
    expect(loaded.working.content).toBeNull();
    expect(database.values.get(key)).toBe(malformed);
  });

  it('does not hydrate a recovery with malformed nested v2 content', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.beginAttempt(alice, '0', attempt('malformed-recovery'));
    const key = composerRecoveryKey(alice, 'malformed-recovery');
    const valid = database.values.get(key) as Record<string, unknown>;
    const malformed = { ...valid, snapshot: { content: {}, editorContext: { kind: 'plain' } } };
    database.values.set(key, malformed);

    expect(await repository.loadRecovery('context-a', 'team-a', 'malformed-recovery')).toBeNull();
    expect(database.values.get(key)).toBe(malformed);
    expect((await repository.listRecoveries('context-a', 'team-a')).recoveries).toHaveLength(1);
  });

  it('seeds unopened working draft bodies before a failed write enters memory-only mode', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-durable',
      { text: 'unopened durable draft', chips: [], attachments: [], actionMode: 'ask' },
      { kind: 'plain' }
    );
    const nextSession = new IndexedDbComposerDraftRepository();
    database.abortNext = true;
    await nextSession.saveWorking(
      bob,
      '0',
      'bob-memory',
      { text: 'trigger fallback', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );

    const loaded = await nextSession.loadWorking(alice);
    expect(loaded.status).toBe('memory-only');
    expect(loaded.working.workingRevision).toBe('alice-durable');
    expect(loaded.working.content?.text).toBe('unopened durable draft');
  });

  it('returns the cached draft when a later IndexedDB read fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-cached',
      { text: 'keep cached text', chips: [], attachments: [], actionMode: 'ask' },
      { kind: 'plain' }
    );
    database.failNextGetKey = composerDraftAddressKey(alice);

    const loaded = await repository.loadWorking(alice);

    expect(loaded.status).toBe('memory-only');
    expect(loaded.working.workingRevision).toBe('alice-cached');
    expect(loaded.working.content?.text).toBe('keep cached text');
    expect(
      await repository.saveWorking(
        alice,
        loaded.working.workingRevision,
        'alice-memory-edited',
        { text: 'continued edit', chips: [], attachments: [], actionMode: 'ask' },
        { kind: 'plain' }
      )
    ).toEqual(expect.objectContaining({ kind: 'saved', status: 'memory-only' }));
  });

  it('blocks restore onto a future durable record without consuming the source', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('attempt-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('attempt-1'));
    const destinationKey = composerDraftAddressKey(bob);
    const futureRaw = {
      version: 3,
      address: bob,
      workingRevision: 'future-bob',
      opaquePayload: ['preserve', 'exactly'],
    };
    database.values.set(destinationKey, futureRaw);

    const result = await repository.restoreRecovery(
      'context-a',
      'team-a',
      'attempt-1',
      bob,
      'future-bob'
    );

    expect(result.kind).toBe('blocked');
    expect(database.values.get(destinationKey)).toBe(futureRaw);
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-1'))).toBe(true);
  });

  it('does not consume recovery when destination is non-empty', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('attempt-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('attempt-1'));
    await repository.saveWorking(
      bob,
      '0',
      'bob-1',
      { text: 'occupied', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const result = await repository.restoreRecovery(
      'context-a',
      'team-a',
      'attempt-1',
      bob,
      'bob-1'
    );
    expect(result.kind).toBe('conflict');
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-1'))).toBe(true);
  });

  it('leaves prior working, recovery and index intact when restore transaction aborts', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('attempt-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('attempt-1'));
    const before = new Map(database.values);
    database.abortNext = true;
    const result = await repository.restoreRecovery('context-a', 'team-a', 'attempt-1', bob, '0');
    expect(result).toEqual(expect.objectContaining({ kind: 'blocked', status: 'memory-only' }));
    expect(database.values).toEqual(before);
  });

  it('creates and clears the working summary atomically with the working record', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'draft preview', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    expect(
      (
        database.values.get(composerWorkingIndexKey('context-a', 'team-a')) as {
          summaries: { preview: string }[];
        }
      ).summaries
    ).toEqual([expect.objectContaining({ preview: 'draft preview' })]);

    await repository.saveWorking(alice, 'alice-1', 'alice-2', null, { kind: 'plain' });
    expect(
      (
        database.values.get(composerWorkingIndexKey('context-a', 'team-a')) as {
          summaries: unknown[];
        }
      ).summaries
    ).toEqual([]);
  });

  it('keeps a newer working summary when beginAttempt receives a stale revision', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-newer',
      { text: 'newer draft', chips: [], attachments: [], actionMode: 'ask' },
      { kind: 'plain' }
    );
    const result = await repository.beginAttempt(alice, 'stale', attempt('attempt-stale'));
    expect(result).toEqual(expect.objectContaining({ kind: 'prepared', workingCleared: false }));
    const listed = await repository.listWorkingSummaries('context-a', 'team-a');
    expect(listed.summaries).toEqual([
      expect.objectContaining({ workingRevision: 'alice-newer', preview: 'newer draft' }),
    ]);
  });

  it('reports a stash conflict when another repository saves a newer working revision', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const concurrentRepository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-old',
      { text: 'older draft', chips: [], attachments: [], actionMode: 'ask' },
      { kind: 'plain' }
    );
    const originalLoadWorking = repository.loadWorking.bind(repository);
    vi.spyOn(repository, 'loadWorking').mockImplementationOnce(async (address) => {
      const loaded = await originalLoadWorking(address);
      await concurrentRepository.saveWorking(
        alice,
        'alice-old',
        'alice-newer',
        { text: 'concurrent draft', chips: [], attachments: [], actionMode: 'ask' },
        { kind: 'plain' }
      );
      return loaded;
    });

    const result = await repository.stashWorking(alice, 'alice-old', 'displaced-old');

    expect(result).toEqual(expect.objectContaining({ kind: 'conflict', status: 'durable' }));
    expect((await concurrentRepository.loadWorking(alice)).working).toEqual(
      expect.objectContaining({
        workingRevision: 'alice-newer',
        content: expect.objectContaining({ text: 'concurrent draft' }),
      })
    );
  });

  it('restores a recovery and moves its summary to the empty destination', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(alice, '0', 'alice-1', attempt('attempt-1').snapshot.content, {
      kind: 'plain',
    });
    await repository.beginAttempt(alice, 'alice-1', attempt('attempt-1'));
    const result = await repository.restoreRecovery('context-a', 'team-a', 'attempt-1', bob, '0', {
      asNewMessage: true,
    });
    expect(result.kind).toBe('restored');
    expect(database.values.has(composerRecoveryKey(alice, 'attempt-1'))).toBe(false);
    const listed = await repository.listWorkingSummaries('context-a', 'team-a');
    expect(listed.summaries).toEqual([
      expect.objectContaining({ address: bob, preview: 'alice send', editorKind: 'plain' }),
    ]);
  });

  it('discards an orphan working record and summary only with the matching revision', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'orphan', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    expect(await repository.discardWorking(alice, 'stale')).toBe('conflict');
    expect(database.values.has(composerDraftAddressKey(alice))).toBe(true);
    expect(await repository.discardWorking(alice, 'alice-1')).toBe('discarded');
    expect(database.values.has(composerDraftAddressKey(alice))).toBe(false);
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([]);
  });

  it('moves an unavailable working draft as a plain message without overwriting destination', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'move me', chips: [], attachments: [], actionMode: 'ask' },
      {
        kind: 'revision',
        originalMessageId: 'original-1',
        recipient: 'alice',
        requestId: 'request-1',
      }
    );
    const result = await repository.moveWorkingAsNew(alice, 'alice-1', bob, '0');
    expect(result).toEqual(
      expect.objectContaining({
        kind: 'restored',
        working: expect.objectContaining({ address: bob, editorContext: { kind: 'plain' } }),
      })
    );
    expect(database.values.has(composerDraftAddressKey(alice))).toBe(false);
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toEqual([
      expect.objectContaining({ address: bob, preview: 'move me', editorKind: 'plain' }),
    ]);
  });

  it('does not overwrite a future working-index schema', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const key = composerWorkingIndexKey('context-a', 'team-a');
    const future = { version: 8, summaries: [{ opaque: true }] };
    database.values.set(key, future);
    const result = await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'blocked', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    expect(result.kind).toBe('blocked');
    expect(database.values.get(key)).toBe(future);
    expect(database.values.has(composerDraftAddressKey(alice))).toBe(false);
  });

  it('cleans only the exact v2 namespace and leaves legacy and other contexts untouched', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    const otherContext = { ...alice, contextId: 'context-b' };
    await repository.saveWorking(
      alice,
      '0',
      'alice-1',
      { text: 'delete', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    await repository.saveWorking(
      otherContext,
      '0',
      'other-1',
      { text: 'keep', chips: [], attachments: [], actionMode: 'do' },
      { kind: 'plain' }
    );
    const legacy = legacyComposerKeys('team-a');
    database.values.set(legacy.unified, { text: 'legacy stays' });
    database.values.set(composerWorkingIndexMigrationKey('context-a', 'team-a'), { version: 1 });

    expect(await repository.discardNamespace('context-a', 'team-a')).toBe('discarded');
    expect(database.values.has(composerDraftAddressKey(alice))).toBe(false);
    expect(database.values.has(composerWorkingIndexKey('context-a', 'team-a'))).toBe(false);
    expect(database.values.has(composerWorkingIndexMigrationKey('context-a', 'team-a'))).toBe(
      false
    );
    expect(database.values.has(composerDraftAddressKey(otherContext))).toBe(true);
    expect(database.values.get(legacy.unified)).toEqual({ text: 'legacy stays' });
  });

  it('emits attempt-state when a known active attempt is released', () => {
    const repository = new IndexedDbComposerDraftRepository();
    const events: string[] = [];
    repository.subscribe((event) => events.push(event.kind));
    repository.setAttemptActive('attempt-1', true);
    repository.setAttemptActive('attempt-1', false, alice);
    expect(events).toEqual(['attempt-state']);
  });

  it('backfills the working index only once per repository namespace', async () => {
    const repository = new IndexedDbComposerDraftRepository();
    database.values.set(composerDraftAddressKey(alice), {
      version: 2,
      address: alice,
      workingRevision: 'alice-legacy-v2',
      content: { text: 'backfilled', chips: [], attachments: [], actionMode: 'do' },
      editorContext: { kind: 'plain' },
      updatedAt: 7,
    });
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toHaveLength(
      1
    );
    expect((await repository.listWorkingSummaries('context-a', 'team-a')).summaries).toHaveLength(
      1
    );
    expect(database.prefixScans).toBe(1);
    expect(database.values.get(composerWorkingIndexMigrationKey('context-a', 'team-a'))).toEqual({
      version: 1,
    });
  });
});
