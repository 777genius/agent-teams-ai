import crypto, { createHash } from 'node:crypto';
import fs, { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { TeamOwnerStore } from '../../dist/adapters/team/TeamOwnerStore.js';

import { managementDigest } from '../../dist/management/identity.js';
import type { LocalModelReadinessOrigin, NativeLocalReadinessEvidence, ReadinessSourceReference } from '../../dist/management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../../dist/management/profile.js';

/** Independent historical fixture material, never used to issue a fresh production reference. */
export function legacyReadinessReference(path: string, root: string): ReadinessSourceReference {
  const directories: unknown[] = [];
  let directory = parse(path).root;
  for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
    if (part) directory = join(directory, part);
    let stat;
    try { stat = lstatSync(directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { path, root, present: false, digest: managementDigest({ path, root, directories, missing: directory }) };
    }
    directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
  }
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, root, present: false, digest: managementDigest({ path, root, directories, missing: path }) };
  }
  return { path, root, present: true, digest: managementDigest({ path, root, directories,
    file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
    bytes: createHash('sha256').update(readFileSync(path)).digest('hex') }) };
}

export function readinessOriginFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-readiness-origin-')));
  const home = join(root, 'home'), cwd = join(root, 'workspace'), data = join(root, 'data');
  for (const path of [home, cwd, data, join(home, '.config'), join(home, '.config', 'opencode')])
    mkdirSync(path, { mode: 0o700 });
  const providerId = 'test-provider', modelId = 'TEST-model', baseUrl = 'http://127.0.0.1:12345/v1';
  const path = join(cwd, 'opencode.json');
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({
    provider: { [providerId]: { npm: '@ai-sdk/openai-compatible', options: { baseURL: baseUrl,
      apiKey: 'TEST-inline-readiness-key' }, models: { [modelId]: { name: modelId } } } },
  }))]);
  writeFileSync(path, bytes, { mode: 0o600 });
  const profile: OpenCodeManagementProfile = {
    provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision', cwd,
    accountBinding: 'TEST-account', executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: data },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 30000, modelProbeTimeoutMs: 60000,
  };
  const input = { commandId: 'TEST-probe', profileId: profile.profileId,
    configRevision: profile.configRevision, context: 'd'.repeat(64), providerId, modelId };
  const names = ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'];
  const origin: LocalModelReadinessOrigin = {
    schemaVersion: 1, kind: 'team', ownerDigest: '1'.repeat(64), contextId: 'TEST-context',
    commandId: 'TEST-action', selectionDigest: '2'.repeat(64),
    workspaces: [{ path: cwd, project: { selectedPath: path, invalid: false,
      sources: names.map(name => legacyReadinessReference(join(cwd, name), cwd)),
      providers: [{ providerId, baseUrl, preset: 'custom', hasConfiguredApiKey: true }] },
      global: { notConsulted: 'project-precedence' } }],
    approval: { notConsulted: 'no-private-target' },
  };
  const anchor = (value: LocalModelReadinessOrigin, expiresAt = Date.now() + 60000) => ({
    ownerDigest: value.ownerDigest, contextId: value.contextId, commandId: value.commandId,
    selectionDigest: value.selectionDigest, originDigest: managementDigest(value),
    anchorCommandId: input.commandId, expiresAt,
  });
  return { root, home, cwd, data, path, bytes, providerId, modelId, baseUrl, profile, input, origin,
    anchor, close: () => rmSync(root, { recursive: true, force: true }) };
}

export const readinessEvidence: NativeLocalReadinessEvidence = {
  schemaVersion: 1, ordinary: 'confirmed', coordination: 'compatible', decision: 'allow', reasons: [],
  routeDigest: '3'.repeat(64), configurationDigest: '4'.repeat(64), accountDigest: '5'.repeat(64),
  metadata: { provider: 'custom', tools: true, modelListed: true, contextTokens: null,
    parameterCount: null, configuredContextTokens: null, trainedContextTokens: null, contextSource: 'unknown' },
};

