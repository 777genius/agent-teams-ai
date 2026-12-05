import assert from 'node:assert/strict';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Compile maintained fixtures once; every invocation remains a fresh native process. */
export async function writeExecutableFixture(file: string, source: URL): Promise<void> {
  const rootRequire = createRequire(new URL('../../../package.json', import.meta.url));
  const viteRequire = createRequire(rootRequire.resolve('vite'));
  const esbuild = viteRequire('esbuild') as {
    build(options: Record<string, unknown>): Promise<unknown>;
  };
  // The runtime and GitHub fixtures are created concurrently in the same owned root.
  const compiled = await mkdtemp(`${file}.compiled-`);
  await esbuild.build({
    entryPoints: [fileURLToPath(source)],
    outdir: compiled,
    entryNames: 'entry',
    chunkNames: 'chunk-[hash]',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    logLevel: 'silent',
  });
  const loader = `await import(${JSON.stringify(pathToFileURL(path.join(compiled, 'entry.mjs')).href)});\n`;
  const script = `${file}.mjs`;
  await writeFile(script, loader);
  if (process.platform === 'win32') {
    assert(file.endsWith('.cmd'));
    assert(!/[\r\n%!"]/u.test(process.execPath + script), 'Unsafe Windows fixture path');
    // Standard Node shim is recognized by the app's existing direct-launch resolver.
    await writeFile(
      file,
      `@echo off\r\nset "_prog=${process.execPath}"\r\n"%_prog%" "${script}" %*\r\n`
    );
  } else {
    await writeFile(file, `#!${process.execPath}\n${loader}`);
    await chmod(file, 0o755);
  }
}
