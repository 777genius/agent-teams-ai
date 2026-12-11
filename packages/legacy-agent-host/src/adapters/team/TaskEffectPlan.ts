import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

import { TeamOwnerError } from '../../team/contracts.js';
import { digest, safeSegment } from '../../team/identity.js';
import { createTeamPolicy, isCallerFacingTaskRefusal } from './ControllerAdapter.js';
import { MAX_TASK_REJECTION_MESSAGE_LENGTH } from '../../team/commandProof.js';
import { TaskPolicyRejected, TaskPreparationCleanupUnconfirmed } from '../../team/ports.js';
import { prepareTaskClarificationAnswerNotification } from './TaskClarificationAnswerNotifier.js';
import { prepareTaskEditNotification } from './TaskEditNotifier.js';

import type { CommandReceipt } from '../../team/contracts.js';
import type { JsonValue } from '../../contracts.js';
import type {
  PreparedTaskMutation,
  ProvisionalTaskMutation,
  ProvisionalTaskResult,
  TaskBoardPolicy,
  TaskMutationPreparation,
  TaskMutationPort,
  TaskNotification,
  TeamStore,
} from '../../team/ports.js';

interface FileVersion {
  identity: string;
  hash: string;
}
interface SourceFile {
  version: FileVersion;
  bytes: string;
}
interface Write {
  path: string;
  before?: FileVersion;
  after: FileVersion;
  stage: string;
}
interface Plan extends PreparedTaskMutation {
  schemaVersion: 1;
  fingerprint: string;
  commandId: string;
  source: Record<string, FileVersion>;
  directories: Record<string, string>;
  writes: Write[];
  reviewFlowDefaults: { directory: string; directoryIdentity: string | null; version: FileVersion | null };
}

interface TaskCapture {
  receipt: string;
  work: string;
  source: Record<string, FileVersion>;
  target: Record<string, FileVersion>;
  sourceDirectories: Record<string, string>;
  workDirectories: Record<string, string>;
  defaults: Plan['reviewFlowDefaults'];
  workDefaults: FileVersion | null;
  changed: string[];
  outcome: ProvisionalTaskResult;
  lost: boolean;
  consumed: boolean;
  disposed: boolean;
}

const MAX_FILES = 10_000;
const MAX_BYTES = 64 * 1024 * 1024;

/**
 * Allowlist: only the controller's deliberate caller-facing refusal text. Every other failure
 * (Host faults, native IO, parser/type errors) stays opaque; a refusal that still mentions a
 * private root, in its given or real path form, is withheld too.
 */
export function taskRejectionMessage(
  error: unknown,
  privateRoots: readonly string[]
): string | undefined {
  if (!isCallerFacingTaskRefusal(error)) return undefined;
  const message = error.message.replace(/\s+/g, ' ').trim();
  const roots = privateRoots.flatMap((root) => {
    try {
      return [root, realpathSync(root)];
    } catch {
      return [root];
    }
  });
  if (!message || roots.some((root) => message.includes(root))) return undefined;
  return message.length <= MAX_TASK_REJECTION_MESSAGE_LENGTH
    ? message
    : `${message.slice(0, MAX_TASK_REJECTION_MESSAGE_LENGTH - 3)}...`;
}

/** Only the JSON closure used by the exposed Task commands, never host/runtime state. */
export class TaskEffectPlan implements TaskMutationPort {
  private readonly captures = new WeakMap<ProvisionalTaskMutation, TaskCapture>();
  readonly provisional: TaskMutationPreparation = Object.freeze<TaskMutationPreparation>({
    capture: (receipt, actor, apply) => this.capture(receipt, actor, apply),
    inspect: (receipt, capture) => structuredClone(this.assertCapture(receipt, capture).outcome),
    assertCurrent: (receipt, capture) => { this.assertCapture(receipt, capture); },
    commit: (receipt, capture, validate) => this.commitCapture(receipt, capture, validate),
    dispose: capture => this.disposeCapture(capture),
  });

  constructor(
    private readonly root: string,
    private readonly teamName: string,
    private readonly store: TeamStore,
    private readonly reviewFlowDefaultsDirectory = root
  ) {
    safeSegment(teamName);
    if (!isAbsolute(reviewFlowDefaultsDirectory) || reviewFlowDefaultsDirectory.includes('\0'))
      throw new TeamOwnerError('invalid');
  }

  private key(receipt: CommandReceipt): string {
    return `task-plans/${digest(receipt.commandId)}.json`;
  }

