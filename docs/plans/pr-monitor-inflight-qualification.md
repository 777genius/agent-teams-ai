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

## Current continuation checkpoint — 2026-12-02

The current producer source is
[`939c10e8542a68232449f4678afe2145fd3cd697`](https://github.com/777genius/pr-monitor/commit/939c10e8542a68232449f4678afe2145fd3cd697),
tree `7dc210153112bfbdcfae486b9b9033da399ee56c`. Its unchanged full local
`pnpm check` passed: all three package builds, native TS7, typed lint,
architecture/topology, all seven Foundation capabilities, formatting, strict
clean packed-consumer validation, **221 package tests** and **11 provenance/
architecture regressions**. Replay verified the complete **144-file** import
and adaptation manifest against the pinned original. Independent technical
review covered the final deployment-history change and its regressions.

The new deployment-status reader preserves a prior successful completion after
GitHub marks a deployment inactive only when bounded native history proves the
exact job start, attempt and environment. It retains the original completion
time; inactivity does not imply cancellation or current production health.
Malformed or missing proof stays unavailable, while pagination and the status
history retention boundary remain explicitly partial. The React package now
owns its exact Tailwind 4 dependency; the strict packed consumer uses host
Tailwind 3 without relaxing peer checks.

Desktop commit
[`15a12baad29bb2fdb0320cf4e15ff7b0bc9dd83e`](https://github.com/777genius/agent-teams-ai/commit/15a12baad29bb2fdb0320cf4e15ff7b0bc9dd83e)
pins the coherent three-package cohort and normally regenerated lockfile:

| Package | SHA-256                                                            |
| ------- | ------------------------------------------------------------------ |
| Core    | `29ab576a9d3c4e9e4f33420046a9be9308150b38309a2537e78a14d81090e721` |
| GitHub  | `c9c1c0e469fdd41bbe7e9c710c0a440d9189e94ec3ecefcf2ae524c41cfe98b2` |
| React   | `8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab` |

The normal frozen Desktop install, including native postinstall, passed. All
**811 installed package files** matched those archives byte for byte. Actual
resolution keeps host Tailwind **3.4.19** and package-owned Tailwind **4.3.5**.
The installed-cohort feature suite passed **395 tests in 35 files**, including
notification credential isolation, and `pnpm typecheck:pr-monitor` passed.
The multiple-image settings correction in
[`a4ff0c8be41a6a7f778e756c1539bd41e329941d`](https://github.com/777genius/agent-teams-ai/commit/a4ff0c8be41a6a7f778e756c1539bd41e329941d)
also demonstrated its sparse-array regression failing before the fix; the final
two affected suites passed **12 tests**. Source-size and provisioning-architecture
guards passed. The completed native fixture and visual-gate preflight passed
**29 tests**, including both CLI/device held-response release, revocation and
timeout paths. The added deterministic race regression expires the real signal
during the awaited state read and release-receipt write; both boundaries reject
a timeout after the correction. The maintained feature typecheck passed after
the final E16 correction. These checks ran on the recovered working tree
containing the remaining native/visual harness changes; final exact-tree receipts
remain required.

The final-source [publisher](https://github.com/777genius/pr-monitor/actions/runs/46789317143)
and [three-platform CI](https://github.com/777genius/pr-monitor/actions/runs/46789324599)
were still pending at this checkpoint. The local archives are fully qualified by
the exact-source local gate; remote publication, its byte comparison and the
required platform matrix are separate outstanding checks.

The local native attempt was blocked before qualification because this executor
denied the Unix sockets required by the Linux display/keyring session. It produced
no native PASS. The maintained GitHub native and packaged workflows must provide
the actual Electron evidence. The full workspace typecheck was killed with exit
137 without a compiler diagnostic, both normally and with a bounded Go allocator;
this is an unresolved execution result, not a typecheck pass.

The normal local build also stopped at the `tsx` CLI's denied Unix IPC socket.
Executing the same build steps with Node's `--import tsx` entry preserved the
prebuild checks and built the controller, MCP, Electron main and preload, but the
renderer build was then killed with exit 137. Neither attempt qualifies the full
host build or the packaged renderer. The pricing refresh produced during that
attempt was restored and is not part of the change.

The broad workspace test attempt exposed the missing Node-only SQLite binding
in this recovered desktop installation. After installing that existing pinned
alias's native binary and verifying its in-memory query, all **225 tests in the
eight affected suites passed**. The initial broad run was interrupted after this
diagnosis; it is not a full workspace test pass. These local limits do not waive
the unchanged Full qualification or platform/native gates below.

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
- Consent now requires an immutable repository ID witnessed under the selected
  account. A fresh reader is bound to that ID; a repository-ID mismatch is rejected
  before local or production sources and publication. Detection retires the
  current lease, purges its accuracy history and requires reconnect.
- Accuracy revocation can purge durable history before a restarted session loads
  its first board. Late reads and connect attempts cannot retire a successor grant.
- Acknowledgements and production configuration revalidate repository identity.
  The lease retains the greatest concurrent identity `Retry-After`; an older
  successful probe cannot clear a newer cooldown or proceed to publication.
- Transient production-configuration failures withhold unverified private payloads
  while preserving connection intent. Automatic and manual refresh respect the
  provider's `Retry-After`.
- Default-branch shipping uses bounded same-response repository/run/attempt proof,
  positive immutable ancestry and exact job/deployment joins. Shared PR groups,
  target selection, registry candidates and outcome scoring use one selector.
  Replaced failures and cancelled builds remain historical; unrelated failures
  and unknown or unstarted verification jobs retain their meaning.
- A single production target can configure up to four distinct images. Each keeps
  its own digest, revision and manifest platforms. A failed image cannot inherit
  commit identity or healthy/current status from a successful sibling.
- Clipped text is measured after layout, resize and font loading so the original
  tooltip is available on first keyboard focus, with unchanged DOM geometry.

## Historical 022d source candidate

Producer [commit 022d153](https://github.com/777genius/pr-monitor/commit/022d153118c1e8d531bf48efae519d0c57e3817d)
has tree `32443ee1fc2cbe697ea1dd70ac6d3c8957fe3009`. The initial 30-file Core/GitHub
source/test review manifest is
`55b4074aaed4c3f30877b6e227b7847221f960663523e415b6b5d897fa70ee53`.
Its independent review approved the exact bytes, including the final type-only
fixture annotations; production behavior and assertions were unchanged by those
annotations. React's keyboard correction was separately reviewed.
The final 34-file source/provenance manifest, including the subsequent reviewed
selection-helper extraction, is
`eb573d4d5a21799f91d3f43513432e815550d6c73d95021cb9c4def29b489d85`.

Executed local checks for this source:

- Core and GitHub package compilation passed in the unchanged full-check route.
- The entire maintained `tsconfig.tests.json` compiled with the pinned native TS7
  executable and unchanged project configuration; all **212 package tests passed**.
- All **11 architecture/provenance regressions passed**, including reproducible
  replay, source/patch tampering, conflicts and reconstruction of a prior receipt.
- Source architecture, topology and the normal formatter check passed; formatting
  covered 317 files. The source replay verified all **144 tracked import/adapter
  files** against the pinned original. The only new lock entries are the three
  explicitly local shipping adapters.
- The complete local `pnpm check` did not pass: after Core/GitHub compilation,
  React compilation was killed with exit 137 without compiler diagnostics.
  `pnpm check:changed` was also killed without a diagnostic. These local execution
  limits do not waive either the full source gate or final consumer qualification.

The preceding `37d456e` [publisher](https://github.com/777genius/pr-monitor/actions/runs/46778668158)
completed full package builds, architecture and typechecking, then reported one
typed-lint diagnostic: selection-function complexity 21 exceeded the unchanged
limit of 20. The current commit extracts the existing replacement block into a
private typed helper. Independent review confirmed identical selection semantics;
the exact-config targeted typed lint, fresh Core build, full test-project compile
and all 212 package tests passed after that change. Provenance was regenerated and
the complete 144-file replay passed again. The failed earlier publisher is not
treated as qualification or as an available artifact cohort.

The exact-head [publisher](https://github.com/777genius/pr-monitor/actions/runs/46779664080)
and [platform CI](https://github.com/777genius/pr-monitor/actions/runs/46779670300)
are pending. The final consumer must install and qualify a coherent three-package
cohort from this source after the publisher succeeds.

The 19-file native harness review manifest is
`5d2dc1d666526bb90ea5a6b4b27086b235f8220e9cc176c541ccc6f718955b6a`.
Independent review approved its raw shipping/multiple-image journeys, real
lowercase team registration, native keyboard/focus assertions and symmetric
wheel-based viewport resets. It specifies 67 strict pairs, 40 tooltip families,
two additional equivalent-trigger receipts, and a separately documented
two-image keyboard-first accessibility correction. These are required scenarios,
not executed native PASS results.

## Historical f70 installed-cohort preflight

The identity-review checkpoint used producer source
`f70d6dd54e6bacd3a0944c9bb096c1008de3fcce`, with a coherent local
Core/GitHub/React 0.2.0 cohort. These results precede the shared-shipping,
multiple-image and keyboard-first tooltip corrections:

- **Producer tests and packed consumer:** all 185 maintained tests and `pack:check`
  passed. The repeated pack produced identical archive bytes. The full local
  source check did not complete: typed lint was killed without a diagnostic.
- **Actual Desktop installation:** frozen install and the unchanged policy check
  for 2,566 lock entries passed. All 783 installed package files matched their
  exact-source local archives byte for byte.
- **Desktop tests:** normal Vitest configuration on the installed cohort, without
  source aliases, passed 384 tests in 34 files: 383 PR Monitor tests and one
  notification credential-isolation regression.
- **Raw preflights:** all 16 cases across `local-evidence-fixture`,
  `provider-fixture` and `visual-pixels` passed on the installed cohort without aliases.
- **Native harness TypeScript:** the maintained
  `scripts/tsconfig/tsconfig.desktop-e2e.json` check passed on this cohort.
- **Broader feature TypeScript:** `tsconfig.pr-monitor.json` was attempted again
  and killed with exit 137 without a diagnostic. The check remains unresolved.
- **Independent technical review:** the final 14-file application, adapter,
  persistence, hook and regression-test manifest was approved, including the
  monotonic-cooldown race fix. Its SHA-256 is
  `d8067c4aef254d9de414b6e4b831be48fc8860935873f52e46cd2c1e39889c22`.

Local receipts are `/tmp/pr-monitor-desktop-a25-all-tests.log`,
`/tmp/pr-monitor-desktop-a25-all-raw.log` and
`/tmp/pr-monitor-desktop-a25-harness-types.log`; the feature typecheck log
`/tmp/pr-monitor-desktop-a25-all-types.log` is empty after the killed process.

The exact-source
[artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46763282909)
failed at typed lint: the repository-binding regression used a nullable boolean
assertion. The ordinary follow-up commit
`ef6a28a86c000139989815a6ec9807918dd29ad6` corrects that assertion. No qualified
artifact cohort exists for `f70d6dd`; local tests and package checks did not qualify
that source for final consumption. Subsequent changes require a new exact-source
publisher result and three-archive byte comparison. The harness typecheck and raw
fixtures do not constitute native execution.

The corrected source `ef6a28a86c000139989815a6ec9807918dd29ad6` subsequently passed
[publisher 46768615716](https://github.com/777genius/pr-monitor/actions/runs/46768615716),
including the unchanged full source gate and pinned-source replay. The three
independently fetched archives at artifact commit
`7e7d7f4ebc7f6a3523aaef2794e2c8a65515ab69` matched the earlier local runtime
archives byte for byte: Core SHA-256
`25d25c592cf3c28e14bd8e9c630cf82a0d970a27b0c0a594eac29f1e068d67f5`,
GitHub `1247cbcabe2985f59fc8f431d1e63ab0dd163b4ed1eb5a87e87a38d010b3b450`,
and React `d8d9582967d7eae8e59993d8071a6da8013e8fd421c541741e6d5ab8a16b20d9`.
The source-only assertion correction did not change shipped package bytes. This
establishes a qualified prior archive cohort, not final qualification of the later
shared-shipping, multiple-image or accessibility changes, nor a platform-matrix pass.

The account-bound identity witness uses one existing capped inventory request.
A successful board adds one final identity inventory request. The native E05 audit
requires exactly six inventory and 31 detail requests, with its REST ceiling unchanged.
Acknowledgement and configuration each use one identity request outside cooldown.

### Repository identity proof boundary

The new repository-wide reader checks the trusted expected repository ID before
mapping inventory and admitting board/cache data. Legacy list/get PRs carry the ID
from the same REST PR response; selected detail checks initial and final PR identity.
A returned PR without that proof is withheld. An empty legacy list carries no PR
identity evidence.

The existing legacy checks/statuses/reviews child envelopes do not carry repository
identity. The initial/final PR checks therefore do not establish a complete ABA
guarantee for those child responses when an owner/name is reused. No such guarantee
is claimed. The correction covers the approved new repository-wide cache/endpoints
and strengthens the selected-PR boundary without rewriting legacy transport or
adding an authentication service.

## Historical 77976 cohort qualification

The preceding producer source was `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.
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
also passed at that checkpoint. The broader feature typecheck was killed by this
environment without a diagnostic. These historical checks do not certify the
subsequent identity and cooldown corrections.

At that checkpoint the local native environment rejected both filesystem and
abstract Unix socket listeners (`EPERM`). Private D-Bus and the exact Xvfb invocation
failed before Electron started. Native, keychain, paired-gallery and packaged evidence
must come from the existing suitable CI runners; no native PASS is claimed here.
All three local archive byte streams matched the independently downloaded,
SHA-256-verified source-pinned CI cohort for `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.

The earlier Desktop native run
[46739632765](https://github.com/777genius/agent-teams-ai/actions/runs/46739632765)
failed at TypeScript before launching Electron because the installed 0.1.0 cohort
lacked the Inflight contracts, board entrypoint and GraphQL transport. The current
0.2.0 installed-file comparison and feature tests address that dependency gap;
they do not retroactively turn the earlier native run into a pass.

## Executed native checkpoint and corrections

Desktop checkpoint `9e25875fb94e28745c736c8cf3f9146889f37ec9` reached the actual
Electron runner in
[run 46762348589](https://github.com/777genius/agent-teams-ai/actions/runs/46762348589).
Frozen installation, sandbox setup, feature TypeScript and feature/security tests
passed. CLI, device and paired-visual journeys each failed before the first
acceptance assertion. Their screenshots show the production team validator's
`teamName contains invalid characters` error: generated team IDs used uppercase
`TEST-` prefixes.

All six fixture team IDs now use valid lowercase slugs. A maintained test invokes
the actual production validator, reproduced the exact failure before the change,
and passed both fixture tests after the correction. The production validator,
registered team/header entry path and timeouts remain unchanged. This resolves
the identified fixture defect; the corrected native journeys still require a new
successful run.

The checkpoint's Notification Channels workflow stopped at the changed-production
formatting check, before native execution. Normal formatting of the task-owned
production files resolves the reported style differences. The independently
reviewed identity/cooldown and multiple-image application files were already
canonical and retained their approved hashes.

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

| Acceptance  | Required evidence                                                                                   | Current final status                          |
| ----------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| E01–E02     | Team entry, same-project tab reuse, real CLI/main/preload/renderer path                             | Pending native qualification                  |
| E03         | Device pending/cancel, slow-down interval, success and OS credential storage                        | Pending native qualification                  |
| E04–E06     | A/B scopes and panes, 303 PR inventory, old-head reconciliation                                     | Pending native qualification                  |
| E07–E09     | Executed PR DAG, queue transitions, comparable history, displayed forecast, completion and restart  | Pending native qualification                  |
| E10/F20/F25 | 67 strict pairs, 40 tooltip families, geometry/assets/interactions and explicit keyboard correction | Pending visual gallery and owner review       |
| E11–E12     | Owned native process/session, two real temporary worktrees and non-mutation witnesses               | Pending native qualification                  |
| E13–E14     | Deployment/registry/live correlation, unhealthy and failed health source                            | Pending native qualification                  |
| E15–E16     | Offline/recovery, rate limits, invalidation and no late publication                                 | Pending native qualification                  |
| E17         | Actual packaged renderer and offline assets on the required platform matrix                         | Pending packaged qualification                |
| E18         | Pinned source replay, conflict/tamper/rollback and coherent packed consumer                         | Pending final producer/consumer qualification |

Final delivery requires independent technical review, the plan's owner visual
checkpoint, successful required checks for the final commits, normal protected
merges and verification of the resulting main branches. No production account
grant or live deployment is implied by fixture-provider evidence.
