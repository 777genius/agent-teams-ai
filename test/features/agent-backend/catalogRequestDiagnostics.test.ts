import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';

import { createOpenCodeCatalogDiagnostic } from '../../../packages/legacy-agent-host/src/adapters/providers/createClaudeCloseDiagnostic';
import { type ProviderManagementOperationPorts, readProviderCatalog } from '../../../packages/legacy-agent-host/src/composition/createProviderManagementMethods';
import * as catalogFailureDiagnostics from '../../../packages/legacy-agent-host/src/diagnostics/catalogFailure';
import { createCapturedHostDiagnostics, observeCapturedCatalogRequest } from '../../../src/features/agent-backend/main/infrastructure/createCapturedHostDiagnostics';
import { decodeClaudeCloseDiagnostics, type OpenCodeCatalogDiagnostic } from '../../../src/features/agent-backend/main/infrastructure/decodeClaudeCloseDiagnostics';
import { addLogSink } from '../../../src/shared/utils/logger';

const requestId = '12345678-1234-4123-8123-123456789abc';
const requestIdHash = createHash('sha256').update(requestId, 'utf8').digest('hex');
const prefix = 'legacy-agent-host: opencode-catalog ';
const phases = ['queued', 'joined', 'started', 'returned'] as const;
const inputs = [
  [{ providerId: 'TEST-private-provider', includeModels: true }, 'explicit-provider'],
  [{ includeModels: true }, 'include-models'],
  [{ includeModels: false }, 'directory'],
  [{ runtimeOnly: true }, 'runtime'],
] as const;

for (const [input, inputKind] of inputs) it(`joins the original ${inputKind} RPC through the actual collector`, () => {
  const records: OpenCodeCatalogDiagnostic[] = [];
  const remove = addLogSink(entry => {
    if (entry.namespace === 'Host:OpenCodeCatalog') records.push(entry.args[1] as OpenCodeCatalogDiagnostic);
  });
  try {
    observeCapturedCatalogRequest(requestId, 'management.catalog', { ...input, profileId: 'TEST-private-profile' });
    const collect = createCapturedHostDiagnostics(() => 42);
    const observe = createOpenCodeCatalogDiagnostic(requestId, input, line => collect(Buffer.from(line)));
    for (const phase of phases) observe(phase);
    expect(records.map(record => record.phase)).toEqual(['main-admitted', ...phases]);
    expect(records.every(record => record.requestIdHash === requestIdHash && record.inputKind === inputKind)).toBe(true);
    expect(JSON.stringify(records)).not.toMatch(/12345678|TEST-private/);
  } finally { remove(); }
});

it('does not invent identity or catalog methods and isolates observer exceptions', () => {
  const lines: string[] = [], records: OpenCodeCatalogDiagnostic[] = [];
  for (const id of [undefined, 17]) {
    for (const phase of phases) createOpenCodeCatalogDiagnostic(id, {}, line => lines.push(line))(phase);
    observeCapturedCatalogRequest(id, 'management.catalog', {}, value => records.push(value));
  }
  observeCapturedCatalogRequest(requestId, 'runtime.source.management.catalog', {}, value => records.push(value));
  createOpenCodeCatalogDiagnostic(requestId, {}, line => lines.push(line))('main-admitted' as typeof phases[number]);
  expect(lines).toEqual([]); expect(records).toEqual([]);
  const fail = () => { throw new Error('TEST private sink failure'); };
  expect(() => observeCapturedCatalogRequest(requestId, 'management.catalog', {}, fail)).not.toThrow();
  const observe = createOpenCodeCatalogDiagnostic(requestId, {}, fail);
  for (const phase of phases) expect(() => observe(phase)).not.toThrow();
});

it('does not reread accessor input after original request serialization', () => {
  let reads = 0;
  const params = { get providerId() { reads++; return 'TEST-provider'; }, get includeModels() { reads++; return true; } };
  JSON.stringify(params);
  const originalReads = reads, records: OpenCodeCatalogDiagnostic[] = [];
  observeCapturedCatalogRequest(requestId, 'management.catalog', params, value => records.push(value));
  expect(reads).toBe(originalReads); expect(records).toEqual([]);
});

