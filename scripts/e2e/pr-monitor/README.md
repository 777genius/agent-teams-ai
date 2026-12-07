# Native PR Monitor qualification

These scenarios extend the existing Electron/CDP harness. They use new disposable
Git repositories, app profiles, stopped teams and test-only GitHub transport.
Every agent-runtime executable points at the deny/audit fixture. The process
observation case starts only owned sleeping Node/shell fixtures, never an agent CLI.

## Run

Install the frozen Desktop dependencies and Electron binary through the normal
repository setup. On Linux the workflow provisions Xvfb and the session keyring.

```sh
# Real GitHub CLI subprocess, native sources, team entry and source transitions.
dbus-run-session -- node scripts/e2e/pr-monitor/linux-session.ts

# Backendless Device Flow and actual system keychain encryption.
dbus-run-session -- node scripts/e2e/pr-monitor/linux-session.ts --device-flow

# Independently built pinned original versus the actual embedded board.
dbus-run-session -- node scripts/e2e/pr-monitor/linux-session.ts --visual

# Production-mode Electron bundle, file:// renderer and bundled offline assets.
node scripts/e2e/pr-monitor-desktop.ts --packaged
```

On macOS/Windows the native harness is invoked directly instead of using the
Linux display wrapper. The packaged workflow uses its existing platform display
setup and matrix. `PR_MONITOR_E2E_OUTPUT_DIR` selects the evidence directory.

The visual scenario is a separate CI step, not a substitute for the CLI,
Device Flow or packaged scenarios. It performs source retrieval only when
`--visual` is explicitly requested. Normal app builds and package builds do not
fetch the original repository.

## Original baseline

`visual-original.ts` pins the original commit and tree, plus SHA-256 hashes of
the exact demo JSON and Allo font. It checks out the public source independently,
installs its frozen lockfile, and builds its unchanged demo. An optional
`PR_MONITOR_E2E_ORIGINAL_SOURCE` can reuse a clean checkout at that exact pin;
tracked modifications or a different commit/tree are rejected.

The original retains React/React DOM 19.3.1, HeroUI 3.2.8 and TypeScript 7.0.2.
The Desktop retains its own React 19.2.5 instance. The receipt records actual
Node and pnpm versions as well as the original requested pnpm version; it does
not silently upgrade the host toolchain.

The independent original runs in a second sandboxed Electron window using its
own bundle and CSS. A generated test-only Vite transform supplies the exact same
demo to the production `InflightBoard` in the real Desktop frame. It controls
the board clock through its replay prop and clears provider progress/error
inputs for this visual fixture. No test hook is added to production source.
The separate source integration scenarios retain real main/preload/provider
reads instead of the final demo snapshot.

The visual matrix preserves its original 24 paired states: default stage/order, stale source,
Need you/landed/registry/time split hovers, Display, every grouping and ordering,
shipped history, agent detail, DAG and node hover, keyboard next/previous,
zoom, trackpad pinch, Now, restored project preferences, light host isolation,
real narrow split pane and narrow detail. Ongoing activity animations are
checked with their real advancing animation clock before static capture.

The complete matrix has 67 distinct paired states and 40 tooltip-family interaction
receipts. Each family is reached through real Tab/Shift-Tab and pointer input;
the trigger must describe a visible, unclipped tooltip, expose the same text,
and retain focus after Escape. Existing equivalent hover pictures are reused
instead of duplicating every focus image. The forecast rail and queue-wait bar
have two additional trigger receipts with content equality to their same-row
endpoint/status screenshots. The detail panel's median timing tick and all three
row-detail branches (status, no agent, agent fixing) have separate keyboard/pointer
receipts and strict paired images. Additional cases cover arrows, `g`,
`+`/`-`, the original automatic initial fit, local commands/markers, cancelled
history, closed-unmerged PRs, and waiting `bb` conversations. Two bounded callback
cases hold the same test-only refresh HTTP response for both renderers, then
fail and recover it. They qualify the original RefreshButton pending/error
lifecycle; actual repository refresh progress belongs to the native source journey.

