import assert from 'node:assert/strict';

/** TEST harness only. Query the bus itself before contacting the owned keyring:
 * a Peer.Ping addressed to a missing well-known service can activate another daemon. */
type Call = (
  destination: string,
  objectPath: string,
  method: string,
  ...args: string[]
) => Promise<string | undefined>;

const bus = 'org.freedesktop.DBus';
const service = 'org.freedesktop.secrets';
const busPath = '/org/freedesktop/DBus';

export async function readOwnedUnlockedKeyring(call: Call, expectedPid: number): Promise<boolean> {
  const readOwner = () => call(bus, busPath, `${bus}.GetNameOwner`, service);
  const observedOwner = await readOwner();
  if (observedOwner === undefined) return false;
  const owner = /^\('(:[0-9]+\.[0-9]+)',\)$/.exec(observedOwner)?.[1];
  if (!owner) throw new Error('Invalid private keyring bus owner');
  const pid = await call(bus, busPath, `${bus}.GetConnectionUnixProcessID`, owner);
  if (pid === undefined) return false;
  if (pid !== `(uint32 ${expectedPid},)`)
    throw new Error('Secret Service is not the original private keyring process');

  // Use the unique connection name, not the activatable well-known name,
  // even if the original owner disappears between these two reads.
  const alias = await call(
    owner,
    '/org/freedesktop/secrets',
    'org.freedesktop.Secret.Service.ReadAlias',
    'default'
  );
  if (alias === undefined || alias === "(objectpath '/',)") return false;
  const collection =
    /^\(objectpath '(\/org\/freedesktop\/secrets\/collection\/[A-Za-z0-9_]+)',\)$/.exec(alias)?.[1];
  if (!collection) throw new Error('Invalid private keyring default collection');
  const locked = await call(
    owner,
    collection,
    'org.freedesktop.DBus.Properties.Get',
    'org.freedesktop.Secret.Collection',
    'Locked'
  );
  if (locked === undefined || locked === '(<true>,)') return false;
  if (locked !== '(<false>,)') throw new Error('Invalid private keyring lock status');
  return (await readOwner()) === observedOwner;
}

type Gdbus = (args: string[]) => Promise<{ stdout: string }>;

/** Read only an already registered, owned Secret Service; never activate a competing daemon. */
export async function ownedKeyringReady(pid: number, gdbus: Gdbus): Promise<boolean> {
  const bus = 'org.freedesktop.DBus';
  const service = 'org.freedesktop.secrets';
  const query = (destination: string, object: string, method: string, parameters: string[] = []) =>
    gdbus([
      'call',
      '--session',
      '--dest',
      destination,
      '--object-path',
      object,
      '--method',
      method,
      ...parameters,
    ]).then(
      ({ stdout }) => stdout.trim(),
      () => null
    );
  const busQuery = (method: string, parameters: string[]) =>
    query(bus, '/org/freedesktop/DBus', `${bus}.${method}`, parameters);

  const present = await busQuery('NameHasOwner', [service]);
  if (present === null || present === '(false,)') return false;
  assert.equal(present, '(true,)', 'Invalid keyring ownership response.');

  const ownerReply = await busQuery('GetNameOwner', [service]);
  if (ownerReply === null) return false;
  const owner = /^\('(:[A-Za-z0-9_.-]+)',\)$/.exec(ownerReply)?.[1];
  assert(owner, 'Private keyring has no valid unique bus owner.');
  const pidReply = await busQuery('GetConnectionUnixProcessID', [owner]);
  if (pidReply === null) return false;
  const reportedPid = /^\(uint32 (\d+),\)$/.exec(pidReply)?.[1];
  assert(reportedPid, 'Private keyring has no valid process identity.');
  assert.equal(Number(reportedPid), pid, 'Another process owns the private Secret Service.');

  // Unique destinations cannot activate another daemon if this owner exits between queries.
  const alias = await query(
    owner,
    '/org/freedesktop/secrets',
    'org.freedesktop.Secret.Service.ReadAlias',
    ['default']
  );
  if (alias === null) return false;
  const collection = /^\(objectpath '(\/[A-Za-z0-9_/]*)',\)$/.exec(alias)?.[1];
  assert(collection, 'Private keyring has no valid default collection response.');
  if (collection === '/') return false;
  const locked = await query(owner, collection, `${bus}.Properties.Get`, [
    'org.freedesktop.Secret.Collection',
    'Locked',
  ]);
  if (locked === null) return false;
  assert(locked === '(<true>,)' || locked === '(<false>,)', 'Invalid keyring lock state.');
  return locked === '(<false>,)';
}
