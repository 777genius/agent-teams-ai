import { isDeepStrictEqual } from 'node:util';

import { captureManagedProviderRuntimePreferences } from '@features/runtime-provider-management/main/readiness';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { capturedRuntimeSourceGrant } from '../infrastructure/capturedRuntimeSourceGrant';
import { captureRuntimeSources } from '../infrastructure/CapturedRuntimeSources';
import {
  prepareMainWindowsRuntimeConfiguration,
  prepareMainWindowsRuntimeSource,
  prepareMainWindowsRuntimeSourceRecovery,
} from '../infrastructure/capturedWindowsRuntimeSourceOwners';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { CapturedRuntimeSources } from '../infrastructure/CapturedRuntimeSources';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';
import type {
  CapturedClaudeConnection,
  CapturedRuntimeTransport,
  RuntimeSourceReference,
  RuntimeSourceSummary,
} from '@agent-teams/legacy-agent-host/runtime-sources';

type Selection = NonNullable<DesktopBackendDescriptor['management']>[number];

/** Existing descriptor-grant capture, shared by management and exact-original cold preparation. */
export async function captureDesktopRuntimeSources(
  context: DesktopBackendCompositionContext,
  selected: Selection | undefined,
  guard?: BackendRequestGuard,
  projectPath?: string | null,
  remainingMs?: () => number,
  material?: CapturedRuntimeTransport
) {
  assertBackendRequestGuard(guard);
  const router = context.router;
  if (context.sealed || context.state !== 'ready' || !selected || !router)
    throw new BackendRoutingError('unavailable');
  const owner = context.clients.get(ownerKey(selected.owner));
  if (!owner) throw new BackendRoutingError('hold');
  const descriptor = context.descriptor,
    issuer = context.retainedDescriptor;
  if (!descriptor) throw new BackendRoutingError('hold');
  const grant = capturedRuntimeSourceGrant(descriptor, selected, issuer);
  const assertSourceOriginal = () => {
    if (
      context.descriptor !== descriptor ||
      context.retainedDescriptor !== issuer ||
      !isDeepStrictEqual(capturedRuntimeSourceGrant(descriptor, selected, issuer), grant)
    )
      throw new BackendRoutingError('hold');
  };
  const handshake = await router.startOwner(selected.owner);
  assertBackendRequestGuard(guard);
  assertSourceOriginal();
  if (context.sealed || context.clients.get(ownerKey(selected.owner)) !== owner)
    throw new BackendRoutingError('unavailable');
  if (!handshake.capabilities.includes('runtime.sources')) return undefined;
  const ownerAvailable = () => {
    assertSourceOriginal();
    return (
      !context.sealed &&
      context.state === 'ready' &&
      context.clients.get(ownerKey(selected.owner)) === owner
    );
  };
  const nativeCurrent = () => ownerAvailable() && (guard?.isCurrent() ?? true);
  return captureRuntimeSources({
    grant,
    captureRuntimeTransport: material ? () => material : context.options.captureRuntimeTransport,
    ...(remainingMs ? { remainingMs } : {}),
    ...(selected.runtimeId === 'claude' && context.options.captureClaudeConnection
      ? {
          captureClaudeConnection: (original) =>
            context.options.captureClaudeConnection!(
              original
                ? original.projectPath
                : projectPath === undefined
                  ? selected.projectPath
                  : projectPath,
              original
            ),
        }
      : {}),
    client: owner.client,
    start: () => router.startOwner(selected.owner),
    ownerAvailable,
    foregroundCurrent: () => guard?.isCurrent() ?? true,
    ...(owner.nativeCustody
      ? {
          prepareNativePublication: (input) =>
            prepareMainWindowsRuntimeSource(owner.nativeCustody!, grant, input, nativeCurrent),
          prepareNativeRecovery: () =>
            prepareMainWindowsRuntimeSourceRecovery(owner.nativeCustody!, grant, nativeCurrent),
          prepareNativeConfiguration: (input) =>
            prepareMainWindowsRuntimeConfiguration(
              owner.nativeCustody!,
              grant,
              input,
              nativeCurrent
            ),
        }
      : {}),
    ...(selected.runtimeId === 'opencode' && selected.preferences
      ? {
          capturePreferences: () =>
            captureManagedProviderRuntimePreferences(
              selected.preferences!,
              () =>
                !context.sealed &&
                context.state === 'ready' &&
                context.clients.get(ownerKey(selected.owner)) === owner &&
                (guard?.isCurrent() ?? true)
            ),
        }
      : {}),
  });
}

