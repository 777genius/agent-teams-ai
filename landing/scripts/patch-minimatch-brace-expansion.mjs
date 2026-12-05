import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const legacyImportPattern =
  /^[\t ]*(var|const)[\t ]+expand[\t ]*=[\t ]*require\(['"]brace-expansion['"]\);?[\t ]*$/m;
const compatibilityImportPattern =
  /^[\t ]*(?:var|const)[\t ]+braceExpansion[\t ]*=[\t ]*require\(['"]brace-expansion['"]\);?[\t ]*\r?\n[\t ]*(?:var|const)[\t ]+expand[\t ]*=[\t ]*typeof[\t ]+braceExpansion[\t ]*===[\t ]*['"]function['"][\t ]*\r?\n[\t ]*\?[\t ]*braceExpansion[\t ]*\r?\n[\t ]*:[\t ]*braceExpansion\.expand;?[\t ]*$/m;

export function rewriteLegacyMinimatchSource(source, packagePath) {
  const match = source.match(legacyImportPattern);
  if (!match) {
    if (compatibilityImportPattern.test(source)) {
      return { patched: false, source };
    }

    throw new Error(
      `[landing postinstall] unsupported brace-expansion import in ${packagePath}/minimatch.js`,
    );
  }

  const declaration = match[1];
  const compatibilityImport = [
    `${declaration} braceExpansion = require('brace-expansion')`,
    `${declaration} expand = typeof braceExpansion === 'function'`,
    '  ? braceExpansion',
    '  : braceExpansion.expand',
  ].join('\n');
  const updatedSource = source.replace(legacyImportPattern, compatibilityImport);

  if (!compatibilityImportPattern.test(updatedSource)) {
    throw new Error(
      `[landing postinstall] failed to build compatibility import for ${packagePath}/minimatch.js`,
    );
  }

  return { patched: true, source: updatedSource };
}

export function stageFileReplacement(filePath, source) {
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp.cjs`;

  try {
    const mode = statSync(filePath).mode & 0o777;
    writeFileSync(temporaryPath, source, { encoding: 'utf8', flag: 'wx', mode });
    return temporaryPath;
  } catch (error) {
    if (existsSync(temporaryPath)) {
      unlinkSync(temporaryPath);
    }
    throw error;
  }
}

export function writeFileAtomically(filePath, source) {
  const temporaryPath = stageFileReplacement(filePath, source);

  try {
    renameSync(temporaryPath, filePath);
  } finally {
    if (existsSync(temporaryPath)) {
      unlinkSync(temporaryPath);
    }
  }
}

export function verifyLegacyMinimatchEntrypoint(entrypointPath, packagePath) {
  try {
    const requireFromEntrypoint = createRequire(entrypointPath);
    const minimatch = requireFromEntrypoint(entrypointPath);
    const expanded = minimatch.braceExpand?.('{left,right}');

    if (
      typeof minimatch !== 'function' ||
      !Array.isArray(expanded) ||
      expanded.join(',') !== 'left,right' ||
      minimatch('left', '{left,right}') !== true ||
      minimatch('other', '{left,right}') !== false
    ) {
      throw new Error('unexpected minimatch brace expansion result');
    }
  } catch (error) {
    throw new Error(
      `[landing postinstall] compatibility verification failed for ${packagePath}/minimatch.js`,
      { cause: error },
    );
  }
}

function getLegacyLockfileEntries(lockfile) {
  return Object.entries(lockfile.packages ?? {}).flatMap(([packagePath, metadata]) => {
    if (!packagePath.endsWith('/minimatch') || !metadata.dependencies?.['brace-expansion']) {
      return [];
    }

    const version = String(metadata.version);
    const majorVersion = Number.parseInt(version.split('.')[0], 10);
    if (!Number.isInteger(majorVersion) || majorVersion > 5) {
      return [];
    }

    return [{ packagePath, version }];
  });
}

function assertPathWithin(parentPath, candidatePath) {
  const relativePath = relative(parentPath, candidatePath);
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`[landing postinstall] linked minimatch escaped npm store: ${candidatePath}`);
  }
}

function findLinkedLegacyMinimatchTargets(landingRoot, expectedEntries) {
  const storeRoot = join(landingRoot, 'node_modules/.store');
  const realStoreRoot = realpathSync(storeRoot);
  const expectedVersions = new Set(expectedEntries.map(({ version }) => version));
  const discoveredVersions = new Set();
  const targetsByRealPath = new Map();

  for (const entry of readdirSync(storeRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('minimatch@')) {
      continue;
    }

    const packageDirectory = join(storeRoot, entry.name, 'node_modules/minimatch');
    const packageJsonPath = join(packageDirectory, 'package.json');
    if (!existsSync(packageJsonPath)) {
      continue;
    }

    const metadata = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const version = String(metadata.version);
    const majorVersion = Number.parseInt(version.split('.')[0], 10);
    if (
      metadata.name !== 'minimatch' ||
      !Number.isInteger(majorVersion) ||
      majorVersion > 5 ||
      !metadata.dependencies?.['brace-expansion']
    ) {
      continue;
    }
    if (!expectedVersions.has(version)) {
      throw new Error(
        `[landing postinstall] unexpected linked legacy minimatch version: ${version}`,
      );
    }

    const realPackageDirectory = realpathSync(packageDirectory);
    assertPathWithin(realStoreRoot, realPackageDirectory);
    discoveredVersions.add(version);
    targetsByRealPath.set(realPackageDirectory, {
      entrypointPath: join(realPackageDirectory, 'minimatch.js'),
      packagePath: relative(landingRoot, realPackageDirectory),
    });
  }

  for (const expectedVersion of expectedVersions) {
    if (!discoveredVersions.has(expectedVersion)) {
      throw new Error(
        `[landing postinstall] missing linked legacy minimatch version: ${expectedVersion}`,
      );
    }
  }

  return [...targetsByRealPath.values()];
}

export function findLegacyMinimatchTargets({
  installStrategy = process.env.npm_config_install_strategy,
  landingRoot,
  lockfile,
}) {
  const expectedEntries = getLegacyLockfileEntries(lockfile);
  const storeRoot = join(landingRoot, 'node_modules/.store');
  const logicalTargets = expectedEntries.map(({ packagePath }) => ({
    entrypointPath: join(landingRoot, packagePath, 'minimatch.js'),
    packagePath,
  }));
  const existingLogicalTargetCount = logicalTargets.filter(({ entrypointPath }) =>
    existsSync(entrypointPath),
  ).length;
  const hasAllLogicalTargets = existingLogicalTargetCount === logicalTargets.length;
  const hasNoLogicalTargets = existingLogicalTargetCount === 0;
  const shouldUseLinkedLayout =
    installStrategy === 'linked' ||
    (installStrategy === undefined &&
      expectedEntries.length > 0 &&
      hasNoLogicalTargets &&
      existsSync(storeRoot));

  if (shouldUseLinkedLayout) {
    if (!existsSync(storeRoot)) {
      throw new Error('[landing postinstall] npm linked store is missing');
    }
    return findLinkedLegacyMinimatchTargets(landingRoot, expectedEntries);
  }
  if (installStrategy === undefined && !hasAllLogicalTargets && !hasNoLogicalTargets) {
    throw new Error('[landing postinstall] ambiguous npm minimatch install layout');
  }

  return logicalTargets.map(({ entrypointPath, packagePath }) => {
    if (!existsSync(entrypointPath)) {
      throw new Error(`[landing postinstall] missing legacy minimatch entrypoint: ${packagePath}`);
    }
    return { entrypointPath, packagePath };
  });
}

export function patchInstalledLegacyMinimatch({
  installStrategy,
  landingRoot,
  lockfile,
  verifyEntrypoint = verifyLegacyMinimatchEntrypoint,
}) {
  let verifiedLegacyCount = 0;
  const stagedReplacements = [];

  try {
    const targets = findLegacyMinimatchTargets({ installStrategy, landingRoot, lockfile });
    for (const { entrypointPath, packagePath } of targets) {
      const result = rewriteLegacyMinimatchSource(
        readFileSync(entrypointPath, 'utf8'),
        packagePath,
      );
      if (result.patched) {
        const temporaryPath = stageFileReplacement(entrypointPath, result.source);
        stagedReplacements.push({ entrypointPath, temporaryPath });
        verifyEntrypoint(temporaryPath, packagePath);
      } else {
        verifyEntrypoint(entrypointPath, packagePath);
      }
      verifiedLegacyCount += 1;
    }

    for (const { entrypointPath, temporaryPath } of stagedReplacements) {
      renameSync(temporaryPath, entrypointPath);
    }

    return { patchedCount: stagedReplacements.length, verifiedLegacyCount };
  } finally {
    for (const { temporaryPath } of stagedReplacements) {
      if (existsSync(temporaryPath)) {
        unlinkSync(temporaryPath);
      }
    }
  }
}

// Share exact file custody with the workspace patch and the fresh-process npm verifier.
const nodePreGypCompatibility = JSON.parse(
  readFileSync(new URL('../../scripts/ci/transitive-security-compatibility.json', import.meta.url), 'utf8'),
).find(({ name, version }) => name === '@mapbox/node-pre-gyp' && version === '2.0.3');
if (!nodePreGypCompatibility) throw new Error('Missing pinned node-pre-gyp compatibility manifest');
const nodePreGypFiles = Object.fromEntries(
  nodePreGypCompatibility.files.map(({ path, original, patched }) => [path, { before: original, after: patched }]),
);
const sourceHash = (source) => createHash('sha256').update(source).digest('hex');
const tarCompatibilityError = (message) => new Error(`[landing postinstall] tar compatibility: ${message}`);

/** Apply only this pinned file's exact-context hunks; the final digest pins the entire result. */
export function rewritePinnedNodePreGypFile(source, filePath) {
  const hashes = nodePreGypFiles[filePath];
  if (!hashes) throw tarCompatibilityError(`unsupported file ${filePath}`);
  const digest = sourceHash(source);
  if (digest === hashes.after) return { patched: false, source };
  if (digest !== hashes.before) throw tarCompatibilityError(`unexpected source ${filePath}`);
  const patch = readFileSync(new URL('../../patches/@mapbox__node-pre-gyp@2.0.3.patch', import.meta.url), 'utf8');
  const marker = `diff --git a/${filePath} b/${filePath}\n`;
  const sections = patch.split(marker);
  if (sections.length !== 2) throw tarCompatibilityError(`missing unique patch ${filePath}`);
  const section = sections[1].split('\ndiff --git ')[0].replace(/\n$/u, '').split('\n');
  if (section[0] !== `--- a/${filePath}` || section[1] !== `+++ b/${filePath}`)
    throw tarCompatibilityError(`invalid patch headers ${filePath}`);
  const original = source.slice(0, -1).split('\n'), result = [];
  let position = 0, line = 2;
  while (line < section.length) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(section[line++]);
    if (!hunk) throw tarCompatibilityError(`invalid patch hunk ${filePath}`);
    const start = Number(hunk[1]) - 1, oldCount = Number(hunk[2] ?? 1), newCount = Number(hunk[4] ?? 1);
    if (start < position || start > original.length) throw tarCompatibilityError(`overlapping patch ${filePath}`);
    result.push(...original.slice(position, start));
    position = start;
    if (result.length !== Number(hunk[3]) - 1) throw tarCompatibilityError(`invalid patched position ${filePath}`);
    let consumed = 0, written = 0;
    while (consumed < oldCount || written < newCount) {
      const change = section[line++];
      if (change === undefined || ![' ', '-', '+'].includes(change[0]))
        throw tarCompatibilityError(`incomplete patch ${filePath}`);
      if (change[0] !== '+') {
        if (original[position++] !== change.slice(1)) throw tarCompatibilityError(`patch context mismatch ${filePath}`);
        consumed += 1;
      }
      if (change[0] !== '-') { result.push(change.slice(1)); written += 1; }
      if (consumed > oldCount || written > newCount) throw tarCompatibilityError(`invalid patch counts ${filePath}`);
    }
  }
  const updated = [...result, ...original.slice(position)].join('\n') + '\n';
  if (sourceHash(updated) !== hashes.after) throw tarCompatibilityError(`invalid patched digest ${filePath}`);
  return { patched: true, source: updated };
}

/** The standalone npm install uses the same pinned patch as the root pnpm install. */
export function findNodePreGypTargets({ installStrategy = process.env.npm_config_install_strategy, landingRoot, lockfile }) {
  const expected = Object.entries(lockfile.packages ?? {}).filter(([path]) => path.endsWith('/@mapbox/node-pre-gyp'));
  if (expected.some(([, metadata]) => metadata.version !== '2.0.3'))
    throw tarCompatibilityError('unexpected locked @mapbox/node-pre-gyp version');
  if (expected.length === 0) return [];
  const modulesRoot = realpathSync(join(landingRoot, 'node_modules'));
  const targets = new Set();
  const inspect = (directory, boundary = modulesRoot) => {
    const actual = realpathSync(directory), within = relative(boundary, actual);
    if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within))
      throw tarCompatibilityError('package escaped its install root');
    const metadata = JSON.parse(readFileSync(join(actual, 'package.json'), 'utf8'));
    if (metadata.name !== '@mapbox/node-pre-gyp' || metadata.version !== '2.0.3')
      throw tarCompatibilityError(`unexpected installed metadata ${directory}`);
    for (const filePath of Object.keys(nodePreGypFiles)) {
      const actualFile = realpathSync(join(actual, filePath)), withinPackage = relative(actual, actualFile);
      if (withinPackage === '..' || withinPackage.startsWith(`..${sep}`) || isAbsolute(withinPackage))
        throw tarCompatibilityError(`file escaped its package ${filePath}`);
    }
    targets.add(actual);
  };
  const logical = expected.map(([path]) => join(landingRoot, path));
  const existing = logical.filter(directory => existsSync(join(directory, 'package.json')));
  const storeRoot = join(landingRoot, 'node_modules/.store');
  const linked = installStrategy === 'linked' || installStrategy === undefined &&
    existing.length === 0 && existsSync(storeRoot);
  if (!linked && existing.length !== logical.length)
    throw tarCompatibilityError(existing.length ? 'ambiguous npm install layout' : 'missing installed package');
  for (const directory of existing) inspect(directory);
  if (linked && !existsSync(storeRoot)) throw tarCompatibilityError('npm linked store is missing');
  let stored = 0;
  if (existsSync(storeRoot)) {
    const boundary = realpathSync(storeRoot);
    for (const entry of readdirSync(storeRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const directory = join(storeRoot, entry.name, 'node_modules/@mapbox/node-pre-gyp');
      if (!existsSync(join(directory, 'package.json'))) continue;
      inspect(directory, boundary);
      stored += 1;
    }
  }
  if (linked && stored === 0) throw tarCompatibilityError('missing linked package');
  return [...targets];
}

export function patchInstalledNodePreGyp({ installStrategy, landingRoot, lockfile }) {
  // Validate all versions and source bytes before staging or changing any installed copy.
  const targets = findNodePreGypTargets({ installStrategy, landingRoot, lockfile });
  const changes = targets.flatMap(directory => Object.keys(nodePreGypFiles).flatMap(filePath => {
    const entrypointPath = join(directory, filePath);
    const result = rewritePinnedNodePreGypFile(readFileSync(entrypointPath, 'utf8'), filePath);
    return result.patched ? [{ entrypointPath, source: result.source }] : [];
  }));
  const staged = [];
  try {
    for (const change of changes)
      staged.push({ ...change, temporaryPath: stageFileReplacement(change.entrypointPath, change.source) });
    for (const { entrypointPath, temporaryPath } of staged) renameSync(temporaryPath, entrypointPath);
    return { verifiedPackages: targets.length, patchedFiles: changes.length };
  } finally {
    for (const { temporaryPath } of staged) if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  if ((process.env.npm_config_user_agent ?? '').startsWith('pnpm/')) {
    console.log(
      '[landing postinstall] skipped npm layout patch; pnpm patchedDependencies handles compatibility',
    );
    process.exit(0);
  }

  const lockfile = JSON.parse(
    readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'),
  );
  const landingRoot = fileURLToPath(new URL('..', import.meta.url));
  const result = patchInstalledLegacyMinimatch({ landingRoot, lockfile });
  const tarResult = patchInstalledNodePreGyp({ landingRoot, lockfile });

  console.log(
    `[landing postinstall] verified ${result.verifiedLegacyCount} legacy minimatch entries, patched ${result.patchedCount}`,
  );
  console.log(`[landing postinstall] verified ${tarResult.verifiedPackages} node-pre-gyp packages, patched ${tarResult.patchedFiles} tar consumer files`);
}
