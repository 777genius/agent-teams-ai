# CI qualification by change scope

`Full qualification` is the single required merge check. It validates the jobs selected by an immutable local Git diff; a skipped or failed selected job cannot qualify. Unknown paths, ambiguous events, renames, unsupported file modes, and mixed areas fall back to full CI. The `ci:full` label forces full qualification.

| Scope           | Allowed changes                                                                                                                | Required checks                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Documentation   | Markdown under `docs/`; root README, CHANGELOG, CONTRIBUTING, AGENTS, CLAUDE, AGENT_CRITICAL_GUARDRAILS; `.github` PR template | Changed text formatting and scope-policy tests                                                                                      |
| Assets          | Raster images under `docs/` or `landing/assets/`, optionally documentation                                                     | Asset signature/size checks and scope-policy tests                                                                                  |
| DMG artwork     | Raster images under `resources/dmg/`, or only validated display fields in `package.json` `build.dmg`, optionally documentation | Asset/configuration validation plus macOS fixture DMG build, mount, background hash, Finder icon coordinates, and Applications link |
| Renderer source | Added/modified TSX UI primitives directly under `src/renderer/components/ui/`, optionally documentation                        | Workspace typecheck, renderer/features lint, architecture guards, and all root test shards                                          |
| Full            | Runtime, IPC, shared code, dependencies, signing, packaging logic, workflows, other source, or unrecognized changes            | Existing full qualification and applicable platform packaging checks                                                                |

Source narrowing is intentionally limited to UI primitives. Root tests remain broad because cross-feature usage makes filename-only test selection unsafe. Extend the allowlist only with corresponding impact evidence and policy regression tests.

DMG artwork uses a disposable app bundle and never launches the application or an agent runtime. It verifies the installer layout with the pinned electron-builder implementation. Platform packaging still runs for dependency or packaging logic changes.

Title/body-only PR edits retain the authenticated CI run for the same head, base and synthetic merge instead of repeating it. The edit run skips the heavy jobs but still reports `Full qualification` for the head. On a ready PR that check passes only after the same-input run has completed full qualification and that result is re-authenticated. If the edit arrives while that run is still queued or running, which is the usual case for bot-written descriptions, the check waits for it: it reads the run status once a minute and repeats the full proof when the run settles or a status read fails, for at most 90 minutes. While the token's core API budget is below a quarter of its limit, the wait pauses until the budget resets instead of polling. The check fails when the awaited run fails, is cancelled without a newer same-input run from `opened`, `synchronize`, `reopened` or `ready_for_review`, the PR head or target branch moves, the proof fails three times in a row, or the deadline passes. A label run is not accepted as such a newer run, so a label change during the wait fails the edit gate while the label run reports its own `Full qualification`. The check never passes or skips early. If it failed because the awaited run failed, re-run all jobs of the newest CI run for the head: a re-run edit run plans again and either re-authenticates a since successful run or runs the checks itself. The edit run relies on the unchanged diff having the awaited run's scope. If only its own classification fails (for example a git timeout) while the awaited run was focused, its check fails; re-running that edit run plans again.

A title/body edit without reusable full evidence, for example after a focused qualification, a failed or cancelled run, or while a scoped run is still running, classifies the unchanged diff again and runs the same scoped checks as a push would. On a ready PR, label changes are classified the same way and requalify current code. On a draft PR, unrelated label changes run fast feedback; an explicit `ci:full` label change or malformed label payload retains full verification. Base changes and unknown edits run full CI. Legal texts and issue templates under `.github/` run full CI, so their wording is never reformatted to pass the focused check. Scoped evidence reuse is intentionally not introduced. Postmerge reuse still requires complete full-tier evidence; a focused pass cannot qualify unrelated code or a different tree.

| PR event (same head)                                       | Edit run does                                              | `Full qualification` of the edit run      |
| ---------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------- |
| Title/body edit, same-input full run completed green       | Plan only                                                  | Passes after re-authenticating that run   |
| Title/body edit, same-input full run queued or running     | Plan only                                                  | Waits, then passes or fails with that run |
| Title/body edit, latest same-input run failed or cancelled | Classifies the diff and runs its checks                    | Result of its own checks                  |
| Title/body edit, scoped diff, scoped run not reusable      | Runs the scoped checks again                               | Result of its own checks                  |
| Title/body edit on a draft with an attested same-input run | Plan only                                                  | Fails, as for every draft                 |
| Base change or unknown edit                                | Full CI                                                    | Result of its own checks                  |
| Proof cannot be completed (API, identity, ambiguity)       | Plan: classifies the diff and runs its checks. Gate: fails | Never passes without complete evidence    |

