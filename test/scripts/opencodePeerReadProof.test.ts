import assert from 'node:assert/strict';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';

import { removeDisposablePeerRoot } from '../../scripts/e2e/opencode-native-desktop-environment.ts';
import {
  hasCommittedPeerRead,
  selectCorrelatedPeerReplies,
} from '../../scripts/e2e/opencode-peer-read-proof.ts';

type Row = Record<string, unknown>;
type Kind = 'seed' | 'challenge' | 'ack';
type Fixture = Omit<
  Parameters<typeof hasCommittedPeerRead>[0],
  'receipt' | 'message' | 'replyAction' | 'replies'
> & {
  receipt: Row;
  message: Row;
  replyAction: Row | undefined;
  replies: Row[];
};
const nonce = '10000000-0000-4000-8000-000000000001';
const otherNonce = '10000000-0000-4000-8000-000000000002';
const timestamp = '2026-11-28T19:42:08.624Z';

function fixture(kind: Kind = 'seed', reverse = false): Fixture {
  const from = reverse ? 'bob' : 'alice',
    to = reverse ? 'alice' : 'bob';
  const currentNonce = reverse ? otherNonce : nonce;
  const candidate: NonNullable<Fixture['candidate']> = {
    from,
    to,
    seedMessageId: 'TEST-seed-' + from,
  };
  const message: Row =
    kind === 'seed'
      ? {
          messageId: candidate.seedMessageId,
          from: 'user',
          to: from,
          text: 'PEER_SEED:' + from + ':' + to + ':' + currentNonce,
        }
      : kind === 'challenge'
        ? { messageId: 'TEST-challenge-' + from, from, to, text: 'CHALLENGE:' + currentNonce }
        : { messageId: 'TEST-ack-' + from, from: to, to: from, text: 'ACK:' + currentNonce };
  message.read = true;
  const text =
    kind === 'seed'
      ? 'Sent the requested peer challenge CHALLENGE:' + currentNonce + ' to ' + to + '.'
      : 'ACK:' + currentNonce;
  const replyAction =
    kind === 'ack'
      ? undefined
      : {
          kind: kind === 'seed' ? 'seed-report' : 'ack',
          nonce: currentNonce,
          completedToolResult: true,
          callId: 'TEST-call-' + kind,
          messageId: (kind === 'seed' ? 'TEST-report-' : 'TEST-ack-') + from,
          from: message.to,
          to: message.from,
          text,
        };
  const replies = replyAction
    ? [
        {
          messageId: replyAction.messageId,
          from: replyAction.from,
          to: replyAction.to,
          text,
          source: 'runtime_delivery',
          relayOfMessageId: message.messageId,
          summary: 'Peer challenge sent',
        },
      ]
    : [];
  // The failing Linux receipt had these null native fields for BOTH visible
  // replies. Its intentionally silent ACK had exact native parent/child proof.
  const receipt: Row = {
    inboxMessageId: message.messageId,
    acceptanceUnknown: false,
    acceptedAt: timestamp,
    runtimePromptMessageId: 'TEST-native-prompt',
    deliveredUserMessageId: kind === 'ack' ? 'TEST-native-prompt' : null,
    observedAssistantMessageId: kind === 'ack' ? 'TEST-native-child' : null,
    status: kind === 'ack' ? 'unanswered' : 'responded',
    responseState: kind === 'ack' ? 'empty_assistant_turn' : 'responded_visible_message',
    visibleReplyMessageId: replyAction?.messageId ?? null,
    visibleReplyInbox: replyAction?.to ?? null,
    visibleReplyCorrelation: replyAction ? 'relayOfMessageId' : null,
    inboxReadCommittedAt: timestamp,
    inboxReadCommitError: null,
    cancelledAt: null,
  };
  return { receipt, message, candidate, nonce: currentNonce, replyAction, replies };
}

test.each(['seed', 'challenge'] as const)(
  'commits the physical %s reply without optional native observation',
  (kind) => {
    assert.equal(hasCommittedPeerRead(fixture(kind)), true);
  }
);

