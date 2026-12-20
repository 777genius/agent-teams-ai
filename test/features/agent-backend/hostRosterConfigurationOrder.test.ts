// @vitest-environment node
import { AsyncLocalStorage } from 'node:async_hooks';

import { BackendOperationsFacade } from '@features/agent-backend/main/adapters/input/BackendOperationsFacade';
import { CapturedRosterCommands } from '@features/agent-backend/main/infrastructure/CapturedRosterCommands';
import { ApplicationCommandRunner } from '@features/application-command-ledger';
import { NodeApplicationCommandHasher } from '@features/application-command-ledger/main';
import { KeyedMutex } from '@features/internal-storage/main';
import { createHostGatewayRosterConfiguration } from '@main/services/gateway/HostGatewayRosterConfiguration';
import { afterEach, expect, it, vi } from 'vitest';

import { InMemoryLedgerStore } from '../application-command-ledger/inMemoryLedgerStore';

import { capturedHostTeamReadsFixture } from './fixtures/capturedHostTeamReadsFixture';

import type { BackendRosterReplacement } from '@features/agent-backend/contracts/roster';
import type { BackendOwnerRouter } from '@features/agent-backend/main/application/BackendOwnerRouter';

const fixtures: ReturnType<typeof capturedHostTeamReadsFixture>[] = [];
afterEach(() => fixtures.splice(0).forEach((fixture) => fixture.dispose()));

function signal() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

it('keeps the roster mutex free for fenced draft recovery while a replacement waits for configuration', async () => {
  const runner = new ApplicationCommandRunner({
    ledger: new InMemoryLedgerStore(),
    hasher: new NodeApplicationCommandHasher(),
  });
  const commands = new CapturedRosterCommands(() => runner);
  const enteredRoster = vi.spyOn(commands, 'invoke');
  const host = capturedHostTeamReadsFixture(commands);
  fixtures.push(host);
  const team = host.addTeam({ name: 'sandbox' });
  const ownerResourceRef = team.connection.ownerResourceRef;
  if (!ownerResourceRef) throw new Error('Expected the original TEST roster owner');
  const configuration = new KeyedMutex();
  const held = new AsyncLocalStorage<{ active: boolean }>();
  const recoveryEntered = signal(),
    allowRecoveryRead = signal(),
    saveWaiting = signal();
  let configurationBusy = false;
  const configurationOperation = async <T>(_teamName: string, work: () => Promise<T>) => {
    if (held.getStore()?.active) return work();
    if (configurationBusy) saveWaiting.release();
    return configuration.run('sandbox', async () => {
      const owner = { active: true };
      configurationBusy = true;
      try {
        return await held.run(owner, work);
      } finally {
        owner.active = false;
        configurationBusy = false;
      }
    });
  };
  const withRosterConfiguration = createHostGatewayRosterConfiguration({
    captureHost: host.capture,
    configurationOperation,
  });
  const events: string[] = [];
  const wire = vi.fn<BackendOwnerRouter['request']>(async (handle, command) => {
    if (command.method !== 'team.roster.replace') return host.router.request(handle, command);
    return configurationOperation('sandbox', async () => {
      events.push('replacement:write');
      const value = team.human.replaceRoster({
        ...(command.payload as unknown as BackendRosterReplacement),
        commandId: command.commandId,
      });
      return JSON.parse(JSON.stringify({ ok: true, value }));
    });
  });
  const facade = new BackendOperationsFacade(
    { request: wire, lookup: host.router.lookup },
    commands,
    undefined,
    (request, _guard, work) => {
      if (!request.commandId) throw new Error('Expected a TEST roster command ID');
      return withRosterConfiguration(
        {
          ownerResourceRef,
          contextId: host.scope.contextId,
          handle: request.handle,
          commandId: request.commandId,
          method: request.operation,
          payload: JSON.parse(JSON.stringify(request.payload)),
        },
        work
      );
    }
  );
  vi.spyOn(host.facade, 'invoke').mockImplementation(facade.invoke.bind(facade));
  const initial = team.human.readRoster();
  const recovery = configurationOperation('sandbox', async () => {
    recoveryEntered.release();
    await allowRecoveryRead.promise;
    const reads = (await host.capture())!;
    const saved = await reads.savedConfiguration(team.key);
    expect(saved.configuration.revision).toBe(initial.revision);
    events.push('recovery:read');
  });
  await recoveryEntered.promise;
  const replacement = facade.invoke({
    handle: team.connection.handle,
    commandId: 'TEST-lock-order-save',
    operation: 'team.roster.replace',
    payload: {
      expectedRevision: initial.revision,
      members: [{ name: 'alice', role: 'TEST updated role' }],
    },
  });
  await saveWaiting.promise;
  allowRecoveryRead.release();
  const [, result] = await Promise.all([recovery, replacement]);
  expect(result.ok).toBe(true);
  expect(events).toEqual(['recovery:read', 'replacement:write']);
  expect(enteredRoster.mock.calls.map(([request]) => request.operation)).toEqual([
    'team.roster.read',
    'team.roster.read',
    'team.roster.replace',
  ]);
  expect(team.human.readRoster().members.find((row) => row.name === 'alice')?.settings.role).toBe(
    'TEST updated role'
  );
}, 3_000);

it('refuses a changed captured roster owner before entering its configuration fence', async () => {
  const host = capturedHostTeamReadsFixture();
  fixtures.push(host);
  const team = host.addTeam({ name: 'sandbox' });
  const configurationOperation = vi.fn();
  const work = vi.fn(async () => undefined);
  const fence = createHostGatewayRosterConfiguration({
    captureHost: host.capture,
    configurationOperation: async (name, operation) => {
      configurationOperation(name);
      return operation();
    },
  });
  await expect(
    fence(
      {
        ownerResourceRef: 'TEST-foreign-owner',
        contextId: host.scope.contextId,
        handle: team.connection.handle,
        commandId: 'TEST-read',
        method: 'team.roster.read',
        payload: {},
      },
      work
    )
  ).rejects.toThrow('original Host roster owner changed');
  expect(configurationOperation).not.toHaveBeenCalled();
  expect(work).not.toHaveBeenCalled();
});
