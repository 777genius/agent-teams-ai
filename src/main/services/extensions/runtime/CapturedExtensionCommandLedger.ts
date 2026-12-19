import { randomUUID } from 'node:crypto';

import {
  nativeExtensionCommandSchema,
  nativeExtensionReceiptSchema,
  nativeExtensionTargetSchema,
} from '@agent-teams/legacy-agent-host/extension-management';
import {
  canonicalManagementValue,
  deriveSecretFingerprint,
  secretFingerprintKdfSchema,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import { BackendRoutingError } from '@features/agent-backend/main';
import {
  ApplicationCommandFailureKind,
  ApplicationCommandLedgerStatus,
} from '@features/application-command-ledger';
import { NodeApplicationCommandHasher } from '@features/application-command-ledger/main';
import { KeyedMutex } from '@features/internal-storage/main';
import { z } from 'zod';

import type {
  NativeExtensionCommand,
  NativeExtensionTarget,
} from '@agent-teams/legacy-agent-host/extension-management';
import type { CapturedProviderManagement } from '@features/agent-backend/main';
import type { ApplicationCommandRunner } from '@features/application-command-ledger';

const NAMESPACE = 'captured-native-extensions';
const commands = new KeyedMutex();
const intentMetadataSchema = z
  .object({
    ownerTargetId: z.string().min(1),
    target: nativeExtensionTargetSchema,
    intentDigest: z.string(),
    intentFingerprintKdf: secretFingerprintKdfSchema.optional(),
  })
  .strict()
  .refine((row) =>
    Object.hasOwn(row, 'intentFingerprintKdf')
      ? row.intentFingerprintKdf !== undefined && /^[a-f0-9]{64}$/u.test(row.intentDigest)
      : /^sha256:[a-f0-9]{64}$/u.test(row.intentDigest)
  );
const unconfirmed = () =>
  new Error(
    'The original extension change is unconfirmed. Its original request has been retained.'
  );
class BeforeEffectRefusal extends Error {}
let configuredRunner: ApplicationCommandRunner | null = null;

/** Main bootstrap supplies the existing application ledger, never another extension journal. */
export function configureCapturedExtensionCommandRunner(
  runner: ApplicationCommandRunner | null
): void {
  configuredRunner = runner;
}
export function capturedExtensionCommandRunner(): ApplicationCommandRunner | null {
  return configuredRunner;
}

/** Retain only routing and intent digests. An uncertain dispatch is always original-ID lookup only. */
export function runCapturedExtensionCommand(
  runner: ApplicationCommandRunner,
  owner: CapturedProviderManagement,
  target: NativeExtensionTarget,
  command: NativeExtensionCommand
) {
  return commands.run(owner.targetId, () => runOriginalCommand(runner, owner, target, command));
}

async function runOriginalCommand(
  runner: ApplicationCommandRunner,
  owner: CapturedProviderManagement,
  rawTarget: NativeExtensionTarget,
  rawCommand: NativeExtensionCommand
) {
  const target = nativeExtensionTargetSchema.parse(rawTarget);
  const command = nativeExtensionCommandSchema.parse(rawCommand);
  const current = () => {
    if (
      !owner.isCurrent() ||
      canonicalManagementValue(rawTarget) !== canonicalManagementValue(target) ||
      canonicalManagementValue(rawCommand) !== canonicalManagementValue(command)
    )
      throw unconfirmed();
  };
  current();
  const hasher = new NodeApplicationCommandHasher();
  const rows = await runner.readScope(NAMESPACE, owner.targetId);
  current();
  const unresolved = rows.filter(
    (row) =>
      row.status === ApplicationCommandLedgerStatus.Started ||
      row.status === ApplicationCommandLedgerStatus.UnknownAfterTimeout
  );
  if (unresolved.length > 1) throw unconfirmed();
  const original = unresolved[0];
  let retained: z.infer<typeof intentMetadataSchema> | undefined;
  if (original) {
    if (original.operation !== command.action) throw unconfirmed();
    try {
      retained = intentMetadataSchema.parse(JSON.parse(original.metadataJson ?? 'null'));
    } catch {
      throw unconfirmed();
    }
    if (
      original.payloadHash !== hasher.hashJson(retained) ||
      (Object.hasOwn(retained, 'intentFingerprintKdf') && command.action !== 'mcp.install')
    )
      throw unconfirmed();
  }

  const selection = {
    targetId: target.targetId,
    panel: target.panel,
    scope: target.scope,
  };
  const read = (raw: unknown, expectedCommandId?: string) => {
    current();
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      !('ok' in raw) ||
      raw.ok !== true ||
      !('value' in raw)
    )
      throw unconfirmed();
    if (raw.value === null) return null;
    const receipt = nativeExtensionReceiptSchema.parse(raw.value);
    if (
      (expectedCommandId !== undefined && receipt.commandId !== expectedCommandId) ||
      receipt.profileId !== owner.profileId ||
      receipt.configRevision !== owner.configRevision ||
      receipt.targetId !== target.targetId ||
      receipt.scope !== target.scope ||
      receipt.action !== command.action
    )
      throw unconfirmed();
    return receipt;
  };
  if (!original) {
    // Older Host-owned unresolved intents are still guarded before creating a new Main intent.
    const pending = read(await owner.request('extension.pending', { ...selection, command }));
    if (pending) {
      if (pending.phase !== 'held') throw unconfirmed();
      return pending;
    }
  }
  // Reuse the original descriptor on reconciliation. Only truly markerless retained rows use SHA-256.
  const proof =
    command.action === 'mcp.install' &&
    (!retained || Object.hasOwn(retained, 'intentFingerprintKdf'))
      ? await deriveSecretFingerprint(command, retained?.intentFingerprintKdf)
      : undefined;
  current();
  const payload = {
    ownerTargetId: owner.targetId,
    target,
    intentDigest: proof ? proof.fingerprint : hasher.hashJson(command),
    ...(proof ? { intentFingerprintKdf: proof.fingerprintKdf } : {}),
  };
  if (original && original.payloadHash !== hasher.hashJson(payload)) throw unconfirmed();
  const after = await runner.readScope(NAMESPACE, owner.targetId);
  current();
  const stillUnresolved = after.filter(
    (row) =>
      row.status === ApplicationCommandLedgerStatus.Started ||
      row.status === ApplicationCommandLedgerStatus.UnknownAfterTimeout
  );
  if (canonicalManagementValue(stillUnresolved) !== canonicalManagementValue(unresolved))
    throw unconfirmed();
  const commandId = original?.commandId ?? randomUUID();
  // A terminal observation ends an intent. A later identical UI action gets a fresh identity.
  const idempotencyKey = original?.idempotencyKey ?? commandId;
  const result = await runner.run(
    {
      namespace: NAMESPACE,
      scopeKey: owner.targetId,
      commandId,
      idempotencyKey,
      operation: command.action,
      payload,
      metadata: payload,
      startedStaleAfterMs: 1,
      classifyError: (error) => ({
        failureKind:
          error instanceof BeforeEffectRefusal ||
          (error instanceof BackendRoutingError && error.outcome === 'not-dispatched')
            ? ApplicationCommandFailureKind.Terminal
            : ApplicationCommandFailureKind.UnknownAfterTimeout,
        message: 'Original extension request was not confirmed',
      }),
      reconcile: async (record) => {
        current();
        const receipt = read(
          await owner.request('extension.lookup', {
            ...selection,
            commandId: record.commandId,
          }),
          record.commandId
        );
        // Missing state is uncertainty. It never authorizes the execute callback again.
        return receipt && receipt.phase !== 'held'
          ? { outcome: 'applied', result: receipt }
          : { outcome: 'unknown' };
      },
    },
    async (record) => {
      if (original) throw unconfirmed();
      current();
      const raw = await owner.request('extension.mutate', {
        ...selection,
        commandId: record.commandId,
        command,
      });
      if (
        raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        raw.ok === false &&
        'code' in raw &&
        ['busy', 'invalid', 'conflict'].includes(String(raw.code)) &&
        Object.keys(raw).length === 2
      )
        throw new BeforeEffectRefusal();
      const receipt = read(raw, record.commandId);
      if (!receipt || receipt.phase === 'held') throw unconfirmed();
      return receipt;
    }
  );
  current();
  const receipt = read({ ok: true, value: result.result }, result.record.commandId);
  if (!receipt) throw unconfirmed();
  return receipt;
}
