import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

import ts from 'typescript';

/** Read the pinned 2.1.4 snapshot as data; never execute the bundled JavaScript. */
export async function readFreeSnapshotModel(directory: string, serverEntry: string, modelId: string, manifestSha256: string) {
  assert.equal(await realpath(directory), directory);
  assert.equal(await realpath(serverEntry), serverEntry);
  let parent = dirname(serverEntry), coreRoot: string | undefined;
  while (parent === directory || parent.startsWith(directory + sep)) {
    const candidate = join(parent, 'node_modules/@opencode/core');
    try { coreRoot = await realpath(candidate); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (parent === directory) break;
    parent = dirname(parent);
  }
  assert.ok(coreRoot && coreRoot.startsWith(directory + sep), 'pinned server owns its core package');
  const metadata = JSON.parse(await readFile(join(coreRoot, 'package.json'), 'utf8'));
  assert.equal(metadata.name, '@opencode/core'); assert.equal(metadata.version, '2.1.4');
  const file = await realpath(join(coreRoot, 'dist/chunks/location-akfw3dm8.js'));
  const local = relative(directory, file);
  assert.ok(local && !local.startsWith('..' + sep) && !isAbsolute(local));
  const manifestBytes = await readFile(join(directory, 'opencode-v2-engine-manifest.json'));
  assert.ok(manifestBytes.length <= 16 * 1024 * 1024);
  assert.equal(createHash('sha256').update(manifestBytes).digest('hex'), manifestSha256);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.ok(Array.isArray(manifest.files));
  const matches = manifest.files.filter((item: { path?: unknown }) => item.path === local.split(sep).join('/'));
  assert.equal(matches.length, 1);
  const bytes = await readFile(file);
  assert.ok(bytes.length <= 64 * 1024 * 1024);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, matches[0].bytes); assert.equal(sha256, matches[0].sha256);
  const source = ts.createSourceFile(file, bytes.toString('utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declarations = source.statements.flatMap(statement => ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.filter(declaration =>
      ts.isIdentifier(declaration.name) && declaration.name.text === 'snapshot_default') : []);
  assert.equal(declarations.length, 1);
  const value = declarations[0]!.initializer;
  assert.ok(value && ts.isStringLiteral(value));
  const snapshot = JSON.parse(value.text);
  const model = snapshot?.opencode?.models?.[modelId];
  assert.ok(model && model.status !== 'deprecated');
  assert.equal(model.cost?.input, 0); assert.equal(model.cost?.output, 0);
  assert.equal(model.cost?.cache_read, 0); assert.equal(model.cost?.cache_write, 0);
  return { modelId, sourceSha256: sha256 };
}
