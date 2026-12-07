import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
// Git for Windows maps /dev/null itself; Node's Win32 device path is rejected by Git.
const gitNull = '/dev/null';
export const ORIGINAL_PIN = {
  repository: 'https://github.com/theexperiencecompany/inflight.git',
  commit: '55f9859add5a5e968b5af95940d7ab7524abef64',
  tree: '61b4888eabff7e3259f5a640f9dc32bd06aacdb9',
  demoSha256: '4973de62717c7f5a1835ab476c4ff0cf16053f7c62be03bbea511c8ec695605f',
  fontSha256: '9fcf83756500769576e7253bc6dac94ddfa16769468faa8edecf416a60b12d8c',
} as const;

export interface OriginalFixture {
  source: string;
  dist: string;
  demoPath: string;
  demo: Record<string, unknown>;
  clock: number;
  versions: Record<string, string>;
}

/** Explicit E10-only retrieval. Normal build/pack never invokes this function. */
export async function prepareOriginalFixture(
  root: string,
  log: (value: string) => void
): Promise<OriginalFixture> {
  const source = process.env.PR_MONITOR_E2E_ORIGINAL_SOURCE
    ? await realpath(process.env.PR_MONITOR_E2E_ORIGINAL_SOURCE)
    : path.join(root, 'pinned-original');
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
    ),
    CI: 'true',
    VITE_INFLIGHT_DEMO: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: gitNull,
    GIT_CONFIG_NOSYSTEM: '1',
  };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  async function run(command: string, args: string[], cwd: string): Promise<string> {
    const result = await exec(command, args, {
      cwd,
      env,
      timeout: 15 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    log(result.stdout + result.stderr);
    return result.stdout.trim();
  }
  if (!process.env.PR_MONITOR_E2E_ORIGINAL_SOURCE) {
    await mkdir(source);
    await run('git', ['init', '--quiet'], source);
    await run(
      'git',
      [
        '-c',
        'core.hooksPath=' + gitNull,
        'fetch',
        '--depth=1',
        ORIGINAL_PIN.repository,
        ORIGINAL_PIN.commit,
      ],
      source
    );
    await run(
      'git',
      ['-c', 'core.hooksPath=' + gitNull, 'checkout', '--detach', ORIGINAL_PIN.commit],
      source
    );
  }
  assert.equal(
    await run('git', ['rev-parse', 'HEAD'], source),
    ORIGINAL_PIN.commit,
    'Original source commit differs'
  );
  assert.equal(
    await run('git', ['rev-parse', 'HEAD^{tree}'], source),
    ORIGINAL_PIN.tree,
    'Original source tree differs'
  );
  assert.equal(
    await run('git', ['status', '--porcelain', '--untracked-files=no'], source),
    '',
    'Original tracked source must stay unchanged'
  );
  const demoPath = path.join(source, 'public/demo-snapshot.json');
  const demoBytes = await readFile(demoPath);
  assert.equal(createHash('sha256').update(demoBytes).digest('hex'), ORIGINAL_PIN.demoSha256);
  assert.equal(
    createHash('sha256')
      .update(await readFile(path.join(source, 'public/fonts/AlloVariable.woff2')))
      .digest('hex'),
    ORIGINAL_PIN.fontSha256
  );
  const demo: unknown = JSON.parse(demoBytes.toString());
  assert(isRecord(demo) && typeof demo.generatedAt === 'string' && Array.isArray(demo.prs));
  const clock = Date.parse(demo.generatedAt);
  assert(Number.isFinite(clock));
  const pnpm = async (args: string[]) => {
    assert(
      args.every((arg) => /^[a-z-]+$/.test(arg)),
      'Only fixed pnpm fixture commands are accepted'
    );
    return process.platform === 'win32'
      ? run(env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'pnpm ' + args.join(' ')], source)
      : run('pnpm', args, source);
  };
  const pnpmVersion = await pnpm(['--version']);
  // The Desktop CI toolchain is pinned by its own packageManager/.node-version.
  // The original lockfile and its React/toolchain dependencies remain frozen.
  await pnpm(['install', '--frozen-lockfile']);
  await pnpm(['build']);
  assert.equal(
    await run('git', ['status', '--porcelain', '--untracked-files=no'], source),
    '',
    'Original build modified its pinned source/lockfile'
  );
  const versions: Record<string, string> = {
    node: process.version,
    pnpm: pnpmVersion,
    originalRequestedPnpm: '12.18.0',
  };
  for (const dependency of [
    'react',
    'react-dom',
    '@heroui/react',
    '@heroui/styles',
    'typescript',
    'vite-plus',
  ]) {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(source, 'node_modules', dependency, 'package.json'), 'utf8')
    );
    assert(isRecord(manifest) && typeof manifest.version === 'string');
    versions[dependency] = manifest.version;
  }
  for (const dependency of ['react', 'react-dom']) {
    const manifest: unknown = JSON.parse(
      await readFile(
        new URL(`../../../node_modules/${dependency}/package.json`, import.meta.url),
        'utf8'
      )
    );
    assert(isRecord(manifest) && typeof manifest.version === 'string');
    versions[`embedded-${dependency}`] = manifest.version;
  }
  assert.equal(versions.react, '19.3.1');
  assert.equal(versions['@heroui/react'], '3.2.8');
  return { source, dist: path.join(source, 'dist'), demoPath, demo, clock, versions };
}

