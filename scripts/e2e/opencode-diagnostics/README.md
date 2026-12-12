# Disposable diagnostics portability checkpoint

Base: `1ad3d79a6bc1b46b157e8d4956bfc6dee9dfaab3`. Only harness files change.

Dependency-free checks (no Electron startup):

```sh
node --check scripts/e2e/opencode-diagnostics-desktop.mjs
node --check scripts/e2e/opencode-diagnostics/platform.mjs
node --check scripts/e2e/opencode-diagnostics/fixture.cjs
node --check scripts/e2e/opencode-diagnostics/run.mjs
node --test scripts/e2e/opencode-diagnostics/platform.test.mjs
```

Later desktop verification, with dependencies and pnpm already provisioned:

Windows GitHub runner, PowerShell step:

```powershell
node scripts/e2e/opencode-diagnostics/run.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

Unix runner with Xvfb and lsof already provisioned:

```sh
xvfb-run -a node scripts/e2e/opencode-diagnostics/run.mjs
```

The ordinary Linux/Windows recipe keeps the initial version-exit and 30-second
timeout controls. Its actual Refresh may report the exact supported installation
message asking for restart when the original Host selected only another provider.
That result is recorded as setup-only `passed:false`, with the original UI
invalidation/status promises, fresh successful version probe and immutable fixture
pins. The runner clicks the visible titlebar Close, proves the original child
exited naturally without a signal, and checks every observed PID/birth and the
same CDP port drained before one normal relaunch in the same private profile.
It then requires the full original Connected/ready and catalog checks. Unknown
statuses, changed files, an unclean quit or failed post-restart readiness fail;
no descriptor is replaced and no fixture is reseeded. This harness path is not
an actual Desktop qualification until the complete recipe passes on the target OS.

The runner seeds one disposable profile, starts `pnpm dev:mcp --noSandbox`,
waits for an owned renderer, inspects it, verifies version-exit/version-timeout/ready,
and stops the owned tree in finally. No native picker, browser mode, or teams.
It prints the sandbox artifact directory; preserve that directory as CI evidence.
Individual seed/start/inspect/verify/stop commands remain available. Start stays
in the foreground; use another process for inspect/verify/stop. Never reuse a
started sandbox. The manifest records absolute Node, fixture, CLI and profile
paths plus launcher PID and OS birth identity. A disposable app-managed OpenCode
current.json points at the shim, because production Windows PATH discovery
intentionally excludes non-native .cmd OpenCode launches. This uses existing
fixture storage and does not alter production runtime resolution. Clipboard and correlated real
app-log assertions remain in the original harness; selectors are unchanged.

Windows process/desktop behavior is **not verified on Linux**. Windows requires
Windows PowerShell, CIM Win32_Process CreationDate/ParentProcessId access,
Get-NetTCPConnection listener ownership access, and an interactive Electron
renderer with clipboard access. Native cmd shims support spaces and quoted
ampersands; paths containing percent, exclamation, caret, question mark, quote
or newlines are rejected. pnpm must already resolve on PATH. Unix retains
ps/lsof and requires /bin/sh. The inherited environment is allowlisted for
OS/build/display plumbing; provider secrets and configuration overrides are
removed, and home/config/data/cache/temp/userData and both runtime paths are
sandboxed. PATH remains available for build tools, with the fixture directory
first; start refuses OpenCode candidates on inherited PATH and common Unix
fallback directories without executing them. Use a clean CI runner without installed provider CLIs or shell startup
customizations. No runtime installation or download is part of this recipe.

Ownership checks fail closed on missing/reused launcher identities and foreign
listeners. Cleanup snapshots descendants and rechecks each birth identity before
individual signals; it never uses process-group kills or taskkill /T. A vanished
launcher causes refusal, rather than guessing ownership of orphan processes.
Like the retained Unix ps check, OS query plus signal has a small unavoidable
PID-check/signal race; Windows uses precise OS creation timestamps, Unix ps
lstart has second resolution. Port binding is checked before launch and actual
listener ancestry is checked before CDP HTTP and WebSocket access.

## Native catalog diagnostics (desktop catalog PR641 / Host migration)

The original scenario order remains version exit, the real 30-second version
probe timeout, ready Retry, `delayed8s`, `directory-error`, `models-four-errors`,
`partial-success`, `catalog-retry`, `connected-summary`, and `catalog-timeout`.
The ready fixture reports supported V1 `1.19.4`. Normal Desktop first selection
and actual UI Retry must select its native Host; the separate Windows
startup-cleanup fixture retains its historical version and behavior.

The finite native process accepts only the real `serve` argv and authenticated
read-only `/provider`, `/config/providers`, `/provider/auth`, and `/config`
requests. It returns the actual Host-supplied configuration, including the
private readiness witness; that configuration and authentication headers are
not written to fixture artifacts. Each request captures its scenario and a
service-incarnation/request ID, so a later scenario change cannot relabel an
outstanding response. The verifier drains work before the runner advances.

Sources are opencode, anthropic, google and openrouter. Provider envelopes stay
valid during model-error scenarios: selected model bodies are malformed. The
real Host parses only the selected source's model bodies after directory
filtering, so directory reads remain valid while four source reads fail, or
OpenCode succeeds beside three source failures. Recovery requires the actual
UI's four fresh model completions, visible models and an absent error alert.
This tests native metadata errors; it does not invent a provider selector in the
HTTP protocol or qualify vendor authentication/model execution.

Main owns filtering and pagination over full native snapshots. The fixture's
`connected-summary` snapshot contains 100 unconnected rows followed by five
connected sources. Actual UI completions must show all pages 100 + 5 and a
filtered connected page of five; the visible Settings count must change from
its prior non-four value to four external sources after that filtered completion.
The native endpoint has no filter/page selector, so its uniform delay cannot
preserve the old CLI fixture's three-second filtered / nine-second page-two order.
No request/response is reordered to obtain the expected result.

The verifier reads the existing dev renderer's passive cache getters from its
unique already-loaded same-origin module URL, preserving that exact URL/query.
One synchronous snapshot after import joins the visible label, global read token,
runtime revision, count evidence and directory cache. The actual publication must
be valid, settled, sourced from summary-connected, and have the filtered DTO's
exact fetchedAt and count four. Before and after, the cache must retain the
original non-authoritative first 100 rows with zero connected entries and the
first page's fetchedAt; its scope, read token and runtime revision cannot change.
Thus a completed full-page walk cannot explain the count through cache fallback,
regardless of which native response finishes first. All 105 provider rows, the
exact five connected IDs, and five actual fresh model completions remain required.
The observer neither publishes cache values nor invokes provider APIs, and uses
the unchanged polling budget. Old artifacts lacking this publication evidence
are not promoted to a successful result.
The native DTO uses `not-connected` and qualified `provider/model` model IDs.

`catalog.mjs` follows Dashboard → Settings → Providers, drives the existing
OpenCode re-check control, uses the existing error formatter and Copy button,
reads the actual OS clipboard, and correlates each copied Main report with its
persistent Main log and the measured UI completion. UI text, screenshots,
`*-native.json`, `*-ui-completions.json`, copied reports and matching logs are
saved per scenario. Independent normal preload probes save `*-ipc.json`; their
own report IDs and native attempts are corroboration, never substitutes for UI
freshness or Clipboard evidence. The current visible settled Settings ready
count reader remains mandatory; an unrelated or stale body label cannot pass.

A shared passive observer is installed at the existing preload exposure boundary
using a CDP source breakpoint. Both packaged and development paths verify the
exact built preload bytes. Wrappers capture time immediately before dispatch,
call the original function once with the original receiver and arguments, and
return its identical promise; a side branch records settlement. Records are
bounded, the breakpoint is removed, and observation is disarmed before the
independent probes. Development reuses only an already observed exact preload
context; first installation reloads the renderer before the measured action.
Product APIs, responses, stores, clipboard and packaged files are unchanged.

The delayed native provider response really takes eight seconds. The final warm
catalog case hangs an actual HTTP request until the native client's unchanged
**15-second endpoint deadline** aborts it. Its abort and elapsed time are observed
independently of the truthful Main diagnostic (`management.catalog`, stage
`unknown`), which has no invented CLI command, exit or timeout metadata. The
observed endpoint lifetime must be 14.5–20 seconds, excluding a 60-second outer
abort. The service's original manifest-owned process birth is captured while the
request is pending and must still match after settlement; final cleanup retains
its ordinary owner. All four endpoints qualifying one snapshot must come from
one native service incarnation. Different legitimate management profiles are
not required to share a process.
The Host profile's separate **60-second cold admission/startup bound is not
qualified by this warm test**. No product deadline is extended and the legacy
300-second subprocess assertion is not reused.

Fixture catalog payloads contain intentional fake secret markers; actual copied
reports and persistent Main logs must omit them. Mutation paths, wrong directory
headers and unauthorized requests are refused. A successful fixture read proves
only this controlled native protocol and the corresponding existing Desktop UI.

Ownership failures additionally retain `ownership-failure.json`: manifest
launcher PID/birth, the owned tree before listener lookup, listener PIDs, and a
subsequent OS process snapshot. The latter is evidence only and cannot authorize
access after a failed check. The cause of the intermittent ancestry mismatch is
not established. No ownership predicate or kill scope has been relaxed.

Additional dependency-free worker verification:

```sh
node --check scripts/e2e/opencode-diagnostics/catalog.mjs
node --test scripts/e2e/opencode-diagnostics/platform.test.mjs scripts/e2e/opencode-diagnostics/catalog.test.mjs
```

External parent verification: run the existing `run.mjs` command above on each
supported desktop OS and preserve the printed sandbox root. This worker has not
run Electron, builds, installs, or heavy checks. Catalog UI selectors, timing,
clipboard behavior, Windows shim subprocess termination and end-to-end results
remain for the parent to verify. The dashboard must expose the compact
"Manage Providers" action; the full provider page must expose its normal
OpenCode re-check control. Unavailable controls fail explicitly.
The recipe retains `pnpm_config_verify_deps_before_run=false` to protect pinned
linked dependencies. An ancestry failure is a blocker to that desktop attempt;
inspect its snapshot instead of bypassing the guard.

## Windows startup cleanup recovery (separate scenario)

With dependencies already provisioned on a clean disposable Windows desktop runner,
from the repository root (PowerShell):

```powershell
$sandbox = (node scripts/e2e/opencode-diagnostics-desktop.mjs seed startup-cleanup).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cleanup seed failed' }
$driver = Start-Process -FilePath (Get-Command node).Source -PassThru -NoNewWindow `
  -ArgumentList @('scripts/e2e/opencode-diagnostics-desktop.mjs', 'start', "`"$sandbox`"") `
  -RedirectStandardOutput "$sandbox/launcher.stdout.log" `
  -RedirectStandardError "$sandbox/launcher.stderr.log"
try {
  $readyBy = (Get-Date).AddSeconds(60)
  do {
    node scripts/e2e/opencode-diagnostics-desktop.mjs inspect $sandbox
    if ($LASTEXITCODE -eq 0) { break }
    if ($driver.HasExited -or (Get-Date) -ge $readyBy) { throw 'Owned renderer unavailable' }
    Start-Sleep -Milliseconds 250
  } while ($true)
  node scripts/e2e/opencode-diagnostics-desktop.mjs verify $sandbox
  if ($LASTEXITCODE -ne 0) { throw 'Cleanup verification failed' }
} finally {
  node scripts/e2e/opencode-diagnostics-desktop.mjs stop $sandbox
  Write-Output "Cleanup artifacts: $sandbox"
}
```

