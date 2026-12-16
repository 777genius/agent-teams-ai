import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function requireFeedbackTasks(source) {
  const tasks = [...source.matchAll(/^      - id: ([a-z:]+)$/gm)].map((match) => match[1]);
  assert.deepEqual(tasks.sort(), ['lint:fast', 'typecheck:workspace']);
  assert.match(source, /^  - id: ci-feedback$/m);
}

test('Foundation feedback profile retains both existing quality checks', () => {
  const profile = readFileSync(
    new URL('../../architecture/foundation/quality-gates.yaml', import.meta.url),
    'utf8'
  );
  requireFeedbackTasks(profile);
  assert.throws(() => requireFeedbackTasks(profile.replace('      - id: lint:fast\n', '')));
  assert.throws(() => requireFeedbackTasks(profile + '      - id: lint:fast\n'));
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const name of ['typecheck:workspace', 'lint:fast']) {
    assert.equal(typeof manifest.scripts[name], 'string');
    assert.ok(manifest.scripts[name].trim());
  }
});
