# PR 982 (Stage 1 host migration): open failures after the e2e pass

Measured on PR head f96182cd1 (CI) and reproduced locally. Everything marked FIXED is already
in the branch fix/pr982-e2e-batch3 (on top of f96182cd1). Everything marked OPEN needs a decision
or knowledge of the Stage 1 design; none of it was guessed at.

## Agreed direction (owner decision, 2026-12-05)

Migrate the implementation behind the existing product, not the product:
same Launch button, saved teams, member/model/provider settings, accounts, Stop/Resume/Restart.
The new Host becomes the default path automatically. The Host descriptor/profile is an internal detail
built from existing settings through the existing resolvers and provider-management adapters
(captureDesktopRetainedLegacyRuntime already reuses ClaudeBinaryResolver, CodexBinaryResolver, the OpenCode
installer, ConfigManager and ProviderConnectionService); integrity pins for binaries/config stay.
Existing teams are imported automatically with the existing stopped-import code (originals are kept until a
confirmed migration; never co-owned by Legacy and Host). Legacy stays read-only for migration until proven
unnecessary. Planned slices: (1) automatic Host profile from existing settings, (2) import/compatibility glue,
(3) switch the existing Launch to the Host by default, packaging, safe fallback.

Consequences for the open items in this file:
- Items 1, 5 and 7 below (Launch visibility with unknown liveness, installer after restart, OAuth restore) decide
  whether slice 3 is safe: with Host as default they hit every user. The conservative `isAlive === false`
  rule exists to avoid double ownership; slice 3 has to supply a proof of "not running" for migrated teams.
- The stopped-import lanes (import, import-lifecycle) are red in CI; slice 2 depends on them.
- A live-account verification harness is only worth building after slice 1 (no hand-made descriptor).

## How to reproduce quickly

- Host native tests in this handoff must use exactly Node 24.21.0 (the fixtures assert it). Root `.nvmrc`/`.node-version` use Node 24.22.3 for frozen dependency installation, packaged and Landing gates (vendored PR Monitor requires at least 24.22.3 and bundled undici is 7.30.2). Host process, emulated Desktop and Stage1 V2 lanes install with the root Node, then select the exact original 24.21.0 runtime for their proof. Sentry's Linux registered matrix separately qualifies Node 26.12.1 and Node 24.21.0. Rebuild better-sqlite3 for the selected Node first:
  `node scripts/ci/rebuild-better-sqlite3-node.cjs`. On Node 26 or with an Electron-ABI sqlite many
  vitest files fail for environment reasons only.
- Build first: `pnpm --filter agent-teams-mcp build && pnpm --filter @agent-teams/legacy-agent-host build`.
- Build the Linux process launcher before preparing Host inputs: `node scripts/build/buildLinuxNodeExec.mjs`.
- Frontend shard as CI runs it: capture the exact Host Node 24.21.0 executable first, then
  run the shard with the workspace Node 24.22.3 from `.nvmrc`. For example, with both versions
  installed via nvm, from the repository root:

  ```bash
  nvm use 24.21.0
  export AGENT_BACKEND_TEST_NODE="$(node -p 'process.execPath')"
  test "$("$AGENT_BACKEND_TEST_NODE" -p 'process.version')" = v24.21.0
  nvm use
  test "$(node -p 'process.version')" = v24.22.3
  export AGENT_TEAMS_INSTALL_PROFILE=node-ci ELECTRON_SKIP_BINARY_DOWNLOAD=1
  node scripts/ci/install-dependencies-with-retry.mjs --child-concurrency=1
  node scripts/ci/rebuild-better-sqlite3-node.cjs
  pnpm --filter agent-teams-mcp build
  pnpm --filter @agent-teams/legacy-agent-host build
  pnpm exec vitest run --maxWorkers=2 --shard=2/4 \
    --exclude '**/*.live.test.*' --exclude '**/*.live-e2e.test.*' --exclude '**/*.native.test.*'
  ```

  Keep `AGENT_BACKEND_TEST_NODE` pointing at the original executable until the shard ends.
  With a different Node version manager, use the equivalent two-version selection.
