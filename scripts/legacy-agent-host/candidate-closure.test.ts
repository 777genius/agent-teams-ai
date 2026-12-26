import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { stageCandidateClosure } from './candidate-closure.ts';

async function fixture(t: import('node:test').TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-candidate-closure-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await mkdir(repo);
  async function pkg(
    path: string,
    name: string,
    dependencies: Record<string, string> = {},
    extra: Record<string, unknown> = {}
  ) {
    await mkdir(join(path, 'dist'), { recursive: true });
    await writeFile(
      join(path, 'package.json'),
      JSON.stringify({
        name,
        version: '1.0.0',
        type: 'module',
        main: 'dist/index.js',
        files: ['dist'],
        dependencies,
        ...extra,
      })
    );
    await writeFile(join(path, 'dist/index.js'), `export const value = ${JSON.stringify(name)};`);
  }
  const host = join(repo, 'packages/legacy-agent-host');
  return { root, repo, host, pkg, output: join(root, 'candidate') };
}
test('installed per-parent versions, cycles and optional omissions remain a relocatable runtime closure', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host', { a: '1', b: '1' });
  const a = join(f.repo, 'node_modules/a'),
    b = join(f.repo, 'node_modules/b');
  await f.pkg(a, 'a', { b: '1', x: '2' }, { optionalDependencies: { absent: '1' } });
  await f.pkg(b, 'b', { a: '1', x: '1' });
  await f.pkg(join(a, 'node_modules/x'), 'x', {}, { version: '2.0.0' });
  await f.pkg(join(f.repo, 'node_modules/x'), 'x');
  await writeFile(
    join(a, 'dist/index.js'),
    "import { value } from 'x'; export const valueA = value;"
  );
  await writeFile(join(f.host, 'dist/index.js'), "export { valueA } from 'a';");
  const rows = await stageCandidateClosure(f.repo, f.output);
  assert.equal(rows.length, 5);
  const rowA = rows.find((row) => row.name === 'a')!,
    rowB = rows.find((row) => row.name === 'b')!;
  assert.deepEqual(rowA.missingOptional, ['absent']);
  assert.equal(rowA.dependencies.b, rowB.path.split('/')[1]);
  assert.equal(rowB.dependencies.a, rowA.path.split('/')[1]);
  assert.notEqual(rowA.dependencies.x, rowB.dependencies.x);
  // The importer and every dependency link live wholly in copied output; source becomes unavailable.
  await rm(f.repo, { recursive: true });
  assert.equal(
    (await import(pathToFileURL(join(f.output, rows[0]!.path, 'dist/index.js')).href)).valueA,
    'x'
  );
  assert.ok(rows.every((row) => row.files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256))));
});
test('staged manifest lists exactly the payload the real electron-builder copy keeps', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host', { undici: '1' });
  const undici = join(f.repo, 'node_modules/undici');
  await f.pkg(undici, 'undici');
  await mkdir(join(undici, 'lib/llhttp'), { recursive: true });
  await writeFile(join(undici, 'lib/llhttp/llhttp-wasm.js'), 'export {};');
  await writeFile(join(undici, 'lib/llhttp/.gitkeep'), '');
  await writeFile(join(undici, '.DS_Store'), 'finder');
  const rows = await stageCandidateClosure(f.repo, f.output);
  const builderRequire = createRequire(
    createRequire(import.meta.url).resolve('electron-builder/package.json')
  );
  const { FileMatcher, copyFiles } = builderRequire('app-builder-lib/out/fileMatcher.js');
  const packed = join(f.root, 'packed');
  await copyFiles([new FileMatcher(f.output, packed, (value: string) => value)], undefined, false);
  async function payload(directory: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) found.push(...(await payload(path)));
      else found.push(path);
    }
    return found;
  }
  for (const row of rows) {
    const copied = (await payload(join(packed, row.path))).map((path) =>
      relative(join(packed, row.path), path).split(sep).join('/')
    );
    assert.deepEqual(copied.sort(), row.files.map((file) => file.path).sort(), row.name);
  }
  assert.ok(
    rows
      .find((row) => row.name === 'undici')!
      .files.some((file) => file.path === 'lib/llhttp/llhttp-wasm.js')
  );
});
test('required missing packages and sibling repository links fail closed', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host', { missing: '1' });
  await assert.rejects(stageCandidateClosure(f.repo, f.output), /Missing installed dependency/);
  await rm(f.output, { recursive: true });
  const sibling = join(f.root, 'sibling');
  await f.pkg(sibling, 'missing');
  const link = join(f.repo, 'node_modules/missing');
  await mkdir(dirname(link), { recursive: true });
  await symlink(sibling, link, 'dir');
  await assert.rejects(
    stageCandidateClosure(f.repo, f.output),
    /escapes installed repository closure/
  );
  assert.equal(JSON.parse(await readFile(join(sibling, 'package.json'), 'utf8')).name, 'missing');
});
test('payload links cannot import configuration outside the selected package', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host');
  const privateFixture = join(f.root, 'TEST-not-package-config');
  await writeFile(privateFixture, 'TEST-private-bytes');
  await symlink(privateFixture, join(f.host, 'dist/settings.json'));
  await assert.rejects(stageCandidateClosure(f.repo, f.output), /payload symlink/);
});