it('keeps catalog framing closed, bounded and separate from all custody/lifecycle sinks', async () => {
  const records: OpenCodeCatalogDiagnostic[] = [];
  let otherCalls = 0;
  const other = () => { otherCalls++; };
  const decode = decodeClaudeCloseDiagnostics(other, other, other, other, other, other, value => { records.push(value); });
  const value = { requestIdHash, inputKind: 'directory', phase: 'queued' };
  const frame = (data: unknown) => `${prefix}${JSON.stringify(data)}\n`;
  for (const invalid of [{ ...value, requestIdHash: requestId }, { ...value, inputKind: 'secret' },
    { ...value, phase: 'main-admitted' }, { ...value, raw: 'TEST-secret' }]) decode(Buffer.from(frame(invalid)));
  decode(Buffer.from(`${prefix}${' '.repeat(256)}${JSON.stringify(value)}\n`));
  for (const byte of Buffer.from(frame(value))) decode(Buffer.from([byte]));
  expect(records).toEqual([value]); expect(Object.isFrozen(records[0])).toBe(true); expect(otherCalls).toBe(0);
  let failedSinks = 0;
  const throwing = decodeClaudeCloseDiagnostics(other, undefined, undefined, undefined, undefined, undefined, () => {
    if (++failedSinks === 1) throw new Error('TEST sink');
    return Promise.reject(new Error('TEST sink'));
  });
  expect(() => throwing(Buffer.from(frame(value) + frame(value)))).not.toThrow();
  await Promise.resolve(); expect(failedSinks).toBe(2); expect(otherCalls).toBe(0);
});

const failureInputs = inputs.filter(([, inputKind]) => inputKind !== 'runtime');
const preparationPhases = ['prepare-source-failed', 'prepare-target-profile-failed',
  'prepare-win-launcher-failed', 'prepare-final-current-failed'] as const;
const failurePhases = ['capture-failed', 'initialize-failed', 'prepare-failed',
  'admission-failed', 'v1-read-failed', 'v1-result-failed', ...preparationPhases] as const;
const launcherPreparationPhases = ['prepare-win-local-failed', 'prepare-win-bridge-failed',
  'prepare-win-request-failed', 'prepare-win-reply-refused', 'prepare-win-reply-unknown',
  'prepare-win-reply-invalid', 'prepare-win-reply-unavailable',
  'prepare-win-settlement-failed', 'prepare-win-post-failed'] as const;

for (const [name, selectedPhases] of [
  ['passes finite preparation failures through the original catalog collector without private values', failurePhases],
  ['passes finite launcher failures through the original catalog collector without private values', launcherPreparationPhases],
] as const) it(name, async () => {
  vi.resetModules();
  const { createCatalogFailureDiagnostic } = await import('../../../packages/legacy-agent-host/src/diagnostics/catalogFailure');
  const records: OpenCodeCatalogDiagnostic[] = [], lines: string[] = [];
  const remove = addLogSink(entry => {
    if (entry.namespace === 'Host:OpenCodeCatalog') records.push(entry.args[1] as OpenCodeCatalogDiagnostic);
  });
  vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '1');
  try {
    const collect = createCapturedHostDiagnostics(() => 42);
    // The Host failure collector keeps 32 lines; the runtime kind is covered separately below.
    for (const [input, inputKind] of failureInputs) {
      const observe = createCatalogFailureDiagnostic(requestId, input, line => {
        lines.push(line); collect(Buffer.from(line));
      });
      for (const phase of selectedPhases) observe(phase);
      expect(records.slice(-selectedPhases.length)).toEqual(selectedPhases.map(phase => ({ requestIdHash, inputKind, phase, hostPid: 42 })));
    }
    expect(records).toHaveLength(failureInputs.length * selectedPhases.length);
    expect(lines.every(line => Buffer.byteLength(line, 'utf8') <= 193)).toBe(true);
    expect(JSON.stringify(records)).not.toMatch(/12345678|TEST-private/);
  } finally { remove(); vi.unstubAllEnvs(); }
});

it('names a runtime identity read in Host failure diagnostics', async () => {
  vi.resetModules();
  const { createCatalogFailureDiagnostic } = await import('../../../packages/legacy-agent-host/src/diagnostics/catalogFailure');
  const lines: string[] = [];
  vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '1');
  try {
    createCatalogFailureDiagnostic(requestId, { runtimeOnly: true }, line => { lines.push(line); })('v1-read-failed');
    expect(lines).toEqual([`${prefix}${JSON.stringify({ requestIdHash, inputKind: 'runtime', phase: 'v1-read-failed' })}\n`]);
  } finally { vi.unstubAllEnvs(); }
});

