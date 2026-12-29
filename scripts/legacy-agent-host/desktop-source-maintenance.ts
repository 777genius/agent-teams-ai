import { projectRepairPassiveObservation } from './desktop-repair-passive-observation.ts';
import type { createDesktopUiControls } from './desktop-ui-controls.ts';

/** Observe only the original bounded target read, preserving its refusal and single click. */
export function createSourceMaintenance(ui: ReturnType<typeof createDesktopUiControls>, card: string,
  phase: Record<string, unknown>) {
  return async (label: string, repairRevision?: string, updateRevision?: string): Promise<void> => {
    let observation: Record<string, unknown> | null = null;
    const revision = repairRevision ?? updateRevision;
    try {
      await ui.scrollTo(card + ' button', 'original OpenCode maintenance control', label, 12,
        revision ? { repairRevision: revision, observe: facts => { observation = projectRepairPassiveObservation(facts); } } : {});
    } catch (error) {
      if (revision && error instanceof Error &&
          error.message === 'UI read timed out: original OpenCode maintenance control; no mutation retry') {
        phase[repairRevision ? 'repairPassiveObservation' : 'updatePassiveObservation'] = observation;
      }
      throw error;
    }
    await ui.click(card + ' button', 'one original OpenCode maintenance action', label);
  };
}