- Offline Host Desktop lane (Linux): build the launcher, then set up local equivalents of the runner variables from the repository root. Use a fresh private temporary directory for each run:

  ```bash
  nvm use 24.21.0
  test "$(node -p 'process.version')" = v24.21.0
  export RUNNER_TEMP="$(mktemp -d)"
  export GITHUB_ENV="$RUNNER_TEMP/github-env"
  : > "$GITHUB_ENV"
  export RUNNER_OS=Linux
  export HOST_EMULATED_SOURCE_HEAD="$(git rev-parse HEAD)"
  export HOST_EMULATED_LANE=claude
  ```

  Execute the Bash `run: |` body of `.github/actions/prepare-host-emulated-inputs/action.yml` with these variables (the action's two inputs are represented by the two `HOST_EMULATED_*` variables above). The action writes `host-emulated-inputs.json` under `$RUNNER_TEMP` and appends variables to `$GITHUB_ENV`; a local shell does not inherit that file, so export the generated values from the JSON before starting the smoke:

  ```bash
  while IFS='=' read -r key encoded; do
    export "$key=$(printf '%s' "$encoded" | base64 --decode)"
  done < <(node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const input = JSON.parse(readFileSync(process.argv[1], "utf8"));
    for (const [key, value] of Object.entries(input.values))
      process.stdout.write(`${key}=${Buffer.from(String(value)).toString("base64")}\n`);
  ' "$RUNNER_TEMP/host-emulated-inputs.json")
  ```

  The dependency install uses the `node-ci` profile and intentionally does not download Electron. Before the Desktop smoke reads `electron/path.txt` or launches Electron, install the pinned Electron binary and rebuild the SQLite native addon exactly as the CI lane does:
  ```bash
  node scripts/ensure-electron-install.cjs --strict
  pnpm exec electron-rebuild --module-dir . --force --only better-sqlite3 --version 44.10.1
  ```

  Ensure `/usr/bin/lsof`, `xvfb-run` (Xvfb) and `xauth` are installed; CI installs the `lsof`, `xvfb` and `xauth` packages before this lane.

  Run the complete CI display wrapper (not bare `xvfb-run`):

  ```bash
  LEGACY_DESKTOP_BACKEND_GO=1 LEGACY_DESKTOP_EMULATED_ONLY=1 LEGACY_DESKTOP_PROOF_MODE=emulated-claude-runtime-ui \
    xvfb-run --auto-servernum --server-args='-screen 0 1600x1000x24 -nolisten tcp' \
    bash -euo pipefail -c 'export LEGACY_DESKTOP_TEST_DISPLAY="$DISPLAY" LEGACY_DESKTOP_TEST_XAUTHORITY="$XAUTHORITY"; exec node scripts/legacy-agent-host/desktop-backend-smoke.ts'
  ```

  The smoke exposes `window.__agentTeamsDevStore.getState()` over CDP, which is enough to read `selectedTeamData.isAlive` while it waits.

## FIXED in this branch

- Project launch visibility: while a per-project launch is pending, the logical draft remains
  hidden behind the explicit pending presentation and provisioning banner. The full TeamDetailView
  mounts only after the ready IPC result supplies a verified physical executionTeamName; this avoids
  showing logical-draft members, tasks or destructive actions as though they belonged to the physical
  execution. Unresolved/incomplete pending states continue to use their explicit status presentation.
  The separate Launch/liveness issue below is not claimed fixed by this reconciliation.
- Strict broker tsconfig: src/features/agent-backend was pulled into tools/owned-process-broker
  through nativeGateContext -> nativeGateDiagnostics -> nativeCapturedScenario (197 TS errors on
  Host process fixtures and owned native, all platforms). Heavy diagnostics split into
  nativeEmulatedSourceDiagnostics.ts, tsconfig excludes/includes adjusted.
  The reconciled owner-loss scenario asserts the binding's stable `mainEpoch` and changed
  `hostIncarnation` across restart against the current custody-binding contract; it does not use the
  removed `profileDigest` field.
- Landing audit: vue-i18n and the pinned @intlify overrides 11.4.16 -> 11.4.25 (new advisories,
  same pin is on main, so `build` and `Exact-SHA production-domain static artifacts` fail there too).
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
   retains debt and no further signal is authorized" (desktop-proof-evidence.ts:80). The same message appeared on
   Linux right after the live-membership assertion in item 8 failed (mixed Create + Launch had already completed
   with the real Claude, Codex and OpenCode binaries against scripted model servers), so it may be a consequence
   of an earlier failed step and not a separate cleanup bug. Not reproduced on darwin.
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

## What the Host path has and has not been verified with

The Host path is opt-in: the app uses it only when AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH and
AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256 are set (AGENT_TEAMS_HOST_CANDIDATE=1 for dev:mcp); nothing in product
code writes that descriptor, only test fixtures do. The existing native lanes run the real Claude, Codex and
OpenCode binaries against local scripted model servers. There is no harness that runs the Host path with real
accounts. Everything under "Verified OK with real agents" below was run on the legacy path.

## Host-mode launch readiness (found with the dev Host switch)

With the Host selected, the Create/Launch dialog stays blocked ("Runtime environment is not available - launch is blocked") even when
the Host's own model probes pass (Claude `opus`, Codex `gpt-6-astra`: `ok: true`). Measured: catalogs are well formed and fresh, the Codex
account snapshot via the Host is healthy (`launchAllowed`, ChatGPT), Claude is `authenticated`/`authoritative`, but
`capabilities.teamLaunch` is `false`. `src/main/ipc/cliInstaller.ts` (`projectProviderAuthority`) only reports `teamLaunch` when the
provider status already has `teamLaunch === true`, and the Host-fed status sources hard-code `false`
(`CapturedRuntimeProviderStatusClient.ts` for Codex and OpenCode, `capturedClaudeMetadata.ts` for Claude); Codex is also `model_only`,
`unknown`, unauthenticated there, with the account truth merged later in the renderer. So `hasEffectiveProviderLaunchAuthority` can never
become true in Host mode. It looked ready once only because the legacy CLI status (`teamLaunch: true`) was still shown before the
Host-fed status replaced it (and a catalog older than 30 s is projected stale). Suggested rule, no new subsystem: `teamLaunch` is true
when the descriptor has a management target for the runtime, the provider is authenticated and its catalog is fresh; the Host's
create/launch preflight stays the proof of execution. Needs a decision because those sources and their tests state the opposite on purpose.

## Verified OK with real agents (legacy path, PR head c6659ae10 plus the fixes above)

Mixed Claude + Codex + OpenCode team (3-task pipeline, review approved, cross-provider DMs in all
directions, user DMs to all providers, Stop + Relaunch with history), live add/remove of members,
OpenCode-only team, cross-team messages between two leads.

## Stale member status after Stop/Relaunch and capture timing (findings)

Live check on the default Host path, mixed Claude lead + Codex member, one Electron, after the launch projection fix (#1350):

- **The "spawn failed / stopped" label is the Host's own report, not a binding bug.** For a member whose runtime is `closed`/`released` the Host launch projection reports `status: failed, reason: stopped` (`team-launch/projectLaunchRestorations.ts`). The renderer maps every Host `failed` to `error / failed_to_start` (`createHostMemberSpawnStatuses.ts`), so a stopped team shows its member as "spawn failed" and keeps doing so for the first ~1-2 minutes of the next launch until the new attempt reports `pending-bootstrap`, then `ready`. After the launch completes both store keys for the team (the logical `host-team:` key and the project instance key) end `online/confirmed_alive`. The earlier "stuck" status was the unrecovered `Launch result unknown` of the old projection, which #1350 fixed. The two keys are the intended logical/instance split (`useTeamProvisioningPresentation`, `logicalTeamName`), not a duplicated team.
- **Not changed on purpose:** the Host cannot tell a user stop from a crash (`closed` either way), so hiding `failed/stopped` in the renderer would also hide a member that died mid-run. A safe presentation fix has to combine it with the team-level alive state; left as an open item.
- **Launch error banner:** `launchTeam` already clears the logical team's transient state at the start of an attempt (`clearTeamScopedTransientState`); the stale banner seen earlier came from the old `Launch result unknown`. Not reproduced after #1350.
- **`team.launch.capture` 100+ s:** one scrypt derivation (N=32768, r=8, p=3, single queue in `management/secretFingerprint.ts`) measures ~0.3 s on this machine under load 12, so ~25 derivations are ~8 s. The scrypt count alone does not explain 100-167 s. The `model-preflight` and `final` passes of `prepareRuntimeCaptureProfiles` take different mode/source/templates (the final pass already reuses `previous: prepared.profileProofs`), so they are not provably identical and were not merged. Real cause still unmeasured: needs timing around the capture steps on a saved team.
- **Codex default model:** the Host's Codex template model was a fixed `gpt-5.5` that a ChatGPT account can refuse; it now comes from the user's own `CODEX_HOME/config.toml` (#1354). That also removed the Codex model check failure that left the Launch dialog on "Needs attention".
- **Launch dialog flicker:** while another provider's status loads, an already verified provider briefly returns to "Needs attention" (~10 s) and then back to "Ready". The proof is keyed by a draft signature that includes every provider's check list; not changed (safety-critical gate), observed only as a transient.
- **Parallel agents:** a global `pkill -f legacy-agent-host/dist/cli.js` from one agent kills every other agent's Host. Scope cleanup to the process's own worktree path.

## Create preflight with several OpenCode groups does not fit the 90 s foreground budget (measured)

Setup: Claude lead plus two OpenCode members (openai/gpt-6.2-astra, openai/gpt-5.4-mini), Host default path, dev app, machine load 4-7, after #1356 (capture reuse) and #1357 (readiness gate).

Per `prepareCreateTeamModels` call (timestamps from temporary logs in dist, not committed):

| call | total | prepareProfileTarget (per earlier group) | prepareTeamProbeAdmission | startPrepared | other |
|---|---|---|---|---|---|
| start, group 1 (Claude) | 21-26 s | none | 8.6-10.7 s | 2.7-3.1 s | draft capture before the loop |
| start, group 2 (OpenCode) | 24-28 s | ~2.2 s | 11-14 s | 7.9 s (+2.1 s in prepareContextual) | |
| read (each poll) | 3.4 s with one group, 7 s with two | ~2 s per group, repeated on every poll | none | none | final captured.assertCurrent ~0.25 s |

The app starts one new group per `prepare` and only after the previous probe finished (createdHostTeam.ts, `advanced` in createTeamCreationMethods.ts), so three groups cost about 3 x (admission + startPrepared) plus the probes plus the poll overhead, and the third group starts after about 95 s.

What it is not: scrypt. After #1356 a whole start performs about 13 derivations (3.3 s total), none of them inside admission or startPrepared.

Where the time goes (CPU profile of the Host main thread during one start, 54 s sampled; about 23 s of it is overhead of the temporary fs/stack counter used to attribute calls, so only the call chain is reliable, not the absolute numbers). Inclusive chain:

`captureCreateTeamDraft.current -> materialCurrent -> PreparedRuntimeRecipeTemplates.assertCurrent/digest -> prepareTeamModelIdentity.current/assertCurrent -> runtimeSourceGrantAuthority.read/assertCurrent -> FileManagementCommandStore.list -> parse` (each `list` re-reads, canonicalizes and zod-validates every command file; `canonicalManagementValue`, `structuredClone` and zod are the self-time leaders after the profiler overhead), plus `captureOpenCodeMcpPolicyPlugin/readCapturedMcpBytes` doing many lstat calls per member inside `captureRuntimeMcp`.

So the dominant cost is `assertCurrent()` of the captured draft being re-run many times per call (about 180 `store.list()` per 2 s while a start runs), each time re-verifying the whole source/recipe/grant chain.

Exact next change (not done, it touches the exactness checks and needs a clean profile first):
1. Re-profile without the fs wrapper (inspector Profiler via a flag file in cli.js works, see this section) to get honest self times.
2. Make one `captured.assertCurrent()` pass verify the store once: give `FileManagementCommandStore.list()` a per-pass snapshot keyed by the directory listing plus each file's (dev, ino, size, mtimeMs, ctimeMs) so unchanged files skip read, canonicalize and zod, while any changed or added file still goes through the full parse and fails closed.
3. In `readInitialRuntimeEditable`-style chains and `prepareProfileTarget` on reads, reuse the target prepared by the same command's `start` for the same (profileId, configRevision) while `assertOriginal` still holds, instead of preparing it again on every poll.
4. Re-measure the 3-group preflight; target is each start under 10 s.

Side findings: the Host answers `hold` without a UI explanation when the project path is not canonical (/tmp/... vs /private/tmp/...); the dev app picks the next free CDP port when the old instance is still shutting down, so helper scripts must read the actual port.

## Command-store snapshot: what it fixes and what it does not (measured)

`FileManagementCommandStore` now keeps an in-memory snapshot of fully verified receipts (read, digest-checked, zod-parsed). A later `list()`/`read()` still `lstat`s every file and reuses a receipt only while (dev, ino, size, mtimeNs, ctimeNs) are identical, the entry is younger than 3 s, and the file was not modified within 1 s of being verified (racy-file rule). Any write through the store, any error, a different store instance (Host restart, new lease) or an elapsed window falls back to the full read. Microbenchmark, 60 receipts of 20 KB: 10.7 ms per `list()` before, 0.7 ms after.

Live check (Claude lead + two OpenCode members, default Host path, sandboxed XDG_DATA_HOME): the command store holds only 2 receipts in a fresh data dir, so `list()` was already cheap there (about 4% of the time, about 70,000 calls in 100 s costing 3.8 s with the snapshot). The three-group preflight still did not reach Ready: the Claude probe completed in about 40 s, while the first OpenCode probe spent about 74 s between its start and the OpenCode server loading its first config, then its session was created only 10 s before the probe deadline and the probe was cancelled (held). So in a lean store the dominant cost is the Host-side preparation before the OpenCode server is used, not command-file reads. That interval is the next thing to profile (honest inspector profile without an fs counter); the snapshot is independent of it and helps stores with many receipts (many teams or commands).

## Create preflight with three provider groups (measured 2026-12-06, macOS dev app, Host default)

- **Claude + Codex:** Ready about 54 s after the click, team created and Running. This works.
- **Claude + Codex + OpenCode (`openai/gpt-6.2-astra`):** the Host answers `hold` when it starts the OpenCode
  group and the app reports "Captured Host creation check unavailable". Claude took ~21 s and Codex ~36 s, so
  the OpenCode admission, start and probe begin late in the flow.
- **Cause:** an OpenCode group's proof lives in the readiness epoch that the first start request fixes
  ("anchored before aggregate preparation, never renewed", `prepared.anchor.expiresAt`). The protocol caps that
  epoch at 100 s (`remainingMs <= 100000`, about a dozen sites: readiness origin, transfer, roster membership,
  launch capture). A sequential Claude + Codex + OpenCode flow does not fit it on this machine.
- **Done in the app layer (PR #1361):** every start request has its own 99 s request budget with a 6 min flow
  cap, and the generated profile gives all model checks one 120 s window. This removes the shared 90 s clock and
  the early expiry of the first group's proof, but it cannot extend the OpenCode epoch.
- **Needs an owner decision on the Host side:** raise the 100 s epoch consistently, or give each provider group
  its own epoch, or let one start request advance independent groups concurrently (the Host serializes groups on
  purpose, one group per start request).
- **Test hazard found while reproducing:** the "Sync model with teammates" toggle in the Create form resets the
  member providers to the lead's provider when it is switched on again, so a "mixed" team created through the
  form must be checked for its real member providers before it is used as evidence.

## Tests that fail on a clean macOS checkout (not caused by the preflight work)

`protected-create-team-preparation.test.ts` (3 failures) and `team-create-launch.test.ts` fail on the base commit
as well, with `Provider management command held` from `runtimeSourceGrantAuthority.metadataCurrent` and a
derivation count mismatch (6 !== 4). The held path goes through `captureOriginalFingerprintIdentity`, the file
identity check that relies on Linux-only primitives (see the PR252 notes). Classified as an environment issue on
macOS; not verified on Linux, so confirm on a Linux CI run.

## Create preflight with a slow provider group: state after the per-group epoch change (D9)

- Merged by this change: one `READINESS_EPOCH_MAX_MS` (240 s) for the Host schemas and the Desktop Create budget; a Claude/Codex/OpenCode V1 group's proof is valid for 180 s (`teamModelProbeMechanism`), the OpenCode V2 allowance stays 90 s.
- Live evidence (Claude lead + Codex + OpenCode `openai/gpt-6.2-astra`, Sync model with teammates OFF): Claude proof done at +10 s, Codex at +41 s, both with 180 s windows. The OpenCode group is cancelled at exactly 90 s after its own admission (cold `opencode serve`: admission + start + model call does not fit the V2 90 s outer allowance), so the form never reaches Ready on a cold server.
- Still missing: the same run on a WARM OpenCode server (start the app, let one OpenCode check finish, then Create), a reply from every member, Stop + Relaunch, and Claude + 2 OpenCode models.
- Next real change if the warm run also fails: the 90 s V2 allowance (`prepareTeamModelIdentity.ts`, guarded by `opencode-v2-model-probe.test.ts` "never increases") or the cold-start cost itself (admission 11-37 s).
- Run later: `pnpm stage:legacy-host-node`, then `AGENT_TEAMS_ELECTRON_USER_DATA_DIR=<dir> XDG_DATA_HOME=<sandbox with a symlink to auth.json> pnpm dev:mcp --remoteDebuggingPort <port>`; paste the members JSON into Create, switch "Sync model with teammates" OFF, click Create, and read `userData/agent-backend/host/store/management-commands` for provider/phase/expiresAt of each group.
- Side finding: a Host process (`legacy-agent-host/dist/cli.js`) stayed at ~94% CPU for 20 minutes after the cancelled OpenCode probe, while the renderer was idle (9%); look for a poll/retry loop after a cancelled V2 probe before the next live run.

## Host Create tests that failed before the stage-1 PRs: real causes (H4, Linux)

These are NOT macOS-only. They fail identically on Linux (Node 24.21, Hetzner) at 1438e87f and earlier.
Earlier note above ("environment issue on macOS") is superseded by this section.

Fixed here (`protected-create-team-preparation` 16/19 to 17/19, `team-create-launch` 12/16 to 15/16):

- Fixture drift. `tests/fixtures/runtime-source-selection.ts` built `RuntimeSourceIndex` with only
  `captureFingerprintIdentity`. A source published with a KDF header is re-qualified through
  `captureOriginalFingerprintIdentity` (wired in `createHostProviderManagementComposition`); without it
  every original read held (`runtimeSourceGrantAuthority.metadataCurrent`, `?? held()`). The fixture now passes
  `ManagementFingerprintIdentity.captureOriginal`, as `runtime-source-selection.test.ts` and production do.
- Product defect. A captured recipe reference also carries its `memberId`. `captureRecipeLauncherSourceSelection`
  and the saved-team draft recipe (`savedTeamModelProbe.ts`) passed it into the strict `{ sourceId, revision }`
  selection schema: a saved team whose member has a published runtime source failed its model probe with a
  ZodError (`unrecognized key memberId`). The reference is normalized once (the member is passed separately) and
  `assertCurrent` compares the normalized form.
- Test drift. "Create compiles the same mixed-provider form ..." compared two captures with `deepEqual`; each
  capture carries its own liveness closures (distinct references), so the test now compares the plain values.

Still failing on Linux (not changed, with what is known):

- `protected-create-team-preparation`: "the first Create cutoff survives identical retries ..." asserts 4 derivations
  and observes 6 (`tests/protected-create-team-preparation.test.ts:435`). Not a held error. Either the expected
  count predates the Create capture/target changes, or two derivations that should be shared are repeated; decide
  with the owner of the Create preparation which count is the contract.
- `protected-create-team-preparation`: "historical source-associated Create exposes only original read and cleanup when
  material is unavailable" holds in the fixture's second `publish` (`RuntimeSourceIndex.current` to
  `bindLegacyRuntimeSourceGrant`, `runtimeRecipe.ts`) after `seedLegacy(f, true)`. The legacy grant binding rejects the
  later publication in this fixture; needs a decision whether a legacy-seeded fixture may publish again.
- `team-create-launch`: "an interrupted published Create preserves B ..." fails at the last `submit` (test line 797)
  with `Runtime operation hold` from `assertRosterEditable` / `RuntimeOwner.assertMemberReleased` inside
  `readCreatedLaunchAdmission`. After a fresh Launch on C has opened the members, a repeated Create `submit` now
  holds because custody is not released; the test still expects an idempotent `partialCreated: true`. Product intent
  (idempotent re-submit of a partially created team vs. holding while its members run) must be decided first.
