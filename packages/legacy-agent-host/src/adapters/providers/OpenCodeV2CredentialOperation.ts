import { ManagementCommandError } from '../../management/commandRecords.js';
import { managementDigest } from '../../management/identity.js';
import { PreparedManagementTarget } from '../../management/PreparedManagementTarget.js';
import { prepareOpenCodeProbeAccount } from '../../composition/openCodeProbeAccount.js';
import { PreparedOpenCodeAccount } from './PreparedOpenCodeAccount.js';
import { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';
import { OpenCodeV2CredentialScope } from './OpenCodeV2CredentialScope.js';
import type { CapturedOpenCodeV2Key } from './OpenCodeV2CredentialScope.js';
import { OpenCodeV2ManagementHost, openCodeV2KeyNamespace } from './OpenCodeV2ManagementHost.js';
import { createOpenCodeV2ModelProbe } from './OpenCodeV2ModelProbe.js';
import { classifyCredentialFailure, settleCredentialFailure } from './openCodeV2CredentialFailure.js';

import type { CredentialCommand, CredentialEffectResult, CredentialProgressWriter } from '../../management/CredentialCommandOwner.js';
import type { ProviderCredentialFailure } from '../../management/contracts.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';
import type { OpenCodeV2CredentialProgress } from '../../management/openCodeV2CredentialRecord.js';
import type { RegisteredProcessRootSource } from '../../process/registeredProcessContracts.js';

const held = (): never => { throw new ManagementCommandError('held'); };

/** One native mechanism below CredentialCommandOwner's existing durable intent and resource fence. */
export function createOpenCodeV2CredentialOperation(
  profile: OpenCodeManagementProfile,
  command: Extract<CredentialCommand, { kind: 'credential.set' }>,
  progress: CredentialProgressWriter,
  isCurrent: () => boolean,
  options: { target: PreparedManagementTarget; account: PreparedOpenCodeAccount;
    processCustody?: RegisteredProcessRootSource; replaceAuth?: CapturedOpenCodeV2Key },
) {
  if (profile.nativeGeneration !== 'v2' || !profile.embedded || !profile.nativeModel ||
      command.metadata && Object.keys(command.metadata).length) throw new ManagementCommandError('invalid');
  if (!(options.target instanceof PreparedManagementTarget) ||
      !(options.account instanceof PreparedOpenCodeAccount) || !options.account.authCredential) return held();
  options.target.assertMatches(profile);
  options.account.assertTarget(options.target);
  const beforeCredential = options.account.authCredential;
  const abort = new AbortController();
  let sealed = false, cleanupUnknown = false, probe: ReturnType<typeof createOpenCodeV2ModelProbe> | undefined;
  let running: Promise<CredentialEffectResult> | undefined;
  let closing: Promise<boolean> | undefined;
  const ownerCurrent = () => !sealed && !abort.signal.aborted && isCurrent();
  const scope = new OpenCodeV2CredentialScope(profile, command.providerId, ownerCurrent);
  const publication = scope.prepare(command.key, options.replaceAuth);
  beforeCredential.assertMatches(publication.before);
  let auth = publication.before;
  const current = () => ownerCurrent() && auth.isCurrent();
  const check = () => { if (!current()) held(); };
  const host = new OpenCodeV2ManagementHost(profile, current, options.processCustody, {
    target: options.target, account: options.account,
    configurationProviderId: command.providerId,
    retainedCommandId: command.commandId,
  });
  async function close(): Promise<boolean> {
    sealed = true;
    abort.abort();
    return closing ??= (async () => {
      const results = await Promise.allSettled([host.close(), probe?.close() ?? Promise.resolve(true)]);
      return !cleanupUnknown && results.every(row => row.status === 'fulfilled' && row.value);
    })();
  }
  /** Deletes only the key this command published, only when no earlier key existed. */
  function removeOwnKey(): boolean {
    try {
      // The closed operation's own scope is sealed; this one-shot scope trusts only the outer owner.
      const fresh = new OpenCodeV2CredentialScope(profile, command.providerId, isCurrent);
      const now = fresh.capture();
      const present = now.present ? now.readKey() : undefined;
      if (present === undefined) return true;
      if (present !== command.key) return false;
      fresh.rollbackPublished(command.key, now, publication.before);
      return true;
    } catch { return false; }
  }
  function fileHasKey(): boolean | undefined {
    try { return new OpenCodeV2CredentialScope(profile, command.providerId, isCurrent).capture().present; }
    catch { return undefined; }
  }
  async function run(): Promise<CredentialEffectResult> {
    let ok = false, rejected = false, published = false, reachedVerification = false, nativeConnected = false, readingCatalog = false;
    let failure: ProviderCredentialFailure | undefined, probeStartedAt = 0, probeEndedAt = 0;
    try {
      check();
      beforeCredential.assertMatches(auth);
      const beforeWitness = { fingerprint: beforeCredential.digest,
        fingerprintKdf: { ...beforeCredential.fingerprintKdf } };
      check();
      let saved: OpenCodeV2CredentialProgress | undefined;
      let afterCredential: PreparedOpenCodeV2Credential | undefined;
      const selectedModel = await host.keyOperation(command.providerId, async native => {
        check();
        const before = await native.read();
        native.assertCurrent();
        check();
        if (!before.plainKey || before.connections.length) { rejected = true; return held(); }
        saved = { phase: 'key-intent', integrationId: native.integrationId,
          nativeNamespace: openCodeV2KeyNamespace(profile, command.commandId, options.target),
          beforeAuthDigest: beforeWitness.fingerprint, authWitnessKdf: beforeWitness.fingerprintKdf,
          authWitnessVersion: 2 };
        progress(saved);
        // From here a copy of the key may exist in the retained native database.
        nativeConnected = true;
        const connected = await native.connectKey(command.key);
        check();
        saved = { ...saved, phase: 'key-connected', credentialId: connected.credentialId };
        progress(saved);
        published = true;
        try { auth = publication.publish(); }
        catch (error) {
          // This exact client alone observed empty-before/single-after ownership.
          try { await native.rollbackOwnedKey(); } catch { cleanupUnknown = true; }
          throw error;
        }
        // The actual publication's directory identity is known only after this owned write.
        try {
          afterCredential = await PreparedOpenCodeV2Credential.fresh(auth, check, beforeWitness.fingerprintKdf);
        } finally { check(); }
        native.assertCurrent();
        check();
        saved = { ...saved, phase: 'key-published', authDigest: afterCredential.digest };
        progress(saved);
        readingCatalog = reachedVerification = true;
        const catalog = await native.readCatalog();
        readingCatalog = false;
        check();
        const models = catalog.models.filter(model => model.enabled);
        const chosen = models.find(model => profile.nativeModel!.providerId === command.providerId &&
          model.id === profile.nativeModel!.modelId) ?? models.find(model => model.supportsTools);
        if (!catalog.provider || !chosen) { failure = 'no-usable-model'; return held(); }
        return chosen.id;
      });
      if (!await host.close()) { cleanupUnknown = true; held(); }
      check();
      const verification = { commandId: 'connect-verify-' + managementDigest(command.commandId).slice(0, 48),
        modelId: command.providerId + '/' + selectedModel };
      saved = { ...saved!, phase: 'probe-intent', verification };
      progress(saved);
      if (!afterCredential) return held();
      const probeInput = { ...verification,
        profileId: profile.profileId, configRevision: profile.configRevision, providerId: command.providerId };
      const account = await prepareOpenCodeProbeAccount({
        profile, input: probeInput, inputMode: 'probe', target: options.target,
        isCurrent: current, assertOperationOriginal: check, preparedAuth: afterCredential,
      });
      check();
      probe = createOpenCodeV2ModelProbe(profile, probeInput, current, {
        target: options.target, account,
        ...(options.processCustody ? { processCustody: options.processCustody } : {}),
      });
      probeStartedAt = Date.now();
      ok = await probe.run(abort.signal);
      probeEndedAt = Date.now();
      check();
      if (!await probe.close()) { cleanupUnknown = true; held(); }
      progress({ ...saved, phase: 'probe-completed', verification: { ...verification, ok } });
      // Only a qualified failed terminal permits a later explicit Connect. A
      // boolean false or confirmed process cleanup alone cannot permit replay.
      rejected = !ok && probe.wasRejected();
      if (rejected) failure = 'verification-rejected';
    } catch { ok = false; if (probeStartedAt && !probeEndedAt) probeEndedAt = Date.now(); }
    const settled = await close();
    // A failure between publication and verification (e.g. a witness check) never undoes the key.
    if (!ok && settled && (!published || reachedVerification)) {
      failure ??= classifyCredentialFailure({ hostStarted: host.started, readingCatalog, probeStartedAt,
        probeEndedAt, probeTimeoutMs: probe?.timeoutMs ?? 0 });
      const final = await settleCredentialFailure({ failure, published, nativeConnected,
        earlierKey: publication.before.present, discardNativeCopy: () => host.discardRetained(),
        removeOwnKey, fileHasKey });
      if (final) return { ok, settled, ...final };
    }
    return { ok, settled, ...(rejected && settled ? { rejected: true } : {}) };
  }
  return { run: () => (running ??= run()), close };
}
