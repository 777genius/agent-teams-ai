import { isDeepStrictEqual } from 'node:util';
import { beginRuntimeSourceTiming, markRuntimeSourceTiming, completeRuntimeSourceTiming } from '../diagnostics/runtimeSourceTiming.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { PreparedOpenCodeConfigurationSource, captureOpenCodeConfigurationSource, prepareOpenCodeConfigurationSource, OpenCodeConfigurationError } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { completedRuntimeSourceReplay, readLegacyRuntimeSourceCurrent } from './createRuntimeSourceMethods.js';
import { captureCurrentRuntimeSourceMetadata, observeSourceReceipt } from './verifyRuntimeSourceCandidate.js';
import { refreshRuntimeConfigurationInputSchema, runtimeSourceInputReadSchema } from './runtimeSourceContracts.js';
import { readOpenCodeConfiguredModel, selectOpenCodeV2ProviderConfiguration } from './openCodeSelectedProviderConfiguration.js';
import type { RuntimeSourcePublicationPorts } from './createRuntimeSourceMethods.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeSourceCandidate, RuntimeSourcePublication } from './runtimeSourceContracts.js';
import type { PublishRuntimeSource, RuntimeSourceGrant, RuntimeSourceSummary } from './runtimeSourceContracts.js';
import type { RuntimeSourceCustody } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import { reportUnexpectedHostHold } from './reportUnexpectedHostHold.js';
import { takeRuntimeSourceRefusalSite } from './runtimeSourceRefusalSite.js';

function fail(code: 'invalid' | 'conflict' | 'held'): never { throw new ManagementCommandError(code); }

function captureLegacyCurrent(state: RuntimeSourcePublicationPorts, grant: RuntimeSourceGrant) {
  const summary = readLegacyRuntimeSourceCurrent(state, grant), seed = state.seed(grant), index = state.read();
  const record = index.records.find(row => row.revision === summary.revision && row.grant.targetId === grant.targetId);
  const saved = record && state.commands.read(record.commandId);
  if (record && (!saved || saved.kind !== 'runtime.source')) fail('held');
  const receipt = saved && saved.kind === 'runtime.source' ? observeSourceReceipt(state, saved, record) : undefined;
  const assertCurrent = () => {
    state.assertWriter();
    receipt?.();
    if (!isDeepStrictEqual(state.read(), index) || !isDeepStrictEqual(state.seed(grant), seed)) fail('held');
    state.assertWriter();
  };
  assertCurrent();
  return { summary, seed, record, assertCurrent };
}

/** Public current() is already async; only a marked configuration needs selected read-only crypto. */
export async function readRuntimeSourceCurrentConfiguration(state: RuntimeSourcePublicationPorts,
  raw: unknown): Promise<RuntimeSourceSummary> {
  const { grant: requested } = runtimeSourceInputReadSchema.parse(raw);
  // A held current read otherwise names no step; report which one refused it.
  let step = 'runtimeSource.current.bind';
  takeRuntimeSourceRefusalSite();
  try {
    const grant = state.bindGrant(requested);
    step = 'runtimeSource.current.prepare';
    if (!('sourceAuthority' in grant)) await state.preparation.prepare(grant);
    step = 'runtimeSource.current.observe';
    return await state.preparation.observeConfiguration(current => observeCurrentConfiguration(state, grant, current));
  } catch (error) {
    reportUnexpectedHostHold(step, error);
    const site = takeRuntimeSourceRefusalSite();
    if (site) reportUnexpectedHostHold(`runtimeSource.refused.${site}`, error);
    throw error;
  }
}

