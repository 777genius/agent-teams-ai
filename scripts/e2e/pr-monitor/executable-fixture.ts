import assert from 'node:assert/strict';
import { chmod, writeFile } from 'node:fs/promises';

/** The generated extensionless native executable only loads maintained TypeScript. */
export async function writeExecutableFixture(file: string, source: URL): Promise<void> {
  const script = `${file}.mjs`;
  await writeFile(script, `await import(${JSON.stringify(source.href)});\n`);
  if (process.platform === 'win32') {
    assert(file.endsWith('.cmd'));
    assert(!/[\r\n%!"]/u.test(process.execPath + script), 'Unsafe Windows fixture path');
    // Standard Node shim is recognized by the app's existing direct-launch resolver.
    await writeFile(file, `@echo off\r\nset "_prog=${process.execPath}"\r\n"%_prog%" "${script}" %*\r\n`);
  } else {
    await writeFile(file, `#!${process.execPath}\nawait import(${JSON.stringify(source.href)});\n`);
    await chmod(file, 0o755);
  }
}
