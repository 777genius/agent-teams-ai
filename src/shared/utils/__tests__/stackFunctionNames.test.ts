// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { readStackFunctionNames } from '../stackFunctionNames';

// Diagnostics log these names, so the parser is a privacy boundary: no message,
// path or foreign stack formatter may reach the caller.
describe('readStackFunctionNames', () => {
  it('keeps bounded function names and drops messages, paths and anonymous frames', () => {
    const error = new Error('TEST-private-message');
    error.stack = [
      'Error: TEST-private-message',
      '    at Owner.request (/TEST-private-path/main.cjs:1:2)',
      '    at /TEST-private-path/anonymous.cjs:3:4',
      '    at file:///TEST-private-path/x.cjs:5:6',
      '    at async selectMembers (/TEST-private-path/gateway.cjs:7:8)',
      '    at third (/TEST-private-path/third.cjs:9:10)',
    ].join('\n');
    expect(readStackFunctionNames(error, 8)).toEqual(['Owner.request', 'selectMembers', 'third']);
    expect(readStackFunctionNames(error, 2)).toEqual(['Owner.request', 'selectMembers']);
  });

  it('reads no foreign formatter, oversized stack or non-object value', () => {
    let formatted = 0;
    const foreign = new Error('TEST-private');
    Object.defineProperty(foreign, 'stack', {
      get() {
        formatted++;
        return 'Error\n    at leaked (/TEST-private-path:1:2)';
      },
    });
    const oversized = new Error('TEST-private');
    oversized.stack = 'Error\n    at named (x:1:2)\n' + ' '.repeat(16_384);
    expect(readStackFunctionNames(foreign, 8)).toEqual([]);
    expect(formatted).toBe(0);
    expect(readStackFunctionNames(oversized, 8)).toEqual([]);
    expect(readStackFunctionNames('Error\n    at named (x:1:2)', 8)).toEqual([]);
    expect(readStackFunctionNames(null, 8)).toEqual([]);
  });

  it('formats an original native stack', () => {
    function namedThrowSite(): Error {
      return new Error('TEST-private');
    }
    expect(readStackFunctionNames(namedThrowSite(), 8)[0]).toBe('namedThrowSite');
  });
});
