import {
  isCanonicalSettingsLeadMember,
  isLeadMember,
} from '@agent-teams/legacy-agent-host/lead-identity';

import { parseReviewFlowSettings } from '../../../features/review-flow/settings.ts';

type Row = Record<string, unknown>;
const nativeKey =
  /^(agentId|leadAgentId|sessionId|leadSessionId|sessionHistory|runtimeSessionId|nativeSessionId|threadId|runId|pid|runtimePid|backendPid|processId|tmuxPaneId|tmuxSession|paneId|runtimeLeaseExpiresAt)$/i;
const namePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export function isLegacyNativeIdentityKey(key: string): boolean {
  return nativeKey.test(key);
}
function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid saved Team');
  return value as Row;
}
function named(value: unknown): Row {
  const member = row(value);
  if (typeof member.name !== 'string' || !namePattern.test(member.name))
    throw new Error('Invalid saved member');
  return member;
}

/** The configuration writer stores a display label; directory identity stays with its caller. */
export function isLegacySavedTeamConfigName(teamName: string, value: unknown, meta: Row): boolean {
  return (
    text(value) &&
    value.length > 0 &&
    value === value.trim() &&
    (value === teamName || value === meta.displayName)
  );
}

/**
 * The configuration's leads, found the way the legacy launch finds them: the CLI recorded the lead's
 * agentType inconsistently ("lead", "orchestrator", "general-purpose"). A configuration that names no
 * lead takes the one its roster metadata names, else the default. More than one result is ambiguous.
 */
export function legacyConfigLeads(config: Row, roster: readonly unknown[] = []): Row[] {
  const members = ((config.members ?? []) as unknown[]).map(row);
  const exact = members.filter((member) => member.agentType === 'team-lead');
  if (exact.length) return exact;
  const leads = members.filter(
    (member) =>
      isLeadMember(member) ||
      (typeof config.leadAgentId === 'string' && member.agentId === config.leadAgentId)
  );
  if (leads.length) return leads;
  const saved = roster
    .map(row)
    .filter((member) => member.removedAt === undefined && isCanonicalSettingsLeadMember(member));
  return saved.length ? saved : [{ name: 'team-lead' }];
}
/** An absent member list is an old configuration; any other non-list is damaged. */
export function hasLegacyConfigMembers(config: Row): boolean {
  return config.members === undefined || Array.isArray(config.members);
}

/** A retained logical lead is product metadata, never evidence of native release. */
export function isCanonicalLegacySavedDraftLead(teamName: string, member: Row): boolean {
  return (
    member.name === 'team-lead' &&
    member.agentType === 'team-lead' &&
    (member.agentId === undefined || member.agentId === `team-lead@${teamName}`) &&
    member.removedAt === undefined
  );
}

/** Static records only. Empty identity does not establish release, ownership, or an empty artifact census. */
export function classifyLegacySavedTeamNativeRecords(
  teamName: string,
  records: { config: unknown | null; meta: unknown; roster: unknown }
): 'empty' | 'retained' | 'unknown' {
  try {
    if (!namePattern.test(teamName)) return 'unknown';
    const config = records.config === null ? null : row(records.config),
      meta = row(records.meta),
      roster = row(records.roster);
    if (
      meta.version !== 1 ||
      roster.version !== 1 ||
      !Array.isArray(roster.members) ||
      (config &&
        (!isLegacySavedTeamConfigName(teamName, config.name, meta) ||
          !hasLegacyConfigMembers(config)))
    )
      return 'unknown';
    const members = roster.members.map(named);
    const configured = config ? ((config.members ?? []) as unknown[]).map(named) : [];
    if (
      [members, configured].some(
        (rows) =>
          new Set(rows.map((member) => String(member.name).toLowerCase())).size !== rows.length
      )
    )
      return 'unknown';
    const leads: Row[] = config ? legacyConfigLeads(config, members) : [{ name: 'team-lead' }];
    if (
      leads.length !== 1 ||
      (!config &&
        members.some(
          (member) =>
            (member.name === 'team-lead' || member.agentType === 'team-lead') &&
            !isCanonicalLegacySavedDraftLead(teamName, member)
        ))
    )
      return 'unknown';
    const leadName = leads[0].name as string;
    const names = new Set([leadName, ...members.map((member) => member.name)]);
    const productIds = new Map<object, string>();
    for (const member of [...members, ...configured]) {
      if (names.has(member.name)) productIds.set(member, `${String(member.name)}@${teamName}`);
    }
    const nativeIdentity = (value: unknown, depth = 0): boolean => {
      if (depth > 64) return true;
      if (Array.isArray(value)) return value.some((item) => nativeIdentity(item, depth + 1));
      if (!value || typeof value !== 'object') return false;
      return Object.entries(value).some(
        ([key, item]) =>
          (isLegacyNativeIdentityKey(key) &&
            item !== undefined &&
            item !== null &&
            item !== '' &&
            !(key === 'agentId' && productIds.get(value) === item) &&
            !(key === 'leadAgentId' && value === config && item === `${leadName}@${teamName}`) &&
            !(key === 'sessionHistory' && Array.isArray(item) && item.length === 0)) ||
          nativeIdentity(item, depth + 1)
      );
    };
    return [config, meta, roster].some((value) => nativeIdentity(value)) ? 'retained' : 'empty';
  } catch {
    return 'unknown';
  }
}

