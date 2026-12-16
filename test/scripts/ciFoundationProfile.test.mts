import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function requireFeedbackTasks(source: string) {
  const profiles = source
    .split(/(?=^  - id: )/m)
    .filter((section) => /^  - id: ci-feedback$/m.test(section));
  assert.equal(profiles.length, 1, 'Expected exactly one CI feedback profile');
  const tasks = [...profiles[0].matchAll(/^      - id: ([a-z:]+)$/gm)].map((match) => match[1]);
  assert.deepEqual(tasks.sort(), ['lint:fast', 'typecheck:workspace']);
}

test('Foundation feedback profile retains both existing quality checks', () => {
  const profile = readFileSync(
    new URL('../../architecture/foundation/quality-gates.yaml', import.meta.url),
    'utf8'
  );
  requireFeedbackTasks(profile);
  assert.throws(() => requireFeedbackTasks(profile.replace('      - id: lint:fast\n', '')));
  assert.throws(() => requireFeedbackTasks(profile + '      - id: lint:fast\n'));
  const extraProfile = '  - id: other\n    tasks:\n      - id: lint:fast\n';
  assert.doesNotThrow(() => requireFeedbackTasks(profile + extraProfile));
  assert.throws(() =>
    requireFeedbackTasks(profile.replace('      - id: lint:fast\n', '') + extraProfile)
  );
  const rootConfig = readFileSync(new URL('../../foundation.config.yaml', import.meta.url), 'utf8');
  assert.match(
    rootConfig,
    /^  quality\.gate-runner:\n    configPath: architecture\/foundation\/quality-gates\.yaml$/m
  );
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const name of ['typecheck:workspace', 'lint:fast']) {
    assert.equal(typeof manifest.scripts[name], 'string');
    assert.ok(manifest.scripts[name].trim());
  }
});
