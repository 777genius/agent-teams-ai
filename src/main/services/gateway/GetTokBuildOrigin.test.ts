// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { transformWithEsbuild } from 'vite';
import { describe, expect, it } from 'vitest';

import { resolveGetTokOrigin } from './GetTokBuildOrigin';

async function compiledOrigin(
  buildOrigin: string,
  runtimeOrigin?: string
): Promise<string | undefined> {
  const source = readFileSync(new URL('./GetTokBuildOrigin.ts', import.meta.url), 'utf8');
  const compiled = await transformWithEsbuild(source, 'GetTokBuildOrigin.ts', {
    loader: 'ts',
    format: 'cjs',
    define: { __GETTOK_ORIGIN__: JSON.stringify(buildOrigin) },
  });
  const module = { exports: {} as { resolveGetTokOrigin(): string | undefined } };
  runInNewContext(compiled.code, {
    module,
    process: { env: { AGENT_TEAMS_GETTOK_ORIGIN: runtimeOrigin } },
  });
  return module.exports.resolveGetTokOrigin();
}

describe('GetTok origin in packaged Main', () => {
  it('keeps the build origin without a runtime shell environment and permits the fixture override', async () => {
    expect(await compiledOrigin('https://gettok.test')).toBe('https://gettok.test');
    expect(await compiledOrigin('https://gettok.test', 'http://127.0.0.1:43123')).toBe(
      'http://127.0.0.1:43123'
    );
    expect(await compiledOrigin('https://gettok.test', '')).toBe('https://gettok.test');
    expect(await compiledOrigin('')).toBeUndefined();
  });

  it('works when Vitest has no injected build global', () => {
    expect(resolveGetTokOrigin('')).toBeUndefined();
    expect(resolveGetTokOrigin('http://127.0.0.1:43123')).toBe('http://127.0.0.1:43123');
  });
});