## Small intermediate commits

Keep an in-progress PR as a **Draft**. Main CI already runs fast feedback
(typecheck, fast lint and architecture guards); draft feedback cannot qualify
`Full qualification` for merge. Mark the PR **Ready for review** when it
is ready to run full or scope-selected qualification.

Draft feedback runs the existing `typecheck:workspace` and `lint:fast` scripts
through the Foundation `ci-feedback` profile, concurrently on the same runner.
The plan tests require both tasks; a failed or missing Foundation step cannot
support metadata continuity. Native checks, selectors and the full gate remain
repository-owned. Foundation is pinned to an exact release that satisfies the
repository's three-day dependency release-age policy.

The OpenCode Windows packaged workflow selects the original V1 and V2 path
scopes from the immutable PR diff. When both apply it packages the app once,
then runs both native scenarios in separate disposable profiles on that runner.
A diff that cannot be read or contains an unclassified path runs both; manual and reusable calls retain
their explicit mode. The old V2 wrapper is retired, but its original paths,
V2 scenario and failure evidence remain. This reduces duplicate packaging and
runner allocation; sequential scenarios can take longer than parallel runners.
If the first scenario fails, the next one still runs on the same package when
no process from the package or the failed profile survived, so its result is
not lost. When a process survived or the failed profile is unknown, process
retirement is not proven and the next scenario is reported as not run. The job
fails when any selected scenario fails or does not run, and
`packaged-failure-mode.json` lists every failed scenario. A hung scenario can
still exhaust the 75 minute job budget before the next one starts.
For example, PR #982 [V1](https://github.com/777genius/agent-teams-ai/actions/runs/49618396979)
and [V2](https://github.com/777genius/agent-teams-ai/actions/runs/49618395488)
packaged separately for 6m24s and 8m49s respectively; both runs later failed
qualification. These are baseline observations, not a measured speedup.

CodeQL, Codex runtime installation, public runtime bootstrap, OpenCode desktop
and packaged E2E, Anthropic-compatible packaged E2E and the three-OS Teams
creation page Electron E2E defer automatic PR jobs while the PR is draft.
`ready_for_review` runs them for the current diff when
their path filters match. Converting back to draft cancels superseded PR runs.
Announcement validation continues on drafts because it validates publishable
content. All these workflows follow [run supersession](#run-supersession):
a newer revision of the same PR cancels its obsolete runs, while main,
scheduled and manually dispatched runs remain independent.

Use **Actions → the relevant workflow → Run workflow** for an early smoke or
packaging check while drafting. Manual runs and scheduled security scans still
run regardless of draft state. Keep `ci:full` for forcing full change scope on a
ready PR; it does not turn a draft into a merge-qualified PR. Do not use
`[skip ci]`: it suppresses the workflow that reports the required merge check.
There is no line-count-based bypass for small changes to runtime or shared code.

## Intel macOS lanes

Decision (owner, 2026-12-18): `macos-15-intel` (darwin-x64) jobs are not run on
`pull_request` and are not part of PR aggregators. On PR #982 they were 45% of
macOS runner time, regularly hit their job budgets and often waited for a
runner. `scripts/ci/intel-mac-lane-policy.mjs` is the only decision point,
called through `.github/workflows/intel-mac-lane-policy.yml`:

| Event                                     | darwin-x64 lanes |
| ----------------------------------------- | ---------------- |
| `pull_request` without label              | Not scheduled    |
| `pull_request` with `ci:intel`            | Run and required |
| `schedule` (nightly), `workflow_dispatch` | Run and required |
| Any other or unknown event                | Run and required |

Affected lanes: packaged smoke, Host process fixtures, Embedded V2.1.4
original Host, public runtime bootstrap and native OpenCode app lifecycle.
`packaged full gate` reads the same event and requires exactly the selected
platforms, so a required Intel lane can never be dropped silently. Adding
`ci:intel` re-runs Electron packaged CI at once; the other workflows read the
label on the next push or can be dispatched manually. Release and signing
builds (`release.yml`, `macos-signing-qualification.yml`) and the manual Mac
updater workflows keep darwin-x64 unconditionally. Of the five Intel workflows only
`runtime-bootstrap-smoke.yml` also runs on a path-filtered `push` to main.

`release.yml` does not build until each of the five workflows has a green
`schedule` or `workflow_dispatch` run on the release commit
(`scripts/ci/intel-mac-release-coverage.mjs`). Nightly runs cover only the main
head, so for any other release commit run them with
`gh workflow run <workflow>.yml --ref release/macos-signing` first.
`test/workflows/intelMacLanePolicy.test.ts` fails if a PR workflow schedules an
Intel job outside this policy or the release gate misses one of them.

Before pushing any workflow change, run `node --test test/scripts/ciOptionalWorkflows.test.mts scripts/ci/*policy*.test.mts`, `pnpm vitest run test/workflows test/scripts` and `actionlint`: CI only runs the workflow contract tests inside the `plan` job, and a red `plan` skips every job that needs it.

## Run supersession

Workflow concurrency decides which runs a newer run may cancel. Automatic check
workflows use one canonical expression, defined in
`test/workflows/runSupersession.mts`. `test/workflows/runSupersession.test.ts`
evaluates the concurrency of every workflow for simulated events and fails for a
workflow that has no assigned policy.

| Event                                                   | Group identity                | Cancels older runs in the group                                               |
| ------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------- |
| `pull_request`                                          | Workflow, event and PR number | Yes: a newer run for the same PR stops its queued and running checks          |
| `push` to another branch (not default, not `release/*`) | Workflow, event and ref       | Yes: older runs of the same branch                                            |
| `push` to the default branch, `release/*` or a tag      | Workflow, event and run ID    | No: every commit keeps its own evidence, such as the announcement range check |
| `schedule`, `workflow_dispatch`                         | Workflow, event and run ID    | No: manual runs never cancel each other                                       |
| `merge_group`                                           | Workflow, event and queue ref | No                                                                            |

PR groups use the PR number rather than the head branch, so fork PRs and a fork
branch named `main` cannot share a group with pushes. Including the event name
keeps a PR number, branch name and run ID from colliding.

Explicit variants:

- `CI` appends an edit suffix: each `edited` run gets its own group and never
  cancels code checks, as before. Later edits do not cancel edit runs either:
  the metadata and postmerge proofs never cross a cancelled run on the same
  head, so a later edit or the post-merge main run would repeat full CI.
  Title/body edit runs stay cheap instead (see above).
- `Electron packaged CI` isolates only title/body PR edits; a base change runs
  its code checks and supersedes older ones. Its nightly and manual runs exist
  for [Intel macOS lanes](#intel-macos-lanes) and never cancel.
- Landing deployment keeps one cancelling group per ref, so a newer push or
  dispatch cancels an older deployment that is still queued or running. A
  manual re-run of an older run deploys its original commit, so do not re-run
  superseded deployments.
- Release, signing and draft recovery workflows queue per release tag, ref,
  release ID or fixed operation group and never cancel running work. GitHub
  keeps at most one pending run per group, so a third queued operation replaces
  the pending second one.
- ReviewRouter, the manual-only Mac updater workflows and reusable workflows
  declare no workflow-level group. A called workflow sees the caller's `github`
  context, so the same expression there would join the caller's group and cancel
  or block the caller.

Cancellation never passes the required check. `Full qualification` keeps its
static name and runs only `if: always() && !cancelled()`: a cancelled run reports
it as cancelled, never skipped or successful, and the PR waits for a newer run.
Job-level `always()` conditions in cancellable workflows must include
`!cancelled()`, so a cancelled run does not start further jobs.

### 2026-12-15 current-candidate resource and routing fixtures

PRE: canonical run49485390727 on consumer1370afcf/current target2272c821
failed typed lint(main) at the existing8192 MiB V8 heap limit (exit134;
last GC approximately8113→8046 MiB). No ESLint rule violation preceded the
resource failure. Preserve the same four source roots, typed rules, heap
limit and MCP package check; run each root in a separate sequential ESLint
process with its own cache file so completed project state is released.
This is a proposed resource correction until the original gate completes.

The same run's test(2/4) passed9022 cases but failed the three original Host
HTTP routing cases because their production server had no renderer build
and correctly warned that it was serving API only. The fixture now owns a
minimal temporary renderer directory through the existing RENDERER_PATH
option and removes it after stopping the real server. The console guard,
production warning, real router and all200/414/reader-identity assertions
remain unchanged. Validate the exact owning file and changed-file lint.

The test(3/4) captured-management case reached its original60000ms total
budget after23 successful IPC calls and two real Host lifetimes. The24th
OAuth-cancel call was only22ms old; this is not evidence of a hung request.
The root command ran two Vitest workers, and timestamps establish overlap
with the existing82075ms Host lifecycle fixture and other real fixtures.
Use the existing `test:ci` one-worker policy in each of the same four shards.
The case inventory, original budgets, cleanup and assertions stay intact.
This is a resource-isolation correction requiring the actual CI result,
not a claim that CPU contention has been measured as the cause.

POST, local: all three real HTTP routing cases pass; typed lint has zero
errors and one filesystem-path warning. Existing CI selection/reuse tests
pass83/83; parsed workflow checks preserve every original lint source root
and selector, and the changed shell passes syntax validation. Independent
review approved renderer fixture ownership/teardown and separate lint cache
layout. The local isolated `src/main` lint process was killed with exit137
before completion; no local full-main lint PASS is claimed. The actual
runner must still qualify the resource correction under its unchanged heap.

The isolated local captured-management fixture also reached the original60s
budget with one worker (19 fulfilled calls and the20th pending). This does
not establish that worker isolation alone fixes the CI failure; the local
outer Node24 runtime also differs from the CI outer Node26 runtime. Retain
the actual original timings and require the new full runner result.

PRE, original Codex-login Desktop job152345951664: browser/device login
passed, but the later finite Claude UI standalone schedule retained a
held/unconfirmed cleanup result before any standalone peer input. The job
uploaded the wrapper receipt but omitted the original app logs and retained
Runtime records. Preserve those same narrowly selected TEST-only artifacts
already used by Host Emulated Acceptance: app stdout/stderr, the two durable
log rotations and Runtime session JSON. No new read, RPC, replay or product
behavior is introduced. Their later capture cannot prove atomic cleanup
at the original failure; the real scenario remains unqualified.

## Manual check first, long E2E lines second

Before debugging a long Desktop E2E line (for example `Host OpenCode V1 and V2
source selection Desktop`), check the product behavior by hand with `dev:mcp`
in an isolated profile (own HOME/XDG/userData/tmp; on Hetzner under
`/srv/workers/<name>`; never the real `~/.claude` or app data). A line that
stays red only because of harness drift may be frozen with a note here and
re-enabled once `dev:mcp` confirms the product works. Freezing a required job
needs an explicit owner decision; do not disable it silently.

Current note: the V1 source-selection line has had its harness repaired up to
the final Stop/history steps. If it is still red after wave 6.6 and `dev:mcp`
confirms Create, reply, Stop and history work, freeze it here and re-enable it
when the harness is stable. Do not spend more than one agent pass on it.

## Fast local loop

Check a commit in minutes on the warm Linux checkout before waiting for CI:

```bash
scripts/dev/fastcheck.sh <git-ref-or-sha> [T0|T1|T2]   # default T1
```

The script pushes the commit over ssh into a private bare repo on the host (never to GitHub), runs it in a throwaway worktree with `node_modules` hardlinked from the warm checkout, and removes the worktree afterwards. Nothing is installed or built on the Mac. `pnpm install` runs only when `pnpm-lock.yaml` or `patches/` differ. Up to 3 runs share the host, each in its own worktree.

| Tier | Runs                                                                                                                      | Typical time |
| ---- | ------------------------------------------------------------------------------------------------------------------------- | ------------ |
| T0   | `typecheck`, `typecheck:legacy-host-scripts`, `guard:source-file-size`, `guard:team-provisioning-architecture`            | ~35 s        |
| T1   | T0 + `vitest related` for files changed against the base, plus Host, controller, MCP and ledger tests of changed packages | ~2 min       |
| T2   | T1 + `vitest run test/workflows test/scripts`, `node --test test/scripts`, `actionlint` for changed workflows             | ~4 min       |

Branch rule: the base is `integration/pr982`, and every agent starts from it. The script prints the SHA, the base and how many commits it is ahead, and refuses a commit that does not descend from the base unless `--any` is passed. `FASTCHECK_BASE=<ref>` changes the base for a single run.

When to use what:

- Fast loop: after each commit, before handing over a SHA.
- CI waves: when a batch from `integration/pr982` is pushed to the PR, for the full matrix (Windows, macOS, packaged, long E2E).
- `dev:mcp` on the Mac: for product flows (Create, Add, reply, Stop, history) that need the real UI.
