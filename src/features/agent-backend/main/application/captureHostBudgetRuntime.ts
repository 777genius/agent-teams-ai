import { HostTeamOperationError } from '../../contracts/taskSubmission';
import { hostTeamSelectionKey } from '../../contracts/teamSelection';
import { createHostTeamLifecycle } from '../../core/application/createHostTeamLifecycle';
import { captureHostProjectFamily } from '../../core/application/hostProjectBindings';

import { captureHostTeamReads } from './CapturedHostTeamReads';

import type { BackendLaunchSnapshot } from '../../contracts/launch';
import type { AgentBackendApi } from '../../contracts/operations';
import type { HostProjectConnection } from '../../core/application/hostProjectBindings';
import type { CapturedHostReadScope } from './CapturedHostTeamReads';

const unavailable = (): never => {
  throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
};
const launchIdentity = (launch: BackendLaunchSnapshot): string =>
  JSON.stringify({
    launchId: launch.launchId,
    rosterRevision: launch.rosterRevision,
    members: launch.members.map(({ memberId, generation, attemptId }) => ({
      memberId,
      generation,
      attemptId,
    })),
  });

/** One local budget publication captures its logical owner and all original generations. */
export async function captureHostBudgetRuntime(
  scope: CapturedHostReadScope,
  logicalTeamName: string
) {
  const reads = await captureHostTeamReads(scope);
  if (!reads) return unavailable();
  const matches: string[] = [];
  for (const binding of reads.bindings.filter((row) => !row.projectContext)) {
    const key = hostTeamSelectionKey(binding.handle.handleId);
    const product = await reads.product(key);
    if (product.data.teamName === logicalTeamName) matches.push(key);
  }
  reads.assertCurrent();
  if (matches.length !== 1 || reads.unavailableOwners.length) return unavailable();
  const family = captureHostProjectFamily(scope.feature.listBindings(scope.contextId), matches[0]);
  const current = () => {
    if (!scope.isCurrent()) return false;
    // Retained Stops fence this family, not unrelated catalog additions.
    try {
      family.assertSame(scope.feature.listBindings(scope.contextId));
      return family.targets.every((row) =>
        scope.feature.authorizeHandle(scope.contextId, row.handle)
      );
    } catch {
      return false;
    }
  };
  const backend: Pick<AgentBackendApi, 'invoke'> = {
    invoke: async (request) => {
      if (!current()) return unavailable();
      const result = await scope.feature.facade.invoke(request, { isCurrent: current });
      if (!current()) throw new HostTeamOperationError('forbidden', 'unknown');
      return result;
    },
  };
  const lifecycle = createHostTeamLifecycle(backend);
  const captured: {
    name: string;
    connection: HostProjectConnection;
    identity: string;
    alive: boolean | undefined;
    stop(): Promise<void>;
  }[] = [];
  // Finish every read before any Stop. An absent launch needs an original
  // no-allocation or Host released proof, just as the ordinary project-family controls do.
  for (const connection of family.targets) {
    const state = await lifecycle.read(connection, current);
    if (!state) {
      const product = await reads.product(hostTeamSelectionKey(connection.handle.handleId));
      if (product.data.lifecycle?.cleanupPending) return unavailable();
      if (
        !product.data.runtimeNeverLaunched &&
        !(await lifecycle.readReleasedAbsence(connection, current))
      )
        return unavailable();
      continue;
    }
    captured.push({
      name: hostTeamSelectionKey(connection.handle.handleId),
      connection,
      identity: launchIdentity(state.launch),
      alive: state.alive,
      stop: lifecycle.captureStop(connection, structuredClone(state.launch), current),
    });
  }
  if (!current()) return unavailable();
  const selected = (name: string) => {
    if (!current()) return unavailable();
    const entry = captured.find((row) => row.name === name);
    return entry ?? unavailable();
  };
  const readOriginal = async (name: string) => {
    const entry = selected(name);
    const state = await lifecycle.read(entry.connection, current);
    if (!state || launchIdentity(state.launch) !== entry.identity) return unavailable();
    entry.alive = state.alive;
    return state;
  };
  return {
    runtimeNames: captured.map((entry) => entry.name),
    // Unknown custody remains eligible for the captured stop/reconciliation.
    aliveTeams: () => captured.filter((entry) => entry.alive !== false).map((entry) => entry.name),
    ownsTeam: async (name: string) => {
      await readOriginal(name);
      return true;
    },
    stopTeam: async (name: string) => {
      const entry = selected(name);
      // A same-generation ownership read may already confirm release after a
      // lost Stop reply. Otherwise replay only the original command identities.
      if (entry.alive !== false) await entry.stop();
    },
    isTeamAlive: async (name: string) => {
      const state = await readOriginal(name);
      if (state.alive === undefined) throw new HostTeamOperationError('hold', 'unknown');
      return state.alive;
    },
  };
}
