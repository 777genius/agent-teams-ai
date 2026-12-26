import { settledRuntimeAdmission } from './settledRuntimeAdmission.js';
import { listProductCommandReceipts, readProductCommand } from './commandEntries.js';
import { TeamOwnerError } from './contracts.js';
import { TaskPolicyRejected } from './ports.js';
import { isUserTaskStartIntent } from './taskStartIntent.js';
import { capturedBinding, classifyProof, deliveryIdentity, memberBinding } from './DeliveryRecovery.js';
import { deliveryFingerprint } from '../runtime/identity.js';
import { digest, effectId } from './identity.js';
import { safeSegment } from './identity.js';
import type { TaskStartCause } from './TaskStartCause.js';
import type { GoalTaskInputCause } from './lookupEvidenceCause.js';

import type { JsonValue } from '../contracts.js';
import type {
  CommandReceipt,
  DeliveryAdmission,
  DeliveryIntent,
  ImmutableDelivery,
  TeamMember,
  TeamRuntimeDeliveryPort,
} from './contracts.js';
import type {
  PreparedTaskMutation,
  TaskBoardPolicy,
  TaskMutationPort,
  TeamInputPreparation,
  TeamInputPreflight,
  TaskNotification,
  TeamStore,
} from './ports.js';

interface Retraction {
  intent: DeliveryIntent;
  cause?: 'goal-reassignment';
  proof?: DeliveryAdmission;
  /** Captured from the official Runtime fingerprint function when the proof is checked. */
  fingerprint?: string;
}
interface Obligations {
  fingerprint: string;
  deliveries: DeliveryIntent[];
  retractions: Retraction[];
}

export interface CapturedTaskPreparation {
  readonly inputs: readonly Parameters<TeamInputPreparation>[0][];
  assertCurrent(): void;
  consume(receipt: CommandReceipt): PreparedTaskMutation;
  dispose(): void;
}

/** Continuation of one canonical Task decision; no policy or notification is invoked on replay. */
export class TaskRecovery {
  private running: Promise<{ commandId: string; outcome: 'completed' | 'held' }[]> | undefined;

  constructor(
    private readonly store: TeamStore,
    private readonly mutations: TaskMutationPort,
    private readonly current: (receipt: CommandReceipt) => boolean,
    private readonly finish: (receipt: CommandReceipt) => void | Promise<CommandReceipt>,
    private readonly inputPreflight: TeamInputPreflight,
    private readonly hasSelectedPreparation = false
  ) {}

  private key(receipt: CommandReceipt): string {
    return `task-obligations/${digest(receipt.commandId)}.json`;
  }

  private obligations(receipt: CommandReceipt): Obligations | undefined {
    const value = this.store.read<Obligations>(this.key(receipt));
    if (value && value.fingerprint !== receipt.fingerprint) throw new TeamOwnerError('hold');
    return value;
  }

  hasPlan(receipt: CommandReceipt): boolean {
    return !!this.mutations.load(receipt);
  }

  /** The Team fence has already captured real write authority and this prospective receipt. */
  capture(receipt: CommandReceipt, actor: string,
    apply: (board: TaskBoardPolicy) => JsonValue): CapturedTaskPreparation {
    const original = structuredClone(receipt), saved = this.mutations.load(original);
    const plan = saved && structuredClone(saved), capability = this.mutations.provisional;
    if (!plan && !capability) throw new TeamOwnerError('hold');
    const obligations = structuredClone(this.obligations(original) ?? null);
    const provisional = plan ? undefined : capability!.capture(original, actor, apply);
    let lost = false, consumed = false;
    let observed: { intents: DeliveryIntent[]; outbox: (DeliveryIntent | null)[] } | undefined;
    const assertPlan = () => {
      if (lost || consumed) throw new TeamOwnerError('hold');
      try {
        if (plan) {
          if (digest(this.mutations.load(original) ?? null) !== digest(plan)) throw new TeamOwnerError('hold');
          this.mutations.validate(original);
        } else capability!.assertCurrent(original, provisional!);
        if (digest(this.obligations(original) ?? null) !== digest(obligations)) throw new TeamOwnerError('hold');
        for (const [index, intent] of (observed?.intents ?? []).entries())
          if (digest(this.store.read(`outbox/${intent.deliveryId}.json`) ?? null) !== digest(observed!.outbox[index]))
            throw new TeamOwnerError('hold');
      } catch (error) { lost = true; throw error; }
    };
    const inputs = () => {
      assertPlan();
      if (!observed) {
        const result = plan ? { rejected: false as const, mutation: plan }
          : capability!.inspect(original, provisional!);
        const intents = result.rejected ? [] : this.notificationDeliveries(original, result.mutation.notifications);
        const outbox = intents.map(intent => {
          const old = this.store.read<DeliveryIntent>(`outbox/${intent.deliveryId}.json`);
          if (old && digest(deliveryIdentity(old)) !== digest(deliveryIdentity(intent))) throw new TeamOwnerError('hold');
          return structuredClone(old ?? null);
        });
        observed = { intents, outbox };
      }
      return observed.intents.flatMap((intent, index) => observed!.outbox[index] ? []
        : [{ binding: structuredClone(intent.binding), content: intent.content }]);
    };
    return Object.freeze<CapturedTaskPreparation>({
      get inputs() { return inputs(); },
      assertCurrent: assertPlan,
      consume: current => {
        const { phase: _before, ...before } = original, { phase: _after, ...after } = current;
        if (digest(before) !== digest(after)) throw new TeamOwnerError('hold');
        assertPlan();
        consumed = true;
        return plan ?? capability!.commit(current, provisional!,
          notifications => this.preflightNotifications(current, notifications, true));
      },
      dispose: () => { if (provisional) capability!.dispose(provisional); },
    });
  }

