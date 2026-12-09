import crypto, { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse, sep } from 'node:path';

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
