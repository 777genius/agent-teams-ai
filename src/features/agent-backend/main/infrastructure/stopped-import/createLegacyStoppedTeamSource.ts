import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import { readImportBytes } from '@agent-teams/legacy-agent-host/stopped-team-import';
import { parseReviewFlowSettings } from '@features/review-flow';
import { peekAutoResumeService } from '@main/services/team/AutoResumeService';
import {
  classifyLegacySavedTeamNativeRecords,
  hasLegacyConfigMembers,
  isCanonicalLegacySavedDraftLead,
  isLegacySavedTeamConfigName,
  isLegacySavedTeamProductRecords,
  legacyConfigLeads,
} from '@main/services/team/LegacySavedTeamNativeIdentity';
import { findLiveLegacyTeamProcess } from '@main/services/team/provisioning/LegacyTeamLiveProcess';
import { extractTeammateSpecsFromConfig } from '@main/services/team/provisioning/TeamProvisioningConfigMaterialization';
import { resolveProjectPathFromConfig } from '@main/services/team/TeamConfigReader';
import { withTeamLaunchStatePublicationLock } from '@main/services/team/TeamLaunchStateStore';
import { isCanonicalSettingsLeadMember } from '@shared/utils/leadDetection';
import { createLogger } from '@shared/utils/logger';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import { rosterSettings } from '../../adapters/rosterValues';
import { captureConfiguredHostTeamDraft } from '../../application/createConfiguredHostTeam';

import { rememberLegacyStoppedSourceBoundary } from './legacyStoppedSourceDiagnostic';
import { normalizeLegacyRuntimeSettings } from './normalizeLegacyRuntimeSettings';

import type { LegacyStoppedSourceDiagnosticBoundary } from './legacyStoppedSourceDiagnosticContract';
import type {
  SnapshotHeader,
  StoppedTeamSource,
} from '@agent-teams/legacy-agent-host/stopped-team-import';
import type { LegacyTeamLiveProcessReason } from '@main/services/team/provisioning/LegacyTeamLiveProcess';
import type { TeamLaunchStateStore } from '@main/services/team/TeamLaunchStateStore';

type LegacyConfigPaths = Parameters<typeof resolveProjectPathFromConfig>[0];

export type LegacyStoppedImportReason =
  | 'source-changed'
  | 'owner-active'
  | 'command-unknown'
  | 'native-custody-unverified'
  | 'source-unreadable'
  | 'delivery-unknown';
export class LegacyStoppedImportHold extends Error {
  constructor(
    readonly reason: LegacyStoppedImportReason,
    readonly detail?: LegacyTeamLiveProcessReason
  ) {
    super(reason);
  }
}
export interface CapturedLegacyStoppedSource {
  sourceOwnerId: string;
  sourceId: string;
  contextId: string;
  teamName: string;
  /** Main captures actual service roots, never a renderer path. */
  roots: StoppedTeamSource['roots'];
  isCurrent(): boolean;
}
interface StoppedImportPublicationFacts {
  known: boolean;
  pending: number;
  revision: string;
}
/** Read capabilities required by this source; actual services remain composition-owned. */
export interface LegacyStoppedSourceOwners {
  backup: {
    withTeamIdentityFence<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  };
  provisioning: {
    withStoppedTeamImportFence<T>(teamName: string, read: () => Promise<T>): Promise<T>;
    readStoppedTeamImportRuntimeFacts(teamName: string): Readonly<Record<string, number>>;
    readStoppedTeamImportLifecycleFacts(teamName: string): Readonly<Record<string, number>>;
    readStoppedTeamImportStopFacts(teamName: string): Readonly<Record<string, number>>;
    readStoppedTeamImportDeliveryFacts(teamName: string): Readonly<Record<string, number>>;
  };
  data: {
    readStoppedTeamImportBackgroundFacts(teamName: string): Readonly<Record<string, number>>;
    readStoppedTeamImportCommandFacts(teamName: string): Promise<StoppedImportPublicationFacts>;
    readStoppedTeamImportNotificationFacts(
      teamName: string
    ): Promise<StoppedImportPublicationFacts>;
  };
  launch: Pick<TeamLaunchStateStore, 'readResult'>;
}