Do not run the general `run.mjs` catalog/version scenario sequence on this profile.
Seed selects cleanup before launch; it never changes catalog behavior mid-request.
The verifier uses the existing ownership-checked CDP driver and real Manage →
OpenCode settings controls. Supplemental concurrent existing preload retries are
recorded separately from the UI Retry click. Each synthetic cleanup subprocess
waits for its own request-ID release file, atomically publishes a strictly correlated
response, and journals accepted/response-written/normal exit. It never runs input
`cwd`, spawns a host, or kills a process. The production local scans/tail still run
on the disposable profile. The existing driver's final stop is limited to its owned
harness process tree.

`startup-cleanup-evidence.json` and `calls.ndjson` are the primary artifacts;
preserve the whole sandbox on failure too. A refusal fails the verifier. The total
verification limit is 360 seconds including Electron initialization and two cleanup
attempts; it never renews on polling. Each attempt's distinct 120-second admission
deadline is recorded separately. The harness limit is not a production cleanup SLA. No CDP call waits for a deliberately held retry: promise results
are polled externally. Both terminal UI transitions require the actual owner status
and at least the production eight-second tail after response publication.

Dependency-free checks:

```sh
node --test test/scripts/opencodeStartupCleanupFixture.test.mjs
node --check scripts/e2e/opencode-diagnostics/startup-cleanup.mjs
node --check scripts/e2e/opencode-diagnostics-desktop.mjs
```

