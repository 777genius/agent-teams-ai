/** The A/B/C OpenCode releases one source-selection inputs receipt pins for a single run. */
import assert from 'node:assert/strict';
import { assertOpenCodeV2NextCli, OPENCODE_V2_ORIGINAL_CLI } from './opencode-v2-next-cli.ts';

export type Row = Record<string, unknown>;
const A = '538fcb1b6408c8d4608822acee19f7ff5b3a3eb3383c0633c4f06170857312a7';
const B = '7df4e4136301f16589b0f30bf91a61380fca5f8ef22dd36570f5ebe1d4ec802c';
const INTEGRITY = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
export const record = (value: unknown): Row => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
};
export const text = (value: unknown): string => { assert.equal(typeof value, 'string'); return value as string; };
export const rows = (value: unknown): Row[] => { assert.ok(Array.isArray(value)); return value.map(record); };
export const hash = (value: unknown): string => { const result = text(value); assert.match(result, /^[a-f0-9]{64}$/); return result; };

export function sourceSelectionReleases(inputs: Row, v2: boolean) {
  const original = record(v2 ? inputs.v2 : inputs.v1), next = record(inputs.next);
  // V2 B is the npm latest CLI staged for this run; captured-host Install/Update resolve that same release.
  const versionA = v2 ? OPENCODE_V2_ORIGINAL_CLI : '1.19.4', versionB = v2 ? assertOpenCodeV2NextCli(next.version) : '1.19.5';
  const digestA = v2 ? hash(original.sha256) : A, digestB = v2 ? hash(next.executableSha256) : B;
  assert.equal(original.version, versionA); assert.equal(original.sha256, digestA);
  assert.equal(next.version, versionB); assert.equal(next.executableSha256, digestB);
  // V1 Install gets the pinned B; Update of PATH A follows npm latest C, recorded by the prepare step.
  const latest = v2 ? next : record(inputs.latest), versionC = text(latest.version), digestC = hash(latest.executableSha256);
  assert.ok(versionC !== versionA); assert.match(text(latest.integrity), INTEGRITY);
  const release = (version: string) => version === versionB ? { digest: digestB, integrity: text(next.integrity) }
    : { digest: digestC, integrity: text(latest.integrity) };
  assert.equal(next.packageName, v2 ? '@opencode/cli-linux-x64' : 'opencode-linux-x64');
  assert.match(text(next.integrity), INTEGRITY);
  return { original, next, versionA, versionB, versionC, digestA, digestB, release };
}