const settings = [
  'runtimeSelectionVersion',
  'projectContextMode',
  'cwd',
  'displayName',
  'description',
  'color',
  'prompt',
  'providerId',
  'providerBackendId',
  'model',
  'effort',
  'fastMode',
  'syncModelsWithLead',
  'limitContext',
  'skipPermissions',
  'worktree',
  'extraCliArgs',
  'allowExperimentalLocalModels',
] as const;
const memberSettings = [
  'role',
  'workflow',
  'isolation',
  'cwd',
  'providerId',
  'providerBackendId',
  'model',
  'effort',
  'fastMode',
  'mcpPolicy',
] as const;
/** A draft saved without a project keeps cwd as ''; that means "choose at launch", not a roster value. */
const withoutEmptyCwd = (value: Record<string, unknown>) =>
  value.cwd === ''
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'cwd'))
    : value;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hold = (
  reason: LegacyStoppedImportReason,
  boundary?: LegacyStoppedSourceDiagnosticBoundary,
  detail?: LegacyTeamLiveProcessReason
): never => {
  const error = new LegacyStoppedImportHold(reason, detail);
  if (boundary !== undefined) rememberLegacyStoppedSourceBoundary(error, boundary);
  throw error;
};
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return hold('source-unreadable');
  return value as Record<string, unknown>;
}
function pick(source: Record<string, unknown>, keys: readonly string[]) {
  return Object.fromEntries(
    keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]])
  );
}
/** Older configurations recorded a member's provider as `provider`; the legacy launch reads both. */
function withLegacyProvider(member: Record<string, unknown>): Record<string, unknown> {
  return {
    ...member,
    providerId: normalizeOptionalTeamProviderId(member.providerId ?? member.provider),
  };
}
/** Names of secrets only: `token`, `OPENAI_API_KEY`, `clientSecret`, never any name with "key" in it. */
const secretNames = [
  /(?:^|[_-])(?:token|secret|password|passwd|authorization|credentials?)$/i,
  /(?:^|[_-])(?:api|access|secret|private)[_-]?key$/i,
  /(?:Api|Access|Secret|Private)Key$/,
  /(?:Access|Refresh|Auth|Bearer)Token$/,
  /(?:Secret|Password|Passwd|Authorization|Credentials?)$/,
];
/** The app's own launch proof (`bootstrapProofToken`), recorded for every bootstrapped member. */
const productProofName = /proof[_-]?token$/i;
const isSecretName = (key: string): boolean =>
  secretNames.some((name) => name.test(key)) && !productProofName.test(key);
/** Counters and flags (`inputTokens: 5`, `hasApiKey: true`) are not secrets; any text may be one. */
function holdsText(value: unknown): boolean {
  if (typeof value === 'string') return value.length > 0;
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(holdsText);
}
function privateConfiguration(value: unknown, depth = 0): boolean {
  if (depth > 64) return true;
  if (Array.isArray(value)) return value.some((item) => privateConfiguration(item, depth + 1));
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, item]) =>
      (/^(env|environment|auth|credentials?|apiKey|accessToken|refreshToken|authorization|authToken|privateKey|account(?:Id|Config)?)$/i.test(
        key
      ) &&
        item !== null &&
        item !== undefined) ||
      (isSecretName(key) && holdsText(item)) ||
      privateConfiguration(item, depth + 1)
  );
}

