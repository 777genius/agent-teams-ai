#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { verifyMacSigningPreflight } from './mac-signing-preflight.mts';
import { stageManagedGit } from '../stage-managed-git.mjs';
import { stageLinuxNodeExec } from '../build/buildLinuxNodeExec.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { prepareCpuFeaturesRebuild } = require('../prepare-cpu-features-rebuild.cjs');
const {
  buildElectronBuilderInvocations,
  buildNativeRebuildPlan,
  buildNativeRestorePlan,
  resolveManagedGitTarget,
  runElectronBuilderOnce,
  runWithPackagingRetry,
  runWithNativeDependencyRestore,
} = require('./dist-invocations.cjs');

export {
  buildElectronBuilderInvocations,
  buildNativeRebuildPlan,
  buildNativeRestorePlan,
  resolveManagedGitTarget,
  runWithPackagingRetry,
  runWithNativeDependencyRestore,
};

async function rebuildNativeDependencies(plan, action = 'rebuilding') {
  if (plan.modules.includes('cpu-features')) {
    prepareCpuFeaturesRebuild();
  }
  const { rebuild } = await import('@electron/rebuild');
  const electronVersion = require('electron/package.json').version;

  console.log(
    `[electron-builder] ${action} ${plan.modules.join(', ')} for ${plan.platform}-${plan.arch}`
  );
  await rebuild({
    buildPath: process.cwd(),
    electronVersion,
    platform: plan.platform,
    arch: plan.arch,
    onlyModules: plan.modules,
    force: true,
  });
}

async function runElectronBuilderInvocation(invocation) {
  const targetPlan = buildNativeRebuildPlan(invocation.args, process.platform, process.arch);
  if (!targetPlan) {
    await runElectronBuilder(invocation.args);
    return;
  }

  const restorePlan = buildNativeRestorePlan(targetPlan, process.platform, process.arch);
  await runWithNativeDependencyRestore({
    targetPlan,
    restorePlan,
    rebuild: (plan, phase) =>
      rebuildNativeDependencies(plan, phase === 'restore' ? 'restoring' : 'rebuilding'),
    packageTarget: () => runElectronBuilder(invocation.args),
  });
}

async function runRendererBundleGuard() {
  const guardPath = fileURLToPath(
    new URL('../ci/verify-radix-renderer-bundle.mjs', import.meta.url)
  );
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [guardPath], {
      stdio: 'inherit',
      env: process.env,
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`renderer bundle guard failed with ${signal ?? `exit code ${code}`}`));
    });
  });
}

async function stageHostResources(target, cmakeExecutable) {
  const { stageHost } = await import('../legacy-agent-host/stage-host.ts');
  await stageHost(target, cmakeExecutable);
}

async function runElectronBuilder(args) {
  if (resolveManagedGitTarget(args, process.platform, process.arch) === 'linux-x64')
    stageLinuxNodeExec();
  const cliPath = require.resolve('electron-builder/cli.js');
  await runWithPackagingRetry(() => runElectronBuilderOnce(cliPath, args));
}

export async function main(argv, {
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  guard = runRendererBundleGuard,
  packageInvocation = runElectronBuilderInvocation,
  stageGit = stageManagedGit,
  stageHost = stageHostResources,
} = {}) {
  const invocations = buildElectronBuilderInvocations(argv, platform, arch);

  if (env.ELECTRON_BUILDER_DIST_DRY_RUN === '1') {
    console.log(
      JSON.stringify(
        invocations.map((invocation) => invocation.args),
        null,
        2
      )
    );
    return;
  }

  for (const invocation of invocations) {
    verifyMacSigningPreflight(invocation.args, platform, env);
  }
  await guard();

  for (const invocation of invocations) {
    // Run after the source build, before copying extraResources/signing the app.
    const target = resolveManagedGitTarget(invocation.args, platform, arch);
    await stageGit(target);
    // The pinned Node and the compiled Host the app runs by default; same target key as the Git stage.
    await stageHost(
      target,
      target.startsWith('win32-') ? env.AGENT_TEAMS_BUILD_CMAKE_EXECUTABLE : undefined
    );
    await packageInvocation(invocation);
  }
}

const entryPointUrl = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (entryPointUrl === import.meta.url) {
  await main(process.argv.slice(2));
}
