import { appendFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha = /^[a-f0-9]{40}$/;
const defaultScopes = JSON.parse(
  readFileSync(new URL('./opencode-packaged-scopes.json', import.meta.url), 'utf8')
);

// An unknown diff never suppresses an existing native qualification.
export function selectPackagedScopes(paths, scopes = defaultScopes) {
  if (!Array.isArray(paths) || paths.length === 0) return { v1: true, v2: true };
  const matches = (patterns) =>
    paths.some((path) => patterns.some((pattern) => posix.matchesGlob(path, pattern)));
  const result = { v1: matches(scopes.v1), v2: matches(scopes.v2) };
  return result.v1 || result.v2 ? result : { v1: true, v2: true };
}

export function selectPrDiff(base, head, cwd) {
  if (!sha.test(base || '') || !sha.test(head || '')) return { v1: true, v2: true };
  const result = spawnSync(
    'git',
    ['diff', '--name-only', '-z', '--no-renames', `${base}...${head}`],
    {
      encoding: 'utf8',
      cwd,
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  if (result.error || result.status !== 0 || !result.stdout.endsWith('\0'))
    return { v1: true, v2: true };
  return selectPackagedScopes(result.stdout.split('\0').filter(Boolean));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const selected =
    process.env.AUTO_PR === 'true'
      ? selectPrDiff(process.env.PR_BASE_SHA, process.env.PR_HEAD_SHA)
      : {
          v1: process.env.V2_SUPPORT_REPAIR !== 'true',
          v2: process.env.V2_SUPPORT_REPAIR === 'true',
        };
  if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required');
  appendFileSync(process.env.GITHUB_OUTPUT, `v1=${selected.v1}\nv2=${selected.v2}\n`);
}
