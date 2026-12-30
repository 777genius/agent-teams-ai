import { constants, promises as fs } from 'node:fs';
import { basename } from 'node:path';

/** Resolve only a literal transparent Linux launcher; do not interpret shell code. */
export async function resolveOpenCodeSelectionExecutable(
  selected: string,
  platform: NodeJS.Platform
): Promise<string> {
  const path = await fs.realpath(selected);
  if (platform !== 'linux') return path;
  const file = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > 4096n) return path;
    const bytes = Buffer.alloc(Number(before.size) + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const after = await fs.lstat(path, { bigint: true });
    if (
      bytesRead !== Number(before.size) ||
      !after.isFile() ||
      after.isSymbolicLink() ||
      (await fs.realpath(selected)) !== path ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs
    )
      throw new Error('The selected OpenCode executable changed during verification.');
    const text = bytes.subarray(0, bytesRead).toString('utf8');
    const match =
      /^#![ \t]*\/bin\/(?:sh|bash)[ \t]*\r?\n[ \t]*exec[ \t]+(?:"(\/[a-zA-Z0-9_./+@-]+)"|(\/[a-zA-Z0-9_./+@-]+))[ \t]+"\$@"[ \t]*(?:\r?\n)?$/.exec(
        text
      );
    const target = match?.[1] ?? match?.[2];
    if (!target || basename(target) !== 'opencode') return path;
    const resolved = await fs.realpath(target);
    if (resolved === path) throw new Error('The selected OpenCode launcher points to itself.');
    return resolved;
  } finally {
    await file.close();
  }
}
