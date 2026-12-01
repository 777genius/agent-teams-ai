# Native PR Monitor qualification

These scenarios extend the existing Electron/CDP harness. They use new disposable
Git repositories, app profiles, stopped teams and test-only GitHub transport.
Every agent-runtime executable points at the deny/audit fixture. The process
observation case starts only an owned sleeping Node script, never an agent CLI.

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

The visual matrix captures 24 paired states: default stage/order, stale source,
Need you/landed/registry/time split hovers, Display, every grouping and ordering,
shipped history, agent detail, DAG and node hover, keyboard next/previous,
zoom, trackpad pinch, Now, restored project preferences, light host isolation,
real narrow split pane and narrow detail. Ongoing activity animations are
checked with their real advancing animation clock before static capture.

Both images use the same Electron build, board dimensions, UTC/en-US, DPR 1,
fixed board clock, reduced motion and exact font bytes. The board is cropped
from the actual host; host chrome is outside that crop. No board pixels are
masked. The initial plan threshold is enforced: at most 0.5% differing pixels
after a 16/255 channel tolerance, and no geometry difference above 1 CSS pixel.
Geometry also compares group labels, selected PRs and computed root typography.

Artifacts include independent `*-original.png`, `*-embedded.png`, unmasked
`*-diff.png`, per-state geometry, actual pixel counts, font hashes, source and
toolchain provenance, and an `index.html` comparison gallery. Differences fail
the gate; a completed source build or structural test never counts as visual
acceptance. The gallery must be reviewed from the actual CI run before claiming
the plan's E10 acceptance.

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
conflict. It proves a sanitized idle transcript and a separately observed
running command, rejects the other worktree's process, opens the authorized
session through the existing session viewer and checks process exit.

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

E14 changes only the existing health-source fixture: an unhealthy response and
HTTP 500 must be distinguished from observed-live. The native board retains the
independent PR inventory and registry evidence, then recovers after a new healthy
observation. Provider diagnostics never become UI text.

E15 uses the existing provider-outage phase. When access cannot be revalidated,
the current host policy masks the private board and detail while retaining the
connection intent. Recovery must perform actual inventory and detail reads,
restore the selected timeline and clear the error. Optional health-source failure
is covered separately by E14 and must not blank the independently authorized board.

These cases write `e03-device-login.json`, `e04-scope.json`, `e05-inventory.json`,
`e06-head-transition.json`, `e08-queue-history.json`, `e09-accuracy.json`,
`e14-health-failures.json` and `e15-offline-recovery.json` with screenshots. The workflow uploads those bounded
test-only witnesses together with the final native receipt.

The packaged scenario runs the same native journey in an actual normal-pipeline
test bundle. It requires `file://`, blocks renderer HTTP(S), verifies the Allo
resource comes from the bundle, and returns to the host team view to compare
its computed styles. It runs in the existing required platform matrix only for
the PR Monitor cohort and its host integration paths.

Focused preflight (these are not native E2E results):

```sh
node --test scripts/e2e/pr-monitor/local-evidence-fixture.test.ts scripts/e2e/pr-monitor/provider-fixture.test.ts scripts/e2e/pr-monitor/visual-pixels.test.ts
node --test scripts/ci/packaged-ci-policy.test.mts
pnpm typecheck
```