  private notificationDeliveries(receipt: CommandReceipt, notifications: readonly TaskNotification[]): DeliveryIntent[] {
    if (receipt.authorityRevision === undefined || !receipt.taskRecipients) throw new TeamOwnerError('hold');
    return notifications.flatMap(notification => {
      const member = receipt.taskRecipients!.find(entry => entry.name === notification.member);
      if (!member?.delivery) return [];
      const deliveryId = effectId('task-notification', receipt.binding.backendId, receipt.binding.teamId,
        receipt.commandId, notification.messageId);
      return [{ schemaVersion: 1 as const, binding: structuredClone(member.delivery), commandId: receipt.commandId,
        principalId: receipt.principalId, messageId: notification.messageId, deliveryId, inputId: deliveryId,
        content: notification.content, authorityRevision: receipt.authorityRevision!, phase: 'pending' as const }];
    });
  }

  private preflightNotifications(
    receipt: CommandReceipt, notifications: readonly TaskNotification[], fresh = false
  ): void {
    for (const intent of this.notificationDeliveries(receipt, notifications)) {
      const old = this.hasSelectedPreparation && !fresh &&
        this.store.read<DeliveryIntent>(`outbox/${intent.deliveryId}.json`);
      if (old) {
        if (digest(deliveryIdentity(old)) !== digest(deliveryIdentity(intent))) throw new TeamOwnerError('hold');
        continue;
      }
      if (!this.inputPreflight({ binding: intent.binding, content: intent.content })) {
        if (fresh) throw new TaskPolicyRejected();
        throw new TeamOwnerError('hold');
      }
    }
  }

  private validatePlan(receipt: CommandReceipt): void {
    const plan = this.mutations.load(receipt);
    if (!plan) return;
    this.mutations.validate(receipt);
    // Legacy synchronous owners retain their original preflight brackets. Prepared owners
    // can retract saved inputs without credentials, then preflight new inputs at finish.
    if (!this.hasSelectedPreparation) this.preflightNotifications(receipt, plan.notifications);
  }