test.each(['seed', 'challenge', 'ack'] as const)(
  'the independent reverse-direction %s keeps its own proof',
  (kind) => {
    assert.equal(hasCommittedPeerRead(fixture(kind, true)), true);
  }
);

test('visible proof also accepts an independently observed native child', () => {
  const f = fixture();
  Object.assign(f.receipt, {
    deliveredUserMessageId: 'TEST-native-prompt',
    observedAssistantMessageId: 'TEST-native-child',
  });
  assert.equal(hasCommittedPeerRead(f), true);
});

test('the original silent ACK needs no visible reply', () => {
  assert.equal(hasCommittedPeerRead(fixture('ack')), true);
});

test('silent ACK proof follows the latest accepted prompt, not an older attempt', () => {
  const f = fixture('ack');
  f.receipt.lastRuntimePromptMessageId = 'TEST-native-prompt-2';
  assert.equal(hasCommittedPeerRead(f), false);
  f.receipt.deliveredUserMessageId = 'TEST-native-prompt-2';
  assert.equal(hasCommittedPeerRead(f), true);
});

test.each([
  ['acceptanceUnknown', true],
  ['acceptanceUnknown', undefined],
  ['acceptedAt', null],
  ['acceptedAt', ' '],
  ['runtimePromptMessageId', null],
  ['runtimePromptMessageId', ' '],
  ['inboxMessageId', 'TEST-other-inbound'],
  ['inboxReadCommittedAt', null],
  ['inboxReadCommittedAt', ' '],
  ['inboxReadCommitError', 'failed'],
  ['inboxReadCommitError', undefined],
  ['cancelledAt', timestamp],
] as const)('all proof channels refuse invalid %s = %s', (field, value) => {
  for (const kind of ['seed', 'challenge', 'ack'] as const) {
    const f = fixture(kind);
    f.receipt[field] = value;
    assert.equal(hasCommittedPeerRead(f), false, kind);
  }
});

test('missing or malformed scoped receipts and unread physical inputs cannot pass', () => {
  const f = fixture();
  for (const receipt of [null, undefined, [], 'responded']) {
    assert.equal(hasCommittedPeerRead({ ...f, receipt }), false);
  }
  for (const message of [
    null,
    undefined,
    { ...f.message, read: false },
    { ...f.message, messageId: '' },
  ]) {
    assert.equal(hasCommittedPeerRead({ ...f, message }), false);
  }
});

test.each([
  ['messageId', 'TEST-other-inbound'],
  ['from', 'mallory'],
  ['to', 'mallory'],
  ['text', 'CHALLENGE:' + otherNonce],
] as const)('an unrelated original %s cannot borrow a receipt', (field, value) => {
  for (const kind of ['seed', 'challenge', 'ack'] as const) {
    const f = fixture(kind);
    f.message[field] = value;
    assert.equal(hasCommittedPeerRead(f), false, kind);
  }
});

test('foreign nonce, reversed direction, missing candidate and replaced seed all remain pending', () => {
  const f = fixture();
  assert.equal(hasCommittedPeerRead({ ...f, nonce: otherNonce }), false);
  for (const candidate of [
    undefined,
    { from: 'bob', to: 'alice' },
    { from: 'alice', to: 'alice' },
    { from: 'alice', to: 'bob', seedMessageId: 'TEST-other-seed' },
  ] as const) {
    assert.equal(hasCommittedPeerRead({ ...f, candidate }), false);
  }
});

test.each([
  ['status', 'accepted'],
  ['responseState', 'responded_plain_text'],
  ['visibleReplyMessageId', 'TEST-other-reply'],
  ['visibleReplyInbox', 'mallory'],
  ['visibleReplyCorrelation', 'plain_assistant_text'],
] as const)('a visible response cannot borrow mismatched ledger %s', (field, value) => {
  for (const kind of ['seed', 'challenge'] as const) {
    const f = fixture(kind);
    f.receipt[field] = value;
    assert.equal(hasCommittedPeerRead(f), false, kind);
  }
});