/** Observes and optionally gates the real crypto callback. It never supplies a fabricated derivation. */
export function observeReadinessCrypto(domain = 'agent-teams/readiness-source/v2') {
  const descriptor = Object.getOwnPropertyDescriptor(crypto, 'scrypt')!;
  const original = crypto.scrypt;
  const materials: Record<string, unknown>[] = [];
  const fingerprints: string[] = [];
  let restored = false;
  let next: ((resume: () => void) => void) | undefined;
  let release: (() => void) | undefined;
  const wrapped = ((...args: unknown[]) => {
    const body = args[0];
    const material: unknown = Buffer.isBuffer(body) ? JSON.parse(body.toString()) : null;
    const selected = material && typeof material === 'object' &&
      'domain' in material && material.domain === domain;
    if (selected) materials.push(structuredClone(material as Record<string, unknown>));
    const gate = selected ? next : undefined;
    if (selected) {
      if (gate) next = undefined;
      const callback = args.at(-1) as (error: Error | null, result: Buffer) => void;
      args[args.length - 1] = (error: Error | null, result: Buffer) => {
        if (!error) fingerprints.push(result.toString('hex'));
        let used = false;
        release = () => { if (!used) { used = true; callback(error, result); } };
        if (gate && !restored) gate(release); else release();
      };
    }
    Reflect.apply(original, crypto, args);
  }) as typeof crypto.scrypt;
  Object.defineProperty(crypto, 'scrypt', { ...descriptor, value: wrapped });
  syncBuiltinESMExports();
  return { materials, fingerprints,
    holdNext: () => {
      const entered = Promise.withResolvers<() => void>();
      next = resume => entered.resolve(resume);
      return entered.promise;
    },
    restore: () => { restored = true; next = undefined; release?.(); Object.defineProperty(crypto, 'scrypt', descriptor); syncBuiltinESMExports(); },
  };
}