  commit(
    receipt: CommandReceipt,
    actor: string,
    members: TeamMember[],
    apply: (board: TaskBoardPolicy) => JsonValue,
    captured?: CapturedTaskPreparation
  ): PreparedTaskMutation {
    if (!this.current(receipt)) throw new TeamOwnerError('hold');
    const plan = captured ? captured.consume(receipt) :
      this.mutations.load(receipt) ?? this.mutations.prepare(receipt, actor, apply,
        (notifications) => this.preflightNotifications(receipt, notifications, true));
    this.preflightNotifications(receipt, plan.notifications);
    let obligations = this.obligations(receipt);
    if (!obligations) {
      obligations = {
        fingerprint: receipt.fingerprint,
        deliveries: this.notificationDeliveries(receipt, plan.notifications),
        retractions: this.store
          .list<DeliveryIntent>('outbox')
          .filter((intent) => plan.removedMessageIds.includes(intent.messageId))
          .map((intent) => ({ intent })),
      };
      if (receipt.goal && receipt.command.operation === 'task.assign' && plan.reassignedTaskId) {
        for (const intent of this.goalReassignmentInputs(receipt, plan.reassignedTaskId)) {
          const prior = obligations.retractions.find(row => row.intent.inputId === intent.inputId);
          if (prior) prior.cause = 'goal-reassignment';
          else obligations.retractions.push({ intent, cause: 'goal-reassignment' });
        }
      }
      this.store.write(this.key(receipt), obligations);
    }
    // A cancellation proof must be durable before any product file is published.
    if (obligations.retractions.some((entry) => !this.provenRetraction(entry)))
      throw new TeamOwnerError('hold');
    for (const intent of obligations.deliveries) {
      const member = members.find((entry) => entry.memberId === intent.binding.memberId);
      if (!member?.delivery || digest(member.delivery) !== digest(intent.binding))
        throw new TeamOwnerError('hold');
    }
    for (const { intent, proof } of obligations.retractions) {
      const prior = this.store.read<DeliveryIntent>(`outbox/${intent.deliveryId}.json`);
      if (
        !prior ||
        !proof?.receipt ||
        digest(deliveryIdentity(prior)) !== digest(deliveryIdentity(intent))
      )
        throw new TeamOwnerError('hold');
      this.store.write(`outbox/${prior.deliveryId}.json`, {
        ...prior,
        phase: proof.outcome === 'not_admitted' ? 'not_admitted' : 'admitted',
        runtimeReceipt: proof.receipt,
      });
    }
    if (!this.current(receipt)) throw new TeamOwnerError('hold');
    this.mutations.publish(receipt);
    for (const intent of obligations.deliveries) {
      const path = `outbox/${intent.deliveryId}.json`;
      const existing = this.store.read<DeliveryIntent>(path);
      if (existing && digest(deliveryIdentity(existing)) !== digest(deliveryIdentity(intent)))
        throw new TeamOwnerError('hold');
      if (!existing) this.store.write(path, intent);
    }
    return plan;
  }

  owns(intent: DeliveryIntent, receipt: CommandReceipt): boolean {
    const obligations = this.obligations(receipt);
    const original = { ...intent, binding: capturedBinding(intent) };
    return !!obligations?.deliveries.some(
      (expected) =>
        digest(deliveryIdentity(expected)) === digest(deliveryIdentity(original)) &&
        expected.principalId === intent.principalId &&
        expected.authorityRevision === intent.authorityRevision
    );
  }

  /** One original notification proof shared by TaskStart authority and evidence-only goal attribution. */
  private originalTaskNotification(intent: DeliveryIntent, receipt: CommandReceipt) {
    const plan = this.mutations.load(receipt);
    const original = { ...intent, binding: capturedBinding(intent) };
    const deliveries = this.obligations(receipt)?.deliveries.filter(entry =>
      digest(deliveryIdentity(entry)) === digest(deliveryIdentity(original)) &&
      entry.commandId === receipt.commandId && entry.principalId === receipt.principalId &&
      entry.authorityRevision === receipt.authorityRevision);
    const member = receipt.taskRecipients?.find(row => row.delivery &&
      digest(memberBinding(row.delivery)) === digest(memberBinding(original.binding)));
    const notifications = Array.isArray(plan?.notifications) ? plan.notifications.filter(row =>
      row.member === member?.name && row.messageId === intent.messageId && row.content === intent.content) : [];
    if (receipt.phase !== 'completed' || !plan || deliveries?.length !== 1 || notifications.length !== 1 ||
        receipt.taskHash !== plan.taskHash || digest(receipt.result) !== digest(plan.result) ||
        intent.commandId !== receipt.commandId || intent.principalId !== receipt.principalId ||
        intent.authorityRevision !== receipt.authorityRevision || intent.inputId !== intent.deliveryId ||
        intent.deliveryId !== effectId('task-notification', receipt.binding.backendId, receipt.binding.teamId,
          receipt.commandId, intent.messageId))
      throw new TeamOwnerError('hold');
    return { plan, notification: notifications[0]! };
  }

  /** Evidence-only cause: exact original canonical notification, including dependency/review fan-out. */
  lookupGoalTaskCause(intent: DeliveryIntent, receipt: CommandReceipt): GoalTaskInputCause | null {
    if (!receipt.goal || !receipt.command.operation.startsWith('task.')) return null;
    const { notification } = this.originalTaskNotification(intent, receipt);
    if (!notification.taskId) throw new TeamOwnerError('hold');
    safeSegment(notification.taskId);
    return Object.freeze({ goalTaskCommandId: receipt.commandId, goalTaskId: notification.taskId,
      messageId: intent.messageId, deliveryId: intent.deliveryId, inputId: intent.inputId,
      binding: Object.freeze(memberBinding(intent.binding)) });
  }

