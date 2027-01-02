import { lstat, open, realpath } from 'node:fs/promises'
import path from 'node:path'

/** Resolve a transparent Linux shell exec wrapper to its target; other inputs stay unchanged.
 * The platform defaults to the current process. Shell code is never interpreted or executed. */
export async function resolveOpenCodeLinuxWrapper(
  selected: string, platform: NodeJS.Platform = process.platform,
): Promise<string> {
  if (platform !== 'linux') return selected
  const canonical = await realpath(selected).catch((cause: unknown) => { throw new Error('identity_mismatch', { cause }) })
  const handle = await open(selected, 'r').catch((cause: unknown) => { throw new Error('identity_mismatch', { cause }) })
  try {
    const before = await handle.stat({ bigint: true })
    if (!before.isFile() || before.size > 4096n) return selected
    const bytes = Buffer.alloc(Number(before.size) + 1)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    const after = await handle.stat({ bigint: true }), named = await lstat(selected, { bigint: true })
    if (bytesRead !== Number(before.size) || (await realpath(selected)) !== canonical ||
        [after, named].some(value => !value.isFile() || value.isSymbolicLink() ||
          value.size !== before.size || value.mtimeNs !== before.mtimeNs || value.ctimeNs !== before.ctimeNs ||
          value.ino !== before.ino || value.dev !== before.dev)) throw new Error('identity_mismatch')
    const text = bytes.subarray(0, bytesRead).toString('utf8')
    const match = /^#![ \t]*\/bin\/(?:sh|bash)[ \t]*\r?\n[ \t]*exec[ \t]+(?:"(\/[a-zA-Z0-9_./+@-]+)"|(\/[a-zA-Z0-9_./+@-]+))[ \t]+"\$@"[ \t]*(?:\r?\n)?$/.exec(text)
    const target = match?.[1] ?? match?.[2]
    if (!target || path.basename(target) !== 'opencode') return selected
    const resolved = await realpath(target)
    if (resolved === canonical) throw new Error('identity_mismatch')
    return resolved
  } catch (cause) {
    throw new Error('identity_mismatch', { cause })
  } finally { await handle.close() }
}