async function observeCurrentConfiguration(state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant, assertPreparing: () => void): Promise<RuntimeSourceSummary> {
  const original = 'sourceAuthority' in grant
    ? captureCurrentRuntimeSourceMetadata(state, grant) : captureLegacyCurrent(state, grant);
  const { summary, seed, record } = original;
  const current = () => { original.assertCurrent(); assertPreparing(); original.assertCurrent(); };
  current();
  if (seed.provider !== 'opencode' || seed.nativeGeneration !== 'v2' || !seed.embedded) return summary;
  const reference = record?.candidate.openCodeConfiguration ?? seed.embedded.configurationSource;
  const ownerCurrent = () => { original.assertCurrent(); return !state.sealed; };
  try {
    const scope = grant.projectPath === null ? 'global' : 'project';
    const source = reference && 'version' in reference
      ? await prepareOpenCodeConfigurationSource(seed, reference, ownerCurrent, current, scope)
      : captureOpenCodeConfigurationSource(seed, reference, ownerCurrent, scope);
    current();
    summary.configurationCurrent = reference !== undefined && source.isCurrent();
  } catch (error) {
    current();
    if (!(error instanceof OpenCodeConfigurationError)) throw error;
    summary.configurationCurrent = false;
  }
  current();
  return summary;
}

/** An old witness may be inherited only from the same actual original; fresh capture always marks. */
export function assertRuntimeSourceConfigurationAdmission(state: RuntimeSourcePublicationPorts,
  input: PublishRuntimeSource, seed: ProviderManagementProfile, entry: RuntimeSourceCustody): void {
  if (input.candidate.claudeConnection && !entry.receipt) {
    if (seed.provider !== 'claude' || !state.options.assertClaudeConnection) fail('held');
    state.options.assertClaudeConnection(input.candidate.claudeConnection);
  }
  const transport = input.candidate.runtimeTransport ?? seed.runtimeTransport;
  if (transport && !entry.receipt) {
    if (!state.options.assertRuntimeTransport) fail('held');
    state.options.assertRuntimeTransport(seed, transport);
  }
  const reference = input.candidate.openCodeConfiguration;
  if (entry.receipt || !reference || 'version' in reference) return;
  state.assertOriginal(entry);
  if (seed.provider === 'opencode' &&
      isDeepStrictEqual(seed.embedded?.configurationSource, reference)) return;
  const previous = ('sourceAuthority' in input.grant
    ? state.familyOriginals(input.grant).records : state.read().records)
    .find(row => row.revision === input.expectedRevision &&
      row.grant.contextId === input.grant.contextId && row.grant.projectPath === input.grant.projectPath);
  if (!previous || !isDeepStrictEqual(previous.candidate.openCodeConfiguration, reference)) fail('invalid');
  state.assertOriginalGrant(input.grant, previous.grant);
  const saved = state.commands.read(previous.commandId);
  if (!saved || saved.kind !== 'runtime.source' || saved.phase !== 'published' || saved.resourceHeld) fail('held');
  state.assertOriginal(entry);
}

