import assert from 'node:assert/strict';

import type { InflightSnapshot } from '@pr-monitor/core';

export const SUPPLEMENTAL_LOCAL_PR = 9101;
export const SUPPLEMENTAL_CANCELLED_PR = 9102;
export const SUPPLEMENTAL_CLOSED_PR = 9103;
export const SUPPLEMENTAL_AGENT_FIXING_PR = 9104;

/** Add only states absent from the exact demo; neither renderer's source is changed. */
export function supplementalSnapshot(original: Record<string, unknown>): Record<string, unknown> {
  assert(Array.isArray(original.prs) && Array.isArray(original.sessions));
  const snapshot = structuredClone(original) as unknown as InflightSnapshot;
  const now = Date.parse(snapshot.generatedAt);
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const template = snapshot.prs.find((pr) => pr.number === 1978);
  const session = snapshot.sessions.find((item) => item.tool === 'claude-code');
  assert(template && session, 'Pinned demo lost its original local/agent template');
  const branch = 'TEST-e10-local-bb';
  const sessionId = 'TEST-e10-bb-waiting';
  const fixingBranch = 'TEST-e10-agent-fixing';
  const fixingSessionId = 'TEST-e10-claude-fixing';
  const url = (number: number) => template.url.replace(/\/pull\/\d+$/, '/pull/' + number);
  const local = {
    ...template,
    number: SUPPLEMENTAL_LOCAL_PR,
    title: 'TEST supplemental local worktree and waiting bb conversation',
    url: url(SUPPLEMENTAL_LOCAL_PR),
    branch,
    // The waiting session is not active work. This unfinished draft stays in the
    // working rows, where the original renders local runs and failed gate marks.
    isDraft: true,
    createdAt: at(-45),
    sessionIds: [sessionId],
    stackParent: null,
    stackChildren: [],
    needsYou: [],
    local: {
      worktree: '/TEST-owned/e10-worktree',
      agentCommands: [],
      unpushed: 2,
      uncommitted: 3,
      behindMaster: 1,
      conflicts: ['src/TEST-conflict.ts'],
      mergeChecked: true,
    },
    spans: [
      {
        kind: 'local' as const,
        // Keep this observed verification separate from the failed gate's
        // expanded pointer area at the gallery's common bounded zoom.
        start: at(-24),
        end: at(-20),
        outcome: 'success' as const,
        label: 'TEST local verification',
      },
      {
        kind: 'local' as const,
        start: at(-8),
        end: at(-7.5),
        outcome: 'failure' as const,
        label: 'TEST local failed gate',
      },
    ],
    markers: [
      { kind: 'opened' as const, at: at(-45), label: 'TEST opened', ok: true },
      { kind: 'commit' as const, at: at(-15), label: 'TEST local commit', ok: true },
      { kind: 'push' as const, at: at(-10), label: 'TEST confirmed push', ok: true },
      {
        kind: 'gate' as const,
        at: at(-8),
        label: 'TEST local failed gate',
        ok: false,
        durationMs: 30_000,
      },
    ],
  };
  const cancelled = {
    ...template,
    number: SUPPLEMENTAL_CANCELLED_PR,
    title: 'TEST cancelled attempt replaced by current checks',
    url: url(SUPPLEMENTAL_CANCELLED_PR),
    branch: 'TEST-e10-replaced',
    createdAt: at(-20),
    sessionIds: [],
    local: null,
    stackParent: null,
    stackChildren: [],
    needsYou: [],
    spans: [
      {
        kind: 'checks' as const,
        start: at(-10),
        end: at(-8),
        outcome: 'cancelled' as const,
        label: 'TEST replaced attempt',
        lanes: [
          {
            name: 'TEST cancelled job',
            start: at(-10),
            end: at(-8),
            outcome: 'cancelled' as const,
            url: 'https://github.com/TEST/fixture/actions/runs/2101/job/1',
          },
        ],
      },
      {
        kind: 'checks' as const,
        start: at(-3),
        end: null,
        outcome: 'running' as const,
        label: 'TEST current attempt',
        lanes: [
          {
            name: 'TEST current job',
            start: at(-3),
            end: null,
            outcome: 'running' as const,
            url: 'https://github.com/TEST/fixture/actions/runs/2102/job/2',
          },
        ],
      },
    ],
    markers: [{ kind: 'opened' as const, at: at(-20), label: 'TEST opened', ok: true }],
  };
  snapshot.prs.push(local, cancelled, {
    ...template,
    number: SUPPLEMENTAL_CLOSED_PR,
    title: 'TEST recently closed without merge',
    url: url(SUPPLEMENTAL_CLOSED_PR),
    branch: 'TEST-e10-closed',
    state: 'closed',
    createdAt: at(-30),
    mergedAt: null,
    spans: [],
    markers: [{ kind: 'opened', at: at(-30), label: 'TEST opened', ok: true }],
    sessionIds: [],
    local: null,
    stackParent: null,
    stackChildren: [],
    needsYou: [],
  });
  snapshot.sessions.push({
    ...session,
    id: sessionId,
    tool: 'bb',
    title: 'TEST waiting for an answer',
    folder: 'TEST-owned',
    branch,
    state: 'waiting',
    activity_state: 'waiting',
    model: null,
    start: at(-35),
    end: at(-4),
    activity: [[at(-35), at(-4)]],
    branchActivity: { [branch]: [[at(-35), at(-4)]] },
    lastWords: { text: 'TEST waiting for the requested decision before continuing.', at: at(-4) },
    recent: [],
    costUsd: 1.25,
    tokens: 1200,
    contextPct: 86,
    url: undefined,
  });
  // The pinned demo has unattended failures, but no failed row with an active
  // agent on its exact branch. Keep that distinct StageDetail branch explicit.
  snapshot.prs.push({
    ...template,
    number: SUPPLEMENTAL_AGENT_FIXING_PR,
    title: 'TEST failed check with an agent fixing this branch',
    url: url(SUPPLEMENTAL_AGENT_FIXING_PR),
    branch: fixingBranch,
    state: 'open',
    isDraft: false,
    createdAt: at(-20),
    mergedAt: null,
    sessionIds: [fixingSessionId],
    local: null,
    queue: null,
    shippedBy: null,
    stackParent: null,
    stackChildren: [],
    needsYou: [],
    unresolvedThreads: 0,
    spans: [
      {
        kind: 'checks',
        start: at(-10),
        end: at(-6),
        outcome: 'failure',
        label: 'TEST failed check under active repair',
        lanes: [
          {
            name: 'TEST failed job',
            start: at(-10),
            end: at(-6),
            outcome: 'failure',
            url: 'https://github.com/TEST/fixture/actions/runs/2103/job/3',
          },
        ],
      },
    ],
    markers: [{ kind: 'opened', at: at(-20), label: 'TEST opened', ok: true }],
  });
  snapshot.sessions.push({
    ...session,
    id: fixingSessionId,
    tool: 'claude-code',
    title: 'TEST repairing the failed check',
    folder: 'TEST-owned',
    branch: fixingBranch,
    state: 'running',
    activity_state: 'tool',
    model: null,
    start: at(-5),
    end: at(0),
    activity: [[at(-5), at(0)]],
    branchActivity: { [fixingBranch]: [[at(-5), at(0)]] },
    lastWords: null,
    recent: [],
    costUsd: null,
    tokens: null,
    contextPct: null,
    url: undefined,
  });
  return snapshot as unknown as Record<string, unknown>;
}
