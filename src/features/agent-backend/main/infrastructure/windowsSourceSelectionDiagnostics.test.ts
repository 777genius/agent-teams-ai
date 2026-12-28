// @vitest-environment node
import assert from 'node:assert/strict';

import { beforeEach, expect, it, vi } from 'vitest';

import {
  matchesWindowsSourceOriginObserved,
  observeWindowsSourceSelection,
  selectWindowsSourceOriginal,
} from './capturedWindowsSourceAssociation';

// windowsSourceSelectionDiagnostics.test.ts protects the failure-only observation
// boundary around Main's original source checks. Every fixture is a refusal or
// an inert callback; these tests allocate no native process and never substitute
// a diagnostic record for an authority or cleanup result.
const state = vi.hoisted(() => ({ rows: [] as unknown[], fail: false }));
vi.mock('@shared/utils/logger', () => ({
  createLogger: () => ({
    diagnostic: (_message: string, row: unknown) => {
      if (state.fail) throw new Error('TEST observer unavailable');
      state.rows.push(row);
    },
  }),
}));
beforeEach(() => {
  state.rows.length = 0;
  state.fail = false;
});

// A refused source guard has a private message and one known source function.
// Its exact exception survives while only the closed function category and bounded count are retained.
it('retains a closed source refusal without private stack or message data', () => {
  const error = Object.assign(new Error('TEST-private-credential-value'), { code: 'held' });
  error.stack = 'Error: TEST-private-credential-value\n at materialCurrent (TEST-private-path:1:2)';
  let calls = 0;
  assert.throws(
    () =>
      observeWindowsSourceSelection(() => {
        calls++;
        throw error;
      }, 2),
    (value) => value === error
  );
  expect(calls).toBe(1);
  expect(state.rows).toEqual([
    {
      stage: 'guard',
      checkSite: 'source-material',
      code: 'held',
      recipeCount: 2,
      filterCounts: null,
    },
  ]);
  expect(JSON.stringify(state.rows)).not.toContain('TEST-private');
});

// An unavailable diagnostic sink cannot mask source loss or retry its callback.
// The caller observes the original object even when log retention itself fails.
it('preserves the original refusal when its diagnostic sink fails', () => {
  const error = new Error('TEST-original');
  state.fail = true;
  let calls = 0;
  assert.throws(
    () =>
      observeWindowsSourceSelection(() => {
        calls++;
        throw error;
      }, 1),
    (value) => value === error
  );
  expect(calls).toBe(1);
});

// Invalid relation input can refuse before its optional diagnostic projection is available.
// The wrapper must retain the original false result instead of throwing while formatting evidence.
it('preserves a false association when diagnostic projection cannot read a candidate', () => {
  const input = [{}, {}, { provider: 'claude' }, {}] as unknown as Parameters<
    typeof matchesWindowsSourceOriginObserved
  >;
  expect(matchesWindowsSourceOriginObserved(...input)).toBe(false);
});

// A caller-provided stack formatter is never invoked: it cannot replace the original
// source refusal or leak a raw error object, and the refusal keeps an unknown category.
it('rethrows the original source refusal without running a foreign stack formatter', () => {
  const error = new Error('TEST-original');
  let formatted = 0;
  Object.defineProperty(error, 'stack', {
    get() {
      formatted++;
      throw new Error('TEST-private formatter');
    },
  });
  assert.throws(
    () =>
      observeWindowsSourceSelection(() => {
        throw error;
      }, 1),
    (value) => value === error
  );
  expect(formatted).toBe(0);
  expect(state.rows).toEqual([
    { stage: 'guard', checkSite: 'unknown', code: 'unknown', recipeCount: 1, filterCounts: null },
  ]);
});

// A refused association can contain private source material in its input objects.
// Only comparison booleans and finite provider/origin categories may reach the diagnostic sink.
it('excludes private material while retaining failed association relations', () => {
  const input = [
    {},
    { record: { candidate: { claudeConnection: { secret: 'TEST-private-A' } } }, seed: {} },
    { provider: 'claude' },
    { origin: { kind: 'management' }, claudeConnection: { secret: 'TEST-private-B' } },
  ] as unknown as Parameters<typeof matchesWindowsSourceOriginObserved>;
  expect(matchesWindowsSourceOriginObserved(...input)).toBe(false);
  expect(state.rows).toEqual([
    {
      stage: 'association',
      provider: 'claude',
      originKind: 'management',
      associationPresent: false,
      connectionMatches: false,
      transportMatches: true,
      inheritedTransportMatches: true,
      mismatch: 'association',
    },
  ]);
  expect(JSON.stringify(state.rows)).not.toContain('TEST-private');
});

// A selected management source admits exactly its one original profile. A miss keeps the
// original refusal and names only counts, relations and the differing schema field.
it('names why no single original profile matched a selected management source', () => {
  const sha256 = 'a'.repeat(64);
  const seed = {
    provider: 'opencode',
    profileId: 'TEST-profile',
    configRevision: 'TEST-revision',
    executable: { path: 'C:\\TEST-private\\opencode.exe', sha256 },
  };
  const selection = {
    kind: 'management-source',
    sourceId: 'TEST-source',
    revision: 'TEST-source-revision',
    index: 0,
    profileId: seed.profileId,
    configRevision: seed.configRevision,
  };
  const selected = {
    record: { grant: { targetId: selection.sourceId }, revision: selection.revision },
    seed,
  };
  const select = (raw: typeof seed) => {
    const original = {
      provider: 'opencode',
      executable: seed.executable,
      association: { kind: 'management', index: 0, raw },
    };
    const profiles = [original, { provider: 'codex', executable: { sha256: 'b'.repeat(64) } }];
    const input = [profiles, { management: [raw], teams: [] }, selected, selection];
    return {
      original,
      run: () =>
        selectWindowsSourceOriginal(
          ...(input as unknown as Parameters<typeof selectWindowsSourceOriginal>)
        ),
    };
  };
  const exact = select(seed);
  expect(exact.run()).toBe(exact.original);
  expect(state.rows).toEqual([]);
  const differing = select({
    ...seed,
    executable: { path: 'c:\\TEST-private\\opencode.exe', sha256 },
  });
  expect(differing.run).toThrow('Captured Main source custody unavailable');
  expect(state.rows).toEqual([
    {
      stage: 'selection',
      provider: 'opencode',
      selectionKind: 'management-source',
      providerProfiles: 1,
      executableProfiles: 1,
      matches: 0,
      sourceMatches: true,
      indexMatches: true,
      contextMatches: true,
      seedMatches: false,
      seedFields: ['executable'],
    },
  ]);
  expect(JSON.stringify(state.rows)).not.toContain('TEST-private');
});

// Repeated source refusals must not create an unbounded diagnostic stream.
// The retained rows stay finite while every original refusal still reaches its caller.
it('bounds retained refusal diagnostics without swallowing any original error', () => {
  const error = new Error('TEST original refusal');
  for (let index = 0; index < 80; index++)
    assert.throws(
      () =>
        observeWindowsSourceSelection(() => {
          throw error;
        }, 1),
      (value) => value === error
    );
  expect(state.rows.length).toBeGreaterThan(0);
  expect(state.rows.length).toBeLessThanOrEqual(64);
});
