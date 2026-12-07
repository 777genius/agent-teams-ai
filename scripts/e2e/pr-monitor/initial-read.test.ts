import assert from 'node:assert/strict';
import test from 'node:test';

import { observeInitialBoardRead } from './initial-read.ts';

const scope = { contextId: 'TEST-context', projectId: 'TEST-project' };
const started = {
  provider: 'native-board-read',
  event: 'started',
  requestId: 'TEST-request',
  ...scope,
};

test('initial readiness requires a started read in the exact context and project', () => {
  const unrelated = [
    null,
    { ...started, contextId: 'another-context' },
    { ...started, projectId: 'another-project' },
    { ...started, provider: 'oauth' },
    { ...started, requestId: '' },
    { ...started, event: 'completed', ok: true, hasValue: true },
  ];
  assert.equal(observeInitialBoardRead(unrelated, scope), null);
  assert.deepEqual(observeInitialBoardRead([started], scope), {
    requestId: 'TEST-request',
    completed: false,
  });
  assert.deepEqual(observeInitialBoardRead([...unrelated, started], scope), {
    requestId: 'TEST-request',
    completed: false,
  });
});

test('abort notifications and unrelated terminal reads cannot settle the initial read', () => {
  assert.deepEqual(
    observeInitialBoardRead(
      [
        started,
        { ...started, provider: 'native-board-abort', event: 'aborted' },
        { ...started, requestId: 'another-request', event: 'completed', ok: false },
        { ...started, contextId: 'another-context', event: 'threw' },
        { ...started, projectId: 'another-project', event: 'completed', ok: false },
      ],
      scope
    ),
    { requestId: 'TEST-request', completed: false }
  );
  assert.deepEqual(
    observeInitialBoardRead(
      [started, { ...started, event: 'completed', ok: true, hasValue: true }],
      scope
    ),
    { requestId: 'TEST-request', completed: true }
  );
});

test('actual thrown or unsuccessful initial reads fail before the UI timeout', () => {
  assert.throws(
    () => observeInitialBoardRead([started, { ...started, event: 'threw' }], scope),
    /Initial native board read threw/
  );
  for (const result of [{ ok: false, hasValue: false }, { ok: true, hasValue: false }, {}]) {
    assert.throws(
      () =>
        observeInitialBoardRead([started, { ...started, event: 'completed', ...result }], scope),
      /Initial native board read completed without a successful value/
    );
  }
});
