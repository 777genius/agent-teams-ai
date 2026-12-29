import type { applyLiveHostTeamEdit, LiveHostTeamEditStep } from './applyLiveHostTeamEdit';
import type { ResolvedTeamMember } from '@shared/types';

type Baseline = Parameters<typeof applyLiveHostTeamEdit>[0]['baseline'];

/** Advance only after the corresponding Host operation is confirmed. */
export function advanceLiveEditBaseline(
  baseline: Baseline,
  step: LiveHostTeamEditStep,
  fields: { name: string; description: string; color: string; prompt: string },
  members: readonly ResolvedTeamMember[]
): Baseline {
  return structuredClone({
    ...baseline,
    ...(step.kind === 'config'
      ? {
          name: fields.name.trim(),
          savedDisplayName: fields.name.trim(),
          description: fields.description.trim(),
          color: fields.color.trim(),
          prompt: baseline.prompt !== undefined ? fields.prompt.trim() : undefined,
        }
      : {}),
    members,
  });
}
