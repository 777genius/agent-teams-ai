import assert from 'node:assert/strict';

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
  const owner = /^\('(:[0-9]+\.[0-9]+)',\)$/.exec(ownerReply)?.[1];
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
  if (alias === null || alias === "(objectpath '/',)") return false;
  const collection =
    /^\(objectpath '(\/org\/freedesktop\/secrets\/collection\/[A-Za-z0-9_]+)',\)$/.exec(alias)?.[1];
  assert(collection, 'Private keyring has no valid default collection response.');
  const locked = await query(owner, collection, `${bus}.Properties.Get`, [
    'org.freedesktop.Secret.Collection',
    'Locked',
  ]);
  if (locked === null) return false;
  assert(locked === '(<true>,)' || locked === '(<false>,)', 'Invalid keyring lock state.');
  if (locked !== '(<false>,)') return false;
  // An unlocked read is valid only while the original unique owner still holds the service.
  return (await busQuery('GetNameOwner', [service])) === ownerReply;
}
