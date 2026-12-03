import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ownedKeyringReady } from './keyring-readiness.ts';

const pid = 4242;
const owner = ':1.42';
const collection = '/org/freedesktop/secrets/collection/login';

/** Only the external gdbus process is replaced; native CI still starts the real encrypted keyring. */
function boundary(
  state: {
    present?: boolean;
    pid?: number;
    collection?: string;
    locked?: boolean;
    lost?: boolean;
  } = {}
) {
  const destinations: string[] = [];
  const methods: string[] = [];
  return {
    destinations,
    methods,
    async run(args: string[]) {
      const destination = args[args.indexOf('--dest') + 1];
      const method = args[args.indexOf('--method') + 1];
      assert(destination && method);
      destinations.push(destination);
      methods.push(method);
      // A call to the well-known service would recreate the original auto-activation race.
      assert.notEqual(destination, 'org.freedesktop.secrets');
      if (destination === 'org.freedesktop.DBus') {
        if (method.endsWith('.NameHasOwner')) return { stdout: `(${state.present !== false},)\n` };
        if (method.endsWith('.GetNameOwner')) return { stdout: `('${owner}',)\n` };
        if (method.endsWith('.GetConnectionUnixProcessID'))
          return { stdout: `(uint32 ${state.pid ?? pid},)\n` };
      }
      assert.equal(destination, owner);
      if (state.lost) throw new Error('Unique bus owner exited.');
      if (method === 'org.freedesktop.Secret.Service.ReadAlias')
        return { stdout: `(objectpath '${state.collection ?? collection}',)\n` };
      if (method === 'org.freedesktop.DBus.Properties.Get') {
        assert.equal(args[args.indexOf('--object-path') + 1], state.collection ?? collection);
        return { stdout: `(<${state.locked === true}>,)\n` };
      }
      throw new Error(`Unexpected readiness method: ${method}`);
    },
  };
}

test('an absent keyring is not ready and probing never activates its service', async () => {
  const fixture = boundary({ present: false });
  assert.equal(await ownedKeyringReady(pid, fixture.run), false);
  assert.deepEqual(fixture.methods, ['org.freedesktop.DBus.NameHasOwner']);
});

test('an owned, unlocked default collection is ready using only its unique bus name', async () => {
  const fixture = boundary();
  assert.equal(await ownedKeyringReady(pid, fixture.run), true);
  assert.equal(fixture.destinations.filter((destination) => destination === owner).length, 2);
});

test('a daemon started by D-Bus cannot satisfy readiness for the owned keyring', async () => {
  const fixture = boundary({ pid: pid + 1 });
  await assert.rejects(ownedKeyringReady(pid, fixture.run), /Another process owns/);
  assert(!fixture.destinations.includes(owner));
});

test('a registered daemon with no default collection is not ready', async () => {
  const fixture = boundary({ collection: '/' });
  assert.equal(await ownedKeyringReady(pid, fixture.run), false);
  assert(!fixture.methods.includes('org.freedesktop.DBus.Properties.Get'));
});

test('a registered but locked collection is not ready', async () => {
  const fixture = boundary({ locked: true });
  assert.equal(await ownedKeyringReady(pid, fixture.run), false);
});

test('losing the owned daemon cannot activate a replacement during collection probes', async () => {
  const fixture = boundary({ lost: true });
  assert.equal(await ownedKeyringReady(pid, fixture.run), false);
  assert(!fixture.destinations.includes('org.freedesktop.secrets'));
});
