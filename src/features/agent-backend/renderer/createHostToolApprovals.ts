import { readBackendAttachmentChunk } from '../contracts/attachments';
import { parseHostTeamSelectionKey } from '../contracts/teamSelection';
import { readBackendToolApprovalSettings } from '../contracts/toolApprovals';

import { observeConnections } from './coalesceConnectionReads';
import { HostTeamOperationError } from './createHostTeamMutations';
import { createHostToolActivity } from './createHostToolActivity';
import { hostTeamSelectionKey } from './hostTeamRouting';
import {
  captureHostToolReply,
  pendingHostToolInteractions,
  projectHostToolApproval,
} from './projectHostToolApproval';

import type { BackendConnectionSnapshot } from '../contracts/connections';
import type {
  AgentBackendApi,
  BackendActivityEvent,
  BackendActivitySnapshot,
  BackendActivityState,
  BackendOperationPayloads,
  BackendOperationRequest,
  BackendRuntimeSnapshot,
} from '../contracts/operations';
import type { HostPendingInteraction } from './projectHostToolApproval';
import type { TeamProductReadOrder } from './TeamProductReadOrder';
import type {
  ToolApprovalFileContent,
  ToolApprovalReadScope,
  ToolApprovalSettings,
} from '@shared/types/team';
import type { ToolApprovalEvent, ToolApprovalRequest } from '@shared/types/team';

type Listener = (event: unknown, request: ToolApprovalEvent) => void;
type Connection = BackendConnectionSnapshot['bindings'][number];
const HOST_APPROVAL_POLL_MS = 1000;
/**
 * A Team without a launch has no runtime that could hold an interaction, so it
 * is re-read less often. Local launches and observed launch progress expedite
 * the next read; interactions stay pending far longer than this interval.
 */
export const HOST_APPROVAL_IDLE_POLL_MS = 5000;
type Current = () => boolean;
interface Resource {
  key: string;
  connection: Connection;
  memberId: string;
  generation: string;
  launchId: string;
  runId: string;
  label: string;
  cursor?: string;
  state: BackendActivityState | null;
  interactions: Map<string, BackendActivityEvent>;
}
interface Pending {
  resource: Resource;
  current: Current;
  fact: HostPendingInteraction;
  request: ToolApprovalRequest;
  visible: boolean;
  visibilityGeneration: number;
  outcome: 'pending' | 'checking' | 'submitted' | 'unknown';
  originalReply?: {
    commandId: string;
    payload: BackendOperationPayloads['runtime.interaction'];
  };
}

