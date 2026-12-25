import type { TestContext } from 'node:test';
import { RuntimeTeamCoordinator } from '../../dist/composition/RuntimeTeamCoordinator.js';
import { restoreMemberSession } from '../../dist/composition/restoreMemberSession.js';
import { runtimeDigest } from '../../dist/runtime/identity.js';
import type { RuntimeBinding } from '../../dist/runtime/contracts.js';
import type { MemberEntry } from '../../dist/composition/MemberEntry.js';
import type { RuntimeOwner } from '../../dist/runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../../dist/team-launch/TeamLaunchOwner.js';

interface Owners {
  entries: Map<string, MemberEntry>;
  runtime: RuntimeOwner;
  launches: Map<string, TeamLaunchOwner>;
}
export const configuration = { model: 'TEST-next-model', effort: 'high' };

/** The real Host's private owners, observed on its own Runtime calls. */
export function leadOwners(t: TestContext) {
  let owners: Owners | undefined;
  const execute = RuntimeTeamCoordinator.prototype.execute;
  t.mock.method(RuntimeTeamCoordinator.prototype, 'execute', function (
    this: RuntimeTeamCoordinator, ...args: Parameters<typeof execute>) {
    owners = this as unknown as Owners;
    return execute.apply(this, args);
  });
  const lead = () => [...owners!.entries.values()].find((entry) => entry.profile.memberId === 'lead-id')!;
  return {
    lead,
    runtime: () => owners!.runtime,
    /** The restore of one command with a new selection, or its return. */
    restore(commandId: string, reference: string, options: { configuration?: typeof configuration;
      returnFromFailed?: boolean; expectedGeneration?: string } = {}): Promise<{ binding: RuntimeBinding }> {
      const entry = lead();
      return restoreMemberSession({
        entry, runtime: owners!.runtime, launch: owners!.launches.get(entry.profile.teamId)!, commandId,
        reference, expectedGeneration: entry.binding.generation, ...options,
        rekey(previous, selected) {
          owners!.entries.delete(runtimeDigest(previous));
          owners!.entries.set(runtimeDigest(selected.binding), selected);
        },
      });
    },
  };
}
