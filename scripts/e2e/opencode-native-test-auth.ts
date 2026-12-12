import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertWindowsTestFileAcl,
  protectWindowsTestDirectory,
  qualifyWindowsTestFileAclRefusal,
  WindowsTestAclError,
} from '../../packages/legacy-agent-host/tests/fixtures/windows-test-acl.ts';

export { assertWindowsTestFileAcl, protectWindowsTestDirectory, qualifyWindowsTestFileAclRefusal };

/** Bound real TEST requests through the selected model's native V1/V2 config.
 * V1 requires context alongside output. Preserve the qualified model capacity
 * so the output cap does not force compaction immediately after a tool call. */
export async function seedWindowsTestModelOutputLimit(
  directory: string,
  model: string
): Promise<void> {
  assert.equal(process.platform, 'win32');
  assert(path.isAbsolute(directory) && /(?:^|[\\/])TEST-[^\\/]+(?:[\\/]|$)/.test(directory));
  assert(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./:~-]+$/.test(model));
  const separator = model.indexOf('/');
  const provider = model.slice(0, separator);
  const modelId = model.slice(separator + 1);
  // Preserve qualified capacities: nemotron from the 2026-10-16 catalogue;
  // GLM/GPT-4.1 mini from the bundled official @opencode/core 2.1.4 catalogue.
  const qualifiedContexts: Record<string, number> = {
    'openrouter/nvidia/nemotron-3-super-120b-a12b:free': 262_144,
    'openrouter/~z-ai/glm-flash-latest': 1_048_576,
    'openrouter/openai/gpt-4.1-mini': 1_047_576,
  };
  const context = qualifiedContexts[model] ?? 32_000;
  await mkdir(directory, { recursive: true });
  await protectWindowsTestDirectory(directory);
  await writeFile(
    path.join(directory, 'opencode.json'),
    JSON.stringify({
      provider: {
        [provider]: { models: { [modelId]: { limit: { context, output: 8192 } } } },
      },
    }),
    { mode: 0o600, flag: 'wx' }
  );
}

async function seedOpenRouter(): Promise<void> {
  assert.equal(process.platform, 'win32');
  const key = process.env.OPENROUTER_API_KEY;
  assert(
    key && key.trim().length > 0 && key.length <= 4096,
    'Configured TEST provider key required'
  );
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'TEST-opencode-auth-')));
  await protectWindowsTestDirectory(directory);
  const file = path.join(directory, 'auth.json');
  await writeFile(file, JSON.stringify({ openrouter: { type: 'api', key } }), {
    mode: 0o600,
    flag: 'wx',
  });
  // Only the path enters the next step. Never print the provider record/key.
  if (process.env.GITHUB_ENV) {
    assert(!/[\r\n]/.test(file));
    await writeFile(process.env.GITHUB_ENV, `OPENCODE_NATIVE_E2E_AUTH_FILE=${file}\n`, {
      flag: 'a',
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.deepEqual(process.argv.slice(2), ['--seed-openrouter']);
  void seedOpenRouter().catch((error: unknown) => {
    console.error(
      error instanceof WindowsTestAclError
        ? error.message
        : 'Private Windows TEST auth seeding failed'
    );
    process.exitCode = 1;
  });
}
