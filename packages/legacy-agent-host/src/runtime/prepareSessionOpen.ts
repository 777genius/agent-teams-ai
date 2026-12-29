import { createRuntimeOpenDiagnostic } from '../diagnostics/runtimeOpenDiagnostic.js';
import type { RuntimeOpenPhase } from '../diagnostics/runtimeOpenDiagnostic.js';
import type { RuntimeOwnerOptions, RuntimePreparedOpen } from './contracts.js';
import type { OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import { RuntimeOpenNotDispatchedError, RuntimeOwnerError } from './contracts.js';
import { runtimeDigest, normalizeBinding } from './identity.js';
import { assertGenerationAvailable } from './sessionState.js';
import type { RuntimeBinding, RuntimeSessionRecord, RuntimeTransaction } from './contracts.js';

/** Runs inside the Runtime fence after current admission authority. Keeps old uncertain history intact. */
export function prepareSessionOpen(options: {
  tx: RuntimeTransaction;
  binding: RuntimeBinding;
  config: OpenConfig;
  fingerprint: string;
  hostIncarnation: string;
  empty(): RuntimeSessionRecord;
  freshSource?: RuntimeBinding;
  /** Readonly eligibility before private preparation; no opening intent is published. */
  readOnly?: boolean;
  hasInFlight(binding: RuntimeBinding): boolean;
}): { record: RuntimeSessionRecord; allocate: boolean } {
  const { tx, binding, config, fingerprint, freshSource } = options;
  if (freshSource) {
    const siblings = tx.siblings(),
      source = siblings.find((s) => runtimeDigest(s.binding) === runtimeDigest(freshSource));
    if (
      !source ||
      source.phase !== 'closed' ||
      source.custody !== 'released' ||
      !source.sealed ||
      siblings.some(
        (s) => runtimeDigest(s.binding) !== runtimeDigest(binding) && options.hasInFlight(s.binding)
      )
    )
      throw new RuntimeOwnerError('hold');
  }
  const prior = tx.get();
  if (prior?.openFingerprint) {
    if (prior.openFingerprint !== fingerprint) throw new RuntimeOwnerError('conflict');
    return { record: prior, allocate: false };
  }
  if (prior?.sealed) throw new RuntimeOwnerError('hold');
  assertGenerationAvailable(tx, binding, config, freshSource ? 'explicit' : 'conversation');
  const record = options.readOnly
    ? structuredClone(prior ?? options.empty())
    : (prior ?? options.empty());
  record.hostIncarnation = options.hostIncarnation;
  record.config = config;
  record.openFingerprint = fingerprint;
  record.phase = 'opening';
  record.custody = 'unknown';
  if (!options.readOnly) tx.put(record, 'growth'); // Opening intent precedes native allocation.
  return { record, allocate: true };
}

export async function allocateRuntimeSession(
  this: RuntimeAllocationPorts,
  binding: RuntimeBinding,
  config: OpenConfig,
  assertAuthority?: () => void,
  prepared?: RuntimePreparedOpen
): Promise<RuntimeSessionRecord> {
  const observeOpen = createRuntimeOpenDiagnostic({
    profileId: this.options.profileId,
    configuration: config,
    source: 'runtime',
  });
  let openPhase: RuntimeOpenPhase = 'authority';
  try {
    assertAuthority?.();
    openPhase = 'driver-open';
    const opened = await (prepared ?? this.options.driverFactory).open(config, assertAuthority);
    openPhase = 'session-ref';
    this.retainDriver(binding, opened.driver);
    if (
      typeof opened.driver.sessionRef !== 'string' ||
      !opened.driver.sessionRef ||
      opened.driver.sessionRef.length > 1024
    )
      throw new RuntimeOwnerError('hold');
    openPhase = 'publish';
    let record = this.publish(binding, (current) => {
      if (!this.options.authorize(binding, 'admit') || !runtimeAuthorityCurrent(assertAuthority))
        current.sealed = true;
      current.sessionRef = opened.driver.sessionRef;
      current.custody = 'owned';
      current.phase = current.sealed ? 'closing' : 'allocated';
    });
    openPhase = 'observe';
    void this.observe(binding, opened.driver);
    openPhase = 'sealed-close';
    if (record.sealed) return await this.stopOwned(binding, true);
    openPhase = 'readiness';
    const ready = await opened.driver.checkReadiness();
    openPhase = 'readiness-publish';
    record = this.publish(binding, (current) => {
      if (current.phase !== 'allocated' || current.sealed) return;
      current.nativeReady =
        ready.ok &&
        config.requiredCapabilities.every((capability) => opened.capabilities.includes(capability));
      if (!current.nativeReady) current.diagnostic = 'readiness-unavailable';
    });
    return record;
  } catch (error) {
    observeOpen(openPhase, error);
    if (openPhase === 'driver-open' && error instanceof RuntimeOpenNotDispatchedError)
      // Proved pre-allocation refusal: no native process or session exists for this
      // intent, so it settles released instead of becoming permanent unknown custody.
      return this.publish(binding, (current) => {
        if (current.phase === 'closed') return;
        current.phase = 'closed';
        current.custody = 'released';
        current.sealed = true;
        current.nativeReady = false;
        current.diagnostic = 'open-refused';
        for (const input of current.inputs)
          if (input.phase === 'admitted') input.phase = 'cancelled';
        for (const interaction of current.interactions)
          if (interaction.phase === 'pending') interaction.phase = 'unknown';
      });
    return this.publish(binding, (current) => {
      if (current.phase === 'closed') return;
      current.phase = 'held';
      current.nativeReady = false;
      current.custody = 'unknown';
      current.diagnostic = 'open-unknown';
    });
  }
}

/** Private explicit fresh intent only. Ordinary open keeps its own session's unresolved-history guards. */
export async function openFreshRuntimeMemberSession(
  open: RuntimeFreshOpenPort['open'],
  input: {
    sourceBinding: RuntimeBinding;
    binding: RuntimeBinding;
    config: OpenConfig;
  },
  assertAuthority: () => void
): Promise<RuntimeSessionRecord> {
  const source = normalizeBinding(input.sourceBinding),
    target = normalizeBinding(input.binding);
  if (
    typeof assertAuthority !== 'function' ||
    source.generation === target.generation ||
    ['backendId', 'teamId', 'runId', 'memberId'].some(
      (k) => source[k as 'memberId'] !== target[k as 'memberId']
    )
  )
    throw new RuntimeOwnerError('invalid');
  return open(input, assertAuthority, source);
}

export function runtimeAuthorityCurrent(assertAuthority?: () => void): boolean {
  try {
    assertAuthority?.();
    return true;
  } catch {
    return false;
  }
}

interface RuntimeAllocationPorts {
  readonly options: RuntimeOwnerOptions;
  retainDriver(binding: RuntimeBinding, driver: Session): void;
  publish(
    binding: RuntimeBinding,
    mutate: (record: RuntimeSessionRecord) => void
  ): RuntimeSessionRecord;
  observe(binding: RuntimeBinding, driver: Session): Promise<void>;
  stopOwned(binding: RuntimeBinding, captured: boolean): Promise<RuntimeSessionRecord>;
}
interface RuntimeFreshOpenPort {
  open(
    input: { binding: RuntimeBinding; config: OpenConfig },
    assertAuthority?: () => void,
    freshSource?: RuntimeBinding
  ): Promise<RuntimeSessionRecord>;
}
