/**
 * TEST B input for the V2 source-selection proof. Captured-host Install/Update resolves the npm
 * `latest` stable V2 CLI (same as main); the qualified 2.1.4 engine still executes. OpenCode ships
 * V2 CLI releases every few days, so B is resolved once per run and every later check compares
 * against that one staged release instead of a hardcoded version that goes stale.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export const OPENCODE_V2_ORIGINAL_CLI = '2.0.21';
/** Root packages whose npm `latest` a source-selection run stages once and must not drift from. */
export type OpenCodeNpmLatestPackage = '@opencode/cli' | 'opencode-ai';
const STABLE_V2 = /^2\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

/** A stable V2 CLI strictly newer than the original A input. */
export function assertOpenCodeV2NextCli(version: unknown): string {
  assert.ok(typeof version === 'string' && STABLE_V2.test(version),
    `npm latest @opencode/cli ${String(version)} is not a stable 2.x CLI; the captured-host selector would fall back, so update this TEST resolver`);
  const [, minor, patch] = version.split('.').map(Number);
  const [, minorA, patchA] = OPENCODE_V2_ORIGINAL_CLI.split('.').map(Number);
  assert.ok(minor! > minorA! || (minor === minorA && patch! > patchA!),
    `npm latest @opencode/cli ${version} is not newer than the original A ${OPENCODE_V2_ORIGINAL_CLI}`);
  return version;
}

async function readNpmLatest(name: OpenCodeNpmLatestPackage): Promise<unknown> {
  const url = `https://registry.npmjs.org/-/package/${encodeURIComponent(name)}/dist-tags`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.ok(response.ok, `npm dist-tags lookup for ${name} failed with HTTP ${response.status}`);
  return (await response.json() as { latest?: unknown }).latest;
}

export async function readNpmLatestOpenCodeV2Cli(): Promise<string> {
  return assertOpenCodeV2NextCli(await readNpmLatest('@opencode/cli'));
}

/** Turns a mid-run npm release into an explicit drift failure instead of a later UI timeout. */
export async function assertOpenCodeNpmLatestCurrent(name: OpenCodeNpmLatestPackage, staged: string): Promise<void> {
  const latest = await readNpmLatest(name);
  assert.equal(latest, staged,
    `npm latest ${name} moved from staged ${staged} to ${String(latest)} during this run; rerun the job to stage the new release`);
}

/** npm can publish the root CLI before its platform package; staging then fails with a clear cause. */
async function assertLinuxX64CliPublished(version: string): Promise<void> {
  const name = '@opencode/cli-linux-x64';
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
    { redirect: 'error', signal: AbortSignal.timeout(15000) });
  await response.body?.cancel();
  assert.ok(response.ok, `npm latest @opencode/cli ${version} has no ${name}@${version} yet ` +
    `(HTTP ${response.status}); rerun the job once the platform package is published`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = await readNpmLatestOpenCodeV2Cli();
  await assertLinuxX64CliPublished(version);
  process.stdout.write(`${version}\n`);
}
