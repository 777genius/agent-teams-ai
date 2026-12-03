# Local WorkSync / autonomous Goal qualification

Operator checklist for PR #1315. Use the exact current PR source in a separate clean worktree. These test-only commands do not merge, release or enable Goal by default.

## 1. Prepare the original environment

Record the full PR head and Stage 1 base, OS/architecture, installed native CLI versions and Node/pnpm versions. Verify the repository remote; fetch refs/pull/1315/head and compare FETCH_HEAD with the selected full SHA before creating a new detached worktree. Never stash, reset or clean someone else's work. Use the qualified Host/canary Node v24.21.0, the canonical root/renderer Node from .node-version (26.12.1 at this revision), and the packageManager pin from package.json with the frozen lockfile. Follow the existing installation procedure when dependencies are missing. No automatic upgrades, substitute binaries, new accounts or widened permissions.

## 2. Model-free local qualification

Set EXPECTED_HEAD to the selected full SHA and enter the isolated checkout. Select the qualified Host Node v24.21.0 in PATH so pnpm child commands use that same runtime, then execute:

```bash
node --test scripts/e2e/native-prompt-suggestions-real/local-goal-check.test.mjs
node scripts/e2e/native-prompt-suggestions-real/local-goal-check.mjs --head "$EXPECTED_HEAD"
```

The launcher uses the original Host build, test typecheck, and all existing autonomous-goal-*.test.ts files plus runtime-goal-claim.test.ts (26 files when introduced). It does not launch the real-vendor canary or spend model quota. It retains each stage's actual exit status, TAP counts, source/platform and original logs under a private ~/.cache/agent-teams-real-e2e/local-goal-* directory. Exit 0 is a nonempty all-pass focused cohort; 1 is failure; 3 is partial (skip/todo). Missing summaries and failed stages are not green. Some tests have original platform-specific skips; record their exact reasons. The launcher test's unsupported-runtime refusal case is intentionally skipped on the supported pinned POSIX runtime.

| Required behavior | Existing controlled test carriers under packages/legacy-agent-host/tests (all have the .test.ts suffix) |
| --- | --- |
| G01/G02 original goal intake, unrelated backlog, manual work | autonomous-goal-intake, -host, -task-provenance, -manual-start |
| G03/G04 progress, finite recovery, duplicate wakes and claim races | autonomous-goal-policy, -decision-races, -evidence, -wake; runtime-goal-claim |
| G05/G06 review/rework, late writes and exact final publication | autonomous-goal-review, -host, -evidence |
| G07 original CI wait identity, shared observer, backoff and supersession | autonomous-goal-waits, -wait-replay, -timer-recovery |
| G08/G11/G13 restore/restart, fault windows, attempt/deadline/Resume | autonomous-goal-restore, -restart, -recovery, -controls, -admission |
| G09/G10 required approval, active Stop and unknown custody | autonomous-goal-review, -stop-oracle, -runtime-guards |
| G12/G14/G15 independent-member isolation, evidence refusal and authority | autonomous-goal-isolation, -native-authority, -evidence, -intake |
| G16/G17 finite model wiring and bounded runner/diagnostic evidence | autonomous-goal-native-model, -real-runner, -real-preflight, -real-diagnostics; genuine and long-run acceptance separate |

Switch PATH to the qualified root Node selected by .node-version (26.12.1 at this revision), then run the existing focused renderer/transport regressions from the same checkout. Retain actual stdout/stderr and exit codes:

```bash
pnpm --filter agent-teams-mcp build
pnpm exec vitest run --maxWorkers=1 \
  src/renderer/components/team/messages/ContinueUntilDoneControl.test.tsx \
  src/renderer/components/team/messages/MessageComposer.pendingSend.test.tsx \
  src/renderer/hooks/useComposerDraftAttempt.sync.test.tsx \
  src/renderer/services/composerDraftRecovery.test.ts \
  src/renderer/services/composerDraftRepository.test.ts \
  test/features/agent-backend/autonomousGoalReads.test.ts \
  test/features/agent-backend/autonomousGoalTransport.test.ts \
  test/renderer/hooks/composerDraftPublicContract.test.ts \
  test/main/services/team/LegacyNativeStopOrdering.test.ts
```

The focused launcher is not a replacement for the existing full Host suite (pnpm --filter @agent-teams/legacy-agent-host test), workspace/root builds, types, typed lint and canonical test gates. For actual Electron controls use the existing Host Emulated Acceptance workflow's exact provider-specific finite-peer capture/preparation and desktop-backend-smoke.ts lanes on the qualified platform. Those lanes are physical Desktop proof with scripted peers, not genuine inference. Do not invent missing fixture captures or use receipts from another SHA.

## 3. Native preflight and actual CLI/model proof

Switch PATH back to the qualified Host Node v24.21.0 for the native runner. Use the existing runner, not a second provider harness. Record the authorized current account/model/binary, the limits for the invocation, and the actual available prior invocation and cleanup evidence. The bounded genuine Codex route retains Codex 0.162.0, gpt-6.1-sol and fresh model-free preflight. On 2026-12-01 the user explicitly authorized replacing the unavailable original zero-input helper. The replacement allocation-only mode below uses the existing real test and cleanup runner; it has its own source identity and does not claim the missing helper's hash or execution history.