Linux source/fixture tests do **not** qualify Windows Electron behavior. Parent CI
must establish Windows initialization, shim transport, selectors, IPC, tail drainage
and UI completion. This scenario submits **zero launches** and checks empty
team/task/session storage throughout recovery; it proves cleanup itself did not
initiate a launch. The stronger “rejected launch was never queued” invariant remains
with existing provisioning/gate unit tests. Native host discovery, taskkill drainage,
real host registry mutation and packaged-runtime qualification remain separate proof.

## Packaged Windows qualification (future binary execution required)

The fixture recipe above remains the default. The explicit packaged runner accepts
an **already unpacked** Windows desktop executable, not the NSIS Setup executable:

```powershell
node scripts/e2e/opencode-diagnostics/run-packaged.mjs --packaged-executable "C:\test-builds\win-unpacked\Agent Teams AI.exe" --runtime-setup app-install
```

Run on an isolated Windows desktop runner with the existing harness dependencies
(including `ws`) already available. No build, dependency installation or release
workflow is invoked by this recipe. This source-only worker has **not executed a
packaged binary**. The parent must run the command against the intended release
artifact and retain its printed sandbox directory before claiming packaged E2E.

The setup option explicitly enables only `electronAPI.openCodeRuntime.install()`
on the cold run if discovery reports a missing runtime. The current production
installer selects the registry's OpenCode platform package, verifies its package
integrity, and writes its normal managed manifest under the disposable userData.
It is not a pinned/offline installer. Without this option, a missing runtime fails
qualification; there is no binary-path, URL, cache import, credentials import or
fixture-manifest option. If release verification needs a pinned/offline OpenCode
version, the missing contract is an **app-supported version/package selection
API**: the current `install()` API accepts no version or artifact parameter. Do
not work around that by writing `current.json` or downloading a runtime yourself.
No setup command has been executed by this worker.

