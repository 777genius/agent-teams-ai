import { OpenCodeV2CredentialScope } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { isTerminalCredentialOutcome } from '../management/CredentialCommandOwner.js';
import { assertManagementTarget, ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { matchesOpenCodeV2AuthWitness } from '../management/openCodeV2AuthWitness.js';
import type { CapturedOpenCodeV2Key } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { ManagementCommandStore, ManagementTarget, StoredCredentialCommand } from '../management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { CaptureManagementCommandRead, OriginalManagementRead } from '../management/readLegacyManagementTarget.js';

type Ports = {
  store: ManagementCommandStore;
  captureRead?: CaptureManagementCommandRead;
  assertCurrent(): void;
  select(profileId: string, configRevision: string): OpenCodeManagementProfile;
  target(profile: OpenCodeManagementProfile, original?: ManagementTarget): ManagementTarget;
  prepare(profile: OpenCodeManagementProfile, assertOriginal: () => void, original: ManagementTarget): Promise<void>;
};

/** Original credential publications are compared locally; they never become new credential proofs. */
export class OpenCodeV2CredentialHistory {
  constructor(private readonly ports: Ports) {}

  /** Retain the same checking-only original; a lost read never becomes a fresh target. */
  private assertRead(profile: OpenCodeManagementProfile, row: StoredCredentialCommand,
    reads: Map<string, OriginalManagementRead>) {
    let read = reads.get(row.commandId);
    if (!read) {
      const capture = this.ports.captureRead;
      if (typeof capture !== 'function') throw new ManagementCommandError('held');
      read = capture({ profileId: profile.profileId, configRevision: profile.configRevision }, row);
      reads.set(row.commandId, read);
    }
    read.assertOriginal();
  }

  private state(profile: OpenCodeManagementProfile, providerId: string,
    reads: Map<string, OriginalManagementRead>) {
    this.ports.assertCurrent();
    const target = this.ports.target(profile);
    let latest: StoredCredentialCommand | undefined, pending = false;
    for (const row of this.ports.store.list()) {
      if (row.kind !== 'credential.set' || row.providerId !== providerId ||
          row.profileId !== target.profileId || row.configRevision !== target.configRevision) continue;
      if (row.selectionFingerprintKdf === undefined) this.assertRead(profile, row, reads);
      else assertManagementTarget(row, this.ports.target(profile, row));
      pending ||= row.phase !== 'completed' && !isTerminalCredentialOutcome(row);
      if (row.openCodeV2?.authDigest && row.finishedAtMs !== undefined &&
          (!latest || row.finishedAtMs > latest.finishedAtMs!)) latest = row;
    }
    return { latest, pending };
  }

  async replacement(profile: OpenCodeManagementProfile, providerId: string,
    assertOperationOriginal: () => void, currentCommandId?: string): Promise<CapturedOpenCodeV2Key | undefined> {
    const target = this.ports.target(profile);
    const rows = () => [...this.ports.store.list()].filter((row): row is StoredCredentialCommand =>
      (row.kind === 'credential.set' || row.kind === 'credential.forget' || row.kind === 'credential.refresh') &&
      row.providerId === providerId && row.resourceId === target.resourceId && row.commandId !== currentCommandId);
    const originalRows = structuredClone(rows()), reads = new Map<string, OriginalManagementRead>();
    const lifetimeCurrent = () => {
      this.ports.assertCurrent();
      assertManagementTarget(target, this.ports.target(this.ports.select(profile.profileId, profile.configRevision)));
      if (!managementValuesEqual(originalRows, rows())) throw new ManagementCommandError('held');
      for (const read of reads.values()) read.assertOriginal();
    };
    const check = () => { lifetimeCurrent(); assertOperationOriginal(); };
    check();
    for (const row of originalRows) {
      let original: OpenCodeManagementProfile;
      try { original = this.ports.select(row.profileId, row.configRevision); }
      catch { throw new ManagementCommandError('held'); }
      if (row.selectionFingerprintKdf === undefined) this.assertRead(original, row, reads);
      else await this.ports.prepare(original, check, row);
      check();
      if (row.selectionFingerprintKdf !== undefined)
        assertManagementTarget(row, this.ports.target(original, row));
    }
    const selectLatest = () => {
      check();
      let latest: StoredCredentialCommand | undefined;
      for (const row of originalRows) {
        const original = this.ports.select(row.profileId, row.configRevision);
        if (row.selectionFingerprintKdf === undefined) this.assertRead(original, row, reads);
        else assertManagementTarget(row, this.ports.target(original, row));
        if (row.resourceHeld || row.phase !== 'completed' && !isTerminalCredentialOutcome(row))
          throw new ManagementCommandError('conflict');
        if (row.phase !== 'completed' && !row.openCodeV2?.authDigest) continue;
        if (row.finishedAtMs === undefined || latest?.finishedAtMs === row.finishedAtMs)
          throw new ManagementCommandError('held');
        if (!latest || row.finishedAtMs > latest.finishedAtMs!) latest = row;
      }
      return latest;
    };
    const latest = selectLatest();
    if (latest?.kind !== 'credential.set' || latest.terminalRejection !== true || latest.resourceHeld ||
        latest.openCodeV2?.phase !== 'probe-completed' || latest.openCodeV2.verification?.ok !== false ||
        this.ports.select(latest.profileId, latest.configRevision).nativeGeneration !== 'v2') return undefined;
    const auth = new OpenCodeV2CredentialScope(profile, providerId, () => {
      lifetimeCurrent(); return true;
    }).capture();
    if (!auth.present) return undefined;
    const assertOriginal = () => {
      check();
      if (!managementValuesEqual(latest, this.ports.store.read(latest.commandId) ?? null) || !auth.isCurrent())
        throw new ManagementCommandError('held');
    };
    assertOriginal();
    const matches = await matchesOpenCodeV2AuthWitness(auth, latest, assertOriginal);
    assertOriginal();
    return matches ? auth : undefined;
  }

  async connection(profile: OpenCodeManagementProfile, providerId: string, source: CapturedOpenCodeV2Key) {
    const reads = new Map<string, OriginalManagementRead>();
    const target = this.ports.target(profile), state = structuredClone(this.state(profile, providerId, reads));
    const assertCurrent = () => {
      this.ports.assertCurrent();
      assertManagementTarget(target, this.ports.target(this.ports.select(profile.profileId, profile.configRevision)));
      for (const read of reads.values()) read.assertOriginal();
      if (!source.isCurrent() || !managementValuesEqual(state, this.state(profile, providerId, reads)) ||
          state.latest && !managementValuesEqual(state.latest, this.ports.store.read(state.latest.commandId) ?? null))
        throw new ManagementCommandError('held');
    };
    assertCurrent();
    const { latest, pending } = state;
    const connected = source.present && !pending && latest?.phase === 'completed' &&
      latest.openCodeV2?.phase === 'probe-completed' && latest.openCodeV2.verification?.ok === true &&
      await matchesOpenCodeV2AuthWitness(source, latest, assertCurrent);
    assertCurrent();
    return { connected, assertCurrent };
  }
}
