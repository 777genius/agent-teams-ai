import { z } from 'zod';
import { parsePreparationEnvelope, selectBoundHostTeam, json } from './teamHostEnvelope.js';
import { executeTeamModelProbe } from './teamLaunchModelProbe.js';
import { readTeamModelProbeStatus } from './teamLaunchModelProbeStatus.js';
import { ActionModelReadinessHeld } from './captureActionModelReadiness.js';
import { withDisplayRead } from './displayReadCache.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { HostMethod } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { HostedTeam, RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { HostTeamProjectContexts } from '../team-project-context/HostTeamProjectContexts.js';

function requestsReleasedAbsence(payload: unknown): boolean {
  return (
    !!payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    'requireReleased' in payload
  );
}

/** Closed provenance for an owner hold that carries no launch reason of its own. */
function launchHoldOwnerReason(error: unknown, onUnexpected?: () => void): string {
  if (error instanceof TeamOwnerError) return error.reason ?? 'team-owner';
  if (error instanceof RuntimeOwnerError) return 'runtime-owner';
  onUnexpected?.();
  return 'unexpected';
}

/** Names only (class, first stack frame): tells which unclassified exception became the closed `unexpected` hold. */
function writeUnexpectedLaunchDiagnostic(operation: string, error: unknown): void {
  try {
    // File basenames and line numbers of the first frames only (directories would be redacted away), plus a closed code.
    const frames = error instanceof Error
      ? (error.stack ?? '').split('\n').slice(1).filter(line => !line.includes('node:internal')).slice(0, 5)
        .map(line => /([^/\\()\s]+:\d+):\d+\)?$/.exec(line)?.[1] ?? null)
      : null;
    const name = error instanceof Error ? error.constructor.name : typeof error;
    const code = error instanceof Error && typeof (error as { code?: unknown }).code === 'string'
      ? String((error as { code: string }).code).slice(0, 40) : null;
    process.stderr.write(`legacy-agent-host: team-launch-unexpected ${JSON.stringify({ operation, name, code, frames })}\n`);
  } catch { /* A diagnostic never changes the closed result. */ }
}

