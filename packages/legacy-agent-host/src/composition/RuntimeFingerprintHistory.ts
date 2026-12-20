import { lstatSync, opendirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { FileCheckpointStorage } from '../adapters/runtime/FileCheckpointStorage.js';
import { RuntimeTemplateFingerprintHistory } from './RuntimeTemplateFingerprintHistory.js';
import { readOpenCodeV2EmbeddedCheckpoint } from '../adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import { openCodeV2NativeFileWitnessSchema } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import { managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { BigIntStats } from 'node:fs';

const held = (): never => { throw new RuntimeOwnerError('hold'); };
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Original flat checkpoint namespace only. No creation, recursive walk, repair or key derivation. */
export class RuntimeFingerprintHistory {
  private readonly path: string;
  private readonly templates: RuntimeTemplateFingerprintHistory;
  constructor(private readonly root: string, private readonly assertWriter: () => void) {
    this.path = join(root, 'runtime-checkpoints');
    this.templates = new RuntimeTemplateFingerprintHistory(root, assertWriter);
  }

  /** Cheap enough for bootstrap; the full stream belongs to the first protected preparation. */
  present(): boolean { return this.directory() !== undefined || this.templates.present(); }

  assertCompatible(descriptor?: Readonly<SecretFingerprintKdf>): void {
    const expected = descriptor === undefined ? undefined : secretFingerprintKdfSchema.parse(descriptor);
    this.templates.assertCompatible(expected);
    const initial = this.directory();
    if (!initial) return;
    const current = () => {
      const next = this.directory();
      if (!next || next.dev !== initial.dev || next.ino !== initial.ino || next.mode !== initial.mode ||
          next.mtimeNs !== initial.mtimeNs || next.ctimeNs !== initial.ctimeNs) held();
    };
    const directory = opendirSync(this.path);
    try {
      current();
      for (;;) {
        const entry = directory.readSync();
        if (!entry) break;
        // Atomic-write temporary files are not published checkpoint references.
        if (!entry.name.endsWith('.json')) continue;
        const match = /^(cp1-[a-f0-9]{64})\.json$/u.exec(entry.name);
        if (!match || !entry.isFile() || entry.isSymbolicLink()) return held();
        current();
        const payload = FileCheckpointStorage.readExistingCheckpointPayload(this.root, match[1]!);
        current();
        const value = payload.opaque;
        if (!object(value) || !['opencode-v2-credential-checkpoint', 'opencode-v2-file-checkpoint'].includes(String(value.kind)))
          continue;
        const original = readOpenCodeV2EmbeddedCheckpoint(value);
        if (original.kind === 'credential') {
          if (!expected || !original.credential ||
              !managementValuesEqual(original.credential.fingerprintKdf, expected)) held();
        } else if (original.kind === 'file') {
          const witness = openCodeV2NativeFileWitnessSchema.parse(original.nativeFileKeyWitness);
          if (original.fileIdentityVersion === 2) {
            if (!expected) held();
            const decoded: unknown = JSON.parse(Buffer.from(witness, 'base64url').toString('utf8'));
            if (!object(decoded) || decoded.schemaVersion !== 2) held();
            // File key/files salts are independent originals, not the Host Header descriptor.
          }
        }
      }
      current();
    } finally { directory.closeSync(); }
  }

  private directory(): BigIntStats | undefined {
    this.assertWriter();
    if (!isAbsolute(this.root) || resolve(this.root) !== this.root || realpathSync(this.root) !== this.root) held();
    let stat: BigIntStats;
    try { stat = lstatSync(this.path, { bigint: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) held();
    this.assertWriter();
    return stat;
  }
}
