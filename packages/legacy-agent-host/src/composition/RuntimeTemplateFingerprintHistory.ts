import { lstatSync, opendirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { managementValuesEqual } from '../management/identity.js';
import { validProfileDigestPairs } from '../management/commandIdentity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { readCapturedMcpBytes } from '../mcp-catalog/capturedFile.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { safeSegment } from '../team/identity.js';
import { liveRosterValidationRecord } from '../team-launch/liveRosterMembership.js';
import { validateMemberSelectionChain } from '../team-launch/memberActions.js';
import { validateNativeLaunchAdditions } from '../team-launch/nativeLaunchAddition.js';
import { validateLaunchRecord } from '../team-launch/validateLaunchRecord.js';
import { readCapturedRuntimeMcpRecipeArtifact } from './capturedRuntimeMcpRecipes.js';
import { liveRuntimeCaptureSchema, liveRuntimeCaptureSeedSchema } from './liveRuntimeCaptureSchema.js';
import { nativeMemberRuntimeCaptureSchema } from './nativeMemberRuntimeCapture.js';
import { runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import { scheduledRunCaptureSchema } from './scheduledRunCapture.js';
import type { BigIntStats, Dirent } from 'node:fs';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';

const held = (): never => { throw new RuntimeOwnerError('hold'); };
type Current = () => void;

/** Existing fixed Team capture namespaces only; each original is read once within its own byte bound. */
export class RuntimeTemplateFingerprintHistory {
  private readonly teams: string;
  constructor(private readonly root: string, private readonly assertWriter: Current) {
    this.teams = join(root, 'teams');
  }

  /** No enumeration, record reads, directory creation or derivation before the Host handshake. */
  present(): boolean { return this.directory(this.teams) !== undefined; }

  assertCompatible(descriptor?: Readonly<SecretFingerprintKdf>): void {
    const expected = descriptor === undefined ? undefined : secretFingerprintKdfSchema.parse(descriptor);
    const checkPairs = (value: object) => {
      if (!validProfileDigestPairs(value)) held();
      for (const key of ['recipeIdentity', 'baseRecipeIdentity', 'templateDigestIdentity',
        'configurationIdentity', 'baseConfigurationIdentity']) {
        if (!Object.hasOwn(value, key)) continue;
        const identity = Reflect.get(value, key) as { fingerprintKdf: SecretFingerprintKdf };
        if (!expected || !managementValuesEqual(identity.fingerprintKdf, expected)) held();
      }
    };
    const check = (value: { templateIdentity?: { fingerprintKdf: SecretFingerprintKdf } | undefined }) => {
      checkPairs(value);
      if (value.templateIdentity && (!expected ||
          !managementValuesEqual(value.templateIdentity.fingerprintKdf, expected))) held();
    };
    const checkCapture = (value: unknown) => {
      const capture = runtimeCaptureSourceSchema.parse(value);
      check(capture);
      for (const member of capture.members) checkPairs(member);
    };
    this.each(this.teams, () => this.assertRoot(), (team, teamsCurrent) => {
      if (team.isSymbolicLink()) held();
      if (!team.isDirectory()) {
        if (!team.isFile()) held();
        return;
      }
      const teamPath = join(this.teams, safeSegment(team.name));
      this.withDirectory(teamPath, teamsCurrent, teamCurrent =>
        this.withDirectory(join(teamPath, '.host-owner'), teamCurrent, ownerCurrent => {
          const owner = join(teamPath, '.host-owner');
          this.records(join(owner, 'launches'), 1024 * 1024, ownerCurrent, (name, value) => {
            const record = value as TeamLaunchRecord;
            if (!record || record.schemaVersion !== 1 || !record.definition ||
                !Array.isArray(record.definition.members) || typeof record.definition.launchId !== 'string' ||
                name !== runtimeDigest(record.definition.launchId) + '.json' ||
                record.fingerprint !== runtimeDigest(record.definition)) held();
            validateLaunchRecord(liveRosterValidationRecord(record), record.fingerprint, record.definition.members.length);
            validateNativeLaunchAdditions(record);
            validateMemberSelectionChain(record);
            for (const member of record.definition.members) checkPairs(member);
            for (const member of record.preparation?.members ?? []) checkPairs(member);
            for (const consumer of record.readiness?.consumers ?? []) checkPairs(consumer);
            for (const action of record.memberActions ?? []) { checkPairs(action.source); checkPairs(action.selected); }
            for (const row of record.restorations ?? []) checkPairs(row.member);
            if (record.definition.capture !== undefined) checkCapture(record.definition.capture);
            if (record.worktreePreparation !== undefined)
              checkCapture(record.worktreePreparation.intent);
            for (const row of record.liveMembership ?? []) {
              if (row.intent.source) checkPairs(row.intent.source);
              if (row.intent.previous) checkPairs(row.intent.previous);
              if (row.selected) checkPairs(row.selected);
              for (const capture of [
                ...(row.seed === undefined ? [] : [liveRuntimeCaptureSeedSchema.parse(row.seed)]),
                ...(row.capture === undefined ? [] : [liveRuntimeCaptureSchema.parse(row.capture)]),
              ]) {
                check(capture);
                if (capture.previous) checkPairs(capture.previous);
              }
            }
            for (const row of record.nativeAdditions ?? []) {
              checkPairs(row.member);
              check(nativeMemberRuntimeCaptureSchema.parse(row.capture));
            }
          });
          this.records(join(owner, 'scheduled-runs'), 512 * 1024, ownerCurrent, (name, value) => {
            const capture = scheduledRunCaptureSchema.parse(value);
            if (name !== runtimeDigest(capture.input.runId) + '.json') held();
            check(capture);
          });
          this.withDirectory(join(owner, 'launches'), ownerCurrent, launchesCurrent =>
            this.records(join(owner, 'launches', 'mcp-recipes'), 2 * 1024 * 1024, launchesCurrent, (name, value) => {
              const artifact = readCapturedRuntimeMcpRecipeArtifact(value);
              if (name !== runtimeDigest([artifact.commandId, artifact.memberId]) + '.json') held();
              check(artifact);
            }));
        }));
    });
  }

  private records(path: string, maxBytes: number, parent: Current,
    inspect: (name: string, value: unknown) => void): void {
    this.each(path, parent, (entry, current) => {
      // The existing atomic writer's temporary names are not published records.
      if (!entry.name.endsWith('.json')) return;
      if (!/^[a-f0-9]{64}\.json$/u.test(entry.name) || !entry.isFile() || entry.isSymbolicLink()) held();
      current();
      const bytes = readCapturedMcpBytes(join(path, entry.name), maxBytes);
      if (!bytes) return held(); // An enumerated original may not disappear and become an absent record.
      inspect(entry.name, JSON.parse(bytes.toString('utf8')) as unknown);
      current();
    });
  }

  private each(path: string, parent: Current, visit: (entry: Dirent, current: Current) => void): void {
    this.withDirectory(path, parent, current => {
      const directory = opendirSync(path);
      try {
        current();
        for (;;) {
          const entry = directory.readSync();
          if (!entry) break;
          current(); visit(entry, current); current();
        }
        current();
      } finally { directory.closeSync(); }
    });
  }

  private withDirectory(path: string, parent: Current, action: (current: Current) => void): void {
    parent();
    const initial = this.directory(path);
    parent();
    if (!initial) return;
    const current = () => {
      parent();
      const next = this.directory(path);
      if (!next || next.dev !== initial.dev || next.ino !== initial.ino || next.mode !== initial.mode ||
          next.mtimeNs !== initial.mtimeNs || next.ctimeNs !== initial.ctimeNs) held();
    };
    current(); action(current); current();
  }

  private directory(path: string): BigIntStats | undefined {
    this.assertRoot();
    let stat: BigIntStats;
    try { stat = lstatSync(path, { bigint: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) held();
    this.assertWriter();
    return stat;
  }

  private assertRoot(): void {
    this.assertWriter();
    if (!isAbsolute(this.root) || resolve(this.root) !== this.root || realpathSync(this.root) !== this.root) held();
  }
}