/** Captured launch and original model-readiness routes share the project admission gate. */
export function createTeamLaunchMethods(options: {
  profile: Pick<TeamHostProfile, 'owner' | 'principalId'>; teams: ReadonlyMap<string, HostedTeam>;
  runtime?: RuntimeTeamCoordinator; management?: ProviderManagementCoordinator;
  contexts: HostTeamProjectContexts; assertCurrent(): void;
}): Record<string, HostMethod> {
  const { profile, teams, runtime, management, contexts, assertCurrent } = options;
  const launchMethods: Record<string, HostMethod> = {};
  for (const operation of [
    'capture',
    'start',
    'read',
    'retry',
    'configuration.read',
    'model.configuration.read',
    'restorations.read',
    'resume.prepare',
  ] as const) {
    launchMethods[`team.launch.${operation}`] = {
      lane:
        operation === 'read' ||
        operation === 'configuration.read' ||
        operation === 'model.configuration.read' ||
        operation === 'restorations.read' ||
        operation === 'resume.prepare'
          ? 'control'
          : 'work',
      async handle(raw): Promise<JsonValue> {
        try {
          assertCurrent();
          const input = parsePreparationEnvelope(raw, `team.launch.${operation}`),
            selected = selectBoundHostTeam(input, profile.owner, teams);
          if (!selected) throw new TeamLaunchError('forbidden', 'binding');
          if (input.runtimeSourceOriginals) {
            if (!runtime || operation !== 'configuration.read') throw new TeamLaunchError('hold', 'source-originals');
            return { ok: true, value: null, runtimeSourceOriginals: await runtime.execute(
              selected.definition.binding.teamId, 'source.originals.read', input.runtimeSourceOriginals, input.commandId) };
          }
          const requireReleased = operation === 'read' && requestsReleasedAbsence(input.payload);
          let payload = input.payload;
          if (requireReleased) {
            // The proof flag only qualifies an absent launch; it never reaches launch selection.
            z.object({ requireReleased: z.literal(true) }).strict().parse(payload);
            payload = {};
          }
          if (operation === 'model.configuration.read' && runtime)
            return {
              ok: true,
              value: await runtime.executeLaunch(
                selected.definition.binding.teamId,
                operation,
                input.commandId,
                payload
              ),
            };
          if (
            !runtime ||
            !teams.has(selected.definition.binding.teamId) ||
            ((operation === 'read' || operation === 'configuration.read') &&
              !runtime.hasCurrentCapture(selected.definition.binding.teamId) &&
              !(payload && typeof payload === 'object' && 'launchId' in payload))
          ) {
            if (operation !== 'read' && operation !== 'configuration.read')
              throw new TeamLaunchError('invalid', 'runtime-unconfigured');
            z.object({}).strict().parse(payload);
            const absent = selected.owner.withLaunchAuthority(profile.principalId, 'read', () => ({
              ok: true,
              value: null,
            }));
            // An absent launch reads as stopped only with the stopped proof a definition edit
            // requires; anything less stays unknown.
            if (requireReleased)
              try {
                contexts.assertReleased(selected);
              } catch {
                throw new TeamLaunchError('hold', 'runtime-release-unproven');
              }
            return absent;
          }
          return {
            ok: true,
            value: await (['capture', 'start', 'retry'].includes(operation)
              ? contexts.withLaunch({ team: selected, handleId: input.binding.handleId }, async () => runtime!.executeLaunch(
              selected.definition.binding.teamId,
              operation,
              input.commandId,
              payload,
              (input.localModelReadinessTransfer ? contexts.captureReadinessTransfer(
                { team: selected, handleId: input.binding.handleId }, input.localModelReadinessTransfer) : undefined) ?? (input.localModelReadinessOrigin ? {
                preparation: input.localModelReadinessOrigin, owner: profile.owner,
                handleId: input.binding.handleId, scope: input.binding.scope,
              } : undefined)
            )) : (operation === 'read' || operation === 'configuration.read') && !requireReleased
              // Display reads: launch decisions never run here, so recent custody verdicts are reused.
              // A read that carries the released proof request answers a definition edit, not a display.
              ? withDisplayRead(() => runtime!.executeLaunch(
                selected.definition.binding.teamId, operation, input.commandId, payload))
              : runtime.executeLaunch(selected.definition.binding.teamId, operation, input.commandId, payload)),
            ...(input.localModelReadinessCapture ? { localModelReadinessCapture: json(
              runtime.readModelReadinessCapture(selected.definition.binding.teamId, input.localModelReadinessCapture)) } : {}),
          };
        } catch (error) {
          const code =
            error instanceof TeamLaunchError ||
            error instanceof TeamOwnerError ||
            error instanceof RuntimeOwnerError
              ? error.code
              : error instanceof z.ZodError
                ? 'invalid'
                : 'hold';
          return {
            ok: false,
            code,
            outcome: code === 'hold' ? 'unknown' : 'rejected',
            ...(error instanceof TeamLaunchError || error instanceof ActionModelReadinessHeld
              ? { reason: error.reason }
              : code === 'hold'
                ? { reason: launchHoldOwnerReason(error, () => writeUnexpectedLaunchDiagnostic(operation, error)) }
                : {}),
          };
        }
      },
    };
  }

  if (runtime && management)
    for (const action of ['start', 'read', 'cancel', 'status'] as const) {
      launchMethods[`team.launch.probe.${action}`] = {
        lane: action === 'start' ? 'work' : 'control',
        async handle(raw): Promise<JsonValue> {
          try {
            assertCurrent();
            const input = parsePreparationEnvelope(raw, `team.launch.probe.${action}`),
              selected = selectBoundHostTeam(input, profile.owner, teams);
            if (!selected) throw new TeamLaunchError('forbidden', 'binding');
            const request = {
              runtime: runtime!,
              management: management!,
              teamId: selected.definition.binding.teamId,
              commandId: input.commandId,
              payload: input.payload,
            };
            // A waiting status carries no outcome; the full read alone projects one.
            if (action === 'status')
              return { ok: true, value: await readTeamModelProbeStatus(request) };
            return {
              ok: true,
              value: json(
                await executeTeamModelProbe({
                  ...request,
                  action,
                  ...(input.localModelReadinessOrigin ? { readiness: {
                    preparation: input.localModelReadinessOrigin, owner: profile.owner,
                    handleId: input.binding.handleId, scope: input.binding.scope,
                  } } : {}),
                })
              ),
            };
          } catch (error) {
            const code =
              error instanceof TeamLaunchError ||
              error instanceof TeamOwnerError ||
              error instanceof ManagementCommandError
                ? error.code === 'held'
                  ? 'hold'
                  : error.code
                : error instanceof z.ZodError
                  ? 'invalid'
                  : 'hold';
            return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
          }
        },
      };
    }
  return launchMethods;
}