it('requires the exact TEST flag and skips accessor or proxy inputs without inspecting them', async () => {
  vi.resetModules();
  const { createCatalogFailureDiagnostic } = await import('../../../packages/legacy-agent-host/src/diagnostics/catalogFailure');
  const lines: string[] = [];
  const write = (line: string) => { lines.push(line); };
  let reads = 0;
  try {
    for (const flag of ['', '0', 'true', 'TEST-secret']) {
      vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', flag);
      createCatalogFailureDiagnostic(requestId, {}, write)('capture-failed');
    }
    vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '1');
    const accessor = { get providerId() { reads++; throw new Error('TEST-secret'); } };
    const proxy = new Proxy({}, { getOwnPropertyDescriptor() { reads++; throw new Error('TEST-secret'); } });
    for (const input of [accessor, proxy]) createCatalogFailureDiagnostic(requestId, input, write)('capture-failed');
    for (const id of [undefined, 17]) createCatalogFailureDiagnostic(id, {}, write)('capture-failed');
    const observe = createCatalogFailureDiagnostic(requestId, {}, write);
    observe(undefined);
    observe('TEST-secret' as typeof failurePhases[number]);
    expect(reads).toBe(0); expect(lines).toEqual([]);
    observe('capture-failed');
    expect(lines).toHaveLength(1);
    const throwing = createCatalogFailureDiagnostic(requestId, {}, () => { throw new Error('TEST sink'); });
    expect(() => throwing('v1-read-failed')).not.toThrow();
  } finally { vi.unstubAllEnvs(); }
});

it('caps finite failure observations across requests with one final truncation frame', async () => {
  vi.resetModules();
  const { createCatalogFailureDiagnostic } = await import('../../../packages/legacy-agent-host/src/diagnostics/catalogFailure');
  const lines: string[] = [], records: OpenCodeCatalogDiagnostic[] = [];
  const decode = decodeClaudeCloseDiagnostics(() => {}, undefined, undefined, undefined, undefined, undefined,
    value => { records.push(value); });
  vi.stubEnv('LEGACY_DESKTOP_STARTUP_DIAGNOSTICS', '1');
  try {
    for (let index = 0; index < 40; index++) {
      const observe = createCatalogFailureDiagnostic(`TEST-request-${index}`, {}, line => lines.push(line));
      observe('v1-read-failed');
    }
    expect(lines).toHaveLength(33);
    for (const line of lines) decode(Buffer.from(line));
    expect(records.map(value => value.phase)).toEqual([
      ...Array(32).fill('v1-read-failed'), 'failure-truncated',
    ]);
    expect(records.every(Object.isFrozen)).toBe(true);
    expect(lines.every(line => Buffer.byteLength(line, 'utf8') <= 193)).toBe(true);
    expect(lines.join('')).not.toContain('TEST-request-');
    const value = { requestIdHash, inputKind: 'directory', phase: 'v1-read-failed' };
    for (const invalid of [{ ...value, phase: 'unknown-private-error' }, { ...value, code: 'TEST-secret' },
      { ...value, inputKind: 'TEST-secret' }, { ...value, requestIdHash: requestId }])
      decode(Buffer.from(`${prefix}${JSON.stringify(invalid)}\n`));
    expect(records).toHaveLength(33);
  } finally { vi.unstubAllEnvs(); }
});

function catalogBoundaryFixture(failAt?: string, preparationPhase?: catalogFailureDiagnostics.CatalogPreparationPhase) {
  const calls: string[] = [];
  const refusal = Object.freeze(Object.defineProperties({}, {
    message: { get() { throw new Error('The original private error must not be inspected'); } },
    code: { get() { throw new Error('The original private error must not be inspected'); } },
    stack: { get() { throw new Error('The original private error must not be inspected'); } },
  }));
  const step = (name: string) => { calls.push(name); if (name === failAt) throw refusal; };
  const profile = { provider: 'opencode', nativeGeneration: 'v1', profileId: 'TEST-private-profile',
    configRevision: 'TEST-private-revision', timeoutMs: 5000 };
  const processSelection = { assertCurrent() { step('prepared-current'); } };
  const result = { profileId: profile.profileId, configRevision: profile.configRevision,
    configuredDefaultModelId: null, providers: [] };
  const ports = {
    assertCurrent() { step('current'); },
    captureNativeSelection(input: unknown) {
      step('capture'); expect(input).toEqual({ profileId: profile.profileId, configRevision: profile.configRevision });
      return {
        async prepare(current: () => void,
          target: (selected: typeof profile, check: () => void) => unknown,
          deadline: (selected: typeof profile) => number,
          observePreparation?: (phase: catalogFailureDiagnostics.CatalogPreparationPhase) => void) {
          if (preparationPhase !== undefined) observePreparation?.(preparationPhase);
          step('prepare'); current();
          expect(deadline(profile)).toBe(6000);
          await target(profile, current);
          return processSelection;
        },
      };
    },
    async initializeProfiles() { step('initialize'); },
    async prepareProfileTarget(selected: unknown, current: unknown) {
      step('target'); expect(selected).toBe(profile); expect(typeof current).toBe('function');
    },
    select(id: string, revision: string) {
      step('select'); expect([id, revision]).toEqual([profile.profileId, profile.configRevision]); return profile;
    },
    async withV1Host(selected: unknown, operation: unknown, action: unknown) {
      step('v1-read'); expect(selected).toBe(profile);
      expect(operation).toEqual({ deadline: 6000, processSelection }); expect(typeof action).toBe('function');
      return result;
    },
    assertWriter() { step('writer'); },
    get sealed() { step('sealed'); return false; },
  };
  return { calls, refusal, result, ports, input: { profileId: profile.profileId, configRevision: profile.configRevision } };
}

