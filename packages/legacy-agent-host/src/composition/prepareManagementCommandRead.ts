import { z } from 'zod';
import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import type { ManagementCommandStore, ManagementTarget, StoredManagementCommand } from '../management/commandRecords.js';

/** A read may await identity preparation only while the same retained rows remain authoritative. */
export async function prepareManagementCommandRead(options: {
  raw: unknown;
  kind: 'credential.set' | 'skill.mutation' | 'extension.mutation';
  pending: boolean;
  store: ManagementCommandStore;
  assertCurrent(): void;
  prepare(profileId: string, revision: string, assertOriginal: () => void, original?: ManagementTarget): Promise<void>;
}): Promise<void> {
  const input = z.object({ profileId: z.string(), configRevision: z.string(),
    commandId: z.string().optional(), providerId: z.string().optional() }).parse(options.raw);
  const read = (): StoredManagementCommand[] => {
    if (!options.pending && input.commandId) {
      const row = options.store.read(input.commandId);
      return row ? [row] : [];
    }
    return [...options.store.list()].filter(row => row.kind === options.kind &&
      row.profileId === input.profileId && row.configRevision === input.configRevision &&
      (input.providerId === undefined || row.providerId === input.providerId));
  };
  options.assertCurrent();
  const original = read();
  let lost = false;
  const current = () => {
    if (lost) throw new ManagementCommandError('held');
    try {
      options.assertCurrent();
      if (!managementValuesEqual(read(), original)) throw new ManagementCommandError('held');
    } catch (error) { lost = true; throw error; }
  };
  current();
  for (const row of original.length ? original : [undefined]) {
    await options.prepare(input.profileId, input.configRevision, current, row);
    current();
  }
}