const metaText = new Set([
  'displayName',
  'description',
  'color',
  'cwd',
  'prompt',
  'providerId',
  'providerBackendId',
  'model',
  'effort',
  'fastMode',
  'worktree',
  'extraCliArgs',
]);
const metaBooleans = new Set(['syncModelsWithLead', 'skipPermissions', 'limitContext']);
const memberText = new Set([
  'name',
  'agentId',
  'agentType',
  'role',
  'workflow',
  'isolation',
  'providerId',
  'providerBackendId',
  'model',
  'effort',
  'fastMode',
  'color',
  'cwd',
]);
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 * 1024 && !value.includes('\0');
}
function timestamp(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function productReviewFlow(value: unknown): boolean {
  if (value === null) return true;
  const parsed = parseReviewFlowSettings(value);
  if (!parsed.ok) return false;
  const settings = row(value);
  return (
    Object.keys(settings).every((key) => key === 'reviewFlow' || key === 'reviewFlowPrompt') &&
    settings.reviewFlow === parsed.settings.reviewFlow &&
    settings.reviewFlowPrompt === parsed.settings.reviewFlowPrompt &&
    text(settings.reviewFlowPrompt)
  );
}
/** Model-selection provenance written by TeamMetaStore, never native process/session evidence. */
function productLaunchIdentity(value: unknown): boolean {
  const identity = row(value);
  const nullableText = [
    'providerBackendId',
    'selectedModel',
    'resolvedLaunchModel',
    'catalogId',
    'catalogFetchedAt',
  ];
  if (
    ![
      ...nullableText,
      'providerId',
      'selectedModelKind',
      'catalogSource',
      'selectedEffort',
      'resolvedEffort',
    ].every((key) => Object.hasOwn(identity, key))
  )
    return false;
  return Object.entries(identity).every(([key, item]) => {
    if (nullableText.includes(key) || key === 'fastResolutionReason')
      return item === null || text(item);
    if (key === 'providerId')
      return (
        typeof item === 'string' && ['anthropic', 'codex', 'gemini', 'opencode'].includes(item)
      );
    if (key === 'selectedModelKind') return item === 'default' || item === 'explicit';
    if (key === 'catalogSource')
      return (
        typeof item === 'string' &&
        [
          'anthropic-models-api',
          'anthropic-compatible-api',
          'app-server',
          'static-fallback',
          'runtime',
          'unavailable',
        ].includes(item)
      );
    if (key === 'selectedEffort' || key === 'resolvedEffort')
      return (
        item === null ||
        (typeof item === 'string' &&
          ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(item))
      );
    if (key === 'billingMode')
      return typeof item === 'string' && ['api', 'subscription', 'free', 'unknown'].includes(item);
    if (key === 'selectedFastMode')
      return item === null || (typeof item === 'string' && ['inherit', 'on', 'off'].includes(item));
    if (key === 'resolvedFastMode') return item === null || typeof item === 'boolean';
    return false;
  });
}
function policy(value: unknown): boolean {
  const source = row(value);
  if (!['inheritLead', 'inheritScopes', 'strictAllowlist', 'appOnly'].includes(String(source.mode)))
    return false;
  return Object.entries(source).every(([key, item]) => {
    if (key === 'mode') return true;
    if (key === 'serverNames') return Array.isArray(item) && item.length <= 128 && item.every(text);
    if (key === 'scopes')
      return Object.entries(row(item)).every(
        ([scope, flag]) => ['user', 'project', 'local'].includes(scope) && typeof flag === 'boolean'
      );
    return false;
  });
}
function productMember(value: unknown): boolean {
  const member = named(value);
  return Object.entries(member).every(([key, item]) => {
    if (memberText.has(key)) return text(item);
    if (key === 'joinedAt' || key === 'removedAt') return timestamp(item);
    if (key === 'mcpPolicy') return policy(item);
    if (key === 'isActive') return item === false;
    return false;
  });
}

/** Finite saved-product forms only; caller must also prove empty native files and owner obligations. */
export function isLegacySavedTeamProductRecords(
  teamName: string,
  records: { config: unknown | null; meta: unknown; roster: unknown }
): boolean {
  try {
    if (classifyLegacySavedTeamNativeRecords(teamName, records) !== 'empty') return false;
    const meta = row(records.meta),
      roster = row(records.roster);
    if (
      !text(meta.cwd) ||
      !timestamp(meta.createdAt) ||
      !Object.entries(meta).every(([key, item]) => {
        if (key === 'version') return item === 1;
        if (key === 'runtimeSelectionVersion') return item === 1;
        if (key === 'projectContextMode') return item === 'shared' || item === 'per_project';
        if (key === 'createdAt') return timestamp(item);
        if (key === 'reviewFlowSettings') return productReviewFlow(item);
        if (key === 'launchIdentity') return productLaunchIdentity(item);
        if (metaText.has(key)) return text(item);
        if (metaBooleans.has(key)) return typeof item === 'boolean';
        return false;
      })
    )
      return false;
    if (
      !Object.entries(roster).every(([key, item]) =>
        key === 'version'
          ? item === 1
          : key === 'providerBackendId'
            ? text(item)
            : key === 'members' &&
              Array.isArray(item) &&
              item.length <= 128 &&
              item.every(productMember)
      )
    )
      return false;
    if (records.config === null) return true;
    return Object.entries(row(records.config)).every(([key, item]) => {
      if (key === '_backupIdentityId') return text(item) && item.length > 0 && item === item.trim();
      if (['name', 'description', 'color', 'language', 'projectPath', 'leadAgentId'].includes(key))
        return text(item);
      if (key === 'createdAt') return timestamp(item);
      if (key === 'projectPathHistory')
        return Array.isArray(item) && item.length <= 500 && item.every(text);
      if (key === 'sessionHistory') return Array.isArray(item) && item.length === 0;
      if (key === 'members')
        return Array.isArray(item) && item.length <= 128 && item.every(productMember);
      return false;
    });
  } catch {
    return false;
  }
}
