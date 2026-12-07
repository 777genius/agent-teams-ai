# PR 982 (Stage 1 host migration): historical failure handoff

> **Status note — 2026-12-05.** The original findings below were measured on PR head
> `f96182cd1` and are historical reproduction notes, not a current acceptance ledger.
> Re-check every item against the live #982 head before treating it as open or fixed.
>
> - Main PR #982 remains OPEN/unmerged at `4c18d00d46f308e2e6f711655b300153b72c2901`.
> - Safe integration child #1340 targets `feat/provider-migration-stage-1`; its current head and exact-head CI are tracked on the PR, not inferred from this historical note.
> - The retained source branch `fix/pr982-e2e-batch3` remains untouched. The initial safe integration excluded its `binding.profileDigest` → `binding.mainEpoch` substitution pending contract verification. The current `hostCustodyBindingSchema` defines `mainEpoch` and `hostIncarnation` (not `profileDigest`); the owner-loss scenario explicitly expects a new Host incarnation under the same Main epoch. The corrected `mainEpoch` equality is now integrated and will be qualified by exact-head native CI.
> - The pending project-context UI candidate that mounted `TeamDetailView` with the logical team name was excluded after review: pending IPC does not expose the physical execution identity until verified. Keep the pending presentation until the ready view supplies `executionTeamName`.
> - The joined branch separates heavy native diagnostics and adjusts the strict broker TypeScript project boundaries. Exact-host fixture CI, not the old failure log, decides whether the strict build is now fixed.
> - Root `.nvmrc` and `.node-version` are aligned to Node `24.22.1`, satisfying the Host/ledger engine ranges and the packaged gate's bundled-undici floor. The Sentry Linux native matrix explicitly selects Node `26.12.1` for its Node 26 qualification and separately selects Node `24.21.0` for its Node 24 lane. The joined branch updates `vue-i18n`/`@intlify` pins to `11.4.25`; exact-head audit is still required.
> - The old Alice/Bob artifact showed a first-observation delivery retry being rejected before the peer challenge. The joined branch now admits that exact original seed retry only when no challenge/report effect has started, adds focused fixture tests, and runs them before the genuine Electron/OpenCode peer E2E. The real peer E2E must pass on the joined head before this is considered closed.

The sections below preserve the original reproduction details and open questions from the `f96182cd1` investigation. They must not be read as current-head verification.

## How to reproduce quickly

- Root `.nvmrc`/`.node-version` use Node 24.22.1 so packaged CI receives the patched bundled undici. The Host process-fixture and Host-emulated workflows deliberately pin Node 24.21.0 and assert that exact runner tuple; reproduce those native lanes with their workflow pin. Rebuild better-sqlite3 for the selected Node first:
  `node scripts/ci/rebuild-better-sqlite3-node.cjs`. On Node 26 or with an Electron-ABI sqlite many vitest files fail for environment reasons only.
- Build the Linux process launcher before preparing Host inputs: `node scripts/build/buildLinuxNodeExec.mjs`.
- Build first: `pnpm --filter agent-teams-mcp build && pnpm --filter @agent-teams/legacy-agent-host build`.
- Frontend shard as CI runs it:
  `pnpm exec vitest run --maxWorkers=2 --shard=2/4 --exclude '**/*.live.test.*' --exclude '**/*.live-e2e.test.*' --exclude '**/*.native.test.*'`
- Offline Host Desktop lane (Linux): build the Linux launcher, then prepare the same pinned inputs as `.github/actions/prepare-host-emulated-inputs`. The composite action writes `host-emulated-inputs.json` under `$RUNNER_TEMP` and appends variables to `$GITHUB_ENV`; a local shell does not inherit that file, so load the JSON values explicitly without shell-evaluating them:

  ```bash
  while IFS='=' read -r key encoded; do
    export "$key=$(printf '%s' "$encoded" | base64 --decode)"
  done < <(node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const input = JSON.parse(readFileSync(process.argv[1], "utf8"));
    for (const [key, value] of Object.entries(input.values))
      process.stdout.write(`${key}=${Buffer.from(String(value)).toString("base64")}\\n`);
  ' "$RUNNER_TEMP/host-emulated-inputs.json")
  ```

  Then run the complete CI display wrapper (do not replace it with bare `xvfb-run`):

  ```bash
  LEGACY_DESKTOP_BACKEND_GO=1 LEGACY_DESKTOP_EMULATED_ONLY=1 LEGACY_DESKTOP_PROOF_MODE=emulated-claude-runtime-ui \
    xvfb-run --auto-servernum --server-args='-screen 0 1600x1000x24 -nolisten tcp' \
    bash -euo pipefail -c 'export LEGACY_DESKTOP_TEST_DISPLAY="$DISPLAY" LEGACY_DESKTOP_TEST_XAUTHORITY="$XAUTHORITY"; exec node scripts/legacy-agent-host/desktop-backend-smoke.ts'
  ```

  The smoke exposes `window.__agentTeamsDevStore.getState()` over CDP, which is enough to read `selectedTeamData.isAlive` while it waits.

