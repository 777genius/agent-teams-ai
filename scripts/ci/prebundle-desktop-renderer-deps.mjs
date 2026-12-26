#!/usr/bin/env node
// Prebundle the Desktop renderer's Vite dependencies before a timed source-Desktop E2E.
//
// A cold `electron-vite dev` scans the whole renderer with esbuild, holds every
// optimized dependency response until the static import crawl ends, and only then
// writes node_modules/.vite/electron-renderer. On macOS CI that work dominated the
// startup window (navigation to UI readiness took 52-80s cold and 23-33s for the
// same job's later epoch that reused the cache).
//
// This runs the same renderer config through the same dev-server path, outside the
// window, so the app start reuses the cache exactly like a developer's second
// `pnpm dev`. It never touches tracked files, Main, preload, Electron or the Host.
// Run it with the app's hash-relevant environment (see the CI step): Vite rejects
// the cache and re-optimizes if mode, plugins, aliases, optimizeDeps or the lockfile
// differ, and logs "Re-optimizing dependencies because ...".
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SETTLE_TIMEOUT_MS = 300_000;
const REQUEST_ATTEMPTS = 3;
const CONCURRENCY = 8;

process.chdir(repoRoot);
process.env.NODE_ENV_ELECTRON_VITE = 'development';

const { resolveConfig } = await import('electron-vite');
const { createServer, parseAst } = await import('vite');

const IMPORT_SOURCES = new Set([
  'ImportDeclaration',
  'ExportAllDeclaration',
  'ExportNamedDeclaration',
]);

/** Module specifiers a browser fetches before evaluating this code. */
function staticImports(code) {
  return parseAst(code)
    .body.filter((node) => IMPORT_SOURCES.has(node.type) && typeof node.source?.value === 'string')
    .map((node) => node.source.value);
}

/** Literal `import()` targets; only followed for the HTML entry scripts, which run at once. */
function dynamicImports(code) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.type === 'ImportExpression' && typeof node.source?.value === 'string')
      found.push(node.source.value);
    for (const value of Object.values(node)) if (value && typeof value === 'object') walk(value);
  };
  walk(parseAst(code));
  return found;
}

const started = performance.now();
const elapsedMs = () => Math.round(performance.now() - started);

// Vite treats port 0 as unset, so reserve a free loopback port first.
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});

// Same resolution as `electron-vite dev`, then only the loopback port, which is not
// part of Vite's dependency cache hash.
const resolved = await resolveConfig({}, 'serve', 'development');
const renderer = resolved.config?.renderer;
if (!renderer?.cacheDir)
  throw new Error('electron-vite renderer config with a cacheDir is required');
const depsDir = path.join(renderer.cacheDir, 'deps');
const server = await createServer({
  ...renderer,
  server: { ...renderer.server, host: '127.0.0.1', port, strictPort: true },
});

let exitCode = 1;
try {
  await server.listen();
  const environment = server.environments.client;
  const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY });

  const requestOnce = (url) =>
    new Promise((resolve, reject) => {
      const request = http.get({ host: '127.0.0.1', port, path: url, agent }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
        response.on('error', reject);
      });
      request.on('error', reject);
    });
  // GET transforms are idempotent; only a dropped keep-alive socket is retried.
  const request = async (url) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await requestOnce(url);
      } catch (error) {
        if (attempt >= REQUEST_ATTEMPTS || error?.code !== 'ECONNRESET') throw error;
      }
    }
  };

  const failures = [];
  const seen = new Set();
  let modules = 0;
  let dependencyModules = 0;
  const queue = [];
  const enqueue = (specifier, importer, entryScript = false) => {
    if (/^(?:data|https?):/.test(specifier)) return;
    const target = new URL(specifier, `http://renderer${importer}`);
    const url = target.pathname + target.search;
    if (!seen.has(url)) {
      seen.add(url);
      queue.push({ url, entryScript });
    }
  };
  // Follow what the renderer document fetches before UI init: every static import, plus
  // the entry scripts' own `import()` of the splash and main.tsx. Not lazy app imports:
  // shared code reaches Main-only modules dynamically and those must never be prebundled.
  const visit = async ({ url, entryScript }) => {
    const response = await request(url);
    modules += 1;
    if (response.status !== 200) {
      failures.push(`${response.status} ${url.slice(0, 200)}`);
      return;
    }
    if (environment.depsOptimizer?.isOptimizedDepUrl(url)) {
      // The response itself waited for the optimizer commit; bundled chunks add no discovery.
      dependencyModules += 1;
      return;
    }
    for (const specifier of staticImports(response.body)) enqueue(specifier, url);
    if (entryScript) for (const specifier of dynamicImports(response.body)) enqueue(specifier, url);
  };

  for (const entry of ['/index.html', '/document-preview.html']) {
    const html = await request(entry);
    if (html.status !== 200) throw new Error(`renderer entry ${entry} returned ${html.status}`);
    for (const match of html.body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attributes = match[1];
      if (!/\btype="module"/.test(attributes)) continue;
      const source = /\bsrc="([^"]+)"/.exec(attributes)?.[1];
      if (source) enqueue(source.replaceAll('&amp;', '&'), entry, true);
      else for (const specifier of staticImports(match[2])) enqueue(specifier, entry);
    }
  }
  let active = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length > 0 || active > 0) {
      const url = queue.shift();
      if (url === undefined) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        continue;
      }
      active += 1;
      try {
        await visit(url);
      } finally {
        active -= 1;
      }
    }
  });
  await Promise.all(workers);
  agent.destroy();
  if (failures.length > 0)
    throw new Error(`renderer modules failed: ${failures.slice(0, 10).join('; ')}`);

  // A dependency discovered late in the crawl starts another optimizer run. Wait until
  // nothing is pending and the committed metadata is the in-memory one.
  const optimizer = environment.depsOptimizer;
  if (!optimizer) throw new Error('renderer dev server has no dependency optimizer');
  const deadline = performance.now() + SETTLE_TIMEOUT_MS;
  let committed = null;
  const state = { pending: 0, temporary: 0, uncommitted: 0 };
  while (performance.now() < deadline) {
    const { discovered, optimized: inMemory } = optimizer.metadata;
    state.pending = Object.keys(discovered).length;
    state.temporary = existsSync(renderer.cacheDir)
      ? readdirSync(renderer.cacheDir).filter((name) => name.startsWith('deps_temp')).length
      : 0;
    const metadataPath = path.join(depsDir, '_metadata.json');
    committed = existsSync(metadataPath) ? JSON.parse(readFileSync(metadataPath, 'utf8')) : null;
    // Vite keeps the in-memory browserHash stable after a reload-free commit, so compare
    // the committed dependency set rather than the hash written to disk.
    state.uncommitted = Object.keys(inMemory).filter((id) => !committed?.optimized?.[id]).length;
    if (state.pending === 0 && state.temporary === 0 && committed && state.uncommitted === 0) break;
    committed = null;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!committed)
    throw new Error(`renderer dependency optimizer did not settle: ${JSON.stringify(state)}`);
  const optimized = Object.keys(committed.optimized ?? {}).length;
  if (optimized === 0) throw new Error('renderer dependency cache has no optimized dependencies');

  console.log(
    JSON.stringify({
      kind: 'DESKTOP_RENDERER_DEPS_PREBUNDLED',
      elapsedMs: elapsedMs(),
      modules,
      dependencyModules,
      optimized,
      hash: committed.hash,
      configHash: committed.configHash,
      lockfileHash: committed.lockfileHash,
    })
  );
  exitCode = 0;
} finally {
  await server.close();
}
process.exit(exitCode);