  private allowed(path: string): boolean {
    const task = `tasks/${this.teamName}/`;
    const team = `teams/${this.teamName}/`;
    const leaf = (name: string): boolean => /^[A-Za-z0-9_-]+\.json$/.test(name);
    if (path.startsWith(task)) return leaf(path.slice(task.length));
    if (!path.startsWith(team)) return false;
    const name = path.slice(team.length);
    return (
      ['config.json', 'members.meta.json', 'kanban-state.json', 'sentMessages.json'].includes(
        name
      ) ||
      (name.startsWith('inboxes/') && leaf(name.slice('inboxes/'.length)))
    );
  }

  private identity(path: string, directory = false): string | undefined {
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()))
        throw new TeamOwnerError('hold');
      return digest(
        directory
          ? [stat.dev, stat.ino, stat.birthtimeMs]
          : [stat.dev, stat.ino, stat.birthtimeMs, stat.mtimeMs, stat.size]
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private file(base: string, path: string): SourceFile | undefined {
    const absolute = join(base, path);
    const identity = this.identity(absolute);
    if (!identity) return undefined;
    const bytes = readFileSync(absolute, 'utf8');
    if (Buffer.byteLength(bytes) > MAX_BYTES || this.identity(absolute) !== identity)
      throw new TeamOwnerError('hold');
    return { bytes, version: { identity, hash: createHash('sha256').update(bytes).digest('hex') } };
  }

  private scan(base: string): Record<string, SourceFile> {
    const files: Record<string, SourceFile> = {};
    let bytes = 0;
    const collect = (relative: string, strict = false): void => {
      let entries;
      try {
        entries = readdirSync(join(base, relative), { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const path = `${relative}/${entry.name}`;
        if (!this.allowed(path)) {
          // Canonical scans every visible JSON task/inbox. Never silently prepare
          // against a smaller product closure when a foreign filename is present.
          if (strict && entry.name.endsWith('.json') && !entry.name.startsWith('.'))
            throw new TeamOwnerError('hold');
          continue;
        }
        if (!entry.isFile() || entry.isSymbolicLink()) throw new TeamOwnerError('hold');
        const file = this.file(base, path);
        if (!file) throw new TeamOwnerError('hold');
        files[path] = file;
        bytes += Buffer.byteLength(file.bytes);
        if (Object.keys(files).length > MAX_FILES || bytes > MAX_BYTES)
          throw new TeamOwnerError('hold');
      }
    };
    collect(`tasks/${this.teamName}`, true);
    collect(`teams/${this.teamName}`);
    collect(`teams/${this.teamName}/inboxes`, true);
    return files;
  }

  private readPlan(receipt: CommandReceipt): Plan | undefined {
    const plan = this.store.read<Plan>(this.key(receipt));
    if (!plan) return undefined;
    if (
      plan.schemaVersion !== 1 ||
      plan.commandId !== receipt.commandId ||
      plan.fingerprint !== receipt.fingerprint ||
      plan.reviewFlowDefaults?.directory !== this.reviewFlowDefaultsDirectory ||
      !Array.isArray(plan.writes) ||
      plan.writes.length > MAX_FILES
    )
      throw new TeamOwnerError('hold');
    for (const write of plan.writes) {
      if (
        !this.allowed(write.path) ||
        dirname(write.stage) !== dirname(write.path) ||
        !write.stage.endsWith(
          `.host-task-${digest(receipt.commandId)}-${plan.writes.indexOf(write)}.stage`
        )
      )
        throw new TeamOwnerError('hold');
    }
    return plan;
  }

  load(receipt: CommandReceipt): PreparedTaskMutation | undefined {
    return this.readPlan(receipt);
  }

  prepare(
    receipt: CommandReceipt,
    actor: string,
    apply: (board: TaskBoardPolicy) => JsonValue,
    validateNotifications?: (notifications: readonly TaskNotification[]) => void
  ): PreparedTaskMutation {
    const previous = this.readPlan(receipt);
    if (previous) return previous;
    const capture = this.capture(receipt, actor, apply);
    try { return this.commitCapture(receipt, capture, validateNotifications); }
    finally { this.disposeCapture(capture); }
  }

  private versions(files: Record<string, SourceFile>): Record<string, FileVersion> {
    return Object.fromEntries(Object.entries(files).map(([path, file]) => [path, file.version]));
  }

  private directories(base: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const path of ['', 'teams', `teams/${this.teamName}`, `teams/${this.teamName}/inboxes`,
      'tasks', `tasks/${this.teamName}`]) {
      const identity = this.identity(join(base, path), true);
      if (identity) result[path] = identity;
    }
    return result;
  }

  private receiptIdentity(receipt: CommandReceipt): string {
    // Only the existing owner's phase transition can change before consuming this private plan.
    const { phase: _phase, ...original } = receipt;
    return digest(original);
  }

  private capture(receipt: CommandReceipt, actor: string,
    apply: (board: TaskBoardPolicy) => JsonValue): ProvisionalTaskMutation {
    if (this.readPlan(receipt)) throw new TeamOwnerError('hold');
    const source = this.scan(this.root), sourceDirectories = this.directories(this.root);
    const defaults = this.file(this.reviewFlowDefaultsDirectory, 'review-flow-defaults.json');
    const defaultsSource: Plan['reviewFlowDefaults'] = {
      directory: this.reviewFlowDefaultsDirectory,
      directoryIdentity: this.identity(this.reviewFlowDefaultsDirectory, true) ?? null,
      version: defaults?.version ?? null,
    };
    const work = join(this.root, 'teams', this.teamName, '.host-owner', 'task-work', randomUUID());
    let workIdentity: string | undefined;
    try {
      mkdirSync(work, { recursive: true });
      workIdentity = this.identity(work, true);
      for (const [path, file] of Object.entries(source)) {
        mkdirSync(dirname(join(work, path)), { recursive: true });
        writeFileSync(join(work, path), file.bytes, { flag: 'wx' });
      }
      if (defaults) writeFileSync(join(work, 'review-flow-defaults.json'), defaults.bytes, { flag: 'wx' });
      const board = createTeamPolicy(work, this.teamName).taskBoard(actor);
      let result: JsonValue | undefined, rejected = false, message: string | undefined;
      try {
        if (receipt.command.operation !== 'task.board.review-flow') board.getKanbanState({ strict: true });
        result = apply(board);
        prepareTaskEditNotification(work, this.teamName, receipt, actor, result, this.reviewFlowDefaultsDirectory);
        prepareTaskClarificationAnswerNotification(work, this.teamName, receipt, actor, result, this.reviewFlowDefaultsDirectory);
        board.getKanbanState({ strict: true });
      } catch (error) {
        rejected = true;
        message = taskRejectionMessage(error, [this.root, this.reviewFlowDefaultsDirectory]);
      }
      const target = this.scan(work);
      let outcome: ProvisionalTaskResult = { rejected: true, ...(message ? { message } : {}) };
      if (!rejected) {
        if (result === undefined) throw new TeamOwnerError('hold');
        const taskId = receipt.command.operation === 'task.create' ? receipt.effects.taskId
          : receipt.command.operation === 'message.send' ||
            receipt.command.operation === 'task.board.order' || receipt.command.operation === 'task.board.review-flow'
            ? '' : receipt.command.payload.taskId;
        const taskHash = digest(receipt.command.operation === 'task.board.order' ||
          receipt.command.operation === 'task.board.review-flow' ? board.getKanbanState() : board.getTask(taskId));
        const notifications = this.notifications(source, target, !!receipt.goal);
        for (const path of Object.keys(source)) if (!target[path]) throw new TeamOwnerError('hold');
        let reassignedTaskId: string | undefined;
        if (receipt.goal && receipt.command.operation === 'task.assign') {
          const task = board.getTask(receipt.command.payload.taskId);
          const before = source[`tasks/${this.teamName}/${safeSegment(task.id)}.json`];
          if (!before) throw new TeamOwnerError('hold');
          const original = JSON.parse(before.bytes) as { owner?: unknown };
          const owner = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
          if (owner(original.owner) !== owner(task.owner)) reassignedTaskId = task.id;
        }
        outcome = { rejected: false, mutation: { result, taskHash, ...notifications,
          ...(reassignedTaskId ? { reassignedTaskId } : {}) } };
      }
      const capture = Object.freeze({}) as ProvisionalTaskMutation;
      const state: TaskCapture = {
        receipt: this.receiptIdentity(receipt), work,
        source: this.versions(source), target: this.versions(target), sourceDirectories,
        workDirectories: this.directories(work), defaults: defaultsSource,
        workDefaults: this.file(work, 'review-flow-defaults.json')?.version ?? null,
        changed: Object.keys(target).filter(path => source[path]?.bytes !== target[path]!.bytes)
          .sort((a, b) => Number(b.startsWith('tasks/')) - Number(a.startsWith('tasks/')) || a.localeCompare(b)),
        outcome: structuredClone(outcome), lost: false, consumed: false, disposed: false,
      };
      if (!workIdentity || state.workDirectories[''] !== workIdentity) throw new TeamOwnerError('hold');
      this.captures.set(capture, state);
      this.assertCapture(receipt, capture);
      return capture;
    } catch (error) {
      try {
        const current = this.identity(work, true);
        if (current !== workIdentity) throw new TeamOwnerError('hold');
        if (workIdentity) {
          rmSync(work, { recursive: true, force: true });
          if (this.identity(work, true) !== undefined) throw new TeamOwnerError('hold');
        }
      } catch { throw new TaskPreparationCleanupUnconfirmed(); }
      throw error;
    }
  }

  private assertCapture(receipt: CommandReceipt, capture: ProvisionalTaskMutation): TaskCapture {
    const state = this.captures.get(capture);
    if (!state || state.lost || state.consumed || state.disposed ||
        state.receipt !== this.receiptIdentity(receipt)) throw new TeamOwnerError('hold');
    this.checkCapture(receipt, state);
    return state;
  }

  private checkCapture(receipt: CommandReceipt, state: TaskCapture): void {
    try {
      this.checkDefaults(state.defaults);
      if (state.receipt !== this.receiptIdentity(receipt) ||
          digest(this.directories(this.root)) !== digest(state.sourceDirectories) ||
          digest(this.versions(this.scan(this.root))) !== digest(state.source) ||
          digest(this.directories(state.work)) !== digest(state.workDirectories) ||
          digest(this.versions(this.scan(state.work))) !== digest(state.target) ||
          digest(this.file(state.work, 'review-flow-defaults.json')?.version ?? null) !== digest(state.workDefaults))
        throw new TeamOwnerError('hold');
    } catch (error) { state.lost = true; throw error; }
  }

  private commitCapture(receipt: CommandReceipt, capture: ProvisionalTaskMutation,
    validateNotifications?: (notifications: readonly TaskNotification[]) => void): PreparedTaskMutation {
    const state = this.assertCapture(receipt, capture);
    if (this.readPlan(receipt)) throw new TeamOwnerError('hold');
    state.consumed = true;
    if (state.outcome.rejected) throw new TaskPolicyRejected(state.outcome.message);
    try {
      const mutation = structuredClone(state.outcome.mutation);
      validateNotifications?.(structuredClone(mutation.notifications));
      this.checkCapture(receipt, state);
      if (this.readPlan(receipt)) throw new TeamOwnerError('hold');
      const writes: Write[] = [];
      // The complete durable plan still precedes publication of any product file.
      for (const path of state.changed) {
        const target = this.file(state.work, path);
        if (!target || digest(target.version) !== digest(state.target[path])) throw new TeamOwnerError('hold');
        mkdirSync(dirname(join(this.root, path)), { recursive: true });
        const stage = `${dirname(path)}/.host-task-${digest(receipt.commandId)}-${writes.length}.stage`;
        rmSync(join(this.root, stage), { force: true });
        writeFileSync(join(this.root, stage), target.bytes, { flag: 'wx', flush: true });
        const staged = this.file(this.root, stage);
        if (!staged) throw new TeamOwnerError('hold');
        writes.push({ path, ...(state.source[path] ? { before: state.source[path] } : {}),
          after: staged.version, stage });
      }
      const plan: Plan = { schemaVersion: 1, fingerprint: receipt.fingerprint,
        commandId: receipt.commandId, ...mutation, writes, directories: this.directories(this.root),
        reviewFlowDefaults: state.defaults, source: state.source };
      this.store.write(this.key(receipt), plan);
      return plan;
    } catch (error) { state.lost = true; throw error; }
  }

  private disposeCapture(capture: ProvisionalTaskMutation): void {
    const state = this.captures.get(capture);
    if (!state) throw new TeamOwnerError('hold');
    if (state.disposed) return;
    if (this.identity(state.work, true) !== state.workDirectories['']) throw new TeamOwnerError('hold');
    rmSync(state.work, { recursive: true, force: true });
    if (this.identity(state.work, true) !== undefined) throw new TeamOwnerError('hold');
    state.disposed = true;
    state.source = {};
    state.target = {};
    state.sourceDirectories = {};
    state.workDirectories = {};
    state.changed = [];
    state.outcome = { rejected: true };
  }

  private notifications(
    source: Record<string, SourceFile>,
    target: Record<string, SourceFile>,
    requireTask: boolean
  ): Pick<Plan, 'notifications' | 'removedMessageIds'> {
    const notifications: Plan['notifications'] = [];
    const removedMessageIds: string[] = [];
    for (const [path, file] of Object.entries(target)) {
      if (!path.startsWith(`teams/${this.teamName}/inboxes/`)) continue;
      const before: unknown = JSON.parse(source[path]?.bytes ?? '[]');
      const after: unknown = JSON.parse(file.bytes);
      if (!Array.isArray(before) || !Array.isArray(after)) throw new TeamOwnerError('hold');
      const ids = new Set(before.map((row: Record<string, unknown>) => row.messageId));
      for (const row of after as Record<string, unknown>[]) {
        if (ids.has(row.messageId)) continue;
        if (
          row.source !== 'system_notification' ||
          typeof row.messageId !== 'string' ||
          typeof row.text !== 'string'
        )
          throw new TeamOwnerError('hold');
        const primary = Array.isArray(row.taskRefs) ? row.taskRefs[0] as unknown : undefined;
        let taskId: string | undefined;
        if (primary && typeof primary === 'object' && !Array.isArray(primary) &&
            'taskId' in primary && typeof primary.taskId === 'string' &&
            'teamName' in primary && primary.teamName === this.teamName) {
          const task = target[`tasks/${this.teamName}/${safeSegment(primary.taskId)}.json`];
          if (task && (JSON.parse(task.bytes) as { id?: unknown }).id === primary.taskId) taskId = primary.taskId;
        }
        if (requireTask && !taskId) throw new TeamOwnerError('hold');
        notifications.push({
          member: path.slice(path.lastIndexOf('/') + 1, -5),
          messageId: row.messageId,
          content: row.text,
          ...(taskId ? { taskId } : {}),
        });
      }
      const remaining = new Set(after.map((row: Record<string, unknown>) => row.messageId));
      for (const row of before as Record<string, unknown>[])
        if (!remaining.has(row.messageId) && typeof row.messageId === 'string')
          removedMessageIds.push(row.messageId);
    }
    return { notifications, removedMessageIds };
  }

  validate(receipt: CommandReceipt): void {
    const plan = this.readPlan(receipt);
    if (!plan) throw new TeamOwnerError('hold');
    this.check(plan);
  }

  private check(plan: Plan): void {
    this.checkDefaults(plan.reviewFlowDefaults);
    for (const [path, identity] of Object.entries(plan.directories))
      if (this.identity(join(this.root, path), true) !== identity) throw new TeamOwnerError('hold');
    const current = this.scan(this.root);
    const expected = new Set([
      ...Object.keys(plan.source),
      ...plan.writes.map((write) => write.path),
    ]);
    if (Object.keys(current).some((path) => !expected.has(path))) throw new TeamOwnerError('hold');
    for (const path of expected) {
      const write = plan.writes.find((effect) => effect.path === path);
      const version = current[path]?.version;
      const before = write?.before ?? plan.source[path];
      if (write && digest(version ?? null) === digest(write.after)) continue;
      if (digest(version ?? null) !== digest(before ?? null)) throw new TeamOwnerError('hold');
      if (
        write &&
        digest(this.file(this.root, write.stage)?.version ?? null) !== digest(write.after)
      )
        throw new TeamOwnerError('hold');
    }
  }

  private checkDefaults(source: Plan['reviewFlowDefaults']): void {
    if (source.directory !== this.reviewFlowDefaultsDirectory ||
        source.directoryIdentity !== (this.identity(source.directory, true) ?? null) ||
        digest(source.version) !== digest(this.file(source.directory, 'review-flow-defaults.json')?.version ?? null))
      throw new TeamOwnerError('hold');
  }

  publish(receipt: CommandReceipt): void {
    const plan = this.readPlan(receipt);
    if (!plan) throw new TeamOwnerError('hold');
    this.check(plan);
    for (let index = 0; index < plan.writes.length; index++) {
      this.check(plan);
      const write = plan.writes[index]!;
      if (digest(this.file(this.root, write.path)?.version ?? null) === digest(write.after))
        continue;
      renameSync(join(this.root, write.stage), join(this.root, write.path));
      this.afterPublish(index, write.path);
    }
    this.check(plan);
  }

  /** Fault boundary for filesystem integration tests; production has no alternate publisher. */
  protected afterPublish(_index: number, _path: string): void {
    /* publication is synchronous */
  }
}