export interface OriginalServer {
  url: string;
  setSnapshot(snapshot: Record<string, unknown>): void;
  holdRefresh(): void;
  pendingRefreshCount(): number;
  finishRefresh(status: 200 | 503): void;
  close(): Promise<void>;
}

/** Read-only, loopback-only serving of the independently built pinned original. */
export async function serveOriginalFixture(fixture: OriginalFixture): Promise<OriginalServer> {
  const dist = await realpath(fixture.dist);
  let snapshot = JSON.stringify(fixture.demo);
  let holdRefresh = false;
  const pendingRefresh: ServerResponse[] = [];
  const server: Server = createServer((request, response) => {
    void (async () => {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      if (request.method === 'POST' && pathname === '/api/refresh') {
        // This owns only the visual fixture callback. No repository/account data
        // are accepted, and both unchanged RefreshButtons use the same outcome.
        response.setHeader('access-control-allow-origin', '*');
        response.setHeader('cache-control', 'no-store');
        if (holdRefresh) pendingRefresh.push(response);
        else response.writeHead(200).end();
        return;
      }
      if (request.method !== 'GET') {
        response.writeHead(405).end();
        return;
      }
      if (pathname === '/demo-snapshot.json') {
        response
          .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          .end(snapshot);
        return;
      }
      const file = await realpath(
        path.join(dist, pathname === '/' ? 'index.html' : pathname.slice(1))
      );
      assert(
        file.startsWith(dist + path.sep) && (await stat(file)).isFile(),
        'Static fixture path escaped its dist'
      );
      const mime: Record<string, string> = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.woff2': 'font/woff2',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
      };
      response
        .writeHead(200, {
          'content-type': mime[path.extname(file)] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        })
        .end(await readFile(file));
    })().catch(() => {
      if (!response.headersSent) response.writeHead(404);
      response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return {
    url: `http://127.0.0.1:${address.port}/?demo`,
    setSnapshot(next) {
      snapshot = JSON.stringify(next);
    },
    holdRefresh() {
      assert(!holdRefresh && pendingRefresh.length === 0, 'A visual refresh is already held');
      holdRefresh = true;
    },
    pendingRefreshCount() {
      return pendingRefresh.length;
    },
    finishRefresh(status) {
      holdRefresh = false;
      for (const response of pendingRefresh.splice(0)) response.writeHead(status).end();
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}

export function originalWindowBanner(url: string, renderingReceiptPath: string): string {
  return `\nif(process.type==='browser' && require('node:worker_threads').isMainThread){
    const {app,BrowserWindow}=require('electron');
    const bootstrapKey=Symbol.for('pr-monitor.visual-original.bootstrap');
    const originalUrl=${JSON.stringify(url)},renderingPath=${JSON.stringify(renderingReceiptPath)};
    const bootstrap=globalThis[bootstrapKey];
    // Rollup repeats output.banner in imported chunks, including chunks loaded after readiness.
    if(bootstrap!==undefined){
      if(!bootstrap||bootstrap.url!==originalUrl||bootstrap.renderingPath!==renderingPath||bootstrap.processId!==process.pid)throw new Error('Paired original bootstrap configuration changed');
      if(!app.commandLine.hasSwitch('disable-lcd-text')||app.commandLine.hasSwitch('enable-lcd-text'))throw new Error('Paired text rendering policy changed after initialization');
    }else{
      // Both windows must use the same text rasterization across compositor layers.
      if(app.isReady())throw new Error('Paired text rendering must be configured before app readiness');
      if(app.commandLine.hasSwitch('enable-lcd-text'))throw new Error('Paired text rendering conflicts with enable-lcd-text');
      app.commandLine.appendSwitch('disable-lcd-text');
      const rendering={requestedTextAntialiasing:'grayscale',chromiumSwitch:'disable-lcd-text',switchPresent:app.commandLine.hasSwitch('disable-lcd-text'),appliedBeforeReady:!app.isReady(),sharedBrowserProcessId:process.pid};
      if(!rendering.switchPresent||!rendering.appliedBeforeReady)throw new Error('Paired text rendering switch was not applied before app readiness');
      require('node:fs').writeFileSync(renderingPath,JSON.stringify(rendering,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
      // CDP surface screenshots need a presented native surface, even when a hidden renderer can animate.
      app.whenReady().then(()=>{const original=new BrowserWindow({show:true,width:1440,height:1000,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});globalThis.__prMonitorOriginalFixtureWindow=original;original.on('closed',()=>{delete globalThis.__prMonitorOriginalFixtureWindow;});original.loadURL(originalUrl);});
      Object.defineProperty(globalThis,bootstrapKey,{value:Object.freeze({url:originalUrl,renderingPath,processId:process.pid})});
    }
  }\n`;
}

/**
 * Fixture data only. Both boards keep their own unmodified rendering implementation.
 * Each snapshot swap remounts the embedded board, as the paired original page
 * reload does, so no view state (focus, strip scroll, folds) survives on one side only.
 */
export function visualRendererPlugin(demoPath: string, originalUrl: string): string {
  const refreshUrl = new URL('/api/refresh', originalUrl).href;
  const boardKey = 'key={JSON.stringify([props.contextId, props.projectId])}';
  const prefix = `import {useSyncExternalStore as useVisualStore} from 'react';\nimport originalDemo from ${JSON.stringify(demoPath)};\nlet visualSnapshot=originalDemo;let visualRevision=0;const visualListeners=new Set();window.addEventListener('pr-monitor-visual-snapshot',event=>{visualSnapshot=event.detail;visualRevision++;for(const listener of visualListeners)listener();});const visualSubscribe=listener=>{visualListeners.add(listener);return()=>visualListeners.delete(listener);};const useOriginalVisualSnapshot=()=>useVisualStore(visualSubscribe,()=>visualSnapshot);\nconst refreshOriginalFixture=async()=>{const response=await fetch(${JSON.stringify(refreshUrl)},{method:'POST',credentials:'omit'});if(!response.ok)throw new Error('refresh failed: '+response.status);};\n`;
  return `{name:'pr-monitor-exact-original-demo',enforce:'pre',transform(source,id){
    if(!id.replaceAll('\\\\','/').endsWith('/features/pr-monitor/renderer/ui/PullRequestsPage.tsx'))return;
    const pattern=/const inflightSnapshot = useMemo\\([\\s\\S]*?\\n  const installationUrl =/;
    if(!source.includes('projectRepositoryBoardToInflight(props.board)')||!source.includes('onRefresh={props.onRefresh}')||!source.includes(${JSON.stringify(boardKey)})||!pattern.test(source))throw new Error('Exact demo projection fixture no longer matches');
    return ${JSON.stringify(prefix)}+source.replace(pattern,${JSON.stringify('const inflightSnapshot = useOriginalVisualSnapshot();\n  const installationUrl =')}).replace(${JSON.stringify(boardKey)},${JSON.stringify('key={JSON.stringify([props.contextId, props.projectId, visualRevision])}')}).replace('<InflightBoard','<InflightBoard clock={Date.parse(originalDemo.generatedAt)}').replace('refresh={props.refreshProgress ?? null}','refresh={null}').replace('loadError={props.error?.message ?? null}','loadError={null}').replace('onRefresh={props.onRefresh}','onRefresh={refreshOriginalFixture}');
  }}`;
}

export async function writeOriginalReceipt(
  output: string,
  fixture: OriginalFixture
): Promise<void> {
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, 'original-provenance.json'),
    JSON.stringify(
      {
        ...ORIGINAL_PIN,
        versions: fixture.versions,
        clock: new Date(fixture.clock).toISOString(),
        font: 'Allo',
        dpr: 1,
        locale: 'en-US',
        timezone: 'UTC',
        demoPullRequests: (fixture.demo.prs as unknown[]).length,
        independentOriginalBuild: true,
      },
      null,
      2
    )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
