import { chmod, writeFile } from 'node:fs/promises';

/** The generated extensionless native executable only loads maintained TypeScript. */
export async function writeExecutableFixture(file: string, source: URL): Promise<void> {
  await writeFile(file, `#!${process.execPath}\nawait import(${JSON.stringify(source.href)});\n`);
  await chmod(file, 0o755);
}
