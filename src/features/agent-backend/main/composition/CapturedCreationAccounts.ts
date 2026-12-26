import { assertBackendRequestGuard, BackendRoutingError } from '../application/backendBinding';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { CapturedTeamCreationPort } from '../application/createdHostTeam';
import type { TeamCreateRequest } from '@shared/types/team';

/** Only the original foreground preparation carries a choice into Host's durable recipe capture. */
export class CapturedCreationAccounts {
  private readonly prepared = new Map<string, { profileId: string }>();
  constructor(
    private readonly resolve: (
      contextId: string,
      cwd: string,
      guard: BackendRequestGuard,
      token?: string
    ) => Promise<string | undefined>
  ) {}

  async bind(
    contextId: string,
    preparationId: string,
    draft: TeamCreateRequest,
    guard: BackendRequestGuard,
    token?: string
  ): Promise<void> {
    if (
      draft.providerId !== 'opencode' &&
      !draft.members.some((member) => member.providerId === 'opencode')
    )
      return;
    const profileId = await this.resolve(contextId, draft.cwd, guard, token);
    assertBackendRequestGuard(guard);
    if (!profileId) return;
    const key = JSON.stringify([contextId, preparationId]);
    const prior = this.prepared.get(key);
    if (prior && prior.profileId !== profileId) throw new BackendRoutingError('binding-conflict');
    if (!prior && this.prepared.size >= 256)
      this.prepared.delete(this.prepared.keys().next().value!);
    this.prepared.set(key, prior ?? { profileId });
  }

  wrap<T extends CapturedTeamCreationPort>(contextId: string, target: T): T {
    const selected = (input: Parameters<T['prepare']>[1]) => {
      const original = this.prepared.get(JSON.stringify([contextId, input.preparationId]));
      if (!original) return input;
      // The preparation's captured target owns the live request fence. The guard used to
      // resolve the account is intentionally short-lived and must not invalidate a later submit.
      return { ...input, managementProfileId: original.profileId };
    };
    return {
      ...target,
      prepare: (action, input, readiness) => target.prepare(action, selected(input), readiness),
      status: (probeCommandId, input) => target.status(probeCommandId, selected(input)),
      submit: (commandId, input) => target.submit(commandId, selected(input)),
    };
  }
}