The runner creates HOME, USERPROFILE, APPDATA, LOCALAPPDATA, XDG config/data/cache/
state, temp, Claude root and Electron userData before starting the executable.
It retains that profile for exactly one cold and two warm attempts. Every attempt
has its own log, manifest snapshot, evidence and 1440×1000 screenshot. Cleanup
uses only manifest-owned PID/birth identities, including previously observed
reparented children. A surviving owned process, reused launcher, foreign port
listener or failed cleanup prevents the next run. Verification failures do not
qualify, even when their diagnostic capture succeeds. No agents, teams, terminals,
model execution probes, real projects or credential connections are launched.

The explicit `app-install-v2-repair` scenario first runs `cold-install` in the
empty profile. It retains the actual installer status, native/support hashes and
app/Host identities as setup evidence (`installationCompleted`, never `passed`).
The same owned stop and drain must finish before a new app and Host perform the
full `cold` Dashboard and diagnostics checks, followed by both warm runs and the
existing support-repair/restart checks. The cold run proves new PID/birth identities
and unchanged installed bytes. Selected Host status must be ready and identify
the same V2 native/engine versions; its source revision is retained separately
from the installer's physical binary provenance. Installation, a restart-needed
status, or cleanup alone never qualifies the scenario.

The default `app-install` V1 scenario uses that same setup/owned-restart sequence
before its full cold and two warm qualifications. Setup requires the existing
qualified `1.19.5` package and matching installer/post-install status, with a
clean ready result or the exact installed-locally restart instruction. The new
Host must report a ready V1 source revision; its physical native provenance and
current manifest are re-read from the retained installation and must be unchanged.
An installation failure, changed binary/manifest, incomplete cleanup or failed
cold check cannot advance to a warm run or qualify the scenario.

Production resolver review behind the guard:

- `ClaudeBinaryResolver.ts` prefers `resources/runtime/claude-multimodel.exe` with
  no configured override. Packaged preflight requires that file and later matches
  the actual main API selection and its SHA-256 to it.
- `OpenCodeRuntimeInstallerService.ts` tries the managed manifest, then Windows
  PATH/NVM candidates. `cliPathMerge.ts` adds HOME/APPDATA and, when present,
  ProgramFiles candidates. `shellEnv.ts` skips Windows login-shell discovery.
  Packaged mode therefore forwards no inherited PATH, ProgramFiles, NVM, Node,
  shell or runtime overrides; its OS-only PATH is checked for installed runtime
  candidates before launch. Working directory is the new sandbox. Managed paths
  are checked by realpath before warm launch and against the main API result.
- `package.json` uses `asar`, unpacks `out/renderer`, and copies `resources/runtime`
  through `extraResources`; `docs/RELEASE.md` describes the Windows NSIS release
  packaging. The expected renderer URL is the virtual
  `resources/app.asar/out/renderer/index.html`, backed by the unpacked file.
  Arbitrary `file:` pages are refused. Before attaching, the harness checks port
  ownership, live PID/birth ancestry, the listener's actual executable path and
  the exact packaged renderer entrypoint. No release/publish workflow is run.

