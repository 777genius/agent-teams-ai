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

The packaged scenario runs the same native journey in an actual normal-pipeline
test bundle. It requires `file://`, blocks renderer HTTP(S), verifies the Allo
resource comes from the bundle, and returns to the host team view to compare
its computed styles. It runs in the existing required platform matrix only for
the PR Monitor cohort and its host integration paths.

Focused preflight (these are not native E2E results):

```sh
node --test scripts/e2e/pr-monitor/local-evidence-fixture.test.ts scripts/e2e/pr-monitor/visual-pixels.test.ts
node --test scripts/ci/packaged-ci-policy.test.mts
pnpm typecheck
```