  goalTaskScope(intent: DeliveryIntent, receipt: CommandReceipt, seen = new Set<string>()): string | undefined {
    if (!receipt.goal) return undefined;
    if (seen.has(intent.inputId) || seen.size >= 1000) throw new TeamOwnerError('hold');
    seen.add(intent.inputId);
    const continuation = receipt.goal.continuation;
    if (continuation?.obligationKey.startsWith('task:')) {
      if (digest(memberBinding(continuation.target)) !== digest(memberBinding(intent.binding)))
        throw new TeamOwnerError('hold');
      return safeSegment(continuation.obligationKey.split(':')[1]!);
    }
    if (receipt.command.operation !== 'message.send') return this.lookupGoalTaskCause(intent, receipt)?.goalTaskId;
    const source = receipt.goal.source;
    if (!source) return undefined;
    const original = this.store.read<DeliveryIntent>(`outbox/${safeSegment(source.inputId)}.json`);
    const cause = original && readProductCommand(this.store, original.commandId);
    if (!original || !cause || deliveryFingerprint(original) !== source.inputFingerprint ||
        digest(memberBinding(original.binding)) !== digest(memberBinding(source.binding)) ||
        cause.goal?.goalId !== receipt.goal.goalId || cause.goal?.revision !== receipt.goal.revision)
      throw new TeamOwnerError('hold');
    return this.goalTaskScope(original, cause, seen);
  }

  private goalReassignmentInputs(receipt: CommandReceipt, taskId: string): DeliveryIntent[] {
    safeSegment(taskId);
    return this.store.list<DeliveryIntent>('outbox').filter(intent => {
      if (intent.commandId === receipt.commandId) return false;
      const original = readProductCommand(this.store, intent.commandId);
      if (!original?.goal || original.goal.goalId !== receipt.goal!.goalId ||
          original.goal.revision !== receipt.goal!.revision) return false;
      return this.goalTaskScope(intent, original) === taskId;
    });
  }

  /** Called only under Team's fence, using an exact persisted input/outbox identity. */
  lookupTaskStartCause(intent: DeliveryIntent, receipt: CommandReceipt, mode: 'current' | 'historical' = 'current'): TaskStartCause | null {
    if (!isUserTaskStartIntent(receipt.command)) return null;
    const created = receipt.command.operation === 'task.create';
    if (mode === 'current' && !this.current(receipt)) throw new TeamOwnerError('hold');
    const { plan } = this.originalTaskNotification(intent, receipt);
    const result = plan.result;
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw new TeamOwnerError('hold');
    const task = created ? result : result.task;
    if (
      !task ||
      typeof task !== 'object' ||
      Array.isArray(task) ||
      typeof task.id !== 'string' ||
      (!created && result.notifiedOwner !== true) ||
      (created && (task.id !== receipt.effects.taskId || task.status !== 'in_progress')) ||
      intent.messageId !== receipt.effects.messageId
    )
      throw new TeamOwnerError('hold');
    safeSegment(task.id);
    return Object.freeze({
      taskId: task.id,
      taskStartCommandId: receipt.commandId,
      messageId: intent.messageId,
      deliveryId: intent.deliveryId,
      inputId: intent.inputId,
      binding: Object.freeze(deliveryIdentity(intent).binding),
    });
  }

  private provenRetraction(entry: Retraction): boolean {
    if (!entry.proof || !entry.fingerprint || !/^[a-f0-9]{64}$/.test(entry.fingerprint))
      return false;
    const outcome = classifyProof(entry.intent, entry.proof, {
      fingerprintDelivery: () => entry.fingerprint!,
    });
    return outcome === 'not_admitted' || (outcome === 'admitted' && settledRuntimeAdmission(entry.proof));
  }

  retracting(raw: ImmutableDelivery, mode: 'delivery' | 'evidence' = 'delivery'): boolean {
    const original = this.store
      .list<Obligations>('task-obligations')
      .some((obligations) =>
        obligations.retractions.some(
          (entry) => digest(deliveryIdentity(entry.intent)) === digest(deliveryIdentity(raw)) &&
            !(mode === 'evidence' && entry.cause === 'goal-reassignment')
        )
      );
    if (original || mode === 'evidence') return original;
    const intent = this.store.read<DeliveryIntent>(`outbox/${safeSegment(raw.deliveryId)}.json`);
    if (!intent || digest(deliveryIdentity(intent)) !== digest(deliveryIdentity(raw))) return false;
    const receipt = readProductCommand(this.store, intent.commandId);
    if (!receipt?.goal) return false;
    const pending = listProductCommandReceipts(this.store).filter(row =>
      !['completed', 'rejected'].includes(row.phase) && row.command.operation === 'task.assign' &&
      row.goal?.goalId === receipt.goal!.goalId && row.goal?.revision === receipt.goal!.revision);
    if (!pending.length) return false;
    const taskId = this.goalTaskScope(intent, receipt);
    if (!taskId) return false;
    // Close this task's admission while original cancellation proofs are being collected outside Team's fence.
    return pending.some(row => this.mutations.load(row)?.reassignedTaskId === taskId);
  }

