// @vitest-environment node
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { transformWithEsbuild } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveGetTokOrigin } from './GetTokBuildOrigin';

const loadCompiled = createRequire(import.meta.url);

async function compiledOrigin(buildOrigin: string, runtimeOrigin?: string): Promise<string> {
  const source = readFileSync(new URL('./GetTokBuildOrigin.ts', import.meta.url), 'utf8');
  const compiled = await transformWithEsbuild(source, 'GetTokBuildOrigin.ts', {
    loader: 'ts',
    format: 'cjs',
    define: { __GETTOK_ORIGIN__: JSON.stringify(buildOrigin) },
  });
  const directory = await mkdtemp(join(tmpdir(), 'TEST-gettok-build-origin-'));
  const file = join(directory, 'GetTokBuildOrigin.cjs');
  try {
    await writeFile(file, compiled.code, { flag: 'wx' });
    vi.stubEnv('AGENT_TEAMS_GETTOK_ORIGIN', runtimeOrigin);
    const module = loadCompiled(file) as typeof import('./GetTokBuildOrigin');
    return module.resolveGetTokOrigin();
  } finally {
    delete loadCompiled.cache[file];
    await rm(directory, { recursive: true, force: true });
  }
}

afterEach(() => vi.unstubAllEnvs());

describe('GetTok origin in packaged Main', () => {
  it('keeps the approved default or build origin and permits the fixture override', async () => {
    expect(await compiledOrigin('https://gettok.test')).toBe('https://gettok.test');
    expect(await compiledOrigin('https://gettok.test', 'http://127.0.0.1:43123')).toBe(
      'http://127.0.0.1:43123'
    );
    expect(await compiledOrigin('https://gettok.test', '')).toBe('https://gettok.test');
    expect(await compiledOrigin('')).toBe('https://gettok.org');
    expect(await compiledOrigin('  ', '  ')).toBe('https://gettok.org');
    expect(await compiledOrigin('', ' http://127.0.0.1:43123 ')).toBe('http://127.0.0.1:43123');
  });

  it('works when Vitest has no injected build global', () => {
    expect(resolveGetTokOrigin('')).toBe('https://gettok.org');
    expect(resolveGetTokOrigin('  ')).toBe('https://gettok.org');
    expect(resolveGetTokOrigin('http://127.0.0.1:43123')).toBe('http://127.0.0.1:43123');
  });
});
