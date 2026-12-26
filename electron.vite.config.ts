import { fileViewerRenderers } from '@file-viewer/vite-plugin';
import { defineConfig } from 'electron-vite'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import react from '@vitejs/plugin-react'
import { execSync } from 'child_process'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { loadEnv, type Plugin } from 'vite'
import {
  isOfficialPostHogReleaseBuild,
  resolvePostHogBuildKey,
} from './src/shared/utils/posthogBuildPolicy'
import { INHERITED_HARNESS_ENV_BANNER } from './src/main/utils/inheritedHarnessEnv'
import { DEFAULT_GETTOK_ORIGIN } from './src/main/services/gateway/GetTokBuildOrigin'
import { resolveSentryBuildEnvironment } from './src/shared/utils/sentryBuildPolicy'
import { pinDocumentPreviewWorkers, sentryArtifactInventoryPlugin } from './scripts/build/sentryArtifactInventory'
import { resolveSentryBuildIdentity } from './scripts/build/sentryBuildIdentity'

// Read all production dependencies from package.json
// so they get bundled into the main process output.
// This avoids pnpm symlink issues with electron-builder's asar packaging.
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'))
const prodDeps = Object.keys(pkg.dependencies || {})
const terminalPlatformLocalRoot = resolveTerminalPlatformLocalRoot()
const terminalPlatformSdkAliases = createTerminalPlatformSdkAliases()
const rendererDependencyEsbuildTarget = 'esnext'
const localEnv = loadEnv(process.env.NODE_ENV ?? 'development', __dirname, '')
const sentryBuildCovered = Boolean(process.env.SENTRY_AUTH_TOKEN)
const { gitSha: buildGitSha, buildId } = resolveSentryBuildIdentity({
  env: process.env,
  localEnv,
  covered: sentryBuildCovered,
  readGitSha: () => execSync('git rev-parse HEAD', {
    cwd: __dirname,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
})
const sentryEnvironment = resolveSentryBuildEnvironment(process.env)
const releaseChannel = resolveReleaseChannel()
const officialPostHogBuild = isOfficialPostHogReleaseBuild(process.env)
const posthogKey = resolvePostHogBuildKey(process.env, localEnv)
const posthogHost =
  process.env.POSTHOG_HOST ??
  localEnv.POSTHOG_HOST ??
  process.env.VITE_POSTHOG_HOST ??
  localEnv.VITE_POSTHOG_HOST ??
  'https://eu.i.posthog.com'

// Fastify and its plugins rely on runtime module resolution that breaks when bundled.
const runtimeExternalDeps = new Set([
  'node-pty',
  'better-sqlite3',
  'agent-teams-controller',
  'terminal-platform-node',
  'ws',
  'fastify',
  '@fastify/cors',
  '@fastify/static',
])

// node-pty is a native addon that cannot be bundled by Rollup.
// It must remain external and be loaded at runtime via require().
const bundledDeps = prodDeps.filter(d => !runtimeExternalDeps.has(d))

function firstNonEmptyEnv(...values: Array<string | undefined>): string {
  return values.map(value => value?.trim() ?? '').find(Boolean) ?? ''
}

function resolveReleaseChannel(): string {
  return (
    firstNonEmptyEnv(
      process.env.RELEASE_CHANNEL,
      localEnv.RELEASE_CHANNEL,
      process.env.AGENT_TEAMS_RELEASE_CHANNEL,
      localEnv.AGENT_TEAMS_RELEASE_CHANNEL,
      process.env.VITE_RELEASE_CHANNEL,
      localEnv.VITE_RELEASE_CHANNEL
    ) || sentryEnvironment
  )
}

// Rollup plugin: stub out native .node addon imports with empty modules.
// ssh2 and cpu-features use optional native bindings that can't be bundled,
// but they have pure JS fallbacks when the native module isn't available.
function nativeModuleStub(): Plugin {
  const STUB_ID = '\0native-stub'
  const NODE_MODULE_RE = /\.node(?:\?.*)?$/
  return {
    name: 'native-module-stub',
    enforce: 'pre',
    resolveId(source) {
      if (NODE_MODULE_RE.test(source)) return `${STUB_ID}:${source}`
      return null
    },
    load(id) {
      if (id.startsWith(STUB_ID) || NODE_MODULE_RE.test(id)) return 'export default {}'
      return null
    }
  }
}

const sentrySourceMapTargets = {
  main: {
    assets: ['./dist-electron/main/**/*.{js,cjs,mjs,map}'],
    filesToDeleteAfterUpload: ['./dist-electron/main/**/*.map'],
  },
  renderer: {
    assets: ['./out/renderer/**/*.{js,cjs,mjs,map}'],
    filesToDeleteAfterUpload: ['./out/renderer/**/*.map'],
  },
} as const

const sourceMapSetting = process.env.AGENT_TEAMS_DISABLE_SOURCEMAPS === '1' ? false : 'hidden'

// Sentry source map upload - only active in CI when SENTRY_AUTH_TOKEN is set.
function createSentryPlugins(target: keyof typeof sentrySourceMapTargets): Plugin[] {
  const covered = sentryBuildCovered
  return [
    ...(covered ? [sentryVitePlugin({
      org: process.env.SENTRY_ORG ?? 'quant-jump-pro',
      project: process.env.SENTRY_PROJECT ?? 'electron',
      authToken: process.env.SENTRY_AUTH_TOKEN,
      telemetry: false,
      release: { name: `agent-teams-ai@${pkg.version}` },
      sourcemaps: sentrySourceMapTargets[target],
    }) as Plugin] : []),
    sentryArtifactInventoryPlugin({
      target,
      covered,
      release: `agent-teams-ai@${pkg.version}`,
      buildId,
      gitSha: buildGitSha,
      ...(covered && target === 'renderer'
        ? { documentPreviewWorkers: pinDocumentPreviewWorkers(__dirname) }
        : {}),
      evidenceDirectory: resolve(
        __dirname,
        '.artifacts/sentry',
        buildGitSha || 'unknown',
        buildId || 'unknown'
      ),
    }),
  ]
}

function resolveTerminalPlatformLocalRoot(): string | null {
  const value =
    process.env.CLAUDE_TERMINAL_PLATFORM_ROOT?.trim() || process.env.TERMINAL_PLATFORM_ROOT?.trim()
  return value ? resolve(__dirname, value) : null
}

function createTerminalPlatformSdkAliases(): Record<string, string> {
  if (!terminalPlatformLocalRoot) return {}

  const sdkPackage = (name: string) =>
    resolve(terminalPlatformLocalRoot, 'sdk', 'packages', name, 'dist', 'index.js')

  return {
    '@terminal-platform/design-tokens': sdkPackage('design-tokens'),
    '@terminal-platform/foundation': sdkPackage('foundation'),
    '@terminal-platform/runtime-types': sdkPackage('runtime-types'),
    '@terminal-platform/workspace-adapter-websocket': sdkPackage('workspace-adapter-websocket'),
    '@terminal-platform/workspace-contracts': sdkPackage('workspace-contracts'),
    '@terminal-platform/workspace-core': sdkPackage('workspace-core'),
    '@terminal-platform/workspace-elements': sdkPackage('workspace-elements'),
    '@terminal-platform/workspace-gateway-node': sdkPackage('workspace-gateway-node'),
    '@terminal-platform/workspace-react': sdkPackage('workspace-react'),
  }
}

export default defineConfig({
  main: {
    plugins: [
      nativeModuleStub(),
      ...createSentryPlugins('main'),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_GIT_SHA__: JSON.stringify(buildGitSha),
      __BUILD_ID__: JSON.stringify(buildId),
      __RELEASE_CHANNEL__: JSON.stringify(releaseChannel),
      __SENTRY_ENVIRONMENT__: JSON.stringify(sentryEnvironment),
      __GETTOK_ORIGIN__: JSON.stringify(firstNonEmptyEnv(
        process.env.AGENT_TEAMS_GETTOK_ORIGIN, localEnv.AGENT_TEAMS_GETTOK_ORIGIN,
        DEFAULT_GETTOK_ORIGIN
      )),
      // Inject DSN at compile time - process.env.SENTRY_DSN is NOT available
      // at runtime in packaged Electron apps (only during CI build).
      'process.env.SENTRY_DSN': JSON.stringify(process.env.SENTRY_DSN ?? ''),
    },
    resolve: {
      alias: {
        '@features': resolve(__dirname, 'src/features'),
        '@main': resolve(__dirname, 'src/main'),
        '@shared': resolve(__dirname, 'src/shared'),
        '@preload': resolve(__dirname, 'src/preload'),
        ...terminalPlatformSdkAliases
      }
    },
    build: {
      externalizeDeps: {
        exclude: bundledDeps
      },
      commonjsOptions: {
        strictRequires: [/node_modules\/.*ssh2\//],
      },
      sourcemap: sourceMapSetting,
      outDir: 'dist-electron/main',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'team-fs-worker': resolve(__dirname, 'src/main/workers/team-fs-worker.ts'),
          'task-change-worker': resolve(__dirname, 'src/main/workers/task-change-worker.ts'),
          'team-data-worker': resolve(__dirname, 'src/main/workers/team-data-worker.ts'),
          'internal-storage-worker': resolve(
            __dirname,
            'src/features/internal-storage/main/infrastructure/worker/internalStorageWorkerEntry.ts'
          )
        },
        output: {
          // CJS format so bundled deps can use __dirname/require.
          // Use .cjs extension since package.json has "type": "module".
          format: 'cjs',
          entryFileNames: '[name].cjs',
          // Also drops the env inherited from a parent Claude Code session (see inheritedHarnessEnv.ts).
          // Set UV_THREADPOOL_SIZE before any module code runs.
          // Must be in the banner because ESM→CJS hoists imports above top-level code.
          // On Windows, fs.watch({recursive:true}) occupies a UV pool thread per watcher;
          // with 3+ watchers + concurrent fs/DNS/spawn, the default 4 threads deadlock.
          banner: `${INHERITED_HARNESS_ENV_BANNER};if(!process.env.UV_THREADPOOL_SIZE){process.env.UV_THREADPOOL_SIZE='24'}`
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@features': resolve(__dirname, 'src/features'),
        '@preload': resolve(__dirname, 'src/preload'),
        '@shared': resolve(__dirname, 'src/shared'),
        '@main': resolve(__dirname, 'src/main')
      }
    },
    build: {
      // Sandboxed preload can require Electron only; inline the portable group DTO/constants.
      externalizeDeps: {
        exclude: ['@agent-teams/legacy-agent-host']
      },
      outDir: 'dist-electron/preload',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts')
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].js'
        }
      }
    }
  },
  renderer: {
    cacheDir: resolve(__dirname, 'node_modules/.vite/electron-renderer'),
    server: {
      // index.html reaches both entries only through inline import(), so nothing is
      // transformed until the window navigates. Warm them when the server listens,
      // while Electron and Main are still starting.
      warmup: { clientFiles: ['./main.tsx', './components/splash/splashScene.ts'] },
    },
    optimizeDeps: {
      // Electron owns the renderer runtime, so dependency prebundling can keep modern syntax.
      // This avoids esbuild trying to downlevel large ESM deps like Radix/CodeMirror/xterm.
      esbuildOptions: {
        target: rendererDependencyEsbuildTarget,
      },
      // Lazy Task dialogs use floating-ui. Discovering it after navigation would
      // force a full dev reload and discard the current in-memory tabs.
      include: [
        '@codemirror/language-data',
        '@floating-ui/dom',
        // The asset-bearing package stays external; bundle its shared React Aria
        // entries together so nested CommonJS shims retain browser ESM interop.
        '@pr-monitor/react > @heroui/react',
        '@pr-monitor/react > react-aria-components',
        '@pr-monitor/react > react-aria-components/Tooltip',
        // OverlayContainer comes from the react-aria root; the board provider is the PortalProvider subpath.
        // Keep both in one optimized graph so they share a context and never portal to document.body.
        '@pr-monitor/react > react-aria',
        '@pr-monitor/react > react-aria/PortalProvider',
        // React Aria imports this CommonJS shim by explicit file subpath. Since
        // @pr-monitor/react is excluded to preserve asset-relative import.meta.url,
        // resolve the shim through its owner so isolated pnpm installs also prebundle it.
        '@pr-monitor/react > react-aria > use-sync-external-store/shim/index.js',
        '@pr-monitor/react > @theexperiencecompany/gaia-icons/solid-rounded',
      ],
      exclude: [
        '@claude-teams/agent-graph',
        // Preserve the package-relative import.meta.url paths of the Inflight PNG marks.
        '@pr-monitor/react',
        '@terminal-platform/design-tokens',
        '@terminal-platform/foundation',
        '@terminal-platform/runtime-types',
        '@terminal-platform/workspace-adapter-websocket',
        '@terminal-platform/workspace-contracts',
        '@terminal-platform/workspace-core',
        '@terminal-platform/workspace-elements',
        '@terminal-platform/workspace-gateway-node',
        '@terminal-platform/workspace-react',
      ]
    },
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_GIT_SHA__: JSON.stringify(buildGitSha),
      __BUILD_ID__: JSON.stringify(buildId),
      __RELEASE_CHANNEL__: JSON.stringify(releaseChannel),
      __SENTRY_ENVIRONMENT__: JSON.stringify(sentryEnvironment),
      __OFFICIAL_POSTHOG_BUILD__: JSON.stringify(officialPostHogBuild),
      // Pass SENTRY_DSN to renderer as VITE_SENTRY_DSN (Vite replaces at compile time)
      'import.meta.env.VITE_SENTRY_DSN': JSON.stringify(process.env.SENTRY_DSN ?? ''),
      // PostHog project API keys are public browser SDK keys. Prefer POSTHOG_* in CI.
      'import.meta.env.VITE_POSTHOG_KEY': JSON.stringify(posthogKey),
      'import.meta.env.VITE_POSTHOG_HOST': JSON.stringify(posthogHost),
    },
    resolve: {
      alias: {
        '@features': resolve(__dirname, 'src/features'),
        '@renderer': resolve(__dirname, 'src/renderer'),
        '@shared': resolve(__dirname, 'src/shared'),
        '@main': resolve(__dirname, 'src/main'),
        '@radix-ui/react-compose-refs': resolve(
          __dirname,
          'src/renderer/vendor/radixComposeRefs.ts'
        ),
        ...terminalPlatformSdkAliases,
        '@claude-teams/agent-graph': resolve(__dirname, 'packages/agent-graph/src/index.ts')
      }
    },
    plugins: [react(), fileViewerRenderers({ preset: 'office', inject: false, chunkStrategy: 'none',
      copyAssets: { baseDir: 'file-viewer', publicDir: resolve(__dirname, 'node_modules/.cache/document-preview-public') } }),
      ...createSentryPlugins('renderer')],
    publicDir: resolve(__dirname, 'src/renderer/public'),
    build: {
      sourcemap: sourceMapSetting,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          'document-preview': resolve(__dirname, 'src/renderer/document-preview.html')
        },
        output: {
          // OpenUI's catalog imports Lucide's lazy icon map. Keep it in one
          // chunk instead of emitting a separate file for every unused icon.
          manualChunks(id, { getModuleInfo }) {
            if (
              id.includes('/lucide-react/dist/esm/icons/') &&
              getModuleInfo(id)?.dynamicImporters.some((importer) =>
                importer.endsWith('/lucide-react/dist/esm/dynamicIconImports.js')
              )
            ) return 'openui-icons'
          }
        }
      }
    }
  }
})
