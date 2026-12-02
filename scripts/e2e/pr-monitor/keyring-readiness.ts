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
  const collection = /^\(objectpath '(\/org\/freedesktop\/secrets\/collection\/[A-Za-z0-9_]+)',\)$/.exec(alias)?.[1];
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