test('a visible read needs one physical reply and an independent completed tool result', () => {
  for (const kind of ['seed', 'challenge'] as const) {
    const f = fixture(kind);
    for (const replies of [undefined, [], [f.replies[0], f.replies[0]], [null]]) {
      assert.equal(hasCommittedPeerRead({ ...f, replies }), false, kind);
    }
    for (const replyAction of [
      undefined,
      null,
      [],
      { ...f.replyAction, completedToolResult: false },
    ]) {
      assert.equal(hasCommittedPeerRead({ ...f, replyAction }), false, kind);
    }
  }
});

test.each([
  ['messageId', 'TEST-other-reply'],
  ['from', 'mallory'],
  ['to', 'mallory'],
  ['text', 'ACK:' + otherNonce],
  ['source', 'user_sent'],
  ['relayOfMessageId', 'TEST-other-inbound'],
] as const)('a visible response cannot borrow physical reply %s', (field, value) => {
  for (const kind of ['seed', 'challenge'] as const) {
    const f = fixture(kind);
    f.replies[0]![field] = value;
    assert.equal(hasCommittedPeerRead(f), false, kind);
  }
});

test('the independent human report retains its nonempty summary requirement', () => {
  const f = fixture();
  f.replies[0]!.summary = ' ';
  assert.equal(hasCommittedPeerRead(f), false);
});

test.each([
  ['kind', 'challenge'],
  ['nonce', otherNonce],
  ['messageId', 'TEST-other-reply'],
  ['messageId', ' '],
  ['from', 'mallory'],
  ['to', 'mallory'],
  ['text', 'ACK:' + otherNonce],
] as const)('the physical reply cannot borrow independent tool action %s', (field, value) => {
  for (const kind of ['seed', 'challenge'] as const) {
    const f = fixture(kind);
    f.replyAction![field] = value;
    assert.equal(hasCommittedPeerRead(f), false, kind);
  }
});

test.each([
  ['deliveredUserMessageId', null],
  ['deliveredUserMessageId', 'TEST-old-prompt'],
  ['observedAssistantMessageId', null],
  ['observedAssistantMessageId', ' '],
  ['status', 'responded'],
  ['responseState', 'prompt_delivered_no_assistant_message'],
] as const)('silent ACK refuses missing or unrelated native proof %s', (field, value) => {
  const f = fixture('ack');
  f.receipt[field] = value;
  assert.equal(hasCommittedPeerRead(f), false);
});

test('an ACK cannot use visible status alone to bypass its native child proof', () => {
  const f = fixture('ack');
  Object.assign(f.receipt, {
    status: 'responded',
    responseState: 'responded_visible_message',
    deliveredUserMessageId: null,
    observedAssistantMessageId: null,
  });
  assert.equal(hasCommittedPeerRead(f), false);
});

test.each(['seed', 'challenge'] as const)(
  'counts the original %s correlation independently of reply text or direction',
  (kind) => {
    for (const reverse of [false, true]) {
      const f = fixture(kind, reverse);
      const reply = f.replies[0]!;
      const unrelated = {
        ...reply,
        messageId: 'TEST-unrelated-reply',
        relayOfMessageId: 'TEST-other-input',
      };
      const physical = [unrelated, reply];
      const before = structuredClone(physical);
      const replies = selectCorrelatedPeerReplies(physical, f.message.messageId);
      assert.deepEqual(replies, [reply]);
      assert.equal(replies[0], reply, 'retain the exact physical original');
      assert.equal(hasCommittedPeerRead({ ...f, replies }), true);
      assert.deepEqual(physical, before);
      for (const mutation of [
        { text: 'TEST-unexpected-reply' },
        { from: 'mallory' },
        { to: 'mallory' },
        { source: 'user_sent' },
      ]) {
        const ambiguous = [
          ...physical,
          { ...reply, ...mutation, messageId: 'TEST-second-correlated-reply' },
        ];
        const original = structuredClone(ambiguous);
        const correlated = selectCorrelatedPeerReplies(ambiguous, f.message.messageId);
        assert.equal(correlated.length, 2, 'invalid correlated content cannot disappear');
        assert.equal(hasCommittedPeerRead({ ...f, replies: correlated }), false);
        assert.deepEqual(ambiguous, original);
      }
    }
  }
);

