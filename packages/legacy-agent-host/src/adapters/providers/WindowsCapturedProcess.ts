import { createWindowsPreallocationDiagnostic } from '../../owned-process/HostWindowsLaunchDiagnostic.js';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import { encodeLaunch } from '../../owned-process/codec.js';
import {
  createWindowsOwnedLaunchPort,
  verifyStagedBroker,
} from '../../owned-process/windowsBroker.js';
import { OwnedProcessFacade } from '../../owned-process/processFacade.js';
import { isCanonicalNativePath } from '../../owned-process/nativePath.js';
import {
  captureWindowsLauncher,
  capturedWindowsCommandLine,
  verifyCapturedWindowsLauncher,
} from '../../owned-process/capturedWindowsLauncher.js';

import type { NativeProcessProfile } from '../../composition/nativeProcessProfile.js';
import type { RetainedWindowsLaunchPort } from '../../owned-process/HostWindowsLaunch.js';
import type {
  OwnedLaunchPort,
  PendingOwnedProcess,
  PreparedOwnedProcess,
  ProcessOwner,
  ResolvedLaunchSpec,
} from '../../owned-process/contract.js';
import type { RegistrarBinding } from '../../process/registeredProcessContracts.js';
import type {
  WindowsRegisteredProcessPort,
  WindowsServiceIntent,
} from '../../owned-process/retainedServiceContracts.js';
import type { CapturedProcessLaunch } from './CapturedProcess.js';
import type { CapturedWindowsLauncher } from '../../owned-process/capturedWindowsLauncher.js';

/** Uses the original captured recipe; wrapper interpretation never bypasses broker custody. */
export function windowsLaunchSpec(
  profile: NativeProcessProfile,
  args: readonly string[],
  captured: CapturedWindowsLauncher = captureWindowsLauncher(profile)
): ResolvedLaunchSpec {
  const result = Object.freeze({
    executable: captured.executable.path,
    commandLine: capturedWindowsCommandLine(captured, args),
    cwd: profile.cwd,
    environment: Object.freeze(
      Object.entries(profile.environment).map(([key, value]) => `${key}=${value}`)
    ),
  });
  encodeLaunch(result); // Reject aliases/duplicate environment and bounded wire failures before allocation.
  return result;
}

interface Allocation {
  pending: PendingOwnedProcess;
  prepared?: PreparedOwnedProcess;
  child?: OwnedProcessFacade;
  installed: boolean;
  stopped: boolean;
  cleanup?: Promise<boolean>;
  cleanupResult?: boolean;
  attempts: number;
}

/** One custody owner. Prepared root capability, broker transport and SDK facade are distinct. */
export class WindowsCapturedProcess {
  private readonly allocations = new Set<Allocation>();
  private readonly incarnation = randomUUID();
  private readonly profile: NativeProcessProfile;
  private readonly launcher: CapturedWindowsLauncher;
  private readonly port: ReturnType<typeof createWindowsOwnedLaunchPort>;
  private readonly registeredProcesses: WindowsRegisteredProcessPort | undefined;
  private sealed = false;

  constructor(
    profile: NativeProcessProfile,
    private readonly current: () => boolean,
    private readonly verifyTarget: () => void,
    retainedPort?: OwnedLaunchPort &
      Partial<Pick<RetainedWindowsLaunchPort, 'registeredProcesses' | 'originalLauncher'>>
  ) {
    this.profile = structuredClone(profile);
    this.launcher = retainedPort?.originalLauncher
      ? retainedPort.originalLauncher(this.profile)
      : captureWindowsLauncher(this.profile);
    // The captured launcher files include this exact executable revision. Its fresh file check at
    // every boundary is the physical executable check of this Windows path (see verifySelection).
    if (
      this.launcher.original.path !== this.profile.executable.path ||
      this.launcher.original.sha256 !== this.profile.executable.sha256
    )
      throw new Error('Windows native custody unavailable');
    this.registeredProcesses = retainedPort?.registeredProcesses;
    if (this.profile.windowsBroker?.capability && !retainedPort)
      throw new Error('Scoped Windows custody requires the original Main owner');
    this.verifyBroker();
    this.port = retainedPort ?? createWindowsOwnedLaunchPort(this.profile.windowsBroker!.path);
  }

