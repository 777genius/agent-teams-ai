import type { PreparedRuntimeTransport } from '../management/runtimeTransport.js';
import {
  observeManagementNamespace,
  readLegacyManagementTarget,
} from '../management/readLegacyManagementTarget.js';
import { realpathSync, statSync } from 'node:fs';
import { z } from 'zod';

import { CodexManagementHost } from '../adapters/providers/CodexManagementHost.js';
import { CodexLoginConversation } from '../adapters/providers/CodexLoginConversation.js';
import { assertManagementTarget, ManagementCommandError } from '../management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { codexManagementProfileSchema } from '../management/profile.js';

import type { CodexManagementProfile } from '../management/profile.js';
import type { CodexMetadataSnapshot } from '../management/contracts.js';
import type { ManagementTarget } from '../management/commandRecords.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { PreparedManagementTargets } from '../management/PreparedManagementTargets.js';
import type { ModelProbeInput, NativeModelProbe } from '../management/ModelProbeOwner.js';
import type { OAuthNativeConversation } from '../management/OAuthOperationOwner.js';
import type { CapturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';

type QueuedMetadataRead = {
  target: ManagementTarget;
  createProcess: CapturedNativeProcessFactory | undefined;
  includeModels: boolean;
  includeRateLimits: boolean;
  result: Promise<CodexMetadataSnapshot>;
  waiters: number;
};

/** Selected finite Codex account operations, separate from OAuth and conversation owners. */
export class CodexManagementCoordinator {
  private readonly profiles: Map<string, CodexManagementProfile>;
  private readonly live = new Set<CodexManagementHost | CodexLoginConversation>();
  private readonly running = new Map<string, Promise<unknown>>();
  private sealed = false;
  private readonly held = new Set<string>();
  private readonly queued = new Map<string, number>();
  private readonly queuedReads = new Map<string, QueuedMetadataRead>();

  constructor(
    profiles: CodexManagementProfile[],
    private readonly assertWriter: () => void,
    private readonly targets: PreparedManagementTargets,
    private readonly createProcess?: CapturedNativeProcessFactory
  ) {
    this.profiles = new Map(
      structuredClone(profiles).map((profile) => [profile.profileId, profile])
    );
  }

  has(profileId: string): boolean {
    return this.profiles.has(profileId);
  }

  /** Trusted operation capture; the existing profile map remains the sole selector. */
  selectedProfile(profileId: string, configRevision: string): Readonly<CodexManagementProfile> {
    return this.select(profileId, configRevision);
  }

  prepareLogin(
    input: {
      profileId: string;
      configRevision: string;
      providerId: string;
      methodIndex: number;
    },
    createProcess = this.createProcess
  ): OAuthNativeConversation {
    const profile = this.select(input.profileId, input.configRevision);
    if (input.providerId !== 'codex' || ![0, 1].includes(input.methodIndex))
      throw new ManagementCommandError('invalid');
    const target = this.target(input.profileId, input.configRevision);
    if (this.held.has(target.resourceId)) throw new ManagementCommandError('held');
    const conversation = new CodexLoginConversation(
      profile,
      input.methodIndex === 0 ? 'chatgpt' : 'chatgptDeviceCode',
      () => {
        try {
          assertManagementTarget(target, this.target(input.profileId, input.configRevision));
          return !this.held.has(target.resourceId);
        } catch {
          return false;
        }
      },
      createProcess
    );
    this.live.add(conversation);
    const close = async () => {
      const clean = await conversation.close().catch(() => false);
      if (clean) this.live.delete(conversation);
      else this.held.add(target.resourceId);
      return clean;
    };
    return {
      timeoutMs: conversation.timeoutMs,
      nativeCompletion: conversation.nativeCompletion,
      get nativeRejectionConfirmed() {
        return conversation.nativeRejectionConfirmed;
      },
      authorize: (fields, signal) => conversation.authorize(fields, signal),
      complete: async (code, signal) => (await conversation.complete(code, signal)) && close(),
      close,
    };
  }

  /** Trusted immutable selections only; no caller-supplied executable/account RPC. */
  admitProbeProfile(raw: CodexManagementProfile): void {
    this.assertWriter();
    if (this.sealed) throw new ManagementCommandError('held');
    const profile = codexManagementProfileSchema.parse(raw);
    const previous = this.profiles.get(profile.profileId);
    if (previous && !managementValuesEqual(previous, profile))
      throw new ManagementCommandError('conflict');
    if (!previous) this.profiles.set(profile.profileId, structuredClone(profile));
  }

  prepareProbe(
    input: ModelProbeInput,
    isCurrent: () => boolean,
    createProcess = this.createProcess
  ): NativeModelProbe {
    const profile = this.select(input.profileId, input.configRevision);
    if (
      input.providerId !== 'codex' ||
      input.limits ||
      (input.effort !== undefined && input.effort !== profile.reasoningEffort) ||
      input.modelContext !== undefined ||
      input.modelId.length > 256 ||
      /[\0\r\n]/u.test(input.modelId)
    )
      throw new ManagementCommandError('invalid');
    const target = this.target(input.profileId, input.configRevision);
    const abort = new AbortController();
    let host: CodexManagementHost | undefined;
    let pending: Promise<boolean> | undefined;
    return {
      timeoutMs: profile.modelProbeTimeoutMs ?? 90000,
      run: (signal) => {
        const combined = AbortSignal.any([signal, abort.signal]);
        pending = this.enqueue(
          profile,
          async (captured) => {
            combined.throwIfAborted();
            if (!isCurrent()) throw new ManagementCommandError('held');
            host = captured;
            return captured.probe(input.modelId, combined, isCurrent);
          },
          target,
          createProcess
        );
        return pending;
      },
      close: async () => {
        abort.abort();
        const clean = host ? await host.close() : true;
        // A queued request must retire before its account fence may be reused.
        await pending?.catch(() => {});
        return clean;
      },
    };
  }

  private select(profileId: string, configRevision: string): CodexManagementProfile {
    this.assertWriter();
    const profile = this.profiles.get(profileId);
    if (this.sealed || !profile || profile.configRevision !== configRevision)
      throw new ManagementCommandError('invalid');
    return profile;
  }

  async prepareTarget(
    profile: CodexManagementProfile,
    assertOperation: () => void,
    runtimeTransport?: PreparedRuntimeTransport
  ): Promise<PreparedManagementTarget> {
    this.admitProbeProfile(profile);
    const selected = this.select(profile.profileId, profile.configRevision);
    return this.targets.prepare(
      selected,
      () => this.captureCoordinates(selected),
      () => {
        if (
          !managementValuesEqual(this.select(selected.profileId, selected.configRevision), selected)
        )
          throw new ManagementCommandError('conflict');
      },
      assertOperation,
      runtimeTransport
    );
  }

  async prepareSelection(profileId: string, configRevision: string, assertOperation: () => void) {
    return this.prepareTarget(this.select(profileId, configRevision), assertOperation);
  }

  observeSelection(profileId: string, configRevision: string, expected?: Readonly<CodexManagementProfile>) {
    const profile = this.select(profileId, configRevision);
    if (expected && !managementValuesEqual(profile, expected)) throw new ManagementCommandError('conflict');
    return observeManagementNamespace(
      profile,
      () => this.captureCoordinates(profile),
      () => {
        if (this.select(profileId, configRevision) !== profile)
          throw new ManagementCommandError('held');
      }
    );
  }

  target(profileId: string, configRevision: string, original?: ManagementTarget): ManagementTarget {
    const profile = this.select(profileId, configRevision);
    return original && original.selectionFingerprintKdf === undefined
      ? readLegacyManagementTarget(profile, this.captureCoordinates(profile), original, 'roots')
      : this.targets.current(profile).target;
  }

  private captureCoordinates(profile: CodexManagementProfile): {
    resourceId: string;
    directories: unknown;
  } {
    const roots = Object.fromEntries(
      ['cwd', 'HOME', 'CODEX_HOME'].map((key) => {
        const path = key === 'cwd' ? profile.cwd : profile.environment[key]!;
        if (realpathSync(path) !== path) throw new ManagementCommandError('held');
        const stat = statSync(path);
        if (!stat.isDirectory()) throw new ManagementCommandError('held');
        return [key, { path, dev: stat.dev, ino: stat.ino }];
      })
    );
    return {
      resourceId: managementDigest({ provider: 'codex', root: roots.CODEX_HOME }),
      directories: roots,
    };
  }

  async read(raw: unknown, createProcess = this.createProcess): Promise<CodexMetadataSnapshot> {
    const input = z
      .object({
        profileId: z.string().min(1).max(256),
        configRevision: z.string().min(1).max(256),
        includeModels: z.boolean().optional(),
        includeRateLimits: z.boolean().optional(),
      })
      .strict()
      .parse(raw);
    const profile = this.select(input.profileId, input.configRevision);
    await this.prepareTarget(profile, () => {
      this.select(profile.profileId, profile.configRevision);
    });
    const target = this.target(profile.profileId, profile.configRevision);
    const key = target.resourceId,
      includeModels = input.includeModels === true,
      includeRateLimits = input.includeRateLimits === true;
    let read = this.queuedReads.get(key);
    // Rejoin only the last identical read which has not started. In particular,
    // neither a different target nor a later credential/model operation may be crossed.
    if (
      !read ||
      read.createProcess !== createProcess ||
      !managementValuesEqual(read.target, target) ||
      read.includeModels !== includeModels ||
      read.includeRateLimits !== includeRateLimits
    ) {
      const result: Promise<CodexMetadataSnapshot> = this.enqueue(
        profile,
        (host) => {
          if (this.queuedReads.get(key)?.result === result) this.queuedReads.delete(key);
          return host.read(includeModels, includeRateLimits);
        },
        target,
        createProcess
      );
      read = { target, createProcess, includeModels, includeRateLimits, result, waiters: 0 };
      this.queuedReads.set(key, read);
    }
    if (read.waiters >= 8) throw new ManagementCommandError('held');
    read.waiters++;
    try {
      const value = await read.result;
      // Each caller retains its own captured target and only receives a fresh,
      // physically settled observation. No cache survives the queued operation.
      assertManagementTarget(target, this.target(profile.profileId, profile.configRevision));
      if (this.held.has(key)) throw new ManagementCommandError('held');
      return structuredClone(value);
    } finally {
      read.waiters--;
      if (this.queuedReads.get(key) === read) this.queuedReads.delete(key);
    }
  }

  async mutate(
    input: {
      profileId: string;
      configRevision: string;
      kind: 'credential.forget' | 'credential.refresh';
    },
    expected: ManagementTarget,
    createProcess = this.createProcess
  ): Promise<{ ok: boolean; settled: boolean }> {
    const profile = this.select(input.profileId, input.configRevision);
    try {
      return await this.enqueue(
        profile,
        async (host) => {
          let ok = false;
          try {
            ok = await host.mutate(input.kind);
          } catch {
            /* UNKNOWN is retained by the credential owner; never replay. */
          }
          return { ok, settled: await host.close() };
        },
        expected,
        createProcess
      );
    } catch {
      return { ok: false, settled: false };
    }
  }

  private async enqueue<T>(
    profile: CodexManagementProfile,
    action: (host: CodexManagementHost) => Promise<T>,
    expected = this.target(profile.profileId, profile.configRevision),
    createProcess = this.createProcess
  ): Promise<T> {
    const key = expected.resourceId;
    const count = this.queued.get(key) ?? 0;
    if (count >= 8 || this.held.has(key)) throw new ManagementCommandError('held');
    // Any newly admitted operation is a FIFO barrier for an earlier queued read.
    this.queuedReads.delete(key);
    this.queued.set(key, count + 1);
    const previous = this.running.get(key) ?? Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(() => this.runOnce(profile, expected, action, createProcess));
    this.running.set(key, pending);
    try {
      return await pending;
    } finally {
      const left = this.queued.get(key)! - 1;
      if (left) this.queued.set(key, left);
      else this.queued.delete(key);
      if (this.running.get(key) === pending) this.running.delete(key);
    }
  }

  private async runOnce<T>(
    profile: CodexManagementProfile,
    expected: ManagementTarget,
    action: (host: CodexManagementHost) => Promise<T>,
    createProcess: CapturedNativeProcessFactory | undefined
  ): Promise<T> {
    const assertBound = () => {
      assertManagementTarget(expected, this.target(profile.profileId, profile.configRevision));
      if (this.held.has(expected.resourceId)) throw new ManagementCommandError('held');
    };
    assertBound();
    const host = new CodexManagementHost(
      profile,
      () => {
        try {
          assertBound();
          return true;
        } catch {
          return false;
        }
      },
      createProcess
    );
    this.live.add(host);
    try {
      const result = await action(host);
      assertBound();
      return result;
    } finally {
      if (await host.close()) this.live.delete(host);
      else this.held.add(expected.resourceId);
    }
  }

  seal(): void {
    this.sealed = true;
    for (const host of this.live) void host.close().catch(() => {});
  }
  async close(): Promise<void> {
    this.seal();
    const closed = await Promise.allSettled([...this.live].map((host) => host.close()));
    if (closed.some((result) => result.status !== 'fulfilled' || result.value !== true))
      throw new ManagementCommandError('held');
  }
}