test('a missing or malformed original ID never collects unrelated physical rows', () => {
  const f = fixture('challenge');
  const inbox = [null, [], 'reply', { relayOfMessageId: undefined }, ...f.replies];
  for (const messageId of [undefined, null, '', ' ', 1]) {
    assert.deepEqual(selectCorrelatedPeerReplies(inbox, messageId), []);
  }
  assert.deepEqual(selectCorrelatedPeerReplies(inbox, f.message.messageId), f.replies);
});

const disposableRoot = async () => realpath(await mkdtemp(path.join(tmpdir(), 'TEST-oc-')));
const retireDisposableRoot = async (root: string, allowUnseal = true) =>
  removeDisposablePeerRoot(root, await lstat(root, { bigint: true }), allowUnseal);
const authorityImage = (root: string, digit = 'a') =>
  path.join(
    root,
    'runtime-data',
    'opencode',
    'profiles',
    'scope-' + 'b'.repeat(64),
    'host-authority',
    'c'.repeat(64),
    'images',
    digit.repeat(64)
  );
async function readonlyImage(directory: string) {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'native-exit.json'), '{}');
  await chmod(directory, 0o500);
}
async function removeFixture(root: string, directories: string[]) {
  for (const directory of directories) {
    await chmod(directory, 0o700).catch((error: unknown) => {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
    });
  }
  await rm(root, { recursive: true, force: true });
}

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'retired peer TEST cleanup removes both immutable image directories without weakening the original rm check',
  async () => {
    const root = await disposableRoot(),
      first = authorityImage(root),
      second = authorityImage(root, 'd');
    try {
      await readonlyImage(first);
      await readonlyImage(second);
      await assert.rejects(rm(root, { recursive: true, force: true }), { code: 'EACCES' });
      await retireDisposableRoot(root);
      await assert.rejects(lstat(root), { code: 'ENOENT' });
    } finally {
      await removeFixture(root, [first, second]);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'retired peer TEST cleanup refuses unrelated permission failures',
  async () => {
    const root = await disposableRoot(),
      unrelated = path.join(root, 'unrelated');
    try {
      await readonlyImage(unrelated);
      await assert.rejects(retireDisposableRoot(root), { code: 'EACCES' });
      assert.equal((await lstat(unrelated)).mode & 0o777, 0o500);
    } finally {
      await removeFixture(root, [unrelated]);
    }
  }
);

test.skipIf(process.platform === 'win32')(
  'retired peer TEST cleanup never changes a foreign symlink target',
  async () => {
    const root = await disposableRoot(),
      outside = await disposableRoot(),
      target = path.join(outside, 'image');
    try {
      await readonlyImage(target);
      const link = authorityImage(root);
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(target, link, 'dir');
      await retireDisposableRoot(root);
      assert.equal((await lstat(target)).mode & 0o777, 0o500);
      await lstat(path.join(target, 'native-exit.json'));
    } finally {
      await removeFixture(root, []);
      await removeFixture(outside, [target]);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'unqualified peer TEST cleanup never unseals the original image',
  async () => {
    const root = await disposableRoot(),
      image = authorityImage(root);
    try {
      await readonlyImage(image);
      await assert.rejects(retireDisposableRoot(root, false), { code: 'EACCES' });
      assert.equal((await lstat(image)).mode & 0o777, 0o500);
    } finally {
      await removeFixture(root, [image]);
    }
  }
);

test.skipIf(process.platform === 'win32')(
  'peer TEST cleanup refuses a replaced root before deleting any replacement bytes',
  async () => {
    const root = await disposableRoot(),
      prior = root + '-original';
    try {
      const original = await lstat(root, { bigint: true });
      await rename(root, prior);
      await mkdir(root, { mode: 0o700 });
      const marker = path.join(root, 'replacement');
      await writeFile(marker, 'TEST-foreign');
      await assert.rejects(
        removeDisposablePeerRoot(root, original, true),
        /Original disposable peer TEST root changed/
      );
      assert.equal(await readFile(marker, 'utf8'), 'TEST-foreign');
    } finally {
      await removeFixture(root, []);
      await removeFixture(prior, []);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'peer TEST cleanup refuses a non-producer directory mode even at an exact epoch path',
  async () => {
    const root = await disposableRoot(),
      image = authorityImage(root);
    try {
      await readonlyImage(image);
      await chmod(image, 0o555);
      await assert.rejects(retireDisposableRoot(root), { code: 'EACCES' });
      assert.equal((await lstat(image)).mode & 0o777, 0o555);
    } finally {
      await removeFixture(root, [image]);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'retired peer TEST cleanup accepts the original immutable image rmdir failure on probe',
  async () => {
    const root = await disposableRoot(),
      image = authorityImage(root);
    const probe = path.join(image, 'probe');
    try {
      await mkdir(probe, { recursive: true });
      await chmod(image, 0o500);
      await assert.rejects(rm(root, { recursive: true, force: true }), {
        code: 'EACCES',
        syscall: 'rmdir',
        path: probe,
      });
      await retireDisposableRoot(root);
      await assert.rejects(lstat(root), { code: 'ENOENT' });
    } finally {
      await removeFixture(root, [image]);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'an unqualified peer cannot repair an immutable image rmdir failure',
  async () => {
    const root = await disposableRoot(),
      image = authorityImage(root);
    const probe = path.join(image, 'probe');
    try {
      await mkdir(probe, { recursive: true });
      await chmod(image, 0o500);
      await assert.rejects(retireDisposableRoot(root, false), {
        code: 'EACCES',
        syscall: 'rmdir',
        path: probe,
      });
      assert.equal((await lstat(image)).mode & 0o777, 0o500);
    } finally {
      await removeFixture(root, [image]);
    }
  }
);

test.skipIf(process.platform === 'win32')(
  'retired peer TEST cleanup preserves a foreign image behind an ancestor symlink',
  async () => {
    const root = await disposableRoot(),
      outside = await disposableRoot();
    const image = authorityImage(outside),
      marker = path.join(image, 'native-exit.json');
    try {
      await readonlyImage(image);
      const imageBefore = await lstat(image, { bigint: true });
      const markerBefore = await lstat(marker, { bigint: true });
      const bytes = await readFile(marker);
      const ancestor = path.join(root, 'runtime-data', 'opencode');
      await mkdir(path.dirname(ancestor), { recursive: true });
      await symlink(path.join(outside, 'runtime-data', 'opencode'), ancestor, 'dir');
      await retireDisposableRoot(root);
      await assert.rejects(lstat(root), { code: 'ENOENT' });
      const imageAfter = await lstat(image, { bigint: true });
      const markerAfter = await lstat(marker, { bigint: true });
      const identities = [
        [imageBefore, imageAfter],
        [markerBefore, markerAfter],
      ] as const;
      for (const [before, after] of identities) {
        assert.equal(after.dev, before.dev);
        assert.equal(after.ino, before.ino);
        assert.equal(after.uid, before.uid);
        assert.equal(after.mode, before.mode);
      }
      assert.deepEqual(await readFile(marker), bytes);
    } finally {
      await removeFixture(root, []);
      await removeFixture(outside, [image]);
    }
  }
);

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a nested or unrelated rmdir failure cannot unseal its directory',
  async () => {
    const root = await disposableRoot(),
      unrelated = path.join(root, 'unrelated');
    const image = authorityImage(root),
      nested = path.join(image, 'probe');
    try {
      await mkdir(path.join(unrelated, 'probe'), { recursive: true });
      await chmod(unrelated, 0o500);
      await assert.rejects(retireDisposableRoot(root), { code: 'EACCES', syscall: 'rmdir' });
      assert.equal((await lstat(unrelated)).mode & 0o777, 0o500);
      await chmod(unrelated, 0o700);
      await rm(unrelated, { recursive: true, force: true });

      await mkdir(path.join(nested, 'foreign'), { recursive: true });
      await chmod(nested, 0o500);
      await assert.rejects(retireDisposableRoot(root), { code: 'EACCES', syscall: 'rmdir' });
      assert.equal((await lstat(nested)).mode & 0o777, 0o500);
      assert((await lstat(path.join(nested, 'foreign'))).isDirectory());
    } finally {
      await removeFixture(root, [unrelated, image, nested]);
    }
  }
);
