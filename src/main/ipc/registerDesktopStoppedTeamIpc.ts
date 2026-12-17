import { STOPPED_TEAM_IMPORT_CHANNEL } from '@features/agent-backend/contracts';

import type { createDesktopStoppedTeamOperations } from '../composition/createDesktopStoppedTeamOperations';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

type StoppedTeamOperations = ReturnType<typeof createDesktopStoppedTeamOperations>;
type StoppedTeamShell = Parameters<StoppedTeamOperations['import']>[0] & {
  captureSelection(): { isCurrent(): boolean };
};

/** The stopped-team import route captures the authenticated Main shell and renderer selection. */
export function registerDesktopStoppedTeamIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  stoppedTeams: StoppedTeamOperations,
  options: {
    readShell(): StoppedTeamShell | undefined;
    captureContext(event: IpcMainInvokeEvent): string | null;
  }
): () => void {
  ipc.handle(STOPPED_TEAM_IMPORT_CHANNEL, (event, request: unknown) => {
    const original = options.readShell(),
      contextSelection = original?.captureSelection(),
      contextId = options.captureContext(event);
    if (!original || !contextId)
      return { ok: false, reason: 'unsupported', outcome: 'not-dispatched' };
    return stoppedTeams.import(
      original,
      contextId,
      request,
      () => contextSelection?.isCurrent() === true && options.captureContext(event) === contextId
    );
  });
  return () => {
    ipc.removeHandler(STOPPED_TEAM_IMPORT_CHANNEL);
  };
}