/** A retained management command re-admits only its saved source, never a current replacement. */
export function capturedManagementTransport(
  context: DesktopBackendCompositionContext,
  selected: Selection,
  guard: BackendRequestGuard | undefined,
  revision: Pick<RuntimeSourceSummary, 'sourceId' | 'revision' | 'runtimeTransport'> | undefined,
  capturedSources?: CapturedRuntimeSources
) {
  if (!context.options.captureRuntimeTransport) return {};
  let sources = capturedSources;
  if (revision && !revision.runtimeTransport) return {};
  return {
    runtimeTransport: sources?.readRuntimeTransport?.(),
    prepareRuntimeTransport: async () => {
      sources ??= await captureDesktopRuntimeSources(context, selected, guard);
      if (!sources?.prepareRuntimeTransport) throw new BackendRoutingError('hold');
      const originals = revision
        ? [revision]
        : (await sources.retained()).filter(
            (row) =>
              row.sourceKind === 'captured' &&
              row.profileId === selected.profileId &&
              row.configRevision === selected.configRevision
          );
      const original = originals.length === 1 ? originals[0] : undefined;
      if (!original) throw new BackendRoutingError('hold');
      return prepareOriginalManagementTransport(sources, original);
    },
  };
}

/** The original auth journal may expose only this bounded transport read, never current/refresh. */
export async function prepareOriginalManagementTransport(
  sources: Pick<CapturedRuntimeSources, 'prepareRuntimeTransport' | 'readRuntimeTransport'>,
  original: Pick<RuntimeSourceSummary, 'sourceId' | 'revision' | 'runtimeTransport'>
): Promise<CapturedRuntimeTransport | undefined> {
  if (!original.runtimeTransport) return undefined;
  if (!sources.prepareRuntimeTransport) throw new BackendRoutingError('hold');
  const reference = await sources.prepareRuntimeTransport({
    sourceId: original.sourceId,
    revision: original.revision,
  });
  if (!isDeepStrictEqual(reference, original.runtimeTransport))
    throw new BackendRoutingError('hold', 'unknown');
  const transport = sources.readRuntimeTransport?.();
  if (!transport) throw new BackendRoutingError('hold', 'unknown');
  transport.assertCurrent();
  return transport;
}

/** Resolve an exact historical source through its original authorized descriptor family. */
export async function prepareRetainedRuntimeTransport(
  context: DesktopBackendCompositionContext,
  input: {
    definition: DesktopBackendDescriptor['handles'][number];
    reference: RuntimeSourceReference;
    provider: 'claude' | 'codex' | 'opencode';
    projectPath: string;
    material: CapturedRuntimeTransport | undefined;
    guard: BackendRequestGuard;
    remainingMs(): number;
  }
): Promise<CapturedClaudeConnection | undefined> {
  let connection: CapturedClaudeConnection | undefined;
  const current = () => {
    assertBackendRequestGuard(input.guard);
    input.material?.assertCurrent();
    connection?.assertCurrent();
    input.remainingMs();
  };
  current();
  const candidates =
    context.descriptor?.management?.filter(
      (selection) =>
        selection.contextId === input.definition.contextId &&
        selection.runtimeId === input.provider &&
        (selection.projectPath === null || selection.projectPath === input.projectPath) &&
        ownerKey(selection.owner) === ownerKey(input.definition.owner)
    ) ?? [];
  const admitted: { sources: CapturedRuntimeSources; original: RuntimeSourceSummary }[] = [];
  for (const selected of candidates) {
    current();
    const sources = await captureDesktopRuntimeSources(
      context,
      selected,
      input.guard,
      input.projectPath,
      input.remainingMs,
      input.material
    );
    current();
    if (!sources) continue;
    const retained = (await sources.retained()).filter(
      (value) =>
        value.sourceId === input.reference.sourceId && value.revision === input.reference.revision
    );
    current();
    if (retained.length > 1) throw new BackendRoutingError('hold');
    if (retained[0]) admitted.push({ sources, original: retained[0] });
  }
  if (admitted.length !== 1) throw new BackendRoutingError('hold');
  const selected = admitted[0];
  if (input.provider === 'claude' && selected.original.claudeConnection) {
    const expected = selected.original.claudeConnection;
    const captured = await selected.sources.captureClaudeConnection?.(expected);
    current();
    if (!isDeepStrictEqual(captured, expected)) throw new BackendRoutingError('hold');
    connection = selected.sources.readClaudeConnection?.();
    if (!connection) throw new BackendRoutingError('hold');
    current();
  }
  if (!selected.original.runtimeTransport) return connection;
  if (!selected.sources.prepareRuntimeTransport) throw new BackendRoutingError('hold');
  const captured = await selected.sources.prepareRuntimeTransport(input.reference);
  current();
  if (!isDeepStrictEqual(captured, selected.original.runtimeTransport))
    throw new BackendRoutingError('hold');
  return connection;
}
