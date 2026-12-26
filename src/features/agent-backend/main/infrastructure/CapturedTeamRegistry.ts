import {
  createTeamRegistryPayloadSchema,
  MAX_HOST_TEAMS,
  teamRegistryListResponseSchema,
  teamRegistryListSchema,
  teamRegistryReceiptSchema,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';
import {
  createTeamLaunchCaptureResultSchema,
  type CreateTeamLaunchPreparationInput,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchPreparationSnapshotSchema,
  createTeamLaunchSubmitResultSchema,
  modelProbeWaitingStatusSchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

import { createLogger } from '@shared/utils/logger';

import { TeamCreationRefusal, TeamCreationWorkspaceRefused } from '../../contracts/creation';
import {
  assertBackendRequestGuard,
  BackendRoutingError,
  captureBackendPayload,
  captureOwnerBinding,
} from '../application/backendBinding';

import { type CapturedHostClient, observeCapturedHostStartup } from './CapturedHostClient';
import { readinessPreparationWire, readinessRemaining } from './CapturedLocalModelReadiness';

import type { BackendOwnerBinding, BackendRequestGuard } from '../application/backendBinding';
import type {
  CapturedReadinessOrigin,
  LocalModelReadinessContext,
} from './CapturedLocalModelReadiness';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type { LocalModelReadinessCapture } from '@agent-teams/legacy-agent-host/team-host';
import type {
  CreateTeamRegistryPayload,
  TeamRegistryList,
  TeamRegistryReceipt,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';

/** Main captures the owner and context; creation outcomes remain only at that Host. */
export class CapturedTeamRegistry {
  constructor(
    private readonly options: {
      owner: BackendOwnerBinding;
      client: Pick<CapturedHostClient, 'request'>;
      start(): Promise<unknown>;
      available(): boolean;
    }
  ) {}

  private async request(
    method:
      | 'team.registry.create'
      | 'team.registry.lookup'
      | 'team.registry.list'
      | 'team.creation.prepare'
      | 'team.creation.probe.read'
      | 'team.creation.probe.status'
      | 'team.creation.probe.cancel'
      | 'team.creation.capture'
      | 'team.creation.submit'
      | 'team.creation.lookup',
    commandId: string,
    payload: unknown,
    guard?: BackendRequestGuard,
    readiness?: CapturedReadinessOrigin,
    allocation?: { capture?: LocalModelReadinessCapture; budget?: LocalModelReadinessContext }
  ) {
    const owner = captureOwnerBinding(this.options.owner);
    const client = this.options.client;
    const captured = captureBackendPayload(payload);
    const origin = readiness
      ? { ...readiness, origin: structuredClone(readiness.origin) }
      : undefined;
    const selectedCapture = allocation?.capture ? structuredClone(allocation.capture) : undefined;
    const budget = allocation?.budget ?? origin?.budget;
    if (origin && method !== 'team.creation.prepare')
      throw new BackendRoutingError('invalid-binding');
    if (
      (selectedCapture && method !== 'team.creation.submit') ||
      (method === 'team.creation.capture' && !budget)
    )
      throw new BackendRoutingError('invalid-binding');
    this.current(guard);
    if (method === 'team.registry.list') observeCapturedHostStartup('owner-start', 'registry-list');
    await this.options.start();
    if (method === 'team.registry.list')
      observeCapturedHostStartup('owner-started', 'registry-list');
    const wire = origin ? readinessPreparationWire(origin) : undefined;
    const remaining = budget ? readinessRemaining(budget) : undefined;
    this.current(guard);
    if (method === 'team.registry.list') observeCapturedHostStartup('read-start', 'registry-list');
    const result = await client.request(
      method,
      {
        owner: owner as unknown as JsonValue,
        commandId,
        payload: captured,
        ...(wire ? { localModelReadinessOrigin: wire as unknown as JsonValue } : {}),
        ...(selectedCapture
          ? { localModelReadinessCapture: selectedCapture as unknown as JsonValue }
          : {}),
        ...(method === 'team.creation.capture'
          ? { localModelReadinessRemainingMs: remaining! }
          : {}),
      },
      {
        control: ![
          'team.registry.create',
          'team.creation.prepare',
          'team.creation.capture',
          'team.creation.submit',
        ].includes(method),
        ...(budget ? { remainingMs: budget.remainingMs.bind(budget) } : {}),
      }
    );
    if (method === 'team.registry.list')
      observeCapturedHostStartup('read-complete', 'registry-list');
    this.current(guard, 'unknown');
    if (budget) readinessRemaining(budget, 'unknown');
    if (
      (method === 'team.registry.create' ||
        method === 'team.creation.capture' ||
        method === 'team.creation.submit') &&
      result &&
      typeof result === 'object' &&
      !Array.isArray(result) &&
      result.ok === false &&
      result.outcome === 'rejected' &&
      (result.code === 'invalid' ||
        result.code === 'conflict' ||
        result.code === 'forbidden' ||
        result.code === 'unavailable')
    )
      throw new TeamCreationRefusal(result.code, 'rejected');
    if (result && typeof result === 'object' && !Array.isArray(result) && result.ok === false) {
      // Closed identifiers only; the Host never sends messages or user data here.
      const closed = (value: unknown) =>
        typeof value === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(value) ? value : null;
      createLogger('Host:TeamRegistry').diagnostic('Host refusal', {
        method,
        code: closed(result.code),
        reason: closed(result.reason),
        cause: closed(result.cause),
        at: Array.isArray(result.at) ? result.at.slice(0, 5).map(closed) : null,
      });
    }
    if (
      method === 'team.creation.prepare' &&
      result &&
      typeof result === 'object' &&
      !Array.isArray(result) &&
      result.ok === false &&
      result.code === 'invalid' &&
      typeof result.reason === 'string' &&
      result.reason.startsWith('creation-workspace')
    ) {
      const realPrefix = 'creation-workspace-real-path:';
      throw new TeamCreationWorkspaceRefused(
        result.reason === 'creation-workspace-missing',
        result.reason.startsWith(realPrefix) ? result.reason.slice(realPrefix.length) : undefined
      );
    }
    if (!result || typeof result !== 'object' || Array.isArray(result) || result.ok !== true)
      throw new BackendRoutingError(
        'hold',
        method === 'team.registry.list' ? 'not-dispatched' : 'unknown'
      );
    return result.value;
  }

  private current(
    guard?: BackendRequestGuard,
    outcome: 'not-dispatched' | 'unknown' = 'not-dispatched'
  ): void {
    if (!this.options.available()) throw new BackendRoutingError('unavailable', outcome);
    assertBackendRequestGuard(guard, outcome);
  }

  async list(contextId: string, guard?: BackendRequestGuard) {
    const owner = JSON.stringify(captureOwnerBinding(this.options.owner));
    const client = this.options.client;
    const original: BackendRequestGuard = {
      isCurrent: () => {
        assertBackendRequestGuard(guard);
        return (
          this.options.client === client &&
          JSON.stringify(captureOwnerBinding(this.options.owner)) === owner
        );
      },
    };
    this.current(original);
    const commandId = crypto.randomUUID();
    const result: TeamRegistryList = { teams: [], held: [] };
    const ids = new Set<string>(),
      handles = new Set<string>(),
      names = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined, revision: string | undefined;
    let totalTeams = 0,
      totalHeld = 0;
    const refuse = () => {
      throw new BackendRoutingError('hold');
    };
    // Every page carries at least one Team.
    for (let page = 0; page < MAX_HOST_TEAMS; page++) {
      const value = teamRegistryListResponseSchema.parse(
        await this.request(
          'team.registry.list',
          commandId,
          { contextId, ...(cursor === undefined ? {} : { cursor }) },
          original
        )
      );
      this.current(original, 'unknown');
      const paged = 'kind' in value;
      if (!paged && page !== 0) refuse();
      if (paged) {
        if (page === 0) {
          revision = value.revision;
          totalTeams = value.totalTeams;
          totalHeld = value.totalHeld;
        } else if (
          revision !== value.revision ||
          totalTeams !== value.totalTeams ||
          totalHeld !== value.totalHeld
        )
          refuse();
        if (result.held.length && value.teams.length) refuse();
      } else {
        totalTeams = value.teams.length;
        totalHeld = value.held.length;
      }
      if (totalTeams + totalHeld > MAX_HOST_TEAMS) refuse();
      for (const row of [...value.teams, ...value.held.map((entry) => entry.record)]) {
        const name = row.teamName.toLowerCase();
        if (
          row.contextId !== contextId ||
          ids.has(row.teamId) ||
          handles.has(row.binding.handleId) ||
          names.has(name)
        )
          refuse();
        ids.add(row.teamId);
        handles.add(row.binding.handleId);
        names.add(name);
      }
      result.teams.push(...value.teams);
      result.held.push(...value.held);
      if (
        result.teams.length > totalTeams ||
        result.held.length > totalHeld ||
        (result.held.length > 0 && result.teams.length !== totalTeams)
      )
        refuse();
      const next = paged ? value.nextCursor : null;
      if (next === null) {
        if (result.teams.length !== totalTeams || result.held.length !== totalHeld) refuse();
        this.current(original, 'unknown');
        return teamRegistryListSchema.parse(result);
      }
      if (
        ids.size >= totalTeams + totalHeld ||
        cursors.has(next) ||
        Number(next.split('.')[0]) !== ids.size
      )
        refuse();
      cursors.add(next);
      cursor = next;
    }
    return refuse();
  }

  async create(
    commandId: string,
    value: CreateTeamRegistryPayload,
    guard?: BackendRequestGuard
  ): Promise<TeamRegistryReceipt> {
    const payload = createTeamRegistryPayloadSchema.parse(structuredClone(value));
    return teamRegistryReceiptSchema.parse(
      await this.request('team.registry.create', commandId, payload, guard)
    );
  }

  async lookup(
    commandId: string,
    expected: CreateTeamRegistryPayload,
    guard?: BackendRequestGuard
  ): Promise<TeamRegistryReceipt | null> {
    const payload = createTeamRegistryPayloadSchema.parse(structuredClone(expected));
    const value = await this.request(
      'team.registry.lookup',
      commandId,
      { contextId: payload.contextId, expected: payload },
      guard
    );
    return value === null ? null : teamRegistryReceiptSchema.parse(value);
  }

  async prepareCreation(
    action: 'prepare' | 'probe.read' | 'probe.cancel',
    input: CreateTeamLaunchPreparationInput,
    guard?: BackendRequestGuard,
    readiness?: CapturedReadinessOrigin
  ) {
    const captured = createTeamLaunchPreparationInputSchema.parse(structuredClone(input));
    return createTeamLaunchPreparationSnapshotSchema.parse(
      await this.request(
        `team.creation.${action}`,
        captured.preparationId,
        captured,
        guard,
        readiness
      )
    );
  }

  /**
   * The Host's lighter waiting read of one running model group: it never yields a phase,
   * readiness or digest. `true` only means "still running"; any other answer needs the full read.
   */
  async creationProbeStatus(
    probeCommandId: string,
    input: CreateTeamLaunchPreparationInput,
    guard?: BackendRequestGuard
  ): Promise<boolean> {
    const captured = createTeamLaunchPreparationInputSchema.parse(structuredClone(input));
    const status = modelProbeWaitingStatusSchema.parse(
      await this.request('team.creation.probe.status', probeCommandId, captured, guard)
    );
    if (status.commandId !== probeCommandId) throw new BackendRoutingError('hold', 'unknown');
    return status.running;
  }

  async submitCreation(
    commandId: string,
    input: CreateTeamLaunchPreparationInput,
    guard?: BackendRequestGuard,
    capture?: LocalModelReadinessCapture,
    budget?: LocalModelReadinessContext
  ) {
    const captured = createTeamLaunchPreparationInputSchema.parse(structuredClone(input));
    let value;
    try {
      value = await this.request('team.creation.submit', commandId, captured, guard, undefined, {
        capture,
        budget,
      });
    } catch (error) {
      // One original read can recover a completed capture without claiming native admission.
      // A published Team with an incomplete/in-flight capture remains held at this owner.
      value = await this.request('team.creation.lookup', commandId, captured, guard);
      if (value === null) throw error;
    }
    return createTeamLaunchSubmitResultSchema.parse(value);
  }

  async captureCreation(
    commandId: string,
    input: CreateTeamLaunchPreparationInput,
    guard: BackendRequestGuard,
    budget: LocalModelReadinessContext
  ) {
    const captured = createTeamLaunchPreparationInputSchema.parse(structuredClone(input));
    return createTeamLaunchCaptureResultSchema.parse(
      await this.request('team.creation.capture', commandId, captured, guard, undefined, { budget })
    );
  }

  async lookupCreation(
    commandId: string,
    input: CreateTeamLaunchPreparationInput,
    guard?: BackendRequestGuard,
    budget?: LocalModelReadinessContext
  ) {
    const captured = createTeamLaunchPreparationInputSchema.parse(structuredClone(input));
    const value = await this.request(
      'team.creation.lookup',
      commandId,
      captured,
      guard,
      undefined,
      { budget }
    );
    return value === null ? null : createTeamLaunchSubmitResultSchema.parse(value);
  }
}
