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

## Feature-to-evidence traceability

The existing [§16.12 F→S→T crosswalk](pr-monitor-inflight-full-parity.md#1612-f01f25-acceptance-crosswalk--exact-work-and-proof)
remains the authoritative mapping of F01–F25 to S001–S108 and the planned test
suites. The [§18 source refinements S109–S132](pr-monitor-inflight-full-parity.md#18-additional-24-source-specific-implementation-steps-s109s132)
are attached to the affected rows below. This gives feature implementation steps a
transitive path to concrete source, tests and the existing E01–E18 journeys;
it does not create a second set of 132 completion checkboxes or certify a whole
F/S group from one assertion.

“Executed local evidence” below refers to the **current continuation checkpoint**:
221 producer package tests plus 11 provenance/architecture regressions, 395
installed-cohort host tests and 29 raw/native-fixture/pixel-gate preflights, with
the limitations and exact-source requirements recorded above. These are shared
suite totals, not counts per feature, and adding this table did not execute new
tests. Producer implementation/test links are pinned to `939c10e`; Desktop links
refer to this checkout. A linked scenario is an implementation of a required
check, not a native PASS. All native, visual and packaged acceptance below remains
pending, as does any required observation against a configured authorized live
source. Fixture-provider evidence is kept distinct from live account evidence.

The producer's [complete original-file disposition](https://github.com/777genius/pr-monitor/blob/feat/inflight-board-core/upstream/inflight/source-disposition.md)
accounts for all **102 original files** using exactly the §15.2 dispositions:
4 imported unchanged, 54 imported with explicit patch, 35 standalone infrastructure
intentionally replaced and 9 dev-only fixture/reference files; none is additionally
claimed as reused pure behavior through an existing host adapter. Original Git
blobs and concrete host replacement paths are included.
The 144-file replay closure maps 58 original paths plus extracted/new targets;
its successful replay does not by itself account for every standalone collector
or establish behavioral, visual, native or live parity.

### Board, lifecycle presentation and interaction

| Feature / source refinement                   | Implementation                                                                                                                                                                                                              | Executed local evidence and limits                                                                                                                                                                                                                                                                                                  | Native / visual evidence                                                                                                                                                                                                                                                       | Live evidence / remaining boundary                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| **F01 Board/axis**; S109–S110                 | [InflightBoard][q-producer-inflightboard-tsx], [Timeline][q-producer-timeline-tsx] and [repository projection][q-producer-repository-board-projection-ts] retain the board and source time coordinates.                     | [source replay tests][q-producer-inflight-source-test-ts], [projection tests][q-producer-repository-board-projection-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover retained source and the 303-row raw inventory. This is not a pixel/geometry result.                                           | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                           | Authorized real-repository row/time receipt pending; fixture inventory is not a live-account run.                          |
| **F02 Sections/folds**                        | [section derivation][q-producer-sections-ts] and [board state][q-producer-board-state-ts] retain section precedence and folding.                                                                                            | [source replay tests][q-producer-inflight-source-test-ts] and [projection tests][q-producer-repository-board-projection-test-ts] cover source/projection behavior. Executed local evidence does not prove all disclosure interactions.                                                                                              | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts], [paired visual journey][q-desktop-visual-parity-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts].                                                                            | Presentation has no separate live transport gate; current-source section state still depends on qualified provider reads.  |
| **F03 Group/order**; S112                     | [group derivation][q-producer-groups-ts], [view preferences][q-producer-view-prefs-ts] and [stack projection][q-producer-repository-board-stacks-ts].                                                                       | [source replay tests][q-producer-inflight-source-test-ts], [projection tests][q-producer-repository-board-projection-test-ts] and raw queue/stack cases in [raw provider preflights][q-desktop-provider-fixture-test-ts]; pointer, keyboard and saved ordering remain native proof.                                                 | Pending E08/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                           | No separate live gate for view order; verified stack/queue association requires authorized source evidence.                |
| **F04 Stages/CI spans**; S111, S115–S119      | [CI reader][q-producer-board-ci-ts], [run reconciliation][q-producer-board-ci-reconciliation-ts] and [workflow projection][q-producer-repository-board-workflows-ts] retain exact head/run/attempt history.                 | [CI tests][q-producer-repository-board-ci-test-ts], [reconciliation tests][q-producer-repository-board-reconciliation-test-ts], [workflow projection tests][q-producer-repository-board-workflows-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                                                       | Pending E06/E07: [native provider journey][q-desktop-provider-scenarios-ts] must observe running, changed head, retry and historical cancellation.                                                                                                                             | Authorized real workflow transition receipt pending; successful fixture polling is not an event-delivery claim.            |
| **F05 Markers**; S112–S113, S125–S126, S130   | [marker projection][q-producer-repository-board-markers-ts], [local spans][q-producer-repository-board-local-spans-ts] and [session events][q-desktop-sessionactivity-ts] distinguish source-backed Git/queue/deploy facts. | [projection tests][q-producer-repository-board-projection-test-ts], [local-span tests][q-producer-repository-board-local-spans-test-ts], [session regressions][q-desktop-sessionactivity-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                                                                | Pending E08/E11–E13 and marker tooltips: [native Desktop entry][q-desktop-pr-monitor-desktop-ts], [shipping journey][q-desktop-shipping-scenario-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts].                                                        | Real authorized commit/push/gate and deployment observations pending; no synthetic marker is accepted as live proof.       |
| **F06 Forecast/progress**; S119–S123          | [shared forecast engine][q-producer-derive-ts], [calibration projection][q-producer-calibration-projection-ts], [forecast rail][q-producer-trackforecast-tsx] and [progress pill][q-producer-progresspill-tsx].             | [engine/DAG tests][q-producer-inflight-projection-test-ts], [forecast presentation tests][q-producer-forecast-evidence-test-tsx] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover calibrated and missing-definition/fallback evidence.                                                                       | Pending E08–E10: [native provider journey][q-desktop-provider-scenarios-ts], [accuracy journey][q-desktop-accuracy-scenario-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                       | Comparable real run history and observed forecast receipt pending; uncalibrated fallback is not measured accuracy.         |
| **F07 Queue/stack**; S112, S122               | [queue reader][q-producer-board-ci-queue-ts], [stack projection][q-producer-repository-board-stacks-ts] and [repository projection][q-producer-repository-board-projection-ts].                                             | [projection tests][q-producer-repository-board-projection-test-ts], [queue revalidation tests][q-producer-queue-revalidation-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] exercise provider positions, ejection/requeue, gaps, duplicate slots and fork ambiguity.                                    | Pending E08: [native provider journey][q-desktop-provider-scenarios-ts] must retain cancelled history and use the new provider entry/head on requeue.                                                                                                                          | Authorized real queue transitions pending; unknown capacity/position stays unknown.                                        |
| **F08 All tooltips**; S118                    | [Tips][q-producer-tips-tsx], [clipped Text][q-producer-text-tsx] and [run tooltips][q-producer-runtips-tsx] retain original content/portals with the explicit keyboard-first correction.                                    | [source replay tests][q-producer-inflight-source-test-ts] and [pixel/acceptance preflights][q-desktop-visual-pixels-test-ts] check custody and gate failure behavior. They do not execute the tooltip interaction matrix.                                                                                                           | Pending E10/T12: [paired visual journey][q-desktop-visual-parity-ts], [supplemental visual cases][q-desktop-visual-supplemental-ts] and [whole-gallery acceptance][q-desktop-visual-acceptance-ts]; 40 families, two equivalent triggers and the declared keyboard correction. | No separate live gate for tooltip geometry; source claims within tooltips require their corresponding source evidence.     |
| **F09 PR detail**; S110, S125–S128, S130–S131 | [DetailPanel][q-producer-detailpanel-tsx], [DetailPath][q-producer-detailpath-tsx] and [detail reader][q-producer-board-details-ts].                                                                                        | [repository reader tests][q-producer-repository-board-test-ts], [projection tests][q-producer-repository-board-projection-test-ts], [project integration tests][q-desktop-projectmonitor-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover counters, partial review evidence and source binding.     | Pending E05/E07/E10–E14: [native provider journey][q-desktop-provider-scenarios-ts], [paired visual journey][q-desktop-visual-parity-ts] and [native Desktop entry][q-desktop-pr-monitor-desktop-ts].                                                                          | Real authorized PR/review/local/production detail receipt pending; partial connections remain explicit.                    |
| **F10 Run graph**; S115–S119                  | [executed-file reader][q-producer-workflow-run-file-ts], [definition parser][q-producer-workflow-definition-ts], [shared flow engine][q-producer-flow-ts] and [RunSheet][q-producer-runsheet-tsx].                          | [executed-file tests][q-producer-workflow-run-file-test-ts], [definition tests][q-producer-workflow-definition-test-ts], [engine/DAG tests][q-producer-inflight-projection-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover exact attempts, a real dependency diamond and unknown/ambiguous graphs. | Pending E07/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts] must prove native lineage, exact job links and focus restoration.                                                                          | Real executed workflow definition/job history receipt pending; PR-head YAML is not interchangeable with the executed file. |

### Local evidence, metrics and production

| Feature / source refinement                  | Implementation                                                                                                                                                                                                       | Executed local evidence and limits                                                                                                                                                                                                                                                                                                                      | Native / visual evidence                                                                                                                                                                      | Live evidence / remaining boundary                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F11 Agent rail/state**; S125–S129          | [branch activity][q-desktop-branchactivity-ts], [native process probe][q-desktop-nativelocalprocesses-ts] and [session projection][q-producer-repository-board-sessions-ts].                                         | [session regressions][q-desktop-sessionactivity-test-ts], [native-process regressions][q-desktop-nativelocalprocesses-test-ts], [process projection tests][q-producer-repository-board-processes-test-ts] and [owned local fixture preflight][q-desktop-local-evidence-fixture-test-ts].                                                                | Pending E11 on the required native platforms through [native Desktop entry][q-desktop-pr-monitor-desktop-ts]; fixture-owned process existence is not Electron execution.                      | Authorized real client/process observation pending where available. Transcript activity alone never proves a running process.                                       |
| **F12 Agent details**; S125–S128             | [session reader][q-desktop-sessionactivity-ts], [external client readers][q-desktop-externalsessionsources-ts], [session navigation][q-desktop-usesessionnavigation-ts] and [PanelCards][q-producer-panelcards-tsx]. | [session regressions][q-desktop-sessionactivity-test-ts], [navigation tests][q-desktop-sessionnavigation-test-ts] and [session projection tests][q-producer-repository-board-sessions-test-ts] cover Claude/Conductor/OpenCode/bb, branch attribution, redaction and nullable usage.                                                                    | Pending E10/E11: [native Desktop entry][q-desktop-pr-monitor-desktop-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts] must prove details and allowed session navigation. | Real authorized client/schema observations pending; positive fixtures do not claim all installed client versions or account access.                                 |
| **F13 Local Git**; S130                      | [worktree reader][q-desktop-worktreeobservation-ts], [conflict preview][q-desktop-conflictpreview-ts] and [local projection][q-producer-repository-board-local-ts].                                                  | [worktree tests][q-desktop-worktreeobservation-test-ts], [local projection tests][q-producer-repository-board-local-test-ts] and [real disposable Git fixture][q-desktop-local-evidence-fixture-test-ts] cover two worktrees, dirty/untracked/behind/unpushed and missing upstream.                                                                     | Pending E12 via [native Desktop entry][q-desktop-pr-monitor-desktop-ts]: before/after HEAD/index/refs/object/worktree witnesses and detached/missing-upstream phase.                          | Authorized project observation pending; read-only fixture proof does not authorize a user repository mutation.                                                      |
| **F14 TopBar metrics**; S120–S124, S131–S132 | [TopBarStats][q-producer-topbarstats-tsx], [summary engine][q-producer-summary-ts] and [repository projection][q-producer-repository-board-projection-ts].                                                           | [projection tests][q-producer-repository-board-projection-test-ts] covers 24-hour overlapping workflow buckets; [engine/DAG tests][q-producer-inflight-projection-test-ts] and [shipping/accuracy tests][q-producer-inflight-shipping-accuracy-test-ts] cover forecast/outcome semantics.                                                               | Pending E09/E10/E13/E15: [accuracy journey][q-desktop-accuracy-scenario-ts], [paired visual journey][q-desktop-visual-parity-ts] and [shipping journey][q-desktop-shipping-scenario-ts].      | Authorized history/live-source metrics pending; merged, shipped and observed-live counts remain distinct.                                                           |
| **F15 ETA accuracy**; S119–S124              | [shared backtest][q-producer-backtest-ts], [accuracy engine][q-producer-accuracy-ts], [host scoring][q-desktop-observedaccuracy-ts] and [atomic ledger store][q-desktop-accuracystore-ts].                           | [engine/DAG tests][q-producer-inflight-projection-test-ts], [observed-accuracy tests][q-producer-inflight-observed-accuracy-test-ts], [host accuracy tests][q-desktop-observedaccuracy-test-ts], [ledger storage tests][q-desktop-accuracystore-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                             | Pending E09: [accuracy journey][q-desktop-accuracy-scenario-ts] must prove visible/clipped acknowledgement, authoritative completion, restart and single scoring.                             | Authorized displayed-forecast/outcome sample pending; replay calibration and a persisted fixture estimate are not a live accuracy sample.                           |
| **F16 Shipping**; S113, S120                 | [shipping proof reader][q-producer-board-shipping-proof-ts], [deployment evidence][q-producer-deployment-evidence-ts] and [shipping projection][q-producer-shipping-projection-ts].                                  | [shipping tests][q-producer-repository-board-shipping-test-ts], [deployment-history tests][q-producer-repository-board-deployment-history-test-ts], [deployment reader tests][q-producer-deployment-evidence-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover shared inclusion, replacement and inactive history proof. | Pending E13: [shipping journey][q-desktop-shipping-scenario-ts] must retain historical cancellation and join the selected build/deployment/images.                                            | Authorized merge/build/deploy/live and rollback receipt pending; an inactive deployment alone is not successful completion or current health.                       |
| **F17 Images/production**; S131              | [GHCR reader][q-desktop-ghcrregistry-ts], [manifest parser][q-desktop-registrymanifest-ts], [target reader][q-desktop-productiontarget-ts] and [settings][q-desktop-productiontargetsettings-tsx].                   | [registry tests][q-desktop-ghcrregistry-test-ts], [multiple-image tests][q-desktop-productionimages-test-ts], [target tests][q-desktop-productiontarget-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover digest/revision/platform identity, sparse configuration and failed sibling isolation.                          | Pending E13/E14: [production journey][q-desktop-production-scenarios-ts] and [shipping journey][q-desktop-shipping-scenario-ts].                                                              | Explicit real target configuration and authorized registry/health observations pending. A tag, healthy sibling or source failure cannot establish an image as live. |

### Host integration, recovery and source qualification

| Feature / source refinement             | Implementation                                                                                                                                                                                                     | Executed local evidence and limits                                                                                                                                                                                                                                                                                             | Native / visual evidence                                                                                                                                                                                                                                                 | Live evidence / remaining boundary                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F18 Refresh/freshness**; S114, S132   | [host polling/progress][q-desktop-useprojectpullrequests-ts], [read coordinator][q-desktop-boardreadcoordinator-ts] and [source coordinator][q-producer-source-coordinator-ts].                                    | [polling regressions][q-desktop-polling-test-tsx], [coordinator tests][q-desktop-boardreadcoordinator-test-ts], [freshness tests][q-producer-repository-board-freshness-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover visibility, coalescing, Retry-After and held-read timeout/revocation. | Pending E15/E16: [failure/recovery journey][q-desktop-failure-scenarios-ts] and [held-response revocation journey][q-desktop-revocation-scenario-ts].                                                                                                                    | **Current polling behavior:** next authorized successful poll observes available effects. S114 known-job patches, unknown-job refresh/event debounce and nine-event/subsecond parity remain unimplemented or unverified; no owner waiver is recorded. |
| **F19 View interactions**               | [board state][q-producer-board-state-ts], [viewport controls][q-producer-board-viewport-ts] and [view preferences][q-producer-view-prefs-ts] preserve original controls with a host project key.                   | [source replay tests][q-producer-inflight-source-test-ts] and [polling regressions][q-desktop-polling-test-tsx] cover source and scope/disposal boundaries. They do not prove native zoom, pinch, shortcuts, restored focus or preference geometry.                                                                            | Pending E04/E10: [scope journey][q-desktop-scope-scenario-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                                   | No separate live-service gate for input handling; real host tab/pane interaction remains pending.                                                                                                                                                     |
| **F20 Original styling**                | [scoped stylesheet][q-producer-inflight-css], [asset builder][q-producer-copy-assets-mjs] and [Allo font][q-producer-allovariable-woff2].                                                                          | [source replay tests][q-producer-inflight-source-test-ts] and [clean packed consumer gate][q-producer-check-packed-ts] passed at the current checkpoint; [pixel-gate preflights][q-desktop-visual-pixels-test-ts] test rejection/receipt behavior, not actual pixel parity.                                                    | Pending E10/E17: [paired visual journey][q-desktop-visual-parity-ts] and [packaged launch][q-desktop-packaged-launch-ts]; actual gallery, offline file renderer, host isolation and owner review.                                                                        | No separate live-source gate for styling. Native/platform and owner visual acceptance remain mandatory.                                                                                                                                               |
| **F21 History/compact rows**; S109–S110 | [inventory reader][q-producer-board-inventory-ts], [section derivation][q-producer-sections-ts] and [row projection][q-producer-repository-board-row-ts].                                                          | [inventory/pagination tests][q-producer-repository-board-test-ts] cover old open PRs and 1,101 same-second terminal rows; [raw provider preflights][q-desktop-provider-fixture-test-ts] covers 301 open plus two recent terminal PRs.                                                                                          | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts] must retain all 303 rows through grouping/folding/scroll and [paired visual journey][q-desktop-visual-parity-ts] must qualify compact history.                                               | Authorized repository inventory receipt pending. Pagination completeness and partial child evidence are separate claims.                                                                                                                              |
| **F22 Existing semantics**              | [legacy public reader][q-producer-reader-ts], [host composition][q-desktop-createprmonitorfeature-ts], [IPC adapter][q-desktop-ipc-ts] and [HTTP adapter][q-desktop-http-ts].                                      | [legacy reader tests][q-producer-reader-test-ts], [legacy React tests][q-producer-timeline-test-tsx], [transport tests][q-desktop-transports-test-ts], [credential isolation][q-desktop-credentialisolation-test-ts], [raw provider preflights][q-desktop-provider-fixture-test-ts] and packed consumer checks.                | Pending E01–E03/E17 via [native Desktop entry][q-desktop-pr-monitor-desktop-ts]; actual CLI, Device Flow/keychain, main/preload/renderer and packaged paths.                                                                                                             | No production login/credential grant is implied. Existing legacy child-envelope identity limitations remain documented above.                                                                                                                         |
| **F23 Project scope**                   | [header action][q-desktop-prmonitoraction-tsx], [tab integration][q-desktop-prmonitortab-tsx], [authority epoch][q-desktop-authorityepoch-ts] and [grant coordinator][q-desktop-projectmonitor-ts].                | [project identity tests][q-desktop-projectmonitoridentity-test-ts], [account tests][q-desktop-githubaccounts-test-ts], [polling regressions][q-desktop-polling-test-tsx] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover identity/scope races and separate repository fixtures.                        | Pending E01/E04/E16: [native Desktop entry][q-desktop-pr-monitor-desktop-ts], [scope journey][q-desktop-scope-scenario-ts] and [revocation journey][q-desktop-revocation-scenario-ts].                                                                                   | Authorized project/account switching receipt pending; test-only second ServiceContext registration is not a verified SSH connection.                                                                                                                  |
| **F24 Recovery**; S124, S132            | [poll state/backoff][q-desktop-projectpullrequeststate-ts], [grant coordinator][q-desktop-projectmonitor-ts] and [atomic ledger store][q-desktop-accuracystore-ts].                                                | [polling regressions][q-desktop-polling-test-tsx], [ledger storage tests][q-desktop-accuracystore-test-ts], [accuracy grant tests][q-desktop-observedaccuracygrant-test-ts], [login revocation tests][q-desktop-loginrevocation-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                    | Pending E09/E15/E16/E18: restart, outage, held-response invalidation and coherent consumer rollback. [accuracy journey][q-desktop-accuracy-scenario-ts] and [failure/recovery journey][q-desktop-failure-scenarios-ts] exist; E18 consumer rollback remains unqualified. | Real authorized restart/recovery receipt pending; only revalidated data may reappear, and revoked private cache is not restore evidence.                                                                                                              |
| **F25 Original demo**                   | [independent original builder][q-desktop-visual-original-ts] pins the original commit/tree/demo/font; [supplemental visual cases][q-desktop-visual-supplemental-ts] remain separate from that unmodified baseline. | [source replay tests][q-producer-inflight-source-test-ts] and [gallery acceptance preflights][q-desktop-visual-pixels-test-ts] passed as recorded above. Neither constitutes executing the independently built original against Desktop.                                                                                       | Pending E10: [paired visual journey][q-desktop-visual-parity-ts], 67 strict pairs and the explicit accessibility correction, followed by owner review. E17 packaged visual/assets evidence is separate.                                                                  | The demo is qualification-only, never a production/live data source; source integration journeys use raw providers.                                                                                                                                   |

### S114 remaining implementation gap and final gates

The pinned original lists nine events: `pull_request`, `pull_request_review`,
`pull_request_review_thread`, `merge_group`, `workflow_run`, `workflow_job`,
`check_suite`, `deployment_status` and `push`. In the current host integration,
their persisted source effects are observable on the **next authorized successful
poll**, within the reader's source/budget/completeness boundaries. The host does
not receive or incrementally apply those nine native webhook payloads. Original
known-job patches, event-triggered debounce and subsecond update/latency parity
are **not implemented or verified**. The no-new-server constraint is approved;
a waiver of S114/§17.9 known-job patches, unknown-job refresh and event debounce
is not recorded. Those semantics remain an implementation/acceptance gap. The
remote-update latency decision in §12.17/A37 also remains open rather than being
implied by the infrastructure constraint. Run/attempt reconciliation and safe
refresh tests support the polling path only.

S132/§17.9 also names restart restoration/migration of GitHub/local state and the
completed-job cache. The executed atomic accuracy-ledger and reauthorization
checks do not establish that broader restoration behavior; its implementation
and proof must be resolved separately before complete S132 acceptance. Tab/layout
preferences can be restored, while connection intent survives transient failures
only within the current scope. A new application process requires fresh
consent/connect; no persisted grant is restored.

E18's executed producer replay/tamper/conflict and packed-consumer checks remain
separate from a **pending actual consumer rollback** using one prior qualified
three-package cohort, its regenerated lock/install and the native acceptance
path. A source replay restoration is not that consumer rollback. Required CI for
the final commits, actual native/visual/packaged runs, the owner visual checkpoint,
normal protected merges and main-branch verification are all still required by
the final evidence table below. No production account or live target was granted
or exercised by these documentation updates.

[q-desktop-provider-fixture-test-ts]: ../../scripts/e2e/pr-monitor/provider-fixture.test.ts
[q-desktop-visual-parity-ts]: ../../scripts/e2e/pr-monitor/visual-parity.ts
[q-desktop-visual-supplemental-ts]: ../../scripts/e2e/pr-monitor/visual-supplemental.ts
[q-desktop-provider-scenarios-ts]: ../../scripts/e2e/pr-monitor/provider-scenarios.ts
[q-desktop-pr-monitor-desktop-ts]: ../../scripts/e2e/pr-monitor-desktop.ts
[q-producer-inflight-source-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/tools/inflight-source.test.ts
[q-desktop-polling-test-tsx]: ../../test/features/pr-monitor/polling.test.tsx
[q-producer-repository-board-projection-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-projection.test.ts
[q-producer-inflight-projection-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/inflight-projection.test.ts
[q-producer-inflightboard-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/InflightBoard.tsx
[q-producer-timeline-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/Timeline.tsx
[q-producer-repository-board-projection-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-projection.ts
[q-producer-sections-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/sections.ts
[q-producer-board-state-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/lib/board-state.ts
[q-producer-groups-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/groups.ts
[q-producer-view-prefs-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/lib/view-prefs.ts
[q-producer-repository-board-stacks-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-stacks.ts
[q-producer-board-ci-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-ci.ts
[q-producer-board-ci-reconciliation-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-ci-reconciliation.ts
[q-producer-repository-board-workflows-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-workflows.ts
[q-producer-repository-board-ci-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/repository-board-ci.test.ts
[q-producer-repository-board-reconciliation-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/repository-board-reconciliation.test.ts
[q-producer-repository-board-workflows-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-workflows.test.ts
[q-producer-repository-board-markers-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-markers.ts
[q-producer-repository-board-local-spans-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-local-spans.ts
[q-desktop-sessionactivity-ts]: ../../src/features/pr-monitor/main/adapters/output/sessionActivity.ts
[q-producer-repository-board-local-spans-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-local-spans.test.ts
[q-desktop-sessionactivity-test-ts]: ../../test/features/pr-monitor/sessionActivity.test.ts
[q-desktop-shipping-scenario-ts]: ../../scripts/e2e/pr-monitor/shipping-scenario.ts
[q-producer-derive-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/derive.ts
[q-producer-calibration-projection-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/calibration-projection.ts
[q-producer-trackforecast-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/TrackForecast.tsx
[q-producer-progresspill-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/ProgressPill.tsx
[q-producer-forecast-evidence-test-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/tests/features/inflight/forecast-evidence.test.tsx
[q-desktop-accuracy-scenario-ts]: ../../scripts/e2e/pr-monitor/accuracy-scenario.ts
[q-producer-board-ci-queue-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-ci-queue.ts
[q-producer-queue-revalidation-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/queue-revalidation.test.ts
[q-producer-tips-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/Tips.tsx
[q-producer-text-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/Text.tsx
[q-producer-runtips-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/RunTips.tsx
[q-desktop-visual-pixels-test-ts]: ../../scripts/e2e/pr-monitor/visual-pixels.test.ts
[q-desktop-visual-acceptance-ts]: ../../scripts/e2e/pr-monitor/visual-acceptance.ts
[q-producer-detailpanel-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/DetailPanel.tsx
[q-producer-detailpath-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/DetailPath.tsx
[q-producer-board-details-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-details.ts
[q-producer-repository-board-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/repository-board.test.ts
[q-desktop-projectmonitor-test-ts]: ../../test/features/pr-monitor/projectMonitor.test.ts
[q-producer-workflow-run-file-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/workflow-run-file.ts
[q-producer-workflow-definition-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/workflow-definition.ts
[q-producer-flow-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/flow.ts
[q-producer-runsheet-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/RunSheet.tsx
[q-producer-workflow-run-file-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/workflow-run-file.test.ts
[q-producer-workflow-definition-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/workflow-definition.test.ts
[q-desktop-branchactivity-ts]: ../../src/features/pr-monitor/main/adapters/output/branchActivity.ts
[q-desktop-nativelocalprocesses-ts]: ../../src/features/pr-monitor/main/infrastructure/nativeLocalProcesses.ts
[q-producer-repository-board-sessions-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-sessions.ts
[q-desktop-nativelocalprocesses-test-ts]: ../../test/features/pr-monitor/nativeLocalProcesses.test.ts
[q-producer-repository-board-processes-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-processes.test.ts
[q-desktop-local-evidence-fixture-test-ts]: ../../scripts/e2e/pr-monitor/local-evidence-fixture.test.ts
[q-desktop-externalsessionsources-ts]: ../../src/features/pr-monitor/main/adapters/output/externalSessionSources.ts
[q-desktop-usesessionnavigation-ts]: ../../src/features/pr-monitor/renderer/hooks/useSessionNavigation.ts
[q-producer-panelcards-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/PanelCards.tsx
[q-desktop-sessionnavigation-test-ts]: ../../test/features/pr-monitor/sessionNavigation.test.ts
[q-producer-repository-board-sessions-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-sessions.test.ts
[q-desktop-worktreeobservation-ts]: ../../src/features/pr-monitor/main/adapters/output/worktreeObservation.ts
[q-desktop-conflictpreview-ts]: ../../src/features/pr-monitor/main/adapters/output/conflictPreview.ts
[q-producer-repository-board-local-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-local.ts
[q-desktop-worktreeobservation-test-ts]: ../../test/features/pr-monitor/worktreeObservation.test.ts
[q-producer-repository-board-local-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-local.test.ts
[q-producer-topbarstats-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/components/TopBarStats.tsx
[q-producer-summary-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/summary.ts
[q-producer-inflight-shipping-accuracy-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/inflight-shipping-accuracy.test.ts
[q-producer-backtest-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/backtest.ts
[q-producer-accuracy-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/collector/accuracy.ts
[q-desktop-observedaccuracy-ts]: ../../src/features/pr-monitor/core/application/observedAccuracy.ts
[q-desktop-accuracystore-ts]: ../../src/features/pr-monitor/main/infrastructure/accuracyStore.ts
[q-producer-inflight-observed-accuracy-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/inflight-observed-accuracy.test.ts
[q-desktop-observedaccuracy-test-ts]: ../../test/features/pr-monitor/observedAccuracy.test.ts
[q-desktop-accuracystore-test-ts]: ../../test/features/pr-monitor/accuracyStore.test.ts
[q-producer-board-shipping-proof-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-shipping-proof.ts
[q-producer-deployment-evidence-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/deployment-evidence.ts
[q-producer-shipping-projection-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/shipping-projection.ts
[q-producer-repository-board-shipping-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-shipping.test.ts
[q-producer-repository-board-deployment-history-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-deployment-history.test.ts
[q-producer-deployment-evidence-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/deployment-evidence.test.ts
[q-desktop-ghcrregistry-ts]: ../../src/features/pr-monitor/main/adapters/output/ghcrRegistry.ts
[q-desktop-registrymanifest-ts]: ../../src/features/pr-monitor/main/adapters/output/registryManifest.ts
[q-desktop-productiontarget-ts]: ../../src/features/pr-monitor/main/adapters/output/productionTarget.ts
[q-desktop-productiontargetsettings-tsx]: ../../src/features/pr-monitor/renderer/ui/ProductionTargetSettings.tsx
[q-desktop-ghcrregistry-test-ts]: ../../test/features/pr-monitor/ghcrRegistry.test.ts
[q-desktop-productionimages-test-ts]: ../../test/features/pr-monitor/productionImages.test.ts
[q-desktop-productiontarget-test-ts]: ../../test/features/pr-monitor/productionTarget.test.ts
[q-desktop-production-scenarios-ts]: ../../scripts/e2e/pr-monitor/production-scenarios.ts
[q-desktop-useprojectpullrequests-ts]: ../../src/features/pr-monitor/renderer/hooks/useProjectPullRequests.ts
[q-desktop-boardreadcoordinator-ts]: ../../src/features/pr-monitor/main/adapters/input/boardReadCoordinator.ts
[q-producer-source-coordinator-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/source-coordinator.ts
[q-desktop-boardreadcoordinator-test-ts]: ../../test/features/pr-monitor/boardReadCoordinator.test.ts
[q-producer-repository-board-freshness-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/tests/features/pull-request-lifecycle/repository-board-freshness.test.ts
[q-desktop-failure-scenarios-ts]: ../../scripts/e2e/pr-monitor/failure-scenarios.ts
[q-desktop-revocation-scenario-ts]: ../../scripts/e2e/pr-monitor/revocation-scenario.ts
[q-producer-board-viewport-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/src/features/inflight/lib/board-viewport.ts
[q-desktop-scope-scenario-ts]: ../../scripts/e2e/pr-monitor/scope-scenario.ts
[q-producer-inflight-css]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/styles/inflight/inflight.css
[q-producer-copy-assets-mjs]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/scripts/copy-assets.mjs
[q-producer-allovariable-woff2]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/assets/inflight/AlloVariable.woff2
[q-producer-check-packed-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/tools/check-packed.ts
[q-desktop-packaged-launch-ts]: ../../scripts/e2e/pr-monitor/packaged-launch.ts
[q-producer-board-inventory-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/board-inventory.ts
[q-producer-repository-board-row-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-row.ts
[q-producer-reader-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/src/features/github-pull-requests/adapters/reader.ts
[q-desktop-createprmonitorfeature-ts]: ../../src/features/pr-monitor/main/composition/createPrMonitorFeature.ts
[q-desktop-ipc-ts]: ../../src/features/pr-monitor/main/adapters/input/ipc.ts
[q-desktop-http-ts]: ../../src/features/pr-monitor/main/adapters/input/http.ts
[q-producer-reader-test-ts]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/github/tests/features/github-pull-requests/reader.test.ts
[q-producer-timeline-test-tsx]: https://github.com/777genius/pr-monitor/blob/939c10e8542a68232449f4678afe2145fd3cd697/packages/react/tests/features/timeline/timeline.test.tsx
[q-desktop-transports-test-ts]: ../../test/features/pr-monitor/transports.test.ts
[q-desktop-credentialisolation-test-ts]: ../../test/features/pr-monitor/credentialIsolation.test.ts
[q-desktop-prmonitoraction-tsx]: ../../src/features/pr-monitor/renderer/PrMonitorAction.tsx
[q-desktop-prmonitortab-tsx]: ../../src/features/pr-monitor/renderer/PrMonitorTab.tsx
[q-desktop-authorityepoch-ts]: ../../src/features/pr-monitor/renderer/hooks/authorityEpoch.ts
[q-desktop-projectmonitor-ts]: ../../src/features/pr-monitor/core/application/projectMonitor.ts
[q-desktop-projectmonitoridentity-test-ts]: ../../test/features/pr-monitor/projectMonitorIdentity.test.ts
[q-desktop-githubaccounts-test-ts]: ../../test/features/pr-monitor/githubAccounts.test.ts
[q-desktop-projectpullrequeststate-ts]: ../../src/features/pr-monitor/renderer/hooks/projectPullRequestState.ts
[q-desktop-observedaccuracygrant-test-ts]: ../../test/features/pr-monitor/observedAccuracyGrant.test.ts
[q-desktop-loginrevocation-test-ts]: ../../test/features/pr-monitor/loginRevocation.test.ts
[q-desktop-visual-original-ts]: ../../scripts/e2e/pr-monitor/visual-original.ts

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
