import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import {
  openCodeManagedPreferencesDigest,
  runtimeSourceAuthoritySchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import { CapturedRuntimeSourceError } from '../infrastructure/CapturedRuntimeSources';

import { BackendRoutingError } from './backendBinding';

import type { CapturedRuntimeSources } from '../infrastructure/CapturedRuntimeSources';
import type { RuntimeSourcePublication } from '@agent-teams/legacy-agent-host/runtime-sources';

type RuntimeConfigurationSelection = object | string;
const preparations = new Map<
  RuntimeConfigurationSelection,
  { tail: Promise<unknown>; pending: number }
>();

/** Existing management Save/Refresh keeps one original source owner and its durable publication. */
export async function refreshCapturedRuntimeConfiguration(
  sources: CapturedRuntimeSources,
  selection?: object
) {
  const original = sources.capturedSourceId ?? selection;
  if (!original) return refreshConfiguration(sources);
  return withCurrentRuntimeConfiguration([original], () => refreshConfiguration(sources));
}

/** A finite capture keeps these original source selections stable against management refresh.
 * Reservations for overlapping selections are atomic, so independent owners remain concurrent
 * and callers cannot invert an acquisition order. Every original operation retains its guard.
 */
export async function withCurrentRuntimeConfiguration<T>(
  selections: readonly RuntimeConfigurationSelection[],
  operation: () => Promise<T>
): Promise<T> {
  const originals = [...new Set(selections)];
  if (originals.length === 0) return operation();
  const queues = originals.map(
    (selection) => preparations.get(selection) ?? { tail: Promise.resolve(), pending: 0 }
  );
  if (queues.some((queue) => queue.pending >= 32))
    throw new BackendRoutingError('hold', 'not-dispatched');
  const pending = Promise.all(queues.map((queue) => queue.tail.catch(() => {}))).then(operation);
  for (const [index, queue] of queues.entries()) {
    queue.tail = pending;
    queue.pending++;
    preparations.set(originals[index]!, queue);
  }
  try {
    return await pending;
  } finally {
    for (const [index, queue] of queues.entries()) {
      if (--queue.pending === 0 && preparations.get(originals[index]!) === queue)
        preparations.delete(originals[index]!);
    }
  }
}

/** Prepare each original requested context and capture it before another refresh may retire it. */
export async function captureWithRefreshedRuntimeConfiguration<T>(
  originals: readonly {
    selection: RuntimeConfigurationSelection;
    sources: CapturedRuntimeSources;
  }[],
  capture: () => Promise<T>
): Promise<T> {
  return withCurrentRuntimeConfiguration(
    originals.map((original) => original.sources.capturedSourceId ?? original.selection),
    async () => {
      for (const original of originals) await refreshConfiguration(original.sources);
      return capture();
    }
  );
}

async function refreshConfiguration(sources: CapturedRuntimeSources) {
  const protectedFamily = Object.hasOwn(sources, 'sourceAuthority');
  if (protectedFamily) {
    runtimeSourceAuthoritySchema.parse(sources.sourceAuthority);
    const recovered = await sources.recover();
    if (recovered && recovered.phase !== 'published')
      throw new CapturedRuntimeSourceError(recovered.reason ?? 'native-outcome-unknown');
  }
  let current = await sources.current();
  const connection = await sources.captureClaudeConnection?.();
  const runtimeTransport = await sources.prepareRuntimeTransport?.();
  if (
    current.configurationCurrent === undefined &&
    !sources.capturePreferences &&
    !sources.captureClaudeConnection &&
    !sources.prepareRuntimeTransport
  )
    return current;
  if (!protectedFamily) {
    const recovered = await sources.recover();
    if (recovered && recovered.phase !== 'published')
      throw new CapturedRuntimeSourceError(recovered.reason ?? 'native-outcome-unknown');
    if (recovered) current = await sources.current();
  }
  if (sources.prepareRuntimeTransport && current.runtimeTransport && !runtimeTransport)
    throw new BackendRoutingError('hold', 'not-dispatched');
  const preferences = await sources.capturePreferences?.();
  const preferencesDigest = preferences && openCodeManagedPreferencesDigest(preferences);
  if (
    current.configurationCurrent !== false &&
    (!preferences || current.preferencesDigest === preferencesDigest) &&
    (!sources.captureClaudeConnection || isDeepStrictEqual(current.claudeConnection, connection)) &&
    (!sources.prepareRuntimeTransport ||
      isDeepStrictEqual(current.runtimeTransport, runtimeTransport))
  )
    return current;
  const commandId = randomUUID();
  let result: RuntimeSourcePublication;
  try {
    result = await sources.refreshConfiguration({
      commandId,
      expectedRevision: current.revision,
      ...(preferences ? { openCodePreferences: preferences } : {}),
      ...(sources.captureClaudeConnection ? { claudeConnection: connection ?? null } : {}),
      ...(runtimeTransport ? { runtimeTransport } : {}),
    });
  } catch (error) {
    // Lookup only this original intent after lost ACK; never adopt a later available selection.
    const original = await sources.lookup(commandId);
    if (!original) throw error;
    result = original;
  }
  if (result.phase !== 'published' || !result.selection)
    throw new CapturedRuntimeSourceError(result.reason ?? 'native-outcome-unknown');
  return result.selection;
}
