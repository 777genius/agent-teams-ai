import { describe, expect, it } from 'vitest';

import {
  classifyFailure,
  cleanupMetadata,
  initialLaunchFailureMetadata,
  transcriptMetadata,
} from './openCodeFullTeamProofDiagnostics';

describe('full-team bounded diagnostics', () => {
  it('classifies terminal abort without exporting provider text, arguments or output', () => {
    const secret = 'synthetic-test-secret-not-for-output';
    const metadata = transcriptMetadata({
      data: {
        messages: [
          { role: 'user', text: 'MessageAbortedError' },
          {
            id: 'msg_1',
            role: 'assistant',
            errorName: 'MessageAbortedError',
            errorMessage: secret,
            contentBlocks: [
              {
                type: 'tool_result',
                toolUseId: 'call_1',
                toolName: 'bash',
                status: 'errored',
                isError: true,
                contentText: `permission denied: ${secret}`,
                input: { auth: secret },
              },
            ],
          },
        ],
      },
    });
    expect(metadata.terminalAborted).toBe(true);
    expect(metadata.classification).toBe('message_aborted');
    expect(JSON.stringify(metadata)).not.toContain(secret);
    expect(metadata.messages[0].tools[0].error).toBe('permission_denied');
  });
  it('does not treat user mentions or tool output as terminal assistant abort', () => {
    expect(
      transcriptMetadata({
        data: {
          messages: [
            { role: 'user', errorName: 'MessageAbortedError' },
            {
              role: 'assistant',
              contentBlocks: [{ type: 'tool_result', contentText: 'MessageAbortedError' }],
            },
          ],
        },
      }).terminalAborted
    ).toBe(false);
  });
  it('retains cleanup outcome and classifications without raw reasons or unrelated hosts', () => {
    const result = cleanupMetadata(
      {
        remaining: 1,
        cleaned: 0,
        diagnostics: ['ECONNREFUSED secret'],
        hosts: [
          {
            projectPath: '/owned',
            pid: 42,
            action: 'failed',
            reason: 'timed out secret',
            leaseCount: 1,
          },
          { projectPath: '/other', pid: 99, action: 'disposed', reason: 'secret' },
        ],
      },
      '/owned'
    );
    expect(result).toMatchObject({
      remaining: 1,
      diagnostics: ['runtime_connection_lost'],
      hosts: [{ pid: 42, action: 'failed', reason: 'observation_timeout' }],
    });
    expect(result.hosts).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(classifyFailure(new Error('MessageAbortedError private payload'))).toBe(
      'message_aborted'
    );
  });
});


it('does not let non-serializable provider errors interrupt cleanup diagnostics', () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  expect(classifyFailure(circular)).toBe('unclassified');
  expect(classifyFailure(1n)).toBe('unclassified');
  expect(classifyFailure({ toJSON() { throw new Error('synthetic-secret'); } })).toBe('unclassified');
});

describe('initial FULL launch failure projection', () => {
  it.each(['create', 'ready', 'snapshot', 'assertions'] as const)(
    'keeps the %s boundary and existing failure class without private values',
    (step) => {
      const secret = 'private-provider-value';
      const error = new Error(secret);
      error.stack =
        'Error: ' +
        secret +
        '\n    at ready (/private/' +
        secret +
        '/test/main/services/team/OpenCodeFullTeamCollaboration.live.test.ts:731:11)';
      const originalStack = error.stack;
      const result = initialLaunchFailureMetadata(
        step,
        {
          state: 'failed',
          error: 'ECONNRESET ' + secret,
          runId: secret,
          teamName: secret,
          cliLogsTail: secret,
          config: { key: secret },
        },
        error
      );
      expect(result).toEqual({
        step,
        state: 'failed',
        failure: 'runtime_connection_lost',
        nativeCustody: null,
        frame: { owner: 'OpenCodeFullTeamCollaboration.live.test.ts', line: 731, column: 11 },
      });
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(1024);
      expect(error.stack).toBe(originalStack);
    }
  );
  it('accepts only an owned path with bounded V8 line and column', () => {
    const owner =
      'src/main/services/team/provisioning/TeamProvisioningOpenCodeRuntimeAdapterLaunch.ts';
    const error = new Error('private');
    error.stack =
      'Error: private\n    at launch (C:\\private\\repo\\' +
      owner.replaceAll('/', '\\') +
      ':712:9)';
    expect(initialLaunchFailureMetadata('create', undefined, error).frame).toEqual({
      owner: 'TeamProvisioningOpenCodeRuntimeAdapterLaunch.ts',
      line: 712,
      column: 9,
    });
    for (const stack of [
      'Error: private\n    at launch (/private/external.ts:1:2)',
      'Error: private\n    at launch (/private/' + owner + ':1000000:2)',
      'Error: private\n    at launch (/private/' + owner + ':0:2)',
      'x'.repeat(16 * 1024 + 1),
    ]) {
      error.stack = stack;
      expect(initialLaunchFailureMetadata('create', undefined, error)).toEqual({
        step: 'create',
        state: null,
        failure: null,
        nativeCustody: null,
        frame: null,
      });
    }
  });
  it('refuses unknown state, non-text failure and excessive input without serializing it', () => {
    for (const error of [
      {
        toJSON() {
          throw new Error('private');
        },
      },
      'timed out'.repeat(2049),
    ]) {
      const result = initialLaunchFailureMetadata('ready', { state: 'private', error }, undefined);
      expect(result).toEqual({
        step: 'ready',
        state: null,
        failure: null,
        nativeCustody: null,
        frame: null,
      });
    }
  });
  it('keeps only the finite Linux custody code from a failed launch', () => {
    const secret = 'synthetic-test-secret-not-for-output';
    const failed = (error: string) =>
      initialLaunchFailureMetadata('ready', { state: 'failed', error }, undefined);
    expect(
      failed(`OpenCode is temporarily unavailable. Retry the launch.\nnative_custody_timeout ${secret}`)
    ).toEqual({
      step: 'ready',
      state: 'failed',
      failure: 'observation_timeout',
      nativeCustody: 'native_custody_timeout',
      frame: null,
    });
    expect(failed('native_custody_unavailable').nativeCustody).toBe('native_custody_unavailable');
    for (const text of ['xnative_custody_timeout', 'native_custody_', `native_custody_${'a'.repeat(49)}`])
      expect(failed(text).nativeCustody).toBeNull();
    expect(JSON.stringify(failed(`native_custody_timeout ${secret}`))).not.toContain(secret);
  });
  it('does not invoke progress accessors and contains stack observation errors', () => {
    let progressReads = 0;
    const progress = Object.defineProperty({}, 'state', {
      get() {
        progressReads++;
        throw new Error('private');
      },
    });
    const error = Object.defineProperty(new Error('original'), 'stack', {
      get() {
        throw new Error('private');
      },
    });
    expect(initialLaunchFailureMetadata('create', progress, error)).toEqual({
      step: 'create',
      state: null,
      failure: null,
      nativeCustody: null,
      frame: null,
    });
    expect(progressReads).toBe(0);
  });
});
