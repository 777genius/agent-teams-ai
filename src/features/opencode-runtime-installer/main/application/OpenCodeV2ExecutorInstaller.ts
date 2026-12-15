import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';

import { atomicWriteAsync, renamePathWithRetry } from '@main/utils/atomicWrite';

import { V2_INSTANCE_UUID } from '../../core/domain/v2Delivery';
import { readOpenCodeV2ExecutorDelivery } from '../../core/domain/v2ExecutorDelivery';
import {
  downloadV2SupportArchive,
  extractV2ExecutorArchive,
} from '../infrastructure/v2SupportArchive';

import type { OpenCodeV2ExecutorDescriptor } from '../../core/domain/v2ExecutorDelivery';
import type { OpenCodeRuntimeInstallProgress } from '@shared/types';

/**
 * OpenCodeV2ExecutorInstaller.ts installs and captures the engine's qualified Bun.
 * Native CLI discovery remains separate: an OpenCode CLI cannot execute the
 * embedded JavaScript entrypoint. This owner admits only the official archive
 * whose executable matches the same platform's previously qualified base bytes.
 * A missing or changed executor requires the existing explicit support repair.
 *
 * Each repair publishes a fresh immutable instance and then updates its receipt.
 * Running owners retain their original executable even when another instance is
 * installed. A failed publication keeps its original error unless a complete
 * verified installation is observable. Temporary downloads and staging belong
 * to this operation; older instances are never removed by repair or capture.
 */

/** OpenCodeV2ExecutorInstaller owns verified executor instances under the support root. */
export class OpenCodeV2ExecutorInstaller {
  /**
   * constructor binds executor operations to one installation and platform lock.
   * The root callback must retain the same application-data namespace while an
   * operation runs; no native credentials or user-selected executables are accepted.
   */
  constructor(
    private readonly root: () => string, // Private support root.
    private readonly lock: unknown, // Application delivery lock.
    private readonly platformKey: string // Qualified platform tuple.
  ) {}

  /** descriptor resolves all platform pins before selecting this installation's executor. */
  private descriptor(): OpenCodeV2ExecutorDescriptor {
    return readOpenCodeV2ExecutorDelivery(this.lock, this.platformKey);
  }