The keyboard-first clipped-text correction is a separate, explicitly labeled
two-image comparison: the untouched original requires pointer entry, while the
embedded trigger measures after layout/resize/font loading before first focus.
Only one added tooltip is permitted; all captured non-tooltip geometry, the title
trigger and scroll must agree within 1 CSS pixel. Its raw pixel metrics and unmasked
diff are recorded separately. Its ordinary hover case still uses the strict pixel
and geometry thresholds.
Supplemental local/agent images also record the exact observed text for the
plan-approved device, authority/default-branch, waiting and token semantics.
Those declarations do not remove pixels, alter thresholds, or turn a failing
strict comparison into a parity PASS; the gallery retains the metrics for review.
Tooltip receipts retain both raw texts. Only exact declared device, workflow-order
and fresh Desktop source terminology changes are accepted in their named families;
keyboard and pointer text within each renderer must still match exactly.
Snapshot transitions use real wheel input to bring both boards to the same top
row; their measured before/after offsets are saved in `vertical-viewports.json`.

Both images use the same Electron build, board dimensions, UTC/en-US, DPR 1,
fixed board clock, reduced motion and exact font bytes. The visual-only main-process
banner also requests grayscale text with Chromium's `disable-lcd-text` switch
before app readiness to keep text rasterization consistent across both boards.
Rollup repeats the banner in imported chunks, so successful initialization is
recorded once in the shared main process. Later chunks verify the same original
URL, receipt path, process and current switch policy without creating another
receipt or window. Late first setup, a conflicting `enable-lcd-text` switch or an
unapplied switch fails before creating the original window. A failed exclusive
write does not record successful initialization. The actual shared main process writes
an exclusive rendering receipt; the paired runner validates it and retains its
exact bytes as `rendering-policy.json`. The receipt records the requested setting
and timing; the resulting native PNGs still determine visual acceptance.
The board is cropped
from the actual host; host chrome is outside that crop. No board pixels are
masked. The initial plan threshold is enforced: at most 0.5% differing pixels
after a 16/255 channel tolerance, and no geometry difference above 1 CSS pixel.
Geometry also compares group labels, selected PRs and computed root typography.

Artifacts include independent `*-original.png`, `*-embedded.png`, unmasked
`*-diff.png`, per-state geometry, actual pixel counts, font hashes, source and
toolchain provenance, and an `index.html` comparison gallery. Differences fail
the gate; a completed source build or structural test never counts as visual
acceptance. The gallery must be reviewed from the actual CI run before claiming
the plan's E10 acceptance. The gallery, JSON and native return share the overall
passed, failed or incomplete decision, required/completed counts, failing cases
and run errors. Successful completion produces 134 strict source images, 67 strict
diff images, and the keyboard correction's two source images and one unmasked diff.

## Native evidence

E03 extends the existing Device Flow route with a real pending issuer response,
UI cancellation and an elapsed next-poll deadline without a late issuer poll or
repository consent. A fresh attempt receives HTTP 400 `slow_down`; the native
timers must wait at least the issuer's ten-second interval before one successful
connection. The existing OS keychain and credential-isolation checks still run.

The ordinary harness starts at the sandbox team header action and verifies that
two teams for one project reuse the same board tab. Its native local-source case
creates a real divergent Git repository with two worktrees, dirty tracked and
untracked files, one unpushed commit, a differing base and a committed-tree
conflict. The owned sleeping Node fixture launches a Node child and a non-seed
`cmd.exe` sibling through a shell intermediate on Windows; the board must retain
the sibling by traversing the preselected shell ancestor, without admitting the
other worktree's process.
It also proves a sanitized idle transcript, opens the authorized session through
the existing session viewer and checks process-tree exit.

A second fixture phase detaches the other worktree and removes the selected
branch's upstream before the next read. Missing evidence must remain unknown.
Before/after witnesses hash all worktree bytes and the Git HEAD, index, refs and
object database; only explicit fixture setup changes are permitted.

The E04 continuation opens a second owned repository and a distinct worktree
through their stopped team headers, proves independent consent and fixed tab
identity, and drives keyboard selection in two real panes. The generated test
bundle also registers a second real `ServiceContext` backed by a new empty
owned local filesystem root. The scenario uses the existing context-switch IPC,
scope epochs and IndexedDB snapshots to prove masking and tab restoration before
explicit reconnection. This registration exists only in the test bundle and is
not evidence of an SSH connection.