const catalogCalls = ['current', 'capture', 'initialize', 'prepare', 'current', 'target',
  'prepared-current', 'select', 'v1-read', 'writer', 'sealed'];
for (const [failure, phase] of [
  ['capture', 'capture-failed'], ['initialize', 'initialize-failed'], ['prepare', 'prepare-failed'],
  ['prepared-current', 'admission-failed'], ['v1-read', 'v1-read-failed'], ['writer', 'v1-result-failed'],
] as const) it(`observes only the original ${failure} refusal and rethrows that exact object`, async () => {
  const observations: (catalogFailureDiagnostics.CatalogFailurePhase | undefined)[] = [];
  const observer = vi.spyOn(catalogFailureDiagnostics, 'createCatalogFailureDiagnostic')
    .mockReturnValue(value => { observations.push(value); });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const fixture = catalogBoundaryFixture(failure);
  try {
    await expect(readProviderCatalog(fixture.ports as unknown as ProviderManagementOperationPorts,
      fixture.input, requestId)).rejects.toBe(fixture.refusal);
    expect(fixture.calls).toEqual(catalogCalls.slice(0, catalogCalls.indexOf(failure) + 1));
    expect(observations).toEqual([phase]);
    expect(observer).toHaveBeenCalledExactlyOnceWith(requestId, fixture.input);
  } finally { observer.mockRestore(); clock.mockRestore(); }
});

for (const phase of [...preparationPhases, ...launcherPreparationPhases]) it(`retains ${phase} only on the original preparation failure`, async () => {
  const observe = vi.fn();
  const observer = vi.spyOn(catalogFailureDiagnostics, 'createCatalogFailureDiagnostic').mockReturnValue(observe);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const failed = catalogBoundaryFixture('prepare', phase), successful = catalogBoundaryFixture(undefined, phase);
  try {
    await expect(readProviderCatalog(failed.ports as unknown as ProviderManagementOperationPorts,
      failed.input, requestId)).rejects.toBe(failed.refusal);
    expect(failed.calls).toEqual(catalogCalls.slice(0, 4));
    expect(observe).toHaveBeenCalledExactlyOnceWith(phase);
    observe.mockClear();
    const result = await readProviderCatalog(successful.ports as unknown as ProviderManagementOperationPorts,
      successful.input, requestId);
    expect(result).toEqual({ ...successful.result, runtime: { generation: 'v1' } });
    expect(successful.calls).toEqual(catalogCalls); expect(observe).not.toHaveBeenCalled();
    expect(clock).toHaveBeenCalledTimes(3);
  } finally { observer.mockRestore(); clock.mockRestore(); }
});

it('keeps original catalog success, deadline and final writer/sealed checks without failure frames', async () => {
  const observe = vi.fn();
  const observer = vi.spyOn(catalogFailureDiagnostics, 'createCatalogFailureDiagnostic').mockReturnValue(observe);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const fixture = catalogBoundaryFixture();
  try {
    const result = await readProviderCatalog(fixture.ports as unknown as ProviderManagementOperationPorts,
      fixture.input, requestId);
    expect(result).toEqual({ ...fixture.result, runtime: { generation: 'v1' } });
    expect(fixture.calls).toEqual(catalogCalls); expect(observe).not.toHaveBeenCalled();
    expect(clock).toHaveBeenCalledTimes(2);
  } finally { observer.mockRestore(); clock.mockRestore(); }
});

it('keeps the original expired admission refusal before native work and reports only its boundary', async () => {
  const observe = vi.fn();
  const observer = vi.spyOn(catalogFailureDiagnostics, 'createCatalogFailureDiagnostic').mockReturnValue(observe);
  const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValue(6000);
  const fixture = catalogBoundaryFixture();
  try {
    await expect(readProviderCatalog(fixture.ports as unknown as ProviderManagementOperationPorts,
      fixture.input, requestId)).rejects.toMatchObject({ code: 'held' });
    expect(fixture.calls).toEqual(catalogCalls.slice(0, 8));
    expect(observe).toHaveBeenCalledExactlyOnceWith('admission-failed');
    expect(clock).toHaveBeenCalledTimes(2);
  } finally { observer.mockRestore(); clock.mockRestore(); }
});