/** Captured existing owners/fences only; a Team with a live process stays HOLD. */
export function createLegacyStoppedTeamSource(
  selected: CapturedLegacyStoppedSource,
  owners: LegacyStoppedSourceOwners
): StoppedTeamSource {
  const binding = { ...selected, roots: structuredClone(selected.roots) };
  const team = binding.roots.find((root) => root.category === 'team')?.path;
  if (!team || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(binding.teamName))
    return hold('source-unreadable');
  const current = () => {
    if (!binding.isCurrent()) hold('source-changed');
  };
  const read = (name: string) =>
    row(
      JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          readImportBytes(join(team, name), 20 * 1024 * 1024)
        )
      )
    );
  // Export describes the source twice; once no process was found, reuse that one table read.
  let noLiveProcess = false;
  return {
    roots: binding.roots,
    fenced: (capture) => {
      current();
      return owners.backup.withTeamIdentityFence(binding.teamName, () =>
        owners.provisioning.withStoppedTeamImportFence(binding.teamName, () =>
          withTeamLaunchStatePublicationLock(binding.teamName, capture)
        )
      );
    },
    async describe(): Promise<SnapshotHeader> {
      current();
      let boundary: LegacyStoppedSourceDiagnosticBoundary = 'config-read';
      try {
        let config: Record<string, unknown> | null = null;
        try {
          config = read('config.json');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        // Teams created before team.meta.json/members.meta.json existed keep their settings
        // in config.json only; read them from there, as the legacy runtime does.
        const readOrFromConfig = (
          name: string,
          fromConfig: (value: Record<string, unknown>) => unknown
        ) => {
          try {
            return read(name);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || config === null) throw error;
            return row(fromConfig(config));
          }
        };
        boundary = 'team-meta-read';
        const meta = readOrFromConfig('team.meta.json', (value) => ({
          version: 1,
          // Same lookup as the legacy runtime (lead path when projectPath is absent); an
          // empty path leaves the project to be chosen at launch.
          cwd: resolveProjectPathFromConfig(value as LegacyConfigPaths) ?? '',
          // Kept only when the configuration recorded it; a missing time is never invented.
          ...(value.createdAt !== undefined ? { createdAt: value.createdAt } : {}),
          // Without team.meta.json the configuration name is only a display label.
          ...(typeof value.name === 'string' &&
          value.name.length > 0 &&
          value.name === value.name.trim() &&
          value.name !== binding.teamName
            ? { displayName: value.name }
            : {}),
          // The lead's own runtime is the only one an old configuration records.
          ...pick(withLegacyProvider(legacyConfigLeads(value)[0]), [
            'providerId',
            'providerBackendId',
            'model',
            'effort',
            'fastMode',
          ]),
        }));
        boundary = 'members-meta-read';
        const roster = readOrFromConfig('members.meta.json', (value) => ({
          version: 1,
          // The teammates the legacy launch itself reads from the configuration.
          members: hasLegacyConfigMembers(value)
            ? extractTeammateSpecsFromConfig(JSON.stringify(value)).map((member) => ({
                ...pick({ ...member }, ['name', ...memberSettings]),
              }))
            : value.members,
        }));
        boundary = 'private-configuration';
        if ([config, meta, roster].some((value) => privateConfiguration(value)))
          return hold('source-unreadable');
        boundary = 'record-shape';
        if (
          (config !== null && !isLegacySavedTeamConfigName(binding.teamName, config.name, meta)) ||
          meta.version !== 1 ||
          roster.version !== 1 ||
          !Array.isArray(roster.members) ||
          (config !== null && !hasLegacyConfigMembers(config))
        )
          return hold('source-unreadable');
        boundary = 'lead-roster';
        const rosterMembers = roster.members.map(row);
        const members = rosterMembers.filter((member) => member.removedAt === undefined);
        // Actual save-only output has metadata/roster, but no CLI config or native lead.
        const leads = config
          ? legacyConfigLeads(config, rosterMembers).map(withLegacyProvider)
          : [{ name: 'team-lead', ...pick(meta, memberSettings) }];
        if (leads.length !== 1 || typeof leads[0].name !== 'string')
          return hold('source-unreadable');
        const leadName = leads[0].name;
        // A member or the team without its own provider follows the lead's, as the legacy runtime read it.
        const teamProvider = meta.providerId ?? leads[0].providerId;
        boundary = 'removed-members';
        const removedMembers = rosterMembers
          .filter((member) => member.removedAt !== undefined)
          .map((member) => {
            if (
              member.name === leadName ||
              typeof member.removedAt !== 'number' ||
              !Number.isFinite(member.removedAt) ||
              member.removedAt < 0
            )
              return hold('source-unreadable');
            return {
              memberId: member.name as string,
              name: member.name as string,
              role: 'member' as const,
              settings: rosterSettings(
                normalizeLegacyRuntimeSettings(pick(member, memberSettings), teamProvider),
                false
              ),
              removedAt: new Date(member.removedAt).toISOString(),
            };
          });
        boundary = 'draft-roster';
        if (
          config === null &&
          members.some(
            (member) =>
              (member.name === leadName || member.agentType === 'team-lead') &&
              !isCanonicalLegacySavedDraftLead(binding.teamName, member)
          )
        )
          return hold('source-unreadable');
        // The legacy launch never starts another lead record as a teammate.
        const nonLead = members.filter(
          (member) =>
            member.name !== leadName && (config === null || !isCanonicalSettingsLeadMember(member))
        );
        boundary = 'saved-settings';
        const draft = captureConfiguredHostTeamDraft(binding.contextId, {
          teamName: binding.teamName,
          ...pick(config ?? {}, ['description']),
          ...normalizeLegacyRuntimeSettings(pick(meta, settings), teamProvider),
          ...pick(config ?? {}, ['language']),
          members: nonLead.map((member) => ({
            name: member.name,
            ...normalizeLegacyRuntimeSettings(pick(member, memberSettings), teamProvider),
          })),
        });
        let reviewFlowSettings: SnapshotHeader['reviewFlowSettings'];
        if (
          meta.projectContextMode === 'per_project' &&
          Object.hasOwn(meta, 'reviewFlowSettings')
        ) {
          if (meta.reviewFlowSettings === null) reviewFlowSettings = null;
          else {
            const parsed = parseReviewFlowSettings(meta.reviewFlowSettings);
            if (!parsed.ok) return hold('source-unreadable');
            reviewFlowSettings = parsed.settings;
          }
        }
        const lead = members.find((member) => member.name === leadName) ?? leads[0];
        boundary = 'native-identity';
        const nativeIdentity = classifyLegacySavedTeamNativeRecords(binding.teamName, {
          config,
          meta,
          roster,
        });
        if (nativeIdentity === 'unknown') return hold('source-unreadable');
        boundary = 'product-records';
        // Only a draft is held to the exact saved shape: nothing else shows that it never ran.
        // A configured Team may carry fields of any earlier version, which the legacy launch
        // ignores; its live-process check below decides.
        if (
          config === null &&
          nativeIdentity === 'empty' &&
          !isLegacySavedTeamProductRecords(binding.teamName, { config, meta, roster })
        )
          return hold('source-unreadable');
        boundary = 'owner-facts';
        const facts = {
          runtime: owners.provisioning.readStoppedTeamImportRuntimeFacts(binding.teamName),
          lifecycle: owners.provisioning.readStoppedTeamImportLifecycleFacts(binding.teamName),
          stop: owners.provisioning.readStoppedTeamImportStopFacts(binding.teamName),
          delivery: owners.provisioning.readStoppedTeamImportDeliveryFacts(binding.teamName),
          background: {
            ...owners.data.readStoppedTeamImportBackgroundFacts(binding.teamName),
            autoResume: Number(
              peekAutoResumeService()?.hasPendingForStoppedImport(binding.teamName) ?? false
            ),
          },
        };
        if (
          Object.values(facts).some((group) =>
            Object.values(group).some((count) => !Number.isSafeInteger(count) || count !== 0)
          )
        )
          return hold('owner-active');
        boundary = 'notification-facts';
        const notifications = await owners.data.readStoppedTeamImportNotificationFacts(
          binding.teamName
        );
        // An unconfirmed comment notification (a lead or a task owner still has to be told) is
        // history for a stopped team: nothing can deliver it, and the comment itself lives in the
        // task and is moved. An unreadable record stays a refusal.
        if (notifications.known && notifications.pending > 0)
          createLogger('StoppedTeamImport').diagnostic('Unsent comment notifications are history', {
            pending: notifications.pending,
          });
        if (!notifications.known) return hold('delivery-unknown');
        // Sent cross-team messages of a stopped Team are history and archive as they are
        // (owner decision 2026-12-18); released versions did not record their delivery.
        boundary = 'command-facts';
        const command = await owners.data.readStoppedTeamImportCommandFacts(binding.teamName);
        if (!command.known || command.pending) return hold('command-unknown');
        boundary = 'launch-state';
        // Launch state and stop markers are history, not custody: earlier versions left
        // any of them behind after a stop. Only a live process keeps the Team (owner
        // decision 2026-12-18); a saved draft never ran.
        const launch = await owners.launch.readResult(binding.teamName);
        boundary = 'live-process';
        const live =
          config && !noLiveProcess ? await findLiveLegacyTeamProcess(binding.teamName) : null;
        if (live) {
          createLogger('StoppedTeamImport').diagnostic('Legacy team process is still running', {
            reason: live,
          });
          return hold('native-custody-unverified', undefined, live);
        }
        noLiveProcess = true;
        boundary = 'source-roots';
        const gaps: SnapshotHeader['gaps'] = [];
        for (const root of binding.roots) {
          try {
            const info = lstatSync(root.path);
            if (!info.isDirectory() || info.isSymbolicLink()) return hold('source-unreadable');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            gaps.push({ category: root.category, resourceId: 'root', reason: 'already-missing' });
          }
        }
        current();
        boundary = 'snapshot-header';
        // Each release derives from the checked owner maps, strict command read and live-process check above.
        const released = 'released' as const;
        return {
          sourceOwnerId: binding.sourceOwnerId,
          sourceId: binding.sourceId,
          sourceTeamName: binding.teamName,
          sourceRevision: hash({
            config,
            meta,
            roster,
            facts,
            notifications,
            command,
            launch,
          }),
          ...(config === null ? { sourceKind: 'saved-draft' as const } : {}),
          savedSettings: draft.savedSettings,
          ...(reviewFlowSettings === undefined ? {} : { reviewFlowSettings }),
          members: [
            {
              memberId: leadName,
              name: leadName,
              role: 'lead',
              settings: rosterSettings(
                normalizeLegacyRuntimeSettings(
                  withoutEmptyCwd(pick(lead, memberSettings)),
                  teamProvider
                ),
                true
              ),
            },
            ...draft.members.map((member) => ({
              memberId: member.name,
              name: member.name,
              role: 'member' as const,
              settings: member.memberSettings,
            })),
          ],
          ...(removedMembers.length ? { removedMembers } : {}),
          obligations: {
            launch: released,
            bootstrap: released,
            lane: released,
            session: released,
            stop: released,
            command: released,
            delivery: released,
            custody: released,
            background: released,
          },
          gaps,
        };
      } catch (error) {
        if (error instanceof LegacyStoppedImportHold) {
          rememberLegacyStoppedSourceBoundary(error, boundary);
          throw error;
        }
        return hold('source-unreadable', boundary);
      }
    },
  };
}
