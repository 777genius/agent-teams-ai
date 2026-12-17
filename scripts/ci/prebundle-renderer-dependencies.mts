// Pre-bundle the Desktop renderer dependencies before a timed E2E startup.
//
// On a cold dependency cache the Vite dev server holds every optimized
// dependency request until it has scanned the renderer, crawled its static
// imports and bundled the dependencies. On hosted macOS runners that hold took
// more than 60 s of the 180 s Main/UI startup budget while Main was already
// ready, and the renderer never reached its bootstrap.
// Running the same optimization here leaves a cache the dev server accepts as
// is, so the timed window measures the app instead of a cold tool cache.
//
// The renderer config is resolved exactly as `electron-vite dev` resolves it
// (serve command, development mode, default inline config), so the cache keys
// match: Vite only reuses the cache when its lockfile and config hashes agree.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfig as resolveElectronViteConfig } from 'electron-vite';
import { optimizeDeps, resolveConfig } from 'vite';

const started = performance.now();
// Same process state `electron-vite dev` sets before resolving its config.
process.env.NODE_ENV_ELECTRON_VITE = 'development';
const electronVite = await resolveElectronViteConfig({}, 'serve', 'development');
const renderer = electronVite.config?.renderer;
assert.ok(renderer, 'electron-vite resolves a renderer config');
const resolved = await resolveConfig(renderer, 'serve', 'development');
// Deprecated as a manual call in Vite 6, but it is the same scan and bundle
// the dev server runs on a cold start, committed to the configured cacheDir.
const metadata = await optimizeDeps(resolved);
const cached = JSON.parse(readFileSync(join(resolved.cacheDir, 'deps', '_metadata.json'), 'utf8'));
assert.equal(cached.hash, metadata.hash, 'the committed cache is the one just optimized');
assert.ok(Object.keys(metadata.optimized).length > 0, 'the renderer has optimized dependencies');
console.log(
  JSON.stringify({
    kind: 'RENDERER_DEPENDENCIES_PREBUNDLED',
    cacheDir: resolved.cacheDir,
    hash: metadata.hash,
    optimized: Object.keys(metadata.optimized).length,
    elapsedMs: Math.round(performance.now() - started),
  })
);
