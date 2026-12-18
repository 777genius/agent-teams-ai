/**
 * TEST B input for the V2 source-selection proof. Captured-host Install/Update resolves the npm
 * `latest` stable V2 CLI (same as main); the qualified 2.1.4 engine still executes. OpenCode ships
 * V2 CLI releases every few days, so B is resolved once per run and every later check compares
 * against that one staged release instead of a hardcoded version that goes stale.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export const OPENCODE_V2_ORIGINAL_CLI = '2.0.21';
const DIST_TAGS_URL = 'https://registry.npmjs.org/-/package/%40opencode%2Fcli/dist-tags';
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

export async function readNpmLatestOpenCodeV2Cli(): Promise<string> {
  const response = await fetch(DIST_TAGS_URL, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.ok(response.ok, `npm dist-tags lookup for @opencode/cli failed with HTTP ${response.status}`);
  return assertOpenCodeV2NextCli((await response.json() as { latest?: unknown }).latest);
}

/** Turns a mid-run npm release into an explicit drift failure instead of a later UI timeout. */
export async function assertOpenCodeV2NextCliCurrent(staged: string): Promise<void> {
  const latest = await readNpmLatestOpenCodeV2Cli();
  assert.equal(latest, staged,
    `npm latest @opencode/cli moved from staged ${staged} to ${latest} during this run; rerun the job to stage the new release`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(`${await readNpmLatestOpenCodeV2Cli()}\n`);