const nativeTargets = [
  ['darwin', 'arm64'],
  ['darwin', 'x64'],
  ['linux', 'arm64'],
  ['linux', 'x64'],
  ['win32', 'arm64'],
  ['win32', 'x64'],
] as const;
for (const [platform, arch] of nativeTargets) {
  test(`stages a relocatable ${platform}-${arch} closure without other installed native targets`, async (t) => {
    const f = await fixture(t);
    const sdkName = '@anthropic-ai/claude-agent-sdk';
    const selectedName = `${sdkName}-${platform}-${arch}`;
    const optionalNames = nativeTargets.flatMap(([os, cpu]) => {
      const name = `${sdkName}-${os}-${cpu}`;
      return os === 'linux' ? [name, `${name}-musl`] : [name];
    });
    await f.pkg(f.host, '@agent-teams/legacy-agent-host', { [sdkName]: '1' });
    const sdk = join(f.repo, 'node_modules', sdkName);
    await f.pkg(
      sdk,
      sdkName,
      {},
      {
        optionalDependencies: Object.fromEntries(
          [...optionalNames, 'portable'].map((name) => [name, '1'])
        ),
      }
    );
    await f.pkg(join(f.repo, 'node_modules/portable'), 'portable');
    for (const [os, cpu] of nativeTargets) {
      const suffixes = os === 'linux' ? ['', '-musl'] : [''];
      for (const suffix of suffixes) {
        const name = `${sdkName}-${os}-${cpu}${suffix}`;
        const folder = join(f.repo, 'node_modules', name);
        await f.pkg(folder, name, {}, { os: [os], cpu: [cpu] });
        await writeFile(join(folder, os === 'win32' ? 'claude.exe' : 'claude'), name);
      }
    }
    await writeFile(join(sdk, 'dist/index.js'), `export { value } from '${selectedName}';`);
    await writeFile(join(f.host, 'dist/index.js'), `export { value } from '${sdkName}';`);
    const rows = await stageCandidateClosure(f.repo, f.output, `${platform}-${arch}`);
    const selectedNames =
      platform === 'linux' ? [selectedName, `${selectedName}-musl`] : [selectedName];
    assert.deepEqual(
      rows
        .filter((row) => optionalNames.includes(row.name))
        .map((row) => row.name)
        .sort(),
      selectedNames.sort()
    );
    const sdkRow = rows.find((row) => row.name === sdkName)!;
    assert.deepEqual(
      Object.keys(sdkRow.dependencies).sort(),
      [...selectedNames, 'portable'].sort()
    );
    assert.deepEqual(
      sdkRow.missingOptional,
      optionalNames.filter((name) => !selectedNames.includes(name)).sort()
    );
    assert.equal((await readdir(join(f.output, 'packages'))).length, selectedNames.length + 3);
    for (const name of selectedNames) {
      const row = rows.find((candidate) => candidate.name === name)!;
      assert.equal(
        await readFile(
          join(f.output, row.path, platform === 'win32' ? 'claude.exe' : 'claude'),
          'utf8'
        ),
        name
      );
    }
    await rm(f.repo, { recursive: true });
    assert.equal(
      (await import(pathToFileURL(join(f.output, rows[0]!.path, 'dist/index.js')).href)).value,
      selectedName
    );
  });
}

test('optional target selection honors platform exclusions and unrestricted packages', async (t) => {
  const f = await fixture(t);
  await f.pkg(
    f.host,
    '@agent-teams/legacy-agent-host',
    {},
    {
      optionalDependencies: { 'not-linux': '1', 'not-arm64': '1', any: '1', excluded: '1' },
    }
  );
  await f.pkg(join(f.repo, 'node_modules/not-linux'), 'not-linux', {}, { os: ['!linux'] });
  await f.pkg(join(f.repo, 'node_modules/not-arm64'), 'not-arm64', {}, { cpu: ['!arm64'] });
  await f.pkg(join(f.repo, 'node_modules/any'), 'any', {}, { os: ['any'], cpu: [] });
  await f.pkg(join(f.repo, 'node_modules/excluded'), 'excluded', {}, { cpu: ['x64', '!x64'] });
  const rows = await stageCandidateClosure(f.repo, f.output, 'linux-x64');
  assert.deepEqual(
    rows.map((row) => row.name),
    ['@agent-teams/legacy-agent-host', 'any', 'not-arm64']
  );
  assert.deepEqual(rows[0]!.missingOptional, ['excluded', 'not-linux']);
});

test('required dependencies for another target fail instead of silently disappearing', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host', { native: '1' });
  await f.pkg(join(f.repo, 'node_modules/native'), 'native', {}, { os: ['linux'], cpu: ['x64'] });
  await assert.rejects(
    stageCandidateClosure(f.repo, f.output, 'win32-x64'),
    /Incompatible required dependency for win32-x64/
  );
});

test('foreign optional targets cannot hide dependencies escaping the repository', async (t) => {
  const f = await fixture(t);
  await f.pkg(
    f.host,
    '@agent-teams/legacy-agent-host',
    {},
    { optionalDependencies: { native: '1' } }
  );
  const sibling = join(f.root, 'sibling');
  await f.pkg(sibling, 'native', {}, { os: ['darwin'], cpu: ['arm64'] });
  await mkdir(join(f.repo, 'node_modules'));
  await symlink(sibling, join(f.repo, 'node_modules/native'), 'dir');
  await assert.rejects(
    stageCandidateClosure(f.repo, f.output, 'win32-x64'),
    /escapes installed repository closure/
  );
});

test('rejects an incomplete target before staging files', async (t) => {
  const f = await fixture(t);
  await f.pkg(f.host, '@agent-teams/legacy-agent-host');
  await assert.rejects(
    stageCandidateClosure(f.repo, f.output, 'darwin'),
    /Unsupported Host dependency target/
  );
  await assert.rejects(readdir(f.output), { code: 'ENOENT' });
});