type SavedProbeCostCase = 'adjacent-current' | 'config-replacement' | 'child-fresh';
/** Best-effort timing of original TEST calls only; inclusive rows are not additive or CPU time. */
export function observeSavedProbeCost(label: SavedProbeCostCase | undefined,
  run: (t: TestContext) => Promise<void>): (t: TestContext) => Promise<void> {
  if (label !== 'adjacent-current' && label !== 'config-replacement' && label !== 'child-fresh') return run;
  return async t => {
    const names = ['header.read', 'team.namespace', 'fs.realpathSync', 'fs.lstatSync', 'fs.openSync',
      'fs.fstatSync', 'fs.readSync', 'fs.readFileSync', 'fs.readdirSync', 'fs.closeSync', 'scrypt'] as const;
    type Name = typeof names[number];
    const rows = new Map<Name, { calls: number; throws: number; wallMs: number; maxMs: number }>(
      names.map(name => [name, { calls: 0, throws: 0, wallMs: 0, maxMs: 0 }]));
    const restore: (() => void)[] = [];
    let active = true, incomplete = false, clockUnavailable = false, depth = 0, syncUnionMs = 0;
    let callbacks = 0, pending = 0, callbackErrors = 0;
    const now = () => {
      try { const value = performance.now(); if (Number.isFinite(value)) return value; } catch { /* diagnostic only */ }
      incomplete = true; clockUnavailable = true; return undefined;
    };
    const elapsed = (start: number | undefined) => {
      const end = now();
      if (start !== undefined && end !== undefined && end >= start) return end - start;
      incomplete = true; clockUnavailable = true; return 0;
    };
    const record = (name: Name, duration: number) => {
      const row = rows.get(name)!; row.wallMs += duration; row.maxMs = Math.max(row.maxMs, duration);
    };
    const install = (owner: object, key: string, name: Name) => {
      const descriptor = Object.getOwnPropertyDescriptor(owner, key);
      if (!descriptor || typeof descriptor.value !== 'function') { incomplete = true; return; }
      const original = descriptor.value as (...args: unknown[]) => unknown, row = rows.get(name)!;
      const wrapped = function(this: unknown, ...args: unknown[]): unknown {
        if (!active) return Reflect.apply(original, this, args);
        row.calls++;
        const start = now();
        if (name === 'scrypt') {
          const callback = args.at(-1);
          let settled = false, tracked = false;
          if (typeof callback === 'function') {
            tracked = true; pending++;
            args[args.length - 1] = function(this: unknown, ...values: unknown[]) {
              if (active) {
                if (settled) incomplete = true;
                else {
                  settled = true; pending--; callbacks++; if (values[0] != null) callbackErrors++;
                  record(name, elapsed(start));
                }
              }
              return Reflect.apply(callback, this, values);
            };
          } else incomplete = true;
          try { return Reflect.apply(original, this, args); }
          catch (error) {
            row.throws++;
            if (!settled) { settled = true; if (tracked) pending--; record(name, elapsed(start)); }
            throw error;
          }
        }
        const outer = depth++ === 0;
        try { return Reflect.apply(original, this, args); }
        catch (error) { row.throws++; throw error; }
        finally {
          depth--; const duration = elapsed(start); record(name, duration);
          if (outer) syncUnionMs += duration;
        }
      };
      const native = Object.getOwnPropertyDescriptor(original, 'native');
      if (native) Object.defineProperty(wrapped, 'native', native);
      Object.defineProperty(owner, key, { ...descriptor, value: wrapped });
      restore.push(() => {
        if (Object.getOwnPropertyDescriptor(owner, key)?.value !== wrapped) { incomplete = true; return; }
        Object.defineProperty(owner, key, descriptor);
      });
    };
    try {
      install(FileHostFingerprintIdentity.prototype, 'read', 'header.read');
      install(TeamOwnerStore.prototype, 'validateNamespace', 'team.namespace');
      for (const key of ['realpathSync', 'lstatSync', 'openSync', 'fstatSync', 'readSync',
        'readFileSync', 'readdirSync', 'closeSync'] as const) install(fs, key, `fs.${key}`);
      install(crypto, 'scrypt', 'scrypt');
      syncBuiltinESMExports();
    } catch { incomplete = true; }
    const start = now();
    try { await run(t); }
    finally {
      const wallMs = elapsed(start); active = false;
      for (const restoreOriginal of restore.reverse()) {
        try { restoreOriginal(); } catch { incomplete = true; }
      }
      try { syncBuiltinESMExports(); } catch { incomplete = true; }
      try {
        const bound = (value: number, maximum: number) => {
          if (!Number.isFinite(value) || value < 0 || value > maximum) {
            incomplete = true; return null;
          }
          return Math.round(value);
        };
        const projected = names.map(name => {
          const row = rows.get(name)!;
          return { name, calls: bound(row.calls, 1e9), throws: bound(row.throws, 1e9),
            inclusiveWallMs: clockUnavailable ? null : bound(row.wallMs, 86400000),
            maxWallMs: clockUnavailable ? null : bound(row.maxMs, 86400000) };
        });
        const timing = { wallMs: clockUnavailable ? null : bound(wallMs, 86400000),
          syncUnionWallMs: clockUnavailable ? null : bound(syncUnionMs, 86400000),
          callbacks: bound(callbacks, 1e9), pending: bound(pending, 1e9), callbackErrors: bound(callbackErrors, 1e9) };
        const value = { savedProbeCost: { case: label, coverage: 'observed-original-ports/best-effort',
          incomplete: incomplete || pending !== 0, inclusiveRowsAreAdditive: false, ...timing, rows: projected } };
        const text = JSON.stringify(value);
        t.diagnostic(Buffer.byteLength(text) <= 4096 ? text : JSON.stringify({
          savedProbeCost: { case: label, coverage: 'observed-original-ports/best-effort', incomplete: true, truncated: true },
        }));
      } catch { /* Observation cannot replace the original test result or error. */ }
    }
  };
}
