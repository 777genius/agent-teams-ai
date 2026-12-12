import { z } from 'zod';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { launchPreparationFingerprint } from '../team-launch/launchPreparation.js';
import {
  applyLaunchConfiguration,
  launchConfigurationSchema,
  selectedLaunchConfiguration,
} from './launchConfiguration.js';
import {
  adoptMemberProfiles,
  prepareMemberProfile,
  readMemberProfilePairs,
} from './createMemberEntry.js';
import type { PreparedMemberProfileChange } from './createMemberEntry.js';
import { managementValuesEqual } from '../management/identity.js';
import type { JsonValue } from '../contracts.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type {
  MemberEntry,
  MemberProfileOriginal,
  RuntimeMemberObservation,
} from './MemberEntry.js';

const id = z.string().min(1).max(256);
const scope = z.object({ launchId: id, rosterRevision: id }).strict();
const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

export function parseTeamLaunchStart(raw: unknown) {
  return scope
    .extend({
      configuration: launchConfigurationSchema.optional(),
      initialPrompt: z
        .string()
        .min(1)
        .max(100_000)
        .refine((value) => Boolean(value.trim()) && !value.includes('\0'))
        .nullable()
        .optional(),
    })
    .strict()
    .parse(raw);
}

interface TeamLaunchExecution {
  launch: TeamLaunchOwner;
  entries: MemberEntry[];
  /** A function is read lazily, once, and only when a selected member has no live entry. */
  observations?:
    | readonly RuntimeMemberObservation[]
    | (() => readonly RuntimeMemberObservation[]);
  operation: 'start' | 'read' | 'retry' | 'configuration.read';
  members: readonly { memberId: string; name: string; role: 'lead' | 'member' }[];
  commandId: string;
  payload: unknown;
  beforeOpen?(): void;
  beforeStart?(): Promise<void>;
  assertCurrent?(): void;
  readOriginal?(entry: MemberEntry): MemberProfileOriginal;
  preparedChanges?: readonly PreparedMemberProfileChange[];
}
/** Composition maps app configuration; the existing launch owner publishes it before opening. */
export function executeTeamLaunch(
  options: TeamLaunchExecution & { operation: 'start' }
): Promise<JsonValue>;
export function executeTeamLaunch(
  options: TeamLaunchExecution & { operation: 'read' | 'configuration.read' | 'retry' }
): JsonValue;
export function executeTeamLaunch(options: TeamLaunchExecution): JsonValue | Promise<JsonValue>;
export function executeTeamLaunch(options: TeamLaunchExecution): JsonValue | Promise<JsonValue> {
  const { launch, entries, operation, commandId } = options;
  if (operation === 'read' || operation === 'configuration.read') {
    z.object({}).strict().parse(options.payload);
    const summary = launch.read(); // Current Team read authority precedes any selected choices.
    if (operation === 'read') return json(summary);
    const selectable = new Set(launch.readModelProbeSelection('read').memberIds);
    let observed = typeof options.observations === 'function' ? undefined : options.observations;
    const observations = () =>
      (observed ??= typeof options.observations === 'function' ? options.observations() : []);
    return json({
      launch: summary,
      members: summary.members.map(({ memberId, binding }) => {
        const entry =
          entries.find(
            (candidate) =>
              candidate.profile.memberId === memberId &&
              runtimeDigest(candidate.binding) === runtimeDigest(binding)
          ) ??
          observations().find(
            (candidate) =>
              candidate.profile.memberId === memberId &&
              runtimeDigest(candidate.binding) === runtimeDigest(binding)
          );
        if (entry && 'assertOriginal' in entry) entry.assertOriginal();
        const configured = entry?.team.definition.members.find(
          (member) => member.memberId === memberId
        );
        const workspaceInherited =
          entry?.team.definition.savedSettings === undefined || !configured
            ? undefined
            : configured?.role === 'lead' || configured?.settings?.cwd === undefined;
        let selected: ReturnType<typeof selectedLaunchConfiguration> | null = null;
        if (selectable.has(memberId) && binding !== null) {
          if (!entry) throw new TeamLaunchError('hold', 'configuration-original-unavailable');
          selected =
            'profileIdentity' in entry
              ? selectedLaunchConfiguration(entry.profile, workspaceInherited)
              : entry.configuration
                ? {
                    ...structuredClone(entry.configuration),
                    ...(workspaceInherited === undefined ? {} : { workspaceInherited }),
                  }
                : null;
          if (!selected) throw new TeamLaunchError('hold', 'configuration-original-unavailable');
          if ('assertOriginal' in entry) entry.assertOriginal();
        }
        const member = options.members.find((member) => member.memberId === memberId);
        if (!member) throw new TeamLaunchError('conflict', 'launch-member');
        return {
          memberId,
          label: member.name,
          role: member.role,
          selected,
        };
      }),
    });
  }
  if (operation === 'retry') {
    const input = scope
      .extend({
        attemptId: id,
        memberIds: z.array(id).min(1).max(256),
        expectedAttemptId: id.optional(),
      })
      .strict()
      .refine((input) => input.expectedAttemptId === undefined || input.memberIds.length === 1)
      .parse(options.payload);
    const { expectedAttemptId, ...retry } = input;
    return json(
      launch.retry({
        ...retry,
        ...(expectedAttemptId === undefined ? {} : { expectedAttemptId }),
        commandId,
      })
    );
  }
  const input = parseTeamLaunchStart(options.payload);
  const current = launch.read();
  if (input.launchId !== current.launchId) throw new TeamLaunchError('conflict', 'launch-scope');
  const originalPreparation =
    input.configuration &&
    launch.readPreparation(commandId, {
      sourceRosterRevision: input.rosterRevision,
      members: input.configuration.members.map(({ memberId, ...configuration }) => ({
        memberId,
        configuration: json(configuration),
      })),
    });
  // Compile the complete intent before any asynchronous preparation or publication.
  const compiled = originalPreparation
    ? undefined
    : input.configuration?.members.map(({ memberId, ...configuration }) => {
        const entry = entries.find((candidate) => candidate.profile.memberId === memberId);
        if (!entry) throw new TeamLaunchError('invalid', 'launch-member');
        const profile = applyLaunchConfiguration(entry.baseProfile, configuration);
        profile.generation = entry.profile.generation;
        return { entry, profile, configuration };
      });
  if (!compiled && !originalPreparation && input.rosterRevision !== current.rosterRevision)
    throw new TeamLaunchError('conflict', 'launch-scope');
  const assertCurrent = options.assertCurrent,
    readOriginal = options.readOriginal;
  if (!assertCurrent || !readOriginal)
    throw new TeamLaunchError('hold', 'profile-preparation-unavailable');
  return (async () => {
    assertCurrent();
    for (const entry of entries) readMemberProfilePairs(entry);
    let fingerprint = originalPreparation?.fingerprint;
    if (compiled) {
      const changes: PreparedMemberProfileChange[] = [];
      // Sequential preparation keeps every finalizer inside this original opening promise.
      if (options.preparedChanges) {
        if (options.preparedChanges.length !== compiled.length)
          throw new TeamLaunchError('hold', 'profile-preparation-mismatch');
        for (const [index, prepared] of options.preparedChanges.entries()) {
          const target = compiled[index]!;
          prepared.assertCurrent();
          if (
            prepared.entry !== target.entry ||
            !managementValuesEqual(prepared.profile, target.profile)
          )
            throw new TeamLaunchError('hold', 'profile-preparation-mismatch');
          changes.push(prepared);
        }
      } else
        for (const { entry, profile } of compiled)
          changes.push(
            await prepareMemberProfile({
              entry,
              profile,
              assertPreparationCurrent: assertCurrent,
              readOriginal: () => readOriginal(entry),
            })
          );
      assertCurrent();
      const preparation = {
        commandId,
        sourceRosterRevision: input.rosterRevision,
        members: changes.map((change, index) => ({
          memberId: change.profile.memberId,
          configuration: json(compiled[index]!.configuration),
          ...change.pairs,
          configRevision: change.profile.configRevision,
        })),
      };
      fingerprint = launchPreparationFingerprint(preparation);
      adoptMemberProfiles({
        changes,
        assertCurrent,
        readOriginal,
        publish: (adopt) => launch.prepare(preparation, adopt),
        adopt(change, selection) {
          if (!selection) throw new TeamLaunchError('hold', 'profile-selection-unavailable');
          change.entry.profile = change.profile;
          change.entry.config = change.config;
          change.entry.selection = selection;
        },
      });
    }
    assertCurrent();
    await options.beforeStart?.();
    assertCurrent();
    return json(launch.start(commandId, fingerprint, options.beforeOpen, input.initialPrompt));
  })();
}

export { selectedLaunchConfiguration } from './launchConfiguration.js';
