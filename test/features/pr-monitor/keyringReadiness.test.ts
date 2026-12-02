import { describe, expect, it, vi } from 'vitest';

import { readOwnedUnlockedKeyring } from '../../../scripts/e2e/pr-monitor/keyring-readiness';

const owner = "(':1.7',)";
const pid = '(uint32 1234,)';
const alias = "(objectpath '/org/freedesktop/secrets/collection/login',)";
const unlocked = '(<false>,)';

function fixture(...answers: (string | undefined)[]) {
  const call = vi.fn(async (..._args: string[]) => answers.shift());
  return { call, ready: () => readOwnedUnlockedKeyring(call, 1234) };
}

describe('private Linux Device Flow keyring readiness', () => {
  it('queries the bus without activating a missing Secret Service', async () => {
    const f = fixture(undefined);
    expect(await f.ready()).toBe(false);
    expect(f.call.mock.calls).toEqual([
      ['org.freedesktop.DBus', '/org/freedesktop/DBus',
        'org.freedesktop.DBus.GetNameOwner', 'org.freedesktop.secrets'],
    ]);
  });

  it('refuses another daemon before calling the collection API', async () => {
    const f = fixture(owner, '(uint32 5678,)');
    await expect(f.ready()).rejects.toThrow('not the original private keyring');
    expect(f.call).toHaveBeenCalledTimes(2);
  });

  it.each([
    [undefined, undefined],
    ["(objectpath '/',)", undefined],
    [alias, undefined],
    [alias, '(<true>,)'],
  ])('waits for an actual unlocked default collection: %s %s', async (collection, locked) => {
    const f = fixture(owner, pid, collection, locked);
    expect(await f.ready()).toBe(false);
  });

  it('accepts only the original process with a real unlocked default collection', async () => {
    const f = fixture(owner, pid, alias, unlocked, owner);
    expect(await f.ready()).toBe(true);
    expect(f.call.mock.calls.slice(2, 4)).toEqual([
      [':1.7', '/org/freedesktop/secrets', 'org.freedesktop.Secret.Service.ReadAlias', 'default'],
      [':1.7', '/org/freedesktop/secrets/collection/login', 'org.freedesktop.DBus.Properties.Get',
        'org.freedesktop.Secret.Collection', 'Locked'],
    ]);
  });

  it.each([undefined, "(':1.8',)"])('refuses owner loss or replacement after readback: %s', async (finalOwner) => {
    const f = fixture(owner, pid, alias, unlocked, finalOwner);
    expect(await f.ready()).toBe(false);
  });

  it.each([
    ['malformed', pid, alias, unlocked],
    [owner, 'bad', alias, unlocked],
    [owner, pid, "(objectpath '/foreign',)", unlocked],
    [owner, pid, alias, '(true,)'],
  ])('does not accept malformed service facts', async (...answers) => {
    const f = fixture(...answers);
    await expect(f.ready()).rejects.toThrow();
  });
});
