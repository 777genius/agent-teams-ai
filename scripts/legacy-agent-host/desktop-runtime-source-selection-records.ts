/** Host-decoded source index, management journal and session identity reads for source selection. */
import assert from 'node:assert/strict';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeRuntimeSourceIndex } from '../../packages/legacy-agent-host/dist/adapters/profile/FileRuntimeSourceIndex.js';
import type { RuntimeSourceRecord } from '../../packages/legacy-agent-host/dist/adapters/profile/FileRuntimeSourceIndex.js';
import { storedManagementCommandSchema, storedModelProbeCancellationSchema } from '../../packages/legacy-agent-host/dist/management/commandRecords.js';
import { managementDigest } from '../../packages/legacy-agent-host/dist/management/identity.js';
import { normalizeBinding } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import type { RuntimeBinding } from '../../packages/legacy-agent-host/dist/runtime/contracts.js';
import { readJson } from './desktop-source-selection-observation.ts';
import { record } from './desktop-source-selection-releases.ts';
import type { Row } from './desktop-source-selection-releases.ts';

import type { prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import type { linuxProcessIdentity, startRetainedOpenCodeApp } from './desktop-retained-opencode-app.ts';

type Source = RuntimeSourceRecord;
export type Fixture = Awaited<ReturnType<typeof prepareDesktopBackendFixture>>;
export type App = Awaited<ReturnType<typeof startRetainedOpenCodeApp>>;
export type Birth = ReturnType<typeof linuxProcessIdentity>;
export const birthKey = (value: Birth) => `${value.pid}:${value.birth}`;
export const binding = (value: unknown) => normalizeBinding(record(value) as unknown as RuntimeBinding);

export async function sourceIndex(root: string, allowMissing = false, observed?: () => void) {
  const path = join(root, 'hoststore/runtime-sources/index.json');
  try { await lstat(path); }
  catch (error) {
    if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT')
      return { records: [] as Source[], current: [] as Row[] };
    throw error;
  }
  // The Host decoder owns digest, row schemas, the revision graph and current pointers for both
  // index generations, including the mixed version 2 graph once a protected source exists.
  const { records, current }: { records: Source[]; current: Row[] } = decodeRuntimeSourceIndex(await readJson(path)).value;
  observed?.();
  return { records, current };
}

export async function managementRows(root: string) {
  const directory = join(root, 'hoststore/management-commands');
  const names = await readdir(directory);
  assert.ok(names.length <= 256, 'bounded original source/probe management journal');
  const selected = [];
  for (const name of names.filter(value => /^[a-f0-9]{64}\.json$/.test(value))) {
    const { digest, ...body } = await readJson(join(directory, name), 4 * 1024 * 1024);
    assert.equal(digest, managementDigest(body));
    // Like the Host store, a probe cancellation marker is not a management command.
    if (body.kind === 'model.probe.cancelled') {
      const marker = storedModelProbeCancellationSchema.parse(body);
      assert.equal(name, managementDigest(marker.commandId) + '.json'); continue;
    }
    const parsed = storedManagementCommandSchema.parse(body);
    assert.equal(name, managementDigest(parsed.commandId) + '.json'); selected.push(parsed);
  }
  return selected;
}

export function sessionIdentity(session: Row) {
  return { binding: binding(session.binding), profileId: session.profileId, config: session.config,
    openFingerprint: session.openFingerprint, sessionRef: session.sessionRef,
    hostIncarnation: session.hostIncarnation };
}
