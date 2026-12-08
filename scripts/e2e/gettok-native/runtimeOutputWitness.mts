import type { MemberLogStreamResponse } from '../../../src/features/member-log-stream/contracts/index.ts';
import type { TeamAgentRuntimeSnapshot } from '../../../src/shared/types/team.ts';

/** Fixed diagnostic vocabulary only; transcript messages and identities remain private. */
const coverageReasons = new Set([
  'opencode_ambiguous_lane',
  'opencode_delivery_delayed',
  'opencode_missing_runtime_session',
  'opencode_runtime_unavailable',
  'opencode_runtime_timeout',
  'opencode_no_renderable_chunks',
  'opencode_not_applicable',
  'codex_member_wide_not_supported',
  'large_log_window_limited',
  'segment_message_window_limited',
  'message_content_limited',
  'unreadable_transcript_file',
]);

/** Count each strict output predicate without publishing any native text or binding value. */
export function nativeOutputWitness(input: {
  team: string;
  member: string;
  laneId: string | undefined;
  sessionId: string | undefined;
  token: string;
  runtime: TeamAgentRuntimeSnapshot;
  current?: TeamAgentRuntimeSnapshot;
  stream?: MemberLogStreamResponse;
}) {
  const { team, member, laneId, sessionId, runtime, current, stream, token } = input;
  const selected = runtime.members[member];
  const now = current?.members[member];
  const counts = {
    segments: 0,
    nativeLabelSegments: 0,
    providerSegments: 0,
    sessionSegments: 0,
    laneSegments: 0,
    actorMemberSegments: 0,
    actorSessionSegments: 0,
    aiChunks: 0,
    assistantResponses: 0,
    assistantRoleResponses: 0,
    sessionResponses: 0,
    normalResponses: 0,
    exactResponses: 0,
  };
  for (const segment of stream?.segments ?? []) {
    counts.segments++;
    if (segment.source.label === 'OpenCode runtime') counts.nativeLabelSegments++;
    if (segment.source.provider !== 'opencode_runtime') continue;
    counts.providerSegments++;
    if (segment.source.sessionId !== sessionId) continue;
    counts.sessionSegments++;
    if (segment.source.laneId !== laneId) continue;
    counts.laneSegments++;
    if (segment.actor.memberName !== member) continue;
    counts.actorMemberSegments++;
    if (segment.actor.sessionId !== sessionId) continue;
    counts.actorSessionSegments++;
    for (const chunk of segment.chunks) {
      if (chunk.chunkType !== 'ai') continue;
      counts.aiChunks++;
      for (const response of chunk.responses) {
        if (response.type !== 'assistant') continue;
        counts.assistantResponses++;
        if (response.role !== 'assistant') continue;
        counts.assistantRoleResponses++;
        if (response.sessionId !== sessionId) continue;
        counts.sessionResponses++;
        if (response.isMeta || response.level === 'error') continue;
        counts.normalResponses++;
        const text =
          typeof response.content === 'string'
            ? response.content
            : response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        if (text.trim() === token) counts.exactResponses++;
      }
    }
  }
  const allowed = (value: unknown) =>
    typeof value === 'string' && coverageReasons.has(value) ? value : 'other';
  return {
    schemaVersion: 1,
    identity: {
      requestedTeam: runtime.teamName === team,
      runPresent: Boolean(runtime.runId),
      provider: selected?.providerId === 'opencode',
      sessionPresent: Boolean(sessionId),
      lanePresent: Boolean(laneId),
      currentAvailable: Boolean(current),
      currentTeam: current?.teamName === team,
      currentRun: Boolean(current) && current?.runId === runtime.runId,
      currentProvider: now?.providerId === 'opencode',
      currentSession: Boolean(current) && now?.runtimeSessionId === sessionId,
      currentLane: Boolean(current) && (now?.laneId || 'primary') === laneId,
    },
    counts,
    coverage: (stream?.coverage ?? []).slice(0, 8).map((item) => ({
      provider: ['opencode_runtime', 'claude_transcript', 'codex_native_trace'].includes(
        item.provider
      )
        ? item.provider
        : 'other',
      status: ['included', 'partial', 'skipped'].includes(item.status) ? item.status : 'other',
      reason: item.reason === undefined ? null : allowed(item.reason),
    })),
    warningCodes: (stream?.warnings ?? []).slice(0, 8).map((warning) => allowed(warning.code)),
  };
}