/** One consumer of existing normalized activity. Maps carry presentation/binding metadata only. */
export function createHostToolApprovals(options: {
  backend: AgentBackendApi;
  captureScope(): Current;
  readOrder: TeamProductReadOrder;
  /** Presentation hint only: a captured Team currently has a launch. */
  onLaunchObserved?(handleId: string): void;
}) {
  const listeners = new Map<symbol, Listener>();
  const resources = new Map<string, Resource>();
  const pending = new Map<string, Pending>();
  const requestByInteraction = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerDueAt = 0;
  let polling = false;
  let expedited = false;
  let epoch = 0;
  let priorScope: Current | undefined;
  // Handles whose last successful read had no launch, with the time of their next read.
  const idleUntil = new Map<string, number>();
  const tools = createHostToolActivity({ ...options, wake });
  const hasListeners = () => listeners.size > 0 || tools.hasWork();
  function wake(): void {
    if (!hasListeners()) {
      epoch++;
      if (timer) clearTimeout(timer);
      timer = undefined;
    } else if (!timer && !polling) void poll();
  }
  function schedule(delay: number): void {
    timerDueAt = Date.now() + delay;
    timer = setTimeout(() => {
      timer = undefined;
      void poll();
    }, delay);
  }
  function idleDelay(): number {
    const now = Date.now();
    let delay = HOST_APPROVAL_IDLE_POLL_MS;
    for (const due of idleUntil.values()) delay = Math.min(delay, due - now);
    return Math.max(HOST_APPROVAL_POLL_MS, delay);
  }
  /** A launch may have started: read the hinted handle (or all) without the idle wait. */
  function expedite(handleId?: string): void {
    if (handleId === undefined) idleUntil.clear();
    else idleUntil.delete(handleId);
    if (polling) {
      // Reads already in flight may predate the launch; the finally reschedules promptly.
      expedited = true;
      return;
    }
    if (!hasListeners() || (timer && timerDueAt - Date.now() <= HOST_APPROVAL_POLL_MS)) return;
    if (timer) clearTimeout(timer);
    schedule(0);
  }

  function emit(event: ToolApprovalEvent): void {
    for (const [token, listener] of [...listeners]) {
      if (!listeners.has(token)) continue;
      try {
        listener(undefined, structuredClone(event));
      } catch {
        /* Isolate existing UI observers. */
      }
    }
  }
  function hide(entry: Pending): void {
    if (!entry.visible) return;
    entry.visible = false;
    entry.visibilityGeneration++;
    emit({
      dismissed: true,
      teamName: entry.request.teamName,
      runId: entry.request.runId,
      requestId: entry.request.requestId,
    });
  }
  function forget(entry: Pending): void {
    if (pending.get(entry.request.requestId) !== entry) return;
    pending.delete(entry.request.requestId);
    const key = JSON.stringify([entry.resource.key, entry.fact.inputId, entry.fact.interactionRef]);
    if (requestByInteraction.get(key) === entry.request.requestId) requestByInteraction.delete(key);
    hide(entry);
  }
  // Missing display content is not a native reply acknowledgement. Keep only the
  // existing uncertain/in-flight identity until its original finite expiry.
  function retireObservation(entry: Pending): void {
    if (
      (entry.outcome === 'submitted' || entry.outcome === 'unknown') &&
      entry.fact.expiresAt > Date.now()
    ) {
      hide(entry);
    } else {
      forget(entry);
    }
  }
  function current(check: Current, outcome: 'not-dispatched' | 'unknown' = 'not-dispatched'): void {
    if (!check()) throw new HostTeamOperationError('forbidden', outcome);
  }
  // A hidden/replaced observation cannot be renewed by an in-flight UI action.
  function assertObserved(entry: Pending, generation: number, outcome: Pending['outcome']): void {
    current(entry.current);
    if (
      pending.get(entry.request.requestId) !== entry ||
      !entry.visible ||
      entry.visibilityGeneration !== generation ||
      entry.outcome !== outcome ||
      entry.fact.expiresAt <= Date.now()
    )
      throw new HostTeamOperationError('hold', 'not-dispatched');
  }
  async function read(request: BackendOperationRequest, check: Current) {
    current(check);
    options.readOrder.capture(check);
    const fence = options.readOrder.readFence(request.handle.handleId);
    const result = await options.backend.invoke(request);
    current(check);
    fence();
    if (!result.ok) throw new HostTeamOperationError(result.code, result.outcome);
    return result.value;
  }
  async function activity(
    resource: Resource,
    check: Current
  ): Promise<{ view: BackendActivitySnapshot; resynced: boolean }> {
    const payload = {
      memberId: resource.memberId,
      expectedGeneration: resource.generation,
    };
    const snapshot = async () => {
      const value = await read(
        {
          handle: resource.connection.handle,
          commandId: crypto.randomUUID(),
          operation: 'runtime.activity.snapshot',
          payload,
        },
        check
      );
      if (!value || !('latest' in value) || value.memberId !== resource.memberId)
        throw new HostTeamOperationError('invalid-result', 'unknown');
      resource.cursor = value.cursor;
      resource.state = value.state;
      resource.interactions = new Map(
        value.latest.interactions.flatMap((event) =>
          event.data.kind === 'interaction' ? [[event.data.interactionRef, event] as const] : []
        )
      );
      return { view: value, resynced: true };
    };
    if (!resource.cursor) return snapshot();
    const value = await read(
      {
        handle: resource.connection.handle,
        commandId: crypto.randomUUID(),
        operation: 'runtime.activity.feed',
        payload: { ...payload, cursor: resource.cursor },
      },
      check
    );
    if (!value || !('retainedFrom' in value) || value.memberId !== resource.memberId)
      throw new HostTeamOperationError('invalid-result', 'unknown');
    if (value.gap || value.hasMore) return snapshot();
    resource.cursor = value.cursor;
    for (const event of value.events) {
      if (event.data.kind === 'state') resource.state = event.data.state;
      else if (event.data.kind === 'interaction')
        resource.interactions.set(event.data.interactionRef, event);
    }
    const retained = new Set(resource.state?.interactions.map((row) => row.interactionRef));
    for (const key of resource.interactions.keys())
      if (!retained.has(key)) resource.interactions.delete(key);
    return {
      view: {
        ...value,
        state: resource.state,
        latest: {
          text: [],
          tools: [],
          usage: [],
          compaction: null,
          interactions: [...resource.interactions.values()],
        },
      },
      resynced: false,
    };
  }
  function accept(resource: Resource, facts: HostPendingInteraction[], check: Current): void {
    const present = new Set<string>();
    for (const fact of facts) {
      const key = JSON.stringify([resource.key, fact.inputId, fact.interactionRef]);
      const requestId = requestByInteraction.get(key) ?? `host-interaction:${crypto.randomUUID()}`;
      let entry = pending.get(requestId);
      present.add(requestId);
      if (entry && JSON.stringify(entry.fact) !== JSON.stringify(fact)) {
        entry.outcome = 'unknown'; // A changed payload cannot reuse a retained interaction identity.
        hide(entry);
        continue;
      }
      if (!entry) {
        entry = {
          resource,
          current: check,
          fact: structuredClone(fact),
          visible: false,
          visibilityGeneration: 0,
          outcome: 'pending',
          request: projectHostToolApproval(
            fact,
            {
              teamName: hostTeamSelectionKey(resource.connection.handle.handleId),
              teamDisplayName: resource.connection.label,
              memberName: resource.label,
              runId: resource.runId,
              requestId,
            },
            Date.now()
          ),
        };
        pending.set(requestId, entry);
        requestByInteraction.set(key, requestId);
      }
      if (!entry.visible && (entry.outcome === 'pending' || entry.outcome === 'checking')) {
        entry.visible = true;
        emit(entry.request);
      }
    }
    for (const entry of [...pending.values()])
      if (entry.resource.key === resource.key && !present.has(entry.request.requestId))
        retireObservation(entry);
  }
  async function poll(): Promise<void> {
    if (polling) return;
    if (!hasListeners()) {
      tools.clear();
      return;
    }
    polling = true;
    const capturedEpoch = epoch;
    const check = options.captureScope();
    const active = () => check() && capturedEpoch === epoch && hasListeners();
    // Only a fully observed cycle without any launch or failed read may slow down.
    let quiet = false;
    try {
      if (priorScope && !priorScope()) {
        for (const entry of [...pending.values()]) forget(entry);
        resources.clear();
        tools.clear();
        idleUntil.clear();
      }
      priorScope = check;
      for (const entry of [...pending.values()])
        if (entry.fact.expiresAt <= Date.now()) forget(entry);
      const connections = await observeConnections(options.backend);
      if (!active()) return;
      if (connections.state !== 'ready') {
        for (const entry of pending.values()) hide(entry);
        tools.clear();
        return;
      }
      const toolCycle = tools.begin(connections, active);
      const retained = new Set<string>();
      let busy = false;
      const present = new Set(connections.bindings.map((row) => row.handle.handleId));
      for (const handleId of idleUntil.keys())
        if (!present.has(handleId)) idleUntil.delete(handleId);
      for (const connection of connections.bindings) {
        if (!active()) return;
        if (!listeners.size && !toolCycle.tracks(connection.handle.handleId)) continue;
        // Its last read had no launch, so no resource or presentation is retained for it.
        if ((idleUntil.get(connection.handle.handleId) ?? 0) > Date.now()) continue;
        let staged = false;
        try {
          const launch = await read(
            {
              handle: connection.handle,
              commandId: crypto.randomUUID(),
              operation: 'team.launch.read',
              payload: {},
            },
            active
          );
          if (launch === null) {
            idleUntil.set(connection.handle.handleId, Date.now() + HOST_APPROVAL_IDLE_POLL_MS);
            continue;
          }
          busy = true;
          idleUntil.delete(connection.handle.handleId);
          try {
            options.onLaunchObserved?.(connection.handle.handleId);
          } catch {
            /* A presentation hint cannot change this observation. */
          }
          if (!('launchId' in launch) || !('members' in launch))
            throw new Error('Invalid Host launch');
          for (const member of launch.members) {
            if (!active()) return;
            if (!member.generation || !member.controlAvailable) continue;
            const key = JSON.stringify([
              connection.handle.handleId,
              launch.launchId,
              member.memberId,
              member.generation,
            ]);
            retained.add(key);
            let resource = resources.get(key);
            if (!resource) {
              resource = {
                key,
                connection: structuredClone(connection),
                memberId: member.memberId,
                generation: member.generation,
                launchId: launch.launchId,
                runId: crypto.randomUUID(),
                label:
                  connection.members.find((row) => row.memberId === member.memberId)?.label ??
                  member.memberId,
                state: null,
                interactions: new Map(),
              };
              resources.set(key, resource);
            }
            try {
              const toolResource = {
                ...resource,
                rosterRevision: launch.rosterRevision,
                admission: launch.admission,
                connection: structuredClone(connection),
                label:
                  connection.members.find((row) => row.memberId === member.memberId)?.label ??
                  member.memberId,
                key: JSON.stringify([key, launch.rosterRevision]),
              };
              if (
                toolCycle.tracks(connection.handle.handleId) &&
                !tools.hasResource(toolResource.key)
              )
                resource.cursor = undefined;
              const observed = await activity(resource, active);
              if (!active()) return;
              if (listeners.size)
                accept(resource, pendingHostToolInteractions(observed.view, Date.now()), check);
              if (toolCycle.tracks(connection.handle.handleId)) {
                try {
                  const runtime = await read(
                    {
                      handle: connection.handle,
                      commandId: crypto.randomUUID(),
                      operation: 'runtime.read',
                      payload: { memberId: member.memberId, expectedGeneration: member.generation },
                    },
                    active
                  );
                  if (
                    !runtime ||
                    !('attached' in runtime) ||
                    runtime.memberId !== member.memberId ||
                    runtime.generation !== member.generation
                  )
                    throw new Error('Changed tool activity generation');
                  toolCycle.stage(toolResource, observed.view, runtime, observed.resynced);
                  staged = true;
                } catch {
                  if (!active()) return;
                  // Graph evidence is optional; the independently observed approval remains pending.
                }
              }
            } catch {
              if (!active()) return;
              for (const entry of pending.values()) if (entry.resource.key === key) hide(entry);
            }
          }
          // The confirming read only guards staged items; with none, rejecting the
          // permit could not change this cycle's presentation.
          if (staged && toolCycle.tracks(connection.handle.handleId)) {
            try {
              const latest = await read(
                {
                  handle: connection.handle,
                  commandId: crypto.randomUUID(),
                  operation: 'team.launch.read',
                  payload: {},
                },
                active
              );
              const identity = (value: typeof launch) =>
                JSON.stringify([
                  value.launchId,
                  value.rosterRevision,
                  value.members.map(({ memberId, generation, attemptId }) => [
                    memberId,
                    generation,
                    attemptId,
                  ]),
                ]);
              if (
                !latest ||
                !('launchId' in latest) ||
                !('members' in latest) ||
                identity(latest) !== identity(launch)
              )
                throw new Error('Changed tool activity launch');
            } catch {
              if (!active()) return;
              toolCycle.reject(connection.handle.handleId);
            }
          }
        } catch {
          busy = true;
          if (!active()) return;
          toolCycle.reject(connection.handle.handleId);
          // Failed reads grant nothing and never resolve the original user decision.
          for (const [key, resource] of resources)
            if (resource.connection.handle.handleId === connection.handle.handleId) {
              retained.add(key);
              for (const entry of pending.values()) if (entry.resource.key === key) hide(entry);
            }
        }
      }
      if (!active()) return;
      quiet = !busy;
      // An empty commit only retires prior presentation and never reads the final snapshot.
      if (toolCycle.hasWork && !toolCycle.hasStaged) toolCycle.commit(connections);
      else if (toolCycle.hasWork) {
        try {
          const finalConnections = await options.backend.getConnections();
          if (!active()) return;
          toolCycle.commit(finalConnections);
        } catch {
          tools.clear();
          if (!active()) return;
        }
      }
      for (const [key] of resources)
        if (!retained.has(key)) {
          for (const entry of [...pending.values()])
            if (entry.resource.key === key) retireObservation(entry);
          resources.delete(key);
        }
    } catch {
      quiet = false;
      if (active()) for (const entry of pending.values()) hide(entry);
      tools.clear();
    } finally {
      polling = false;
      if (!check()) tools.clear();
      if (expedited) {
        expedited = false;
        idleUntil.clear();
        quiet = false;
      }
      if (hasListeners()) schedule(quiet ? idleDelay() : HOST_APPROVAL_POLL_MS);
    }
  }
  function subscribe(listener: Listener): () => void {
    const token = Symbol();
    listeners.set(token, listener);
    for (const entry of pending.values())
      if (entry.visible && entry.current() && entry.fact.expiresAt > Date.now())
        listener(undefined, structuredClone(entry.request));
    if (!timer && !polling) {
      idleUntil.clear();
      void poll();
    } else expedite();
    return () => {
      listeners.delete(token);
      if (hasListeners()) return;
      epoch++;
      if (timer) clearTimeout(timer);
      timer = undefined;
    };
  }
  async function respond(
    teamName: string,
    runId: string,
    requestId: string,
    allow: boolean,
    message?: string
  ): Promise<void> {
    const entry = pending.get(requestId);
    if (!entry || entry.request.teamName !== teamName || entry.request.runId !== runId)
      throw new HostTeamOperationError('forbidden', 'not-dispatched');
    const observationGeneration = entry.visibilityGeneration;
    assertObserved(entry, observationGeneration, 'pending');
    const reply = captureHostToolReply(entry.fact, allow, message);
    const payload = {
      memberId: entry.resource.memberId,
      expectedGeneration: entry.resource.generation,
      inputId: entry.fact.inputId,
      interactionRef: entry.fact.interactionRef,
      reply,
    };
    const commandId = crypto.randomUUID();
    entry.outcome = 'checking';
    let dispatched = false;
    try {
      const value = await read(
        {
          handle: entry.resource.connection.handle,
          commandId: crypto.randomUUID(),
          operation: 'runtime.read',
          payload: {
            memberId: payload.memberId,
            expectedGeneration: payload.expectedGeneration,
          },
        },
        entry.current
      );
      assertPending(value, entry);
      assertObserved(entry, observationGeneration, 'checking');
      entry.originalReply = { commandId, payload: structuredClone(payload) };
      entry.outcome = 'submitted';
      dispatched = true;
      const response = await options.backend.invoke({
        handle: entry.resource.connection.handle,
        commandId,
        operation: 'runtime.interaction',
        payload,
      });
      current(entry.current, 'unknown');
      if (!response.ok) {
        if (response.outcome !== 'unknown') dispatched = false;
        throw new HostTeamOperationError(response.code, response.outcome, commandId);
      }
      const state = response.value;
      if (
        entry.outcome !== 'submitted' ||
        !state ||
        !('attached' in state) ||
        state.memberId !== payload.memberId ||
        state.generation !== payload.expectedGeneration ||
        state.interactions.find(
          (row) => row.interactionRef === payload.interactionRef && row.inputId === payload.inputId
        )?.phase !== 'resolved'
      )
        throw new HostTeamOperationError('hold', 'unknown', commandId);
      forget(entry);
    } catch (error) {
      // Do not heal an observed payload conflict with a late read/refusal.
      if (entry.outcome === 'checking' || entry.outcome === 'submitted')
        entry.outcome = dispatched ? 'unknown' : 'pending';
      throw error;
    }
  }
  async function updateSettings(teamName: string, raw: ToolApprovalSettings): Promise<void> {
    const settings = readBackendToolApprovalSettings(raw),
      check = options.captureScope();
    current(check);
    const handleId = parseHostTeamSelectionKey(teamName);
    const connections = await options.backend.getConnections();
    current(check);
    const matches = connections.bindings.filter(
      (connection) => connection.handle.handleId === handleId
    );
    if (connections.state !== 'ready' || matches.length !== 1)
      throw new HostTeamOperationError('forbidden', 'not-dispatched');
    const result = await options.backend.invoke({
      handle: matches[0].handle,
      commandId: crypto.randomUUID(),
      operation: 'runtime.approval.settings.update',
      payload: { settings },
    });
    current(check, 'unknown');
    if (!result.ok) throw new HostTeamOperationError(result.code, result.outcome);
    const value = result.value;
    if (
      !value ||
      !('settings' in value) ||
      JSON.stringify(readBackendToolApprovalSettings(value.settings)) !== JSON.stringify(settings)
    )
      throw new HostTeamOperationError('invalid-result', 'unknown');
  }
  async function readPreview(
    filePath: string,
    scope: ToolApprovalReadScope
  ): Promise<ToolApprovalFileContent> {
    const entry = pending.get(scope.requestId);
    if (
      !entry ||
      entry.request.teamName !== scope.teamName ||
      entry.request.runId !== scope.runId ||
      entry.outcome !== 'pending' ||
      !entry.visible ||
      entry.fact.expiresAt <= Date.now() ||
      filePath !== (entry.fact.toolInput.file_path ?? entry.fact.toolInput.notebook_path)
    )
      throw new HostTeamOperationError('forbidden', 'not-dispatched');
    const observationGeneration = entry.visibilityGeneration;
    const assertPreview = () => assertObserved(entry, observationGeneration, 'pending');
    assertPreview();
    let offset = 0,
      expectedSha256: string | undefined,
      expectedSource: string | undefined;
    let previousFlags: string | undefined;
    const chunks: string[] = [];
    for (let count = 0; count < 7; count++) {
      assertPreview();
      const payload = {
        memberId: entry.resource.memberId,
        expectedGeneration: entry.resource.generation,
        inputId: entry.fact.inputId,
        interactionRef: entry.fact.interactionRef,
        offset,
        ...(expectedSha256 ? { expectedSha256 } : {}),
        ...(expectedSource ? { expectedSource } : {}),
      };
      const value = await read(
        {
          handle: entry.resource.connection.handle,
          commandId: crypto.randomUUID(),
          operation: 'runtime.interaction.preview.read',
          payload,
        },
        entry.current
      );
      assertPreview();
      if (
        !value ||
        !('sourceFingerprint' in value) ||
        !('file' in value) ||
        (expectedSource !== undefined && expectedSource !== value.sourceFingerprint)
      )
        throw new HostTeamOperationError('invalid-result', 'unknown');
      const flags = JSON.stringify([
        value.sourceFingerprint,
        value.exists,
        value.truncated,
        value.isBinary,
      ]);
      if (previousFlags !== undefined && previousFlags !== flags)
        throw new HostTeamOperationError('conflict', 'unknown');
      previousFlags = flags;
      const chunk = readBackendAttachmentChunk(value.file, { ...payload, attachmentId: 'preview' });
      if (!chunk) {
        if (chunks.length || (value.exists && !value.isBinary))
          throw new HostTeamOperationError('invalid-result', 'unknown');
        return {
          content: '',
          exists: value.exists,
          truncated: value.truncated,
          isBinary: value.isBinary,
        };
      }
      if (
        chunk.attachment.size > 2 * 1024 * 1024 ||
        chunk.attachment.filename !== 'preview' ||
        chunk.attachment.mimeType !== 'text/plain'
      )
        throw new HostTeamOperationError('invalid-result', 'unknown');
      expectedSha256 = chunk.sha256;
      expectedSource = value.sourceFingerprint;
      chunks.push(chunk.base64);
      if (chunk.nextOffset === null) {
        const bytes = Uint8Array.from(atob(chunks.join('')), (character) =>
          character.charCodeAt(0)
        );
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        assertPreview();
        const digest = [...new Uint8Array(hash)]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
        if (digest !== expectedSha256) throw new HostTeamOperationError('conflict', 'unknown');
        const latest = await read(
          {
            handle: entry.resource.connection.handle,
            commandId: crypto.randomUUID(),
            operation: 'runtime.read',
            payload: { memberId: payload.memberId, expectedGeneration: payload.expectedGeneration },
          },
          entry.current
        );
        assertPending(latest, entry);
        assertPreview();
        return {
          content: new TextDecoder().decode(bytes),
          exists: value.exists,
          truncated: value.truncated,
          isBinary: value.isBinary,
        };
      }
      offset = chunk.nextOffset;
    }
    throw new HostTeamOperationError('hold', 'unknown');
  }
  return {
    subscribe,
    expedite,
    subscribeActivity: tools.subscribe,
    setToolActivityTracking: tools.setTracking,
    respond,
    updateSettings,
    readPreview,
    isHostRequestId: (id: string) => id.startsWith('host-interaction:'),
    isPendingPreviewPath: (path: string) =>
      [...pending.values()].some(
        (entry) =>
          entry.visible &&
          path === (entry.fact.toolInput.file_path ?? entry.fact.toolInput.notebook_path)
      ),
  };
}

function assertPending(value: unknown, entry: Pending): asserts value is BackendRuntimeSnapshot {
  const state = value as BackendRuntimeSnapshot | null;
  const fact = state?.interactions?.find(
    (row) => row.interactionRef === entry.fact.interactionRef && row.inputId === entry.fact.inputId
  );
  const input = state?.inputs?.find((row) => row.inputId === entry.fact.inputId);
  if (
    !state ||
    state.memberId !== entry.resource.memberId ||
    state.generation !== entry.resource.generation ||
    state.sealed ||
    state.phase !== 'allocated' ||
    state.custody !== 'owned' ||
    !state.attached ||
    !fact ||
    fact.kind !== entry.fact.kind ||
    fact.phase !== 'pending' ||
    fact.expiresAt !== entry.fact.expiresAt ||
    fact.expiresAt <= Date.now() ||
    !input ||
    !['claimed', 'consumed', 'unknown'].includes(input.phase)
  )
    throw new HostTeamOperationError('hold', 'not-dispatched');
}
