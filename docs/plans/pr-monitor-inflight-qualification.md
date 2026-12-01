# Inflight implementation qualification

This record accompanies the [approved full-parity plan](pr-monitor-inflight-full-parity.md).
The plan describes acceptance; this file records executed evidence and remaining work.

## Scope and delivery

The implementation remains in [PR Monitor #3](https://github.com/777genius/pr-monitor/pull/3)
and [Desktop #1327](https://github.com/777genius/agent-teams-ai/pull/1327).
The original Inflight UI and pure engine are shared packages. This increment integrates
Agent Teams Desktop; it does not add hosted Web, GitLab, a public package release or
changes to Review Router. The upstream source remains pinned to
`55f9859add5a5e968b5af95940d7ab7524abef64`.

## Recovered checkpoint

The previous producer source `1a671b4459f44d7586c0310a5b876b3b095f68b2` completed
the full local check (161 tests, packed consumer and formatting) and the
[qualified artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46747195551).
These are historical results. They do not certify subsequent fixes or Desktop.

The handoff contained unpublished Desktop accuracy, source configuration and native
scenarios. Those changes and the approved plan were recovered without discarding
the previous implementation. Final qualification must use a coherent, source-pinned
0.2.0 package cohort and its actual installed artifacts.

## Review corrections in this continuation

- Pane navigation uses the actual string returned by `getPaneForTab`.
- Accuracy reloads durable state after a committed write whose view generation
  retires before acknowledgement; it cannot lose an already stored estimate.
- Queue forecasts require a known, unique, contiguous position prefix. Unknown,
  missing and duplicate positions cannot invent a predecessor or an immediate merge.
- Ordinary PR workflow definitions use GitHub's executed `WorkflowRun.file` with
  immutable revision and run identity proof. PR head YAML is not substituted for
  the executed definition. Opaque node IDs and canonical run URLs support large IDs.
- Workflow proof reads preserve inventory capacity and the final queue-verification
  reserve within the existing total request budget.
- The icon dependency is selected within the host's unchanged release-age policy.
- A forecast is acknowledged only when its row intersects the window and every
  clipping ancestor, including the Desktop page's outer scroller.
- Production-settings authority failures immediately clear old private payloads,
  before a delayed follow-up authority read can finish.
- Sign-out and cancellation revoke native authority without resolving a possibly
  missing worktree or origin; an older pending login cannot resume after revocation.
- An unsupported repository after saving production settings immediately clears
  the old repository, list, inspector and selection, while the explicit legacy
  board-to-list compatibility path remains available.

## Current installed-cohort preflight

The producer source is `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.
Its local build, typecheck, all 175 maintained package tests, and packed public
entrypoints in an isolated clean consumer passed. The complete local command did
not pass: the environment killed the typed-lint subprocess without a diagnostic.
The exact-commit [qualified artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46755891110)
subsequently passed its full source gate and original-source replay. The required
three-platform CI matrix is tracked separately and is not implied by this Linux
publisher result.

Desktop's frozen install of all three locally built 0.2.0 archives passed, including
the unchanged supply-chain policy check for 2,566 lock entries. On these installed
packages, the 31 feature/credential-isolation test files passed all 342 tests, and
all 12 raw provider/local-evidence/pixel-gate preflights passed. These results precede
the repository-identity correction and final qualification. The subsequent
revocation composition suite passed 16 cases, and all 32 polling tests passed after
adding the unsupported-repository regression.
The maintained `scripts/tsconfig/tsconfig.desktop-e2e.json` native TypeScript check
also passed. The broader feature typecheck was killed by this environment without
a diagnostic; it still requires an exact-commit CI result.

The local native environment rejects both filesystem and abstract Unix socket
listeners (`EPERM`). Private D-Bus and the exact Xvfb invocation therefore fail
before Electron starts. Native, keychain, paired-gallery and packaged evidence
must come from the existing suitable CI runners; no native PASS is claimed here.
All three local archive byte streams matched the independently downloaded,
SHA-256-verified source-pinned CI cohort for `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.

The earlier Desktop native run
[46739632765](https://github.com/777genius/agent-teams-ai/actions/runs/46739632765)
failed at TypeScript before launching Electron because the installed 0.1.0 cohort
lacked the Inflight contracts, board entrypoint and GraphQL transport. The current
0.2.0 installed-file comparison and feature tests address that dependency gap;
they do not retroactively turn the earlier native run into a pass.

## Error and recovery interpretation

The plan's retained-board behavior applies when the host can still establish the
board's authority. An optional health-source failure preserves the independently
authorized PR and registry evidence, while clearing the unsupported live claim.
If the repository/account authority cannot be revalidated, private board/detail
payloads are masked. Connection intent remains; recovery performs fresh inventory
and detail reads. This preserves the plan's authority and revocation invariants.
The native E14 and E15 scenarios check these two distinct cases.

## Required final evidence

No row below is a native PASS merely because its scenario exists or a focused test
passes. Record exact source, installed cohort, native receipts and required CI before
changing completion status.

| Acceptance | Required evidence | Current final status |
| --- | --- | --- |
| E01–E02 | Team entry, same-project tab reuse, real CLI/main/preload/renderer path | Pending native qualification |
| E03 | Device pending/cancel, slow-down interval, success and OS credential storage | Pending native qualification |
| E04–E06 | A/B scopes and panes, 303 PR inventory, old-head reconciliation | Pending native qualification |
| E07–E09 | Executed PR DAG, queue transitions, comparable history, displayed forecast, completion and restart | Pending native qualification |
| E10/F20/F25 | 24 paired original/embedded states, geometry, assets and interactions | Pending visual gallery and owner review |
| E11–E12 | Owned native process/session, two real temporary worktrees and non-mutation witnesses | Pending native qualification |
| E13–E14 | Deployment/registry/live correlation, unhealthy and failed health source | Pending native qualification |
| E15–E16 | Offline/recovery, rate limits, invalidation and no late publication | Pending native qualification |
| E17 | Actual packaged renderer and offline assets on the required platform matrix | Pending packaged qualification |
| E18 | Pinned source replay, conflict/tamper/rollback and coherent packed consumer | Pending final producer/consumer qualification |

Final delivery requires independent technical review, the plan's owner visual
checkpoint, successful required checks for the final commits, normal protected
merges and verification of the resulting main branches. No production account
grant or live deployment is implied by fixture-provider evidence.
