import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { HostScheduledRuns } from './HostScheduledRuns.js';
import { envelopeSchema, equalFields, json } from './teamHostEnvelope.js';
import { scheduledRunInputSchema, scheduledRunKeySchema, scheduledRunTransportOriginalSchema } from './scheduledRunContracts.js';
import type { createHostProviderManagementComposition } from './createHostProviderManagementComposition.js';
import type { HostMethod } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { HostedTeam } from './MemberEntry.js';

/** The existing schedule owner receives only its preparation ports and admitted transport lookup. */
export function scheduledRunPreparationPorts(management: Pick<ReturnType<typeof createHostProviderManagementComposition>,
  'captureTemplates' | 'captureFingerprintIdentity' | 'prepareTemplates' | 'management'>) {
  return {
    captureTemplates: management.captureTemplates,
    captureFingerprintIdentity: management.captureFingerprintIdentity,
    prepareTemplates: management.prepareTemplates,
    captureClaudeConnection: (reference: Parameters<NonNullable<typeof management.management>['captureClaudeConnection']>[0]) =>
      management.management?.captureClaudeConnection(reference),
    captureRuntimeTransport: (reference: Parameters<NonNullable<typeof management.management>['captureRuntimeTransport']>[0]) =>
      management.management?.captureRuntimeTransport(reference),
  };
}
const privateEnvelopeSchema = envelopeSchema.extend({
  runtimeTransportOriginal: scheduledRunInputSchema.optional(),
}).strict();

/** Main-only schedule facade. No renderer generic-operation or MCP registration. */
export function createHostScheduledRunComposition(options: ConstructorParameters<typeof HostScheduledRuns>[0] & {
  teams: ReadonlyMap<string, HostedTeam>;
  initializeSources?(): Promise<void>;
}) {
  const runs = new HostScheduledRuns(options), methods: Record<string, HostMethod> = {};
  for (const operation of ['start', 'read', 'cancel'] as const)
    methods[`schedule.run.${operation}`] = {
      lane: operation === 'start' ? 'work' : 'control',
      async handle(raw): Promise<JsonValue> {
        try {
          options.assertWriter();
          const input = privateEnvelopeSchema.parse(raw), team = options.teams.get(input.binding.scope.teamId);
          if (!team || !equalFields(input.binding.owner, options.profile.owner) ||
              !equalFields(input.binding.scope, team.definition.scope)) throw new RuntimeOwnerError('forbidden');
          if (input.runtimeTransportOriginal) {
            if (operation !== 'read') throw new RuntimeOwnerError('forbidden');
            const selected = scheduledRunKeySchema.parse(input.payload);
            if (selected.runId !== input.runtimeTransportOriginal.runId ||
                selected.scheduleId !== input.runtimeTransportOriginal.scheduleId) throw new RuntimeOwnerError('conflict');
            const original = scheduledRunTransportOriginalSchema.parse(runs.readTransportOriginal(team, input.runtimeTransportOriginal));
            return { ok: true, value: null, runtimeTransportOriginal: json(original) };
          }
          if (operation === 'start') {
            const selected = scheduledRunInputSchema.parse(input.payload);
            if (selected.runId !== input.commandId) throw new RuntimeOwnerError('conflict');
            if (!options.prepareTemplates && options.initializeSources) await options.initializeSources();
            options.assertWriter();
            if (options.teams.get(input.binding.scope.teamId) !== team) throw new RuntimeOwnerError('forbidden');
            return { ok: true, value: json(await runs.start(team, selected)) };
          }
          const { runId, scheduleId } = scheduledRunKeySchema.parse(input.payload);
          return { ok: true, value: json(operation === 'read' ? runs.read(team, runId, scheduleId) : await runs.cancel(team, runId, scheduleId)) };
        } catch (error) {
          const code = error instanceof RuntimeOwnerError || error instanceof TeamOwnerError || error instanceof TeamLaunchError
            ? error.code : error instanceof z.ZodError ? 'invalid' : 'hold';
          return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
        }
      },
    };
  return { methods, seal: () => runs.seal(), close: () => runs.close() };
}