  /**
   * directory checks private delivery components without following substituted links.
   * Only explicit installation may create missing components. Capture requires
   * the original installed namespace and never manufactures availability.
   */
  private async directory(
    descriptor: OpenCodeV2ExecutorDescriptor,
    create: boolean
  ): Promise<string> {
    if (create) await fs.mkdir(this.root(), { recursive: true, mode: 0o700 });
    let current = await fs.realpath(this.root());
    for (const part of ['executors', descriptor.archive.sha256]) {
      current = path.join(current, part);
      if (create)
        await fs.mkdir(current, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
      if (!(await fs.lstat(current)).isDirectory())
        throw new Error('Invalid OpenCode V2 executor directory');
    }
    return current;
  }

  /**
   * capture returns the qualified executor after verifying its current bytes.
   * It opens the selected regular executable without following a final symlink,
   * hashes that same open file, and closes the observation against both current
   * metadata and pathname. The receipt can name only an immutable instance below
   * this delivery root. It never supplies executable authority: the application
   * lock remains the expected digest, length and platform. A changed source
   * refuses capture and leaves the existing explicit support repair available.
   */
  async capture(): Promise<string> {
    const descriptor = this.descriptor();
    const directory = await this.directory(descriptor, false);
    const receiptPath = path.join(directory, 'installed.json');
    const receiptStat = await fs.lstat(receiptPath);
    // The small receipt carries only a generation pointer, never executable authority.
    if (!receiptStat.isFile() || receiptStat.size > 4096)
      throw new Error('Invalid OpenCode V2 executor receipt');
    const receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8')) as Record<string, unknown>;
    if (
      Object.keys(receipt).length !== 3 ||
      receipt.schemaVersion !== 1 ||
      receipt.archiveSha256 !== descriptor.archive.sha256 ||
      typeof receipt.instance !== 'string' ||
      !V2_INSTANCE_UUID.test(receipt.instance)
    )
      throw new Error('Invalid OpenCode V2 executor receipt');
    const instance = path.join(directory, receipt.instance);
    if (!(await fs.lstat(instance)).isDirectory())
      throw new Error('Invalid OpenCode V2 executor instance');
    const executable = path.join(
      instance,
      this.platformKey.startsWith('win32-') ? 'bun.exe' : 'bun'
    );
    const before = await fs.lstat(executable, { bigint: true });
    // Retain the exact historical published mode as well as the new private mode.
    const mode = before.mode & 0o777n;
    if (
      !before.isFile() ||
      before.nlink !== 1n ||
      before.size !== BigInt(descriptor.binary.bytes) ||
      (process.platform !== 'win32' && mode !== 0o700n && mode !== 0o755n)
    )
      throw new Error('Invalid OpenCode V2 executor file');
    // Hash the opened original and close the pathname observation before accepting
    // it, so replacement during this asynchronous read cannot supply another source.
    const file = await fs.open(executable, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await file.stat({ bigint: true });
      if (opened.dev !== before.dev || opened.ino !== before.ino || !opened.isFile())
        throw new Error('OpenCode V2 executor changed during verification');
      const digest = createHash('sha256');
      for await (const chunk of file.createReadStream({ autoClose: false })) digest.update(chunk);
      const after = await fs.lstat(executable, { bigint: true });
      if (
        !after.isFile() ||
        after.nlink !== 1n ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs ||
        (await fs.realpath(executable)) !== executable ||
        digest.digest('hex') !== descriptor.binary.sha256
      )
        throw new Error('OpenCode V2 executor changed during verification');
    } finally {
      await file.close();
    }
    return executable;
  }

  /**
   * install repairs executor delivery after explicit support-install admission.
   * It preserves older instances and publishes a new receipt pointer only after
   * complete archive and executable validation. Callers serialize the combined
   * support repair. The new instance is immutable after publication, so running
   * owners retain their original paths. If publication fails after its pointer
   * was committed, a fresh capture determines whether complete delivery survived.
   * That observation may accept the finished installation; it never restores an
   * older pointer or starts a native process to manufacture readiness evidence.
   */
  async install(progress: (value: OpenCodeRuntimeInstallProgress) => void): Promise<void> {
    const descriptor = this.descriptor();
    try {
      await this.capture();
      return;
    } catch {
      // Explicit support repair replaces unavailable delivery, while retained owners keep their original immutable instances and cleanup.
    }
    const directory = await this.directory(descriptor, true);
    const instance = randomUUID();
    const staging = path.join(directory, `.staging-${instance}`);
    const archive = path.join(directory, `.download-${instance}.zip`);
    let published = false;
    try {
      await fs.mkdir(staging, { mode: 0o700 });
      const url = `https://github.com/oven-sh/bun/releases/download/bun-v${descriptor.version}/${descriptor.archive.file}`;
      await downloadV2SupportArchive(url, archive, descriptor, (downloadedBytes, totalBytes) =>
        progress({
          phase: 'downloading',
          downloadedBytes,
          totalBytes,
          percent: Math.floor((downloadedBytes / totalBytes) * 100),
          detail: 'Downloading OpenCode V2 support...',
        })
      );
      await extractV2ExecutorArchive(archive, staging, descriptor, this.platformKey);
      await renamePathWithRetry(staging, path.join(directory, instance));
      published = true;
      await atomicWriteAsync(
        path.join(directory, 'installed.json'),
        JSON.stringify({
          schemaVersion: 1,
          archiveSha256: descriptor.archive.sha256,
          instance,
        }) + '\n',
        { mode: 0o600, directoryMode: 0o700, durability: 'strict', syncDirectory: true }
      );
      await this.capture();
    } catch (error) {
      // A complete publication may survive a later sync failure or concurrent repair. Observe it without restoring an older pointer.
      try {
        await this.capture();
        return;
      } catch {
        throw error;
      }
    } finally {
      // Only this operation's unpublished staging and download are temporary; active and previously published executor instances remain available.
      await fs.rm(archive, { force: true });
      if (!published) await fs.rm(staging, { recursive: true, force: true });
    }
  }
}