export async function refreshRuntimeSourceConfiguration(
  state: RuntimeSourcePublicationPorts,
  raw: unknown,
  admit: (profile: ProviderManagementProfile) => void
): Promise<RuntimeSourcePublication> {
  state.assertWriter();
  if (state.sealed) fail('held');
  const input = refreshRuntimeConfigurationInputSchema.parse(raw);
  input.grant = state.bindGrant(input.grant, input.commandId);
  const entry = state.custody(input.grant, input.commandId);
  const finishTiming = beginRuntimeSourceTiming(entry);
  const operation = state.operation(entry, async () => {
    const prior = state.commands.read(input.commandId);
    const publishedOriginal =
      'sourceAuthority' in input.grant &&
      prior?.kind === 'runtime.source' &&
      prior.phase === 'published' &&
      Object.hasOwn(prior, 'sourceIdentity');
    if (!publishedOriginal) {
      markRuntimeSourceTiming(entry, 'preparation', 'entered');
      await completeRuntimeSourceTiming(entry, 'preparation', state.preparation.prepare(input.grant, input.commandId, true, () =>
        state.assertOriginal(entry)
      ));
    }
    const seed = state.seed(input.grant);
    if (prior) {
      if (prior.kind !== 'runtime.source') fail('conflict');
      const original = state.publicationSnapshot(prior, input.grant);
      const previous = publishedOriginal
        ? state
            .familyOriginals(input.grant)
            .records.find((row) => row.revision === original.expectedRevision)
        : undefined;
      if (
        original.intent !== 'configuration' ||
        original.expectedRevision !== input.expectedRevision ||
        (Object.hasOwn(input, 'claudeConnection') &&
          !isDeepStrictEqual(input.claudeConnection ?? undefined, original.candidate.claudeConnection)) ||
        (Object.hasOwn(input, 'runtimeTransport') &&
          !isDeepStrictEqual(input.runtimeTransport, original.candidate.runtimeTransport)) ||
        (publishedOriginal &&
          !isDeepStrictEqual(
            input.openCodePreferences ?? previous?.candidate.openCodePreferences,
            original.candidate.openCodePreferences
          ))
      )
        fail('conflict');
      if (publishedOriginal)
        return completedRuntimeSourceReplay(state, original, entry) ?? fail('held');
      return state.publish(original, admit);
    }
    if (seed.provider !== 'opencode' && !Object.hasOwn(input, 'runtimeTransport') &&
        !(seed.provider === 'claude' && Object.hasOwn(input, 'claudeConnection'))) fail('invalid');
    if (seed.provider === 'codex' && (Object.hasOwn(input, 'claudeConnection') ||
        Object.hasOwn(input, 'openCodePreferences'))) fail('invalid');
    if (
      state.currentPrepared({ grant: input.grant }, input.commandId).revision !==
      input.expectedRevision
    )
      fail('conflict');
    const previous =
      'sourceAuthority' in input.grant
        ? state.familyOriginals(input.grant).tail
        : state
            .read()
            .records.find(
              (record) =>
                record.grant.targetId === input.grant.targetId &&
                record.revision === input.expectedRevision
            );
    const candidate: RuntimeSourceCandidate = {
      ...(previous?.candidate ?? { sourceKind: 'captured', executable: seed.executable }),
    };
    if (input.runtimeTransport) candidate.runtimeTransport = input.runtimeTransport;
    if (seed.provider === 'claude') {
      if (input.openCodePreferences) fail('invalid');
      if (Object.hasOwn(input, 'claudeConnection')) {
        delete candidate.claudeConnection;
        if (input.claudeConnection) candidate.claudeConnection = input.claudeConnection;
      }
      return state.publish({ grant: input.grant, commandId: input.commandId,
        expectedRevision: input.expectedRevision, intent: 'configuration', candidate }, admit);
    }
    if (seed.provider === 'codex')
      return state.publish({ grant: input.grant, commandId: input.commandId,
        expectedRevision: input.expectedRevision, intent: 'configuration', candidate }, admit);
    if (Object.hasOwn(input, 'claudeConnection')) fail('invalid');
    if (input.openCodePreferences) candidate.openCodePreferences = input.openCodePreferences;
    if (seed.nativeGeneration === 'v2' && seed.embedded) {
      const proof = state.preparation.current(seed, input.grant);
      const current = () => { state.assertOriginal(entry); proof.assertCurrent(); };
      const scope = input.grant.projectPath === null ? 'global' : 'project';
      const ownerCurrent = () => { try { current(); return !state.sealed; } catch { return false; } };
      const prepared = await PreparedOpenCodeConfigurationSource.fresh(
        seed, proof.fingerprintKdf, ownerCurrent, current, scope);
      current();
      const captured = captureOpenCodeConfigurationSource(seed, prepared.reference, ownerCurrent,
        scope, undefined, prepared);
      entry.configuration = captured;
      const config = captured.read(),
        configuredModel = readOpenCodeConfiguredModel(config);
      const selectedModel =
        readOpenCodeConfiguredModel({
          model: candidate.openCodePreferences?.defaultModelId ?? undefined,
        }) ??
        configuredModel ??
        seed.nativeModel;
      if (!selectedModel) fail('invalid');
      selectOpenCodeV2ProviderConfiguration(config, selectedModel, seed.environment);
      candidate.openCodeConfiguration = captured.reference;
      delete candidate.openCodeDefault;
      if (configuredModel) candidate.openCodeDefault = configuredModel;
    } else if (seed.nativeGeneration === 'v2' || !input.openCodePreferences) fail('invalid');
    return state.publish(
      {
        grant: input.grant,
        commandId: input.commandId,
        expectedRevision: input.expectedRevision,
        intent: 'configuration',
        candidate,
      },
      admit
    );
  });
  try {
    if (finishTiming) void operation.then(finishTiming, finishTiming).catch(() => {});
  } catch { /* Diagnostic settlement cannot replace the original Promise. */ }
  return operation;
}