E05 serves 301 open PRs and two recent terminal PRs through raw GraphQL cursors
and bounded detail batches, including an old open PR and a draft release branch.
The native board must show all 303 rows, expose partial CI coverage, and retain
the last page through grouping, folding and actual scroll/selection. The
provider preflight runs those same raw fixtures through the public GitHub reader.
The explicit native board read must make exactly five inventory-page requests,
31 bounded detail requests and one final grant-identity inventory request, with
at most 40 repository REST responses. The final identity request follows the board read;
it does not replace an inventory page. Identity-only preflights use one existing
inventory query and no REST reads. Both CLI and OAuth fixtures return the same
immutable ID in GraphQL `repository.id` and REST `base.repo.node_id`; bound
list, selected-PR and board readers must reject the other fixture's ID.

E07 returns raw `WorkflowRun.file` nodes for the actual PR run and attempt. The
adapter must bind the opaque node, canonical Actions URL, attempt, workflow,
repository and head, then read the definition at the file's immutable commit.
That commit deliberately differs from the PR head. The native run graph must
show both declared jobs and the `prepare` → `matrix` dependency; the receipt
records the actual source definition and bounded GraphQL batches.

E08 drives provider-issued queue entries and immutable merge-group commits
through ready, queued, running, cancelled, ejected, requeued, succeeded and merged states.
Cancelled history must survive ejection; requeue must use a different entry,
head and execution. Same-repository stack proof and a foreign-fork negative are
checked in the real board. Three successful comparable workflow definitions and
their actual jobs feed the original stage history and replay calibration; the
native forecast tooltip and graph must expose that evidence.

E06 observes an actual running run/attempt/head identity before changing the PR
head and current run ID. Its exact old-attempt endpoint then supplies an actual
cancelled completion between polls. The native reader must reconcile that known
execution into a historical interval while the new head remains queued, with no
readiness inherited from prior green results.

E09 uses a separate running PR execution for the displayed-forecast ledger. Its
executed-file proof and two stable comparable PR history runs supply the actual
DAG and positive replay calibration, including the native forecast tooltip.
A separate raw-provider preflight keeps `file: null` explicitly uncalibrated and
forbids a definition read from the PR head. The native visibility regression
opens the actual detailed inspector and scrolls the host's outer section away
from the board. A new run arrives through the ordinary host poll: its forecast
must remain absent from the ledger while clipped, including a real board clock
tick, then be acknowledged after scrolling the same mounted board back onscreen.
Only the visible mounted `InflightBoard` sends the positive display
acknowledgement. The fixture then records the same execution's authoritative
job completion after that display. Native accuracy must match the persisted
prediction, survive termination and launch of a new owned app process, and stay
single after account/project/repository revalidation and another refresh. The
source files never supply a finished board projection or predicted endpoint.

E13 uses the same configured environment and grant to observe two distinct
authenticated GHCR images. One image's HTTP 500 retains its successful sibling
and independent target health, while its own identity/health remain unknown.
A later read recovers both images. Registry tags alone never establish live state.
The shipping continuation adds two raw merged PRs and a default-branch push run.
Only matching immutable ancestry, exact run/attempt/job node IDs and a joined
GitHub deployment relate both PRs to that build. A newer push without inclusion
cannot replace it. A later positively proved replacement preserves the cancelled
historical execution, selects its own deployment stage, and moves both configured
image candidates to that same verified commit. The negative states are retained
in the source and screenshot witnesses.

E14 changes only the existing health-source fixture: an unhealthy response and
HTTP 500 must be distinguished from observed-live. The native board retains the
independent PR inventory and registry evidence, then recovers after a new healthy
observation. Provider diagnostics never become UI text.

E15 first holds the actual inventory response briefly and observes the real
running refresh step, then its completed progress tooltip. It then uses the
existing provider-outage phase. When access cannot be revalidated,
the current host policy masks the private board and detail while retaining the
connection intent. Recovery must perform actual inventory and detail reads,
restore the selected timeline and clear the error. Optional health-source failure
is covered separately by E14 and must not blank the independently authorized board.
The outage witness records the safe host alert in place of a private board tooltip.