## FIXED in this branch

- Project-scoped pending UI: the earlier candidate that mounted the full TeamDetailView while a launch was pending was excluded from safe integration. The logical name is not the verified physical execution identity; keep the pending presentation until the ready response supplies that identity.
- Strict broker tsconfig: src/features/agent-backend was pulled into tools/owned-process-broker
  through nativeGateContext -> nativeGateDiagnostics -> nativeCapturedScenario (197 TS errors on
  Host process fixtures and owned native, all platforms). Heavy diagnostics split into
  nativeEmulatedSourceDiagnostics.ts, tsconfig excludes/includes adjusted.
  The batch3 candidate's `binding.profileDigest` → `binding.mainEpoch` substitution was initially excluded pending verification. It is now confirmed by `hostCustodyBindingSchema` and the intended owner-loss invariant: `hostIncarnation` changes across Host restart while `mainEpoch` remains stable. The integrated assertion compares `mainEpoch`; native CI must still pass.
- Landing audit candidate: `vue-i18n` and pinned `@intlify` overrides move to 11.4.25. The old failure was measured with Node 26.12.1 and installed vue-i18n 11.4.21; only the new exact-head audit can qualify the updated lockfile and Node 24.22.1 root pin (Host workflows retain their explicit Node 24.21.0 pin).
- native-prompt-suggestions-host.native.ts now calls `team.launch.capture {initial:true}` before
  `team.launch.start` (verified with the real Claude CLI).
- member-attachment-delivery tests: bounds and the Codex profile are selected through the fixture
  (`selectProfile`) before qualification. Editing a qualified profile afterwards is correctly refused
  by the protected profile identity (and the loss latch is sticky). Two tests passed before only
  because the mutation itself produced the expected `hold`.
- desktopRuntimeSources / desktopBackendFeature fixtures: the owner needs
  LEGACY_AGENT_HOST_PROFILE_PATH/SHA256 in its descriptor env and the test Host entry must pass the
  same `sourceInstallation` that packages/legacy-agent-host/src/cli.ts derives from the env.
- opencode-v2-management smoke waits for the Models tab to be enabled and spinners to stop; the
  live-membership smoke reads protected v2 runtime source records.

## OPEN, needs the author

1. Offline Host Desktop lanes (linux claude, codex, selection; same frames in each):
   `desktop-emulated-runtime-ui.ts:84` waits for a `Launch` button on the saved team page and times out.
   The page shows the team, but no offline banner. TeamDetailView now renders the banner only when
   `data.isAlive === false` (main used `!data.isAlive`). In the seeded team there is no persisted launch
   (`team.launch.read` yields no launch before the initial capture) and `runtimeNeverLaunched` is not set
   because alice has a delivery binding, so createHostTeamsApi.getData passes `isAlive` undefined and there
   is no Launch control at all. Decide: seed the team as never launched, run the initial capture earlier,
   or offer Launch when liveness is unknown (the last one weakens the double-launch protection).
   I tried "not-started members of a never-submitted launch are offline" in createHostTeamLifecycle; it did
   not change this case and was reverted.
2. Shard 2/4, 20 tests: test/features/agent-backend/capturedWindowsSelection.test.ts (11) and
   capturedWindowsSourceHistory.test.ts (9). `CapturedWindowsRuntimeSources.select()` returns undefined
   because recipes are only registered by the asynchronous prepare path introduced in e91550e88; the
   fixtures never prepare. Needs a rewrite to the new prepare/settle contract.
3. capturedOpenCodeLaunchTransfer.test.ts (2): uses the old error code `held` (now `hold`) and reads the
   launch before any initial capture. Adding the capture alone makes the model probe fail afterwards.
4. runtimeActivityFacade.test.ts ("projects actual NDJSON Runtime activity ..."): after `team.launch.capture`
   succeeds, `team.launch.start` for TEST-ordinary-launch answers `{ok:false, code:'hold', outcome:'unknown'}`.
   No TeamLaunchError, TeamOwnerError, RuntimeOwnerError or BackendRoutingError is constructed for it, so it
   is not a thrown refusal (look at the Host reply path and timeouts).
5. Possible product bug: desktopRuntimeSources "restarted installer resumes the Host snapshot before any new
   acquisition". After a restart with an interrupted install (receipt phase `prepared`),
   CapturedOpenCodeRuntimeInstaller.select() calls `sources.current()`, which the Host answers `held`
   (recoverRuntimeSourcePublication/familyOriginals: one unfinished command), so install never reaches recover.
