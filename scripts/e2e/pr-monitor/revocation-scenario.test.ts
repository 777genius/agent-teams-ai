import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import test from 'node:test';

import { cachedDetailDiagnostics } from './revocation-scenario.ts';

test('cached detail diagnostics use the visible fixture and report only state', async (t) => {
  const session = new Session();
  session.connect();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
    session.disconnect();
  });

  const row = { getAttribute: (key: string) => (key === 'aria-pressed' ? 'true' : null) };
  const detail = { textContent: 'private fixture data must not be returned' };
  const board = {
    querySelector: (selector: string) =>
      selector === '[data-pr="3"]' ? row : selector === '[aria-label="PR 3"]' ? detail : null,
  };
  const section = (name: string, width: number) => ({
    getBoundingClientRect: () => ({ width }),
    querySelector: (selector: string) =>
      selector === 'header p'
        ? { textContent: name }
        : selector === '.inflight-board'
          ? board
          : null,
    querySelectorAll: () => [{ textContent: ' Refresh ', disabled: false }],
  });
  Reflect.set(globalThis, 'document', {
    querySelectorAll: () => [
      section('test/fixture', 0),
      section('test/other', 20),
      section('TEST/FIXTURE', 20),
    ],
  });
  const cdp = {
    async evaluate(expression: string): Promise<unknown> {
      const result = await session.post('Runtime.evaluate', { expression, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined);
      return result.result.value;
    },
  };
  assert.deepEqual(await cachedDetailDiagnostics(cdp), {
    board: true,
    row: true,
    selected: 'true',
    detail: true,
    refreshDisabled: false,
  });
  Reflect.set(globalThis, 'document', { querySelectorAll: () => [] });
  assert.deepEqual(await cachedDetailDiagnostics(cdp), {
    board: false,
    row: false,
    selected: null,
    detail: false,
    refreshDisabled: null,
  });
});