These cases write `e03-device-login.json`, `e04-scope.json`, `e05-inventory.json`,
`e06-head-transition.json`, `e08-queue-history.json`, `e09-accuracy.json`,
`e13-multiple-images.json`, `e13-shared-shipping.json`, `e14-health-failures.json`
and `e15-offline-recovery.json` with screenshots. The workflow uploads those bounded
test-only witnesses together with the final native receipt.

The packaged scenario runs the same native journey in an actual normal-pipeline
test bundle. It requires `file://`, blocks renderer HTTP(S), verifies the Allo
resource comes from the bundle, and returns to the host team view to compare
its computed styles. It runs in the existing required platform matrix only for
the PR Monitor cohort and its host integration paths.

Focused preflight (these are not native E2E results):

```sh
node --test scripts/e2e/pr-monitor/local-evidence-fixture.test.ts scripts/e2e/pr-monitor/provider-fixture.test.ts scripts/e2e/pr-monitor/visual-pixels.test.ts scripts/e2e/pr-monitor/cohort-rollback.test.ts
node --test scripts/ci/packaged-ci-policy.test.mts
pnpm typecheck
```

## E18 consumer-cohort rollback and recovery

`cohort-rollback.ts` performs a real current → previous → current installation
round trip in one disposable consumer outside the checkout. It uses all three
packed Core/GitHub/React packages, validates every archive hash, and compares all
installed package files with those archives. The previous source is
`bd4f35aefdae6cb9044657cfd11f74018b189c20`, qualified by producer publisher
`46787009526`; its manifest and exact archive hashes are checked again at execution.
Rollback compiles the actual Desktop host source from
`cab27298860f03c78f932b6b452e87e442e78966`. That revision historically pinned
producer `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`; this proof newly qualifies
its compatibility with the selected bd4 cohort and records both identities.
Current and recovery compile the source from the checked-out Desktop commit.
Every copied source file records its original Git blob and SHA-256 without
rewriting its contents.

The isolated consumer retains the host's existing dependency resolutions and
applicable patches, using its pinned pnpm and TypeScript compiler. Normal lock
generation precedes frozen installs, with lifecycle scripts disabled. The unchanged
dependency graph is checked across the rollback, and recovery restores the exact
initial consumer lock. The checkout's own manifest, archives, package configuration
and lock remain unchanged and are hashed before and after the proof.

Each installation runs in a fresh Node process. It executes the real Desktop
Get Modular composition and the library's legacy list/get and repository-board
APIs against raw, owned provider fixtures. Strict typechecks cover the actual
Desktop renderer and main composition; Node dependency declarations are also
checked strictly. Server rendering exercises the actual `PullRequestsPage` in
legacy and Inflight modes with one runtime React. The shipped CSS/font assets
and package-owned Tailwind 4 alongside host Tailwind 3 are checked separately.
Every previous runtime export must remain available in the current package;
additive APIs are allowed. Recovery must restore the exact current export set,
including any additions. Removed or renamed exports and missing recovery exports
fail the acceptance gate.

Preference compatibility uses the actual installed `loadViewPrefs` and
`saveViewPrefs` modules with a single persistent Node Web Storage file shared by
the three processes. Nondefault grouping, ordering, zoom and scroll settings
must survive the downgrade; a change written by the old cohort must survive
recovery. Another project and another context retain their independent keys.
Malformed older data must be ignored without erasing valid preferences.

Run after the normal frozen Desktop install:

```sh
git -c core.hooksPath=/dev/null fetch --no-tags --depth=1 origin cab27298860f03c78f932b6b452e87e442e78966
PR_MONITOR_E2E_OUTPUT_DIR=/tmp/pr-monitor-cohort-evidence node scripts/e2e/pr-monitor/cohort-rollback.ts
```

The existing native workflow requires this separate consumer outcome and uploads
`e18-consumer-rollback.json` plus one receipt for each successful transition.
Failures preserve an explicit failed receipt. This proof qualifies packed-package
and host-contract rollback, including persisted preference-schema compatibility.
It does not launch Electron or certify native interactions, pixel parity,
production deployment rollback or upstream source synchronization. Those remain
the existing independent E01–E17 and producer source-replay gates.