  /** Cancellation is authorized by the current deleting Task principal, not a revoked prior sender. */
  authorizeRetraction(raw: ImmutableDelivery): boolean {
    return listProductCommandReceipts(this.store).some((receipt) => {
      if (['completed', 'rejected'].includes(receipt.phase)) return false;
      let matches = false;
      try {
        matches =
          this.obligations(receipt)?.retractions.some(
            ({ intent }) => digest(deliveryIdentity(intent)) === digest(deliveryIdentity(raw))
          ) ?? false;
      } catch {
        return false;
      }
      if (!matches || !this.current(receipt)) return false;
      this.validatePlan(receipt);
      return true;
    });
  }

  resume(
    runtime?: TeamRuntimeDeliveryPort
  ): Promise<{ commandId: string; outcome: 'completed' | 'held' }[]> {
    if (this.running) return this.running;
    this.running = this.run(runtime).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(
    runtime?: TeamRuntimeDeliveryPort
  ): Promise<{ commandId: string; outcome: 'completed' | 'held' }[]> {
    const receipts = this.store.fenced(() =>
      listProductCommandReceipts(this.store).filter(
        (receipt) =>
          receipt.command.operation !== 'message.send' &&
          !['completed', 'rejected'].includes(receipt.phase)
      )
    );
    const results: { commandId: string; outcome: 'completed' | 'held' }[] = [];
    for (const receipt of receipts) {
      try {
        const captured = this.store.fenced(() => {
          if (!this.current(receipt)) throw new TeamOwnerError('hold');
          this.validatePlan(receipt);
          return this.obligations(receipt);
        });
        const assertRetractionCurrent = () => this.store.fenced(() => {
          if (!this.current(receipt)) throw new TeamOwnerError('hold');
          this.validatePlan(receipt);
          const current = this.obligations(receipt);
          if (!current || digest(current) !== digest(captured)) throw new TeamOwnerError('hold');
        });
        for (const retraction of captured?.retractions ?? []) {
          if (this.provenRetraction(retraction)) continue;
          if (!runtime) throw new TeamOwnerError('hold');
          // Both calls stay outside Team's lock; Runtime uses the trusted synchronous authority callback.
          assertRetractionCurrent();
          let response = await runtime.lookupDelivery(structuredClone(retraction.intent));
          let proof = classifyProof(retraction.intent, response, runtime);
          const settled = (): boolean =>
            proof === 'not_admitted' || (proof === 'admitted' && settledRuntimeAdmission(response));
          if (!settled()) {
            if (!runtime.cancelDelivery) throw new TeamOwnerError('hold');
            assertRetractionCurrent();
            response = await runtime.cancelDelivery(structuredClone(retraction.intent));
            proof = classifyProof(retraction.intent, response, runtime);
          }
          if (!settled()) throw new TeamOwnerError('hold');
          this.store.fenced(() => {
            if (!this.current(receipt)) throw new TeamOwnerError('hold');
            this.validatePlan(receipt);
            const current = this.obligations(receipt);
            if (!current || digest(current) !== digest(captured)) throw new TeamOwnerError('hold');
            const target = current.retractions.find(
              (entry) => entry.intent.deliveryId === retraction.intent.deliveryId
            );
            if (!target || digest(target.intent) !== digest(retraction.intent))
              throw new TeamOwnerError('hold');
            target.proof = structuredClone(response);
            target.fingerprint = runtime.fingerprintDelivery(target.intent);
            this.store.write(this.key(receipt), current);
            // Maintain the captured revision for subsequent proofs in this same run.
            Object.assign(captured!, current);
          });
        }
        // finish enters the owner fence itself; never recursively acquire its file lock.
        await this.finish(receipt);
        results.push({ commandId: receipt.commandId, outcome: 'completed' });
      } catch {
        results.push({ commandId: receipt.commandId, outcome: 'held' });
      }
    }
    return results;
  }
}
