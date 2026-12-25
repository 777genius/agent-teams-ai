import { managementValuesEqual } from '../management/identity.js';
import { runtimeCaptureCwd } from './runtimeCaptureSource.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';

/**
 * A restore asks whether each retained reference is still usable. The selected originals were just
 * prepared by the caller, so they answer it; the global legacy reader needs an all-history
 * initialization that no cold start performs and would hold every cold restore.
 */
export function selectedReferenceAvailability(input: {
  sources: RuntimeRecipeSources;
  selected: readonly {
    member: RuntimeCaptureSource['members'][number];
    original?: { reference?: { sourceId: string; revision: string } | undefined } | undefined;
  }[];
  scope: { teamId: string; projectId: string; workspaceId: string };
  savedSettings: RuntimeCaptureSource['savedSettings'];
  held(): never;
  stable(): void;
}): NonNullable<RuntimeRecipeSources['assertReferenceAvailable']> {
  return (reference, scope, cwd) => {
    if (!input.sources.assertReferenceAvailable) return;
    const row = input.selected.find(
      (value) =>
        value.original?.reference !== undefined &&
        managementValuesEqual(value.original.reference, {
          sourceId: reference.sourceId,
          revision: reference.revision,
        }) &&
        cwd === runtimeCaptureCwd({ savedSettings: input.savedSettings }, value.member)
    );
    if (
      !row ||
      scope.teamId !== input.scope.teamId ||
      scope.projectId !== input.scope.projectId ||
      scope.workspaceId !== input.scope.workspaceId
    )
      return input.held();
    input.stable();
  };
}