Evidence separates runtime discovery (`getStatus({providerStatusMode:'defer'})`),
selected bundled orchestrator execution (`--version`, isolated environment, 10s
subprocess bound, duration/exit/stdout/stderr/error retained even on failure),
OpenCode version (`openCodeRuntime.getStatus()` after invalidation; main's separate
30s version probe), and provider
summary (`getStatus({providerStatusMode:'full'})`). It records app executable,
app.asar, renderer and bundled orchestrator hashes, app version, selected runtime
paths/versions/SHA-256 and the app-generated OpenCode package integrity metadata.
Deferred discovery intentionally permits a null installedVersion: main skips the
version probe unless cached evidence is recoverable. Only the separate selected
binary execution qualifies orchestrator version health (zero exit, nonempty stdout).
Cold optional app installation follows OpenCode missing-status discovery and
precedes its recheck, full summary, and measured UI refresh.

The UI must expose the normal English OpenCode re-check button. Qualification
requires its loading-to-ready transition **and the actual measured UI promise
completion payloads**, with fresh model pages, correct sources and complete
pagination. Later independent fresh API models cannot qualify unknown UI freshness.
The re-check also refreshes the Providers & plans grid, which reads the first
directory page beside the connected-model catalog; main joins that identical,
concurrent read into the catalog's runtime call, so both get the same response.
The page walk sets exactly that one joined read aside (identical input, overlapping
in time, identical response including `fetchedAt`, first page only) and the live run
requires it. Any other extra directory read still fails as an extra page.

The dashboard's public DOM retains model badges during warm refreshes and its
aggregate props discard per-page freshness. A narrow test-only preload observer
is therefore installed at the existing public `contextBridge.exposeInMainWorld`
boundary using a CDP source breakpoint and one renderer reload. It observes only
`loadProviderDirectory` and `loadModels` while the measured refresh is armed;
wrappers call the original method once and return the identical promise. A side
branch snapshots completions without changing returned data or failures. No
packaged files, immutable exposed APIs, stores or credentials are replaced. The
breakpoint is removed immediately after installation, observation is disarmed
before independent API probes, and records are bounded. Unsupported preload
layout/CDP observation fails closed. This reload is part of each run and must be
accounted for when interpreting cold startup evidence; it does not restart the app.

Read-only React inspection remains necessary for the complete rendered dashboard
inventory and completion transition: the DOM has no stable signal carrying both,
and warm badges can hide loading. Lookup discovers the FiberRoot and traverses
only `FiberRoot.current` child/sibling links, including shared bailout subtrees;
return ancestry is used only to locate roots, never to choose an alternate.

Separate normal main IPC directory/model requests use `refresh:true` and
corroborate the measured UI inventory. Directory and model pagination follows at
most 20 pages, rejecting duplicate IDs, repeated/mismatched cursors, changing
totals, truncation, errors, and stale/unknown model pages. Successful empty
inventories in clean authless profiles are permitted but explicitly recorded as
`transport-only`, with `providerQualified:false` in both run evidence and the
aggregate runner result. Nonempty directories must still contain the OpenCode
source; all measured connected sources must match. Fresh individual pages and
`provider-inventory` evidence do not establish a shared generation, authenticated
provider execution, or launch authority. No retained UI success qualifies a run.

Managed runtime directories are created/validated with ancestor-aware realpath
containment before every app launch, even without `current.json`; escaping
junctions are rejected before directory creation or optional app installation.

On failure the harness attempts the actual diagnostic Copy control, reads the
clipboard and matches report IDs against disposable `logs/app-errors.ndjson`.
Absent controls, unavailable clipboard access or missing correlation are recorded
as capture limitations, never successful qualification. Startup/ownership failures
may prevent safe renderer access entirely; only launch/ownership logs are then
available. `packaged-runs.json` is successful only when every qualification run
and owned cleanup succeeds; explicit V1 and V2 installs additionally require the
completed installation setup and its owned cleanup before any qualification.
Keep the disposable profile for review; the
runner does not broadly remove processes or directories.

Lightweight source verification only:

```sh
node --test scripts/e2e/opencode-diagnostics/platform.test.mjs scripts/e2e/opencode-diagnostics/catalog.test.mjs scripts/e2e/opencode-diagnostics/packaged.test.mjs
node --check scripts/e2e/opencode-diagnostics-desktop.mjs
node --check scripts/e2e/opencode-diagnostics/run-packaged.mjs
```

Actual Windows executable startup, runtime installation, preload observer support,
fresh UI/IPC results, clipboard permissions, process cleanup and cold/warm behavior
remain unverified until the parent executes the packaged runner. No heavy pnpm
checks are appropriate on this disk-constrained worker.
