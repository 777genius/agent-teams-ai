import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import type { createDesktopUiControls } from './desktop-ui-controls.ts';

export const LEGACY_IMPORT_TEAM = 'test-stopped-legacy';
export const LEGACY_IMPORT_LABEL = 'TEST never-launched legacy saved Team';
export const CURRENT_LEGACY_SOURCE_PROMPT = 'TEST_CURRENT_LEGACY_SOLO_ONE';
export const CURRENT_LEGACY_SOURCE_REPLY = 'REPLY_TEST_CURRENT_LEGACY_SOLO_ONE';

/** The stopped legacy corpus owns one original Team namespace, selected through the ordinary Create control. */
export async function selectDesktopStoppedImportSharedHistory(
  ui: Pick<ReturnType<typeof createDesktopUiControls>, 'scrollTo' | 'click' | 'waitRead'>
): Promise<void> {
  const selector = '[data-testid="create-team-page"] #team-project-context-mode';
  await ui.scrollTo(selector, 'original legacy shared history');
  await ui.click(selector, 'open original legacy Team history');
  await ui.click('[role="option"]', 'select original shared legacy scope', 'Shared across projects');
  await ui.waitRead(`document.querySelector('${selector}')?.textContent.trim()==='Shared across projects'`,
    'original shared legacy scope retained before Create');
}

/** Read only the original legacy metadata; a project alias is a different source and never qualifies. */
export async function readDesktopStoppedImportSharedMeta(teamRoot: string): Promise<Record<string, unknown>> {
  const bytes = await readFile(join(teamRoot, 'team.meta.json'));
  assert.ok(bytes.length <= 64 * 1024, 'bounded original legacy metadata');
  const meta: unknown = JSON.parse(bytes.toString('utf8'));
  assert.ok(meta && typeof meta === 'object' && !Array.isArray(meta));
  assert.equal((meta as Record<string, unknown>).projectContextMode, 'shared');
  await assert.rejects(lstat(join(teamRoot, 'project-contexts.json')), { code: 'ENOENT' },
    'the original shared source has no project execution alias');
  return meta as Record<string, unknown>;
}

/** Expected wire value for the existing pinned SDK0.3.305 fixture, never a saved-setting default. */
export function expectedStoppedImportNativeEffort(
  selected: { model: unknown; effort?: unknown }
): unknown {
  if (selected.effort !== undefined) return selected.effort;
  assert.equal(selected.model, 'claude-sonnet-4-6', 'Only the pinned Sonnet default is qualified');
  return 'high';
}

export interface StoppedImportUiSeed {
  sourceKind?: 'captured-stopped-solo';
  priorRun?: { path: string; sha256: string };
  teamName: string;
  displayName: string;
  sourceCardLabel: string;
  taskId: string;
  linkedTaskId: string;
  externalTaskId: string;
  missingTaskId: string;
  blobPath: string;
  sourceMessage: {
    messageId: string;
    image: {
      id: string;
      filename: string;
      mimeType: string;
      path: string;
      size: number;
      sha256: string;
    };
    file: {
      id: string;
      filename: string;
      mimeType: string;
      path: string;
      size: number;
      sha256: string;
    };
  };
  savedSettings: {
    cwd: string;
    providerId: string;
    model: string;
    effort: string;
    fastMode: string;
    prompt: string;
    skipPermissions: boolean;
    syncModelsWithLead: boolean;
    limitContext: boolean;
  };
  roots: string[];
  before: { path: string; sha256: string; sizeBytes: number }[];
}
export type CurrentNativeStoppedImportSeed = Pick<
  StoppedImportUiSeed,
  'teamName' | 'displayName' | 'sourceCardLabel' | 'taskId' | 'roots' | 'before'
> & {
  sourceKind: 'actual-current-native-solo';
  savedSettings: Partial<StoppedImportUiSeed['savedSettings']> &
    Pick<
      StoppedImportUiSeed['savedSettings'],
      'cwd' | 'providerId' | 'model' | 'prompt' | 'skipPermissions'
    >;
  priorRun: { path: string; sha256: string };
  sourceTask: Record<string, unknown>;
  absentRoots: string[];
};
export type DesktopStoppedImportSeed = StoppedImportUiSeed | CurrentNativeStoppedImportSeed;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = async (path: string, value: unknown) =>
  writeFile(path, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });

/** Hash only explicitly isolated legacy source roots, never another project or user storage. */
export async function stoppedImportSourceBytes(root: string, roots: readonly string[]) {
  assert.equal(await realpath(root), root);
  assert.match(basename(root), /^TEST-desktop-backend-[A-Za-z0-9]+$/);
  const files: { path: string; sha256: string; sizeBytes: number }[] = [];
  for (const directory of roots) {
    assert.ok(directory.startsWith(root + '/') && !directory.includes('/../'));
    assert.equal(await realpath(directory), directory);
    const entries = await readdir(directory, {
      recursive: true,
      withFileTypes: true,
    });
    assert.ok(entries.length <= 128);
    for (const entry of entries) {
      assert.ok(!entry.isSymbolicLink());
      if (!entry.isFile()) continue;
      // Application recovery state lives beside the original Team files; it is not source history.
      if (entry.parentPath.split(sep).includes('.team-runtime-recovery')) continue;
      const path = join(entry.parentPath, entry.name);
      const bytes = await readFile(path);
      assert.ok(bytes.length <= 1024 * 1024);
      files.push({ path, sha256: digest(bytes), sizeBytes: bytes.length });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** The pinned native donor's ordinary runtime payload, separate from donor4a and the Host SDK. */
export async function captureCurrentStoppedSourceInputs(directory: string, node: string) {
  const row = (value: unknown): Record<string, unknown> => {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    return value as Record<string, unknown>;
  };
  const read = async (path: string) => row(JSON.parse(await readFile(path, 'utf8')));
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(process.version, 'v24.21.0');
  const root = await realpath(directory);
  const git = (...args: string[]) =>
    execFileSync('/usr/bin/git', ['-C', root, ...args], {
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    }).trim();
  assert.equal(git('rev-parse', '--show-toplevel'), root);
  assert.equal(
    git('status', '--porcelain=v1', '--untracked-files=no'),
    '',
    'native Stop donor is frozen'
  );
  const fileDigest = async (path: string) => digest(await readFile(path));
  const lock = await read(join(root, 'runtime.lock.json'));
  assert.equal(lock.version, '0.0.161');
  const asset = row(row(lock.assets)['darwin-arm64']);
  assert.equal(asset.sha256, '8c436b746dce35eb91e7125b3cc6e3fcbe1965008dded29d4655fb28c4382d7b');
  const cache = await realpath(process.env.LEGACY_DESKTOP_CURRENT_RUNTIME_CACHE!);
  const payload = join(cache, '0.0.161/darwin-arm64/payload-v1');
  const native = await realpath(join(payload, String(asset.binaryName)));
  assert.equal(dirname(native), payload);
  const validator = await import(
    pathToFileURL(join(root, 'scripts/lib/runtime-payload-cache.mjs')).href
  );
  assert.equal(
    await validator.isRuntimePayloadCacheValid(payload, asset.sha256, asset.binaryName),
    true
  );
  const electronPackage = createRequire(join(root, 'package.json')).resolve(
    'electron/package.json'
  );
  const relative = (await readFile(join(dirname(electronPackage), 'path.txt'), 'utf8')).trim();
  assert.equal(relative, 'Electron.app/Contents/MacOS/Electron');
  const electron = await realpath(join(dirname(electronPackage), 'dist', relative));
  return {
    root,
    commit: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    files: await Promise.all(
      ['package.json', 'pnpm-lock.yaml', 'runtime.lock.json'].map(async (path) => ({
        path,
        sha256: await fileDigest(join(root, path)),
      }))
    ),
    node: { path: node, version: process.version, sha256: await fileDigest(node) },
    electron: {
      path: electron,
      version: (await read(electronPackage)).version,
      sha256: await fileDigest(electron),
    },
    runtime: {
      path: native,
      version: lock.version,
      cliVersion: lock.cliVersion,
      archiveSha256: asset.sha256,
      sha256: await fileDigest(native),
      cacheValidated: true,
    },
  };
}

/** Synthetic saved legacy records; optional prior-run setup uses actual captured TEST child Stop. */
export async function prepareDesktopStoppedImport(
  root: string,
  options: { priorRun?: boolean; node?: string } = {}
): Promise<void> {
  assert.equal(await realpath(root), root);
  assert.match(basename(root), /^TEST-desktop-backend-[A-Za-z0-9]+$/);
  const team = join(root, 'claude/teams', LEGACY_IMPORT_TEAM);
  const tasks = join(root, 'claude/tasks', LEGACY_IMPORT_TEAM);
  const attachments = join(root, 'userData/data/attachments', LEGACY_IMPORT_TEAM);
  const taskAttachments = join(root, 'userData/data/task-attachments', LEGACY_IMPORT_TEAM);
  for (const directory of [team, tasks, attachments, taskAttachments])
    await mkdir(directory, { recursive: true, mode: 0o700 });
  const savedSettings = {
    cwd: join(root, 'workspace'),
    providerId: 'anthropic',
    model: 'claude-sonnet-4-6',
    effort: 'low',
    fastMode: 'off',
    prompt: options.priorRun
      ? 'TEST prior-run saved prompt'
      : 'TEST imported saved prompt; never submit this prompt',
    skipPermissions: false,
    syncModelsWithLead: false,
    limitContext: true,
  };
  // Exact legacy createTeamConfig save-only output: no config.json or persisted synthetic lead.
  await json(join(team, 'team.meta.json'), {
    version: 1,
    ...savedSettings,
    displayName: options.priorRun ? 'TEST captured-stopped solo legacy Team' : LEGACY_IMPORT_LABEL,
    description: 'TEST configured data without native launch history',
    createdAt: 1792713600000,
  });
  await json(join(team, 'members.meta.json'), {
    version: 1,
    members: [
      {
        name: 'alice',
        agentType: 'general-purpose',
        model: savedSettings.model,
        providerId: 'anthropic',
        providerBackendId: 'cli-sdk',
        effort: 'low',
        fastMode: 'off',
        role: 'TEST developer',
        workflow: 'TEST saved member workflow',
        color: 'blue',
        joinedAt: 1792713600000,
      },
    ],
  });
  const taskId = 'TEST-legacy-task-a',
    linkedTaskId = 'TEST-legacy-task-b';
  const internal = {
    taskId: linkedTaskId,
    displayId: '18',
    teamName: LEGACY_IMPORT_TEAM,
  };
  const external = {
    taskId: 'TEST-external-task',
    displayId: '99',
    teamName: 'test-desktop-backend',
  };
  const missing = {
    taskId: 'TEST-missing-task',
    displayId: '100',
    teamName: LEGACY_IMPORT_TEAM,
  };
  const href = (ref: typeof internal) =>
    `task://${ref.taskId}?team=${encodeURIComponent(ref.teamName)}&display=${ref.displayId}`;
  await mkdir(join(taskAttachments, taskId), { mode: 0o700 });
  const blobPath = join(taskAttachments, taskId, 'TEST-task-blob--saved-note.txt');
  const blob = 'TEST original task attachment bytes\n';
  await writeFile(blobPath, blob, { mode: 0o600, flag: 'wx' });
  const messageId = 'TEST-legacy-source-message';
  await mkdir(join(attachments, messageId), { mode: 0o700 });
  const sourceBytes = {
    image: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8DwHwQBEPgD/U6VwW8AAAAASUVORK5CYII=',
      'base64'
    ),
    file: Buffer.from('TEST original source message download bytes\n'),
  };
  const sourceMessage = {
    messageId,
    image: {
      id: 'TEST-source-image',
      filename: 'source-original.png',
      mimeType: 'image/png',
      path: join(attachments, messageId, 'TEST-source-image--source-original.png'),
      size: sourceBytes.image.length,
      sha256: digest(sourceBytes.image),
    },
    file: {
      id: 'TEST-source-file',
      filename: 'source-original.txt',
      mimeType: 'text/plain',
      path: join(attachments, messageId, 'TEST-source-file--source-original.txt'),
      size: sourceBytes.file.length,
      sha256: digest(sourceBytes.file),
    },
  };
  for (const key of ['image', 'file'] as const)
    await writeFile(sourceMessage[key].path, sourceBytes[key], {
      mode: 0o600,
      flag: 'wx',
    });
  await json(join(tasks, taskId + '.json'), {
    id: taskId,
    displayId: '17',
    subject: 'TEST imported legacy Task with original comment and attachment',
    sourceMessageId: messageId,
    sourceMessage: {
      text: 'TEST existing imported source-message context',
      from: 'user',
      timestamp: '2026-10-23T00:00:00.000Z',
      source: 'user_sent',
      attachments: (['image', 'file'] as const).map((key) => {
        const { path, sha256: _sha, ...metadata } = sourceMessage[key];
        return { ...metadata, filePath: path };
      }),
    },
    status: 'pending',
    owner: 'alice',
    description: `Internal [#18](${href(internal)}), external [#99](${href(external)}), missing [#100](${href(missing)})`,
    descriptionTaskRefs: [internal, external, missing],
    prompt: `TEST separate task prompt [#18](${href(internal)})`,
    promptTaskRefs: [internal],
    related: [linkedTaskId],
    blocks: [],
    blockedBy: [],
    comments: [
      {
        id: 'TEST-legacy-comment',
        type: 'regular',
        author: 'user',
        text: 'TEST retained comment with source-qualified links',
        createdAt: '2026-10-23T00:00:00.000Z',
        taskRefs: [external, missing],
      },
    ],
    attachments: [
      {
        id: 'TEST-task-blob',
        filename: 'saved-note.txt',
        mimeType: 'text/plain',
        size: Buffer.byteLength(blob),
        filePath: blobPath,
      },
    ],
    historyEvents: [],
  });
  await json(join(tasks, linkedTaskId + '.json'), {
    id: linkedTaskId,
    displayId: '18',
    subject: 'TEST imported internal referenced Task',
    status: 'completed',
    related: [taskId],
    blocks: [],
    blockedBy: [],
    comments: [],
    attachments: [],
    historyEvents: [],
  });
  if (options.priorRun) {
    assert.ok(options.node, 'explicit captured TEST Node for source preparation');
    const loader = createRequire(import.meta.url).resolve('tsx');
    execFileSync(
      options.node,
      ['--import', loader, join(import.meta.dirname, 'desktop-stopped-import-prior-run.ts'), root],
      {
        cwd: join(import.meta.dirname, '../..'),
        timeout: 20_000,
        maxBuffer: 128 * 1024,
        env: {
          HOME: join(root, 'home'),
          CLAUDE_ROOT: join(root, 'claude'),
          AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: join(root, 'claude'),
          PATH: '/usr/bin:/bin',
          TMPDIR: join(root, 'tmp'),
        },
      }
    );
  }
  const roots = [team, tasks, attachments, taskAttachments];
  const seed: StoppedImportUiSeed = {
    teamName: LEGACY_IMPORT_TEAM,
    displayName: options.priorRun ? 'TEST captured-stopped solo legacy Team' : LEGACY_IMPORT_LABEL,
    sourceCardLabel: options.priorRun ? LEGACY_IMPORT_TEAM : LEGACY_IMPORT_LABEL,
    ...(options.priorRun
      ? {
          sourceKind: 'captured-stopped-solo' as const,
          priorRun: {
            path: join(root, 'stopped-import-prior-run.json'),
            sha256: digest(await readFile(join(root, 'stopped-import-prior-run.json'))),
          },
        }
      : {}),
    taskId,
    linkedTaskId,
    externalTaskId: external.taskId,
    missingTaskId: missing.taskId,
    blobPath,
    sourceMessage,
    savedSettings,
    roots,
    before: await stoppedImportSourceBytes(root, roots),
  };
  await json(join(root, 'stopped-import-ui-seed.json'), seed);
}

export async function readDesktopStoppedImportSeed(
  root: string
): Promise<DesktopStoppedImportSeed> {
  const seed = JSON.parse(
    await readFile(join(root, 'stopped-import-ui-seed.json'), 'utf8')
  ) as DesktopStoppedImportSeed;
  assert.equal(seed.teamName, LEGACY_IMPORT_TEAM);
  assert.equal(seed.sourceCardLabel, seed.sourceKind ? LEGACY_IMPORT_TEAM : seed.displayName);
  assert.equal(seed.savedSettings.cwd, join(root, 'workspace'));
  const roots = [
    join(root, 'claude/teams', LEGACY_IMPORT_TEAM),
    join(root, 'claude/tasks', LEGACY_IMPORT_TEAM),
    join(root, 'userData/data/attachments', LEGACY_IMPORT_TEAM),
    join(root, 'userData/data/task-attachments', LEGACY_IMPORT_TEAM),
  ];
  if (seed.sourceKind === 'actual-current-native-solo') {
    assert.deepEqual(
      seed.roots.filter((path) => !roots.includes(path)),
      []
    );
    assert.ok(seed.roots.includes(roots[0]!) && seed.roots.includes(roots[1]!));
    assert.deepEqual(
      seed.absentRoots,
      roots.filter((path) => !seed.roots.includes(path))
    );
    assert.equal(seed.sourceTask.id, seed.taskId);
  } else assert.deepEqual(seed.roots, roots);
  return seed;
}

/** Read-only TEST diagnostics: no proof publication, process lookup, repair, or Launch retry. */
export async function readStoppedImportSourceDiagnostics(
  root: string,
  options: { node: string; electron: string }
): Promise<Record<string, unknown>> {
  assert.equal(await realpath(root), root);
  assert.match(basename(root), /^TEST-desktop-backend-[A-Za-z0-9]+$/);
  for (const executable of [options.node, options.electron])
    assert.equal(await realpath(executable), executable);
  const environment = {
    HOME: join(root, 'home'),
    CLAUDE_ROOT: join(root, 'claude'),
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: join(root, 'claude'),
    PATH: '/usr/bin:/bin',
    TMPDIR: join(root, 'tmp'),
  };
  const inspect = String.raw`
    const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
    const root=process.argv[1];
    if(!/^TEST-desktop-backend-[A-Za-z0-9]+$/.test(path.basename(root))||fs.realpathSync(root)!==root)throw Error('Invalid TEST root');
    const team=path.join(root,'claude/teams/test-stopped-legacy');
    const stat=fs.lstatSync(team),big=fs.lstatSync(team,{bigint:true});
    if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Invalid TEST source directory');
    const names=fs.readdirSync(team).sort();if(names.length>128)throw Error('TEST census bound');
    const files=names.map(name=>{const file=path.join(team,name),s=fs.lstatSync(file);if(s.isSymbolicLink())throw Error('TEST source symlink');if(!s.isFile())return {name,kind:'directory'};if(s.size>1024*1024)throw Error('TEST source byte bound');return {name,sizeBytes:s.size,nlink:s.nlink,dev:s.dev,ino:s.ino,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};});
    const read=name=>{try{return JSON.parse(fs.readFileSync(path.join(team,name),'utf8'))}catch(error){return {readError:error.code||error.message}}};
    process.stdout.write(JSON.stringify({nodeVersion:process.versions.node,electronVersion:process.versions.electron,
      directory:{dev:stat.dev,ino:stat.ino,birthtimeMs:stat.birthtimeMs,birthtimeNs:String(big.birthtimeNs)},
      launchState:read('launch-state.json'),freshness:read('launch-freshness.json'),stopped:read('launch-stopped.json'),files}));
  `;
  const execute = (executable: string, args: string[], electron = false, cwd = root) => {
    try {
      return JSON.parse(
        execFileSync(executable, args, {
          cwd,
          timeout: 10_000,
          maxBuffer: 128 * 1024,
          encoding: 'utf8',
          env: { ...environment, ...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
        })
      ) as unknown;
    } catch (error) {
      return { diagnosticError: error instanceof Error ? error.message : String(error) };
    }
  };
  return {
    node: execute(options.node, ['-e', inspect, root]),
    electron: execute(options.electron, ['-e', inspect, root], true),
    canonicalNodeRead: execute(
      options.node,
      [
        '--import',
        createRequire(import.meta.url).resolve('tsx'),
        join(import.meta.dirname, 'desktop-stopped-import-prior-run.ts'),
        root,
        '--read-only',
      ],
      false,
      join(import.meta.dirname, '../..')
    ),
  };
}

/** Closed facts from existing UI steps only; this projection never performs a read or retry. */
export function projectCurrentStoppedProducerFailure(options: {
  phase: string;
  source: unknown;
  model: {
    readonly failures: readonly string[];
    readonly currentLegacyCatalogRequests?: number;
    readonly currentLegacyTurns?: readonly unknown[];
    readonly currentLegacyProbes?: readonly unknown[];
  };
  captured: readonly unknown[];
  steps: readonly Record<string, unknown>[];
}) {
  const phases = ['connect', 'create-form', 'model-selection', 'launch-settings', 'create-launch',
    'source-identity', 'reply', 'stop', 'create-task', 'stop-proof', 'quit', 'oracle-drain', 'source-capture'];
  const count = (value: unknown, cap: number) =>
    Array.isArray(value) && value.length <= cap ? value.length : null;
  const catalogCount = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9 ? value : null;
  const exceeded = options.model.failures[0] === 'bounded original legacy catalog reads';
  return {
    phase: phases.includes(options.phase) ? options.phase : 'unknown',
    source: options.source,
    catalogLimitExceeded: exceeded ? true : null,
    catalogReadsAtLeast: exceeded ? 9 : null,
    catalogRequests: catalogCount(options.model.currentLegacyCatalogRequests),
    catalogByPhase: phases.flatMap(phase => {
      const steps = options.steps.filter(step => step.producerPhase === phase);
      return steps.length ? [{ phase,
        first: catalogCount(steps[0]!.catalogRequests),
        last: catalogCount(steps.at(-1)!.catalogRequests) }] : [];
    }),
    nativeBusinessCount: count(options.model.currentLegacyTurns, 1),
    modelProbeCount: count(options.model.currentLegacyProbes, 8),
    capturedNativeCount: count(options.captured, 32),
    capturedNativeOverflow: options.captured.length > 32,
  };
}