6. Real Runtime Provider Count E2E, job `pinned CLI metadata (linux-x64)`, step "Real OpenCode Alice/Bob peer
   delivery with localhost model": alice sends the challenge, bob sends the ACK, then the relay of the ACK to
   alice fails with "OpenCode existing host is unhealthy or its process identity changed" (orchestrator).
   Failed in 3 of the last 6 completed runs. Artifacts: opencode-alice-bob-local-model-*.
7. Offline Host Desktop (darwin-arm64, opencode-v2-resume): "captured group cleanup unconfirmed; receipt
   retains debt and no further signal is authorized" (desktop-proof-evidence.ts:80). Not reproduced locally.
8. live-membership smoke (opencode-v2-management lane on Linux): the poll "original global and project source
   capture while Create is open" times out because only the global seed protected record exists. Contract
   decision for the author (should a project record exist at that point?).
9. Behavior seen with real agents on the current head (legacy path):
   - SIGTERM to the Electron main process orphans teammate runtimes (ppid 1) and a relaunch may start a
     duplicate runtime (sweep and self-heal are off by design).
   - Opening a running per-project team from the home "Running teams" card while another project is selected
     shows "Not launched in this project yet" with a Launch button (risk of a double launch).
   - After Create the UI stayed on the Teams list; the new team appeared only after an app restart
     (not confirmed, only observed once).

## Additional failures found after the full CI run on f96182cd1 (49 red checks)

CI grouped by failing step: Embedded V2.1.4 original Host (5, same member-attachment-delivery family as
above, FIXED), Host process fixtures (5) and owned native (2) (TS, FIXED), frontend shards 1/4, 2/4, 3/4, 4/4,
Offline Host Desktop lanes (about 17: linux claude, codex, opencode, collaboration, import, import-lifecycle,
cross-team, team, selection, claude-lifecycle, opencode-v2-management; darwin opencode-v2-*, installer),
packaged smokes (darwin and win32), windows-v2 packaged, plan jobs, packaged full gate, Full qualification,
and the dependency audits (FIXED). Most lane failures are expected to be the same Launch/isAlive and
source-contract families above; they were not each reproduced.

Frontend shard failures other than the ones listed above (all reproduced locally on Node 24):

- FIXED test/features/runtime-provider-management/capturedClaudeAuthentication.test.ts: the fixture
  `restore` mock asserted a target id string, production passes the whole intent object.
- FIXED src/renderer/components/dashboard/DashboardProviderSummary.test.tsx (4): the module mock lacked
  `resolveOpenCodeQuickConnectRuntimeRevision`, newly imported by useProviderConnectionSummary (c55129f42).
- FIXED test/main/features/runtime-provider-management/registerRuntimeProviderManagementIpc.test.ts:
  generic connect now receives `{ isCurrent }` and binds its sender through captureSender.
- OPEN test/features/agent-backend/hostAttachmentUpload.test.ts ("resolves native bytes only for the exact
  current claimed input ..."): builds a synthetic MemberEntry without protected profile identities, so
  projectMemberInput holds. Needs the real native-member-actions fixture instead of a hand-built entry.
- OPEN test/features/agent-backend/capturedWindowsSourceProofLifetime.test.ts (9): same Windows source
  contract family as item 2 above.
- OPEN, LIKELY PRODUCT BUG test/features/runtime-provider-management/capturedManagement.safe-e2e.test.ts
  (actual IPC facade -> captured Desktop owner -> standalone Host -> TEST native process): submitting an OAuth
  code fails with "Unable to confirm the original sign-in operation." CapturedProviderOAuth.submitCode ->
  DesktopBackendManagementTargets.restoreOAuthManagement -> restoreOriginalManagementTarget ->
  CapturedRuntimeSources.managementOriginal gets Host `held`. The Host handler
  (createRuntimeSourceMethods.ts, managementOriginal) requires the stored OAuth command to be phase
  `completed`, but submitCode runs while the operation is still in flight. DesktopBackendManagementTargets
  only takes that branch when `targetId(selected) !== saved.targetId`, i.e. when the saved intent points at a
  source revision other than the selected row's current one. So the failure needs a revision change between
  starting the OAuth operation and submitting the code (the e2e does that); pasting a code with no revision
  change was not shown to fail. The gap is: a restore for an in-flight operation reuses a completed-only
  lookup. The check in the test's `finally` block also masks this error with a credential
  count assertion (only assert it when the body passed).
- OPEN, shard 4/4 and others may also contain env-only noise: the sqlite module must be rebuilt for Node.

## Verified OK with real agents (legacy path, PR head c6659ae10 plus the fixes above)

Mixed Claude + Codex + OpenCode team (3-task pipeline, review approved, cross-provider DMs in all
directions, user DMs to all providers, Stop + Relaunch with history), live add/remove of members,
OpenCode-only team, cross-team messages between two leads.