The user's subsequent instruction to continue despite unknown historical account and allowance permits completing this same single bounded scenario on the already configured account. The original agreed plan requires genuine productive work, limits and Stop; the later historical-account/remainder recovery condition was an operator precaution. Keep the existing 8 productive and 4 Stop automatic-input limits, model/runtime pins, time bounds and cleanup obligations. Record this invocation separately, with historical identity and consumption unknown: do not claim a recovered remainder, reset a historical ledger, or describe 8 + 4 automatic intents as a paid-model-call limit. Do not switch accounts, log in, add another provider run, or automatically retry a failed or uncertain genuine request. Any additional genuine qualification retains its separate authorization and limits.

Set REAL_CODEX_BIN / REAL_CLAUDE_BIN to the selected qualified absolute native executable and REAL_CODEX_MODEL / REAL_CLAUDE_MODEL to the approved model. Use a fresh mode-0700 REAL_RECEIPT_DIR outside the checkout for each invocation, on the same filesystem as the fresh private TMPDIR checked by the existing free-space guard. Keep completed original receipts before copying reviewed evidence elsewhere. The original runner's existing Codex guard admits 0.162.0 and restricts 0.169.0 to darwin-arm64; it does not establish other tuple support. With the exact Host already built, run the following model-free preflights separately, without --strict so the intentional preflight-only result is exit 3:

```bash
node scripts/e2e/native-prompt-suggestions-real/run.mjs --scenario autonomous-goal --vendor codex --preflight --no-build
node scripts/e2e/native-prompt-suggestions-real/run.mjs --scenario autonomous-goal --vendor claude --preflight --no-build
```

Check receipt.source, binary hash, version, model and reasonCode. preflight-only does not prove authenticated allocation or inference, and an unknown account probe must not become PASS. Do not initiate login, renew credentials, switch accounts or assume a remaining allowance. Missing historical invocation or cleanup evidence stays explicit and does not prevent independent model-free checks.

After the applicable preflight, use a new private receipt directory and the command-scoped allocation flag for the selected original Codex target:

```bash
REAL_GOAL_ALLOCATION_ONLY=1 node scripts/e2e/native-prompt-suggestions-real/run.mjs --scenario autonomous-goal --vendor codex --no-build
```

This opens the two original native allocations, verifies empty Runtime/Goal/command/task/message stores, stops their exact generations, and checks retained closed/released records after the same Host closes. It sends no model input. Require `qualificationMode: allocation-only`, `allocationProbe.status: pass`, `reasonCode: allocation-only`, the same original bindings before/after, zero work counters, `originalAuthUnchanged: true`, `hostCleanupConfirmed: true`, `processGroupObservedAbsent: true` and `privateWorkRemoved: true`. The overall result deliberately remains `inconclusive` with exit 3; it does not qualify productive completion, automatic continuation, or active Stop. A malformed allocation flag fails before discovery, so a typo cannot silently select productive work. The original 16-minute outer bound and 74-second cleanup allowance remain unchanged. Do not carry `REAL_GOAL_ALLOCATION_ONLY` into a productive run, and do not infer historical remaining allowance from the fresh empty TEST stores.

Only after explicit approval and all applicable original prerequisites, run ONE of these commands for the selected provider; do not automatically spend both. Keep the exact source/dist, native executable, model/account and preflight identity. Unset stale REAL_GOAL_PREFLIGHT_ONLY and REAL_GOAL_ALLOCATION_ONLY overrides before the authorized live run.

```bash
node scripts/e2e/native-prompt-suggestions-real/run.mjs --scenario autonomous-goal --vendor codex --strict --no-build
node scripts/e2e/native-prompt-suggestions-real/run.mjs --scenario autonomous-goal --vendor claude --strict --no-build
```

The original real canary uses two actual native agents, a productive Do goal (8 automatic attempts) and separate active Stop goal (4), within the unchanged 120-second member/Stop, seven-minute productive, sixteen-minute outer and 74-second cleanup bounds. Require the correct disposable arithmetic JSON, single final publication, no human Continue, unchanged passive-read attempt count, an exact productive worker continuation joined to its earlier settled input and subsequent successful Runtime input (productiveWorkerContinuation), and no new automatic claim/debit/final publication after Stop. The outer receipt must be pass, both success and stop pass, productiveWorkerContinuation present, original Host cleanup and group absence confirmed, privateWorkRemoved true, and exact source/Node/binary/model pins correct. A zero exit or internal success field alone is insufficient.

Do not automatically rerun unknown or failed paid requests. For unknown cleanup retain the protected private TEST tree, stop further live work and report the original evidence privately. Use only original authorized cleanup, never PID guessing or broad process kills. Do not upload credential copies, raw native logs, auth files, environments or private configurations. Share bounded redacted receipts/logs only after reviewing them.

## 4. Evidence handoff and limits

Return the exact SHA/base, platform and provider/model; per-stage actual exit/pass/fail/skip counts and reasons; original log and receipt paths with SHA256; original input IDs, operation refs, attempt/debit and productive continuation witness; final publication, Stop and cleanup facts. Distinguish controlled Host, renderer/transport, physical Desktop finite peer, genuine CLI+model, and not run. Retain failure evidence before fixing; a changed source requires new build/qualification. No merge or workflow dispatch is authorized by this guide.

The short real canary is Do-only, not a six-to-eight-hour unattended proof, live Delegate matrix, full physical Desktop or actual external CI observation. Keep all original canonical/inherited gates, six actual-CLI scripted Do/Delegate profiles and the separately budgeted genuine G17 long-run qualification. Actual long-run testing must use real elapsed time, approved disposable scope and independent cleanup/attempt ledger; never accelerate time or simulate CI and describe it as overnight success. This guide launches no long-running genuine scenario.
