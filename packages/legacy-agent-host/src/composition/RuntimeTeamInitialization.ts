import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { createMemberEntry } from './createMemberEntry.js';
import { captureInitialRuntimeMemberAdmission } from './initialRuntimeModelAdmission.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import type { TeamHostProfile } from './TeamHost.js';

/** One original restoration. Pending proofs never enter runnable maps or become missing history. */
export class RuntimeTeamInitialization {
  private readonly profile: TeamHostProfile;
  private prepared = false;
  private complete = false;
  private pending: Promise<void> | undefined;

  constructor(private readonly options: {
    profile: TeamHostProfile;
    teams: ReadonlyMap<string, HostedTeam>;
    captures: RuntimeTeamCaptures;
    entries: Map<string, MemberEntry>;
    install(team: HostedTeam, entries: MemberEntry[]): void;
    assertCurrent(): void;
    prepareSources?(): Promise<void>;
  }) {
    this.profile = structuredClone(options.profile);
  }

  get ready(): boolean { return this.complete; }

  async settlePreparations(): Promise<void> {
    if (this.pending) await Promise.allSettled([this.pending]);
  }

  assertReady(): void {
    if (!this.complete) {
      void this.initialize().catch(() => {});
      throw new RuntimeOwnerError('hold');
    }
  }

  /** Reads may await the original restore; a new business/control request never queues behind it. */
  async beforeOperation(operation: string): Promise<void> {
    if (['read', 'lookup', 'checkpoints.read', 'activity.snapshot', 'activity.feed',
      'approval.settings.read', 'interaction.preview.read'].includes(operation)) await this.initialize();
    this.assertReady();
  }

  initialize(): Promise<void> {
    if (this.complete) return Promise.resolve();
    this.pending ??= Promise.resolve().then(async () => {
      if (this.complete) return;
      this.assertOriginal();
      await this.options.prepareSources?.();
      this.assertOriginal();
      this.prepare();
      this.finish();
    });
    return this.pending;
  }

  /** Preserve the original synchronous constructor order when no source proof is pending. */
  prepare(): void {
    this.assertOriginal();
    if (this.prepared) return;
    const { captures, entries, teams } = this.options, profile = this.profile;
    for (const team of teams.values()) team.definition = structuredClone(team.definition);
    captures.prepareRestore();
    for (const baseProfile of profile.runtime?.members ?? []) {
      const team = teams.get(baseProfile.teamId);
      if (!team) throw new RuntimeOwnerError('invalid');
      if (!captures.available(baseProfile.teamId)) continue;
      const entry = createMemberEntry({ root: profile.owner.storageRoot,
        ownerId: profile.owner.ownerId, team, baseProfile });
      const key = runtimeDigest(normalizeBinding(entry.binding));
      const initial = profile.runtime?.initialModelAdmissions?.length &&
        captureInitialRuntimeMemberAdmission(profile, entry, () => this.assertOriginal());
      if (initial) entry.initialModelAdmission = initial;
      if (entries.has(key)) throw new RuntimeOwnerError('invalid');
      entries.set(key, entry);
    }
    if (new Set([...entries.values()].map(entry => runtimeDigest(entry.config))).size !== entries.size)
      throw new RuntimeOwnerError('invalid');
    this.prepared = true;
  }

  finish(): void {
    this.assertOriginal();
    if (this.complete) return;
    if (!this.prepared) throw new RuntimeOwnerError('hold');
    for (const team of this.options.teams.values()) {
      const entries = [...this.options.entries.values()].filter(entry => entry.team === team);
      if (entries.length) this.options.install(team, entries);
    }
    this.options.captures.restore();
    this.assertOriginal();
    this.complete = true;
  }

  private assertOriginal(): void {
    this.options.assertCurrent();
    if (!managementValuesEqual(this.options.profile, this.profile))
      throw new RuntimeOwnerError('hold');
  }
}