  private verifyBroker(): void {
    const broker = this.profile.windowsBroker;
    if (
      process.platform !== 'win32' ||
      !broker ||
      broker.arch !== process.arch ||
      broker.protocol !== 1 ||
      !isCanonicalNativePath(`win32-${process.arch}`, broker.path)
    )
      throw new Error('Windows native custody unavailable');
    const before = lstatSync(broker.path, { bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1n ||
      before.size > 16n * 1024n * 1024n ||
      realpathSync(broker.path) !== broker.path
    )
      throw new Error('Windows native custody unavailable');
    // The staged-artifact check reads and hashes the image once inside this lstat bracket; its
    // digest of those exact bytes is also the captured broker identity.
    if (verifyStagedBroker(broker.path, broker.arch, broker.capability ?? 'whole-job-v1') !== broker.sha256)
      throw new Error('Windows native custody unavailable');
    const after = lstatSync(broker.path, { bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs
    )
      throw new Error('Windows native custody unavailable');
  }

  private assertCurrent(): void {
    if (this.sealed || !this.current()) throw new Error('Native launch unavailable');
  }

  /** verifyTarget covers the remaining target state; the launcher files cover the executable. */
  private verifySelection(): void {
    this.verifyTarget();
    verifyCapturedWindowsLauncher(this.launcher);
  }

  launch(request: CapturedProcessLaunch): OwnedProcessFacade {
    const observe = createWindowsPreallocationDiagnostic();
    observe('admitted');
    this.assertCurrent();
    if (request.command !== this.profile.executable.path || request.cwd !== this.profile.cwd)
      throw new Error('Native launch unavailable');
    this.verifyBroker();
    observe('broker-verified');
    this.verifySelection();
    observe('target-verified');
    const spec = windowsLaunchSpec(this.profile, request.args, this.launcher);
    observe('spec-created');
    const owner: ProcessOwner = Object.freeze({
      teamIncarnation: this.incarnation,
      runId: this.incarnation,
      laneId: 'provider-native',
      processGeneration: randomUUID(),
    });
    const allocation: Allocation = {
      pending: this.port.allocate(owner),
      installed: false,
      stopped: false,
      attempts: 0,
    };
    this.allocations.add(allocation); // Retain original pending cleanup authority before any async work.
    observe('allocated');
    const child = new OwnedProcessFacade({
      owner,
      current: () => !this.sealed && this.current(),
      prepare: async () => {
        observe('prepare-entered');
        this.assertCurrent();
        this.verifyBroker();
        this.verifySelection();
        observe('prepare-verified');
        const preparation = await this.port.prepare(allocation.pending, spec);
        observe('process-prepared');
        if (preparation.kind === 'prepared') allocation.prepared = preparation.process;
        return preparation;
      },
      installOwner: async (prepared) => {
        this.assertCurrent();
        this.verifyBroker();
        this.verifySelection();
        if (allocation.prepared !== prepared || allocation.installed)
          throw new Error('Native root authority unavailable');
        // The original capability and its observers are installed while the root is
        // suspended. No numeric PID is adopted and the legacy Darwin source is not called.
        allocation.installed = true;
        observe('owner-installed');
      },
      requestStop: () => {
        void this.stop(allocation);
        return true;
      },
      ...(request.signal ? { signal: request.signal } : {}),
    });
    allocation.child = child;
    child.stderr.on('data', () => {}); // Diagnostics are private, consumed without retaining credentials.
    return child;
  }

  /** Called under the Team fence after its captured source guard; no Runtime lookup or native IO. */
  prepareRegisteredProcess(pid: number, registrar: RegistrarBinding): WindowsServiceIntent {
    if (
      this.sealed ||
      this.profile.windowsBroker?.capability !== 'service-scopes-v1' ||
      !this.registeredProcesses
    )
      throw new Error('process:hold');
    this.verifyBroker();
    this.verifySelection();
    const roots = [...this.allocations].filter(
      (value) =>
        value.installed &&
        value.prepared &&
        !value.stopped &&
        !value.cleanup &&
        value.child?.exitCode === null
    );
    if (roots.length !== 1) throw new Error('process:hold');
    // The private port requires the original resume ACK and its Team-only capture guard.
    return this.registeredProcesses.prepareCapture(roots[0]!.pending, pid, registrar);
  }

  seal(): void {
    this.sealed = true;
  }

  isRunning(): boolean {
    return [...this.allocations].some((value) => !value.stopped && value.child?.exitCode === null);
  }

  observeStopped(): boolean {
    return [...this.allocations].every((value) => value.stopped);
  }

  async confirmStopped(): Promise<boolean> {
    this.seal();
    const results = await Promise.all(
      [...this.allocations].map((allocation) => {
        // A later explicit close may reconcile fresh native accounting on the same
        // retained capability. Concurrent close/kill still shares one attempt.
        if (allocation.cleanupResult === false && allocation.attempts < 4) {
          delete allocation.cleanup;
          delete allocation.cleanupResult;
        }
        return this.stop(allocation);
      })
    );
    return results.every(Boolean);
  }

  private stop(allocation: Allocation): Promise<boolean> {
    if (allocation.stopped) return Promise.resolve(true);
    if (allocation.cleanup) return allocation.cleanup;
    allocation.attempts++;
    allocation.cleanup = (async () => {
      try {
        const outcome = await allocation.pending.stop({
          expectedOwner: allocation.pending.owner,
          attemptId: `provider-close-${allocation.attempts}`,
          mode: 'force',
          deadlineMs: performance.now() + 10000,
        });
        if (outcome.kind !== 'confirmed') return false;
        // Drain is separately bounded. An incomplete tail is never root/tree proof;
        // only the genuine Stop receipt and full release ACK/exit settle custody.
        await allocation.pending.drain(performance.now() + 3000);
        await allocation.pending.release(outcome.receipt, 'job-membership');
        allocation.stopped = true;
        return true;
      } catch {
        return false;
      }
    })().then((result) => {
      allocation.cleanupResult = result;
      return result;
    });
    return allocation.cleanup;
  }
}
