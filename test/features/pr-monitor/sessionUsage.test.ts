import path from 'node:path';

import { calculateMessageCost } from '@shared/utils/pricing';
import { describe, expect, it } from 'vitest';

import { summarizeSessionMessages } from '../../../src/features/pr-monitor/main/adapters/output/sessionActivity';

import type { ParsedMessage } from '@main/types/messages';

const model = 'anthropic.claude-sonnet-4-5-20250929-v1:0';
const root = path.resolve('registered-worktree');
const now = Date.parse('2026-11-30T12:00:00Z');

function assistant(uuid: string, secondsAgo: number, input: Partial<ParsedMessage>): ParsedMessage {
  return {
    uuid,
    parentUuid: null,
    type: 'assistant',
    timestamp: new Date(now - secondsAgo * 1_000),
    content: [{ type: 'text', text: uuid }],
    isSidechain: false,
    isMeta: false,
    toolCalls: [],
    toolResults: [],
    cwd: root,
    gitBranch: 'feature',
    model,
    ...input,
  };
}

function summarize(messages: readonly ParsedMessage[]) {
  return summarizeSessionMessages(
    messages,
    root,
    path.join(root, '.claude', 'session.jsonl'),
    'feature',
    now
  );
}

describe('local session usage', () => {
  it('counts final streamed usage once while retaining all conversation and activity records', () => {
    const partial = assistant('streaming', 60, {
      requestId: 'request-one',
      usage: {
        input_tokens: 100,
        output_tokens: 5,
        cache_read_input_tokens: 25,
        cache_creation_input_tokens: 10,
      },
    });
    const complete = assistant('complete', 30, {
      requestId: 'request-one',
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 25,
        cache_creation_input_tokens: 10,
      },
    });

    const summary = summarize([partial, complete]);

    expect(summary?.tokens).toBe(185);
    expect(summary?.costUsd).toBe(
      Math.round(calculateMessageCost(model, 100, 50, 25, 10) * 10_000) / 10_000
    );
    expect(summary?.contextPct).toBe(0.1);
    expect(summary?.recent.map((message) => message.text)).toEqual(['streaming', 'complete']);
    expect(summary?.activity).toEqual([['2026-11-30T11:59:00.000Z', '2026-11-30T11:59:30.000Z']]);
  });

  it('retains the latest observed usage when a later entry for the same request omits usage', () => {
    const partial = assistant('partial', 60, {
      requestId: 'request-one',
      usage: { input_tokens: 100, output_tokens: 5 },
    });
    const complete = assistant('complete', 30, {
      requestId: 'request-one',
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 25,
        cache_creation_input_tokens: 10,
      },
    });
    const tail = assistant('later text without usage', 10, { requestId: 'request-one' });

    const summary = summarize([partial, complete, tail]);

    expect(summary?.tokens).toBe(185);
    expect(summary?.costUsd).toBe(
      Math.round(calculateMessageCost(model, 100, 50, 25, 10) * 10_000) / 10_000
    );
    expect(summary?.contextPct).toBe(0.1);
    expect(summary?.recent.map((message) => message.text)).toEqual([
      'partial',
      'complete',
      'later text without usage',
    ]);
    expect(summary?.lastWords?.text).toBe('later text without usage');
    expect(summary?.activity).toEqual([['2026-11-30T11:59:00.000Z', '2026-11-30T11:59:50.000Z']]);
  });

  it('preserves separate requests, unkeyed usage and registered subagent usage in the full total', () => {
    const entries = [
      assistant('request-one-partial', 60, {
        requestId: 'request-one',
        usage: {
          input_tokens: 1_000,
          output_tokens: 1,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 10,
        },
      }),
      assistant('request-one-final', 50, {
        requestId: 'request-one',
        usage: {
          input_tokens: 1_000,
          output_tokens: 25,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 10,
        },
      }),
      assistant('request-two', 40, {
        requestId: 'request-two',
        usage: {
          input_tokens: 2_000,
          output_tokens: 50,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 20,
        },
      }),
      assistant('unkeyed-request', 30, {
        usage: {
          input_tokens: 3_000,
          output_tokens: 75,
          cache_read_input_tokens: 150,
          cache_creation_input_tokens: 30,
        },
      }),
      assistant('subagent-request', 20, {
        requestId: 'subagent-request',
        isSidechain: true,
        agentId: 'registered-subagent',
        usage: {
          input_tokens: 4_000,
          output_tokens: 100,
          cache_read_input_tokens: 200,
          cache_creation_input_tokens: 40,
        },
      }),
    ];

    const summary = summarize(entries);
    const cost = [1, 2, 3, 4].reduce(
      (sum, multiplier) =>
        sum +
        calculateMessageCost(
          model,
          1_000 * multiplier,
          25 * multiplier,
          50 * multiplier,
          10 * multiplier
        ),
      0
    );

    expect(summary?.tokens).toBe(10_850);
    expect(summary?.costUsd).toBe(Math.round(cost * 10_000) / 10_000);
    expect(summary?.recent.map((message) => message.text)).toEqual([
      'request-one-partial',
      'request-one-final',
      'request-two',
      'unkeyed-request',
    ]);
  });

  it.each([true, false])(
    'keeps the parent context when a later registered subagent has isSidechain=%s',
    (isSidechain) => {
      const childModel = 'anthropic.claude-3-5-haiku-20241022-v1:0';
      const parentPartial = assistant('parent-partial', 90, {
        requestId: 'parent-request',
        usage: {
          input_tokens: 160_000,
          output_tokens: 5,
          cache_read_input_tokens: 20_000,
          cache_creation_input_tokens: 10_000,
        },
      });
      const parentComplete = assistant('parent-complete', 60, {
        requestId: 'parent-request',
        usage: { ...parentPartial.usage!, output_tokens: 50 },
      });
      const parentTail = assistant('parent text without usage', 30, {
        requestId: 'parent-request',
      });
      const childPartial = assistant('child-partial', 40, {
        requestId: 'child-request',
        isSidechain,
        agentId: 'registered-child',
        model: childModel,
        usage: {
          input_tokens: 1_000,
          output_tokens: 1,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 50,
        },
      });
      const childComplete = assistant('child-complete', 20, {
        requestId: 'child-request',
        isSidechain,
        agentId: 'registered-child',
        model: childModel,
        usage: { ...childPartial.usage!, output_tokens: 25 },
      });
      const summary = summarize([
        childComplete,
        parentComplete,
        parentPartial,
        childPartial,
        parentTail,
      ]);

      expect(summary?.contextPct).toBe(95);
      expect(summary?.model).toBe(model);
      expect(summary?.tokens).toBe(191_225);
      const cost =
        calculateMessageCost(model, 160_000, 50, 20_000, 10_000) +
        calculateMessageCost(childModel, 1_000, 25, 100, 50);
      expect(summary?.costUsd).toBe(Math.round(cost * 10_000) / 10_000);
      expect(summary?.recent.map((message) => message.text)).toEqual([
        'parent-partial',
        'parent-complete',
        'parent text without usage',
      ]);
      expect(summary?.lastWords?.text).toBe('parent text without usage');
      expect(summary?.activity).toEqual([['2026-11-30T11:58:30.000Z', '2026-11-30T11:59:40.000Z']]);
    }
  );

  it('keeps parent context unknown when only an admitted subagent has usage', () => {
    const summary = summarize([
      assistant('parent without usage', 60, {}),
      assistant('subagent usage', 20, {
        requestId: 'child-request',
        isSidechain: true,
        agentId: 'registered-child',
        usage: { input_tokens: 1_000, output_tokens: 25 },
      }),
    ]);

    expect(summary?.contextPct).toBeNull();
    expect(summary?.tokens).toBe(1_025);
    expect(summary?.costUsd).toBe(
      Math.round(calculateMessageCost(model, 1_000, 25, 0, 0) * 10_000) / 10_000
    );
    expect(summary?.model).toBe(model);
  });
});
