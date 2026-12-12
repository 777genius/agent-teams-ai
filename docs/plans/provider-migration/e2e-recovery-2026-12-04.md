# PR #982 recovery and qualification

Status: in progress. This is a continuation of the existing Stage 1 work.

### M01 / M15 — Complete the original Alice/Bob Create selector (P5 / P8)

Baseline: main `314f7aff`; current J3 `0e590dde`. Alice Linux run `48710589499`, job `149732599457`, tested merge `b09f625364ca195f12085001f99d108db48dfd04` (the established J3 tree). The original peer flow stopped at `UI read timed out: original Create; no mutation retry`, after 293 completed owner/read observations and without a mutation retry. The preceding real CLI→Electron IPC/provider-header check and 35 peer-fixture controls passed; they do not qualify the later peer flow. Artifact `16487574605`, 6,033 bytes, has uploader SHA256 `8d4b2d3926b162ad89da729f0a1ad0587f9f80ec404cd684ef61da82a7ca9ec8`. Its ZIP is unread, and the failed run did not expose the current primary-button caption or other target condition.

Approved scope: only `scripts/e2e/opencode-alice-bob-local-model.mjs`, original blob `f0cfc04290e4ecca8465daea1067702b759aefa4`. Its original scroll/click pair admits only `Create`, although the same product primary Button also renders the already-reviewed `Skip preflight and create` caption. Add one local const tuple with JSDoc const inference and pass it to those two existing calls. This uses the same bounded exact-equality target machinery and its existing unique-target, enabled, hit-testing, final-read and single physical-input guards. Net +1 TEST line; no new helper, read, action, observer or retry.

All model/member settings, ordinary Host ownership, immediate launch, native identity, Alice/Bob message receipts, once-only effects, Stop/cleanup and original time bounds remain unchanged. This corrects source-level coverage of the two valid captions; it does not establish that the alternate caption caused this particular timeout. Existing shared-helper controls and the resulting original native flow remain the meaningful validation. No local test or native PASS is claimed while the executor is unavailable.

### M15 / M17 — Qualify the measured macOS 15 arm64 process-custody tuple (P7 / P8)

Baseline: main `314f7aff`; original J2 `8d381bf0`; current J3 `0e590dde`. J2 run `48698355879`, job `149691298502`, measured the actual macOS 15.8.3 / build `24H241` / arm64 tuple. Its real native custody test passed in 4,251.843959 ms; the file reported one PASS, one separate POSIX skip and no failures. Original verifier step 14 succeeded after checking the candidate/source/platform binding, status, cleanup, replacement refusal, sibling survival, unequal start identities, Bun identity and manifest digest. Artifact `16484254875` is 5,569 bytes with uploader checksum `19e7119effbba6c75c11f6cc962d2385b0a820f1ed715ba4f362eeb136153995`. The ZIP was not locally downloaded; evidence is the original successful verifier and upload metadata. Business/native product steps were not qualified by that candidate-only result.

The relevant tuple table, custody fixture, preparation, workflow and existing selection controls are unchanged between J2 and J3. Under the existing Stage1 §0/§8/§10 measured-boundary procedure, approve only the explicit `24H241` + `arm64` process-custody entry in `packages/legacy-agent-host/src/process/qualifiedDarwinBuild.ts` (original blob `ca10512904b6abc3f110d4ebb852a7a0baf62548`). Add the corresponding positive selection/readback and x64, arm, and adjacent `24H242` rejection assertions to the existing `packages/legacy-agent-host/tests/registered-process-build-selection.test.ts` (original blob `02f1f35549867618067966aef43eb4f1c92c1810`). Two files only, +5/−1 lines: no range, default, other architecture, new platform or bypass. All previous unknown-candidate and wrong-architecture controls remain.

This advances the existing tuple admission from its completed custody qualification; it is not a business, Desktop, packaged, full-OS or overall product PASS. Those original gates remain mandatory on the resulting candidate. The new focused assertions are source-reviewed but unexecuted while the executor is offline; no repeated native measurement or local PASS is claimed.

### M01 / M15 — Correct renderer module URLs in the original Create fixture (P5 / P8)

Baseline: main `314f7aff`; current J3 `0e590dde`. Teams Creation run `48710589384`, Linux job `149732598971`, directly checked out J3 and passed the original Launch modal/close and initial config-only Create. The next saved-only Host collision setup stopped in `readSavedHost` before its physical rejection assertion: `Failed to fetch dynamically imported module: http://localhost:5173/src/renderer/api/index.ts` (harness line 2322). Artifact `16488151089`, 1,323,169 bytes, has declared SHA256 `734e1c85d811d031c260ac2eaf675616b5f11da86a981a693edead2de1255f71`; its ZIP was not inspected.

The fixture incorrectly used repository-root paths as renderer-server URLs. The existing electron-vite development entry retains the `src/renderer` root; the existing Windows public reader already loads the same API through `/api/index.ts`. Approved correction scope is only `scripts/e2e/teams-create-page-desktop.mjs` (original blob `55cc0d08533f9204eb7972bbb46bef22b7feb479`): change that API URL to `/api/index.ts`, and form the same public feature-barrel URL with Vite's ordinary `/@fs/` route from the existing absolute repoRoot, normalizing separators with the already-imported path module. The second erroneous repository-root URL is corrected from the same source analysis; its individual failure was not observed in the log. Net one added TEST line.

The original modules, Promise.all, public reads, captured catalog/opaque key checks, saved-only collision, physical Create/refusal/editor-retention/renamed retry, complete typed roster/settings assertions, ordinary Host selection and cleanup stay unchanged. There is no server/root/allowlist change, fallback, new observation/action or timing change. Source comparison is the available validation; local module loading and the original native scenario remain pending on the resulting commit.

### M15 / M17 — Windows native staging environment (P8)

Baseline: main `314f7aff`; current J3 `0e590dde`. In OpenCode desktop diagnostics run `48710589427`, job `149732597107`, checkout `b09f625` has the J3 tree `ec593949`. The existing finite diagnostic reported compiler `unknown`, configure `compiler-missing`, and staging `failed`; the standard three OS keys were present, while the recorded VS/VC/SDK/INCLUDE/LIB fields were absent. Artifact `16486234280` has declared SHA256 `ce46455b6b72a4d8dd1fac1c59212e77478055089c58d9044d0b37a1dfb18778`. These facts do not establish that the image lacks a compiler or identify a single lost environment key. The D608 predecessor used the installed VS2026 toolchain; its result does not qualify J3.

Approved scope: only `.github/workflows/opencode-desktop-e2e.yml` (original blob `1f8b51814d4abb569f18fb7bfa90c5118bb0c636`), adding six lines immediately before the existing `Verify Linux desktop` step. On Windows, initialize the installed x64 toolchain with the pinned action `ilammy/msvc-dev-cmd@0b201ec74fa43914dc39ae48a89fd1d8cb592756` (v1.13.0). The existing isolated-environment allowlist then forwards its permitted values and PATH. The stager still performs the original native rebuild. No generator/version override, prestaging/cache substitution, environment-filter change, production code, timeout, assertion, or runtime FORCE_* input is added.

Validation: scoped source and prerequisite review only while the executor is unavailable. The actual CMake outcome and resulting native qualification remain pending on the resulting commit; no local or native PASS is claimed.

### M15 / M17 — Retain the original native setup phase (P5 / P8)

Baseline: main `314f7aff`; #1330 D608 `608cbae2`; current Stage1 J3 `0e590dde`. D run `48695168846`, darwin-x64 job `149680335583`, completed local-provider configuration in 737 ms, then the existing app-harness setup timed out at 30,004 ms with latest progress `none`. Its existing owned-settlement check remained pending for another 30,004 ms, and the following 28 cases correctly refused to share that unresolved owner. Earlier results were 26 fixture controls PASS and three native skips. Artifact `16486862685` is retained but its ZIP has not been inspected. The workflow had built MCP dist; the actual product resolver nevertheless performs its original fresh source-qualified build per process. The stalled setup phase and primary cause are not established by the available output.

Approved scope: only `test/main/services/team/openCodeLiveTestHarness.ts`, J3 original blob `10d0e9fbb521f9a77807f26dc73b71243d53fee9`, approximately 28 added TEST lines. Under the existing `OPENCODE_E2E_LOCAL_PROVIDER_APP_LAUNCH=1` gate, emit one fixed phase label and finite nonnegative monotonic elapsed milliseconds before existing setup boundaries, at readiness, and before existing cleanup. The existing MCP launch-spec progress callback contributes only four allowlisted phase names; raw progress messages are ignored. There are 13 fixed labels in total. Clock, serialization and diagnostic-sink failures are caught so they cannot replace the original setup result. D and J3 retain their existing runtime-data isolation difference.

No new await, probe, native action, fallback, timeout, setup budget or owner/currentness rule is introduced. The original 30-second setup/settlement limits, product resolver's 120-second bound, source-fingerprint/post-build verification, first error and cleanup remain unchanged. This is source-reviewed failure localization; local execution is unavailable and neither the primary failure nor native qualification is claimed fixed.

### M15/M18, P5/P8: retain the existing History failure message as a closed diagnostic

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current Stage1 head `0e590dde6b5012ad1fb01e52f271177e0386781e`. Original History Linux run `48710589424`, job `149732597845`, step11 timed out waiting for the first Schedule dialog after Add Schedule. Its existing stdout establishes the stage/read settlement but contains no import or selection refusal. Artifact `16488180152` has not been inspected offline. Neither the earlier source-unreadable refusal nor an import/remount race is established as this run’s cause.

Scope only existing TEST owners: `scripts/legacy-agent-host/desktop-backend-failures.ts` (blob `492ab8e38fb04dd82c39b4a7fd94712a5dbc8283`), `scripts/e2e/project-scoped-team-history-desktop.ts` (`9008919ca610b6e4bb7307561819ba71a9cd96ba`), and `scripts/legacy-agent-host/desktop-team-ui-smoke.test.ts` (`8d890f533e22613047ddb0335da6cd0bd431ba3f`). A pure bounded projector classifies the SAME visibleBody already read by the original catch. After the original failure.json write, emit only fixed schema/source/body-state fields, one allowlisted message code and a finite Team Launch unavailable flag. The new stdout projection and emission are guarded so an observation failure cannot replace the original error. Exact recognized source strings cover the ten existing stopped-import reasons and the existing retry/context/state/selection/owner-running refusals; unmatched or multiple distinct codes remain unknown. Non-string input is unavailable; bodies over64KiB UTF-8 are overflow; bounded strings without one distinct recognized code retain message unknown. No truncation, coercion or semantic validation of arbitrary body text is claimed.

Expected delta:31 projector lines, approximately5 harness lines and32 meaningful controls in the existing test file. Controls cover genuine source strings, private text/path exclusion, ambiguity, novel reasons, exact byte limits/Unicode overflow and hostile coercion. Preserve original diagnostics, failure/error identity, actions, CDP reads, waits, timing, assertions and cleanup; no new observation or native invocation. Source/CI review remains required, and no runtime cause or native PASS is claimed. Concurrent approved changes to these shared TEST files must be retained.

### M01/M15, P5/P8: select the original Windows Create action under either existing public label

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current Stage 1 head `0e590dde6b5012ad1fb01e52f271177e0386781e`. Windows Product run `48710589405`, job `149732597322`, step12 failed before submitting Create. The original closed failure record observed one Create page, zero exact `Create` buttons, and one visible enabled `Skip preflight and create` button; Launch remained checked. The existing Windows helper required only the first text and timed out without a mutation retry. `CreateTeamDialog` renders both labels on the same primary button and handler. This alternate optional-preflight action already exists in main314; its label does not itself prove Host readiness or native launch.

Scope only three existing TEST files: `scripts/legacy-agent-host/desktop-ui-controls.ts`, `scripts/e2e/windows-product-host-ui.ts`, and `scripts/e2e/windows-product-host-ui.test.ts`. Add a private `string | readonly [string, string]` target-text type and exact tuple membership to the two existing target/scroll expressions. Existing string selectors retain their original equality behavior. The Windows caller passes only `['Create', 'Skip preflight and create']` to its existing scroll and single physical click. Keep unique-target rejection, enabled/hit/geometry/final-owner checks, error retention, every read/action budget and all downstream normal Host/native readiness, generation, Restart, Stop and cleanup assertions. Queued, creating and finish-setup captions remain ineligible; no substring or regex matching is introduced.

Expected source growth is one line in each helper/caller, within unchanged 800/358-line bounds, plus approximately 60–90 lines of controls in the existing test file. Controls exercise actual generated DOM lookup and physical-input helper behavior for both aliases and existing string input, ambiguous/disabled/covered targets, and an ineligible final caption before press. No separate lookup, additional observation, product change, extra click, timeout increase, fixture backend selector or new framework. Source review and current-head canonical/native execution remain required; this correction does not claim the later Windows scenario is qualified.

### M15/P8: retain the original Linux diagnostic Refresh action until it becomes available

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current Stage 1 head `0e590dde6b5012ad1fb01e52f271177e0386781e`. The original J3 Linux diagnostics job `149732597262` retained `refreshClicked=false`, zero invalidations and one fulfilled global status with `installed=true`, `state=failed`, `restartRequired=true` and status `diagnosticsPresent=false`; the retained diagnostic notice was visible. In `scripts/e2e/opencode-diagnostics-desktop.mjs` (blob `f7bff98af6bb6fa4303adbe671969751a273d9f0`), the existing 90-iteration loop checks for the required Refresh action only on iteration zero. If that first lookup finds no enabled button, later iterations cannot issue the original click. The existing UI may expose Refresh after its checking state settles; the first lookup’s actual DOM state was not retained, so this establishes a source-level missed-action race consistent with the observed zero-click failure, not a proven transient-state cause.

Change only that loop’s `if (attempt === 0)` to `if (!refreshClicked)`. The flag is still set before the first mouse dispatch, preventing a second click even after an uncertain response. Preserve the existing selector, physical input, 90 iterations, one-second delays, fresh version-probe/catalog/restart/cold-connection assertions and cleanup. No product, timeout or accepted-result change; no new helper or test framework. Independent source review verified the one-action and unchanged terminal predicates. Current-head execution remains pending.

### Review disposition: six current #1330 comments shared with Stage 1

Reviewed #1330 head `608cbae2c80340b295c9a1cdab27ba105602f23e` and integrated Stage 1 head `0e590dde6b5012ad1fb01e52f271177e0386781e` against base `314f7affc9eb0c9feaac419c3896e103b11969c3`. The six review-router comments are current-source comments, not new execution failures. Independent source review found no justified code change:

- [4882926043](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926043): the missing-lane fallback is intentional and already documented. It reads only the exact failed app publication after lane retirement; an existing manifest retains precedence. Existing controls cover retired-lane recovery and refusal of foreign, incomplete, nonfailed and unsafe metadata.
- [4882926052](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926052): the publication run ID is a diagnostic selector, not authority. The subsequent receipt projection matches the control record’s team/run and the remaining records’ bindings, and always marks the result `observation_only`. The live TEST caller only retains before/after diagnostic artifacts; actual Stop and lane proof use the original owned service/team independently. These metadata records do not prove successful cleanup.
- [4882926061](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926061): custom GitHub registration is intentionally a complete pair. Existing tests reject missing, blank or invalid halves without borrowing the built-in registration. Composition preserves `null`; Device Authorization returns `not_configured` before issuing a sign-in request. Independent defaults would change this contract.
- [4882926070](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926070): a storage flush error intentionally reaches the existing quit-refusal catch before hiding windows, shutting services down or calling `app.quit`; the quit state is reset for retry. The existing failure control requires windows to remain visible. Swallowing the error and continuing teardown would change that policy.
- [4882926082](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926082): the Promise assertion is incorrect for the pinned Electron 44.10.1 API. Its [native implementation](https://github.com/electron/electron/blob/v44.10.1/shell/browser/api/electron_api_session.cc#L751-L753) is `void Session::FlushStorageData()`; awaiting it would add no awaitable disk-completion guarantee. This review makes no stronger durability claim.
- [4882926085](https://github.com/777genius/agent-teams-ai/pull/1330#discussion_r4882926085): the final `isDestroyed()` check remains a point-of-effect check after session calls and earlier window effects; the initial filtered list does not replace it.

The readiness owner/projection tail, relevant owner controls and diagnostic-capture function are byte-identical between the two heads. Login configuration, its tests and composition/application callers are also byte-identical, as are the Quit helper and its controls. The source and existing negative controls were independently read at the two commit IDs above; no separate executable validation receipt is claimed. This is a source-only disposition: no new tests, native qualification, CodeQL result, formal GitHub approval or review-thread resolution is claimed. Only this documentation record is proposed; source, assertions, timers and authority boundaries remain unchanged.

### P5/P8: preserve cleanup of the retained-original fixture without requiring a Host provider launch

Baseline main314; J2 HostEmulated run48698353995/job149691296670 reports the explicit retained-original UI proof as **PASS with 20 completed steps** and recorded original Launch/Stop, but the overall receipt is `INCOMPLETE`. The final native artifact has not been inspected, so the exact downgrade branch remains unobserved.

Independently verified source mismatch: this scenario inherits the Host emulation fixture, while its required executable/bootstrap/turn/Stop and birth/absence proof belong to the separately selected original runtime. The inherited Host cleanup observer nevertheless unconditionally requires a positive Host provider-peer launch journal. A zero-Host-peer journey is valid for this specific scenario; it must not skip verification of the inherited fixture.

Scope exactly two existing E2E harness files, **three changed lines with no net line growth**:

- `scripts/legacy-agent-host/desktop-emulated-runtime-fixture.ts`, blob `44daacf26529deeaf1f3bf89a4281e1262a05c7e`: add optional `requireLaunch = true` to `observeDesktopEmulatedRuntimeCleanup` and guard only its existing `launches.length > 0` assertion.
- `scripts/legacy-agent-host/desktop-backend-smoke.ts`, blob `9d7f65580fd808ee1234185bfbc44e1393e4f15f`: pass `!isDesktopRetainedOriginalFixture(emulatedRuntimeFixture)` at the existing cleanup call.

Every ordinary Host runtime flow retains the positive-launch requirement by default, and the collaboration path remains unchanged. Preserve all journal validation, the observed-peer PID union, actual process census/absence, global app/Host cleanup, and the separate retained-original executable/seed pins, bootstrap/turn, birth and Stop cleanup checks. **No observer is skipped.** Add no read, action, signal, diagnostic projection, helper, deadline or accepted native result. Do not add implementation-mirroring tests.

The source design is independently approved. The existing retained-original and normal Host E2E flows remain the meaningful resulting-head verification. The specific J2 downgrade cause and native PASS remain pending.

### P8: retain the finite unavailable-owner continuation result

Baseline main314; J2 HostEmulated cross-team job149691296735 completes the original task-board portion, then fails the unavailable-A continuation assertion in `scripts/legacy-agent-host/desktop-owner-routing-ui-smoke.ts:606` (current blob `a7f48ee4da98164f307f41862bde6f6bfda8bc85`). The existing subject-only `task.create` request and exact opaque handle satisfy the current operation/validator contract. The returned code and outcome were not printed, so the actual refusal cause remains unknown.

Change only this existing E2E harness source to project those two already-returned properties into finite assertion diagnostics. Recognize only the codes `invalid`, `conflict`, `forbidden`, `hold`, `busy`, `unavailable`, `budget-blocked` and `shutting-down`, and the outcomes `not-dispatched`, `rejected` and `unknown`; represent anything else as `unrecognized`. Append the resulting facts to the two existing assertion messages. **Keep the acceptance predicates unchanged:** only `unavailable`/`hold` and `not-dispatched`/`unknown` satisfy the original assertions.

The file is production-eligible under the source-size guard and currently has **796 physical lines**. Limit the addition to **four physical lines**, retaining the existing 800-line cap and baseline. No new RPC, observation, action, receipt, raw response/error, private data, timeout or accepted-code widening. Preserve all request ordering and cleanup. Require scoped source review; actual native qualification and the failure cause remain pending.

### M15/M18 / P8: retain bounded CPU facts in the existing native catalog failure

Baseline main314; J2 Linux V2 run48698355879/job149691298429 fails the original `runtime.source.refreshConfiguration` 60-second boundary before catalog/model work. The existing failure line reports CPU availability, while the already-created profile is retained in artifact16484023504 (SHA256 `9b6bc2499e7b192c3db04f878524fa8acc44057eb6a97b92321e3b6cf9e52ec6`), whose contents have not been inspected. The actual cause remains unknown. A Darwin first-Host profile does not qualify Linux or a cold second Host.

Scope only three existing TEST files:

- `packages/legacy-agent-host/tests/fixtures/native-opencode-team/passive-diagnostics.ts`: add pure `projectOriginalHostCpuFailure(OriginalHostCpuProfile)`, approximately 34 lines.
- `packages/legacy-agent-host/tests/opencode-v2-model-probe.native.ts`: add nested `cpu` to the existing `TEST_NATIVE_V2_CATALOG_FAILURE` envelope, approximately two caller/import lines.
- `packages/legacy-agent-host/tests/native-host-close.test.ts`: extend the existing real CPU-profile controls, approximately 30–40 lines.

Project only the already-created profile: interval, total sample count/time, raw-discarded status, and the top three nonzero rows for each fixed category, source owner and method, with an omitted-row count for each group. Category and method measurements are exclusive. Source-owner measurements are inclusive, overlap and must not be summed. Sample counts are not invocation counts. Reconstruct labels from existing producer dictionaries, bound counts to **1,000,000** and sampled microseconds to **3,600,000,000**, and retain invalid/unavailable as `null`.

The proposed nested projection is bounded to **700 ASCII bytes**, with a calculated complete worst-case failure envelope of **1272 bytes**, within the unchanged literal **2048-byte** cap. Preserve original artifacts, sampling and all native outcomes/actions. No new read, RPC, profiler activity, raw path/frame/profile data, deadline or accepted-result change. Require scoped source review and the nearest existing privacy/bounds controls. No execution, performance improvement or native PASS is claimed while offline.

### M15/M18 / P5/P8: bound repeated executable qualification work without changing admission

Baseline main314; pre-edit `runtimeSourceQualification.ts` blob `81a3ae0ea66310d4f122de9adfef8805b4f785f9`. The executable digest loop currently reads through a local **64 KiB implementation buffer**, repeating fresh owner/source guards around every read await. The observed J2 Linux refresh timeout and existing sampled Darwin guard cost motivate evaluation. Neither establishes this loop as the timeout cause or proves a performance gain.

Independently reviewed scope: change only the local buffer at line209 from **64 KiB to 1 MiB**. This is not a schema or admission limit. Preserve the **1 GiB file admission bound**, all fd/path/dev/ino/mode/size/mtime/ctime checks, exact EOF/digest, and every existing before/after-await owner guard. Larger bounded reads can reduce repeated guard traversals without caching or crossing an unchecked await; short reads remain possible, so no exact reduction in calls or wall time is claimed.

The explicit tradeoff is **960 KiB of additional memory per active verifier flight** and a larger read/hash interval before the next guard. No deadline, authority or result-contract changes. Keep the existing **2 MiB mutation/seal control** in `runtime-source-native-identity.test.ts:339–399` unchanged: it still spans at least two read awaits and checks source-changed, no admission, held outcome and replay. Scope is one production line plus this ledger entry, without an additional implementation-mirroring test. Existing controls and actual native qualification remain required on the resulting head; no local execution or performance PASS is claimed while offline.

### P5/P8: drain original Stop-test operations before sandbox cleanup

Baseline main314; J3 `test/main/services/team/TeamAgentLaunchMatrix.safe-e2e.test.ts` blob `002fc435258ca7bb9dd80b12e3f729bf4ea02b58`, case beginning at1381 and race/assertion block1420–1434. Source review identifies a secondary cleanup defect: if the primary assertion fails, `afterEach` can remove the sandbox while the original restart/Stop operations still have pending writes. This does not establish or repair the cause of the primary failure.

Change only this existing TEST block, approximately **13 net lines**. Wrap the exact race and assertions in the existing `runWithLaunchDrain`. In its cleanup, release the existing `primaryGate`, settle `[restartExpectation, stopPromise]` through the existing `settleLaunchOperationsWithin(..., 5_000, 'the stopped primary restart')`, then use the existing `waitForLaunchStateQueueIdle`.

Preserve the **250 ms primary assertion**, **60-second suite timeout**, original actions and assertion predicates. The **5-second cleanup budget** matches neighboring controls; it is not a relaxation of the primary oracle. Add no helper, test, retry or product change. Preserve the original failure while preventing sandbox deletion from racing its outstanding operations. Require scoped source review and the existing control on the resulting head; the primary failure remains unexplained and unfixed, and no local execution PASS is claimed while offline.

### M01/M02/M11/M18, P5/P8 — expose a missing closed Launch-refusal label in retained failure summaries

Current J2 HostEmulated run `48698353995` has original post-click Launch-close failures in runtime jobs `149691296350`/`149691296569`/`149691296663`, lifecycle `149691296459`, collaboration `149691296661`, selection `149691296303` and import-lifecycle `149691296645`. Current partial post-failure snapshots and empty provisioning fields do not identify the failing submit branch. The existing finite text vocabulary omits configuration/roster/hold/unknown; therefore even the existing HostTeamOperationError public form `Host team operation hold (unknown)` would currently disappear from this summary. Its producer is `taskSubmission.ts` `a6944e54`, but occurrence in these failures is unproven. Extend ONLY textFacts in existing `scripts/legacy-agent-host/desktop-proof-evidence.ts` with those four fixed terms and one exact public-phrase boolean, plus the nearest existing privacy control in `desktop-team-ui-smoke.test.ts` based on the already-reviewed security blob `d1f59201`. Keep absent/oversized text unknown, never copy raw text or private values; retain all prior caps/schema/budgets. Approx 3–5 projector and 8–12 TEST lines; no button/event sampling expansion, DOM read, RPC, click, retry, handler instrumentation or production change. Source review only while executor offline; no native cause, completion or CodeQL PASS is claimed.

### M18, P5/P8 — supply the existing secure-vault prerequisite to every Linux PR Monitor mode

J2 PR Monitor run `48698353976`/job `149691291313` reaches the original CLI context switch, then refuses with `Secure storage is unavailable for the app connection`; the owned-keyring Device journey passes. Source proves `linux-session.ts` `22ff23ce` enables its existing disposable D-Bus/keyring setup only for Device/history, while the existing app-context change now must rotate the strict OS-vault registration before applying the context operation. The original CLI/Device/Visual workflow commands all already use `dbus-run-session`. Remove only the secureStore selector, make the existing D-Bus guard unconditional, and unnest the unchanged owned-daemon/unlock/readiness block (133→130 lines). Preserve all original keyring identity/readiness, time limits, private paths, actions and cleanup. No credential fallback, auth relaxation or production change. Independent source/design review only; executor offline, CLI/native GREEN remains pending.

### M15/M17, P8 — retain the existing closed Linux readiness failure facts in job stdout

J2 diagnostics run `48698353946`/job `149691291585` tests `670456cd` (tree equals J2): copied version-failure reports pass, then the wrapper reports only `Verification failed: ready`. Artifact `16482759682` is retained but its ZIP is uninspected. The existing producer attempts to write `ready-retry-failure.json`; actual presence/content is not assumed. In the same three approved diagnostic TEST files (`run.mjs`, `platform.mjs`, `platform.test.mjs`), reuse the existing bounded regular-file/identity reader and add only a finite re-projection of that already-produced record before the unchanged ready failure throw, including the existing normal-restart path. Preserve the Windows 4096-byte cap; use 8192 bytes for the fixed readiness artifact (existing finite producer maximum 7576). Keep fixed phase/mode/flags/counts and at most 16 rows; missing/malformed/oversize/read refusal remains unknown, with no paths, messages, expressions, raw stderr, environment values or new observation. Add nearest existing privacy/temporary-file/malformed/cap controls. Estimate 45 implementation and 35–45 TEST lines; no RPC, probe, action, retry, timer, permission or production change. Runtime cause and native PASS remain unproven; local execution unavailable.

### M03/M12/M16/M18, P5/P8 — print the history harness’s already-computed failure boundary before teardown

Current J2 history jobs Linux `149691294588`, Mac `149691294616` and Windows `149691294233` fail at schedule-dialog wait, Runtime.evaluate timeout, or reach the existing 15s teardown watchdog before outer error logging. In `scripts/e2e/project-scoped-team-history-desktop.ts` (original blob `25b7f70324e411c369d459f7495923a2bb37fc3b`), failureDiagnostics() already returns only a fixed DiagnosticStage, fixed operation label/outcome and elapsed numbers. Add one `TEST_PROJECT_HISTORY_FAILURE` stderr JSON of that existing diagnostics value immediately after its original catch capture, before the unchanged screenshot/JSON/teardown. Source 109–119 and 2820–2827 inspected: no expressions, IPC arguments, errors, paths or absolute times enter this projection. No new observation, waits, actions, cleanup changes or assertion weakening. This preserves a missing failure boundary; it neither establishes the underlying causes nor qualifies native acceptance. Executor offline; source review only.

### M18, P8 — apply the reported review-flow type-export formatting

Current J2 `8d381bf0`, Notification run `48698354381`/job `149691294509`: real Electron delivery and standalone HTTP/secure-vault outcomes pass; only production formatting step 15 fails at `src/features/review-flow/contracts/types.ts:5`. Apply the exact emitted Prettier change: expand the one inline re-export of ReviewFlow, ReviewFlowPolicy, ReviewFlowSettings and ReviewFlowSource into the normal multiline form, preserving all four tokens, their order and the same `'./settings'` module. Scope is this one production formatting-only file plus ledger; no type/API/parser/NodeNext profile/runtime behavior changes, gate suppression or extra tests. Review exact whitespace-only equivalence; executor offline, no new local formatting or whole-workflow PASS is claimed. Current native successes remain scoped original evidence.

### M18, P8 — preserve the finite TEST source grammar without nested regex repetition

Current J2 `8d381bf0`, CodeQL run `48698354133`/job `149691292429` and check `149716612624` fail with one reported new HIGH. The original finite SARIF metadata identifies `js/redos`, securitySeverity 7.5, at `desktop-team-ui-smoke.test.ts:4241`; source blob `6a2daaca1528a3b0d4c30a920fa1a933c1104b4c` contains an outer repeated token regex. Scope is the same existing TEST file plus this ledger: replace that recognizer with a semantically equivalent sticky (`y`) token scan requiring full input consumption. Preserve the 512-character bound, single-awaited-call guard, VM sandbox and admitted literal/name/object source grammar. Use focused ordinary accepted/rejected grammar controls; no exploit payload, runtime capability, suppression or dismissal. The diagnostic's 21 other HIGH metadata rows are baseline-uncompared; no new-versus-main identity matching is claimed. Executor offline: source review and the next current CodeQL/native workflow remain required; no execution/security PASS claimed.

### M15/M17, P8 — restore the original OpenCode harness prerequisites

Baseline main `314f7aff`; current J2 `8d381bf0`. Packaged run `48698354265`/job `149691292948` and V2 cold run `48698354252`/job `149691294140`, tested checkout `670456cd` with tree equal to J2, stop in harness verification: 184/187 PASS, 3 FAIL, before product qualification. Two failures use a V1 fixture that incorrectly supplies management `protocolRevision: '1.19.4'`; the actual V1 producer omits that field, while the runtime-template pin remains `1.19.4`. The third reaches the real Host import before its dist is built.

Scope is exactly two existing TEST/config files: remove only the incorrect management protocol token from `scripts/e2e/opencode-diagnostics/packaged.test.mjs`; move the unchanged Verify harness contracts and Typecheck admission diagnostic steps in `.github/workflows/opencode-packaged-e2e.yml` after the existing `pnpm build`, which already builds the required Host dist. Net line count remains unchanged. Root verifies the shared workflow execution path before applying.

Preserve the template/version pins, real imports, all assertions and native inputs, original deadlines, and both gates. No additional build, mock, fallback or production change. Independent scoped source review is approved; executor is offline, so syntax/types/controls and current native outcomes remain pending. No runtime PASS is claimed.

### M01/M02, P5/P8 — preserve config-only Create refusal and saved readback on the normal Host

Baseline main314f7aff; current J2 8d381bf0, Teams Creation
run48698354028/job149691291839. Actual Electron reaches the config-only
rejection case, but creates blocked-create-e2e and closes the editor; the
original wait at teams-create-page-desktop.mjs2298 then fails. The retained
main314 fixture forces only a legacy tasks-directory collision. Current
selected Host exclusively uses createConfiguredHostTeam/TeamRegistry and
legitimately does not consult that legacy directory. Replace only this TEST
setup with one real saved-only Host creation through the existing public Create
API, preserving its returned opaque selection and taking the comparison
baseline AFTER setup. The same physical Create must encounter the existing
early same-name registry refusal, show the actual public error, retain
editor/name/cwd, and leave the seeded definition/typed roster/catalog unchanged.
The subsequent physical Save with the corrected name must succeed; this also
preserves the retained-intent rule that only an owner-confirmed refusal releases
the original Create slot. Remove the obsolete transient dangling-directory
setup, not any archived Team fixture.

Adjacent success checks migrate only from legacy names/files to the same Host
selection and existing public saved-configuration/typed-roster reads, preserving
cwd, extraCliArgs, complete roster and no-runtime assertions. Scope: one existing
E2E file plus ledger, about70–110 changed TEST lines pending exact count; no
product/owner/API, backend-selector, action/deadline, or fallback changes.
Source diagnosis and independent design review are scoped; executor offline,
canonical syntax/lint and original native journey remain pending. Original
failure artifact16482476505,1291214B,SHA256
78eb6de6f2c40c8c76cac216076166d30081cb9d3772ab3c2cefb6eeaf32b72b.

### M15/M17, P8 — retain the existing Windows diagnostic failure facts in CI stdout

Baseline main314; current J2 8d381bf0, run48698353946/job149691291145
(tested merge670456cd, tree equal J2) fails at the version-exit wrapper.
The existing catch attempts to retain windows-build-diagnostic.json (three
closed enums and fixed environment-key presence booleans); artifact16481703157
exists, but the ZIP was not read and actual JSON presence/content was not
inspected. The new bounded read is conditional on that original file being
present; missing/refused/malformed read remains unknown. D608 has an
independently read original PASS baseline; J2 failure cause remains unclassified.

Scope is only existing run.mjs, platform.mjs and platform.test.mjs under
scripts/e2e/opencode-diagnostics: before the unchanged throw, one bounded
regular-file/no-symlink read (≤4KiB) of that retained JSON, finite privacy
re-projection and fixed stdout prefix. Unknown/read failure stays unknown;
no raw stderr, paths or environment values. Estimate35–50 implementation and
15–25 focused control lines. Preserve every native/OS/source/cleanup assertion,
original requests/actions/retries/deadlines/permissions and existing failure.
Require malformed/oversize/private-field controls and independent exact-source
review; executor offline, no tests/PASS or runtime fix claimed. D608 baseline
comparison is separate and may refine diagnosis before apply.

### M15/M17, P5/P8 — restore the original Windows Header path observation

Baseline main314f7aff; pre-change Stage1 source462e3c0. Current J2 8d381bf0,
Host Process run48698354038/job149691291765, step13 on actual Node24.21.0
win32-arm64: the ordinary canonical fixture first refuses in
FileHostFingerprintIdentity constructor before Header read/publication
(host-fingerprint-identity.test.ts:36,7.656ms). Original cohort reports281tests:
145PASS,132FAIL,4existing skips.94 failures have that direct constructor stack;
13 have direct ManagementFingerprintIdentity.capture held;2 further management
cases wrap held in assert.rejects. The23 scheduled-run records fail at initial
start/awaited preparation, including one parent aggregation; their inner refusal
cause is not printed, so all132 are not asserted to be one proved cascade.

Minimal owning correction restores EXACT original462 FileHostFingerprintIdentity.ts:
remove the new Windows realpathSync.native selector and return only its two
callsites to realpathSync (three-line rollback). Preserve all fresh reads,
physical identity/path/currentness/lease/sticky-loss guards and the added
ancestor-junction negative unchanged; no cache, fallback, timeout, cap or
platform-gate changes. Independent workspace source comparison approves exact
rollback equivalence. Concrete Windows OS predicate/8.3/errno and performance
cause remain unproved; this is rollback of the newly introduced refusal, not a
latency qualification. Scope: one production file plus this ledger. Required
verification is the unchanged original281-case gate with canonical Header
positives and retained ancestor-junction negative, plus applicable current
Windows native gates; no local execution is available and no GREEN is claimed.
Original artifact16481217191,18240B, uploaderSHA256
23177741b23fe0f7871e1bd58aae2a61c49915a90e54f7aba6581c1b919f4fe5.

## Qualification continuation — 10 December 2026

### Preserve the actual Windows startup refusal in the existing failure receipt

M17 / M18 / P7–P8; current main `314f7affc9eb0c9feaac419c3896e103b11969c3`,
failed candidate `e569978176b35ec5a5a7d5f3d53fa233e580f1a3`, Windows Restart
run `48614598513`, job `149395878581`, artifact `16438327099` (SHA256
`4f850f89264e4aadaf79c2621009fc4eca1f443aa4c025664bb3d591558d5e4c`).
The original application reaches startup-ready, then the passive selection read
fails because its TEST `agent-backend/host` root is absent. No Create, member,
tool or Restart runs. Startup awaits Host selection before opening the window;
this is not evidence that waiting longer would publish the missing selection.
Host/ledger build passed, but the 668-byte failure archive omitted the existing
HostStartup refusal and development staging warning. The early refusal cause
therefore remains unmeasured; native cleanup of the original app tree passed.

Extend only this existing TEST receipt with closed fields projected from its
already bounded process output: recognized HostStartup reason, observed staging
failure and recognized fixed staging error. Do not add RPC, filesystem reads,
setup directories, waits, alternate resources, production changes or native PASS.
Keep the original failure, assertions and cleanup. Estimate: 35–60 TEST/control
lines; complexity 1/10, reliability 8/10, confidence 3/10 in the unknown cause.
Validate closed-field/privacy controls and require the next original Windows run
to establish the actual prerequisite failure before selecting a production fix.

The complete existing native identity control file passes 10/10 on Node 26.12.1
(108.873 ms, zero skips/cancellations). Script syntax and scoped fast lint pass;
the existing cleanup `no-unsafe-finally` warning is unchanged. No native retry
or startup readiness was qualified by these observer controls.

### Distinguish original publication identity and custody costs

M15 / P5–P6 / P8; current main baseline `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`,
original Host qualification contract, failed source `e569978176b35ec5a5a7d5f3d53fa233e580f1a3`.
Its source/dist/provider/Node/Bun/manifest digests match the preceding `6be8bee` failure.
The unchanged original model-probe fails in 89.209 seconds at the first global
configuration refresh, before replay/project/catalog; the original 60-second RPC
limit and cleanup pass. The bounded 50 ms profile is available and raw discarded.
Of 61.239 sampled seconds, source-publication accounts for 37.958 exclusive seconds
and writer authority for 12.347. Their ancestry overlaps with configuration reads;
these observations prove active publication cost, not a particular optimization.
The retained-material nominal 20-to-4 control does not describe this fresh holder:
its proposed substitution would remove three seed guards but add two custody guards.
No production replacement is justified by the current coarse projection.

Extend only the existing CPU receipt with closed source-owner family totals,
partitioning unchanged source-publication exclusive samples and separately marking
one-per-stack overlapping inclusive families (including physical Header descendants).
Retain existing category totals, sampler, 16 MiB limit, raw discard, timers, RPC,
assertions and cleanup. Controls cover the partition, inclusive overlap across
writer/config categories, sibling reset, exact path admission and privacy. Estimate:
120–170 TEST/control lines; complexity 2/10, reliability 8/10, confidence 5/10 in a
useful narrower attribution. After independent review, repeat one original model-probe
on the committed source; choose a production fix only from the resulting evidence.

The two TEST-file refinement adds 98 and removes 5 lines. Its new projection control
first fails without the detail, then the full original close/privacy file passes
11/11 (1.512 seconds, no skips/cancellations). Original category attribution and
the bounded profile reader are byte-identical; root review and fast lint pass.
This is diagnostic validation only; the fresh publication remains unqualified.

### Locate the original native model-probe source publication delay

M15 / P5–P6 / P8, historical model-probe PASS baseline
`d10409d1887d6a81955adcfad5c10d4a7596d0dc`, failed candidate
`6be8bee2cb42b324fb6c1328227c10bbfdd5d132`, diagnostic candidate based on
`13d868efdc8c0ad3e0d5246b0a2907d4f1269351`. The original Linux model-probe
run fails at `runtime.source.refreshConfiguration`'s existing 60-second RPC
bound (87.882 seconds overall). Its INCOMPLETE receipt records zero model
requests/native processes, catalog not started, and successful cleanup. The
preceding native Host scenario passed, but it does not qualify this separate
source-publication path. The source receipt was removed by the original cleanup;
the failed global/project capture and its inner production phase are unknown.

Record only closed local capture scope/stage around the existing calls. Profile
the first original Host with the existing 50,000-microsecond sampler, and project
it only after that Host exits, before the original disposable-root removal.
Retain the existing 16 MiB profile limit and raw-file discard. Append one closed
source-publication CPU family without moving existing category indices, and
extend the nearest privacy controls. No additional RPC/store read, production
edit, timer/assertion change, cleanup change, new tracing framework or native PASS.
Estimate: 70–110 TEST/control lines plus this record; complexity 2/10,
reliability 8/10 for the observer, confidence 4/10 in the unmeasured cause.
Validate the original small projection/privacy controls, then require independent
review and a separately coordinated original native run on the published source.

The new closed-family control first fails on the original projector because the
source-publication category is absent. With the diagnostic-only patch, the entire
existing `native-host-close.test.ts` file passes 10/10, zero skips/cancellations,
on Node 24.21.0 (1.107 seconds test time). It retains the 10/50 ms sampler,
16 MiB refusal/raw-discard, old-category totals, process-close and privacy
controls. Full CPU stays in the receipt; the unchanged 2048-byte failure line
adds only closed scope/stage and CPU status. These initial controls do not include
compiler or native qualification; the actual failure cause stays open.

Independent review approved this four-file diagnostic scope. Root fast lint passes
(3.298 seconds). The unchanged Host test typecheck project exits with signal 9
after 18.185 seconds, peak child RSS 1,091,440 KiB, without TypeScript diagnostics;
that compiler check remains INCOMPLETE. No native result is inferred from either
control; the separately published original model-probe is the next measurement.

### Real provider count observation after `bf60412`

Integration note: accept published `40e3c33584a03c87e93993c1b4a4ae0ec9d2b3ff`
unchanged for the count verifier and its broader built-in-provider controls;
withdraw the duplicate unpublished count fix. This follow-up adds only the
failure-only finite-log observer and its four controls to those files.
The earlier 18/18 receipt below describes the pre-integration local cohort.

After adopting `40e3c3`, the combined real-runtime Node control file passes
12/12 with no skips (Node 24.22.3, 0.317 s wall time); two-file fast lint
passes. Independent review of all seven final files finds no blocker and
confirms the published verifier and upstream controls remain unchanged.

M15/M18 provider management, baseline main `d7bfffd9`, candidate `bf60412`:
the Linux Electron artifact in run `48580969666` proves the cold Dashboard
count is one before Settings (17 ms). The later IPC assertion rejects native
rows `opencode` and `deepinfra`, although both the existing main UI policy and
CLI verifier exclude the reserved OpenCode host from the connection count.
Keep every raw-row, completeness and duplicate check; compare the remaining
identities exactly with the single controlled provider. Qualify both row orders
and retain built-in-only, additional-provider, duplicate and partial refusals.

The Windows lane instead fails the unchanged 90-second cold count check. Its
generic management error does not establish a cause: the finite Main outcome
was written to the existing durable sink, which this workflow does not upload.
On failure only, read at most 2 MiB from each existing current/rotated TEST log
and retain at most 16 allowlisted operation/stage/code/reason records in the
existing cold-Dashboard artifact. Preserve missing, malformed and truncated
evidence as incomplete; export no raw messages, paths, credentials or timestamps.
No new probe, Settings visit, deadline, production telemetry or provider policy.
Estimate: 60–80 harness lines plus focused Node controls; complexity 2/10,
reliability 8/10, confidence 9/10 for the observer contract, no native PASS claim.

The nearest verifier control first reproduces the native artifact mismatch:
seven tests pass and only the built-in-plus-controlled-provider case fails.
After correction, the existing real-runtime verifier and unchanged CLI policy
cohort pass 18/18 with no skips on Node 24.22.3 (0.35 s); syntax, two-file fast
lint and whitespace checks pass. The executable harness delta is +59 lines,
with no new helper file. The controls also prove strict finite-log extraction,
missing/malformed/oversize/overflow handling, and failure receipt persistence
without another browser call. This does not establish the Windows refusal cause
or replace fresh native Electron qualification on the published candidate.

### Preserve the complete Windows native sequence inside its original stage windows

M01/M09 and the existing native tool/permission/attachment controls, candidate
`bf60412f7904447f3bd0a20fa3e002b50cf4e25e`, main reference
`d7bfffd974ce465fdc10af9ec9af9fb8673c6392`. The original Windows x64
[job 149274321433](https://github.com/777genius/agent-teams-ai/actions/runs/48580969641/job/149274321433)
builds the exact Host, stages the pinned inputs and passes Windows custody.
Its original native test then times out at 300,000 ms: 0 PASS, 1 cancelled,
receipt INCOMPLETE. The embedded 91,288-byte receipt SHA256 is
`0cce325b6a5551da7dafb09831c7e8ac26d074cbf23e84604a044af16a6e2dab`.
Readiness is observed at 120,651 ms; the first input succeeds within its
captured window. The second window starts at 245,102 ms and expires at
365,102 ms, but the outer timer cancels it at 300 seconds. Eight scripted
model calls and no model failures are recorded; cleanup succeeds. Second
terminal, explicit Stop and cold Resume remain unqualified.

The test loop does not wait deliberately to its cutoff. Its original replay
assertion and second acknowledgement remain between the two input windows.
The same retained 95-request native prefix and unchanged pinned inputs on
`21f2876f` were faster; that earlier test also timed out during cold Resume.
Neither receipt establishes a new production defect or its CPU cause.
Stage 1 section 0 compares supported outcomes, not arbitrary timing parity.
Here the demonstrated harness defect is the aggregate timer cutting off a
still-current original stage, before the lifecycle assertions can execute.

Select a finite 600,000-ms outer TEST allowance for Windows only. This is an
explicit qualification margin for the existing two Host lifecycles and two
input windows, not a mathematically derived maximum, a product performance
fix, or a PASS of the previous 300-second boundary. Keep the captured native
startup/input limits at 120 seconds, open/restore RPC at 180 seconds, other
RPC at 60 seconds, and Host disposal at its advertised maximum 60 seconds
with the existing 2-second observation grace and 12-second termination wait.
No expiry, readiness/currentness, grant, idempotency, effect, cleanup or cold
Resume assertion changes. Darwin and Linux outer limits remain unchanged.
The original 25-minute workflow job remains bounded; it does not promise
both sequential Windows approval modes their full individual maximum.

Scope: this existing test option and ledger, approximately six TEST lines,
zero production lines. Complexity 1/10, reliability 8/10, confidence 7/10
before original-platform qualification. Two independent source reviews
accept the outer-only candidate with these limits. Execute the existing
input-window and Host-close controls, then require a complete original
Windows receipt on the published candidate. Old failed/cancelled evidence
stays unchanged; this edit alone does not close native E2E.

The unchanged original input-window and Host-close suites pass together:
19/19, zero failures, skips or cancellations, 1.303 seconds of test time on
Node 24.21.0. Fast lint of the changed native test and whitespace checks pass.
These finite controls retain late-terminal/grant refusal and the original
EOF/disposal behavior; they are not execution of the Windows native scenario.

Separately, all three frontend launch-transfer cases pass on exact published
`bf60412f` in the ordinary forks runner with one worker and a fresh owned
workspace temporary directory: 7.677, 12.626 and 28.042 seconds. These are the
explicitly amended 60-second request fixture, not the old 15-second request
or native Desktop qualification. The 63 preparation/reference/source-budget
controls pass. The latest full local root typecheck is killed with exit 137
during Host prebuild before the application compiler; direct Host test
typing receives SIGKILL without TypeScript diagnostics. Current native CI
has independently completed the exact Host build; full typing remains open.

### Consolidated follow-through with `52374fa`

Publish the reviewed Windows default/bootstrap and original UI custody work,
existing Host monetary stop, Claude compatible connection handoff and transient
credential-intent correction together. The source remains within the existing
owners; no new registry, permission store, launch authority or Stage 2 scope is
introduced. Each boundary's estimates and evidence are recorded below.

The final strict Host production build also passes on the frozen source after
all layout and equivalent staged-binding edits. All nine unmodified tooling type
projects pass through the direct repository compiler: updater, release, four Sentry projects, Desktop E2E, npm tar and Host
scripts. The Desktop project first found ten real diagnostics in the new catalog
helper. A declared `never` function preserves control-flow narrowing, and the
existing default capability object supplies the required extension fields while
keeping launch/one-shot false. The corrected strict Desktop project passes.
Final fast lint passes all 84 then-changed JS/TS files with zero errors and five
existing warnings; source-size, architecture and whitespace guards also pass.
The later budget test typing correction passes its own lint and all ten original
tests. Source reviews cover each production boundary, including the actual Create
prepare path and the Windows parsed-recipe restriction.

Fresh CI `48580969045` exposed two test typing errors in the earlier monetary
admission fixture: `startOwner` returned undefined instead of its handshake, and
an inferred mock result union conflicted with `JsonValue`. Return the actual
minimal handshake and explicitly type the JSON result; retain every branch,
effect and assertion. This changes no product code. The corrected ten tests pass
with the independent source review complete.

Windows Host-process jobs `149274316254` and `149274317157` in run
`48580969492` fail before installation/tests because global Corepack installation
collides with the runner's existing Yarn shims. Install the same pinned Corepack
in a fresh private runner-temp package and enable pnpm only in its own bin folder.
Normalize the shell path before constructing PATH and publish its native form
through GITHUB_PATH. Keep Corepack 0.36.0, pnpm 11.22.0, Node 26 installation,
Node 24.21 Host execution, the full five-platform matrix and every native gate.
The independently published `52374fa` correction is adopted byte-for-byte,
including its direct pinned entry and isolated bin; the duplicate unpublished
variant is withdrawn. Its net workflow delta is six lines. Independent source
review approves the preserved boundaries; the separate recorded Linux bootstrap
pass is not Windows-native qualification.

The full application compiler and full Host-test compiler still terminate with
137 and no local TypeScript diagnostics. Neither is a PASS. The canonical pnpm
attempt also triggered an unexpected local auto-install and failed native rebuild.
A read-only audit found only regenerated command shims, the local virtual-store
lock and cpu-features buildcheck output with new mtimes; the latter and all three
native libraries match distinct older donor copies. Subsequent local verification
uses direct Node commands. This is no native rebuild proof. Preserve the original
frontend aggregate failure and require the current candidate's full CI, Windows
packaged compatible endpoint/SDK execution, native process and Electron UI gates.

### Ordinary Windows Host bootstrap and original process custody

The ordinary default profile omitted both the Windows broker selection and
`main-windows-v1`, while native `WindowsCapturedProcess` requires that selection.
Its provider and Host environment also used a Unix PATH and shell. The nearest
producer/consumer controls fail 5/5 before correction: absent/changed broker was
admitted, the verified broker was lost, and Windows OS directories/custody were absent.

Use the existing scoped broker, staged manifest verifier and Main custody owner.
Ordinary dev and package staging build it from this checkout; default selection
pins its original bytes. All native templates share that pin. Windows receives
OS directories through the existing base-directory and managed-Git helpers;
provider secrets are not inherited. Estimated production delta 150–200 lines,
complexity 4/10, reliability 8/10, confidence 7/10 before native execution.
The original Windows product UI/tool/Stop/owner-exit gate remains required;
cross-platform profile controls alone do not qualify native process ownership.

Final executable delta is +177/-23 (net +154) across eight owning files. The
five new controls plus all ten existing profile-builder controls pass 15/15,
zero skips, on the integrated `d9a9ac4` working tree (Node 24.22.3, one worker,
512 MiB heap, 12.42 s). They use inert PE fixtures only: no Windows binary is
executed. Independent source review found no blocker in the original manifest,
architecture/hash pin, shared custody, finite OS environment or build ordering.
The Host export used after staging is imported only after the first Host build.
POSIX descriptor fields retain their previous construction. Existing immutable
Host originals are not silently replaced to repair an older TEST snapshot.

Full type-aware lint exhausted its 512 MiB heap (exit 134); the later existing
fast-lint command was killed with exit 137 and no diagnostics. Neither is a
PASS. The full compiler/lint and original Windows native gates remain pending.

### Qualify the frontend fixture against the current source-gate caller

On published `d9a9ac4c`, the original combined roster test spends one default
15-second case budget on two independent TEST owners. Each has its own
namespace, probe, effect assertions and awaited cleanup. Remove only the
extra prospective setup configuration read: the same two source assertions
now run on the helper's first actual configuration result, and its mandatory
closing read/fingerprint comparison remains. Select the two independent cases
with sequential `it.each`. Each retains the default 15 seconds; the pair can
now take up to 30 seconds. This is an explicit outer harness change, not a
product latency improvement. Both cases passed in 6.168 and 9.371 seconds.

The aggregate test can observe the existing `TeamLaunchOwner.startMember`
completion without repeatedly reading Runtime during preparation. Reuse the
existing Host-test passthrough pattern: call the original method once, retain
its exact promise for the selected member, and restore the observer. The
original post-Start 15-second observation deadline bounds that wait. Then the
unchanged actual Runtime read, post-read deadline, nativeReady loop, receipt,
one-probe/one-Runtime effects, replay, Stop and cleanup assertions still apply.
Completion alone is not success: abandonment resolves the same promise.

This observation correction alone does not establish a reliable 15-second
request result. The isolated aggregate passed in 22.561 seconds, but the full
file still failed at startup authority. A temporary passthrough observer of
the actual journal writes showed claim after 6.030 seconds of the native
attempt, followed by request expiry at about 15.081 seconds from capture,
while 2.458 seconds remained on that attempt. The temporary observer was
removed. Preserve these earlier failures; they are not reclassified as PASS.

The selected positive functional fixture now uses the existing
`emulatedSourceOpenCodeRequestTimeoutMs` (60,000 ms) as its initial request
input, captured once before origin. This explicitly changes this test's
request allowance from 15,000 to 60,000 ms. It aligns with the current source
profile, its actual `nativeEmulatedProfile` caller, and the existing
`native-emulated-source-observation-budget` tests, which extract the Desktop
V1 60-second profile and verify decreasing original preparation time even
when readiness is observed after 15 seconds. Plan29 also records historical
15-to-60 and back-to-15 decisions; the old 15-second result is not a typo or
a newly qualified latency gate. The current functional caller result must
remain distinct from that historical failure.

Keep the native attempt at 10 seconds, post-Start observation at 15 seconds,
aggregate outer case at 45 seconds and every original effect/refusal/cleanup
assertion. Existing smaller-caller, expired handoff, late-ready, cancellation
and no-renewal controls remain mandatory. There is no admitted-clock renewal,
new source/credential lifetime or production deadline change.

Scope is this existing test and journal: approximately 45--60 meaningful
test lines plus indentation from splitting the independent cases, zero
production lines. Complexity 2/10, reliability 8/10, confidence 7/10 before
the combined qualification. Two independent source reviews approve this
explicit functional-fixture amendment, without calling it a performance fix.
Run all three functional cases and the complete existing preparation,
reference, source-lifetime and source-observation-budget controls. The
targeted test dependency closure has passed the repository's strict compiler
options; that is not the still-unqualified full application typecheck.

Latest executed boundary: all 63 existing controls pass (26 preparation,
reference and source-lifetime cases plus 37 source-observation-budget cases),
with zero skips/cancellations in 21.966 seconds. Two ordinary fork-run attempts
terminate with `ERR_IPC_CHANNEL_CLOSED` without a qualified functional result.
A separately labelled single-thread-worker run executes all three cases:
roster cases pass in 7.593 and 10.998 seconds, while the aggregate fails in
31.099 seconds at its unchanged post-read observation deadline. Its last
actual Runtime is `unopened/released/nativeReady:false`, no opening refusal
was observed, and cleanup completed. This is not a three-case PASS and does
not establish the cause of that remaining pre-allocation failure.

The canonical full application command rebuilds Host and task-change-ledger
successfully, then its full root compiler is externally killed (137, 60.142
seconds for the command) without a TypeScript diagnostic. Complete Host test
typing is also killed under its selected Node 24.21 runtime (137, 8.079
seconds). Resource bounds were reduced without changing compiler options or
project scopes; neither command is qualified. Fast lint, whitespace, current
source-size (5,794 production files, 139 frozen exceptions) and provisioning
architecture guards pass. Keep the remaining aggregate, full typing and
actual Desktop/native acceptance open for the published candidate.

### Remove the adjacent duplicate check in the original readiness preparation

On integrated `24580812`, the original frontend launch-transfer tests reproduce
their existing failures with fresh strict Host/MCP output and the CI Node
versions. Failure-only observers retain the last original branch, stage,
Runtime result and scoped opening refusal without another source read, timer
or changed assertion. The aggregate case also fails alone: its original
15-second observation window ends with `unopened/released/nativeReady:false`.
The first case reaches the prospective probe read before its existing overall
15-second timeout. These failures remain unqualified.

A separate, explicitly diagnostic 10 ms V8 CPU sample of the unchanged
aggregate case attributes substantial synchronous work to repeated original
profile/currentness guards; it does not measure worker-pool KDF time. In
`prepareTeamModelReadiness`, `assertOriginal` calls `live()` and then `check()`.
Both immediately call the same `current()` traversal, with no intervening
operation or await. Keep the original `pendingCurrent()` first and let the
unchanged `check()` perform current profile/scope/origin/cutoff and launcher
checks once. Keep `live` unchanged at the owner and retained-reference
boundaries. Independent source review found no lost authority boundary.

The selected reference controls exposed a separate old fixture defect:
`prepared-model-reference-snapshot` qualified a Claude profile and then
replaced its material with OpenCode before the intended reference-refusal
check. A complete strict build of the unchanged `24580812` Host reproduces
the same `runtime-profile-original` refusal. Select only member A through the
fixture's existing pre-qualification callback, preserving the OpenCode/V2
inputs and the other members. All nine test bodies remain byte-for-byte
unchanged. The complete preparation/reference/source-lifetime cohort now
passes 26/26 without skips or cancellations in 20.829 seconds.

Scope: one production line, this fixture setup correction, bounded diagnostics
in the two existing frontend tests and this journal. Complexity 2/10, reliability 9/10, confidence
8/10 before execution. Rebuild the complete strict Host, run the complete
existing team-readiness preparation and prepared-reference controls, then run
the original launch-transfer cases under their unchanged budgets. The earlier
strict Host build and original three probe controls on `24580812` passed;
canonical full application typing still ended 137 without a TypeScript
diagnostic. No full Desktop/native E2E PASS follows from those scoped results.

Final local result for this candidate: the unchanged frontend pair still fails
(15.018-second prospective preparation timeout; aggregate observation failure
with `unopened/released/nativeReady:false`, completed cleanup). The complete
Host test typecheck ended 137 without diagnostics after 28.932 seconds. The
strict candidate Host build passed; the source hashes remained unchanged
through the 26-control and frontend runs. The duplicate-check correction is
not presented as a fix for the remaining startup budget failures. Keep those
original gates open; the failure-only snapshots now expose their actual
boundary in ordinary CI logs. Independent final source review found no
introduced regression or weakened proof in these four files.

### Follow-through of the original setup and Create checks

Baseline main remains `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`; integrated
candidate is `21f2876f60634044ac4ec0b0552845cea1809528`. Actual Creation job
`149189345147` reaches the unchanged optional Validate action, then its legacy
help lookup fails with `orchestrator-cli not found`. The shared parser already
accepts documented `--max-turns` and valid `--teammate-mode` independently of
help. Return its exact result when an empty known-flags set has no invalid
flags; unknown/protected/mixed flags retain the existing help lookup and errors.
Keep input bounds, the authoritative parser, Create/Launch admission and the
original actual UI assertions. Existing IPC controls must prove help-unavailable
known options, missing values and unchanged unknown/protected refusals.

The original Linux/Windows catalog jobs `149189319945` / `149189319812` complete
a fresh successful version probe but still demand the obsolete body label
`OpenCode: Connected`. Both current main and the candidate already render
`dashboard-opencode-provider-count` with `OpenCode · N connected`. Correct this
demonstrated harness mismatch against the existing component; retain successful
version observation, current connection evidence, catalog and cleanup checks.
Any new focused control qualifies only the harness, not the native Desktop run.
The original V1 packaged run `48557142785` confirms installation and owned
restart, then times out in the initial pre-read `invalidateVersion`. That passive
preflight used the explicit-selection variant, which may publish a new runtime
source. Match the existing provider-panel mount's `cache-only` invalidation
before the unchanged real selected-Host status read. Keep actual UI Refresh and
post-install/post-repair invalidations on their original selection operation;
this correction does not establish that the later native read will succeed.
Estimated executable change: 15–35 lines; complexity 2/10, reliability 8/10,
confidence 8/10 before the targeted controls and original CI execution.

Targeted execution: the unchanged/new Validate cohort first reproduced seven
failures, then passed 19/19; OpenCode status/preload controls passed 32/32.
Catalog plus packaged contracts passed 107/107 (19 + 88); the final packaged
88/88 passed again after the initial-only cache invalidation correction and
equivalent lint-required conditional statement. Source-size, provisioning
architecture, scoped fast lint and independent source review pass. The canonical
root typecheck rebuilt Host/ledger but was killed with exit 137 without a
TypeScript diagnostic; it is not a PASS. The V2 packaged run `48557142754` also
completed genuine installation/support and owned restart, then hit the same
initial explicit-selection timeout. Neither packaged cold run is qualified.

### PR #1373 continuation on the integrated source

Baseline: main `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`;
candidate `3396f12c9c971cfae09f65bef33b575af081013e`. PR #1373 was merged
into this integration branch at `0ef25a7e58b49b1566147d01dd16250e3eb28ccc`.
Its closed review threads and metadata-only workflow successes do not establish
complete native or Desktop acceptance.

M15/P8 continuation is limited to the existing provider setup and cold-reopen
contracts. The source selection resolver currently considers a newly discovered
supported OpenCode executable before a verified retained executable, and overlays
retained managed routes over valid current catalog routes. Reproduce both through
the real persisted Host selection: an unchanged original should remain available
when another supported executable appears; an actual account route change must
retain the original bytes and surface the existing scoped hold. Missing public
catalog data must continue to use the verified retained route. The owning layer
is `resolveDefaultHostSelection`; run the existing selection/restart regressions.

The original Windows V2 cold Dashboard run `48523866137`, job `149073368690`,
artifact `16398339366` installs native 2.1.4 and its verified support, then reports
the existing restart-required state. Its verifier immediately demands ready in
that same process. Qualify the real app restart before applying the unchanged
Dashboard, provider and cleanup assertions; do not label restart-required as
ready. The original Linux selection job `149073366855` instead loses its Host
before the first sidebar task, and Team job `149073366899` fails two original
probe/replay assertions. Those remain separate reproductions. No timer, native
version, source authority, admission assertion or required check is relaxed.
This entry is a work record, not a PASS claim.

The original stopped-capture regression is reproduced through real Host RPC:
probe start succeeds, then completed-probe reads return `conflict`. Captured
profile and protected execution context match across start/read, but the completed
read passes that execution context into `readPreparationContextual`, which checks
the earlier preparation context. Use the same original cleanup/preparation
context already retained by the outer reader for both private receipt reads;
keep the independent resolved-context, profile, authority and expiry checks.
The existing cold replay test must still prove one probe execution, unchanged
expiry, no new session and a separately admitted explicit check after expiry.
The live-Add fixture also reproduces its prior rejection before the intended
probe: it supplies historical source digests and drops the prepared-origin proof
when wrapping the real preparation callback. Prepare real protected TEST source
references and retain that same proof on the wrapper; keep all original Team
fence and failed-probe/no-allocation assertions.

M13/P8 historical import compatibility also reproduces with the original
`FileStoppedTeamImport.ts` blob `d8fa3540a2e1d999aca96e04284d2876d527d991`
from `5202db02f7062b59a204e7e15c5288a557a0d643`. That unchanged producer writes
a schema-1 intent with archived inboxes but without the later Team-owned inbox
projection files. After the source directory is removed, current lookup,
reattach and installed retry reject that valid retained intent. Version new
private intents as schema 2; accept either exact historically emitted complete
schema-1 file layout, while requiring the full projected layout for schema 2.
Keep original files, digests and intent bytes unchanged; no archive rewrite,
backfill or new migration service. Qualify authentic published/installed old
manifests, cold retry, current schema-1 projection and partial/tampered refusal.

#### Implemented correction and scoped evidence

The current continuation implements those narrow selection, completed-probe,
historical-import and installed-restart corrections. The shared saved-Team
Desktop fixture also now matches production's never-launched state: an empty
initial Runtime inventory and the existing provider template. Previously it
declared an initial member without a delivery, so Host correctly held startup
before the first sidebar assertion. The separate active collaboration fixture
keeps its own initial members.

| Scope on this continuation | Executed result |
| --- | --- |
| Persisted selection, unchanged profile and account discovery | 61/61 PASS. Original descriptor, profile, auth and preferences stay byte-identical; changed real routes hold instead of being masked. |
| Actual shared Desktop fixture and cold Host composition | 22/22 PASS. The new case boots the actual factory over Host NDJSON, reads Tasks, disposes and cold reopens without allocating a native provider. |
| Full stopped-import suite | 30/30 PASS, including authentic historical published/installed manifests, complete projected schema 1 and partial/tampered/schema-2 refusal. |
| Original Live Add, stopped fresh-capture/cold-probe replay and Team authority cases | 3/3 PASS together in 58,885 ms on Node 24.21.0, with their original deadlines. Live Add retains failure refusal/no allocation; replay retains the original expiry and one native probe execution. |
| Packaged harness and support repair contracts | 90/90 PASS. Includes real runner subprocess orchestration with doubled native boundaries, missing/false setup evidence, failed cleanup/full cold, original V1 order and exact file/process refusal. |
| Canonical Host build, full Host test types, full Host script types and scoped fast lint | PASS. The two full affected type scopes use the original compiler options with `GOMAXPROCS=2` and `GOMEMLIMIT=1024MiB`. Full workspace typechecking remains a separate gate. |
| Source size, Team Provisioning architecture and runtime-artifact guards | PASS. 5,791 production files, unchanged 800-line cap and 139 frozen exceptions. |

The stopped-probe failure-only observation preserves the actual launch summary
if startup does not reach the original assertion. Earlier attempts remain failed:
one hit the existing RPC watchdog while the unrestricted full compiler was killed
with exit 137; another failed the original fresh-runtime-open assertion. The final
three-case run above passed without changing any clock or assertion. Both the
initial and resource-bounded whole-root typechecks were killed with exit 137
without TypeScript diagnostics; neither is a PASS. The original CI root gate
must qualify the published source.

Windows V2 qualification now requires `cold-install`, confirmed owned stop/drain,
then full `cold`, both warm runs, support repair and repair restart. Installation
retains its real restart-required status with `passed: false`. Full cold requires
different Main and Host process identities, the same package and native/support
bytes, genuine ready selected Host status, and all existing UI/catalog checks.
Independent source review found no blocking issue in this path, the probe fix,
or the shared fixture change; the compatibility patch also received separate
source review.

These results do not claim actual packaged Windows or full Desktop acceptance.
The local managed environment cannot create the X11 sockets needed by Xvfb;
the original CI platform runs must supply that evidence. No workflow trigger,
required check, runtime version, custody rule, expiry or acceptance threshold is
changed. Production behavior changes remain in the three existing owners, with
no new registry, service or migration subsystem. The new 79-line harness helper
only validates installation/restart evidence; total executable harness growth
is 118 lines. Implementation complexity: 3/10; regression confidence: 8/10
within the executed scopes; native platform qualification remains open.

### Packaged diagnostics use the ordinary staged Host

On exact `87e4da1d` / merge commit `a664fbec`, the Windows packaged cold run
failed before native installation: its normal status response confirmed the
selected Host but intentionally had no fork binary path. The old verifier
required that path and a fork `--version` execution. The archived process
census also records the app-owned staged Node process; this does not make
the failed run a PASS or qualify any later provider/UI step.

The finite TEST-only adaptation records the existing Host package/entry and
staged Node executable/manifest hashes before launch. The Node archive identity
must match `legacy-host.lock.json`. Current launcher ancestry, main/Host PID and
birth, selected executable, and the exact Node `[Host cli.js]` command bracket
the ordinary Host health read; file hashes and process identities must remain
the same. The former 10-second version-probe allowance remains 10 seconds for
this readiness read. No profile, descriptor, provider, runtime, or selection is
injected. Existing fork delivery/candidate artifacts remain available to the
unchanged downstream OpenCode installer, support, UI, native and cleanup checks.

The separate Anthropic-compatible Windows job reproduced the same assertion at
its existing provenance call. It reuses this helper with its already captured
app identity as the ownership root, without inventing a launcher. Discovery and
the subsequent health read share its original 120-second allowance; endpoint,
provider UI, model preflight and cleanup assertions are unchanged.

Required controls are the original packaged/platform contract suites plus the
new exact-file/process, direct-app ownership, foreign/reused/wrong-entry refusal
and across-read drift cases. The first run had 99 PASS, one missing-export
handoff-fixture failure and two existing Windows skips. The fixture now exports
PowerShell only to throw on unexpected use; its original assertions remain.
The corrected original packaged/platform and Anthropic ownership contracts
passed 124 cases with no failures or cancellations (126 total; two existing
Windows-only cases skipped on Linux, 10329.313058 ms). Complete Windows
packaged journeys are still required.
Catalog/startup-cleanup failures remain separate open work. The Windows
Host process job ended cancelled before credential leaves; skipped initial and
rotated ACL receipts are not qualification evidence.

### Edit retry after the original Host write becomes visible before its reply

Scope: existing settings/live-membership behavior, with main `d7bfffd9` and
Host candidate `2fa1c2f0` (`90995701` adds documentation only). The original
dialog snapshot guard rejects a retry when the submitted roster has already
appeared in live props but the Host reply remains unknown. The Host submission
already owns the immutable command and source revision; the correction lets
only that exact submitted roster and descriptive fields pass the outer guard
while the original dialog/context still owns it. It does not acknowledge the
write, complete funding, accept foreign props, rebase the command, or permit a
changed payload. Definite refusal clears this allowance with the submission.

The change stays in the existing dialog/submission helpers. Two unchanged
pure draft functions move into the existing runtime-change helper to retain
the 800-line cap. Independent source review approved the three-file patch
`7a2a689997bfc76185f426026def9024b0208886ac622edca53f495e9c119040`.
Configured-settings controls passed 27/27, including the actual roster update
before an unknown reply, foreign-props/changed-payload refusal, exact command
retry, and refresh-only retry. Existing runtime-change controls passed 9/9.
The original dialog suite passed 28/29 before its mock was corrected: real
drafts use an empty model while the old mocked outbound builder omitted the
real builder's normalization. The original empty-model assertion is retained;
the fixture now uses the existing real outbound builder. That fixture fix is
independently reviewed and its original suite passed 29/29 in 9.373 seconds.
The 27 + 9 + 29 = 65 applicable PASS come from separate recorded runs on
unchanged relevant source; they are not one combined E2E execution.

Fresh strict Host/ledger build and the full original Host test type graph
passed on unchanged `2fa1c2f0` inputs. The unchanged 60-second management E2E
failed at its project-default view assertion after 41.423 seconds: the project
publication contains the expected model, but the subsequent view is unavailable.
All fixture native PIDs were absent after cleanup. This is an open reproduced
failure, not a completed management or Desktop qualification. Diagnostic and
renderer collection attempts that exited before test verdicts remain incomplete.
No timeout, assertion, KDF, ownership fence, CI requirement, or ordinary Host
selection was relaxed. The governing scope is Stage 1 §0; historical narrower
scope statements below do not override it.

## Qualification continuation — 9 December 2026

### Consolidation over `1cfbb623` / `47f9b62e`

Incoming history includes main, the Host Edit funding completion merge, an actual
readiness FileHandle cleanup fix, a Runtime legacy-observation optimization, and
the same model-probe type-only import correction. Preserve that history and combine
both readiness sticky-loss repairs with the handle cleanup. The incoming Runtime
implementation now uses a no-hash final private/raw-state recheck: recomputing the
digest after closing callbacks could miss loss observed by reentrant public reads.
The actual history/Header/seed guard also follows each effectful qualification
callback. Successful Runtime reads therefore require four actual journal observations,
not the unsafe incoming two; the historical seed-KDF path previously used seven. Original Create
deadlines must establish performance separately. Production source review found no
remaining blocker. The 31 ported controls cover real Runtime and material boundaries,
physical post-callback loss, grant ABA/order/accessors, shared-owner isolation,
public reentry, token/prototype refusal and malformed D. Combined working-tree
execution passed **67/67**: 42 fingerprint (31.481 s), 12 Host origin (9.667 s),
five Host evidence (6.101 s) and eight Main cases (6.329 s). Fresh strict
ledger/Host builds passed in 1.569 / 9.135 s. Full Host test typing passed in
33.093 s with its original config and Go 600 MiB/1/50 scheduling after the
src/dist type-only import correction. Every stage completed with exit 0;
there were no failed, skipped or cancelled cases, forced cleanup signals,
source/support changes or compiled-output changes during test/type stages.
The scoped result is complete and qualified; it does not qualify original
Create/C10, full frontend, all Host tests, UI, or published-source E2E.

Evidence: `working-tree-runtime-readiness-1cfbb623-klp8eqbn`, result SHA-256
`95fa40487639e0215b6bd3fe5327996f93c8408e7906ca1794638e579cb679f3`,
runner `25f0372c35990ba1d1d69fe50b3bd56f812e3e0e327c519dbd624090dc112fae`,
inventory `bdc3fd541c568338efb01313ae50c6377124f7ecff0b27384fca30ebfc600b5f`,
working diff `90f9152b2894a1dc7c9284579766874b4c870d1f2fd562ebbbc1650e1b523cf8`.
Subsequent fast-forward integration of `47f9b62e` preserves the tested
production/test bytes, the three incoming frontend fixture corrections and
their documentation. Independent immutable-delta review found no blockers;
those frontend fixtures still require actual execution. The earlier seed-only
prototype and all 27 controls remain preserved in local commit `00a96dceb2` and
their evidence; its separate new seed API is superseded by the incoming Runtime
boundary. Earlier 27/57 receipts below do not qualify this combined candidate.

### Working candidate qualification over `01b0a68e`

Preserve the incoming protected readiness and bounded publication-decoding changes.
Independent review found two sticky-loss reentry defects: a callback could catch a
nested refusal, restore the owner, and let the outer observation succeed. Host's
nominal check and Main's retained assertion now check observed loss after every
effectful owner callback. Four focused opening/closing regressions require outer
and subsequent refusal, unchanged bytes and no extra KDF work. Independent source
review found no remaining blocker. Original deadlines, physical observations,
receipt formulas and cleanup are unchanged.

The combined working-tree run passed all **57 focused cases**, with no failed,
cancelled or skipped cases: fingerprints 33 (19.714 s), Host origin 12 (9.350 s),
Host evidence 5 (5.837 s), and Main 7 (6.888 s). Fresh strict ledger/Host builds
passed in 1.306 / 8.593 s. Full Host test typing completed in 36.273 s with 11
diagnostics for one src/dist private-brand mismatch in `management-model-probe`.
Its type-only `ModelProbePreparation` import now matches the existing built owner;
independent review found no blocker. No test body or production brand was changed.
The full typecheck must still be repeated after that correction. The completed
seven-stage run is **not qualified** because of its type failure; all source,
compiled-output and support manifests remained unchanged during the test/type
stages, and all owned process cleanup finished without forced signals. Evidence:
`working-tree-combined-readiness-01b0a68e-7cxo2o9s`. A prior helper preflight stopped
before any build/test because of an incorrect pnpm support-file path; it is recorded
as NOT RUN. Original published Create/C10 and complete E2E acceptance remain separate.

### Published Create failures and the historical selection-read plan

The Create hold-reason correction is published as `ddeb6fad`. Its new error-contract
regression passed 1/1 on that published source, but both original long Create cases
failed their unchanged allocation deadlines. In Create62 the first readiness callback
was 15956 ms late; the admitted-source replay was 5959 ms late. These failures remain
FAIL, not evidence that the reason correction solved launch latency.

The separate Create62 CPU diagnostic also failed the original case. Its overlapping
inclusive samples attribute 50.928% to `metadataCurrent` and 39.712% to material
`assertCurrent`; plain-data validation accounts for 0.642% nearest-repository-caller samples.
These percentages must not be added or assigned to a particular allocation interval.
The actual fixture is Claude with a KDF-marked historical receipt and **no**
`sourceIdentity`. A protected OpenCode-only optimization would not fix this path.

| Narrow change | Estimated changed LOC | Complexity / reliability / confidence, 1–10 |
| --- | --- | --- |
| Fence one historical seed-selection read with the existing private read mechanism | 40–70 production; 340–400 regression; 60–90 documentation | 5 / 8 / 8 |

Keep the material `stable()` body, Runtime `qualified()` callback, original KDF,
serialized grant order, markerless algorithm, protected candidate tuple and all
asynchronous preparation/settlement unchanged. Check every distinct outer/seed owner
before and after the fixed synchronous digest; deduplicate only identical callback
objects. Close the opaque read before calling owners again, then recheck private
sticky/raw state. Compare the complete caller grant and its JSON order separately
so a caller mismatch cannot poison an unrelated genuine seed. A malformed receipt
still refuses; the closing owner checks now finish before receipt-digest comparison,
so failure-path callback counts/error precedence are not claimed to be unchanged.

The same-owner material path is expected to use four metadata callbacks instead
of six; `qualified()` retains its separate fifth callback. This is a structural
count, not a measured speedup. Acceptance requires real KDF/receipt/Header negatives,
effectful Runtime qualification and public reentry controls, fresh strict builds,
the original Create62 and admitted replay with their existing deadlines, and
independent review. No performance PASS is established yet.

The implemented seed-only change received two independent source reviews. Review
also caught a caller-grant change that a closing callback could restore; pure
full-value/order checks now bracket the digest itself as well as the final return.
On the four-file working tree over `5d9f11de`, all **27 new regressions passed**
in 17.956 s, with zero failures, cancellations or skips. This includes the real
historical KDF Runtime path, effectful qualification, physical Header/receipt loss,
independent owners, raw aliases, public reentry, private brands and malformed D.
The counter assertion confirms five Runtime metadata checks while preserving D.
Fresh strict ledger/Host builds passed in 1.305 / 8.613 s. Full Host test typing
then received SIGKILL after 25.118 s with an empty diagnostic log; therefore the
four-stage wrapper remains INCOMPLETE. All execution inputs and compiled output
were unchanged across the test/type stages; final process censuses were empty,
with no forced cleanup. Evidence: `working-tree-legacy-seed-fence-5d9f11de-6y9qn47j`.
Original Create/C10 and complete published-source acceptance are still separate.

On clean `6a37c848`, fresh strict ledger/Host builds passed with complete 216/1462
output files; actual Electron SQLite ABI initialization also passed. Full Host test
typing passed in 34.033 s with the original config and Go 600 MiB/1/50 scheduling.
The separate full root type project received SIGKILL in 70.577 s with no diagnostic;
its unchanged wrapper stopped, so Desktop E2E and Host-script type scopes did not run.
The original Team UI run reached Vite's 4739 transformed modules and then received
SIGKILL before Electron/CDP. Its original verifier refused; no UI control or PNG
proof exists. All completed before/after manifests match and owned cleanup is empty.
The signal's cause is not established. Incoming `5d9f11de` strengthens only the
Gateway queue-threshold fixture; its author-reported tests are not fresh results here.

Evidence: `published-create-ddeb6fad-1xxchpzk`,
`create62-cpu-ddeb6fad-hkf9ygkc`, `qualification-6a37c848-team-prereqs-6bny_g8z`,
`host-test-types-600m-6a37c848-xxoo3i3e`, `published-types-6a37c848-fmts_o_l`,
and `desktop-team-6a37c848-00xx35c4`. Earlier results below retain their own source
identity. Cancelled, skipped and queued CI do not qualify the current source.

### Published f8 C10 result and the Create recovery error contract

The original plain C10 pair passed **2/2** on clean published `f8f1a867`:
29144.287 ms / 26178.881 ms under the unchanged 30000 ms case watchdogs.
Full source/dist/HEAD manifests matched the fresh strict build before and after;
there were no failures, cancellations, skips, profiler or added observer.

The original Create62 on that same source failed later than earlier runs. Both
successful Runtime opening writes and both fixture readiness callbacks preceded
their captured deadlines (readiness margins 2593 / 8055 ms). The original
allocation wait, exact `[C,C]` assertion and repeated fresh Start completed.
Old Create correctly refused, but `RuntimeOwner.assertMemberReleased` exposed
`RuntimeOwnerError('hold')` without the expected Create reason. Final opens,
immutable B bytes and registry-count assertions after that rejection were not
reached. No failure-path allocation snapshot was emitted because allocation passed.

The correction wraps only the existing `assertRosterEditable` call inside
`readCreatedLaunchAdmission`: typed Runtime `hold` becomes the existing
`TeamLaunchError('hold', 'creation-launch-unresolved')`; every other error is
rethrown unchanged. Original capture/observation/member selection and admitted
replay remain outside the catch. All custody checks and original deadlines remain.
Estimated scope: 9–12 production LOC and 45–55 regression LOC; complexity 3,
reliability 9, confidence 9 (1–10). Two independent reviews accepted the narrow
mapping. Independent review caught a missing source-port option in the initial
new fixture; its failed execution and separate owned cleanup are retained.

On the corrected two-file working snapshot (diff SHA-256
`b0fbabe51e38dae794fb62f1a948a72e876ee64f08ea6f9775d80d308b23993f`), fresh
strict ledger/Host build, full Host test typing, the new error-identity table,
existing custody-debt and foreign-owner cases, scoped fast lint and source-size
guard passed. Lint retains one pre-existing unsafe-finally warning. The additional
original admitted-source replay failed its unchanged allocation assertion:
first-member readiness was 4355 ms late (factory 4026 ms / provider 3682 ms late).
Its CPU/phase cause is not established. The helper stopped there, so the corrected
Create62 had not run in that invocation. Do not convert these scoped results into
an original-flow or complete Host PASS. Incoming `fef05b44` changes require their
own combined-source execution; they are not an inferred latency remedy.

The clean-f8 actual TeamUI run completed Host prebuild, then Vite SSR received
SIGKILL in 28.764 s, before renderer readiness. Original verifier refused; no PNG
or user-control proof exists. Source/dist and owned cleanup were verified. The
separate missing Node prerequisite is repaired through unchanged `stage-node.ts`
under existing outer transport: locked official archive SHA-256
`6e1db87ef58b8819e5d5402eff1536491b18edd8eb7bee5ef7897876e88dc5ff`, Node 24.21.0
and binary SHA-256 `7fde7b8afa198da66257f42ee2001d874c7355631e6d1579a5fb5ef1f246df4c`
verified. The closed app environment, original runtime pin and startup budget
were unchanged. Fresh actual UI and resource attribution remain outstanding.

Evidence: `c10-plain-f8f1a867-stl3l78p`,
`host-create62-plain-f8f1a867-b2cadfjh`,
`create-recovery-fix-f8f1a867-{ux01qcic,dif1nw1m}`,
`create-fix-fast-gates-y25m5mr9`, `desktop-team-f8f1a867-9fbm7utn`, and
`stage-node-f8f1a867-1cb1eajt`. Each keeps its actual source/fixture snapshot and
distinct PASS/FAIL/INCOMPLETE outcome. PR #982 stays unmerged; release and default
activation remain outside this continuation.

### Current checkpoint: Gateway, Stop and complete type-scope accounting

The `fa4bbae1` Gateway cohort has 201 applicable functional PASS: 200 existing
cases and the corrected public-boundary composed fixture (Git blob
`a72f7ff8d06b05539763a028e84b1b099fc24ee7`). Its recovered original-config run
passed 1/1 in 11.79 s (1.486 s case body), with Node26 and actual Host Node24,
one worker, unchanged 15 s timeout and no added memory flags. The earlier
killed batch and killed public-fixture attempt remain incomplete; they are not
additional successful executions. The composed case proves ordinary legacy
key refusal, explicit same-key re-entry, KDF migration with retained accounting,
byte-identical owned OpenCode artifact reuse and cold-owner recovery.

On frozen `fa4bbae1`, the other original regression cohort passed 302/302:
289 Vitest and 13 Node candidate-closure cases, zero failures/skips/cancellations.
It covers retained source/owner fences, Windows proof lifetime, captured OAuth,
account privacy, renderer account selection and packaging target filtering.
The old 44-case Stop boundary result does not qualify the incoming `59cc68ef`
change. That exact source has now passed its three affected suites 46 + 26 + 19
= **91/91**, plus **48/48** default Host selection/profile-seed cases. These
original sequential runners retain their configurations and assertions; full
before/after tracked/untracked source and Host/ledger dist manifests match.

| `59cc68ef` working snapshot gate | Result |
| --- | --- |
| Fresh strict ledger and Host builds, Node24 | PASS, 2.043 s / 10.047 s, complete 216 ledger and 1456 Host output files, no missing/extra. |
| Original root `tsconfig.json`, Node26 | INCOMPLETE: SIGKILL, raw exit -9, 38.279 s, empty compiler log. No TypeScript diagnostic was produced; the cause of the signal is not established. |
| All eight root auxiliary type projects | PASS. |
| Original legacy-Host script type project | PASS. |
| Full original Host test type project, Node24 | PASS, 36.070 s. |
| Original MCP source and test type projects | PASS. |

This is 12/13 completed type scopes, not a passing workspace typecheck. Every
compiler used its original project/include/strictness options; scheduling flags
`--checkers 1 --singleThreaded` were applied to each invocation separately with
Go 1 GiB / GOMAXPROCS=1 / GOGC=50. A preceding unmodified compound
`pnpm typecheck:workspace` command exited 137 in its default Host prebuild;
that command was not made green by the later direct scope results. Source
remained unchanged across the strict scope run, and the fresh compiled closure
remained unchanged throughout all type checks. The snapshots contain the
explicitly recorded uncommitted resource/Gateway/doc portion, not a claimed
clean published candidate.

The next Create62 original run retains all existing assertions and deadlines.
Its narrow diagnostic addition records the already-returned Start projection
and performs one raw read of the exact new C Launch journal only after the
original allocation wait fails. Diagnostic read/emission errors do not replace
the original wait error; cleanup still runs. This identifies the durable
attempt state that earlier cleanup discarded and does not introduce a new
Runtime observer, guard, poll, timer or production behavior.

Evidence: `gateway-fa4b-*`, `root-regression-fa4b-*`,
`root-stop-selection-59cc-*`, `workspace-types-59cc-*`, and
`strict-workspace-59cc-3tpm_y_u/{report.json,*-full-manifest.json.gz}`.
The shared branch subsequently advanced to `7900f5c7`; its bounded Host
observation, shared GitHub sign-in and node-gyp integration received independent
source review with zero blockers. Their new execution scopes are qualified
separately; commit-message validation claims are not this continuation's PASS. The actual Desktop journey, C10 pair, interrupted
Create62 and the full root type gate remain open. Queued/cancelled CI and an
outdated unresolved CodeQL thread are not successful validation results.

#### Accepted incoming snapshot `7900f5c7`: dependency alignment and affected types

The original Node26 frozen installer passed in 24.059 s with its supported
`--child-concurrency=1`, `node-ci` profile and Electron download skip. The exact
installed node-gyp patch hash is
`b528720b507354e453b487ecab8a18269939feee87fc5d7980948cd79d70f95e`;
its installed `lib/install.js` was compared with upstream plus that patch.
Lock/source and all three unique native SQLite binary hashes stayed unchanged.

Fresh strict Node24 ledger/Host builds passed (2.002 / 10.011 s), with complete
216 / 1456 outputs. Four of five affected type scopes passed: full Host tests
(including the incoming observation cases and the failure-only Create62
addition), Desktop E2E scripts, native-tar fixtures, and the exact new Gateway
fixture. The Gateway scope extends the original strict root config and retains
all six original ambient declarations, with no compiler-options overrides; it
is not a replacement for the incomplete full root typecheck. PR Monitor's
original type project received SIGKILL (raw -9) after 32.367 s with an empty
compiler log; no retry or changed type scope was substituted for it.

Full manifests match across these executions, including the nine explicitly
recorded dirty paths. Generated output remained complete and unchanged during
typing. Native-tar runtime tests and actual Desktop were not run in this window.
Evidence: `qualification-7900-deps-types-0q77_7in/combined-summary.json` and its
full compressed manifests, original command logs and scoped config.

The subsequent `6cebd50a` integration adds PR Monitor's natural Electron
retirement/CDP-close qualification. Its six-file source review found no blocker;
the RootTeamUI CDP transport and existing process-ledger methods are unchanged.
The incoming commit's 22 regression claims are not relabelled as executions by
this continuation. The nine-file fix portion is published on that preserved
integration; actual Desktop capture must use its exact published source.

### Earlier checkpoint: retained V2 binding and actual Desktop startup


The shared branch advanced through the incoming main/PR #1340 integrations and
the reviewed `79ee25a1` retained V2 member-binding correction. Those incoming
changes are preserved; this continuation did not merge #982 into main.

| Exact source and scope | Observed result |
| --- | --- |
| `d7fd71d1` clean ledger → Host strict build | PASS, complete 108 ledger / 727 Host JS/declaration pairs, no missing or extra output. |
| `d7fd71d1` V1 coordination and protected extension roots | 22/22 PASS, no failures, cancellations or skips; full manifests unchanged. |
| `d7fd71d1` original actual Team UI | INCOMPLETE, original driver exit 1 after 33.960 s. Original Host prebuild exited 137 before Vite/Electron/CDP; no user-control proof or screenshot. The 180 s startup budget was not exhausted. Original verifier refused the incomplete receipt; cleanup remaining census is empty. |
| `79ee25a1` fresh clean ledger → Host strict build | PASS, 14.452 s; complete 108 ledger / 728 Host JS/declaration pairs, no missing or extra output. |
| `79ee25a1` original ordinary + embedded checkpoint tests | 41/41 PASS, 68.296 s, zero failures/cancellations/skips. |
| `79ee25a1` root embedded-member tests | 9/9 PASS, 23.629 s, Node 26.12.1 / one worker with actual Host Node 24.21.0. |

Each execution records its own full before/after source, HEAD and generated-output
manifest. The successful strict builds use pinned Node 24.21.0, Go memory limit
1 GiB, GOMAXPROCS=1, GOGC=50 and the compiler scheduling arguments
`--checkers 1 --singleThreaded`; strictness, project options and emission remain
unchanged. The actual Desktop attempt used the existing original 4096 profile,
which did not yet pass those compiler limits into its earlier Host prebuild.
Exit 137 alone does not establish a product or compiler defect.

Electron 44.10.1 prerequisites and controller/MCP builds passed. A local Node26 /
undici proxy mismatch first blocked native headers download. Unmodified node-gyp
under Node24 then verified the exact official 44.10.1 headers in its standard
cache, and the original Node26 Electron ABI rebuild succeeded. No dependency,
TLS, runtime version or source patch was used for that transport preparation.

The retained V2 correction received two independent source reviews without a
confirmed blocker. Its fresh private selection uses the existing bounded KDF;
markerless comparisons require a nominal original restore; closing capture
projects the issued marker without new crypto or owner authority. The executed
negative cases include malformed/plain-legacy markers, original loss during KDF,
exact consuming requests, immutable custody and sealed closing. Added preclaim
work is not a timing fix: original Create62 and C10 remain unqualified.

Evidence: `fresh-host-strict-d7fd71d1-*`, `host-v1-extensions-d7fd71d1-*`,
`desktop-team-d7fd71d1-g_0yoewi` (original logs, receipts and full manifests),
`fresh-host-strict-79ee25a1-*`, `host-checkpoint-79ee25a1-*`, and
`root-embedded-member-79ee25a1-*`. Remote CI cancelled predecessor runs when the
shared branch advanced; no cancelled/queued result is counted as PASS.

#### Narrow implementation plan following the observed failures

| Work | Estimated changed LOC | Complexity / reliability / confidence, 1–10 | Acceptance |
| --- | --- | --- | --- |
| Bound the existing explicit 4096 Team UI TEST compiler startup | 75 existing code/workflow + 90–140 tests | 4 / 9 / 8 | Validate fixed Go limits and checker scheduling before the original Host build; record only closed resource values; retain Node/source/capture, source maps and every original deadline/assertion. Other modes and normal dev remain unchanged. Independent review, focused contract/VM tests, then fresh published-source actual UI and original verifier are required. |
| Compose ordinary Gateway legacy-artifact recovery | 150–250 test LOC plus a short existing-doc note | 5 / 8 / 8 | Real store/credential/connector/runtime owners; ordinary legacy credential refusal before explicit same-key re-entry; source KDF migration with accounting preservation; exact owned artifact reuse without deletion and cold feature/vault/connector reuse. Only OS secure-storage and HTTP boundaries may be fixtures. No production migration change is justified before a concrete defect. |

The resource correction passed eight focused configuration/original-main VM
cases, strict legacy-Host script types, scoped fast lint and the unchanged source
size gate on the recorded `79ee25a1` working diff. Independent review found no
blocker. Its original actual UI journey still requires clean publication, fresh
capture and the original verifier; no Desktop PASS is inferred from these gates.

Incoming `fa4bbae1` restores exact legacy artifact comparison. An earlier draft
planned mandatory unbind/retirement after re-entry; it was never executed and
is superseded by the intended compatible reuse path. Ordinary legacy credentials
still require explicit re-entry; managed GetTok legacy reads use only their
dedicated secure vault with valid managed ownership. New fingerprints remain
KDF-based, present malformed descriptors fail closed, and unchanged original
artifact markers are not rewritten. Gateway and Windows/OAuth/account-privacy
subsets received independent source review without a confirmed blocker; the
incoming commit's stated test counts are not claimed as this continuation's
execution evidence. The composed test covers ordinary user-supplied Gateway,
not managed GetTok or actual native Stop. Existing retirement checks remain a
separate contract; an asynchronous unbind acknowledgement never proves cleanup.

### Earlier checkpoint: fresh strict output, remaining failures

Latest continuation after the `fabf4257` publication:

- Fresh strict ledger → Host build on clean `fabf4257`: PASS, 216 ledger and
  1454 Host JS/declaration outputs, no missing/extra outputs, full source hashes
  unchanged. Evidence: `fresh-host-strict-fabf4257-result.json` and full manifests.
- One plain original C10 run on that same complete closure: **0 PASS / 2 CANCELLED**,
  zero failures/skips. `revoke=false` took 32182.135 ms and `revoke=true` 31010.164 ms
  under the unchanged 30000 ms watchdog. No profiler, observer, timeout change or
  automatic retry. Evidence: `c10-plain-fabf4257-n7u6kngm/result.json` and raw log.
- One Create case62 run with the reviewed test-only durable-write observer:
  **FAIL**, 325.433 s wall, zero skips/cancellations. At the original helper timeout,
  both provider events and successful matching Runtime opening-write observations
  were empty. No timely/late claim conclusion follows from absent timestamps.
  Original deadlines, all assertions and source/dist hashes were unchanged. Child
  CPU accounting was 284.106 s user + 39.387 s system; this does not identify the
  source of the delay. Session collection resumed after a user interruption;
  the original process was not restarted. Evidence:
  `host-create62-claim-observer-fabf4257-{result,observations,interruption-note}.json`.
- The Create run reached current C probe, fresh roster/capture and returned original
  start/deadline assertions. Exact `[C,C]`, Start replay, old partial-Create refusal,
  final two opens, unchanged B bytes and final registry checks were not reached.
  Cleanup removed the TEST fixture; final attempt/rejection details were not saved.
  No production correction or weaker helper assertion is justified by this run.
- Scoped strict typechecking of the whole changed Create test and its imports
  passed under a temporary config extending the unchanged original test config,
  with no compiler-option overrides. Scoped fast lint had zero errors and one
  pre-existing warning. The temporary config was removed. This does not replace
  the still-unqualified complete Host test/root type gates.
- Incoming `d74b5baa` / `4e1fc561` / `10865648` were independently reviewed:
  zero blocking findings in physical Stop cleanup acknowledgement, protected MCP
  intent replay/lifetime, and disposable opaque V1 coordination bindings. These
  source changes require a new strict build and original focused/actual E2E gates;
  earlier `fabf4257` execution is not relabelled as qualification of the new head.

These results qualify only their recorded source and fixture snapshots. The
measured `6d090fe3` runs retain an explicit working-diff hash and match the fresh
strict `8207233` Host/ledger output. They do not qualify a later combined head.

After the incoming `d8081e0c` merge of `44b75f59` main, the two corrected root
fixtures were rerun: 48/48 PASS on Node 26.12.1 with real Host Node 24.21.0.
Scoped fast lint returned zero errors and one unchanged `no-unsafe-finally`
warning. Frozen dependency installation passed the original supply-chain checks;
offline installation had first refused missing registry policy metadata. Evidence:
`test-patch-gates-d808-result.json` and `dependencies-d808-frozen-online.log`.
The merge changes ledger atomic publication; its previous compiled output must
be rebuilt before qualifying runtime/atomic behavior on this combined source.

| Gate | Current observed result |
| --- | --- |
| Fresh strict Host build on `8207233` | PASS, including ledger prebuild. Full source/output manifests cover 108 ledger and 727 Host source modules, with matching JS and declaration outputs and no missing/extra closure files. |
| Complete root types on `8207233` | UNQUALIFIED: SIGKILL (shell exit 137; runner signal -9), with no TypeScript diagnostics. A successful Host build does not replace this gate. |
| Corrected fallback/profile-seed fixtures on `6d090fe3` plus recorded fixture diff | 48/48 PASS in two root Vitest files, root Node 26.12.1 with actual supported Host Node 24.21.0. The preceding 47 PASS / 1 FAIL is preserved; this is the corrected focused run, not a full Host or Desktop result. |
| Measured interrupted Create B → fresh Launch C | FAIL, 332.765 s test body, zero skips/cancellations. First member: `createProvider` +7132 ms, fixture factory open +7518 ms, readiness +7899 ms relative to its original deadline. Second member: -742 / -368 / -362 ms respectively. The strict original deadline assertion remains intact. |
| Original C10 | Still unqualified under its unchanged 30000 ms watchdog. On fresh strict `8207233` output, the complete CPU-profiled case was CANCELLED; the separate profiled producer reached its intended crash boundary with exit 86 in 29.664 s. Neither is a plain complete-case PASS. |
| Actual Desktop | INCOMPLETE after the `8eda56c6` resource correction. A fresh combined build and the original Desktop/native receipts remain required; focused harness checks do not close this gate. |

The measured Create fixture does not observe the durable Runtime claim timestamp;
its factory does not invoke `context.canAllocate`, and no native process allocation
was observed. Business assertions after the strict allocation helper were not
reached. The callback timestamps do not establish the claim/native-allocation
boundary or prove its cause. C10 profiles likewise contain multi-second sampling
gaps; they do not establish a removable pure-computation bottleneck. No deadline,
physical-authority check or KDF was weakened, and no performance fix is claimed.

Local evidence: `fresh-host-strict-8207233-result.json` and its full before/after
manifests; `full-root-types-8207233-result.json`;
`host-selection-fixture-gates-6d090fe3-result.json` and its Vitest log;
`host-create62-measured-6d090fe3-{result,timings}.json`
and its TAP log; `c10-cpu-82072331-G2VtXt` and
`c10-producer-cpu-82072331-83a4p51n`. Earlier cohorts below retain their own original
scope and are not summed or relabelled as current combined-source qualification.

### Earlier scoped continuation

The recovered branch was `e840727ea811419e0f64fe86b10f11089b45c764`.
Stop correction `4449cfd74d3f0fbae1d851f1f2297899b081e8ce` is published to the
same PR branch. The Git Data publication was verified against the locally tested
tree `7db2a4e95afb244041012c7601a072c42664e7e7`; it changes commit metadata,
not the tested files. No force update or main merge was performed.

The retained-source/conversation continuation is published as
`114fc3f94434f3efab3c12147ddd32cebaf0ebd7`, exact tree
`affcfca7009ebc13063bdb3fa8abdb5a634c2871`. Readiness/staging and the causal
Create waits are published as `6f03b83f66caaa2383e05741333ca1693dc0010f`, exact
tree `938f5dc4628b9fac845d8a164954d64a31899115`.

### Confirmed defects and preserved contracts

- Aggregate Stop previously retired the primary owner before its final launch
  publication clear. The narrow retired-run continuation requires the captured
  owner to remain current after joined Stop and rollback. The physical store
  still compares `expectedRunId`, including inside queued work. A rollback-created
  synthetic owner is retired only after its own confirmed cleanup and only if
  the captured object remains current; an intervening replacement is preserved.
- Retained source digest checks must use the same owner callback that prepared
  their nominal proof. Five original-reader callsites and their shared helper
  retain that callback. Multiple valid prepared versions remain valid through
  their respective original carriers; a legacy lookup with no owner proof does
  not select an arbitrary version. Markerless compatibility is unchanged.
- Conversation metadata and message pages describe the same retained signed
  marker. Their revision now follows that marker rather than Runtime file stat
  changes caused by Stop or other lifecycle writes. Metadata does not read the
  derived conversation body. A missing required original record, an invalid
  marker or revoked original authority still refuses the read. A legitimately
  empty conversation without retained activity remains readable.
- TEST fixtures retain one actual fingerprint Header owner for fresh and cold
  capture. Initial descriptors remain without a Launch until explicit
  `{initial: true}` capture. Retained-read negative scenarios prepare that real
  initial Launch before testing custody loss; ordinary metadata reads do not
  synthesize one. Runtime-release observations follow the actual owner boundary.
- Semantic cold-probe and Codex-accounting tests use controlled clocks for their
  original leases. The probe lease remains 10 seconds; Codex fresh Restart keeps
  its original 1-second native budget and 10-second test watchdog. Separate
  exact-cutoff assertions require refusal without additional native allocation.
  These tests do not claim wall-clock performance qualification.
- The authority observer retains exact namespace/state/control checks and the
  bounded number of full censuses. It no longer requires equal census counts
  across separate calls when an unrelated ancestor-directory change legitimately
  requires another full scan. Sticky-denial and mutation cases remain intact.
- Desktop already emits the supported `opendesign-go` preset. Host's closed
  readiness-policy enum now admits that same exact value. Unknown presets still
  fail; source, URL, key, owner and private-network checks are unchanged. The
  ordinary remote probe remains separate from local coordination and metadata.
- The staging test's escaped slash is corrected. Its successful native SDK
  fixture now declares the actual installed dependency rather than simultaneously
  listing that dependency as missing. The contradictory combination remains a
  separate negative case; production staging is unchanged.
- Create/Start tests wait for the actual two original allocations instead of
  one event-loop tick after admission. The existing helper verifies each actual
  readiness timestamp against its own unchanged 30-second deadline. Start's
  direct JSON summary is checked before projecting those member IDs/deadlines;
  exact executable, replay, registry and prior-publication assertions remain.
- The original Linux `team-ui` startup on clean `6f03b83f` failed in Vite with a
  V8 heap-limit error around 2037 MB, before Electron or the captured Host opened.
  The closed fixture intentionally does not inherit ambient `NODE_OPTIONS`.
  The reviewed resource correction admits only `team-ui` into the existing
  explicit 4096 MiB emulated TEST profile. Linux x64, both admission flags,
  exactly one selector and the exact Node option remain mandatory. Source maps,
  the ordinary dev path and the original 180-second startup deadline stay intact.
  Similar mode strings, extra Node flags and native modes remain refused. This
  resource correction does not by itself qualify the original Desktop journey.

### Executed evidence and remaining qualification

The first four-suite Host baseline on the recovered source reported 142 PASS,
16 FAIL and 2 timeout cancellations out of 160 cases, with zero skips. These
failures are being repaired by cause and requalified; that baseline is not PASS.

| Cohort | Observed result and scope |
| --- | --- |
| Stop before correction | Two original aggregate Stop failures reproduced. |
| Stop after correction | 355/355 safe service E2E; 126/126 aggregate, boundary and physical-store cases. Independent review found and then verified the synthetic-owner edge. |
| OAuth and retained-account security cohort | 260/260 PASS in nine files, including original durable cleanup. |
| Conversation and authority cohort | 22/22 PASS across Host conversation, activity and cursor/authority cases. Metadata reads no derived body; revision survives Stop and cold read. |
| Retained source and legacy readers | Final scoped source cohort 11/11 PASS; five additional legacy/cold-original cases PASS, including the two later lookup/snapshot corrections. |
| Protected Create and initial saved reads | Protected Create 19/19 PASS. The five corrected initial-capture/saved-read cases pass 5/5 with the original retained-read refusal assertions. |
| Long causal Create waits on `6f03b83f` | Published-source/preflight/launch case PASS in 174.32 s. Interrupted B to explicit fresh C FAIL in 271.25 s: an observed allocation readiness timestamp exceeded its original 30-second deadline. Two cases, one PASS/one FAIL, zero skips or cancellations. |
| Runtime remainder | Five PASS: authority census, unselected templates, cold probe replay/expiry, Codex accounting and the paired exact 1000 ms Host cutoff. C10 was cancelled by its unchanged 30000 ms watchdog. |
| Readiness and staging correction | 42/42 PASS: one new actual-source preset case, 16 currentness cases, three staging cases and 22 Desktop preset/domain cases. The previous schema refusal was reproduced first. |
| Types after readiness/staging correction | Strict Host build, complete Host test types and both formerly failing Desktop-E2E/Host-script configurations PASS. The other seven auxiliary configurations and MCP source/test types also completed successfully in their recorded earlier pass. |
| Desktop harness prerequisites | 804 PASS, one skipped, zero failed. This is not an actual Desktop journey. |
| Explicit Team UI 4096 MiB profile | Five original admission/fixture/normalizer/ordinary-dev cases PASS, zero skips. Original strict Host-script types, scoped lint and source-size guard PASS. Independent diff review found no blocking issue. Actual Desktop retry is still required. |
| Whole Desktop typecheck | The full unchanged root project remains unqualified. One-checker/single-thread runs also received SIGKILL: 45.311 s with a 3 GiB Go soft budget; 341.964 s with 1 GiB and GC diagnostics. The latter retained about 2926 MB of live objects and reached 3.081 GiB RSS. Neither run produced TypeScript diagnostics. The external kill cause is not established. |

These are separate runs, not a summed count of unique tests or one clean full
Host run. The later broad three-file run reported 65 PASS / 7 FAIL / zero
cancellations out of 72 cases. Five initial-setup failures were then closed by
their focused 5/5 run. The two causal Create waits have types and independent
review; their dedicated execution now exposes the remaining fresh-C deadline
failure above. The earlier one-tick race is corrected, but this does not close
the actual readiness/deadline requirement. No deadline was extended. The isolated original-receipt
case subsequently passed all three Claude/OpenCode/OpenCode-worktree variants
within their original allocation deadlines (146.20 s total). Its earlier
deadline failure remains recorded, not reclassified as a product defect.

C10 received one additional passive diagnostic run, also cancelled rather than
qualified. The cold retained preparation took 11.815 s versus 4.523 s in its
producer, with the same six KDF calls in each phase. Repeated original validation
accounted for substantially more calls in the cold path. A duplicate preparation
flight or missing nominal cache was not found. Actual native opening completed;
Stop and dispose took 12 ms and 25 ms. The overall watchdog was exhausted during
preparation, not cleanup. No deadline, KDF, owner boundary or guard was weakened;
an unmeasured micro-optimization is not claimed as its repair.

Source-size, scoped lint and provisioning/runtime-artifact guards pass in their
recorded scopes. Existing caps, required checks and negative assertions remain.

Actual Electron 44.10.1 can open a window on the isolated authenticated Linux TEST
display. The runtime package, Node, Corepack and pnpm inputs are pinned. This
environment check is not evidence that the original Team, management, lifecycle
or native provider journeys have passed. They require clean published inputs and
their existing proof receipts. Standard V2 preparation on `114fc3f9` completed
with READY, exact archive/manifest hashes and Node 24.21.0 after the earlier
download failure. Its receipt explicitly keeps productQualified false. Desktop
pins were also captured on that head. The later source/build changes require new
captures; old READY inputs are not relabelled as proof of a newer commit.

The first actual `team-ui` receipt on clean `6f03b83f` remains INCOMPLETE: all
2641 captured source hashes match before/after, the separately pinned Host CLI
also matches, and captured process-group cleanup reports no remaining members.
The source list does not pin the complete compiled Host/ledger trees. Its local
driver also omitted the workflow's original `TMPDIR=$RUNNER_TEMP`; correcting
that environment is required before the next run, independently of the V8 heap
failure. The failed receipt is not moved or relabelled as valid acceptance.

At the last observation, `6f03b83f` has 24 pending and 13 queued workflows.
The preceding `114fc3f9` had two successful workflows (native tar compatibility
and a Windows backfill diagnostic). Pending/queued workflows and that diagnostic
are not evidence of full
Windows/native/Desktop acceptance. CodeQL #628 remains
open: the available diagnostic artifact is partial, and child #1340 has diverged
code and unresolved review work. Do not infer complete security qualification or
merge that child wholesale from its existence. Continue the original remaining
gates without loosening source pins, deadlines, cleanup or negative assertions.

## Recovered input

- PR head: `8e9703408243f1c25542636f5a22416431e64ecb`.
- Recovered worktree: `pr982-fresh-profile-identity`, on the same head.
- The recovered delta includes the existing Family C reconciliation and eight
  staged integration files from main. Neither group is discarded.
- The last original full Host build was build15. Changes after it require fresh
  qualification; previous test results do not qualify this source.
- The previous 50 review passes used baseline `59c8aeb0`. They are useful review
  coverage, not acceptance of the recovered implementation.

## Scope and completion plan

Preserve existing Desktop behavior for Claude Code, Codex, OpenCode V1 and V2,
including launch, messaging, tasks, review, settings, recovery and scoped Stop.
Use the current owners and contracts. Stage 2, release and default activation
remain outside the task, as recorded in the controlling migration README.

| Work                                                          | Estimated additional delta                               | Complexity / reliability / confidence (1–10) |
| ------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| Repair initial launch, Skip and sequential member preparation | 50–200 production lines, focused regression additions    | 7 / 8 / 8                                    |
| Repair confirmed Desktop and PR Monitor regressions           | 20–150 production/harness lines                          | 5 / 8 / 7                                    |
| Admit the measured Team UI heap need in the existing TEST profile | Four changed lines across the helper and its original tests; no new profile or timeout | 2 / 9 / 9 |
| Review current source and preserve negative cases             | No speculative production changes                        | 7 / 8 / 7                                    |
| Qualify the combined source locally and in existing CI        | Existing builds, types, guards and original E2E journeys | 8 / 8 / 7                                    |
| Publish reviewed fixes to the existing PR branch              | One PR, normal non-force update                          | 3 / 9 / 9                                    |

Estimates cover this continuation, not the much larger recovered delta. A concrete
remaining defect can change them; a review count alone cannot establish safety.

## Evidence rules

Each meaningful failure is diagnosed on its actual source and artifact. Preserve
the original assertions, operation deadlines, source identities and cleanup debt.
Use only TEST projects and fixture credentials. An emission-only build allows
runtime diagnosis but does not satisfy type checking or the production build gate.

Parallel review covers runtime lifecycle, source/management settlement, frontend
parity and delivery evidence. Record concrete findings and verification; do not
count repeated status polls or stale successful runs as new review passes.

Final acceptance requires current successful checks for the published source.
Queued, cancelled, skipped and incomplete checks remain distinct from PASS.

## Initial launch and selected preparation correction

The current full Host run exposed two separate failures. A stable launch guard
hashed `observedAtMs`, so the next observation could reject an unchanged launch.
Exclude only that observation clock; retain every launch, roster, admission and
member/attempt field in the comparison.

Family C intentionally leaves a cold unselected initial descriptor without a
Launch. The original aggregate-start controls still need a real scope before
their first native open. Use a strict `{initial: true}` variant of the existing
`team.launch.capture` operation, alongside the unchanged `rosterCommandId` path.
The existing selected inventory owner prepares the original Team members and
publishes the same initial launch scope. Capture and recheck the actual owner,
grant epoch and roster around the await; retain original Runtime custody checks.
There is no additional RPC, owner, store, native allocation or deadline renewal.
The original capture command ID is included in the first durable definition and
its fingerprint, using that same Launch record. Repeat preparation with the exact
original command and payload reads the actual existing initial launch and never
selects a saved replacement capture. Both directions of changed-variant command
reuse conflict. Ordinary read remains metadata-only and ordinary Start retains
its exact launch ID/revision contract.

The corresponding existing initial-launch tests explicitly prepare that source;
all original Start, negative-source, replay and allocation assertions remain.
Current-control tests prepare first, then revoke the real TEST owner's grant.
Protected profile assertions observe the actual preparation result and compare
both its digest and companion before the provider factory.

Aggregate Start must also retain failed unconfigured and skipped roster members
without invoking a provider/profile callback for a missing selection. The existing
member-opening owner checks current control authority and its original Start
guards before returning that no-allocation result. Real selected openings keep
their existing preparation, authority, admission and deadline checks. Tests wait
for the original owner's actual preparation completion before checking allocation
and custody; accepted pending Start remains asynchronous, with no new timeout or
clock reset. Fresh builds, scoped tests and independent review remain required
before this correction is qualified.

## Continuation checkpoint: qualification remains incomplete

The recovered source and main `ece8522d7768e25fcc68de63dbb96ccba68c28f6`
are being published together on the existing PR. Keep the PR open and unmerged.
This checkpoint preserves the recovered implementation; it is not an acceptance
record or a claim that the remaining native/Desktop gates passed.

- The complete strict Host build passed through local build27, with Host source
  SHA-256 `5470c6c17f81080cd4bc519b388b194e571dab5f47f792586de7c1a72a8dfffa`
  and output `11000cf4461caa1eb42a7af9ef6de76b08e4f26f30cd0736f1c7411a19e307ba`.
  Later source includes the atomic capture marker, no-allocation Start correction,
  private comparison corrections and bounded MCP artifact revalidation.
- Several subsequent strict build and full Host test-type attempts were initially
  terminated by SIGKILL/exit137 without TypeScript diagnostics. Compiler memory
  settings and invocation overhead were reduced without changing the checked-in
  project or its strictness; those interrupted attempts remain failures to complete.
- The earlier full Host composition run recorded 51 passing and 42 failing cases
  out of 93. Subsequent focused fixes and tests do not rewrite that result or
  establish a new full-suite pass.
- Focused tests on official build26 passed input overflow (ordinary/cross-Team),
  current read-grant revocation, pending-open disposal and failed-start stderr.
  Its two live Add cases and missing-profile cold recovery were still failing.
- The supported Node24 recovery cohort on official build27 passed seven of eight:
  all three historical markerless readiness cases, selected-source settlement,
  original interaction preview, Runtime projection and moved source extraction.
  Selected-template capture still refused and needs its actual cause resolved.
- Profile identity negative cases passed on official build27. The later nominal
  proof replacement tests and additional fresh-profile hash corrections require
  current-source execution.
- A complete 722-module Node24 TypeScript transform is available solely for local
  runtime diagnosis after compiler termination. It does not qualify TypeScript,
  declaration output or the production build. The first marker cohort on that output
  and selected-template diagnostic were themselves killed before case-level
  results; neither is a passing test cohort or an assertion failure verdict.
- Actual Electron PR Monitor checks passed 16 keyboard/hover layout interactions
  on installed patched dependencies, plus visible-pointer and full-occlusion
  cases. The frozen offline Node CI dependency installation also completed.
  These scoped results do not qualify the complete Desktop/native lifecycle.

Live Add and selected-file Restore still require successful execution within
their original deadlines. The changes remove repeated reconstruction and raw
material serialization while retaining original physical artifact, Header,
source, scope and grant checks; no deadline was extended or renewed. Current
published-source CI, native platform checks and CodeQL remain required. The
existing security finding has not been suppressed or dismissed.

### After execution-environment recovery

The ordinary complete strict Host build29 passed, including its task-change-ledger
prebuild, on pinned Node24.21.0 and TypeScript7.0.2. Host source SHA-256 is
`0441716c2da84649cf016b32e84b663a83d6422887e866c29b07b3335eda231d`;
official output is
`81d52acf6ba38c39583dfc9b384f5010e88cd4027cfb94dc576e204be037dfaa`.
The complete original Host test-type project also passed as testtypes29b after
correcting fixture roles/optional-field projection and assertion annotations.
No production type, checked-in compiler setting, test scope or deadline was relaxed.

The current initial-capture/selected-template cohort passed four of seven cases:
atomic first publication and cold replay, actual grant-epoch loss, allocated or
unmarked capture refusal, and genuine selected-template preparation/Open/Stop.
Aggregate Start and its original replay now pass their earlier failure points.
Two cases still refuse Retry for a member without a Runtime binding, and the
saved-capture case still refuses historical activity stats after cold restart.
Those three failures are open, with their original assertions retained.

The current profile-identity cohort passed all twelve cases, including both real
alternate-Header proof replacement/restoration negatives. The fresh profile SHA
regression and the two original V1/V2 selected-file Restore cases also passed.
The restore tests retained their original 30000ms timeout declarations; the runner
reported 32.228s and 31.629s without cancellation. This is functional test evidence,
not a stronger wall-clock latency guarantee. These focused results on the ordinary
strict output do not establish a new complete Host or Desktop acceptance run.

Exact-snapshot source-size, Team Provisioning architecture and runtime-artifact
guards passed. The 800-line cap and 139 frozen exceptions are unchanged. Formatting
also passed for all forty changed root src files using the pinned formatter after
the environment recovered. Current native platform and published-source CI results
are still required before this continuation can be called complete.

## 2026-12-10: Creation page stopped-source fixture correction (M16/M18)

Baseline main `d7bfffd974ce465fdc10af9ec9af9fb8673c6392` seeded the same
`subscriptions: []` member field for its old-launcher UI fixture. On Host-default
`87e4da1d0695a484129db08ff48ac4e3e330e56a`, [Creation page Ubuntu run
48430400300, job 148755161161](https://github.com/777genius/agent-teams-ai/actions/runs/48430400300/job/148755161161)
reached the real cold restart, then the original 45000ms loaded-Launch-dialog
wait failed with `Stopped Team import held: source-unreadable`.

The owning source rejects this initial fixture at `product-records`: its exact
product agent IDs classify as empty native identity, but the finite saved-product
member format does not accept `subscriptions`. This UI fixture never launches
or stops a provider and has no original native release to qualify that field.
The normal OpenCode config writer and save-only metadata writer do not add it.
The correction omits only that field from the shared initial member literal,
therefore from both seeded config and roster. Production import, native-custody
checks and the original-release controls remain unchanged; no receipt is forged
and no existing user record is rewritten.

A pure diagnostic evaluated member/config/metadata literals read from exact87
against the actual unchanged `LegacySavedTeamNativeIdentity` functions:
original `nativeIdentity=empty, productRecords=false`; omitting only
`subscriptions` gives `nativeIdentity=empty, productRecords=true`. This is a
fixture-format result, not Desktop or import acceptance. The same real Electron
E2E must still pass its original restart, modal/project-controls, save/copy and
cleanup assertions with every existing deadline, including 45000ms, unchanged.
The Host default and all provider deny-all TEST peers remain in place.

## 2026-12-10: Cold process UI sentinel journal (M19)

Main `d7bfffd974ce465fdc10af9ec9af9fb8673c6392` resolved the old runtime during
normal dev startup. Host-default `87e4da1d0695a484129db08ff48ac4e3e330e56a`
resolves it only for the explicit legacy or print-path diagnostic. This is a
source comparison, not a new baseline execution.

[Linux native run 48430400200, job 148755162694](https://github.com/777genius/agent-teams-ai/actions/runs/48430400200/job/148755162694)
completed the real cold Host/UI original-ref Stop and controlled cleanup, then
failed at the harness's mandatory sentinel-log read. The initial journal did
not exist because normal Host startup made no sentinel call. The retained
[artifact 16351047566](https://github.com/777genius/agent-teams-ai/actions/runs/48430400200/artifacts/16351047566)
has desktop receipt SHA256
`29f2cf0f01a415d302b40b8ea1112e4eecba59ba1cff89d9dea5677118362a38` and cold log
SHA256 `0e857bd35bb3e5733f826dcfb2cd878dd7055256db1f64e1f1cd6d4cf0e9e1a8`.
Both overall receipts remain `INCOMPLETE`; successful inner Stop/cleanup does
not change that result.

The TEST correction allocates an empty 0600 journal with `wx` only in the fresh
fixture factory. Both later reads are strict, so loss of an allocated or
retained journal still fails. Zero actual observations are valid. Existing
provider metadata, shell and finite Skills-refusal rules remain; a
`claude-multimodel` fork observation, including `--version`, fails both census
boundaries and is counted explicitly. No old launcher is selected, no probe is
fabricated, and retained journals are never recreated.

Qualification requires the existing normal-dev VM control, both fresh-factory
no-effects controls, the focused fork/provider census control, original script
types and the same actual cold UI wrapper with a current SDK/source receipt.
Native Stop/history, provider allocation, source freeze, cleanup and deadlines
remain unchanged. No new Desktop or complete Linux qualification PASS is claimed.

### 10 Dec — preserve Windows Host failure details before cancellation

On Desktop `87e4da1d0695a484129db08ff48ac4e3e330e56a`, Windows x64 Host process
[run 48430400582 / job 148755162285](https://github.com/777genius/agent-teams-ai/actions/runs/48430400582/job/148755162285)
recorded three real failures before its original 30-minute job budget expired:

- `creation retains its own opened file even if a later caller guard replaces the path with equal bytes` (`host-fingerprint-identity.test.ts`).
- `original released A and B remain eligible after publication and cold read; no latest substitution` (`runtime-source-process-selections.test.ts`).
- `changed original seed becomes unavailable and corrupt or dangling successful history is held` (the same file).

The decoded job log SHA-256 is `17c8c6d0b6bce911086e6bab11af7bebb87fcdfbd4ca21d7311d8433943ce78f`.
The existing Spec report emitted the failed titles, but cancellation prevented its
final failure-detail summary. The original `saved probe currentness joins only
adjacent Team authority reads and reobserves every refusal` case did complete:
PASS in `647653.2194 ms` (10m47.653s). This is a measured completed-test cost; it
does not identify the unfinished test's blocked operation. Broker transport,
retained Main transport and Windows credential-leaf steps were not reached.

The existing first Host `node --test` command now explicitly selects the built-in
TAP reporter, which emits each reported failure's details with that failure event.
The 19 test paths, order, process options, 30-minute budget, `pipefail`, exit-code
handling and artifact paths stay unchanged. No collector consumes the Spec text;
the final scope receipt still requires the existing successful steps and native
JSON assertions. This records missing evidence only: the three failures, unfinished
Host command and downstream Windows qualification remain unresolved until an
actual complete run supplies their original results.

### 10 Dec — complete the source-process fixture's original identity port

Exact Desktop `87e4da1d` Linux Host process
[run 48430400582 / job 148755162474](https://github.com/777genius/agent-teams-ai/actions/runs/48430400582/job/148755162474)
finished its first original Node cohort with 276 PASS, two FAIL, one skip and no
cancellations (279 total, 430539.11346 ms). Both failures were
`runtime-source-process-selections.test.ts`: “original released A and B remain
eligible after publication and cold read; no latest substitution” and “changed
original seed becomes unavailable and corrupt or dangling successful history is
held”. Their first post-publication `current()` reached the protected receipt
check with no `captureOriginalFingerprintIdentity` port in the TEST owner.
The production composition supplies that required port; its original-only path
reads the existing physical Header and never creates a replacement.

The TEST fixture now supplies that port from its same retained
`FileHostFingerprintIdentity`, refuses an absent Header and checks the stored KDF
descriptor. Its fresh creation path, production guards, original/cold/negative
assertions and native-read counts are unchanged. The full decoded Linux log
SHA-256 is `2e36e4982d93c99e265835bdb981ff25839ce2536a2f30151a47f57f300bc55b`.
The original source-process file passed all 11 cases on the unchanged built Host
with actual Node 24.21.0 after this fixture fix (10812.578517 ms, no failures,
skips or cancellations). Windows requires its own original platform result. Linux passed the separate
opened-file replacement test, so that Windows-specific failure is not resolved
by this fixture correction. Downstream transport and native stages were not
reached by the failed Linux job.

### GetTok native harness: ordinary Host source correction (candidate, exact87)

Baseline: Desktop87e4da1d0695a484129db08ff48ac4e3e330e56a. GetTok5bc50e6 currently
pins Desktopd7bfffd9; genuine run48429519575/job148752050047 passed browser/login,
managed dispatch/cumulative usage and tool-response stages, then failed Stop with
secondary_lane_stop_unconfirmed. That run does not qualify Desktop87.

This TEST-only candidate removes the obsolete executed fork preflight/override,
records actual ordinary staged Node/Host inputs, follows the normal OpenCode
install -> one owned restart -> fresh selected Host status transition, and reads
the genuine owned installer manifest/binary without requiring public binaryPath.
The paid profile receipt records the selected native version. A normal-Host
failure explicitly marks the legacy diagnostic N/A before any replacement native
launch; original joined failure and original cleanup stay authoritative.

The complete joined journey, 32,000 output/262,144 input bounds, exact managed
max_completion_tokens/ordinary8,192 controls, usage/payment/tool/Stop/restart/
detach/exhaustion/history/disconnect assertions and all original time budgets
are retained. No production version whitelist, GetTok funding/configuration path,
run attribution or workflow gate changes are included.

Patch SHA256: 23d10ae753a5571ffb022b32b7901d284ad559b73e0b50479e58ed00e2b0d24e. Six changed files, 15 new focused controls in the existing
Evidence/Failure files; existing LaunchDiagnostics/Lifecycle files unchanged.
Node syntax checks6/6PASS; original purchased-profile/runtime/secure-custody,
evidence and Stop test bodies verified unchanged except extra forbidden inherited
environment inputs. The original four-file suite passed 67/67, with no failures,
skips or cancellations (23670.788124 ms). The complete original Desktop E2E
script type project also passed. The unchanged genuine joined native journey
still requires execution; these controls do not qualify its native outcome.

### Creation normal Host discovery: finite TEST fixture correction (10 December)

- Exact source baseline: Desktop `87e4da1d0695a484129db08ff48ac4e3e330e56a`; the earlier seed-only removal of unsupported `subscriptions: []` is already present. This delta contains only the existing Creation harness and its existing process-control test file.
- Original Ubuntu job `148755161161` and Windows job `148755161630` in run `48430400300` reached cold Launch and failed with `Stopped Team import held: source-unreadable`. Separately, the local actual run `/tmp/TEST-creation-ui-87e4-8oykk7k4/creation.log` stopped earlier at `providers-unavailable`. The latter is a fixture discovery prerequisite, not a replacement diagnosis of the original CI failure.
- Ordinary dev startup removes `CLAUDE_CLI_PATH`; its normal Claude discovery checks the private Claude vendor bin before ambient common/process PATH entries during fresh Main startup. Existing fixture peers had nonstandard filenames outside that bin. The fixture now writes those same version-only, deny-all peers under ordinary `claude` / `codex` names there, with `.cmd` wrappers on Windows. Codex uses its existing private managed-source manifest. It reports the already admitted `0.162.0` metadata value instead of the unqualified `0.164.0`; no production supported-version rule changes.
- The peers still accept only one `--version` argument and refuse every other invocation with exit 77. Their original subprocess version/refusal self-checks, private journal, user-data roots, full UI journey, native assertions, cleanup, and deadlines are unchanged. This synthetic metadata is not a genuine Codex native/runtime compatibility receipt.
- The actual child environment removes only inherited backend/candidate/descriptor selectors and former CLI overrides, including Windows case variants. It does not set a backend selector, inject a descriptor, alter PATH, or change the parent environment. An additional control uses the existing actual `startApp` VM harness to check both starts with poisoned inherited inputs.
- Source syntax and patch applicability are checked separately. Required execution remains the original process-control tests and the unchanged actual Creation Electron journey on the applicable platforms; preparing this delta does not supply an E2E PASS.

### Frontend fixture runtime and original account refusal (10 December)

Exact `87e4da1d` frontend shard 2/4 [job 148755168916](https://github.com/777genius/agent-teams-ai/actions/runs/48430400444/job/148755168916) failed eight selection fixtures because they used frontend Node 26 instead of CI's already captured Host Node 24.21.0. The existing six preparation sites now consume `AGENT_BACKEND_TEST_NODE` like the other Host fixtures; the production Node constraint is unchanged. The V2 unsupported-delivery negative uses an owned temporary directory so it reaches its original support refusal and verifies the actual Host root stays empty after lock release.

The same job observed `binding-conflict/not-dispatched` for a project with no exact-context account. Both public discovery and OAuth selection intentionally use the same account owner. The fixture now requires that identical refusal from both routes, preserving its no-fallback, no-effect and sticky-loss controls. These TEST-only corrections still require their unchanged original Vitest files; no new runtime capability or successful native effect is inferred.

The first original three-file Vitest run passed 51 cases and exposed two further
fixture failures after fixing the Node prerequisite: the custom/default Codex
home cases still read the retired fixed `host-profile.json` name. They now read
the actual returned selection with the same existing `selectedProfile` helper
used by their neighboring cases. Their home-creation and profile assertions
are unchanged. The original selection file must pass after that correction.

## Finite frontend CI corrections on 87e4da1d

Original frontend shard 2/4 job 148755168916 records a real Main legacy metadata argv rejection and the obsolete fresh-V2 empty-render assertion. The finite TEST peer accepts exactly one runtime `--summary` at either existing Main ordering, while duplicate/unknown flags, invalid providers and unrelated metadata kinds remain refused. Existing `desktop-finite-stopped-import.test.ts` owns the positive and negative argv controls and must pass unchanged; the original AnthropicModelCatalogPicker safe E2E must pass its unchanged assertions/deadline.

The explicit fresh-V2 branch already exists in commit 15e9d401 and current source. The separate ordinary primary install callback in CliStatusBanner remains unchanged. The corrected component control proves the explicit V2 click payload and keeps a captured source revision, captured engine, unavailable compatible version, busy/checking and existing V1/support guards closed. No product default, source selection or install behavior is changed.

These candidates have not been executed. They do not qualify native, packaged, Desktop or the other frontend failures.

### Original real-runtime fixture input follows the qualified default Host V1

On87e4da1d, the Linux/Windows pinned CLI tasks completed all12 summary/filter probes with the shipped runtime.lock pin and genuine native OpenCode1.18.31, then the unchanged cold Desktop count failed. The original real-runtime job explicitly installed1.18.31, while the default Host accepts the existing qualified V1 selections1.18.35/1.19.4. This finite amendment changes only that job's actual npm install/allowScripts/package-version assertion and its ordinary app-managed seed manifest to1.19.4. It does not relabel an old receipt or add a production version allowance.

The separate genuine-free job remains pinned to1.18.31. runtime.lock, all12 CLI probes, provider-count assertions, real Electron IPC/cold Dashboard/Manage journeys, Linux Alice/Bob native follow-through, cleanup and every deadline remain unchanged. Historical1.18.31 results remain scoped to their original inputs. The new1.19.4 pair requires actual original CLI/Desktop/AliceBob execution before any PASS claim.

### Local execution of the reviewed harness continuation

The original Creation controls passed 48/48 (1208.829044 ms). The full Linux
Electron attempt retained its original startup deadlines and failed before CDP:
`electron-vite dev` was killed with SIGKILL while building the SSR bundle. Its
source diff remained unchanged; no UI or post-fix import PASS is inferred.

The existing finite stopped-import/metadata controls passed 21/21 (4988.030936 ms).
The original OAuth owner file passed 33/33 and V2 action file 9/9; after the two
retired profile-path fixes, the original directory-selection file passed 11/11
(1832 ms test body). These are separate scoped runs, not a replacement full
frontend shard. Full Host test types and Desktop E2E script types passed.
Normal-dev/sentinel controls passed 2/2, fresh sentinel-factory controls 2/2,
and the full Host script type project passed. Actual native/platform gates and
existing CodeQL requirements remain required on the published continuation.

### Resume and original frontend fixture continuation on 95fbec79

Original frontend shard 3 (run48430400444/job148755169239) demonstrated that a
requested restore with an unknown acknowledgement could permit an untouched
second member on retry. The existing Resume owner must remain query-only until
each requested, non-refused member has its exact current allocated/owned/attached
restoration tuple. The original immutable map and source/roster/generation
guards stay in place. The positive retry fixture now injects its failure after
the first actual acknowledged restoration, before the second dispatch.
Independent source review approved patch d5608b7e; the original 27 cases are
pending execution, including warm and cold UNKNOWN no-redispatch controls.

The four Offline runtime jobs (Codex148755169313, Claude148755169278,
OpenCode148755169171 and Selection148755169213) could not find their initial
Launch. Their shared seed had never captured Runtime, but fabricated a member
delivery before its first launch. TEST-only patch d5921917 removes that one
delivery and reopens the actual saved filesystem owner under its writer lease
to verify never-launched, absent Runtime capture, original task and unchanged
state bytes. Production UNKNOWN guards and all UI/native deadlines remain.
Independent source review approved; original factory/registration controls and
the four actual Desktop journeys still require execution.

TEST-only patch ce160551 corrects four original frontend prerequisites: use a
real reaped child PID instead of an out-of-range PID; export the actual shell
home function and optional renderer API in existing mocks; and retain selected
project account scope when writing an all-projects preference. Existing view,
file-byte, lock, model-probe and refusal assertions remain unchanged.
Independent source review approved; original suites are pending. These changes
do not qualify actual native, Windows, packaged or security outcomes.

The original Resume, defaults, selection-restart and legacy-banner files passed
43/43 in one unchanged-budget run (27/9/5/2 respectively; 19.587 s runner).
The source diff was identical before and after execution.

Two further Stop fixtures are corrected by patch dc13673b: a partial Stop keeps
the still-online peer and the existing assembling projection; a confirmed full
Stop uses the actual producer's explicit-stop reason. All existing member,
custody, information/no-error and disconnected assertions remain. Source review
matched the unchanged producer and projection guards on95fbec79. Original
Stop suites are pending; no production or timer change is included.

The original Stop files passed375/375 (7.848 s runner). Actual saved-owner factory
passed1/1 and the three original never-captured/missing-proof registration
controls passed3/3 on Node24.21.0. Source diff stayed unchanged in all three runs.

### Codex report and remaining account/retained-original fixtures

The original installer reports display text such as `codex-cli 0.162.0`;
package-only qualification incorrectly compared the
whole report with the exact version allowlist. Patch f0efb825 reuses its existing
last-token parser for that comparison. Raw public version, exact platform
allowlist, prerelease refusal, restart requirement and source-currentness guards
remain unchanged. The original two package-only controls remain; an additional
managed prerelease control prevents claiming qualified restart readiness.

TEST-only patch655a021a corrects two original OpenCode account assumptions:
compaction is governed by the existing shared48KiB budget, not a per-provider
model count, and the pure profile builder receives distinct managed/native HOME
facts from its caller. The64KiB environment, selected-route, credential-source,
secret-exclusion and original complete-model assertions are retained.

TEST-only patch c07b7444 follows the explicit retained-original UI choice using
the actual ordinary private vendor-bin slot. The original complete sentinel
census runs before that one slot receives its same captured finite peer. Only
that exact path/SHA in retained-original mode is admitted on later census reads;
all other sentinel hashes and candidate absence checks remain. Obsolete Claude
overrides are removed. The same executable identity remains joined to original
native effects, PID/birth, Stop and cleanup assertions. Independent source
review approved; original controls and real Desktop journey are still pending.

Original Codex/account suites passed56/56 (47/9; 8.884 s runner). The first
retained-original/finite-control run passed38/39 and exposed an inherited TEST
Claude override from the base fixture. Supplement0c891793 explicitly removes
only the two obsolete keys from that private appEnvironment; parent environment
and production startup remain unchanged. Revised full patch d393c1e8 retains
all census, native and cleanup guards. Original controls require rerun.

The corrected original retained/finite files passed39/39 (4.920 s runner), with
no failures, skips or cancellations. Full original Host script types passed
(2.689 s). The complete root TypeScript project was attempted with unchanged
compiler arguments and was killed by SIGKILL after16.444 s without diagnostics;
it is not a typecheck PASS. Its source diff remained unchanged. The local runtime
provided no cgroup memory-event counter, so this record does not assert a proven
OOM cause. Current-source full root/Windows/native/security CI remains required.
Independent final source review approved the combined18-file change, including
the fresh-seed/retained-census and shell-mock/Codex-test overlaps.

Changed-file fast lint passed after the existing banner test's import ordering
was normalized. Source-size guard passed5791 files with its unchanged800-line
limit and139 frozen exceptions; Team Provisioning architecture guard passed.
These static results do not replace the incomplete full root typecheck.

### Native catalog reporting and remaining fixture prerequisites on 5cacaa1f

The unchanged original AnthropicModelCatalogPicker safe E2E passed5/5 on clean
5cacaa1f (10.023s runner); original assertions and deadlines were retained.
The two actual local retained-original Electron attempts remained incomplete
before CDP: the first SSR build was killed, and the existing no-sourcemaps
resource option reached a separately killed native TypeScript prebuild. Both
owned cleanup receipts had no remaining processes. Neither attempt qualifies UI
or proves an OOM cause.

The next reviewed correction reuses RuntimeProviderCatalogDiagnostics for
normal native catalog failures. It must provide one sanitized Main-correlated
report per public directory/model attempt while preserving original refusal,
currentness, retry and cancellation behavior. Native reports explicitly have
unknown source/stage and no fabricated CLI, HTTP, exit or timeout facts. The
existing RPC and diagnostics owner remain unchanged. Planned scope is two
production files and one focused test, about50 production lines; complexity4/10,
reliability8/10, confidence8/10 before execution. Original legacy/native catalog
controls remain required; this does not qualify the full Desktop diagnostic UI.

Two separately source-reviewed TEST prerequisites accompany that correction.
The same closed startup diagnostic peer is staged in the ordinary private
Claude vendor slot, with its obsolete CLI override keys removed; metadata,
allowed commands, cleanup and original UI deadlines remain unchanged. The
existing Windows credential-leaf step moves immediately after build so a later
long process cohort cannot prevent its evidence from being collected. All26
steps, both test bodies, commands, conditions and time limits remain unchanged;
Windows native execution is still required.

The passive original management diagnostic still timed out at60.016s and all
nine temporary source/build changes were restored. Its67 actual KDF callbacks
totaled15.420s, but the last5.948s followed prepared-candidate completion without
a new KDF or native process. The third probe belongs to the first all-projects
setDefaultModel, not the later saved-limits operation. A narrower publication
measurement is planned; no KDF/guard/cache/deadline change is justified yet.

Original startup/platform/catalog controls passed89 with two existing Windows
skips (18.078s). The first native/legacy diagnostics run passed134 and failed10
old negative cases only on newly emitted expected warnings; the new suite also
failed to import because its logger mock lost prototype methods. TEST supplement
d67a1a48 uses the real logger and existing sink, then checks each entire expected
warning list against returned report IDs/DTOs before consuming it. Extra warnings
still fail the unchanged global guard. Production code and original behavioral
assertions are unchanged; independent source review approved the supplement.

The corrected four original/new diagnostic files passed149/149 (15.491s), with
an identical source snapshot before/after. Fast lint and both unchanged source
size/Team Provisioning guards passed. The original pnpm typecheck completed its
Host and task-ledger prebuild, then the root compiler was killed with exit137
after42.867s and no compiler diagnostics. Only process resource environment was
bounded (one Go worker,1GiB, GOGC50); compiler arguments and project scope were
unchanged. Full typecheck remains unqualified and is not replaced by unit PASS.

Provider-management cold Retry remains a separate reproduced boundary. The
original diagnostic journey starts with failed/timed-out OpenCode version
observations and requires successful explicit Retry to clear that error. Normal
Host startup currently selects once: when every native provider is unavailable,
the same feature has no descriptor/client/owner and later supported status still
asks for an application restart. The maintenance claude-multimodel fixture is
not a native Claude candidate. The proposed correction may perform only that
feature's FIRST normal selection on an authorized successful explicit Retry or
install, through its existing initialization flight. Background/cache-only reads
stay read-only; existing descriptors, owners, scoped sources, invalid startup or
shutdown cannot be replaced. No new IPC method, source selector, version policy
or owner is planned. Source plan8b3c6665 precedes implementation; actual first
error,30s timeout, Retry, currentness/no-allocation controls and native UI outcome
must retain their original gates. Main baseline is d7bfffd9, candidate5cacaa1f.

One approved passive publication-tail observation on unchanged87e4 retained
89 assertions/86 awaits/60000ms and again timed out; all15 temporary TEST/dist
files and complete source/support snapshots were restored. Four actual tails
were182/234/1530/5598ms. Outer publicationMaterial calls stayed43, while nested
candidateIdentity calls grew44/44/175/437 and depth1/1/2/3; Index.assertOriginal
grew251/251/1168/3002. Last physical Header reads totaled107ms, while original
index validation totaled4958ms. Inclusive nested durations overlap. This proves
repeated retained-parent traversal in the measured tail, not a license to cache
authority or omit fences. A fix must preserve actual Header/currentness checks,
sticky loss and all pre/post effect/await boundaries. Diagnostic patch3a69eeed
and its result remain unqualified; the canonical management/Transfer deadlines
and all ownership negatives remain required after a reviewed correction.

### GetTok installed OpenCode: preserve the actual failed boundary

Genuine joined run48458140211/job148851394071 used GetTok317d8f38 and Desktop5cacaa1f.
Secure storage was actual gnome_libsecret; both ordinary Desktop starts were
ready, including the one installer-required restart. The journey failed at
opencode-install before any upstream request. Its23,692-byte artifact SHA256
6e31aae6eea1b2ccfd3369c5c0f4eb442f7bc33ef919c4c0e9cf306fa3dc29c5
has only a generic failure at that boundary. It does not prove an unsupported
version or any particular production defect; bootstrap requests qualified1.19.4.

TEST-only patchcc9f5d4f records the finite failing substep, bounded projections of
already returned public status/selection, existing comparison-completion flags
and static refusal class. It records no raw exception/path/configuration/secret
or source revision. There are no additional RPC/file reads, successful-path
awaits, retries or timers. Failure-evidence persistence is contained, then the
same original error is thrown. All30 original assertions and38 awaits retain
their order, including original pin/manifest/currentness, one-restart, native
journey,32,000-token/262,144-byte, Stop and cleanup gates. Independent source
review approved; seven new controls in the existing evidence test verify exact
failure stages, bounded secret-free receipts, original RPC order and preservation
of the error when writing evidence also fails. Original four suites, script types
and the genuine joined journey remain required. This patch is observability,
not a native PASS or a production fix.

All four original GetTok evidence/failure/lifecycle/launch-diagnostic files
passed74/74 with no skips (24.619s runner). The complete unchanged Desktop E2E
script type project passed in7.986s. Each execution retained identical source
snapshots before and after; full root typecheck and genuine joined native
qualification remain separate and are not claimed by these scoped results.

### Host capture fixtures: actual profile identity prerequisite on 3396f12

The original Host package job149091038797 in run48523865960 on3396f12 records
ten runtime-provider-templates failures with `capture-profile-unprepared`.
These saved-Launch/MCP selection controls call the original synchronous capture
and compile APIs without the now-required actual PreparedRuntimeProfileIdentity.
Main baseline is d7bfffd9; this is a demonstrated TEST prerequisite mismatch,
not a new product behavior. The first correction is limited to the existing
template fixture helper and original template suite: prepare the actual recipe
proofs against its existing physical Header, pass their context to capture and
compile, and retain original selection, private-data, cold/refusal assertions.
No production guard, deadline or qualified provider policy changes. Estimated
TEST delta100–150 lines; complexity3/10, reliability8/10, confidence8/10 before
execution. The original complete suite and Host test typing remain required.

The original template suite passed12/12 on pinned Node24.21.0. The same missing
profile prerequisite was then corrected in the original Claude setting-sources,
MCP policy and model-selection suites. All four complete files passed26/26
without skips or cancellations (15.913s). Capture retains an independent original;
cold compile cannot nominate its own input as the original. The MCP legacy
fixture explicitly persists its historical unversioned/descriptor-absent source
before reconstruction, and the changed-source case still refuses the original
receipt against the newly observed private material. Delta125 added/28 removed
TEST lines across five files; production remains unchanged by this correction.
Changed-file fast lint and whitespace checks passed. The first complete original
Host test typing attempt was killed with exit137 without compiler diagnostics;
it remains incomplete and is not replaced by these functional results.

### Original authority fixture keeps its real aggregate journal on 3396f12

Six original runtime-control-authority cases fail in job149091038797 because
their default-launch helper deletes the historical Launch after qualifying its
MemberEntries. The current original-loss guard correctly refuses that deletion
before the intended authority check. These cases test default allocation locks,
not removal of a journal. The bounded TEST correction gives the existing shared
fixture an explicit fresh-aggregate option: qualify absent originals, create the
real aggregate once, then retain that journal when opening its measured wrapper.
The default historical fixture and original refusal/namespace/grant assertions
remain unchanged. Planned scope is two TEST files, about40 lines; complexity3/10,
reliability8/10, confidence8/10 before the original complete authority suite.

The current aggregate calls the synchronous Runtime preparation boundary. The
TEST observer now forwards that complete call, and the selected-restore case
qualifies its new entry through the existing owner instead of mutating a
qualified entry. The first journal-only correction still failed its obsolete
openSession observer; an intermediate asynchronous preparation spy also failed
with after-test rejections and was corrected to the actual synchronous contract.
The original authority, namespace, grant, source and refusal assertions remain.

After integration of 8287fbe and a restored frozen MAIN install, all 26 original
capture cases and all 10 original authority cases passed on pinned Node 24.21.0.
The six-file serial cohort also retained the complete unchanged native-member
actions suite: 11/12 passed, with its original first profile-admin-revocation
case failing `Team operation forbidden` at the existing fixture qualification
guard. The same test and stack already fail in the original 3396f12 CI
[job 149091038797](https://github.com/777genius/agent-teams-ai/actions/runs/48523865960/job/149091038797).
That default fixture path does not opt into the new aggregate setup. Its
assertion deliberately requires native control without profile-admin authority
and is unchanged; this remaining failure is not called PASS. Overall result:
47/48, zero skipped/cancelled, 128.763 s, using the original serial/600000 ms runner
options. An earlier integrated run was interrupted with exit 130 during shared
dependency relinking and is not qualification evidence.

The complete original Host test typing project then passed with the unchanged
compiler scope and GOMAXPROCS=2, GOMEMLIMIT=1200MiB, GOGC=50 resource settings.
All seven changed TEST files passed fast lint and whitespace checks, and their
source hashes were identical before and after the final tests and typing.
Final TEST delta: 163 added/63 removed lines across seven files; this correction
changes no production source. The earlier unbounded exit 137 is superseded only
for typing by this successful complete-project run, not by a reduced check.

### V1 packaged install continuation on 8287fbe (10 December)

M15/P7 baseline: main `d7bfffd9`, parent candidate `8287fbe`. Exact Windows
run `48523865949`, job `149073366442`, artifact `16395129376` on `3396f12`
installed the supported native V1 `1.19.4` in the empty owned profile, then
returned the explicit app restart instruction. The harness demanded ready in
that same process. Parent `8287fbe` now handles this transition for V2, while
its V1 branch retains the failure. The current selected Host status also omits
the physical binary path, so a restart must retain verified installation
provenance separately from the live selected-source status.

Extend only the existing packaged TEST setup phase to V1. Preserve the V2
implementation and original cold/warm/repair obligations. The V1 setup receipt
must bind the empty before-state, qualified `1.19.4`, actual installer and
post-install status, native/current-manifest bytes, and original app/Host
identities. Only a clean ready status or the exact known restart instruction
can complete setup; setup never passes qualification. The existing owned
cleanup must finish before a new app and Host qualify the same installation.
Cold and both warm runs still require ready selected V1 source identity and
unchanged physical bytes. No reinstall, fallback, production policy, timeout
or ownership changes. Scope: the existing installation helper, verifier,
runner, their control file and README; about150 changed lines before tests.
Complexity4/10, reliability8/10, confidence8/10 before execution. Validate
the full original packaged controls, including V1 setup failure/cleanup/cold
negatives; actual Windows qualification remains required.

Validation: the complete existing packaged control file passed 88/88 with no
skips, failures or cancellations (16.869 s), invoked with the installed Node
and unchanged test arguments. This includes the actual runner's V1/V2 setup,
cleanup and failed-cold negative cases. All four changed MJS files pass syntax
checks and the diff passes whitespace validation. The original V2 helper bytes
remain unchanged; independent source review found no blocking gap. These are
harness controls, not native Windows qualification.

### Native member fixture retains its own read principal (10 December)

Existing P3/P4 native lead DO restart, main reference `d7bfffd9`, candidate
`21f2876f`: the unchanged first native-member-actions test deliberately revokes
`profile-admin` after preparing an action owned by `native-L`. The historical
failure stack enters the fixture's hard-coded admin read fence in
`assertOriginal`, before the native actor can complete its operation. Production
native admission already carries the original native actor and input proof.
Capture each qualified base profile's actual member principal once and use it
in the two existing fixture read fences. Retain real Team authorization,
original profile reads, fingerprint proofs and native action/provider guards;
change no production code or test assertion. Scope: three semantic lines in the
existing TEST fixture; complexity2/10, reliability9/10, confidence9/10 before
execution. Validate the complete unchanged native-member-actions and
runtime-control-authority suites against fresh stable Host output, including
source/target revocation and foreign-actor refusals.

The unchanged two-suite run completed with 20 PASS and 2 failures (49.163 s),
without skips/cancellations. The native failure moved past the fixture read
guards to the production startMember precheck, which still invokes the default
profile-admin control fence despite receiving the native action's original
authority. Do not replace that fixture control fence or count the scenario as
PASS. The control file's final selected-restore case ended in a file-level
failure after its first 9 cases passed; that boundary remains unqualified.

### Native action keeps its original opening authority (10 December)

The same existing P3/P4 restart on main reference `d7bfffd9`, candidate
`21f2876f`, still fails after the fixture read correction: the unchanged
native lead test reaches `startMember`, whose no-opening precheck demands
the revoked default `profile-admin` grant. The native admission has already
captured the actual source actor, target and current original grant. Its
in-process callback is the same callback required by the later claim and
allocation fences; it is not supplied by an RPC payload.

Keep that explicit callback before and after the physical Team precheck,
outside the Team fence, as the existing opening-currentness check does.
Preserve the default `authorized('control')` branch when no callback is
supplied, both `checkStart` gates, callback identity and every later guard.
Scope: one local branch in `launchPreparation.ts`; complexity2/10,
reliability9/10, confidence8/10 before execution. After a fresh Host build,
run the unchanged native-member-actions, runtime-control-authority and
aggregate launch/opening/preparation controls. No authority API, grant,
deadline, assertion or native capability changes.

The preceding bounded TAP diagnostic of the unchanged authority suite passed
all 10 cases (14.615 s), including the original selected-restore callback.
It produced no signal or error explaining the earlier file-level exit; that
earlier failure is retained as unexplained, not treated as a fixed defect.

Historical validation before environment recovery was INCOMPLETE: the
canonical task-ledger prebuild completed, but full Host compilation ended
with exit 137 and no compiler
diagnostic in the standard attempt and both bounded attempts (Go worker/memory
settings 2/1200 MiB and 1/900 MiB, each GOGC=50). One further full-scope attempt
used the installed compiler's `--singleThreaded` scheduling option with
GOMAXPROCS=1, GOMEMLIMIT=768MiB and GOGC=30; it also ended 137. These attempts
retain the original tsconfig, strictness and emission scope. No affected
runtime controls were run against potentially partial output. Source size
and whitespace guards passed; no successful compilation or native acceptance
was claimed from those guards.

A separately labeled diagnostic emission attempt retained the full original
Host source/declaration scope and used installed TypeScript 7.0.2 with
`--noCheck --singleThreaded` (GOMAXPROCS=1, GOMEMLIMIT=768MiB, GOGC=30).
It also ended with exit 137 and an empty compiler log. Thus even emission-only
freshness was not established, and no runtime controls were started on that
output. The required strict build/typecheck gate remained unchanged and
INCOMPLETE at that point.

After an environment restart recovered shared memory, the canonical STRICT
Host build passed with its original compiler arguments and complete scope,
including the task-ledger prebuild. The complete existing `typecheck:test`
project also passed. Both used compiler resource bounds GOMAXPROCS=2,
GOMEMLIMIT=1200MiB and GOGC=50; neither used diagnostic compiler options.
The six unchanged native-member-actions, runtime-control-authority,
team-launch, runtime-open-preparation, launch-preparation and
launch-preparation-lineage files then passed 166/166 controls in 42.671 s,
with no skips or cancellations. The original native lead succeeds after
admin revocation while same-original replay, source/target grant refusals,
default admin requirements and opening/preparation guards remain covered.
The source, test and strictly emitted output hashes stayed unchanged through
the run (candidate `21f2876f` plus source/fixture patch `77dd3340919ebabf`).
The immutable SHA-256 manifest digests are
`324e4f0080a17e98bfd07d0f7f3b7219d99e2da92ecb1d71bdaeac4961d666af`
for all 733 Host source files and
`c6e6569c6d0ade8db198dc7b1dd5ca2587086a1d42132cd51c8b8ec6b885f78e`
for all 1,466 strictly emitted files.
This later strict qualification resolves the local build limitation recorded
above for this correction; the other migration E2E gates retain their own
verdicts.

### First Host selection after explicit OpenCode Retry (10 December)

Existing provider-management diagnostic Retry, main reference `d7bfffd9`,
candidate `21f2876f`: CI run `48523866119`, artifact `16397995043`, retains
passing version-exit and original 30-second version-timeout observations.
Its ready attempt records `version-success` at `1796898896758` without the
required Connected result. The fixture also still advertises unsupported
`1.16.0` and lacks the current native HTTP conversation; that separate fixture
work cannot repair the production first-selection gap by repinning alone.
Source review confirms that `8287fbe` only preserved retained provider routes.
Startup with every native provider unavailable still leaves a null descriptor,
and explicit Retry currently has no package-only path to normal initialization.

Narrow the earlier cold-Retry proposal to explicit Retry only. After the
existing captured-host readiness probe reports an installed, ready and already
supported OpenCode version (with qualified V2 support where applicable), reuse
the same feature's initialization flight for its first normal Host selection.
Admission requires its original null descriptor and `providers-unavailable`
reason, no descriptor/retained descriptor/router/clients, and an unsealed
feature. Publish that flight before asynchronous discovery so concurrent
Retry joins the initiating request's original guard. Recheck sender/context
before discovery, immediately before the existing synchronous prepare writes,
after discovery, and across descriptor/handle reads before publication and
ready projection. Only a failed flight with no adopted selection may be
released for a later explicit Retry. An adopted or failed configured owner
remains terminal. Adopt account-settings holds into the existing options
object so the already-created management/status ports observe them.

Planned production scope: `resolveDefaultHostSelection.ts` (+3 lines),
`resolveDesktopHostSelection.ts` (about +12), `handlers.ts` (+2),
`agentBackend.ts` (net at most 0 by reusing its identical sender-guard helper),
`DesktopBackendOptions.ts` (+6), `DesktopBackendFeature.ts` (net at most +7),
`captureRuntimeInstallation.ts` (about +14), and `openCodeRuntime.ts`
(about +20). Extract only the existing owner-registration loop into
`registerDesktopBackendOwners.ts` (about 90 lines) to keep the feature under
its 800-line cap; preserve its original checks, router, client map and custody
callbacks. Add a short feature note. No new IPC, owner registry, transport,
version qualification, deadline, install activation or captured-source fallback.
The normal saved-provider discovery path must remain active; a `prepare`
wrapper would incorrectly bypass it, so the guard is a separate optional input.

Independent source review precedes implementation. Focused additions in the
existing feature, shell, capture, resolver and OpenCode IPC test files will
cover coalescing, late context/shutdown refusal, no replacement of configured
owners, account-settings adoption, unsupported/failed probes and unchanged
install/cache-only behavior. Run those original suites and the source-size/
lint/type gates once the shared CPU slot and complete Host output are ready.
Original Desktop diagnostics remain the acceptance gate; no unit pass alone
qualifies Connected. Complexity 5/10, reliability 8/10, confidence 8/10 before
implementation and execution.

The reviewed First Retry patch passed all five complete focused files:
118/118 cases in 58.92 seconds, without skips/failures. These cover actual
feature initialization, shell/capture authority, IPC behavior and the original
normal resolver/retained-account checks. Independent exact-diff review,
changed-file fast lint, whitespace and source-size guards passed; the feature
is 794 lines, shell 800 and extracted owner helper 74. Full unchanged
`pnpm typecheck` completed the Host/task-ledger prebuild, then the root
compiler ended 137 with only `Killed` and no TypeScript diagnostic, under
GOMAXPROCS=2, GOMEMLIMIT=1200MiB and GOGC=50. Full application typing and
actual native Desktop Connected remain unqualified.

One concrete pre-publication await gap was identified before final delivery:
after guarded load reads a handle and checks currentness, `createHandle`
performs its own second `store.read` before `store.create`. Add an optional
existing `BackendRequestGuard` as its fourth argument, pass it only from
guarded load, and assert immediately before the existing first durable
publication dispatch. Preserve defaults, existing-retain and race-winner
branches, partial-owner retention and post-load refusal. This is not
cancellation of an atomic write already dispatched. Scope: three production
lines in the existing router/load plus extending the current negative to
revoke on read 1 and read 2 and require zero `create` calls. Parent and
independent source review approved this narrower fence; requalify the final
affected feature/router tests and changed-file gates afterward.

Final affected feature/router qualification passed 56/56 cases in 60.00
seconds, without skips or failures: all 43 feature cases and all 13 original
router cases, including retained-owner/default-switch/no-clobber/shutdown
controls. The read-2 negative reaches the original inner await and observes
no durable publication after sender revocation. Independent final source
review, final changed-file fast lint, whitespace and the original source-size
guard passed; router 721, feature 794 and shell 800 lines. All 16 owned
production/test/note files had identical SHA256 before and after the final
run. The ordered source manifest SHA256 is
`669bfab3fe3332f3fa574dddff5fdde56e745af8bf64c4d7577a836d20ef8103`.

One final full-scope typing attempt retained every original root/config
compiler argument and added only `--singleThreaded` scheduling with
GOMAXPROCS=1, GOMEMLIMIT=768MiB and GOGC=20. The already-passing unchanged
Host prebuild was not repeated. The root compiler was killed by signal 9
(wrapper exit 137) without diagnostics before later config scopes ran.
Application typing remains unqualified. No compiler scope, strictness,
deadline, assertion or qualification policy was relaxed. Actual native
diagnostic UI acceptance still requires the separate fixture adaptation and
its original error/timeout/Retry/Connected obligations.

### Current main parity continuation (10 December, 21f2876)

Baseline main `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`; candidate
`21f2876f60634044ac4ec0b0552845cea1809528`. This continuation retains Stage 1 §0,
the original providers, source bindings, time limits and normal qualification.

- M01 Create/Launch advanced arguments: actual Linux creation job `149189345147`
  in run `48557142321` reaches Validate and requests the removed fork launcher.
  The main baseline used that launcher for help. Reuse the documented static
  validation published in `7386909`; unknown/protected arguments retain its
  original help/error contract. The remaining help path resolves the existing
  official Claude executable instead of the removed fork launcher, retaining
  the same bounded invocation and cache. Verify that native-help boundary,
  then the original UI.
- M01/M17 monetary launch policy: run `48557142900` fails the original exhausted
  budget refusal on all three OSes. The former raw legacy IPC observer is not a
  Host admission proof. A separate local production-facade regression on this
  candidate admits a fresh controlled Host launch despite the existing matching
  100/100 `block_launch` policy, without calling its admission callback. Reuse
  that sole policy before fresh model/launch effects, derive the logical team
  from captured Host state, preserve original command/probe replay and expose
  the existing definitive budget refusal. No new policy store or provider run.
- M15 cold Retry: reuse the approved FIRST-selection correction already
  published in `2458081`; no second selector or coordinator is carried here.
  Current catalog job `149189319945` / run `48557142244` records a fresh successful
  version probe but cannot clear the previous error. Existing owners/descriptors
  and passive reads must remain unchanged; qualify the original explicit Retry.
- P7 process qualification bootstrap: macOS Intel job `149189329083` / run
  `48557143064` stops at the Corepack version assertion before any fixture runs.
  Node 26 no longer provides bundled Corepack. Provision the already-pinned
  Corepack 0.36.0 explicitly, retaining pnpm 11.22.0, Node 24.21.0 for Host tests,
  all 26 steps and all five native tuples. The npm command only bootstraps the
  pinned package-manager shim; workspace installation and commands remain pnpm.

Estimated production delta for these bounded corrections: 250–400 lines;
complexity 6/10, reliability 8/10, confidence 8/10 before qualification.
Strict task-change-ledger and Host production builds passed locally on installed
Node 24.22.3; this does not replace exact native 24.21.0 execution. Current Linux
Host process job `149189329190` already passes the original OAuth project-row
cases (33/33 in that file), retained Main cohort 206/206 and broker 63/63, so the
old #1340 binding-vs-hold failure is not reopened. No complete E2E PASS claimed.

The current Windows x64 Host credential-leaf step in job `149189329310` passed
both actual publication/rotation and the added-access negative oracle. The
separate Main credential commit test in job `149194198922` still fails during
`verify_acl`; its previous fixed diagnostic does not identify which unchanged
leaf predicate failed. Emit only a fixed predicate category (DACL cardinality,
owner, principal, access kind, rights or propagation), retain all native
assertions, and require the exact added-access refusal category in the existing
negative control. The existing provider report accepts only that finite new
field. No SID, path, raw stderr or credential is added to failure output; no ACL
is changed by observation. This diagnostic is not a Windows/privacy PASS.

P7 Windows arm64 job `149189329021` in the same run failed its first
`protectWindowsTestDirectory` call in 463.96 ms, before the first `phase:owner`
marker and before credential publication. The next test used the same helper
and passed the actual added-access negative oracle. Both Windows jobs passed
their exact Node 24.21.0 architecture checks; both runner image manifests list
PowerShell 7.6.10. The first arm64 process failure therefore does not establish
a product leaf ACL failure, an architecture mismatch or the 15-second timeout.
Its actual cause remains unknown. The original diagnostic cannot distinguish
an unclassified failure from a numeric Windows status above `INT32_MAX`, which
it discards; the historical log does not reveal which occurred.

The bounded follow-up keeps the existing error formatter in the TEST fixture
and preserves numeric statuses from `INT32_MIN` through `UINT32_MAX`. Node
24.21.0's [Windows process implementation](https://github.com/nodejs/node/blob/v24.21.0/deps/uv/src/win/process.c)
passes the unsigned `GetExitCodeProcess` result through its process callback;
its [JS binding](https://github.com/nodejs/node/blob/v24.21.0/src/process_wrap.cc)
and [execFile error handling](https://github.com/nodejs/node/blob/v24.21.0/lib/child_process.js)
retain that nonnegative number. Errno strings stay separate. All ACL scripts,
native assertions, environment selection and process deadlines are unchanged.

The short diagnostic regression first passed 4/5 and failed specifically when
`3221225477` was lost as `exit=none`. After the single upper-bound correction,
5/5 passed with no skips, covering signed/unsigned boundaries, zero, invalid
numbers, errno separation, the exact negative-control category and sanitized
output. This proves the diagnostic contract only; it does not identify the
historical arm64 failure or qualify Windows native acceptance.

#### M01/M17 bounded ordinary Host budget correction

The production-facade regression on `21f2876f` first reproduced a fresh Host
launch being admitted against the existing matching 100/100 policy. The
current patch on published `2458081` supplies the sole `createTeamBudgetAdmission` policy
from Desktop Main, with a fail-closed callback when the usage service is absent.
The captured owner supplies the logical team name through its snapshot; a
project execution must resolve to its already-authorized logical handle in the
same context and owner. Renderer keys and labels are never monetary authority.

Fresh aggregate launches and fresh native model checks consult that policy
before their model-preparation/native effect. Exact admitted launch commands
and retained model-check intents keep their original result and do not renew
or dispatch another effect when the budget later changes. An unknown original
read stays unknown; ordinary reads remain available. The restored schedule
target uses the same production facade. Existing `stop_team` policy also
refuses a fresh launch; this correction does not claim to qualify the separate
live-team stop observer.

The existing pure policy now throws a typed refusal with its previous message.
Only its conclusive `exceeded` state becomes the finite `monthly-limit` reason
on a Main-owned `budget-blocked` / `not-dispatched` result. Other errors and
unavailable evidence retain generic fail-closed wording. No raw exception or
team identity is serialized in that reason. The ordinary Launch and model
preparation UI show the monthly refusal while retaining existing uncertain
outcome and explicit retry behavior.

Host list projection had also discarded the canonical budget name while
remapping its navigation key. It now retains the owner-observed name solely as
display metadata for the existing budget widget. The existing summary/member
types were mechanically extracted with their public re-export unchanged to
respect the frozen source-file cap. This field does not enter launch policy.

The existing history budget scenario now clicks the actual team's ordinary
Launch action and observes the detached import's opaque selection from the
real dialog/card. It requires the same 100/100 budget card, monthly refusal,
disabled Launch action, original denying-runtime audit, and cleared-policy
card update. This durable import runs last, after all prior source-history,
HTTP and MCP assertions, so it cannot alter their fixture authority. The
denying-runtime audit measures that instrumented executable, not an exhaustive
census of every possible Host child. Native Host acceptance retains its own
qualification; no real Electron PASS is claimed from syntax or unit checks.

Local validation before the typed-reason addendum: the four-file cohort passed
94/94 and the focused facade file passed 10/10 (eight overlap), covering original
replay, unknown reads, restored schedules, project ownership and unavailable
budget service. After the addendum, preparation passed 53/53; two combined
attempts then lost their worker or exited 137 without an assertion diagnostic,
so the complete updated cohort remains unqualified. The final display-focused
run passed the two selected Host-summary/widget regressions (86 cases explicitly
filtered out). Two independent source reviews found no blocking issue in
admission/reason mapping; display and observer review retain the audit limit
above. Scoped fast lint, source-size/whitespace guards and harness syntax were
checked separately; they do not replace full typecheck or actual E2E execution.

After integration onto published `2458081`, the single final six-file budget
cohort used a 768 MiB Node heap and one worker. The complete budget widget file
passed 7/7, then the runner terminated with `ERR_IPC_CHANNEL_CLOSED` before the
other five files produced results. That run is not a complete cohort PASS;
neither it nor the earlier filtered display run qualifies the remaining tests
on the integrated tree. No repeat was started after this worker failure.

The final shell guard additionally refuses first-selection recovery when an
explicit descriptor variable is present but empty, or an explicit Main
selection is malformed. It reuses published `2458081` initialization and passed
all 16 shell cases on the integrated source; passive and configured-owner
behavior remain unchanged. Full canonical application typecheck was attempted
with the original arguments: its first root compiler was killed by signal 9
after 36.99 seconds with no diagnostics, so none of the subsequent eight config
scopes ran in that command. This is not a typecheck PASS.
The independent unchanged Host test typecheck command also ended by signal 9
after 34.33 seconds without diagnostics. The current source therefore still
requires the original CI type gates; neither local process termination is
reported as a source diagnostic or successful qualification.

#### M17 existing live-budget stop: captured Host lifecycle parity

The main `d7bfffd9` baseline and the migration candidate used the same
`createTeamBudgetControls` observer composition: enumeration and Stop came only
from the legacy provisioning run tracker. A normal Host family does not enter
that tracker. A nearest composition regression on candidate `0a2c3bd` reproduced
the gap without any provider: alpha's existing stop policy is 150/100, its
captured Host runtime is alive, the legacy alive projection is empty, and no
Host Stop is sent (one expected assertion failure, 2.02 s).

The existing observer now accepts a captured runtime port from Desktop Main.
Main uses its existing local context independently of the visible tab; only
an explicit legacy selection uses the old runtime. A missing or unavailable
selected owner refuses capture. Canonical product snapshots resolve the logical
policy name to one authorized owner; an ambiguous name or foreign project child
fails closed. All family launches and member generations are captured before
effects. Ordinary UI lifecycle and family helpers were moved into shared core
with their renderer exports retained; the budget path uses the same Host Stop
and confirmed-release checks, never legacy escalation.

The existing `unconfirmedStops` map remains the sole retry state owner. An
uncertain Stop retains its original captured family and command identities.
Only a future real policy publication may reconcile it; exact requests keep
their original generation and command ID. Same-generation release can settle a
lost reply without another effect. Unknown custody throws instead of becoming
false. Replacement owner, family or generation cannot redirect the pending
intent; unrelated catalog additions do not invalidate the original family.
Policy is re-read after capture/ownership and before each remaining Stop.
There is no new policy store, runtime ledger, watchdog, grant or timeout.

The final five-file cohort on the integrated `d9a9ac4` working tree passed
56/56 with no skips, exit 0, in 19.10 s (one worker, 768 MiB heap). It includes
32 existing budget composition/observer cases, 13 ordinary lifecycle/project
controls, and 11 new Main-capture/production-facade cases. The new cases cover
local context, canonical name vs display labels, two project generations, a
surviving foreign team, policy changes, same-command replay or confirmed release
without another Stop, unrelated additions, original family/generation/shell
drift, unknown custody and explicit-legacy-only selection. Authorized catalog
metadata and native transport are controlled fixtures; these checks are not
Windows/native/Electron E2E qualification.
An initial fixture run used invalid fake feed UUIDs and was refused by the real
projector; fixture values were corrected without relaxing product assertions.
Independent source review of the capture, shared lifecycle, observer and local
Main binding found no blocking issue. The first owning-file fast lint reported
only three import/export sorting errors, corrected by a successful narrow autofix.
The final 13-file lint, including the shared Main files, was killed with exit 137
without diagnostics; it is not a lint PASS and was not retried. Whitespace and
source caps passed (`agentBackend.ts` remains 800 lines).
The original full typecheck and native E2E gates remain required.

### Native diagnostic catalog fixture: preserved UI obligations (10 December)

M15/P8 diagnostic continuation; main baseline remains
`d7bfffd974ce465fdc10af9ec9af9fb8673c6392`, integrated candidate
`2458081` includes `73869096892a44abc973236c48ac0282ff99d474` and first
explicit Retry selection. Original diagnostic artifact `16397995043` from
run `48523866119` passes version exit and the real 30-second version timeout,
then cannot establish native Connected: fixture reports unsupported `1.16.0`,
refuses native `serve`, and catalog proof still classifies legacy CLI commands.
The ordinary selected Host instead reads four native HTTP endpoints; Main owns
provider filtering and pagination. Keep the current visible Settings ready-count
reader and initial packaged cache-only invalidation published in `7386909`.

Approved harness-only correction: supported fixture V1 `1.19.4`; strict owned
native server returning its actual Host configuration witness; per-request
scenario/request identity with response/abort observations; actual UI promise
completion observation extracted from the existing passive packaged preload
observer (same calls, promises, outcomes and bounded records). Validate the exact
development preload bytes; no product hook, injected descriptor, legacy fallback,
synthetic UI success, credentials, new provider combination or deadline change.
Keep startup-cleanup behavior and actual UI navigation, input ownership, Copy,
OS clipboard, Main report correlation/redaction and final owned cleanup.

| Existing obligation | Current native proof |
| --- | --- |
| Version failure / timeout / Retry | Same exit 9, 30-second probe, real Copy and fresh success; ordinary first Host selection and visible settled count 3. |
| Delayed loading | Actual 8-second native provider response, no premature UI error, completed fresh UI catalog. |
| Directory error | Actual failed native directory snapshot and Main-origin UI/clipboard/log error. |
| Four source errors / partial success | Valid provider envelopes with invalid selected model bodies; directory remains valid; four failures or one real fresh OpenCode model plus three failures. |
| Recovery | Fresh real UI directory/model completions replace errors under ordinary Host ownership; legitimate profile changes may retire a native subprocess. |
| Connected pagination | Actual Main all pages 100 + 5, filtered page 5, visible count 4 after filtered completion and before page two completes. |
| Catalog deadline | Actual warm native HTTP request reaches the unchanged 15-second client deadline, aborts, and produces the real UI/clipboard/log error; original service remains owned until final cleanup. |

The normal Host profile has a separate 60-second outer admission/startup bound.
A warm single-endpoint hang reaches the installed native client's 15-second
endpoint limit first. This change must not label it a 60-second proof or retain
old CLI claims of 300 seconds/timedOut metadata. A separate 60-second cold UI
proof is UNQUALIFIED and is not added by changing this test's lifecycle.
Native reports truthfully use management.catalog / stage unknown and omit
unobserved subprocess, HTTP-cause and timeout fields. Fixture request timing and
abort evidence establish the exercised endpoint bound independently.

Scope before edits: fixture.cjs, opencode-diagnostics-desktop.mjs, catalog.mjs,
catalog.test.mjs, packaged-verify.mjs (observer move/import only), README.md and
this ledger, plus one focused shared observation helper. Estimated executable
diff 450-700 added / 200-350 replaced lines including contract tests and the
existing observer move; complexity 5/10, reliability 7/10, confidence 7/10 before
execution. Preserve original assertion obligations and add native fixture/parser
refusal controls. Start with syntax and finite dependency-free contracts; actual
Linux/Windows Desktop qualification remains pending and requires the original
owned UI run on the integrated immutable snapshot. Initial implementation and
finite controls were coordinated around the occupied CPU slot; actual UI follows
once the separate measured build releases the required resources.

Implemented scope remains those files plus `catalog-observation.mjs`; the one
direct `platform.test.mjs` ready-version assertion was approved and aligned to
`1.19.4`, without removing it. Startup-cleanup retains its historical `1.16.0`
fixture version and `1.14.24` manifest. Actual executable diff is +1,018 / -1,016
lines (net +2), including +411 / -527 in the native contract tests and the
155-line extraction of the existing observer. Documentation is separate from
that count. The larger replacement count reflects replacing CLI-specific
evidence/tests rather than adding a parallel acceptance path.

Independent review corrected the actual Main DTO expectations to qualified
`provider/fixture-model` IDs and `not-connected`. Observation now timestamps
immediately before its original IPC call, retaining the same call, receiver,
arguments, promise and outcome. Snapshot evidence requires all four native
endpoints from one service incarnation/PID. Warm timeout evidence requires a
14.5–20-second observed endpoint lifetime, excluding 55/60-second outer aborts;
the original manifest-owned process birth is captured while that request is
pending and checked again with `sameIdentity` after settlement. No global
native-service singleton is required across legitimate profile transitions.
Controls reject mixed-service evidence, early/outer aborts, reused/missing PIDs,
a different request, and owner capture only after settlement.

Final finite controls: the complete original platform, catalog, packaged and
startup-cleanup test files under pinned Node 24.21.0 passed 184 of 186 tests in
16.612 seconds, with zero failures/cancellations and the two existing
Windows-only skips. Log: `ci-audit/native-diagnostics-controls-reviewed.log`.
Scoped fast lint exits 0 with zero errors and six CommonJS require-style
warnings (`ci-audit/native-diagnostics-fastlint-reviewed.log`); the first lint
attempt exposed missing Node globals in the CJS fixture. Its final explicit
Node-global declaration is comment-only and changes no tested execution; no
lint rules were disabled. Syntax and scoped whitespace checks pass. Independent
source review of the corrected native transport, UI evidence and ownership
mapping passes. Final file/section hashes are in
`ci-audit/native-diagnostics-final-sha256.json`.

Verdict: native fixture, evidence-parser, passive-observer, packaged regression
and preserved startup-cleanup contracts PASS within that finite scope. Actual
Linux/Windows Desktop UI qualification remains PENDING; the separate 60-second
cold UI bound remains UNQUALIFIED. These contract results do not qualify vendor
login/inference, the native Desktop journey, or the complete integration branch.

### Fresh credential intent comparison: remove transient fast digest (10 December)

Read-only CodeQL source triage identified an independent fresh path in
`CapturedProviderCredentials`: SHA-256 of the captured key, metadata and auth
selection was used only to compare an existing in-flight request. Replace that
digest with direct equality of the exact original JSON bytes in the same private
pending entry. The `targetId:providerId` owner key, snapshot-before-await behavior,
absent/undefined and field-order semantics, Promise reuse and finally deletion
are unchanged. No durable command ID, receipt, KDF, stored fingerprint or legacy
verification branch changes. The private original bytes live only for the same
pending lifetime; they are not persisted or included in diagnostics.

The existing credential test file now covers equal-input sharing, rejection of
different secret/metadata/auth selection, independent owner/provider contexts,
caller mutation, settlement cleanup and original lost-ACK/cold replay. The clean
old-source run passed five controls and failed only the new no-fast-digest
invariant (two SHA-256 calls), exit 1 in 11.29 seconds. The corrected production
source passes all six tests, exit 0 in 10.17 seconds, with actual random UUIDs
and a spy only on fast hashing. Logs: `credentials-inflight-before-clean.log`
and `credentials-inflight-after.log` in the task scratch directory.
Scoped two-file fast lint and whitespace checks pass; no full typecheck or
native qualification is inferred from these finite checks.
Independent root source review approves the unchanged owner, exact input bytes,
pending lifetime and durable replay contracts; no additional rerun was required.

Scope: one existing production adapter and one existing test file; net production
change is -1 line, no new abstraction. Complexity 1/10, reliability 9/10,
confidence 9/10 for this transient contract. The manual CodeQL run on `d9a9ac4`
was still queued at the last checkpoint: this correction is not a clean scan,
does not establish every flow of alert 628, and does not qualify native E2E.

### Anthropic compatible connection handoff (10 December)

M02/P4 parity gap: main `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`
routes the existing saved compatible endpoint/token into catalog and native
execution. Candidate `21f2876` packaged run `48557142381`, job `149189322069`,
artifact `16413611900` instead retained the URL but recorded zero API requests.
The independent Host seed omitted this connection. Preserve ApiKeyService as
the only vault reader/decrypt owner; capture config/vault originals atomically,
qualify one protected reference through the existing KDF/source owners, and
retain its private material through SDK metadata, probe and member construction.
Windows Main independently verifies the exact original credential record,
project, protected reference and full ephemeral environment. Existing ephemeral
launch chunk checksums remain transport integrity only; no new secret enters a
durable profile, source/command fingerprint, journal or diagnostic.

Scoped verification on the integrated `bf60412` working tree: strict Host build
PASS with unchanged compiler options; Host handoff/SDK/cleanup 10/10 PASS;
Main capture, vault, provider scoping, Windows environment and catalog 60 tests
PASS across the original cohort and the corrected eight-test expectation rerun.
The tests cover rotation before launch, during real pinned SDK initialization,
and after the prepared source receipt; the last case cannot advance the index.
Catalog verification does not grant model execution. Source-size/whitespace
guards PASS. A final direct-Node 24.22.3 cohort passes 16/16: actual Create
prepare refreshes only the requested Claude/OpenCode source; Windows requires
the original parsed member recipe for the exact trusted prompt flag and refuses
that flag for management; the compatible catalog retains its original guards.
Fast lint over all 84 changed/new JS/TS files exits 0 with unchanged source
hashes, no errors and five existing warnings. Strict desktop tooling also passes
after the catalog narrowing/default-capability correction. The root compiler
did not finish (exit 137); full typecheck, packaged Electron original gate and
native Windows qualification remain separate gates, not inferred here.
Scope: 45 existing/new production files, approximately net +589 LOC including
the small catalog projection and shared wiring; no additional state owner.
Complexity 6/10, reliability 8/10, confidence 8/10 for the checked boundaries.

### Peer observer fixture starts with an empty Runtime (10 December)

The two complete diagnostic resource contract runs retained 33 failures in the
existing peer-observer cases. Their shared `emulatedObserverFixture` in
`scripts/legacy-agent-host/desktop-backend-observations.test.ts` still serialized
`runtime.members: [member]`. Commit
`8287fbe79a8a59e5bac2f1fcea3066ebf59b3e59` had already changed the real
`prepareDesktopEmulatedRuntimeFixture` to an empty initial Runtime: the saved
sidebar Team has never launched, and its original Launch must capture the
retained provider template. The same commit made
`verifyDesktopEmulatedRuntimeFixture` require empty initial members for every
ordinary fixture. The unit fixture therefore refused at that original assertion
before reaching its intended journal and process observations.

Root approved exactly one fixture-line correction: `members: [member]` becomes
`members: []`, retaining the complete `providerTemplates: [member]`. No assertion
was changed or retired. The original executable/environment/limits, management
profile, profile and descriptor pins, launch journal, process census, identity
mutations, startup cutoff, zombie retirement and no-signal assertions remain.
The observer cases use the original management `mcp list --json` launch row;
they do not require a member to be pre-admitted to Runtime. The unmodified
verifier still checks the retained provider template and management profile.

Source review also identified ten existing generic `assert.rejects` cases that
could previously accept this premature fixture refusal: four captured-startup
reuse/reparent/argv/duplicate cases and six ordinary
reuse/reparent/argv/duplicate/missing/late cases. Their assertions were not
strengthened in this correction. With the shared profile now valid, source
review shows these modes reach their original peer birth/parent/group/argv
comparison, unique retained launch-row check, or original launch-read deadline.
The complete run also executes the positive admission and exact observation-count
controls; success is not inferred from the generic rejections alone. Independent
source review by `pr1373_ci_audit` approved the one-line alignment without
granting any PID or signal authority.

One full original two-file cohort ran on
`bf60412f7904447f3bd0a20fa3e002b50cf4e25e` (Git tree
`81d287e3be98f297e63529a47fd91b57b7db0449`) plus the retained heap768 resource WIP
and this fixture line: **273 tests, 270 PASS, 0 FAIL, 3 original platform skips,
0 cancelled**, in 6.073 seconds. All 47 peer-observer cases passed, including all
33 previous failing names. Changed-file fast lint passed without warnings in
3.892 seconds. There was no build or repeat. This qualifies these contract files,
not actual Electron UI execution or the incomplete root/desktop-e2e type scopes.

Exact tools and commands, from the repository root:

```text
/tmp/plugin-c6b-tools/node-v26.12.1-linux-x64/bin/node --test scripts/e2e/opencode-diagnostics/platform.test.mjs scripts/legacy-agent-host/desktop-backend-observations.test.ts
/tmp/plugin-c6b-tools/node-v26.12.1-linux-x64/bin/node /workspace/scratch/3925cb05adb3/ci-audit/toolchain/bin/pnpm lint:fast:files -- scripts/legacy-agent-host/desktop-backend-observations.test.ts
```

Node was verified as 26.12.1, SHA256
`08f12d42fb304468e8ee86247fe686aae5b225836ea65e9d6566c11ae6ba2e8e`;
pnpm reported 11.22.0, with entry SHA256
`67b035e322203961795e8e34ca63a08c37a4386eda94107fb3d28f3246d882ad`.
`NODE_OPTIONS` was absent. Before and after the commands, all 11,141 captured
input hashes, Node/compiler hashes, workspace package targets, HEAD and Git tree
were identical. The final test-file SHA256 is
`64e8f605cf7413c6dd016f27486f363ce7948fafead238745b9396301f329b71`.
Reversing only the fixture line exactly reproduces the prior resource test-file
SHA256 `79230f65fc88efeccf071994798ee98f195ab19ea2f7e177fe42eb30a11dd3f2`,
confirming that no resource hunk or original assertion changed. The unmodified
real fixture/verifier SHA256 remains
`ff34979089a527d4c43855638a9ac2f586ed847133106ae297ea999f4321c742`.

Evidence is under `/workspace/scratch/3925cb05adb3/ci-audit/`:

| Receipt | SHA256 |
| --- | --- |
| `peer-observer-empty-runtime-results.json` | `3ddf24421b381005fbd1b321efd1c75f64544a77dce8672352a4dd8af4658078` |
| `peer-observer-empty-runtime-contracts.log` | `dd77ac2b3d3a1aea00e89c0b8cebf9e31595062528dd9169f972cdfb293f0335` |
| `peer-observer-empty-runtime-lint.log` | `a64b31c2b1c06d544b226c94e238013407c794f139d2fd06d0715737afeaf571` |
| `peer-observer-empty-runtime-before.json` | `1e0ed94550cd375826a5508edb880e052a8840048ed9c390c434a003f0c108d5` |
| `peer-observer-empty-runtime-after.json` | `0fd153f6bcc38864dc4d58861ab1bc36c329e51b98c6faf37dc33eab6919d826` |

#### Final qualification after the diagnostic resource profile was withdrawn

The complete unpublished diagnostic resource profile was subsequently removed.
The helper, platform implementation/tests and README were restored to HEAD;
the observations test was restored to HEAD plus only the one empty-members
fixture correction. Its final SHA256 is
`49046676b4c355e5ce3990474c94d1d5a2ac156266685f06ed865e948fd61227`.
Reversing that single fixture line reproduces the HEAD file exactly. The earlier
273-test results above remain historical qualifications with the resource WIP.

One full original two-file run on the restored source reported 266 individual
PASS, 3 original platform skips and one file-level FAIL in 6.743 seconds. The
three final original cases had no completion: final-path membership observation,
normal Host sentinel census and normal Desktop dev preparation. Only one
temporary optional-resource test was removed by withdrawal; the missing three
original cases were still present. The file-level failure is retained without
an established exit signal or cause. Changed-file fast lint passed with no
warnings in 4.415 seconds. Evidence:
`ci-audit/peer-observer-post-withdrawal-results.json`, SHA256
`3d810180b71879662e79fd8d12b33370f1f85e48781adcdc2bc7b4b1097a5b6c`,
and `peer-observer-post-withdrawal-contracts.log`, SHA256
`23c37077653d7b75d44dc077fee4dfec6a701a3fd8a13373b6b25e6285139b6d`.

To expose that concrete file-level failure, root authorized one diagnostic run
of both complete files with TAP reporting and file concurrency one. No case,
assertion, deadline or source was changed:

```text
/tmp/plugin-c6b-tools/node-v26.12.1-linux-x64/bin/node --test --test-reporter=tap --test-concurrency=1 scripts/e2e/opencode-diagnostics/platform.test.mjs scripts/legacy-agent-host/desktop-backend-observations.test.ts
```

That run passed **272 tests: 269 PASS, 0 FAIL, 3 original skips, 0 cancelled** in
7.594 seconds. TAP explicitly records the three previously missing cases as
`ok 270`, `ok 271` and `ok 272`. All 11,141 source hashes, tool hashes, workspace
targets, HEAD/tree and the workflow hash stayed unchanged during each run and
the source hash inventories were identical between the two runs. No failure or signal
recurred in the diagnostic run, so it does not establish the earlier failure's
cause or reclassify that historical attempt. Final full-cohort qualification is
the complete serialized run on the restored source. Evidence:
`ci-audit/peer-observer-post-withdrawal-tap-results.json`, SHA256
`1b369f520fd02f7b6fc5f5a796f0cf78b94b8ee2e06c4998a804766986553a2a`,
and `peer-observer-post-withdrawal-tap.log`, SHA256
`a9b1e203c0999a2dcf9fe30c3236a80b4278076aa4551cbf9c35aa4e0de95b6d`;
the matching `-before.json` and `-after.json` retain the full hash inventories.

### Original management journey on the supported root Node (10 December)

The earlier complete healthy-environment management attempt used root Node
24.21.0, which is below the current root engine requirement, while the portable
Host separately pins that exact child Node version. Root authorized one full
unchanged `capturedManagement.safe-e2e.test.ts` run using supported root Node
26.12.1 and explicit child Node 24.21.0. The original test SHA256 remained
`6fa46bdd08c470729d95496de598302ce2beecd8d7486df5ffdbc96833b37582`,
identical to the earlier snapshot, including its original 60,000 ms deadline and
all authority, journal, native-effect and cleanup assertions.

On `bf60412f7904447f3bd0a20fa3e002b50cf4e25e`, after withdrawing the unpublished
resource profile, the exact command was:

```text
AGENT_BACKEND_TEST_NODE=/workspace/scratch/0817e245300e/runtime-a79-tools-20261210/node-linux-x64-24.21.0/package/bin/node /tmp/plugin-c6b-tools/node-v26.12.1-linux-x64/bin/node node_modules/vitest/vitest.mjs run --maxWorkers=1 test/features/runtime-provider-management/capturedManagement.safe-e2e.test.ts
```

The parent Node SHA256 was
`08f12d42fb304468e8ee86247fe686aae5b225836ea65e9d6566c11ae6ba2e8e`;
the child Node SHA256 was
`7fde7b8afa198da66257f42ee2001d874c7355631e6d1579a5fb5ef1f246df4c`,
with its real path and version retained in the receipt. `NODE_OPTIONS`,
`GOMAXPROCS`, `GOMEMLIMIT`, `GOGC` and `UV_THREADPOOL_SIZE` were absent. There
was no build, instrumentation, test edit, cache or deadline override, parallel
heavy job or repeated attempt.

Result: **FAIL, 1/1 original test timed out at 60,000 ms**. The test body reported
60.019 seconds, Vitest 70.51 seconds and the enclosing process 71.326 seconds.
All 11,141 input hashes, parent/child/tool hashes, workspace targets, HEAD/tree
and workflow hash were unchanged before and after. The test announced
`/tmp/TEST-oauth-host-desktop-management-s0hqhC/desktop-management-receipt.json`,
but that receipt did not exist at the captured completion snapshot; neither a
completed journey nor its final cleanup proof is qualified. The supported
toolchain run therefore leaves the original management timeout open. This
remains the Main IPC/actual Host/TEST native process scope, not Electron UI or
real-vendor/account qualification.

Evidence under `/workspace/scratch/3925cb05adb3/ci-audit/`:

| Receipt | SHA256 |
| --- | --- |
| `management-node26-original-full-results.json` | `7ca65c9f87ab0d01c3104a79f5553fffc86bea35512cb39311f4831b3375fdbf` |
| `management-node26-original-full.log` | `05db47d3197020f3ccb7f44bb506e1d496a89a2b35aa08c6e4691873e67f6ead` |
| `management-node26-original-full-before.json` | `eae8ae01e0cc6ccb17977cf8d906fa042f35418eac4a8616132a19f198698362` |
| `management-node26-original-full-after.json` | `ec4df09cd525b04dc1862c6d6a3956077c293a4095155402fc3813066e371ee8` |

### Isolated pinned Corepack bootstrap after Windows collision (10 December)

P7 process qualification, baseline
`bf60412f7904447f3bd0a20fa3e002b50cf4e25e`: the inherited d9 Windows x64
[Host process job 149253136974](https://github.com/777genius/agent-teams-ai/actions/runs/48575035248/job/149253136974)
failed before dependency installation. Node 26.12.1 / npm 11.20.0 were selected;
`npm install --global corepack@0.36.0` failed with `EEXIST` at the runner's
existing `C:\npm\prefix\yarn.cmd`. All Host/native qualification steps were
skipped; the later artifact error followed because no evidence existed yet.

Before edits, root approved only the owning workflow bootstrap and this note:
install pinned Corepack locally with scripts/package-lock disabled in a fresh
`RUNNER_TEMP` mktemp prefix, invoke its exact entry with the selected Node, and
enable pnpm in its private bin. Retain Corepack 0.36.0 / pnpm 11.22.0 version
assertions, the default Corepack cache, the subsequent repository Node, and the
original Node 24.21.0 process-tuple checks. Preserve Bash and native Windows path
forms at their respective `PATH` / `GITHUB_PATH` boundaries. No force, global tool
deletion, new dependency gate, or qualification change. Original estimate was
+12/-4 workflow lines; the final workflow-only change is +10/-4. Complexity 2/10,
reliability 8/10, confidence 8/10 pending actual Windows CI.

Static YAML parsing, extracted Bash syntax, and parsed-workflow comparison passed;
only the original bootstrap step body changed. Independent source review approved
the exact patch, including the private prefix, pinned commands, current-shell
Bash path and subsequent-step native physical path. Root then approved one actual
Linux CLI integration of the exact YAML-extracted Bash body; it passed in 9.201 s
with exit 0 under Node 26.12.1 / npm 11.20.0. It verified private Corepack 0.36.0,
actual pnpm 11.22.0, and `pnpm` / `pnpx` shims resolving inside that private
Corepack package. `GITHUB_PATH` contained exactly its physical bin, and no local
package-lock was created. The workflow, selected tool binaries, existing global
npm/Corepack code and package-manager shim paths, including missing yarn/yarnpkg
markers, were unchanged across all 2,413 protected entries. This qualifies the
Linux bootstrap execution only; the original Windows CI must still qualify its
bootstrap and subsequent native process gates.

The exact workflow SHA-256 is
`4378f7aa02b0a0ffac69dcdc79bc24cd1cee493c84f6a97395e36009194724c4`;
the extracted Bash body SHA-256 is
`168d81fc9f8e5a350a61e0255687b4b0cc63f379fde2398d45843de8883313d8`.
The before/after protected-input manifests both hash to
`f32c04f6315670926c047b451abd76dd5ee2a851723329e98318a8d246813022`.
The isolated CLI receipt and log are retained locally under
`ci-audit/corepack-bootstrap-linux-jej26ca4/`; no repository dependency install,
Host build, global npm installation, or global tool deletion was performed.

### Diagnostic startup resource experiments withdrawn (10 December)

The optional Linux diagnostic resource profile remained local and was removed
from the delivery patch after actual normal Desktop startup did not qualify.
Host prebuild, the pinned Node payload and terminal staging completed in several
attempts; the original Vite SSR transform was then externally killed before
Electron opened. No UI or catalog scenario passed in these local attempts.
The earlier normal-runner attempt at heap768 also stopped during Host prebuild.

Two measured executions of the documented manual modes used root Node26.12.1,
the exact pnpm11.22.0 entrypoint and the original120-second startup budget.
They retained the complete Host build, source maps, default UI entrypoint and
all original scenario checks. With heap768, the invocation failed after55.018s;
the sampled owned tree peaked at1,482,596KiB RSS. With heap512, it failed
after40.635s and peaked at1,222,848KiB. Both ended through Vite SIGKILL, without
a TypeScript or V8 heap diagnostic, and all9,600 recorded source hashes were
unchanged. These observations do not identify the external signal's cause or
establish a hard memory limit. Failure cleanup refused a missing original
launcher identity; no broad process kill was attempted.

The candidate flag, helper changes, new resource checks and README instructions
were restored to the published source. Only the independently qualified empty
peer Runtime correction remains from that investigation. The existing timing,
source-map, descriptor and process-ownership requirements were retained.

Measured receipts: `native-diagnostics-manual-measured-result.json`
(SHA256 `7ea556fcd9afca6c687b60e43efb8ded4d8c54358503d7599c3a35d6d111c1a1`) and `native-diagnostics-manual-512-result.json`
(SHA256 `ce3f4214798354bd4efd7c25b2781a6f064c3491fd6915fb5754e4399f4be54c`), retained in the continuation's local audit evidence.
The byte-level withdrawal receipt is
`ci-audit/diagnostics-resource-withdrawn/manifest.json`.

### Original Windows V2 Host CPU sampler remains bounded (10 December)

Exact `bf60412` run `48580969641`, Windows x64 job `149274321433`,
artifact `16421334736`, timed out at the original 300-second scenario bound.
Its first Host already used 10 ms CPU sampling; the raw profile exceeded the
16 MiB collector cap and was discarded. The artifact contains only three JSON
files, so no actual hot stack can be recovered from that run. The capped
`fileBytes` value is a lower bound, not the original file's exact size.

Select 50 ms only for the first source Host epoch on Windows x64. All other
callers retain the existing 10 ms default. The selected interval is reported
for unavailable original profiles too; no started Host means no invented
interval. Original process/file identity checks, parser and privacy limits,
raw-file retirement, native behavior and every functional deadline remain.
Fewer samples may make the next profile usable; neither fitting 16 MiB nor
improving E2E performance is established by this diagnostic-only change.

The existing profiler control, parameterized for default 10 ms and explicit
50 ms, passes 2/2 on verified Node 24.21.0, including actual child argv,
available/missing/empty/oversized projections and invalid option refusals.
The initial Node 24.22.3 attempt failed at the existing observer version gate
before reaching interval assertions; it is not a change-specific regression.
Scope: four existing TEST files, zero production LOC; complexity 1/10,
reliability 8/10, confidence 9/10 for sampler selection and bounded evidence.

### Diagnostic Retry preserves the required normal restart (10 December)

Plan before edits, on integrated bf60412 plus the independently reviewed Windows
bootstrap and peer-observer fixture corrections. The existing PR1373 contract
requires a normal restart when an installed provider is outside the original
Host selection. Historical native Desktop evidence passes version-exit and the
30-second timeout diagnostics, then records a fresh successful version probe but
never Connected. Source tracing confirms that an initially selected Claude-only
Host retains its descriptor and packageOnlyStatus truthfully asks for restart;
this is not the descriptor-null first-selection recovery case. Local UI attempts
failed before Electron and do not supply a new UI checkpoint or PASS.

The minimum TEST-only change conditionally captures the actual Refresh result,
its exact supported installed/restart status and fresh version probe, without
qualifying provider readiness. It pins the existing fixture and private profile,
clicks the visible Linux/Windows titlebar Close through native CDP mouse input,
and reuses DefaultProcessLedger.quitNaturally to require the original child
handle's exit0/no signal, PID-and-birth retirement and the original CDP port drain.
Only then may one normal start reuse that same profile. Original ready/Connected
and every catalog assertion remain mandatory after relaunch; other statuses,
changed pins and unclean shutdown refuse. No descriptor write, reseed, resource
profile, production behavior, or deadline change is included.

Scope: the existing diagnostic runner, UI verifier, bounded public-bridge
observer, one scenario-specific restart helper, existing platform/catalog
controls, README and this ledger. Preserve original call/receiver/arguments/
promise and closed status projections. Verify the complete platform/catalog,
existing natural-quit and CDP-close control files plus scoped lint after CPU
release; actual Linux/Windows Desktop qualification remains separate and open.

Implementation and final controls on integrated `52374fa85ed79616a18d503601755d5f4b7e916a`:
The ordinary seeded override resolves to `source=override` on both Linux and
Windows, including its explicit existing `.cmd` path; the PATH-only rejection
is a different resolver route. The checkpoint binds the actual mouse Refresh,
its original successful invalidation, and the following original global status.
The fresh version probe may complete during invalidation before getStatus.
A pre-click/stale probe or success after the status reply refuses. The observer
keeps only bounded closed scalars, preserves original calls/this/arguments/promises,
and never replaces a result or retains private status/configuration objects.

Independent source review approved the six executable/test files and README.
The first complete four-file cohort passed 90/92 with 2 original Windows-only
skips. Scoped lint then correctly rejected two unused `_launcher` bindings.
Only those two JSON-manifest projections changed to shallow-copy/delete; no
guard or assertion changed. The failed lint receipt remains available. The
reviewer verified that reversing exactly those two changes reproduces the
previously approved helper hash, with all five other file hashes unchanged.

On the final bytes, the complete original platform/catalog/natural-quit/CDP
cohort ran serially on Node 26.12.1: **92 tests, 90 PASS, 0 FAIL, 2 original
Windows-only skips, 0 cancelled**, TAP 19.010 seconds (wrapper 19.069 seconds).
Canonical pnpm 11.22.0 scoped fast lint passed in 2.650 seconds, retaining only
the runner's two pre-existing `no-unsafe-finally` warnings. All 14 selected input
hashes stayed unchanged across both final commands. No Host build, Desktop
launch, original deadline change or further resource experiment was performed.
This qualifies the conditional harness/control behavior, not actual Linux or
Windows Electron UI execution. Complete UI qualification remains open.

The exact commands, Node hash, original/final logs and before/after manifests
are under `ci-audit/diagnostic-restart-qualification/` in the 3925cb05adb3 task
workspace: `final-controls.json`, `final-controls.log`, `final-fastlint.json`,
`final-fastlint.log`, `final-before.json`, `final-after.json`. The earlier
`fastlint.json`/`fastlint.log` preserve the rejected unused-binding attempt.

Final SHA256 receipts:

```text
f2b1abee55255b6a716fbc15eb0d06e59d4824aeb0ec8efde8932cdbf40d1cb5  scripts/e2e/opencode-diagnostics-desktop.mjs
a5aa223c67725e2753bef03e36b2455b9f4fa4b5b99ba5ca57940cb5cff9645b  scripts/e2e/opencode-diagnostics/run.mjs
59a8347a9ff955491aa04c4eb3450514ea7e40d4150de855e6d7bd5720607a50  scripts/e2e/opencode-diagnostics/catalog-observation.mjs
1b90ff3939e31facaf9b8c066116679a370100e50314ec75d2c73a85f4be2d23  scripts/e2e/opencode-diagnostics/diagnostic-restart.mjs
f6a0792abc9884c8baad6146d55cea2ca633c2333132cfe9be51dc2b97808fc1  scripts/e2e/opencode-diagnostics/platform.test.mjs
23928200d7d48782876afe3dc3246a5cb8c0102ebdc9aa4330912e801be67671  scripts/e2e/opencode-diagnostics/catalog.test.mjs
```

The delivery integrates upstream `67dbc9e2` and `fa34d709` without changing
any of the 14 reviewed harness/control inputs. A separate source comparison
confirms the OpenCode invalidation/status/first-selection contracts are unchanged.
The upstream Windows broker and Host composition changes require fresh Host
output and actual Windows qualification; no baseline result is extended to them.

### Transfer diagnostic and original qualification on 52374fa (10 December)

Both complete three-case runs used local HEAD `52374fa85ed79616a18d503601755d5f4b7e916a`,
tree `ae48a37481e8ebc3ce22c7ec4b12d4dedf114e16`, Node 26.12.1 and default Vitest forks with
`--maxWorkers=1`. No resource overrides, source/test edits or additional deadline changes were applied.
The current published `bf60412` fixture captures the existing `emulatedSourceOpenCodeRequestTimeoutMs=60_000`
request budget instead of its former hardcoded 15,000 ms. Its two roster cases retain the ordinary 15-second
case budget; aggregate retains its 45-second case and internal 15-second Runtime observation budget.
This qualification does not reclassify the previous 15-second-request fixture failures.

| Run | Roster false | Roster true | Aggregate | Vitest total | Process total | Qualification |
| --- | --- | --- | --- | --- | --- | --- |
| Failure-only emitted-catch diagnostic | 6.812 s | 8.207 s | 25.202 s | 46.73 s | 47.379 s | 3/3 PASS observed; `qualified:false` |
| Separate original uninstrumented fullfile | 6.856 s | 7.672 s | 22.701 s | 45.57 s | 46.296 s | 3/3 PASS; `qualified:true` at 52374fa |

The diagnostic recorded no catch events and did not identify the previous throw. Its outer `finally`
restored the emitted file exactly; the original run verified this same dist SHA256 before and after:
`00705aa33dd17a3ce62a2a7272948aa6b3694203dd2a696cb8d97039a320142a`.
Diagnostic comparison covered 11,136 inputs; its six enumerated unrelated harness files also stayed unchanged.
The subsequent original run compared all **11,142 inputs without exclusions**. Source, tools, workspace
targets, HEAD/tree and workflow hashes stayed unchanged. The diagnostic receipt remains byte-identical.

Source TS SHA256: `16ce76b13edeee25a69aec7ceb481bbe5c05b144624e7681a195e9148b72c019`.
Transfer test SHA256: `febf4e20d45a6eae79645a70bda927b641386b17970206b198b560518ee0c4b0`.
Node SHA256: `08f12d42fb304468e8ee86247fe686aae5b225836ea65e9d6566c11ae6ba2e8e`.

Receipts and complete logs are under `/workspace/scratch/3925cb05adb3/ci-audit/`:

| Receipt | SHA256 |
| --- | --- |
| `transfer-opening-catch-diagnostic/results.json` | `b26a4aa413bccb2167e948f14969411ba49ecd5844fe685ed0911fd5632e72e7` |
| `transfer-original-node26-current/results.json` | `532070b5f644a844185aeb0886188d9a8ed3f454e2106edf387daf1df8ac5617` |

All earlier FAIL observations remain recorded, including the supported-Node management journey's original 60-second timeout. This PASS covers only the captured 52374fa inputs; it is not extrapolated to incoming `67dbc9e2`/`fa34d709`, their changed Host sources or stale pre-integration dist. Fresh integrated-Host qualification and actual Desktop acceptance remain separate gates.

### Correct the captured Claude launch fixture after `e677aa3`

M01/M15, main baseline `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`,
candidate `e677aa3f6a35127547003da48508f04474de2340`. The typed launch
request has no `env`; the production process factory captures its selected
profile environment. The incoming fixture correction properly observes that
profile, but also compares it with the base environment before the compatible
connection overlay. The original positive metadata test fails (0/1, exit 1,
2.018 s). Remove only that incorrect extra comparison. Keep allocation,
command/cwd, the actual selected environment snapshot, the independent exact
overlay assertion for both launches, all three rotation checks, and durable
secret-absence checks. No production change or native acceptance relaxation.
The original two-file cohort passes 10/10 with no skips (Node 24.21.0,
SHA256 `7fde7b8afa198da66257f42ee2001d874c7355631e6d1579a5fb5ef1f246df4c`,
6.268 s). Independent source review and whitespace check pass. Delta: one test
line removed; complexity 1/10, reliability 9/10, confidence 9/10 for this
fixture correction. Actual vendor/native UI qualification remains separate.

The unchanged management facade/Host/native-process E2E on `0fef58fb` reaches
terminal API-key/OAuth and successful/cancelled probe records, then fails the
original 60-second whole-test bound during the precommit model-limits probe.
All 7,549 captured source/dist/test inputs and both Node binaries are unchanged.
Its final receipt is absent; restart and cleanup are unqualified. Preserve that
local FAIL without rerun or timeout changes; ordinary CI includes the same case.

### Preserve the inherited Claude compatible route and configured Default

M01/M15, observable main baseline `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`,
candidate `ab09834dfe59f6bbf0d31e2c5d4e8551fb6125f8`. The original packaged
Windows qualification on #1330 `ac1bbd96de58ca7192e95b25bbbf7d024cbc79df`
(run `48579061400`, PASS) exercises Auto auth, a disabled/empty stored
compatible endpoint and only the four inherited `ANTHROPIC_BASE_URL`,
`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL`, `ANTHROPIC_SMALL_FAST_MODEL` inputs.
Configured Default intentionally differs from the first returned catalog model.
Stage 1 currently returns no captured connection when the stored endpoint is
disabled; its finite Host profile also drops those inherited inputs, and its
compatible status omits the existing `effectiveDefaultModel` field. This loses
the existing route and config-only saved model before native inference.

Keep `ProviderConnectionService` and its captured connection/private KDF handoff
as the owners. Preserve configured endpoint and stored credential precedence,
capture the inherited effective route/model inputs immutably, guard rotation,
and expose only the existing public effective-default field. The small model
remains a private SDK input. Do not serialize raw credentials into durable
profiles, select the first catalog row, add a policy/store/IPC, or mask the
regression with a Settings write. Root owns these production changes.

The existing packaged harness must follow normal Host Create/config-only Save,
Launch, Composer, Stop and natural Quit. Agent `pr1340` owns its six existing
harness files and nearest TEST controls. Reuse public read-only Host evidence
and exact PID/birth/executable provenance; no packaged DEV bridge, fork CLI
execution, deadline increase or broad persistent-process exclusion. A captured
persistent Host may be excluded from idle-work observation only; natural Quit
must still retire it and unknown/live work remains a failure.

Plan estimate: 100–180 production LOC and 250–450 harness/control LOC;
complexity 5/10, reliability 8/10, confidence 7/10 before qualification. Verify
the original connection/catalog/default-model controls, targeted inherited
route/rotation regression, scoped lint and available strict projects, then the
original packaged Windows lane on the final published tree. Native inference
and final process retirement stay unqualified until that actual lane passes.

Packaged Windows run `48597945044`, job `149335740619`, fails its unchanged
seed-to-start harness control before any native action: the fixture's substituted
`packaged.mjs` omits the real `fingerprint` and `packagedDrainSnapshot` exports now
imported by `diagnostic-restart.mjs`. M01/M15, same main/candidate baseline above.
Agent `workspace982` owns the one-file fixture export repair; keep all launch,
identity, stop and original control assertions. Reuse the real helper exports,
then run the original named control. Estimate 1–3 LOC; complexity 1/10,
reliability 9/10, confidence 9/10. This does not qualify native Windows execution.

Root's inherited-route regression fails on original `ab09834d` (one selected
case, exit 1, 3.169 s): the captured connection is undefined. The patch reuses
`resolveAnthropicConnectionMode`: explicit OAuth/API-key mode does not inherit
the route; Auto uses the external token and captures only vault metadata;
configured-compatible mode keeps its endpoint/stored-token precedence. Route,
models and the selected token remain guarded across the asynchronous capture
and every later currentness check. Optional model inputs enter the existing
private protected-material fingerprint/SDK environment, not the durable source
reference. Existing renderer/IPC fields carry the effective default and backend.

Strict Host build passes (3.948 s). The original six-file Vitest cohort reaches
52/53; its new UI-default assertion identifies the existing successful catalog
projection retaining the default `statusCheckErrorCode=unavailable`. Clear that
error only on successful current catalog projection. The complete catalog file
then passes 8/8 (8.171 s); the other five files passed 45/45 without changes.
The original real-SDK protocol handoff file passes 4/4 on Node 24.21.0 (4.901 s),
retaining both launch environment checks, explicit probe model, all rotation
refusals and durable plaintext absence. This is a controlled process port, not
native vendor inference. Scoped lint initially rejects only import ordering;
sorting those two imports resolves it. Source-size and provisioning guards pass.
Independent source review approves the four production files and four controls.
Root receipts are under `evidence/claude-inherited-route/`; the packaged lane
still must qualify actual normal UI/native execution on the published tree.

The repaired OpenCode packaged fixture passes its original named parent and
six nested controls: 7/7, zero skips, Node 26.12.1, 8.410 s. All 23 captured
harness inputs remain unchanged during that check. Only the two missing real
helper reexports changed; no assertions or native-execution claims changed.
Receipt: `evidence/ci-ab09834d-packaged-handoff/`.

### Follow the original Host UI in the remaining peer and Windows restart lanes

M01/M03/M08, main baseline `d7bfffd974ce465fdc10af9ec9af9fb8673c6392`,
candidate `ab09834dfe59f6bbf0d31e2c5d4e8551fb6125f8`. The real Linux and Windows
provider-count UI steps pass (cold Dashboard plus Anthropic/Codex/OpenCode Manage).
Their later existing Alice/Bob and Windows restart lanes stop at
`product-team-create` / `create-real-team` with `Captured Host creation unavailable`.
Both harnesses still mutate the old `teams.createTeam` facade, then depend on
old runtime PID/inbox/run storage. That facade does route into captured creation;
its generic error alone does not identify the underlying refusal or prove that
raw Create is unconditionally prohibited. The actual new Host UI is the accepted
normal route and supplies its original readiness/creation flow. Translate the
harness without treating this as proof that the native refusal is already fixed.

Adapt only those existing scenarios and their nearest necessary helpers. Keep
four committed peer reads, distinct addressed runtime sessions, selected model,
normal Stop, and the Windows original member restart/tool/console/descendant
retirement proofs. Use normal existing controls and public captured Host reads;
preserve exact native PID/birth custody where an OS proof is required. No new
launch API, alternate execution, provider pins, deadlines or assertion removal.
Agent `workspace982` owns `windows-product-teammate-restart.mjs` and only the
needed additions to its existing `windows-product-host-ui.ts` helper. After
freezing its packaged Claude work, agent `pr1340` owns the Alice/Bob harness,
its existing peer-model/proof helpers and nearest controls; root reviews both.
Estimate 150–300 LOC per harness; complexity 6/10, reliability 8/10, confidence
7/10 pending actual native qualification. Keep the original failed receipts
under `evidence/ci-ab09834d/`; source/control checks cannot replace those native
journeys. Existing workflow definitions and mandatory gates remain unchanged.

Review of the pending inherited-route fix also identifies an existing Auto
API-key input that must be preserved: the Windows tool/restart fixture supplies
`ANTHROPIC_BASE_URL` plus `ANTHROPIC_API_KEY`, and the currently passing native
Claude lanes use that original selected environment. Capturing such a route as
an empty Bearer connection would clear its API key. Extend only the same private
captured material to retain this existing Auto input, with the same immutable
currentness/KDF/Windows environment guards; configured-compatible token policy
does not change. Verify API-key-only capture/catalog/SDK overlay and rotation
alongside the original four-input Bearer case. No new authentication mode or
durable credential field is introduced. Estimated additional delta 15–30 LOC;
complexity 3/10, reliability 8/10, confidence 8/10 before controls.

The Windows restart translation also updates the existing
`windows-product-native-identity.mjs` observer: private captured connection
credentials need not appear in the durable seed. Retain all SDK/broker/package
hashes and Main/actor identity checks, observe the original captured source
reference, and bind the local model/tool result to its unique nonce. This is
route/native execution evidence, not authenticated vendor inference; the shared
synthetic model server does not validate authentication headers.

The current Windows updater job `149335751212` and Linux updater job
`149335755112` fail before native execution on the same eight root TypeScript
diagnostics in three TEST fixtures. Complete management profiles must include
their existing profile/revision identities; a runtime-origin mutation must retain
its discriminant; budget-stop fake replies must satisfy the original JsonValue
port; descriptor Windows PATH is observed through its string-map type while
retaining the original no-POSIX-path assertion. Root owns those corrections and their
original finite tests. No production/profile contract, timeout or assertion is
relaxed; native updater execution remains unqualified. Estimate 8–15 LOC,
complexity 2/10, reliability 9/10, confidence 9/10 after compiler confirmation.

Alice/Bob source mapping identifies the pre-submit refusal precisely: its old
request lacks both `command` and `createdTeamReadiness`, required by the existing
`createLaunchedHostTeam` before dispatch. Original UI preparation supplies them.
The existing Host `message_send` also has a strict commandId/to/text contract;
its plain-text native input does not carry the fork-only envelope. Agent `pr1340`
will adapt the existing three TEST harness/fixture/proof files and nearest finite
controls. Four peer read proofs must bind real completed command receipts to
physical messages, admitted outbox deliveries, original native input success,
actual model observation and the two distinct native session/generation pairs.
Preserve human-seed/report correlation through captured IDs, not fabricated old
relay fields. Estimated TEST-only delta is revised to 400–650 LOC for that full
contract translation; no production protocol or assertion is weakened.

Notification job `149335748813` identifies exactly 20 changed `src` files that
fail the existing production formatting gate. Apply the repository formatter
only to those reported files, preserving behavior and the source-size ratchet.
This is required qualification cleanup of the existing migration diff, not a
repository-wide format pass. Compare parsed TypeScript syntax before/after and
retain the existing compiler/control receipts for unchanged behavior. Any frozen
file cap must be satisfied through the nearest existing owning helper, without
adding exemptions or formatter suppressions.

The required formatter exposes only two size violations: `agentBackend.ts`
804/800 and `ProviderConnectionService.ts` 1754/1753. Move the existing
sender-refusal diagnostic unchanged into its existing sender-context helper;
move the existing shell-before-process environment lookup unchanged into the
existing runtime-environment helper, keeping the service delegate. This retains
ownership, predicates, ordering and error handling while satisfying both gates.
No new abstraction, exception or behavior is added. Estimate 25–35 moved LOC;
complexity 2/10, reliability 9/10, confidence 9/10. Compare the moved bodies and
run the existing affected controls, scoped compiler, formatting and size guard.

The formatting-only comparison passes for all 20 reported files after ignoring
redundant parentheses while preserving parsed operator/child grouping. The two
helper extractions pass independent source review, the original 115/115 tests,
fast lint and the scoped compiler using the original root options (3.460 s).
The source-size guard passes; the existing provider service cap is lowered from
1753 to 1748. The inherited route/API-key cohort passes 45/45, the original SDK
handoff 5/5 and strict Host build. Full workspace/native qualification remains CI.

The packaged Claude harness is reviewed and frozen: original public read-only
Host evidence binds normal config-only Create/Save, Launch, Composer, Stop and
Quit to the selected model and original processes. Its Node controls pass 22/22
plus the four public-read boundary cases; original preflight Vitest passes 20/20.
Desktop tooling compilation passes. These are harness/control results, not
Windows native inference. The failed old Windows Settings artifact
`16433090699` shows a verified catalog but no green compatible status. Source
mapping confirms that its successful catalog retained `statusCheckErrorCode`
and renderer reconciliation therefore cleared authentication; the already-tested
successful-projection fix addresses that specific inconsistency. Native rerun
must still establish the observed UI result.

The Windows restart translation passes independent source review and its
16/16 original/extended finite controls, zero skips, with all five helper/control
hashes retained. It uses ordinary Create, Member Detail Restart, Composer and
Stop; checks original Team/run selection, changed member generation, native
SDK-to-broker-to-Main process birth identity, held tool descendants, hidden
console/focus and retirement of both captured broker generations. Existing
foreign-Team/quiet-period assertions stay in their original separate console
scenario. Scoped lint passes with the pre-existing `no-unsafe-finally` warning.
Actual native Windows execution remains unqualified on this unpublished batch.

The equivalent OpenCode fixture export repair was independently published as
`2ad8002cea54f97d2535956a5351e314910e79c9` (parent `ab09834d`). Adopt that
commit without duplicating its change; only reexport ordering differs from the
locally tested fixture. Preserve every other pending file during integration.

Alice/Bob setup mapping identifies one further M01 prerequisite on the same
main baseline and candidate `2ad8002c`: an installer invoked after first cold
Host selection can report the binary installed while explicitly requiring an
app restart before Team use. The old fixture ignored this state. Agent `pr1340`
will perform the normal setup Close and restart once only for that exact existing
installer outcome, before any Team exists, keeping the same isolated profile,
installed binary/version/hash and normal launcher. Require launcher/process-group
retirement and the old CDP listener closed before restart. No binary override,
manual Host selector, new installer policy, deadline increase or native PASS is
introduced. Public window Close is setup-only; the actual Team journey continues
through physical UI controls. Estimate 60–80 TEST LOC; complexity 4/10,
reliability 8/10, confidence 7/10 pending the original native lane.

The Alice/Bob translation is now reviewed and frozen across its five TEST files.
The original Node fixture gate passes 30/30 with zero skips or cancellations,
including seven Host controls. Root's scoped compiler first identifies five
strict diagnostics (one widened observation tag and four possibly-undefined
reads); explicit typing/presence checks resolve them without casts. The same
original root options, two helpers and two existing test imports then pass.
MJS syntax and scoped lint pass; only the retained cleanup warning remains.
Independent source review verifies the original instruction producer and strict
native tool receipt, four physical peer proofs, two original human/report
correlations and same-session/generation terminal success. The setup-only normal
Close/restart requires natural launcher/group/CDP retirement and retains the
installed binary path, version, SHA256, device/inode/size. It is not evidence of
business relaunch. Actual Linux Electron execution remains required after this
publication; source and TEST controls do not qualify that native journey.

### M03/M12/M16/M18: retain the selected project family through stopped import

Baseline main `314f7aff` retains the existing saved-project Schedule contract.
Candidate `e5699781` fails that original history scenario on Linux, Windows and
macOS: its ordinary Schedule UI saves the task in project A, then the legacy
dispatcher reaches the correct Host-default no-fallback admission and performs
zero runtime launches instead of the one selected-copy attempt. Source review
also establishes that the current single-record stopped import refuses the
logical index and cannot preserve its project-copy relations or tasks. The first
named production-export control reproduces that exact refusal before publication. Work
continues on `120f98dd` without changing the independent CPU diagnostic work.

Extend the existing explicit stopped-import owner for one captured family,
preserving original aliases as provenance, work-context/task identities and
immutable source snapshots. Publish through the same import journal and Host
project-context owner; Schedule must use the resulting Host selection and its
existing captured scheduler. Never extend a previously published single-record
intent, reselect a different copy on retry, create a second registry, acquire a
background legacy grant or rewrite source archives. Keep the original release,
currentness, replay, namespace and native launch admission guards.

Estimate 1000–1600 net production LOC plus 500–800 focused controls and 250–450
TEST adaptation LOC; complexity 7/10, reliability 7/10, confidence 6/10 until
the original native lanes pass. First prove family publication/replay, exact
A/B task separation, source/owner drift refusals and one original selected-copy
attempt through the existing schedule path. The positive TEST family will use
valid never-launched saved products with the same aliases/tasks/history; retain
the old unverified synthetic session as an explicit negative import control.
It is not proof of native-history restoration. No assertion, timer, workflow
gate, permission or source-size cap is relaxed.

Intermediate independent review identifies one introduced replay edge: existing
family purge retires children before the parent. Cold import attachment must
skip an already published, proven-retired child and continue attaching surviving
original products; it must never recreate that child. Add the corresponding
cold partial-retirement and held-family Host admission controls, preserving the
pre-existing single-record import semantics after physical retirement.

Main review identifies two related continuation requirements before this batch
can qualify. Reconstruct the exact ordered family request from its immutable
receipt on explicit Retry; the existing Host request-digest guard must continue
to reject an omitted or changed child reference. Also preserve explicit Edit/Save
of an existing schedule ID: Main may bind it only to that persisted legacy
team's already published stopped import, with authenticated foreground/context,
original schedule revision and active-run checks. Derive this through the
existing schedule admission, without a public arbitrary-team retarget field,
automatic background migration, new scheduler owner or loss of run history.
The old persisted schedule has no stopped-source identity of its own, so explicit
rebind additionally requires the still-present original source directory and its
matching sourceId. An absent or replaced source cannot adopt a same-name receipt.
Normal import retains that source; the separate source-gone import Retry contract
remains unchanged.
The Main schedule capture also reuses the existing no-enlargement check for a
single-record receipt. A later nonempty source family must hold explicit Update
before target capture, just as it holds the original stopped-import action; the
renderer is not the authority for this invariant.

The existing history TEST fixture is being translated in its original owning
script, estimated approximately 1000 changed TEST LOC. Its old OpenCode-denying executable
cannot prove the normal Host runtime. Use the pinned ordinary Claude SDK/Auto
route and existing controlled model server for this project-affinity scenario;
this does not qualify OpenCode. Keep the same logical family, aliases, work
contexts, task/history identities and every meaningful settings/HTTP/MCP oracle.
Count exactly one selected-copy Team launch using its original generation,
physical native PID/birth/cwd and actual model/input effects; readiness remains
separate. No registration-only success, new unrelated replacement team, timeout
change or weakened assertion is accepted.

The final history harness attribution revision is 962 changed TEST LOC and has
independent source review. Its nonce tool executes inside the same original
scheduled lead input; the tool result, launch/member/generation/input, terminal
success and native SDK PID/birth are joined to the original Host ancestry on
POSIX or the existing broker/Main custody witness on Windows. Alice retains
readiness/owned-custody and no-input checks without assigning her a PID by
exclusion. Physical Stop waits for every actually observed SDK/broker identity.
The original strict scoped harness types, fast lint and diff check pass. Native
CI is still pending; the retained HTTP/MCP body awaits its owning compatibility
batch and is not qualified by this source review.

Family source validation before publication: original strict Host production
build succeeds; the existing stopped-import/project-context cohort passes 58/58
without skips, including real route Retry after source/staging removal, held
project admission and cold partial retirement. Main source controls pass 33/33;
handoff/renderer/capture controls pass 41/41, followed by 7/7 final schedule-source
capture controls after independent-review corrections. Scheduler ownership and
metadata concurrency controls pass 95/95. Fast lint has zero errors and five
unchanged Launch dialog warnings; source-size, provisioning architecture and
diff guards pass. The owned family production delta is 581 net lines before the
separate scheduler extraction. The diagnostic Main type closure is not qualified:
its correctly located config retained all original compiler options but the
process was killed without diagnostics. Two bounded attempts to collect the
large actual Launch dialog test file ended with closed workers before tests ran.
The actual Save assertions, full typecheck and original three-platform Electron
journey therefore remain required in current-source CI; the scoped controls do
not substitute for those results.

Independent final source review approves all eight Host production files and
the ten Main/UI production files at their recorded hashes; the scheduler owner
was reviewed separately. The review confirms immutable family reconstruction,
all-products visibility, exact original retry, surviving-child reconnection,
existing-source schedule capture and explicit Save sequencing. These approvals
retain the pending native/full-type/Dialog execution limits above.

### M18: preserve the published HTTP/management client contract on the captured Host

Baseline main `314f7aff` (also PR1330 current `c793`; candidate `e1e4a6a`)
documents `POST /api/teams`, `/:team/launch`, `provisioning/:runId` and project
board routing in CHANGELOG and per-project-team-targets; actual controller/MCP
consumers call these routes. The original history Electron scenario reaches
those old handlers after Host import, while they still use legacy filesystem/
provisioning owners. Generic Host operations alone do not repair that external
contract. Reuse the existing captured `HttpAgentBackendScope`, Host creation,
launch, project and receipt ports and shared pure projections, with no renderer
imports in Main, second registry/auth service or duplicate launch protocol.
Preserve existing URLs, refusal semantics, same project-family/history and
original target identity. Host writes require one client command identity
threaded through parser/controller/MCP; response uncertainty and retry retain
the original source fingerprint/roster receipt rather than rereading defaults.
Explicit old-owner paths remain separate, and unavailable/ambiguous Host targets
never fall back to legacy writers. With the approved shared-first launch
extension below, estimate approximately 600–710 new production LOC plus
929 mechanically moved shared protocol/projection LOC and 560–650 test LOC;
complexity 6/10, reliability 8/10, confidence 7/10 pending owner controls
and the original native HTTP journey. MCP board writer parity remains separate
and is not claimed by this management HTTP batch.

Shared Create then Launch must remain one ordinary HTTP launch at the existing
URL. GET exposes the captured original roster replacement DTO
`roster: { expectedRevision, members, savedSettings }`; the client supplies that
unchanged DTO with its stable launch command. The adapter derives only
`${launchCommandId}:roster`, reuses the existing roster CAS submission and exact
expected-payload lookup on an uncertain result, and passes its original receipt
to the existing launch submission. No `initial: true` shortcut, fresh-default
reread on retry, separate endpoint, journal or owner is introduced. The existing
`createHostTeamRoster` moves mechanically to core (approximately 134 additional
lines); first per-project launch keeps its existing preparation producer. This
approved extension adds 100–180 production LOC and 100–180 focused test LOC for
first shared launch, lost acknowledgement, changed original intent, currentness,
refusal and saved-source pinning. Previous HTTP checks cover their earlier
snapshot only; this extension requires its own verification.

### M01/M15: show the captured compatible connection in Settings

The original packaged Anthropic workflow `48620234544`, job `149416189141`,
checked out exact `e1e4a6a286470b8d0669a9c30e59c4eda7a963c0` and failed at the
unchanged Settings verified-status wait in `run-packaged.mjs:393`. Its retained
evidence records one authorized `GET /v1/models`, the saved loopback endpoint,
the original packaged Main/Host identities and no renderer errors. The displayed
summary became `Using API key` plus `Runtime: Anthropic-compatible`; the latter
is the secondary runtime label. The captured status retains `connection: null`,
so the existing usage-label function missed its qualified backend identity.
Recognize the existing `anthropic-compatible` backend in that function while
preserving the independent authentication, checking and colour guards. Add a
nearest dialog regression for the captured status with no legacy connection DTO.
This is a bounded presentation correction, estimated below ten production LOC
plus one focused control; no E2E selector, timeout, launch proof or status authority
is changed. The real packaged workflow must still qualify the resulting commit.

The original label helper was mechanically moved to a 37-line owner-local module
to preserve normal formatting and the frozen dialog size cap (3059/3088 lines).
On those final bytes, four targeted dialog controls pass: captured compatible
status with both authentication outcomes, existing catalog checking and existing
API-key mode. The other 52 cases were deliberately filtered, not claimed as
passed. Scoped fast lint passes; no selector or provider-status contract changed.
Receipt: `evidence/anthropic-status-label-final/receipt.json`. Actual packaged native
qualification remains pending on the published candidate.

### M18: preserve the external MCP board contract with a captured Desktop actor

The published external MCP registration and original history scenario expose
`task_create`, `task_list` and `message_send`. Their existing legacy filesystem
routes cannot substitute for the captured Host after an explicit family import.
The existing public connection context contains expectations, not authority;
loopback and client-supplied actor fields cannot grant a Host principal. Preserve
the actual external registration path with one private capability owned by the
existing Desktop external-connection composition. The trusted original renderer
Copy action receives the registration credential through its authenticated IPC;
ordinary public discovery/info and shared provider environment remain nonsecret.
The dedicated MCP child enforces registration authorization before session/tool
handling and receives a separate private bridge capability. Main admits that
bridge against its original child and captured context, supplies an original
currentness guard to the existing Host operation, and rechecks after awaited
work. Closing a context prevents new effects before draining admitted work.

Reuse a dedicated strict `ApiKeyService` instance, as in PR Monitor, for one
encrypted connection record. The same root after an ordinary app restart keeps
its registration credential; an explicit root/context change revokes and replaces
it, and returning to an earlier root cannot resurrect its previous credential.
Replacing the child rotates only its private bridge. Locked/unavailable secure
storage holds this authenticated connection truthfully; no plaintext/AES fallback,
new credential registry, authentication service or token in public info, common
environment, launch-spec hashes, runtime profiles or provider configuration is
introduced. Existing unrelated standalone/explicit old-owner MCP use remains
available. This does not claim to authenticate the separate trusted-local HTTP
API, and native lead authority remains on its existing authenticated endpoint.

For exactly the three existing tools, the private Main bridge delegates to the
captured Host selection and existing project/command owners. `from`/`createdBy`
may describe the Desktop user or be absent; they cannot impersonate a native
lead. Preserve `task_list` filters, ordering, review and limit semantics through
the existing `readQueries.listTaskInventory`: add a finite inventory projection
to the existing `team.tasks.list` RPC and Main read facade, mechanically reuse
its existing schema, and keep signed-page/bounded DTO checks. No additional Host
method, capability, filesystem writer or selector is needed. Other board tools
keep explicit old-owner eligibility until separately qualified.
Host writes also retain the original opaque execution selection as
`expectedBoard`; the existing logical/project resolution must match it on every
attempt, so purge/recreation cannot redirect the same command to another copy.
The existing controller currently handles HTTP 503 before reading the machine
code and retains only object outcomes. Preserve status-based retryability while
also carrying the validated bridge code and finite string outcome through that
same error and client refusal. A real wrapper control must prove one POST, no
fallback, and an explicit retry with identical command/target/body after an
uncertain response; this adds no endpoint, automatic replay or owner.

The authentication portion is estimated at 450–650 production LOC and 250–350
focused test LOC; the complete three-tool batch is approximately 800–1100 new
production LOC, including 120–180 inventory wiring/projection LOC, about 20
mechanically moved schema LOC and 220–320 bridge/controller/dispatch LOC.
Complexity 7/10, reliability 8/10, confidence 7/10 pending original-registration,
restart/revocation, forged-actor, stale-child/context, request-currentness and
actual external board controls. Source reviews and focused controls do not
replace the original native HTTP/MCP journey on the final candidate.

Review confirmed an existing explicit-legacy consumer: its native OpenCode HTTP
client receives the shared MCP URL and public profile context, with no Desktop
credential. Preserve that intentional old-path baseline without weakening Host
admission. Capture the existing Main backend owner (`selected`, `isCurrent`)
before preparing the dedicated child and recheck it after any vault await. The
child's immutable `AGENT_TEAMS_MCP_BACKEND_OWNER` is `host` or `legacy`; missing or
stale Main capture is held, and missing Host grants never imply legacy. Host
mode requires both private grants and refuses any legacy board response, even
when that response is positive. Explicit legacy mode receives neither grant and
retains its original ingress behavior. The same captured mode feeds ingress and
controller routing, while unbound standalone and bound STDIO retain their
existing paths. Include original owner currentness in bridge capture, read and
after-await admission. This reuses the existing owner and supervisor, adds no
backend switch, registry, service or common-environment credential, and requires
focused missing-grant, owner-drift and explicit-legacy transport controls.

Explicit legacy startup needs no new grant or secure-store read. Every explicit
root/context change still performs strict registration rotation, including in
legacy mode: locked storage truthfully holds that transition. This prevents a
legacy-only A→B→A transition from resurrecting an earlier Host registration,
without a second tombstone or credential owner.

### M18: retain the original aggregate-ready board witness

Host project-context publication currently reports a materialized child as ready
even when its first launch never reached native aggregate ready; the existing
legacy project-context launcher publishes board history only at progress state
`ready`. Retained per-member `everReady` flags can describe disjoint ready
intervals and are insufficient. Add one optional bounded original-cohort witness
to the existing `TeamLaunchRecord`, written by its existing owner only after one
coherent aggregate-ready observation and the unchanged original definition,
attempt and generation fence. Preserve the witness through Stop, failed relaunch,
later live additions and restart; validate its original captured cohort,
team/project and capture scope.

The existing `board: true` read exposes readonly `boardReady` derived from that
retained witness or the already validated published stopped-import origin. GET
never writes or qualifies history; absent historical proof remains incomplete.
There is no new journal, registry, signature, process or owner. Approved scope is
145–220 production LOC (70–110 original writer/validator and 75–110 readonly
projection/schema) plus 120–170 test LOC; complexity 6/10, reliability 8/10,
confidence 7/10 pending controls. Negatives cover disjoint `everReady`, first
failure and poisoned/foreign/stale capture. Positives cover a complete original
cohort followed by Stop, relaunch failure, live addition and restart, plus the
valid imported-ready origin. This M18 compatibility correction does not qualify
the native E2E journey by itself.

The existing HTTP launch contract inherits its provider when an effort override
omits `providerId`. The Host adapter currently validates that effort as Anthropic
before capturing the original source and can reject valid Codex `xhigh`. Move
the existing pure effort-level utility (approximately 80 LOC) to the Host's
public pure module and keep Main's shared re-export. Only a trusted captured
per-project Host launch without an explicit provider defers the provider-specific
check; it still admits only the existing finite effort union. Legacy/shared
parsers retain their behavior, and shared launch uses its original caller roster.
The existing definition-settings owner validates source plus override before any
selection/index/registry write, and same-command replay retains the original
selection rather than reading newer defaults. Approved delta: 20–35 behavior LOC,
approximately 80 mechanical LOC and focused Codex-positive/Anthropic-negative
controls, including zero effects and original source/retry preservation.

The existing UI launch helper turns an uncertain transport/result into a plain
Error, losing the original unknown outcome and command at the HTTP boundary.
Retain its human messages through the existing `HostTeamOperationError` with an
optional display message, and type only unknown capture/start results. A context
loss after committed Create or project preparation must retain HTTP 503,
`unknown` and the original command; it must not become an ordinary 409 refusal.
This approved 15–25 behavior LOC exception to the mechanical helper move uses
the existing error and adapter owners, without automatic replay, a new protocol
or message-string parsing. Add late committed Create/prepare/start controls and
strengthen same-intent lost-ACK assertions to include status, outcome and command.

The private MCP credential dependencies also require explicit TEST-only ports in
the existing shutdown and provisioning composition fixtures. Preserve their
original admission, drain, child-stop and zero-native-launch assertions; these
seams do not qualify secure storage or authenticated transport. The separate
strict-vault/IPC/Copy and real HTTP-ingress controls remain the auth evidence.

Independent bridge review requires accurate post-effect outcomes: a malformed
result after an observed completed write, or original authority closing after
the callback has dispatched that write, retains HTTP 503, `unknown` and the
original command. Initial authorization/admission refusals remain no-effect.
The dedicated private MCP child must also refuse an unavailable/null board
lookup before any legacy file handler; a missing response does not establish an
old owner. Preserve explicit old-owner behavior through captured composition
policy, rather than treating a request name or a public context header as
authority. Controls retain one original POST and explicit same-command retry.

The controller error and MCP refusal must also retain the original command ID:
copy only the existing bounded 1–256-character string without NUL/CR/LF at both
boundaries, and extend the existing lost-ACK assertion. This approximately
eight-line correction adds no protocol or retry operation.

A write whose original POST loses its response through network, timeout or
empty transport also retains `unknown` and its validated original command at
the existing app-routing catch. Keep known structured refusals and read behavior
unchanged; approximately ten LOC plus the existing one-POST lost-response
control cover this boundary without automatic replay or another owner.

The original project-history HTTP assertion needs a 25–35 TEST LOC correction:
failed status alone does not establish unresolved native ownership. A fresh
same-generation alive/pending observation retains the original HTTP 409 and
zero reservation. Otherwise require exact failed/released/not-attached state,
terminal inputs and resolved interactions, or proven no allocation; unknown
ownership still fails. Preserve the original project-copy and launch assertions.

For the existing MCP portion of that native journey, use ordinary Settings
Other Copy, the actual clipboard configuration kept in private test memory,
and the SDK StreamableHTTP client with its Bearer registration on the same app
context. Keep the existing project A/B, shared-board and UI isolation assertions.
The old external `from: lead` becomes an explicit forged-actor negative with no
effects; the legitimate Desktop user targeting never-captured B must receive a
definite refusal with unchanged A/B inbox/outbox/native effects. This does not
claim external offline enqueue; positive native peer delivery remains the
original Alice/Bob scenario. Linux uses the existing disposable D-Bus/GNOME
keyring and `ownedKeyringReady` contract, without `basic_text`, gate or deadline
changes. No registration credential enters public evidence or common runtime env.

Keep the never-captured B negative immediately after the original family import
and budget check, before the first scheduled native turn: the later launch
settings scenario creates real captures for B. Move only actual Copy/auth client
setup and this negative; do not move task writes or add a native input. The later
MCP section retains forged-lead, A/B tasks, shared-board and UI assertions. Pin
the same client/context throughout and fail on context change instead of
retargeting automatically.

### Preserve the approved cutover scope after the main documentation merge

Incoming `e8d2477` merges main `314f7aff` onto `b86764a` and changes only three
documentation files. Its conflict resolution omitted the explicit Stage 1 §0
and #982 acceptance pointers from AGENTS.md/CLAUDE.md. Restore those exact
owner-scope paragraphs from `b86764a` while retaining main's new node-or-bun
guidance. This corrects a documentation merge regression, with no runtime,
workflow, scenario or product-scope expansion.

### Preserve the original catalog audit deadline while integrating the external test fix

External `40ec92a` changes only `catalog.test.mjs` for the same response-finish
audit race. Combine its exact 16/4 endpoint-per-scenario and native-response
assertions with the already scoped 4/4-tested audit join inside the original
12-second request deadline. Do not retain the separate additional five seconds;
keep delayed, never-finished and replaced-request controls. Capture the current
test bytes before editing and leave the other three diagnostic TEST files
unchanged. This does not qualify actual Windows CI: its known isolated build
failure reports a missing C++ compiler, while the particular absent environment
key remains unestablished.

The diagnostic five-file snapshot records 176 changed HTTP TEST LOC, successful
fast lint, original strict history type closure and diff checks. Its merged
catalog controls pass 2/2 under the original 12-second deadline with the stronger
exact endpoint assertions; unchanged platform controls pass 2/2. Receipt:
`evidence/http-diagnostics-40ec-final/receipt.json`. Independent root source review
and actual native qualification remain separate.

### Alice/Bob: bind the post-restart witness to the current original Host

Before edits, approve a bounded 90–130 TEST LOC correction in the existing
environment helper and original Alice/Bob script. Retain the initial actual
installer version 1.19.4 and canonical executable hash/device/inode evidence.
Replace only the post-restart installer-cache version/path assertion with ready
V1 plus the real original Main PID/birth, live Host argv/profile, current pointer
and descriptor/profile digests, and the same pinned native management/template
path/hash/protocol 1.19.4. Match any published public source revision to its live
index and recheck original identities. There is no new wait, input, production
actor or package selection. Negatives cover wrong digest/owner, stale pointer
and wrong pin; the original native scenario must still qualify the result.

Independent source review found that digest-only rechecks would accept a
same-byte replacement of an original selection file. Retain its original file
identity in the same witness map and add a same-byte replacement negative,
without changing the scenario, deadline or production selection.

Final frozen three-file witness: 11/11 file/protocol controls pass with no skips,
the original strict helper type closure and scoped fast lint pass, and diff
checks are clean. Lint retains one unchanged cleanup warning. Independent source
review approved the original metadata retention and actual Main/Host binding.
Receipt: `evidence/alice-source-witness-final/receipt.json`. These controls do not
qualify the pending original native Alice/Bob journey.

### Retain the existing scheduler outcome type in its test fixture

Current `40ec92a` updater jobs `149471413747` and `149471418152` both report
the same strict TypeScript failure at `SchedulerService.test.ts:616`: a mock
widens the existing `skipped` outcome kind to `string`. Narrow that TEST literal
to the existing `SmartScheduleOutcome` contract without changing production,
assertions or scheduling behavior. The earlier 95 owner controls remain scoped
runtime evidence; they did not establish full test typing.

The final scoped lint also reports three existing explicit-any sites in that
same owned scheduler test (lines 221/318/319). Type the fake executor from
`ConstructorParameters<typeof SchedulerService>[1]`, remove the two unnecessary
`saveSchedule` casts and await the typed calls. This is a three-site TEST-only
correction; production, assertions and lint policy are unchanged. Verify the
existing focused lifecycle control and rerun scoped lint.

That correction passes the existing start-lifecycle case (other cases filtered)
and final 16-file fast lint with zero diagnostics, with all 16 source hashes
unchanged. Receipt: `/tmp/pr982-root-batch-final-checks.json`. The separate
canonical full root type attempt ended by SIGKILL after 47 seconds without
diagnostics, retaining all 9,533 input hashes; it is not a typecheck PASS.

### External MCP connection: frozen scoped qualification

The auth portion is frozen in 32 files at
`evidence/external-mcp-auth-final/receipt.json`: production +682/-119 LOC
(including the 79-line mechanical health extraction), TEST +1098/-195 and docs
+42/-3. The larger TEST delta includes captured-owner controls and parameterizing
the original bound HTTP case: explicit legacy retains its successful work-sync,
report and heartbeat assertions, while Host refuses a non-Host board target
without fallback. Supervisor remains 1380/1400 lines.

Direct Node 26.12.1 qualification passes: current vault/owner/IPC plus original
shutdown 27/27; fresh original MCP bundle and real HTTP transport 10/10; unchanged
canonical MCP production and test type configurations; named provisioning
admission 2/2 (480 filtered); final scoped fast lint with two unchanged renderer
warnings, controller syntax and diff checks. Earlier Copy/IPC 34/34 and original
supervisor/core 51/51 remain separately scoped, overlapping evidence. Native
Electron Copy with the real OS keychain and canonical full root typing remain
separate pending gates; no native result is inferred from these controlled tests.

The native history negatives also need a complete outbox observation: public
inbox/queue projections omit orphaned or `not_admitted` delivery records. Add
35–45 TEST LOC using the same captured profile `owner.storageRoot`, retained
canonical-root identity and original Main/Host currentness. Bind each A/B path
to its exact snapshot team name, enumerate the whole bounded outbox, refuse
links/non-regular or changing files, and compare names/digests plus absence
versus empty-directory state. Retain the existing inbox/queue/native assertions;
no new API, mutation or private-content diagnostic is introduced.

Final history auth/prerequisite source (history SHA `96df8f6330dfec65`) passes
independent review. The unchanged strict history/Linux-session type closure,
two-file fast lint, Node syntax, YAML/actual SDK-export and diff checks pass in
6.2 seconds with source hashes unchanged. Actual Copy uses the original owned
debugger and native clipboard, without enabling public CDP. These checks do not
qualify the pending native journey; current `40ec92a` history fails earlier at
the original stopped-import `source-unreadable` refusal, before this new MCP path.

### Add Schedule: admit the original saved-product forms without weakening custody

Current `40ec92a` native history jobs `149471409827` and `149471410307` fail
Add Schedule with `source-unreadable` before Host publication or a native turn.
Source diagnosis identifies three original writer outputs rejected by import:
`TeamDataService.replaceMembers` preserves a canonical retained `team-lead` in
the config-less logical roster; `updateTeamConfiguration` uses `config.name` as
the display label; `TeamMetaStore` persists parsed `reviewFlowSettings` or null.
Correct only `LegacySavedTeamNativeIdentity.ts` and
`createLegacyStoppedTeamSource.ts`, with actual writer/source-family controls.
Estimate 35–65 production LOC and 100–160 TEST LOC, low-to-moderate complexity
and high confidence in the source diagnosis, pending native qualification.
Keep directory/owner/native-session identities and release custody unchanged;
require one bounded canonical lead and the existing valid label/review-flow
shapes. Foreign native IDs, duplicate/removed lead and malformed metadata remain
negative controls. A source-level correction is not a whole native PASS.

The original two-file source-family cohort now passes 62/62 with zero skips in
18.637 seconds after two intended actual-writer RED cases; three-file fast lint
passes in 2.319 seconds, with source hashes unchanged. Root and independent
source review approve the bounded admission correction. Receipt:
`evidence/import-format40ec/receipt.json`. These controls establish valid saved
records and immutable board staging, not the separate logical-policy inheritance
fix below or a native history PASS.

### Windows Create: retain a bounded observation of the original failed action

The current `40ec92a` Windows Restart artifact reaches `create-real-team`, accepts
the member JSON, then times out reading the exact original `Create` button before
any Create click. Its retained UI steps contain no final button state; source
alone does not prove an alternate label. Add a failure-only diagnostic to
`windows-product-host-ui.ts` and its existing control file: one guarded CDP read,
closed bounded button/status facts in the existing `uiSteps` artifact, then
rethrow the original error. Unknown/read failure remains unavailable, not a
fabricated absent button. Estimate 45–65 TEST implementation LOC and 35–55 control
LOC. No raw DOM text, secret, environment/profile content, new wait/timer,
mutation retry or selector/label acceptance change. Controls must preserve the
original error, zero mutations and finite private-data-free projection.

Final two-file diagnostic is independently approved: original Node controls
pass 10/10 with zero skips in 1.73 seconds; scoped fast lint passes in 2.45
seconds, source hashes unchanged and diff check clean. Immutable receipt:
`evidence/windows-create-failure-final/receipt.json`. The exact Create selector,
physical input, original error and native deadlines are unchanged. The pending
native Windows result must establish the actual unavailable-button cause.

### Imported logical review policy: retain the original saved state and inheritance

The D7/`314f7aff` baseline persists the logical team's review policy through
`TeamMetaStore` and applies that saved policy to future project copies. Read-only
review of the candidate import found the logical board metadata retained but
`HostProjectReviewFlow.setting()` reports `saved: false` when its native setting
journal is absent; `synchronizeHistory()` then returns without inheritance.
Correct this existing behavior through the validated stopped-import snapshot/
`importOrigin` and the existing `HostProjectReviewFlow` owner. No new store,
synthetic command or GET-side migration is authorized. The concrete bounded
file/LOC plan is recorded before its implementation. Required controls distinguish
absent, explicit null and nondefault policy; retain read-only GET, future-copy
inheritance, original restart/replay and precedence of an actual later command.
Malformed, foreign or unavailable original import proof remains held. This is
source parity work, not a claim that native history has passed.

Concrete bounded plan: `createLegacyStoppedTeamSource.ts`, existing stopped-import
`contracts.ts`/`FileStoppedTeamImport.ts`, `HostProjectReviewFlow.ts` and its
composition, about 60–95 production LOC. Carry one optional nullable known policy
only for the logical per-project snapshot through its existing digest/intent
origin; retain `readOrigin` authorization, publication and destination guards.
Missing native setting may consult that original proof, while a real later
command remains authoritative and missing/corrupt later state must not resurrect
the imported policy. Reuse current history synchronization/context preparation
for effects. About 140–220 TEST LOC in existing stopped-import/source controls
cover absent/null/nondefault import, read-only GET, actual future preparation,
cold replay and real overrides/refusals. No new file, journal, store or owner.

The original imported baseline is also readable while the first policy journal
is `prepared` with sequence 1: keep that pending original command visible so
ordinary Retry can finish it. Missing native setting with any completed journal,
or a prepared sequence greater than 1, remains held; it cannot resurrect the
imported baseline. The existing project-team test fixture may forward its
optional `importOrigin` port in 4–5 TEST lines, so future-copy controls execute
the real preparation path rather than a substitute policy writer.

The first frozen policy validation attempt using the canonical strict Host TS7
compiler exits SIGKILL (-9) after 111.16 seconds without diagnostics. The installed
JavaScript TypeScript 5.9 compiler with the same strict project and a 512 MiB heap
then exits -6 after 12.45 seconds with an explicit V8 heap-limit failure. The 740
source hashes and tsconfig remain unchanged. Neither attempt qualifies the new
policy; partial emitted files are not a successful compiler gate, and its actual
behavior controls remain pending a valid build.

The unchanged strict Host project then completes with the installed JavaScript
TypeScript 5.9 compiler at a bounded 768 MiB heap: exit 0 in 23.16 seconds, all
740 source hashes and config unchanged. This produces current artifacts for the
focused behavior controls; the canonical TS7 CI compiler gate remains required.

Final policy delta is five production files (+36/-1) and three existing TEST
files (+149/-2), independently approved by root and the HTTP owner. With that
strict build, 45 original Host cases pass; the remaining new foreign-child
negative passes after correcting its empty-directory assertion to require no
target products/records, for 46 distinct passing cases. Main source controls
pass 36/36. The unchanged strict TS7 closure for the two affected Host test files
passes in 2.378 seconds; eight-file fast lint passes without diagnostics in
3.357 seconds, and diff check is clean. Frozen source/evidence receipt:
`evidence/imported-review-policy-40ec/final/receipt.json`. The canonical full TS7
gate and original native history journey remain unqualified by these controls.

### Fresh Anthropic packaged evidence repeats the pending usage-label correction

On `40ec92a`, run `48635716019` / job `149471415159` fails the original Settings
verified-status predicate before Create. Its final observed summary is
`AnthropicUsing API keyRuntime: Anthropic-compatible`, with the compatible card
selected, cleared token input, one authorized `/v1/models` request and no renderer
errors. This is the same mismatch addressed by the frozen three-file usage-label
correction and its scoped 4/4 controls; no new source fix or timeout/selector
change is justified. Later status/Create/launch checks were not reached and
remain required on the published corrected candidate.

### Packaged OpenCode V1: join the current Host source to the original installation

On `40ec92a`, run `48635716131` installs the actual app-managed OpenCode 1.19.4,
retains its binary and manifest hashes, exits cleanly, then the cold restart
returns ready `captured-host` V1 with a source revision and intentionally no
installer version/path fields. The old version-field assertion fails before
catalog qualification. Correct only `packaged-installation.mjs`,
`packaged-verify.mjs` and their existing `packaged.test.mjs`: about 100–145 TEST
implementation LOC and 70–110 focused control LOC. Retain an original physical
binary/manifest pin at installation; reuse the unchanged read-only
`readPeerInstalledSelection` file witness, the existing captured status owner
checks, and the existing packaged Main/Host PID/birth bracket. Require the current
descriptor/profile, management/template native pin and any published source
revision to match that original installation and the staged Host artifacts.
The initial unpublished seed stays immutable; do not recompute credential
fingerprints. Preserve raw status and derive a separate qualified V1 version
only after this join. Keep the original cold-new-process, installer, cleanup and
V2 assertions; add no public API, wait, retry, launch or new process-environment
reader. Controls must reject missing/mismatched current source and same-byte
binary/manifest replacement. Native Windows qualification remains pending.

The named V1 control reproduces the original missing-version refusal, then the
focused existing-file cohort passes 15/15 with zero skips in 0.867 seconds.
Three-file fast lint passes in 4.36 seconds; syntax and diff checks pass, with
source hashes unchanged. The finite controls exercise actual temporary file
identity reads and the existing packaged ownership observer, including missing
proof, foreign staged owner, stale publication and identical-byte replacement.
Immutable source/evidence receipt:
`evidence/opencode-v1-current-source-final/receipt.json`. Root independently
approves the final three frozen files; the original native Windows packaged run
remains required.

### Captured Team preparation: keep the existing unit fixture at its owner boundary

Current `40ec92a` frontend2 job `149471429468` fails three existing
`desktopTeamPreparation.test.ts` cases before their probe assertions. The fixture
mocks feature initialization, bindings, authorization and facade effects, but
leaves the newly required Anthropic `refreshLaunchConfiguration` owner real;
its uninitialized descriptor/handle map correctly refuses the request. Add only
the missing owner spy to this existing TEST fixture. Preserve supersession,
navigation and original cleanup assertions; verify the exact captured context,
handle, project/provider inputs and guard revocation across an awaited refresh.
About 35–55 TEST LOC, no production change, timer increase or synthesized native
outcome. A deferred-refresh context-change control must reach no facade effect.

The unchanged original file plus one new guard case passes 14/14 with zero skips
in 10.462 seconds; one-file fast lint passes without diagnostics in 1.609 seconds,
and diff check is clean. All four recorded source inputs remain unchanged. The
patch is 35 TEST lines; receipt:
`evidence/desktop-team-preparation-fixture-final/receipt.json`. This repairs the
unit fixture contract and does not claim native provider qualification. Root
independently approves the exact frozen 35-line TEST change.

### M18/P8: repair the original team lane's scoped lint gate

On `40ec92a`, Host Emulated team/Linux job `149471429983` stops before UI at
four scoped lint errors: the live getter closure in `RuntimeTeamCoordinator.ts`
uses a forbidden `this` alias, and two existing TEST files have unsorted import
blocks. From candidate `df7142b`, replace only that alias with explicit local
arrow readers, preserving all five getters' dynamic reads of the same owner;
sort only the existing imports in `capturedRuntimeSourceNativeAdmission.test.ts`
and `useRuntimeProviderManagement.test.ts`. About ten changed production lines,
no policy suppression, broad formatting, timer or runtime behavior change.
Check the existing coordinator operations control, three-file lint and the
nearest unchanged strict typing closure. This repairs an actual pre-UI gate;
it does not qualify the original Team journey.

The initial five-reader correction passes the unchanged strict Host production
configuration with the installed JS compiler in 21.376 seconds; the two
existing first-saved-capture/attached-held controls pass in 4.054 seconds, and
four-file lint passes in 2.687 seconds. The existing source-size guard then
finds 803 lines against the unchanged 800-line cap. Before the final edit,
independent source inspection establishes that `runtime`, `captures`,
`initialization` and `interactionControls` are private readonly instances, each
assigned exactly once before operations construction. Pass these same stable
instances directly, retaining the live callback/getter only for mutable
`pumping`. This is a single-file reduction with no helper, port, signature,
owner or cap change; internal object mutations still reach the same instances.
Final validation of this smaller form remains pending, and the JS build is
not a claim that the canonical native TypeScript gate completed.

The final smaller form is frozen and independently approved by both reviewers.
The unchanged strict Host configuration with installed JS 5.9 passes in
24.126 seconds; the same two actual first-saved-capture/attached-held controls
pass in 4.424 seconds. Four-file lint passes in 4.38 seconds; the existing
source-size guard and diff check pass, with coordinator size 791/800 and all
recorded source hashes unchanged. Receipt:
`evidence/root-followup-df714/final/receipt.json`. Coordinator SHA:
`4e3bee36fa0a73f4bd87e116a9cec3f7284a875b2e746c9b3ac5c283c861a3bc`;
saved collaboration fixture SHA:
`90afa216e3152676b022ab7bd37a722121f88f7143bb2c42e8a1bff20a315b8d`.
Canonical native TypeScript and the original native journeys remain required.

### M15/P8: retain the original OpenCode Retry failure observations

The original Linux diagnostics on `40ec92a`, run `48635716192` / job
`149471420260` / artifact `16454812520`, observe successful ready `--version`
but fail the generic Retry assertion without catalog requests. The retained
image belongs to the preceding version-timeout scenario; existing preload
status and invalidation observations were discarded. From `df7142b`, add only
a failure-time projection in `diagnostic-restart.mjs`, one CDP read of the
already collected observer before the unchanged assertion in
`opencode-diagnostics-desktop.mjs`, and controls in existing `platform.test.mjs`.
Estimate 40–50 TEST projection lines, 12–20 call-site lines and 20–30 control
lines. Keep finite status/source/pin-match and ordering/settlement facts, at most
16 latest records, and existing version/counter/notice flags; omit raw messages,
paths, credentials and absolute timestamps. No new Main/Host/provider RPC,
probe, click, wait, retry or deadline. Product cause remains unproven; test
pending/rejected observations, bounded output and privacy, then independently
review before publication.

Final Retry projection controls pass 5/5 without skips; three-file fast lint,
syntax and diff checks pass with unchanged hashes. Independent review verifies
the original boolean recovery predicate and sole failure-only observer read;
an unperformed restart-notice read retains `null`. The frozen three-file patch
is +88/-5; receipt: `evidence/diagnostic-retry-df7142/final/receipt.json`.
No new provider operation or native result is claimed, and the original Retry
failure cause remains unknown until its next retained observation.

### M13/M18, P6/P8: qualify provider-free original Review receipts without invented calls

On `40ec92a`, Linux Host Emulated review job `149471429826` / artifact
`16456653915` records PASS for both `review-ui` and `review-readback-ui`, no
configured runtime or management provider, an existing empty sentinel journal,
zero legacy-fork calls and clean physical cleanup. The original scenario uses
the synthetic two-hunk Task ledger for real Keep/Reject, Undo/Redo, History,
renderer reload and separate Host restart/stale-file guard; it explicitly does
not qualify native attribution or inference. Only the workflow's unconditional
positive invocation assertion fails. From `df7142b`, add exactly those two
existing modes to the existing full real-file census branch, preserving file
existence/canonical-path, complete journal equality, pre/post-Quit counts,
allowed observations and zero refused/fork calls. Other modes keep their
positive-provider requirement. Exercise the actual workflow branch against
real empty/nonempty temporary journals, missing files, mismatched census and
forbidden observations. No scenario action, timeout or product assertion changes.

### M03/M04/M17, P7/P8: declare the original Darwin V2 TEST candidate tuple

On the same `40ec92a`, Darwin attachments job `149471429907` / artifact
`16455518373` fails before UI in `prepare-opencode-v2-native.ts`: actual runner
build `24H241` is not product admitted and the required explicit candidate-build
environment value is absent. The existing V2 preflight already carries its
matrix's exact candidate build through `OPENCODE_V2_TEST_DARWIN_CANDIDATE_BUILD`;
the five existing macOS 15 V2 Host Emulated rows omit this input. Declare the
observed `24H241` only for those existing rows and wire that same matrix field to
the existing prepare step. Do not infer permission from the current OS, change
the product tuple allowlist, expand platforms, or claim qualification: this
tuple remains a TEST candidate with `productTupleAdmitted: false`. Verify the
closed matrix and environment wiring alongside the Review branch controls.
Combined scope: one existing workflow (about eight lines) and its existing
workflow TEST file (about 70–100 lines), no production changes. Complexity low;
source diagnosis high confidence; subsequent native candidate results remain
required. Root approves this bounded plan before edits.

The two new controls reproduce the old positive-census and missing-candidate
failures, then pass 2/2 without skips after the eight-line workflow correction.
One preliminary control-only VM realm mismatch was corrected before recording
that semantic RED. Syntax, unique-key YAML parsing and diff checks pass.
Scoped lint reveals 28 `no-regex-spaces` findings, all outside the new cases;
linting the exact `df7142b` file through stdin independently reproduces the same
28 findings. Root approves only the equivalent repeated-literal-space to `{N}`
notation in those existing regex literals, followed by the whole existing
workflow-control file and one-file lint. No rule/configuration change or broad
formatter is authorized; this is a concrete gate cleanup, not new behavior.

Final existing workflow controls pass 31/31 with zero skips in 0.351 seconds;
one-file fast lint passes without diagnostics in 2.327 seconds. An AST/span
comparison verifies exactly 28 equivalent regex-literal substitutions and all
other pre-lint file bytes unchanged. Syntax, unique-key YAML and diff checks
pass. The two source files are frozen in
`evidence/host-emulated-workflow40-final/receipt.json`; the observed CI inputs
are separately hashed there. Root independently approves the bounded workflow
and actual-branch controls. These local validations do not claim a fresh native
Review or Darwin V2 attachments qualification on the candidate.

### M01/M02, P5/P8: keep the collaboration seed genuinely never launched

On `40ec92a`, Linux collaboration artifact `16456188729` selects the saved Host
Team but has no Launch control: its captured runtime owner is unknown, with
clean cleanup. `desktop-emulated-collaboration-fixture.ts` assigns initial
member delivery and runtime members despite its saved-roster-only contract;
the existing Team initializer therefore correctly omits `runtimeNeverLaunched`.
The already working generic emulated-runtime fixture leaves runtime members
empty and supplies only templates. From `df7142b`, remove that initial delivery
assignment and use an empty initial runtime-members list, retaining all three
provider templates, saved roster and grants. Add the actual seeded snapshot's
affirmative `runtimeNeverLaunched` and no-initial-capture assertion. About four
TEST behavior lines, no production, selector or deadline change; original UI
Launch and actual subsequent provider effects remain required. Independent
source review confirms the same existing initializer contract; no native
qualification is inferred from this seed correction.

Independent review also finds the existing seed verifier still demanding two
initial runtime members. Correct that same-file assertion to zero and retain
explicit checks for the original two-member logical roster with no delivery,
three provider templates and three management profiles. This verifies the
actual saved-only shape, without discarding the original template/native
launch requirements. Post-review collaboration/management-file lint passes in
2.273 seconds; syntax and diff checks pass. The original collaboration UI
journey remains unqualified until its native run.

### M15/M18, P5/P8: retain the original captured-management timeout phase

Actual `40ec92a` Host Emulated frontend3 job `149471429420` times out after
60,012 ms in `capturedManagement.safe-e2e.test.ts:96`: its startup receipt is
logged at 21:08:07, before connection, and timeout at 21:09:07. The final native
receipt resides in `/tmp` outside the existing shard artifact; the same test,
fixture, OAuth and probe owners are unchanged through `df7142b`. Add only at
most 16 fixed phase labels immediately before the existing awaits, with
monotonic elapsed duration in the existing stdout artifact. About 25–40 TEST
lines in that same file, no paths, identifiers, results, credentials, new RPC,
wait, timer, cleanup or scope change. Keep the original timeout and all
assertions. Root approves this bounded diagnostic to identify the stalled
phase; it is neither a runtime fix nor native qualification.

Final diagnostic is one TEST file with 20 added lines and 16 fixed labels.
Removing only the helper and markers recovers the original bytes exactly.
Node 26 syntax, root's combined two-file lint (2.273 seconds) and diff checks
pass with unchanged source hashes; root independently approves the final
source. Receipt: `evidence/management-phase40ec/final-receipt.json`, source SHA
`c366fd064918d0b470acf29347f7f67c81902f43eb9fdf042909ac20c71d4df4`.
The native test was not rerun, and the original timeout cause remains unproven.

### M15/M18, P8: retain closed method-level CPU observations for the original V2 failure

Actual `40ec92a` Windows x64 run `48635716461` / job `149471508303` / artifact
`16458620626` fails the original native input after its ACK within the existing
120-second limit. The current closed CPU family summary and intentional raw
profile discard do not identify method-level cost. From `df7142b`, extend only
the existing TEST projector in `passive-diagnostics.ts` and its nearest
`native-host-close.test.ts` controls, about 30–60 implementation lines. Emit a
fixed allowlist of known-file/known-method rows and a fixed unknown category,
with sample counts and measured sample time, never invocation counts. Preserve
all old metrics, sampling interval, profile size/identity/shape/privacy checks,
raw discard and functional deadlines. No raw method, file, path or profile
content is exported; no provider operation or performance/cache fix is added.
Root approves this bounded evidence improvement before edits; controls must
reject invented attribution and preserve unknown frames and existing totals.
Original native success and any runtime cause remain unproven by CPU samples.

The final two-file CPU projection is independently source-approved. Existing
bounded frame validation precedes the new classifier; fixed aliases use only
the nearest known method ancestry, with every sample and its actual delta
assigned once, including an explicit unknown row. The seven selected original
and new controls pass 7/7 without skips in 1.027 seconds; two-file fast lint
passes in 4.269 seconds, and diff check passes with unchanged source hashes.
Receipt: `evidence/cpu-method-df7142/final/receipt.json`. The next native method
distribution has not been measured; neither a dominant method nor a product
cause or performance improvement is asserted.

### M15, P8: prepare the current Stage 1 / PR 1330 integration

Baseline main is `314f7affc9eb0c9feaac419c3896e103b11969c3`. The read-only
merge preview of Stage 1 `f67c041ad53647cd02668f9feb78c35e0a5e15ac` and PR 1330
`ab60f57bc0cfb1ca3252ca98f3282e5e541fec63` reports five conflicts; receipt is
`evidence/f67-ab60-integration-preview/receipt.json`. Prepare their resolutions
in a separate integration worktree, preserving both accepted changes. The
delegated scope is the three existing PR Monitor files `accuracy-scenario.ts`,
`scope-scenario.ts` and `desktopJsLiteral.ts`: retain inert literal encoding,
fixed-selector identity comparisons, original viewport/anchor corrections and
the actual project-isolation assertions, with one helper import. Root owns the
lockfile and native-tar test conflicts, including the existing Stage 1 patch
entries and both EOF/gzip controls. This is an integration of existing behavior,
not a new scenario or policy. Record exact input/resolution hashes, run the
nearest meaningful controls and scoped lint, and review the resulting source.
No new head or CI is published by this preparation; final integration and its
qualification still require the actual accepted main merge and source tree.

The isolated integration resolves all five conflicts with independent source
review. The three PR Monitor files retain the new restart-storage diagnostic
and scoped targets together with the original exact persisted/rendered anchor
oracle; original visual-driver controls pass 10/10 without skips, with scoped
lint and syntax checks passing. The native-tar resolution is byte-exact Stage
1 and keeps both additional EOF/gzip controls. Readiness controls pass 11/11;
the native-tar cohort has three passes, two failures and its original optional
native-build skip, not a full PASS. Root's seven-file owner typing closure
passes with the pinned TypeScript 7 compiler and unchanged strict options;
the initial out-of-repository temporary configuration only failed type-root
resolution, corrected by placing it at the repository root. Source-size and
staged/working diff checks pass. Receipts are
`evidence/integration-f67-ab60-monitor/receipt.json`,
`evidence/integration-f67-ab60-native-tar/receipt.json` and
`evidence/f67-ab60-root-validation/receipt.json`. Canonical merged-tree CI and
native Electron acceptance remain required.

The two native-tar failures are a demonstrated configured-dispatcher dependency
gap, before archive processing: Node 26.12.1's built-in fetch uses Undici 8.12.2
handler methods, while node-gyp 12.3.0 supplies Undici 6.29.1's
`EnvHttpProxyAgent`. Its old handler contract rejects the new callback object.
Proxy environment or an explicit proxy/custom-CA option activates this path;
NO_PROXY route selection does not repair the handler interface. Main
`314f7aff`, PR 1330 `ab60f57b` and Stage 1 `f67c041a` share this dependency edge;
their existing node-gyp patches do not modify `lib/download.js`. Actual
`40ec92a` CI run `48635716147`, job `149471416023`, used Node 26.12.1 and passed
all six native-tar controls including compilation, but does not qualify the
configured-dispatcher path. Keep both local failures visible. Root assigns the
minimal paired Undici fetch/dispatcher correction and a public-CA forced-path
consumer regression to the existing PR 1330 dependency owner, with its own
pre-edit record and isolated package-copy verification. No proxy/environment
removal, dependency upgrade, shared installed-module mutation or gate change
is authorized by this diagnosis; the correction is not yet claimed to pass.


The PR 1330 owner has now verified the bounded correction in genuine isolated
package copies on the same Node 26.12.1 runtime. The original forced-dispatcher
cold HTTP consumer fails with the expected handler error before the patch
(0.591 seconds) and passes after it (1.529 seconds), using identical test bytes
and inherited environment. The byte-identical Stage 1 concatenated-gzip/HTTP
EOF consumer also passes (1.015 seconds). Canonical native-tar typing and scoped
lint pass; the final patch-context whitespace correction leaves the executed
`download.js` bytes unchanged, and final diff check passes. Final patch SHA is
`9e42a232e34e558088958eb03b0349123bc1f7cb891892f7bb579535738cfcef`.
Independent review verifies all old patch hunks as an exact suffix, three
matching lock references, the unchanged workspace manifest, 122 original
node-gyp files and 77 original resolution-anchor files unchanged in the shared
installation, and only `lib/download.js` changed in the private node-gyp copy.
The public-CA regression preserves every original archive, checksum, filtering,
socket and rollback assertion. Review receipt:
`evidence/integration-f67-ab60-native-tar/node26-paired-fetch-independent-review.json`.
This closes the reproduced local dispatcher defect for these scoped consumers;
publication, current-head native/package CI and final merged-tree qualification
remain required. The prior failed integration cohort is retained as RED evidence,
not relabelled as a full successful run.

### M15, P8: retain the separate Darwin V2 pending-open Quit failure

The original `40ec92a` run `48635716011`, job `149471430316`, artifact
`16457591818`, is not explained by the missing `24H241` candidate input found in
a different attachments job. Its preparation actually admits macOS build
`24H232` on Node 24.21.0. The receipt has a CDP `Runtime.evaluate` timeout before
native setup/launch proof and records zero model observations or probes. The
explicit-provider catalog returns after about 41 seconds; a later permissions
read reports `transport_failure` after 5.533 seconds with neither deadline
expiry nor abort. That does not identify which pending CDP await timed out or
prove the cause. The checked owners are unchanged through `f67c041a`. Cleanup
reports zero remaining processes and a normal app exit; `capturedHostObserved:
false` is not proof that no Host started, because the existing trace records a
started Host. Preserve this as incomplete native qualification without changing
product admission, waits or cleanup authority. Receipt:
`evidence/ci40-final-native/quit-pending-open-40ec/finite-receipt.json`.


### M15, P8: qualify the consolidated integration before either final merge

Root authorizes one two-parent integration of Stage 1
`f67c041ad53647cd02668f9feb78c35e0a5e15ac` and PR 1330
`db8ace5903e933158e0dde3f383ec869c1a08652` in the existing #982 branch now,
against main `314f7affc9eb0c9feaac419c3896e103b11969c3`, to avoid a second
serial full-CI cycle. The five prepared conflict resolutions preserve both
accepted inputs and have independent source review. All 23 Stage 1 patches,
both additional EOF controls, PR Monitor contracts and the incoming paired
Undici fetch/dispatcher and recorded readiness/quit corrections remain intact.
The original scoped typing and lint checks pass; integrated native and full
qualification remain pending.

An ordinary #982-to-main merge is permitted only after BOTH the original
`db8ace59` required checks, native E09 and reviews, AND the current integrated
head's required checks, native scenarios, reviews and normal Host-default
Desktop acceptance pass against the applicable current base. No TEST selector
or manually supplied descriptor substitutes for ordinary startup acceptance.
The final integration must retain the actual accepted inputs, satisfy unchanged
branch protection, and be checked for both PRs' actual merged states and the
resulting main checks. Stage 1 section 0 supersedes historical keep-open
handoffs; indirect inclusion does not bypass #1330 qualification. This entry
records the authorized integration strategy, not all-PASS or completed merge.

### M15, M17, P8: collect the existing Darwin custody candidate on the observed build

Against main `314f7aff` and integrated head `7d791ff9`, the original `40ec92a`
Host Emulated job `149471429907`, artifact `16455518373`, records actual
macOS 15 arm64 build `24H241` and selection HOLD. The existing
`opencode-v2-stage1-preflight.yml` native matrix still supplies candidate build
`24H232`; the original preparation guard rejects actual `24H241` against that
input before this lane can collect the required candidate custody evidence.
This is a demonstrated harness input gap, not product qualification or a new
OS/provider capability.

Root will change only that existing macOS 15 candidate input to `24H241` and
extend the existing Darwin control in `ciOptionalWorkflows.test.mts` to exercise
the actual preflight matrix input through the original staging guard: the old
input must fail and the corrected input must pass that candidate boundary.
Product allowlist and loader, native business conditions, final
`PRODUCT_ADMITTED` assertion, versions, platforms and deadlines remain intact.
Already admitted `24H232` remains admitted independently of the candidate input.
The scope is two existing workflow/test files with one configuration value and
a focused control; complexity 2/10, reliability 9/10, confidence 9/10 on this
source-proven mismatch. Scoped checks and independent review precede one normal
publication. Actual candidate custody, cleanup and final native/product
qualification remain pending; this change neither promotes the build nor
claims a business PASS.

The original guard control fails with `24H241 !== 24H232` before the correction;
the existing full workflow-control file then passes 31/31 with zero skips
(0.376 seconds of test execution). Scoped lint, unique-key YAML parsing and
diff checks pass. The final change is exactly one existing workflow input and
seven lines in its existing control. Receipt:
`evidence/darwin-candidate-preflight-7d/receipt.json`. Production qualification
allowlist, loader and native test owners are unchanged. Independent source
review is in progress; actual candidate custody, business/native acceptance
and current full CI remain pending.

### M18 HTTP, P8: retain the HTTP project mode without changing persisted TeamConfig

At current `462e3c06` against main `314f7aff`, PR Monitor run `48665549712`,
job `149577588108`, fails its original feature type gate with the sole TS2353
at `createHostTeamHttp.ts:234`: `projectContextMode` is assigned to a
`TeamConfig` literal. The original job log SHA256 is
`310bafc81f5eb559dc6fc758f8827b72f423d7f033dfd794ca6765d3b007afdb`.
Both baseline and current persisted `TeamConfig` omit that field; project mode
belongs to the existing metadata/saved-configuration owner. The current HTTP
read projection already exposes its captured saved mode, and the original
adapted history scenario checks both the logical `per_project` team and its
`shared` copy. Removing the response field would lose this applicable contract.

Keep the same captured configuration and before/after guards, but construct the
HTTP-only enriched config in the returned read projection instead of assigning
it back to the narrower `TeamViewSnapshot.config`. Do not add a persisted field,
cast, selector, new policy or write. Scope is only `createHostTeamHttp.ts`, the
existing GET control in `hostTeamsCompatibility.test.ts`, and this record:
approximately eight production lines changed plus the two finite mode assertions.
Complexity 1/10, reliability 9/10, confidence 9/10 from the original compiler
diagnostic and source/caller contract. Verify the original unchanged PR Monitor
TypeScript configuration and nearest HTTP owner controls using direct Node,
then independent review. Full/current native qualification remains pending.

The minimal return projection is implemented without changing `TeamConfig`,
response fields, captured source, await order or currentness guards. All 25
existing HTTP owner-file cases pass, including the two added shared/per-project
GET cases: the mode remains in config, saved request and roster, the original
roster is unchanged, only reads occur and legacy data is not consulted. The
direct Node 26.12.1 worker exits 0 in 11.421 seconds; scoped two-file lint and
diff check pass (3.461 seconds), with source hashes unchanged during validation.

The unchanged canonical PR Monitor compiler command on the corrected source,
using pinned TypeScript 7.0.2 with bounded Go resources, terminates with SIGKILL
after 113.767 seconds and no diagnostics. It is INCOMPLETE, not GREEN. The
earlier redundant local RED invocation was cancelled through its original exec
session without a result; the exact-head CI TS2353 remains the authoritative
RED. Do not repeat the full compiler in the same constrained environment.
Receipts and logs are in `evidence/http-project-mode-462/`. Root's preliminary
source review accepts the narrow HTTP-only projection; final immutable-source
review and the next original CI type gate remain required before qualification.

The same exact `462e3c06` candidate also fails the original root typecheck in
Windows official-installer run `48665549635`, job `149577590723`, and the
matching Linux prerequisite job `149577587740` (tested merge `90b3cd45`). Both
logs contain the known production TS2353 and 40 diagnostics in the existing
`hostTeamsCompatibility.test.ts`: its unknown POST payload selects no valid
Fastify overload, two wire payload casts bypass the roster input type, and
facade mocks inspect an input whose public type is deliberately unknown.
The response-method errors cascade from the POST helper. Native installation
and OTA jobs are skipped; these results establish a TEST typing defect, not an
installer/runtime failure. The Windows log SHA256 is
`380592e7af7fdbe675fb417aae8d28c531ea55072a457ca1053ebc82ad905b24`.

Before further edits, extend this same unpublished M18/P8 batch only in the
existing HTTP test: use Fastify's actual payload type, the existing exported
roster parser with ordinary object narrowing, and the facade's existing input
validator. Keep all 25 scenarios/assertions and the frozen production
projection intact; no unknown-to-target casts, new decoder or compiler-option
changes. Estimated 15–25 changed TEST lines; complexity 1/10, reliability 9/10,
confidence 9/10 from both original CI logs and the called API contracts.
Validate the affected strict type closure, existing HTTP file and scoped lint;
do not repeat the full compiler that was already SIGKILLed locally. Canonical
full types and original native acceptance remain current-CI gates.

The existing fixture now uses those API/validator types without adding a cast,
changing an assertion or modifying the production projection (SHA256 remains
`fc47071c36183d483aef03b0dc00422eb0068ef71317fa71feccbc48dd5981c1`).
All 25 existing HTTP cases pass again with zero skips on direct Node 26.12.1
(10.469 seconds overall, 444 ms test execution); one-file fast lint and diff
check pass in 2.991 seconds. The single temporary TypeScript 7.0.2 closure
inherits the original root compiler options, includes this test and the
existing ambient declarations, and terminates with SIGKILL after 82.109
seconds without diagnostics. It is INCOMPLETE, not a typecheck PASS, and is
not retried; its temporary config is removed. Validated source/config hashes
are unchanged. Scoped logs and receipts were saved in
`evidence/http-fixture-typing-462/` before the executor went offline. The planned
local combined snapshot was not created. The previous immutable `final/`
snapshot and scoped root review remain historical evidence; the SHA-verified
Git tree and subsequent combined commit preserve the final byte identity.
The checked HTTP test SHA256 is
`685c5c921a08be7736a9e342b3a25874981d169e6d8726e14c7c0c5e9747bca4`.
Final independent review and the original CI type gates remain required;
native installer/OTA qualification did not run in either failed prerequisite
job.


### M14, M16, P8: retain the successful Notification E2E and apply its exact formatter correction

At exact `462e3c06` against main `314f7aff`, Notification run `48665550262`,
job `149577591173`, passes real Electron local delivery, standalone Node HTTP
and secure-vault checks, and the final requirement for both E2E outcomes.
The workflow fails only its subsequent production-formatting step. Its single
Prettier warning identifies the imported review-policy condition in
`createLegacyStoppedTeamSource.ts`; the original CI prints the exact four-line
formatting replacement (blob `c480066c67` to `0671b6d6db`). The Notification
Desktop harness itself is byte-identical to main (blob
`965d03047f8b380cfcc954df0b6db24aa111a463`). This is not a Notification runtime
regression, nor a reason to change its assertions, waits or delivery behavior.

Before editing, authorize only that emitted whitespace hunk in the existing
source file and this ledger addition: four lines replace one, with no changed
expression, literal, branch body, guard or ordering. Complexity 1/10,
reliability 9/10, confidence 10/10 on the original formatter diagnostic and
exact source match. The reviewed candidate has identical non-whitespace
source. No local formatter/test rerun is possible while the executor is offline;
the next unchanged CI formatting gate remains required. Preserve the already
validated HTTP test and projection byte-for-byte. The original Notification
artifact is `16471824079`, SHA256
`ba21891696705a4078078e4372c95f97805ad0c1ccfd1aef7081863d6ac36f53`.
The successful delivery scopes do not turn this formatting-failed workflow
into a whole-workflow PASS or qualify unrelated native acceptance.

### M15, M17, P8: repair the original OpenCode contract fixtures on Windows

At `462e3c06` (tested merge `90b3cd45`) against main `314f7aff`, Windows
Node 26.12.1 contract jobs `149577586640`/run `48665549636` and
`149577591924`/run `48665550361` each report 181 tests, 176 PASS and five
FAIL before native qualification. Four existing V1 source-witness cases
stop in their shared fixture before their intended assertions: installer
status uses the path joined from `mkdtemp(os.tmpdir())`, while the retained
fingerprint uses `realpath` of that same file. The original exact-path
assertion rejects this mismatch. The unchanged main/current fingerprint
contract and the later descriptor/profile currentness checks both require
canonical fixture paths. The fifth existing seed-to-start case fails module
linking because its platform mock lacks the newly imported pure build
projection helpers.

Before editing, authorize only three line replacements in the existing
`packaged.test.mjs`: import `realpath`, canonicalize the newly created owned
fixture root before deriving its files, and re-export
`windowsBuildEnvironmentPresence` plus `projectWindowsBuildResult` from the
mock's existing real platform module. Preserve all samePath, original-file,
owner/currentness, source-publication, identical-byte replacement, seed/start
and cleanup assertions, production witnesses, deadlines and native gates.
No new fallback or simulated readiness is introduced. Complexity 1/10,
reliability 9/10, confidence 9/10 on the exact failures and source assignments.
The three replacement targets are unique in source blob
`de3c622f2ba0451206c572f9b1a6d2ae42daddc8`; no assertion is added or removed.
Local test/lint execution is unavailable while the executor is offline.
The next original Windows contract runs must validate the corrections and
reach the original witness/cleanup cases; no GREEN or native PASS is claimed.


### M16, M18, P8: preserve the pure review-settings parser in the original NodeNext tooling closure

At current `462e3c06` against main `314f7aff`, the original standalone
NodeNext script gate reports TS2307 after its saved-team donor fixture reaches
`LegacySavedTeamNativeIdentity.ts`. The helper imports the existing parser via
`@features/review-flow`; this script profile intentionally has no application
aliases. The public barrel also has extensionless exports, and its shared
settings types reside beside an alias-dependent application overview type.
Changing only the import spelling cannot make this closure NodeNext-safe.

Before editing, authorize the independently reviewed mechanical scope: move
only the four unchanged review-settings types into feature contracts/settings,
retain every original type re-export, point the existing pure policy's type
import at that explicit `.ts` leaf, expose the same parser through a documented
public `review-flow/settings.ts` entry, and use that relative public entry from
the existing Main helper. Five production files plus the feature README; no
parser, type-shape, constants or policy-body changes. Contracts remain the
owner of the definitions, with no duplicate decoder or runtime adapter.
The existing NodeNext profile already permits `.ts` imports and is unchanged,
as are aliases, stubs, lint boundaries and acceptance gates. Complexity 2/10,
reliability 9/10, confidence 9/10 from the exact import trace and independent
public-entry review. Executor offline prevents local compiler/test execution;
mechanical byte comparison and the next original CI gates remain required.
No runtime or whole-workflow PASS is claimed.


### M15, M18, P8: constrain the existing PR Monitor restart diagnostic to its preference key

On main314 / current Stage1 462e3c0, the existing restartStorageDiagnostic accepts a JavaScript-expression parameter; current callers already construct that expression from the JSON-encoded original expectedPrefsKey. The corresponding db8 CodeQL703 finding identifies this general expression boundary; exploitation is not established. Narrow only this private diagnostic to accept the original preference key as data and build its fixed localStorage.getItem expression with the existing desktopJsLiteral encoder, preserving the current Stage1 nonzero anchor, geometry, readViewPrefsEntries and 30-second guards. Remove the now-unused expression variable and pass expectedPrefsKey at both calls. No API, state write, request, timer, admission or suppression changes. The same correction enters from the separately reviewed #1330 successor through normal two-parent integration. Cloud V8 comparisons cover eight original-key/Unicode cases and the one-read/result shape only; Node, Electron and current CodeQL qualification remain pending while the executor is offline.

### M01, M15, P8: retain the already bounded Windows Create failure facts in the original stdout artifact

Exact462 Windows normal Create run48665550637/job149577595429 again times out while reading the original Create action, before clicking it. Existing retainWindowsCreateFailure already records a single passive, owner-guarded closed projection in uiSteps/result.json, but its ZIP cannot currently be inspected with the executor offline. Add only a best-effort stdout emission of the last existing create-action-unavailable row under the fixed TEST_WINDOWS_CREATE_FAILURE prefix in the original finally path before save. The row contains fixed enums/action keys and bounded counts; unavailable observation remains unavailable. No additional DOM/CDP read, mutation, retry, wait, selector, oracle or timeout is introduced, and the original error/retention remains authoritative. This is failure visibility only, not a demonstrated Create fix or native PASS; no local validation is claimed.

### M15, M17, P8: preserve physical Host identity checks through the platform realpath implementation

Exact462 Windows x64 native evidence attributes 66.383 seconds of the 265.843-second profile to the nearest header.directory method category; this is sampled ancestry attribution, not exclusive self time or an invocation count. The original post-ACK input remains nonterminal at its unchanged 120-second deadline after eight model calls. After independent Node24.21/26.12 and bundled libuv source review, change only FileHostFingerprintIdentity.ts to select realpathSync.native on win32 and the existing realpathSync elsewhere, replacing its two physical realpath calls. Preserve every fresh writer/lstat, device/inode, path normalization and sticky-loss check; introduce no cache, fallback or deadline change. Extend the existing test file with an ancestor-junction control: move the original parent, link its former path to the retained parent, retain the same non-symlink physical root directory inode, refuse both the old capture and a fresh alias, verify unchanged bytes, then restore the parent and prove the old capture stays poisoned while a fresh original read succeeds. Keep the original 18 controls and do not skip this control on Windows. Scope: one production file, one existing test file and this ledger; complexity2/10, reliability9/10, confidence8/10. This is an approved minimal implementation proposal; new control execution and native performance GREEN remain pending while the executor is offline.


### M15, M17, M18, P8: retain the original ready-cohort binding through checkpoint Restore

The unchanged original V2 native test passed cold Host Resume without replay on exact40ec Linux run48635716461/job149471508203 (one test PASS104236.961ms; its later model probe is a separate failure). Current462 run48665549583 fails the same test at runtime.restore on Linux149577592430, Darwin arm64 149577591953 and Darwin x64 149577592300 after successful model/tool/media work, checkpoint and first Host cleanup. The new cohort-ready validator omits a legitimate historical edge: restore publication replaces definition.members with the new binding and retains the original only in restoration.member.restore.sourceBinding, while the validator considers only the restored member's new binding. Its next read therefore rejects an otherwise retained original witness as cohort-ready-record; the publication has already been written, so later cleanup may also fail. Independent source review confirms this deterministic gap; identical69-byte diagnostic counts alone are not used as cause evidence.

Extend only the existing restoration candidate projection in launchCohortReady.ts with its original sourceBinding from the already validated restore journal, retaining memberId/skipped and every original sourceDigest, cohort census, attempt, everReady and Host-incarnation guard. Add one nearest existing launch-cohort-ready.test.ts regression through actual ready-cohort publication, source Stop, restore selection, current/board/cold reads and exact replay, with foreign-source and changed-witness refusal controls. Do not remove or republish the original witness, widen authority, add storage or change native deadlines/oracles. Scope: one production file and one existing test file; approximately4–6 production lines and60–85 test lines; complexity2/10, reliability9/10, confidence9/10 on the source cause. Executor offline: new Node/type/native execution remains pending and current full native acceptance is not claimed.

### M01, M15, P8: align the existing Alice/Bob startup witness with the original V1 management contract

Exact462 Linux Counts job149577608662 reaches the original Alice/Bob prerequisite and fails `undefined !== 1.19.4` inside readPeerInstalledSelection. The production V1 management profile intentionally has no protocolRevision field; its strict schema permits the field only for V2, while the actual V1 runtime template retains the exact1.19.4 protocol pin. The TEST helper incorrectly required that pin on both records and its fixture invented a forbidden V1 management field. Change only opencode-native-desktop-environment.ts and opencode-peer-host-fixture.test.mjs: require exact1.19.4 on the template and absence on V1 management, preserving both executable/nativeGeneration pins, original Main/Host, current source, binary/manifest hashes and physical identity guards. Remove the fixture's invented management field and add two meaningful negatives that recompute the legitimate profile hash before asserting the exact wrong-template-pin and forbidden-management-field refusals. No production selection, admission, startup, waits or native assertions change. Scope approximately18 added/3 removed TEST lines across two existing files; source/design independently reviewed, executor offline, no new local or native PASS claimed.


### M15, M17, P8: keep namespace freshness checks scoped to the owned Team and Tasks trees

On main314 / current462, Windows native CPU evidence identifies concrete Team namespace/census cost. Separately, Linux Host job149577754027 observes three full censuses where the existing control expects two, despite the same four namespace and two physical-fence observations; the exact ancestor whose volatile metadata changed was not retained, so global ancestor churn is a possible mechanism rather than a proved cause of that individual CI failure. The owning source compares full volatile directory stamps even for ancestors outside the exact owned Team/Tasks subtrees.

In existing TeamOwnerStore.ts, retain the full comparison for the owned Team/Tasks trees and use the existing stable sameDirectoryRoot identity for their outside ancestors, at both initial reuse and the outsideCurrent check after the owner rescan. Every captured ancestor still receives a fresh lstat, with unchanged permissions, physical identity, missing-path checks, reliable/unreliable behavior, preflight and original owner-lock boundaries. Introduce no cached result, flag, timeout, fallback or source-size exception. Scope: net seven production lines (480→487) and approximately98 test lines plus dirname import in existing team-owner-store-fence.test.ts. Three deterministic controls cover foreign-sibling changes after preflight and during owner rescan while proving every captured ancestor remains freshly observed, and rejection of an ancestor junction/symlink retaining the same contained owner inode before callback or lock admission. Preserve the existing strict count assertions. Complexity3/10, reliability9/10, confidence8/10; independent source review approved the bounded proposal, local execution is unavailable while the executor is offline, and native performance/full CI PASS remains pending.


### M15/M17/P8: keep logical readiness replay clocks independent of real KDF duration

On main314 baseline/current462, Darwin arm64 Host process run48665549785/job149577754079 reported protected-replay `held` after112748.997ms and child-drift refusal before the real KDF barrier after111667.708ms in the existing saved-team-model-probe.test.ts loop. Source proves clock coupling: the V1 mechanism retains180000ms, the retained action is deliberately admitted70000ms earlier, and its live cutoff is therefore now+110000, before the unchanged child120000/anchor150000/parent170000 deadlines. The failing currentness guard also checks original source/receipt identities; the log contains no inner captured-time/expiry reason, so the particular failing conjunct and a production performance cause remain unproved. Restrict correction to this one existing TEST file (net+10lines): freeze only Date at its already captured now, assert the exact110000ms live cutoff, and add one action-expiry variant that waits for the actual scrypt completion barrier, advances Date exactly to that unchanged cutoff, and requires held with identical original management bytes and zero adapter factories/native runs. Real scrypt, real timers, original replay/drift assertions, stored tuples and all production deadlines/guards remain unchanged. Root and pr1330 approve this scoped test design; no local tests/types/native run are available while the executor is offline, so current CI qualification remains pending. No production performance or individual-expiry PASS is claimed.

### M18/P8: close the exact462 typed-lint blockers without changing admission

Full CI run48665550331 tested synthetic90b3cd45186bb8928bb48371f22f1bcd089b64c0 (462 against main314). Feature lint job149637310327 failed only on two unnecessary outer array-element non-null assertions in prepareStoppedLegacyImport.ts150–151. Main/MCP job149637310451 passed Main lint with0errors, then failed MCP lint solely because createServer cognitive complexity was18 against the existing15 limit. Restrict correction to these two existing production files: remove only the two erased `!` after entries[index], retaining the necessary family assertion; mechanically move the existing management-bound-context guard into one private same-file helper called at the original position. Its short-circuit environment reads and original error remain unchanged, as do every later loopback, backend-owner, registration and request-authorization gate. Scope net+4production lines; no new exports, policies, dependencies, test framework, lint/config exception or deadline change. Validate job149637310397 repeats the same41HTTP/fixture type diagnostics already covered by the prepared HTTP correction; no additional validate path is implicated. Original logs and exact source were inspected; executor offline means new canonical lint/type/runtime results remain pending. Complexity1/10, reliability9/10, confidence9/10 for source equivalence; no new execution PASS.

M15/M18, P5/P8 — exact462 Host Emulated run48665549917/job149577597514 emitted the existing `preferences-save` phase at40043ms and timed out at60013ms. That interval includes two fixture writes, VIEW, CLEAR_PROJECT_DEFAULT, global SET_DEFAULT, project SET_DEFAULT, MODELS and two reads; the evidence does not identify a single failed operation or production cause. In the same capturedManagement.safe-e2e.test.ts (original blob933ca159aa689fb89c1787ef027c76c74fc80a0a), redistribute four already completed OAuth phase markers to immediately before CLEAR/global SET/project SET/MODELS. Keep exactly16fixed labels and the same885lines, with all non-phase bytes, original requests/assertions, timers, cleanup and native operations unchanged. This is bounded diagnostic refinement only; offline execution provides no new runtime/native PASS or cause-fix claim. Root applies after this note; no new diagnostic collector or observation is introduced.

### M18 / P5, P8: restore the existing bound group-tool test route

On main baseline `314f7aff` and candidate `462e3c06`, frontend3 job `149577597514` reports an MCP `isError` at the existing `group_chat_create` assertion in `groupChats.integration.test.ts:1239`. The bound group-tool wrapper now obtains its project board through the existing `/api/teams/sandbox/board-target` route, while this isolated Fastify fixture registers only group routes; its 404 is correctly propagated before group execution. The bounded correction is TEST-only in `test/features/team-group-chats/groupChats.integration.test.ts` (original blob `e02508eefdeaca48535579628d68c0d4095d4b82`): register the real project-board route against the fixture’s temporary teams/tasks registry and mark the dedicated child’s selected backend explicitly as `legacy` (approximately 12 added lines). Preserve all eight existing stdio calls, synthetic-processor scope, group/DM/provenance/archive/refusal assertions, and original 20s/90s limits. No fabricated board response, Host credential, production routing or new authentication path is introduced. Source review and current CI remain required; the offline executor permits no local execution or native PASS claim.

### M01/M02 / P5, P8: retain the original Windows console failure phase in CI stdout

At baseline main `314f7aff` and candidate `462e3c06`, Windows teammate native-console run `48665549861`, job `149635704525`, fails its actual product-teammate step with no stdout failure envelope. Its existing artifact `16476100874` (2,072 bytes) is unavailable for inspection while the executor is offline, so the failing application phase remains unknown. This job runs `scripts/e2e/windows-product-teammate-console.mjs` (original blob `074c483d1bbdafc53a1d32c0ef3b68ed6baf0778`), independently of the already amended restart script. Add only a fixed `TEST_WINDOWS_CONSOLE_FAILURE` stdout/stderr envelope after the existing failure-receipt write, projecting the already retained finite `phase`, `realProductTeammateLaunch`, and `appManagedRosterAttachConfirmed` values (approximately four TEST lines). No raw error, log, path, PID, key, new observation, UI/native call, timer, assertion, receipt, or cleanup behavior changes. This improves recoverability of the original failure; it does not establish a cause or native PASS. Source-only review is available; current CI execution remains required.

### M15/M17 / P8: pass the existing Darwin candidate build into packaged preparation

On main baseline `314f7aff` and candidate `462e3c06`, packaged run `48665550561`, Darwin ARM job `149634053422`, reaches `prepare-opencode-v2-native.ts` on macOS 15.8.3/build `24H241` (runner image `20261207.0585.1`) but refuses at the unchanged build guard: actual `24H241`, expected `undefined`. The packaged workflow omitted the existing TEST candidate input already wired into the native preflight lane. In `.github/workflows/electron-packaged-ci.yml` (original blob `c767cf737e1742359926d143f702d1029025c90d`), add only `candidate-build: 24H241` to the existing Darwin ARM row and forward `OPENCODE_V2_TEST_DARWIN_CANDIDATE_BUILD: ${{ matrix.candidate-build || '' }}` to the existing prepare step (two TEST configuration lines). Keep every platform/version pin, build/launch/cleanup condition, product allowlist, and final product-admission assertion unchanged. This permits collection of existing candidate evidence while retaining `PRODUCT_ADMITTED=0`; it is not product promotion or native custody/business qualification. Current integrated execution remains pending. The unchanged #1330 workflow is outside this Stage1-only correction.

### M15/M18 / P8: classify the existing Windows credential-leaf owner refusal

At main baseline `314f7aff` and candidate `462e3c06`, Full CI run `48665550331`, Windows job `149637310353`, reaches the actual Main credential publication oracle and refuses at `leaf-owner` after the two-entry DACL cardinality check. The observed owner SID and the original creator’s token are not retained, so the failure does not establish a Node-version, async-I/O, link-versus-rename, or production ACL cause. The existing Host publication/rotation writer also sets no explicit Windows leaf owner; Microsoft’s documented new-object owner comes from the creating token, independently of parent DACL inheritance. Extend only `packages/legacy-agent-host/tests/fixtures/windows-test-acl.ts` and its existing `windows-test-acl-diagnostics.test.ts` (+29/+40 TEST lines): classify the already observed leaf owner into a fixed enum and compare it with the observing PowerShell token’s default owner. Emit no SID or secret; unknown observations remain unknown. Preserve the exact current-user owner assertion and every existing private-access/negative oracle, native call, timeout, output bound, file identity check, and cleanup. Existing formatter controls retain non-owner messages and add finite-category/privacy/malformed-input coverage. This is failure evidence, not a production correction or native PASS; local execution remains unavailable. Complexity 1/10, reliability 9/10, confidence 9/10 for the bounded projection, with current Windows validation pending.

### M18 / P8: retain bounded local CodeQL finding metadata without changing analysis or admission

At main baseline `314f7aff` and candidate `462e3c06`, security check `149642919693` reports one new HIGH finding, but its rule and source coordinate are unavailable through the currently supported API/browser surface. Existing artifact `16474630035` is the password-hash-only partial projection (219 results visited, 36 flows, 510 locations and 5 omissions); it cannot identify an unrelated rule and is not a clean-analysis receipt. Extend only `scripts/ci/codeql-password-hash-locations.mjs` and its existing `codeql-password-hash-locations.test.mjs` (approximately 50–65 implementation lines plus one focused control). An optional observer at the existing validated rule-resolution boundary projects only primary result locations through the current tracked-file/relative-path/positive-line checks. The same local SARIF read emits a separately capped nested finding-metadata summary in the existing single-JSON stdout envelope (256 rows/60 KiB), with fixed provenance/status, rule ID/path/line, numeric security severity only from validated descriptor metadata, and explicit unknown-severity, omission and truncation counts. Mark the baseline `not-compared`; do not infer severity from SARIF warning/error levels or call a finding new/resolved from this summary. Preserve the original password artifact/schema/counts, metadata/input/privacy limits and analysis result. No message, code, snippet, flow text, arbitrary properties, workflow, API permission, second collector or extra analysis run is added. The existing control must prove original report equality, unrelated-rule projection, privacy and cap/refusal behavior. This is JavaScript/TypeScript diagnostic evidence only; local execution is unavailable and current analysis/security acceptance remains pending.

The actual reviewed extension is 76 net producer lines and 60 net existing-control lines, including the mechanical extraction of the original location validator. Its byte budget reserves the existing metadata header plus 1,024 bytes for remaining fixed counters/envelope fields before accepting rows, so the 60 KiB limit includes bounded overhead. Independent source comparison retains all original password-artifact and single-JSON CLI contracts. Source-only review is approved; controls, native analysis and the unresolved HIGH finding remain for current CI. No local execution PASS is claimed.

### External increment adopted after publication — M01/M18, P8

Current head `f9315318009bbb0707b8a80f693f3c596598314d` (tree `94b106a5ef133ec9b39a0dd68254c3177ef2896d`) is the direct child of our published J4 `d0439479d7de64c6fe01a424ad15599bb9ccaf66`; base remains main `314f7affc9eb0c9feaac419c3896e103b11969c3`. This two-file increment was written and published externally before this adoption record. Root independently reviewed its full source and parent comparison: the existing Main `teamOperationValues` workspace check now uses `node:path.isAbsolute` in place of `startsWith('/')`, with existing-owner tests for native drive/UNC IPC and HTTP inputs and invalid-input refusal. All 22 J4 paths are retained. This records acceptance of the already-written increment, not retroactive pre-edit authorization. No new runtime or full-CI PASS is claimed. Qualification proceeds on `f9315318`; cancelled or superseded `d0439479` jobs are not counted as successful current-head evidence.

### Identify the retained Windows native-path refusal — M15/M17, P5/P8

Baseline is current `f9315318009bbb0707b8a80f693f3c596598314d`, with main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Original J2 run `48698354038`, Windows ARM64 job `149691291765`, executed Node 24.21.0 and reported 94 immediate `FileHostFingerprintIdentity` constructor refusals under the subsequently rejected native-realpath variant; the first canonical fixture failed before header reading. That optimization was deliberately rolled back, and the current production implementation remains unchanged. The original evidence does not distinguish an unavailable native API, a native syscall error, or a normalized resolved-path mismatch.

Scope is only `packages/legacy-agent-host/tests/host-fingerprint-identity.test.ts`, original blob `407f2c1311565780f288000915ac862bf187572c`, approximately 25 added TEST lines in the first existing Windows control. Before its unchanged `f.open`, perform one guarded native-path observation and emit `TEST_HOST_FINGERPRINT_NATIVE_PATH` with only `nativeApi` (boolean), `nativeRead` (`unavailable`/`ok`/`error`), `nativeEquivalent` (boolean/null), and `errorCode` (`ENOENT`/`EACCES`/`EPERM`/`EINVAL`/`other`/null). Use the existing anchored case/extended-prefix normalization semantics; emit no paths, raw errors, or coerced values. Catch observer and output failures so they cannot replace the original test result. All original assertions, ownership/currentness guards, cleanup, production calls and deadlines remain unchanged. This is a bounded diagnostic of the earlier regression, not a restoration of the rejected optimization or a native/performance fix. Exact source review and normal resulting-head controls remain required; no local execution is claimed while the executor is offline.

### Restore in-flight provider-directory response parity — M15/M17, P5/P8

Baseline is current `f9315318009bbb0707b8a80f693f3c596598314d`, with main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Original J3 OpenCode packaged run `48710589342`, job `149732596761`, tested synthetic `b09f625364ca195f12085001f99d108db48dfd04` (tree equal to J3) and completed cold installation and cleanup, but failed cold verification with `Extra UI pages/overlapping refreshes: 1 !== 2`. Artifact `16489845919` was uploaded with SHA-256 `1af72b2e3eb2edd5aeec5267265b3e79a1db105c9a10a61b0c2aa1f72d9f5798`; its ZIP has not been inspected, so the specific directory-versus-model page branch and the complete runtime cause remain unknown.

A separate source comparison establishes a compatibility gap: main314's original client joins identical concurrent directory refreshes as a complete response, while the current captured Host client separately reads and projects each response, including its own `fetchedAt`. The unchanged packaged owner `scripts/e2e/opencode-diagnostics/packaged-verify.mjs` (blob `e8800b2af74aff0ced7866c8ab8ad970bc4d23bc`, `separateJoinedDirectoryRead` and `qualifyUIRefresh`) accepts only the existing single identical, overlapping, full-response join and continues to reject other extra reads.

Scope is only `src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderManagementClient.ts` (original `59fbc78720dd371d6ffe0d6d527f2c1aed579cc9`) and its existing `test/features/runtime-provider-management/capturedManagementClient.test.ts` (original `f84492b0f383614244c8e226bdaf1d6887966bad`). Add a private Set of pending response entries, approximately 37 production lines, keeping the source at 799 physical lines under the unchanged 800-line cap. Match only the fixed captured target/profile/configuration and explicit project, context-token, summary, filter, raw query, limit, raw cursor and refresh fields using `Object.is`; do not serialize arbitrary caller fields or invoke `toJSON`. Nullish defaults follow the current owner; raw query/cursor and the existing validation/projection remain unchanged. Each caller captures independently, requires its current owner before joining, and checks both its own capture and the original pending owner after settlement. Delete only the exact pending entry in `finally`. Project the existing DTO once per shared pending read, including one timestamp, while retaining per-caller failure normalization. No completed cache, fallback, new RPC, authority, deadline or oracle change is introduced.

Extend the existing controls for identical overlapping calls and post-settlement freshness; input capture and nullish defaults; ignored extra values without serialization; target/profile/configuration/context and meaningful argument separation; before/after currentness refusal; real-capture A→B→A in both settlement orders; and rejected-read cleanup without private error leakage. Existing packaged/native assertions remain unchanged and must qualify the resulting head. This corrects the independently established source parity gap; it does not claim that the unobserved J3 page branch or a native performance cause has been established. Source review is scoped; local controls and current-head native qualification remain pending while the executor is offline.

**Final source layout and assertion precision.** Before freezing the same two-file correction, wrap only the new `.find` callback in the normal multiline style and rename the local `page` label-lambda parameter from `row` to `p` with its two references. The lambda still reads the same `providerId` and `displayName`; no input, validation, projection, owner check, effect or response changes. This changes the production delta from the estimated +37 to **+38 lines**, leaving the file at **800 physical lines** under the unchanged cap. In the new shared-response control, use `toEqual(right)` in place of `toBe(right)` to assert the complete public response rather than JavaScript object identity; the one-catalog-call and `fetchedAt` assertions remain intact. The original tests and packaged oracle remain unchanged. The pinned formatter could not be executed in the offline environment, so this is a reviewed layout adjustment, not a formatter PASS; normal formatting, type/lint, control and native qualification on the resulting head remain pending.

### M01 / M15 — Retain the original Windows Create completion failure (P5 / P8)

On main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3` and current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, Windows Product run `48723054750` / job `149773888988` fails at `windows-product-host-ui.ts:254`: the original physical Create press/release returned, but the Create form did not disappear within the unchanged 240-second wait. All 2,105 retained owner checks and DOM reads settled; the selected Host key/run and native Restart proofs were not reached. Artifact `16493363897` has upload SHA-256 `459535e6a710d6dac6fb09158ef399ed3d607b4c480a234b9a90f2c4aedc16f8`; its ZIP contents remain uninspected. The existing failure snapshot currently runs only when locating the pre-click Create action fails, so this post-click failure has no retained closed caption state. Queued submission, pending creation and an owner/validation refusal are not distinguished by the original log; no product cause is asserted.

Scope is exactly three existing TEST files: `scripts/e2e/windows-product-host-ui.ts`, `scripts/e2e/windows-product-host-ui.test.ts`, and `scripts/e2e/windows-product-teammate-restart.mjs`. Reuse `retainWindowsCreateFailure` after failure of the original completion wait, with the distinct closed action `create-completion-unavailable`; retain `create-action-unavailable` for the existing pre-click failure. This adds one passive DOM evaluation after an actual failure, under the concrete existing CdpClient 30-second command budget and the same before/after renderer-owner guards. It does not extend or satisfy the original 180/240-second acceptance wait. Preserve the existing bounded caption/count projection; read, owner or malformed-observation failure remains unavailable rather than inventing absent controls. Do not read raw UI text, errors, project paths, application state or Host/provider RPC results.

Serialize the closed row before the injected `options.step` sink, then retain the original artifact row and emit the serialized `TEST_WINDOWS_CREATE_FAILURE` line through separately caught paths. Sink mutation or a retention/stdout failure must not alter the emitted closed bytes or replace the original error. Remove only the restart runner's later duplicate emission. The console runner already consumes the same shared helper and bounded `uiSteps`, so it obtains the single Create-specific failure line without a fourth source edit; its existing phase/receipt and cleanup remain unchanged. No additional phase/startup projection is required in this scope.

Extend the existing controls for the completion discriminator, one evaluation/two owner guards/zero mutations, privacy and unavailable observations, artifact-sink mutation/throw, and stdout failure while preserving the exact original error. Estimated delta: approximately 10 helper lines, removal of the existing four-line duplicate emission, and 30–40 focused TEST lines. No new action, retry, provider/native request, timeout change, accepted result, launch selection, native assertion or cleanup change. The observation is after failure and is not atomic with the failed wait; caption/count facts do not establish the application cause. Source review and current ordinary Windows native qualification are still required; no local execution or runtime PASS is claimed while the executor is offline. Complexity 1/10, reliability 9/10, confidence 9/10 for this bounded evidence-only change.

### M15 — Keep Refresh available for the captured Host restart requirement (P5 / P8)

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`. Linux Diagnostics run `48723054752` / job `149773888343`, tested synthetic `ba5239cbde3c7940257b7bc60ebd59ca7293339d` with the exact J5 tree, passes its first two scenarios and then retains `refreshClicked=false` with one fulfilled global status: installed, failed, original override binary and exact version 1.19.4. Its closed `restartRequired=true` is computed by the existing observer from exact `status.error` text; it is not an `OpenCodeRuntimeStatus` property. `diagnosticsPresent=false` does not mean that the restart notice was absent.

The current domain gate treats this failed but installed/version-supported status as ready, so the unchanged prerequisite view returns null and removes its existing Refresh action. J5 `src/main/ipc/openCodeRuntime.ts` (blob `3d41639826a2a409812c1fe7d38d563baef0b260`, packageOnlyStatus) deliberately reports `OpenCode is installed locally. Restart the app to make it available for teams.` when a supported package is outside the retained Host selection. Main314 has the same general usable-runtime presentation rule, but its IPC producer (`07bd3a4f5437ddbfc0cbbe1fe07c4f14f1c0590b`) directly returns installer status and lacks this Host package-only restart transformation. This is a source-proven presentation gap for the already accepted Stage1 restart contract, not a claim that the old gate changed or that all generic failed updates should become unavailable.

Change only `src/features/runtime-provider-management/core/domain/runtimeProviderQuickConnect.ts` and the existing `test/renderer/features/runtime-provider-management/runtimeProviderQuickConnect.test.ts`. Before the usable-runtime return, classify `state === 'failed'` with exactly the existing installed-locally/restart error text as `error`. The owning producer has no exported shared constant; preserve the exact existing phrase without adding a DTO field, broad text matching, a new helper, or a global isOpenCodeRuntimeUsable change. Preserve downloading/installing precedence and the existing ready behavior for a usable runtime whose background update failed without that restart instruction.

Add one focused real renderer control with the observed installed/override/failed/1.19.4 status and exact original error: the original Refresh button is present and enabled, one click invokes the existing callback once, and directory reads remain disabled while the required restart is unresolved. Retain the existing non-restart update-failure controls unchanged. The renderer/view, IPC owner, restart/cold Connected proof, physical actions and original waits remain unchanged. Expected scope is a small domain guard and approximately 30–40 TEST lines. This source correction restores access to the required existing action; current ordinary Linux qualification must still prove the fresh probe, normal restart, Connected/catalog result and cleanup. No local typecheck, test execution or native PASS is claimed while the executor is offline. Complexity 1/10, reliability 9/10, confidence 9/10 for the identified presentation cause.

### M15 / M17 — Retain the existing Windows build and packaged-provider failure facts (P7 / P8)

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`. Windows Diagnostics run `48723054752` / job `149773888037` passes 111 controls, Host build and Windows toolchain initialization, then fails the version-exit wrapper with the existing closed `compiler=unknown`, `configure=compiler-missing`, `staging=failed` result. Those categories do not identify the compiler-ID failure. Anthropic packaged run `48723054685` / job `149773887866` directly checks out J5, passes 71 controls, build and verifyBundle, then exits 1 in its UI step. Artifact `16493744687` is retained but unread; its application error and the exact failing UI boundary are not inferred. These are evidence gaps, not established compiler, provider or application causes.

Scope is five existing TEST files: `scripts/e2e/opencode-diagnostics/platform.mjs`, `scripts/e2e/opencode-diagnostics/platform.test.mjs`, `scripts/e2e/opencode-diagnostics-desktop.mjs`, `scripts/e2e/anthropic-compatible-status/provider-ui-diagnostics.mjs`, and `scripts/e2e/anthropic-compatible-status/run-packaged.mjs`. On the existing Windows build failure only, read the already-generated `CMakeCache.txt` (64 KiB cap) and `CMakeFiles/CMakeConfigureLog.yaml` (2 MiB cap) at the stager's exact original architecture-specific build root. Reuse bounded limit-plus-one FD reads with regular-file, no-symlink, single-link and before/FD/after identity checks, and require file mtime not earlier than the existing original launcher birth. Do not discover files, scan directories, run a subprocess, configure again or change the isolated environment. Unsafe, stale, absent, oversized or changed files remain unobserved; no values are derived from them.

Preserve the original Windows diagnostic fields and add only closed details: observed-file booleans; a fixed generator vocabulary; bounded numeric CMake/MSVC versions; understood CXX compiler-ID outcome from the last configure document only; at most four distinct numeric MSBuild/compiler/linker diagnostic-code categories; and explicit unknown/overflow flags. Duplicate or invalid cache values remain unknown/ambiguous. No raw configure text, paths, errors, cache entries or environment values leave the projection. Keep the existing 4 KiB reader and its controls unchanged; extend the nearest actual-file/privacy controls for freshness, limits, last-document selection, ambiguity and malformed inputs. Estimated Windows delta is 90–118 implementation lines including its failure callsite and 65–90 TEST lines, within the unchanged source-size cap.

After the Anthropic runner's original failure-receipt persistence, emit a separately caught closed projection of only its existing steps and error: the last of 13 existing application phase labels (excluding the two existing cleanup labels), a fixed error-kind category, a fixed failure-site label selected only from exact static owning messages, and a cleanup-error boolean. Bound steps at 32 and error input at 32 KiB; malformed, oversized or unrecognized inputs remain unknown/unobserved. Do not add phase tracking, reads, requests, actions or raw error output. Estimated delta is 45–62 implementation lines including the existing callsite and 35–50 controls in the same existing platform test file.

All original failure identities, exit handling, actions, waits, timeouts, native/build assertions, ownership fences and cleanup remain authoritative. The additional bounded file reads and closed stderr projection do not establish a cause or qualify the failed scenarios. Source review is required before integration; no local runtime, formatter, Node test or native PASS is claimed while the executor is offline. Complexity 2/10, reliability 9/10, confidence 8/10 for bounded evidence recovery.

### M15 / M17 — Construct the existing canonical-encoding negative explicitly (P5 / P8)

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`; current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, tested synthetic `ba5239cbde3c7940257b7bc60ebd59ca7293339d` with the exact J5 tree. The current JavaScript/TypeScript CodeQL metadata from job `149773889175` includes `js/incomplete-sanitization`, severity 7.8, at `packages/legacy-agent-host/tests/opencode-v2-native-file-witness.test.ts:200` (blob `9ef494c87be189817c7578e5318315f7979c50f2`). The fresh security check `149796875928` reports one new HIGH; its precise annotation is unavailable through the supported API, so this location is not asserted to be that new finding. The other five reported locations for the same rule were compared byte-identical to main314; this TEST file is absent there. No baseline disposition, false-positive declaration or alert closure follows from that comparison.

Change only this existing TEST fixture: assert that the real producer's decoded canonical JSON starts with the object opening character, then build the same duplicate-field negative using an explicit fixed prefix and the original string tail. The real materializer encodes a schema-validated object with JSON.stringify (`OpenCodeV2SelectedFileKey.ts`, blob `50082e6220729d46670100e91de98c39eb3be62d`, encode/prepareIssue), so the new construction is byte-equivalent under the newly asserted premise. Keep the original acceptance-refusal assertion and every password, issuer, method, deadline, policy and canonical-encoding control unchanged. Net one TEST line; no production parser, sanitizer, permission, timeout, query configuration or suppression changes.

This makes the negative fixture's construction explicit; it does not establish that the current security finding is resolved. Independent source review confirms the producer/prefix relation and unchanged negative intent. Existing named controls and a fresh exact-head JavaScript/TypeScript analysis/security verdict remain required; no local execution or CodeQL PASS is claimed while the executor is offline.

### M16/M18 · P8 — проверка сохранённого cwd при config-only Create

Baseline: main `314f7affc9eb0c9feaac419c3896e103b11969c3`, проверяемый J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`. Original Teams Creation run `48723054794`, Linux job `149773922520`, дошёл до отказа config-only Save и затем получил `undefined` в проверке cwd на строке 2337. Сам harness ранее выключил Launch; `CreateTeamDialog` (`67dcd84fd20188719854e0ac38487fa9aa41081c`, 2787–2803) при этом штатно удаляет весь ProjectPathSelector. Отсутствие input не доказывает потерю сохранённого cwd.

План: только существующий `scripts/e2e/teams-create-page-desktop.mjs`, +14 TEST lines вокруг прежнего exact cwd assertion. Проверить исходный unchecked Launch, физически включить тот же toggle, дождаться исходного Custom working directory input и сохранить точное сравнение с `fixture.projectPath`; физически выключить Launch и дождаться unchecked перед прежним retry. Setter меняет только launch boolean/save, не cwd. Никакого повторного ввода пути, private state/API, нового deadline, native запуска или ослабления negative Save/editor-retention assertions. Same Host/corrected-name/config-only retry и native-never-launched checks сохраняются. Исполнение локально недоступно; source review и original current Teams E2E остаются требуемым подтверждением.

### M15/M17/M18 · P5/P8 — первый захват существующего native OpenCode preference owner

Baseline: main `314f7affc9eb0c9feaac419c3896e103b11969c3`, J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`. Packaged run `48723054854`, job `149773885367`, checkout `ba5239cbde3c7940257b7bc60ebd59ca7293339d` (tree J5): 190/190 harness controls, cold installation/cleanup и прежний directory-overlap oracle пройдены; global `loadView` остановился на обязательном массиве `configuredModels`. Native management row не имеет `preferencesRoot`, поэтому existing client правдиво отказывает в saved-settings capability. Artifact `16495955422` не прочитан; дальнейшая Settings/warm/native qualification не заявляется.

Pinned main runtime `777genius/agent_teams_orchestrator@v0.0.161` владеет `claude-multimodel` app overlay `opencode/global-runtime-preferences.json` (OpenCodeManagedPreferences `de74e692…`, ProfileManager `aaed5435…`); это не native auth/config dataHome. Тот же путь предоставляет существующий публичный `resolveClaudeMultimodelDataHomePath` из `@features/token-usage/main`.

План: только `src/main/composition/prepareHostSelection.ts` и `test/main/composition/resolveDefaultHostSelection.test.ts`. При существующей locked startup preparation захватить canonical app preference root и передать его через уже имеющийся preferences port. Для retained descriptor допускается только первый additive capture: прежний root отсутствует, исходный native account соответствует текущей discovered row, discovery присутствует и account не blocked. Authless/неподключённый native account сам по себе не blocked. Уже захваченный root никогда не заменяется, включая существующий V2 support-repair путь. Новый immutable descriptor публикуется штатно с `previous.assertCurrent`; старые descriptor/profile bytes, account seeds/revisions, runtime-source coordinates и in-flight captures не переписываются. Missing/blocked discovery не получает preference binding. Нет второго store, client fallback, нового API или ослабления FileManagedProviderPreferences guards.

Controls: реальные сохранённые app defaults/limits и неизменные native auth/config bytes; fresh capture и restart; upgrade descriptor с отсутствовавшим binding при неизменном исходном profile/descriptor; отказ добавления для missing/blocked discovery; сохранение ранее captured root, в том числе при V2 support repair. Оценка до реализации: +25–45 production lines и примерно +150–230 TEST lines в существующем файле; actual diff будет сверён перед freeze. Complexity 4/10, reliability 9/10, confidence 8/10. Локальное выполнение недоступно; исходные scoped controls/types и current packaged/native Settings proof остаются обязательными, PASS не заявлен.

### M01/M16/M18 · P8 — конечные startup phases в существующем Windows Teams receipt

Current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, Teams Creation run `48723054794`, Windows job `149773923060`: primary failure примерно через 90.891 s после launcher spawn; cleanup предшествовал exit 1 ещё на 0.968 s. Original closed `CREATE_PAGE_PROCESS_DIAGNOSTIC` содержит только launcher-spawn, primary-failure, cleanup-started и launcher-exit. Node inspector виден в сохранённом stdout tail, а не в event receipt; browser CDP URL не наблюдён. Точная незавершённая startup phase и причина не установлены.

План: только existing `scripts/e2e/teams-create-page-desktop.mjs`, поверх Linux candidate `be7fa788118db6db8d1d77eb8fae4d007a8fef7c`, +19 TEST lines. В существующую Windows launcher-spawn row добавить optional `startupPhases` с максимум шестью фиксированными timestamp keys. Использовать только те же входящие stdout/stderr строки `rememberAppLog`, исходные build/start/Node/browser/App-ready markers и уже captured observationOwner; каждый phase записывается не более одного раза. Отсутствующее поле означает unobserved, невалидные часы — null. Ошибки наблюдателя перехватываются. Raw строки, paths, ports и errors в projection не выводятся.

Исходные 16-event/8192-byte bounds и emit path сохраняются. Нет нового probe/read/RPC, действия, ожидания, deadline или production startup изменения. Все исходные сценарии и cleanup остаются; наблюдение не объявляется доказательством причины либо native PASS. Требуются source review и следующий original Windows Teams receipt; локальное исполнение недоступно.

### M15/M17 · P5/P8 — original guard только для участвующих provider rows

Baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`, current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`. V2 preflight run `48723054886`, Linux job `149773918437`: embedded business 1/1 PASS, затем original model-probe cancelled на 240000 ms; closed catalog receipt сообщает completed configuration capture и first-call `projection/held`, deadlineExpired=true, cleanup=true. Сохранённый CPU относит 69.583518 s к credential.check ancestry и 145.343793 s к source-custody ancestry; это пересекающиеся sampled stacks, не invocation counts и не доказательство причины/ускорения. Artifact `16495058490` не используется как новый runtime PASS.

Source-proven лишняя работа: в `packages/legacy-agent-host/src/adapters/providers/OpenCodeV2ManagementHost.ts` (`86aa3f653f9ce848f0f5188a1d06988748c62e35`, 282–294) свежий assertCurrent выполняется даже для inventory row, которую следующий чистый `sources.has(id)` сразу исключает. План — только поменять порядок этих двух соседних строк: absent-source `Set.has/continue`, затем прежний assertCurrent до любой actual credential capture/connected await. Fresh guard перед projection, проверки реального scope, после connected await и после disposal сохраняются. Нет cache, нового owner, I/O, deadline, polling или результата admission.

Scope: этот production файл, zero net LOC, и existing `packages/legacy-agent-host/tests/opencode-v2-management-recovery.test.ts` (`716d9a81de50e2bd2560516bda22b5a30bc88c22`), ориентировочно +120–160 TEST lines. Controls используют actual host catalog/coordinator/account/credential scope, заменяя только native transport: absent 1→33 rows без key capture/connected и без роста original guard count; participating source с fresh guard перед capture; revocation после inventory, через connected await, во время dispose и отказ retained proof после dispose. Все guard wrappers делегируют originals. Complexity 2/10, reliability 9/10, confidence 8/10. Source review и actual controls/native qualification обязательны; локальное выполнение недоступно, точная timeout cause и performance improvement не заявляются.

### M15/M17 · P5/P8 — стадия original Header replacement control на Windows ARM

Current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, Host Process run `48723054767`, Windows ARM job `149773939771`: первое подтверждённое падение — existing test 19, `host-fingerprint-identity.test.ts:264–276`, replaced=false вместо true за 14.1212 ms. Позже job отменён по своему сроку, итоговый TAP aggregate отсутствует. Отдельный native-path diagnostic не устанавливает причину этого replacement отказа; artifact `16496968648` не прочитан.

План: только `packages/legacy-agent-host/tests/host-fingerprint-identity.test.ts` (`16920bf1bfd2492f85803f85a17a8b825f3d9ffa`), ориентировочно +15–25 TEST lines. В том же исходном writer callback сохранить фиксированную последнюю стадию перед прежними path check/header read/replacement write/rename и закрытый код его exception (из allowlist либо other; без exception — null). Исходный error повторно бросается без замены. Только при !replaced, между двумя прежними assertions, вывести один bounded TEST JSON; ошибки projector/sink перехватываются. Нет нового I/O, retry, skip, таймера, production изменения или новой Windows rename политики. Все file/identity/sticky-lost assertions и прежние четыре native-path fields неизменны. Source review и исходный текущий control/native lane ещё требуются; локальное исполнение недоступно, точная причина и её исправление не заявляются.

### M16/M17/M18 · P8 — ограниченная проекция уже сохранённого pre-import file census

Original History run `48723054944`, direct J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`: Windows job `149773933146` (Schedule 47949 ms) и Linux `149773932894` (46665 ms) показывают после отказа `import:native-custody-unverified`. macOS `149773932530` остановился на startup/CDP, body недоступен. Точный underlying predicate custody refusal не наблюдён; причины по filename presence не выводим.

План: existing `scripts/legacy-agent-host/desktop-backend-failures.ts` (+42 helper lines), `scripts/e2e/project-scoped-team-history-desktop.ts` (+5 guarded emission + import), `scripts/legacy-agent-host/desktop-team-ui-smoke.test.ts` (+55 control lines + import). Читать только keys прежнего `f.archive` Map, захваченного до Add Schedule; digest values не читать. Новый закрытый output содержит schema/source/snapshotState, fixed roles logical/project-a/project-b и только девять известных first-component категорий launch-state/launch/bootstrap/stop/runtime/opencode/dot-opencode-runtime/work-sync/dot-bootstrap под exact captured roots. Task/partner/lookalike/traversal entries исключены. Root strings должны иметь один согласованный absolute style: Windows drive/UNC либо POSIX; mixed/relative roots дают unavailable. Backslash нормализуется только для Windows, а в POSIX остаётся буквальным символом. Это сохраняет containment и исключает ложное принятие POSIX sibling с backslash за child. Максимум 4096 keys, суммарно 1 MiB UTF-8, 8192 B per key/root; malformed/overflow остаётся unknown. Используется native Map iterator, без вызова пользовательских keys/toString/toJSON. Output <2 KiB, без file paths, names, digests или errors.

Emission guarded после прежнего failure.json, без нового FS/CDP/RPC, action, wait или cleanup. Поля явно фиксируют non-atomic observation, отсутствие proof of custody/cause и отсутствие directory census; empty directories исходно не сохранялись, поэтому absence всегда unknown. Existing controls проверят Unix/Windows roots, prefix exclusions, hostile digest/custom iterator, byte/key caps, privacy и неизменность Map, exact POSIX backslash-sibling negative, UNC positive и mixed/relative-root refusals. Источники до изменения: helper `563e2958802cbcc96623a4ef592f3fed2285cc7f`, runner `564d20fd0662698dc9b61cc4df67566ea3328377`, test `1d61f337a4a2c6e460106a4b8d0f96ce4cd194de`. Локальное исполнение недоступно; это диагностический source scope, без native PASS или установленной причины.

### M11/M18 · P8 — retained-only сведения о canonical Task image failure

Current J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, original run `48723054712`, job `149773891734`: canonical Task image ожидание завершилось по исходным 20 s после одного `DOM.setFileInputFiles`. Failure предшествует addReceipt read и окончательному command census; отсутствие этих записей не доказывает отсутствие dispatch/effects. Artifact `16495868616` не прочитан, runtime cause остаётся неизвестной.

План: только existing `scripts/legacy-agent-host/desktop-backend-failures.ts` и `scripts/legacy-agent-host/desktop-team-ui-smoke.test.ts`, ориентировочно +35–45 implementation lines и +55–75 control lines. Только для точного исходного image timeout добавить `imageFailure`, используя уже retained guarded own fields, steps и dialogs. Закрытая проекция содержит прежний file-input-attempt count, конечный addReceipt phase/reference marker, unknown/truncated observation и максимум 13 фиксированных aliases публичных сообщений (upload/transport/rejected/held/invalid-result/context-before/context-after/owner-unavailable/file-state/file-read/file-type/file-size/upload-failed). Это положительные наблюдения известной фразы, не доказательство причины или эффекта; missing receipt остаётся unknown.

Исходные 4096/8192 bounds сохраняются; raw text, filenames, paths, ids и errors не выводятся. Нет нового UI/FS/RPC/native read, action, retry, deadline или ослабления assertions. Для остальных failure modes прежняя projection shape сохраняется. Existing controls проверят finite aliases, privacy, malformed/truncated input, missing receipt и неизменность других projections. J5 originals helper `563e2958802cbcc96623a4ef592f3fed2285cc7f`, test `1d61f337a4a2c6e460106a4b8d0f96ce4cd194de`; применять additively поверх History scope, без overwrite. Source review и next original evidence pending; локальное выполнение/native PASS не заявлены.


### M15/M17 · P8 — завершение существующей Host process qualification в исходных test deadlines

На J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6` исходный Host process workflow `48723054767` отменил три job через примерно 1813–1821 секунд общего времени, пока ещё выполнялся первый набор из 19 Node test files. Это общий бюджет job, включающий setup/build и завершение artifact steps; длительность самого первого набора не утверждается превышающей 30 минут. Darwin Intel успел пройти 157 cases без assertion failure, включая один успешный case длительностью около 486.6 секунд. На Windows сохраняется отдельный реальный отказ case 19; увеличение внешнего бюджета его не исправляет и не позволяет пройти последующий gate при nonzero exit.

План: ровно в `.github/workflows/host-process-acceptance.yml` (исходный blob `b5f710a489e6fb6f2796c21bd08197a9c89f1188`) заменить только `process-fixtures.timeout-minutes: 30` на `60`, без роста строк. Все test/runtime deadlines, команды, последовательность, matrix, assertions и cleanup остаются прежними. Цель — дать существующей полной qualification завершиться собственным результатом вместо внешней отмены до следующих native stages. Ни устранение продуктовых отказов, ни performance/native PASS этим изменением не заявляются. Проверка scalar source и исходных cancellation facts выполнена; квалификация результирующего commit обязательна. Сложность 1, надёжность 9, уверенность в ограниченности scope 9.


### M11/M15 · P5/P8 — исходная roster operation не должна блокировать собственный первый Host Launch

На J5 `7d414ee670e965b47b4822ae83d6b6a094a045f6`, HostEmulated run `48723054712`, исходные jobs `149773891844`, `149773891893`, `149773891914` и `149773891962` остановились после физического Launch до runtime capture; сохранённая закрытая проекция показывает `hold/unknown`, готовые providers и вновь доступную обычную кнопку Launch. Отдельный source trace подтверждает конкретный дефект: private `live-roster.capture` зарегистрирован в исходном opening Set; первая проверка editable исключает его exact Promise, но fallback `connection.replaceRoster` теряет это исключение, и повторная реальная проверка перед CAS считает ту же операцию конкурирующей. Исходный never-launched fixture не задаёт `allowExperimentalLocalModels`, а UI добавляет `false`; optional schema не нормализует это поле, поэтому authored-only fast path не применим. Startup initialization уже завершена и не является причиной этой ветки. Внутренний stack исходного отказа не опубликован, поэтому этот доказанный source defect не объявляется единственной причиной всех jobs.

План: четыре production файла, суммарно ровно +15 строк. `packages/legacy-agent-host/src/composition/createRuntimeHostMethods.ts` передаёт уже существующий original pending (+1; 666 строк); `composition/executeLiveRosterMembership.ts` сохраняет внешний guard и передаёт его только private owner path (+3; 754); `team/TeamOwner.ts` добавляет только этот метод к существующему trusted `nativeRoster` Pick (+1; 798); `team/TeamRosterTransitions.ts` сохраняет публичный `replace(principalId, input)` двухаргументным и направляет оба пути в тот же CAS body, передавая optional exact Promise во вторую существующую проверку (+10; 523). Публичные RPC/DTO/connection не принимают Promise или новый selector. Оба physical/currentness guards, grant/revision повторная проверка, pending-command/runtime custody holds, receipts и replay остаются; никакая операция не удаляется из opening Set, все другие same-Team и unscoped promises продолжают блокировать. Нет нового таймера, retry, cache, admission fallback или изменения fixture на искусственный fast path.

Nearest controls — только существующие `packages/legacy-agent-host/tests/runtime-team-host.test.ts` и `packages/legacy-agent-host/tests/team-roster.test.ts` (план примерно 110–150 TEST строк, окончательный размер фиксируется в manifest). Реальный Host/NDJSON saved-only capture с отсутствующим→false параметром должен сохранить roster и exact receipt/replay/lookup без native allocation; обе реальные editable проверки должны получить один и тот же pending. Реальный filesystem Team owner и существующий runtime opening registry проверят чужой same-Team/unscoped opening, подменённый token и обычный public replace: отказ без изменения state/config/receipt. Проверка revoke после runtime proof сохраняется и распространяется на private path. Все прежние controls остаются. Исполнение Node/type/lint/native недоступно; обязательны текущие Host tests и исходные обычные UI Launch/runtime acceptance на результирующем head. Сложность 2, надёжность 9, уверенность в source cause и узкой authority propagation 9; runtime PASS не заявляется.


### M18 · P8 — механический порядок существующих type imports

Исходный J5 HostEmulated team job `149773891743` / run `48723054712` проверял direct `7d414ee670e965b47b4822ae83d6b6a094a045f6`. Все последовательные workspace typecheck команды дошли до lint; единственный fatal diagnostic features lint — `src/features/review-flow/contracts/types.ts:1:1 simple-import-sort/imports`. План меняет только порядок двух существующих type imports и удаляет лишний разделитель внутри общей type-import group (−1 строка). Исходные импортируемые типы/пути, четыре public re-exports и весь остальной текст остаются byte-identical; поведение и NodeNext pure-entry closure не меняются. Exact grouping взят из действующего repo ESLint config, comparator — из реально установленной12.1.1 primary source; локальный ESLint/formatter/typecheck не выполнялся. Требуется штатный current-head lint verdict; source-only механическое соответствие не объявляется whole-workflow PASS.


### M18 · P8 — существующий stdio fixture обслуживает фактическое чтение project board target

На текущем J5 исходный Full CI validate job `149805213499` завершил build и дал 35 PASS / 1 FAIL в `mcp-server/test/stdio.e2e.test.ts:434`. Existing controlled HTTP fixture (blob `01228806ea3c526c709f732ce6c3e0668e101ed5`) безусловно ожидал POST `/api/teams/e2e-team/group-chats/list`; production `withProjectBoards` перед исполнением bound group/task tool выполняет GET `/api/teams/e2e-team/board-target`. Именно assertion внутри fixture отказывает на этом обязательном GET и его прежний catch возвращает 500. Main route и shared project-board projection подтверждают обычный ответ `{ teamName: 'e2e-team' }`; изменение продукта или обход нового чтения не требуется.

План: только тот же existing TEST file, +10 строк. Добавить точную GET branch с проверкой метода и отсутствующего body, записать её в прежний request trace и вернуть существующую shared-route форму. После первого фактического `task_create` проверить ровно одно такое чтение. Прежние POST/path/body проверки, lifecycle assertions, stdio process/env, deadlines и cleanup остаются; никаких новых product routes, разрешений, Host capability или ослабления oracle. Это controlled routing/catalog prerequisite, не native qualification. Source proposal независимо проверен; локальные test/type/lint и current-head CI ещё не выполнялись. Run ID исходного Full CI здесь не утверждается: подтверждён job ID выше. Сложность 1, надёжность 9, уверенность в ограниченности source scope 9.


### M15 · P8 — синхронизация существующего OAuth join control с фактическим finalize

В исходной J5 Windows qualification existing case `genuine absence performs one fresh native start and one joined final projection` завершился примерно за 2452 ms с finalize spy count 0 на `capturedProviderOAuth.test.ts:2090`. Этот case использует реальный Host operation owner, physical Header/receipts и исходные file-custody проверки. Его `vi.waitFor` не задаёт timeout и вносит вспомогательный односекундный deadline; контракт завершить OAuth/finalize за одну секунду в owning producer или assertions отсутствует. Содержательный контракт case — один fresh start и одна общая final projection для идентичных concurrent callers, включая присоединение третьего caller, пока исходный finalize ещё удерживается gate. Наблюдённый отказ не доказывает ни конкретную причину задержки, ни последующий успех finalize.

План на опубликованном J6 (`823f94dd`, tree `904966fda9aa95171cd81b7e99580af3bfdf7b83`): только `test/features/runtime-provider-management/capturedProviderOAuth.test.ts`, исходный blob `ac1e91ae66764e022ba4f2bd48edddbc4fffa4db`, ориентировочно +7–10 TEST строк; фактический размер фиксируется при final review. Перенести существующий gate в scope test cleanup, добавить entered deferred и разрешать его только после прежнего assertion реального Host receipt `phase: completed, resourceHeld: false` внутри finalize. Вместо spy polling дождаться `Promise.race([entered.promise, a])`, затем сохранить исходный count=1 и все identity/join/call-count/retained-intent assertions. Раннее отклонение `a` сохраняет исходную ошибку; раннее успешное завершение без finalize не обходит count assertion. В finally освободить тот же gate и наблюдать исходный `a` до прежнего `f.cleanup()`, не заменяя первичную ошибку cleanup rejection.

Внешний Vitest `testTimeout: 15000`, реальные producer/native 30000 ms, source/currentness guards, OAuth действия, данные и ожидаемые результаты не меняются. Новых таймеров, fake clock, RPC, retries или acceptance exemptions нет. Это TEST synchronization correction, не performance repair и не native/OAuth PASS. Root и независимый source review подтверждают соответствие исходному join contract; test/type/lint и resulting-head CI не выполнялись. Сложность 1, надёжность 9, уверенность в границе scope 9.


### J7 — native preference preservation: restore the canonical type of the mutable repair row (M15/M17, P5/P8)

The original J6 Teams Linux job 149841778023 failed typechecking at `prepareHostSelection.ts:577` with TS2322: a retained `CapturedProviderPreferencePaths` permits `projectRoot: string | null`, while the new discovered-row spread was inferred with `projectRoot: null`. This is a type blocker before native qualification; no additional runtime failure is inferred. Baseline is J6 `823f94dd3f170463da13c99a99be26c91bcc911c`, source blob `a3fc9b6080b69a7f5f7e59e8e22cf293210f844c`.

Change only the fresh local `repaired` spread in `src/main/composition/prepareHostSelection.ts` to a shallow mutable mapped type of the existing canonical `old` row. Plain `typeof old` is insufficient because the canonical descriptor declares its properties readonly; the mapped type removes readonly only from this newly created local copy and preserves the exact existing field types, optionality and nested readonly preference paths. The initializer and all assignments/deletion/publication remain unchanged at runtime. No assertion, import, schema, owner binding, root replacement, revision, account-admission or currentness change. The approved seven native-preference controls remain unchanged.

Exact replacement is:
```ts
        const repaired: { -readonly [K in keyof typeof old]: (typeof old)[K] } = {
          ...discovered,
        };
```

Scope: one production file plus this existing ledger; +2 physical source lines (616→618), no new tests. Source consistency was independently checked against `readCapturedProfile.ts` blob `b815c23178257533d66c47fb3ca214a93febcb7a` and `buildHostProfile.ts` blob `b0fa9e7f94cef703b0106282ccd2ffd2103e3fa8`. Complexity 1/10, reliability target 9/10, source confidence 9/10. No compiler, formatter or native execution occurred offline; current-commit typecheck and the existing preference/native controls must qualify the result.


### J7 successor — narrow the retained Task image summary before the existing property assertion (M15/M17, P8)

On J7 `5f7b482ed75fb8f740db1627c40c4023301cf1ea`, Sentry Linux run `48747844646`, job `149855950672`, completed the ledger and Host TypeScript builds, then failed the standalone script profile with TS2638 at `scripts/legacy-agent-host/desktop-team-ui-smoke.test.ts:6450`. The existing summary has unknown-valued fields; truthiness alone does not establish the object type required by `in`. This is a TEST compilation blocker, not a new runtime or diagnostic-producer failure.

In the same existing control, insert an explicit object-type guard between the original truthiness and exact `imageFailure` property assertions. The original failing-mode/timeout predicates, negative cases, bounds, privacy assertions, producer, runtime actions and deadlines remain unchanged. No type assertion, import, new helper or new test is required. Exact replacement:
```ts
  assert.ok(
    summary.taskBoardFailure &&
      typeof summary.taskBoardFailure === 'object' &&
      'imageFailure' in summary.taskBoardFailure
  );
```

Scope: one existing TEST file plus this ledger, +4 source lines (6451→6455), original blob `cd97a3bc0349ce9bad4469cee5e690e6e828d4fb`. Complexity 1/10, reliability target 9/10, source confidence 9/10. Source checked only; no Node/TypeScript/formatter execution offline. The unchanged standalone script typecheck and existing controls must qualify the resulting commit. Workflow timing/reordering is outside this entry.

### J7 successor — expose the unresolved Windows Header failure before the long process cohort (M15/M17, P8)

The previously observed Windows Header replacement control remains unresolved (J5 WinARM run `48723054767`, job `149773939771`, case19: expected `replaced === true`, actual false). The original multi-file process cohort also contains expensive independent controls, delaying its terminal result and the retained failure diagnostics. This change improves the order of qualification; it does not repair or reinterpret the Header failure.

In `.github/workflows/host-process-acceptance.yml` (J7 blob `0fbe235b2b7a31fdf02103f1c3b819243d22d9c0`), add one Windows-only step immediately after the existing controller/Host/test builds and before the credential-leaf step. Run the unchanged `host-fingerprint-identity.test.ts` with the same pinned Node24.21.0 and TAP reporter, preserving its output as `process-acceptance-evidence/windows-header-identity.log` through `set -euo pipefail`. The source/platform binding and evidence directory already exist at this point; the existing always-upload includes the new log.

An early failure fails the job. An early PASS qualifies only this prerequisite: the original complete 19-file command still runs unchanged and repeats Header alongside every existing contract, followed by the original Vitest/native gates. No subset can qualify the overall job. All original matrix entries, test/runtime deadlines, the 60-minute job ceiling, permissions, assertions, actions and native acceptance remain unchanged. This is a targeted duplicate of one existing file to surface a known concrete failure promptly, not a failure retry or a substituted acceptance path.

Scope: one existing workflow plus this ledger; one added gate, five substantive YAML lines (six if separated by a blank). Complexity 1/10, reliability target 9/10, source confidence 9/10. Header execution and runtime cause remain unqualified; no local Node/YAML/native run occurred. Resulting ordinary Windows CI must establish the outcome.


### M15/M17 · P5/P8 — failure-only observation of the calling Node primary token

The original J5 Windows ledger job 149805213520 (run 48723055020) refused the strict private credential-leaf owner check: the leaf owner was classified as Administrators and matched the observing PowerShell token owner. This does not establish the token used by the original Node creator or its worker thread. The genuine Host credential controls passed the same strict helper on both Windows architectures, including an asynchronous-file negative control before its intentional DACL mutation. These observations do not identify a Node-version, runner, publication, or impersonation cause.

Before changing either TEST file, record this bounded diagnostic scope: `packages/legacy-agent-host/tests/fixtures/windows-test-acl.ts` (62b6c09de686d244747a6fb83a045257b164cfce) and its existing `packages/legacy-agent-host/tests/windows-test-acl-diagnostics.test.ts` (cb0707b316b2d453bba088fc0d68ad0e07acc6de). On the existing leaf-owner failure only, preserve the original detail and owner diagnostics before attempting a fixed in-memory PowerShell observer. The observer queries only the calling Node process selected by the helper's own `process.pid` through controlled environment input, using `PROCESS_QUERY_LIMITED_INFORMATION` and `TOKEN_QUERY`; it reads the process primary token and always disposes WindowsIdentity and closes both acquired handles. It neither changes a token nor changes a file, ACL, owner, or acceptance result.

The two additional output values are closed facts: `node_primary_owner_kind` (`user`, `system`, `administrators`, `other`, or `unknown`, with `user` relative to that same Node primary token's User), and `node_primary_user_match` (`true`, `false`, or `unknown`, comparing Node TokenUser with the existing PowerShell observer User). No SID, PID, path, raw stderr, or arbitrary token value is emitted. These are observations of the primary token at failure, not proof of the token at creation or an impersonated worker-thread token. Observer/read/parse failure leaves the new values unknown and cannot replace the original refusal. The original 15-second process bound, 4096-byte output bound, single ACL observation, strict Owner==User/DACL assertions, and all product code remain unchanged. The optional observer adds failure-path work inside the existing bound; no equal-wall-time claim is made.

Extend the existing parser controls for exact enum acceptance, unknown/malformed input, privacy, and non-owner refusals. Estimated change: 80–110 TEST lines across the same two files; complexity 3, reliability 8, confidence 8. Source review only: Node/PowerShell, type, lint, and native qualification remain pending on the resulting head; the current owner failure is not diagnosed or waived.


### M19 · P7/P8 — publish foreground TEST service readiness after its stop handler exists

The original J5 Sentry Linux SDK run 48723054742/job 149773888386 reached primary SIGTERM completion, its model acknowledgement, a healthy neighbor, Runtime closed/released, normal Host exit0, and SDK-root absence, then exhausted the unchanged neighbor-closed wait. Its stdout does not contain the neighbor lifecycle rows. This does not establish which signal or process-group event caused that failure.

Source review separately proves a readiness race in `scripts/legacy-agent-host/fixtures/process-foreground-service.ts` (ad7bf398667ce9b5cb8cf90801f46fce553048eb): normal mode publishes the service file before awaiting the listening record and before installing its SIGTERM handler, although consumers treat that publication as readiness. The existing natural-request mode already publishes after those prerequisites. Before editing, approve only removal of the early normal-mode publication block and make the existing final listening-record/atomic-rename block unconditional. This moves the same two existing operations; it adds no signal, HTTP request, timer, retry, deadline, or production behavior. Both modes publish only after the close handler, original timer, and listening record exist. The 300000ms lifetime still starts at the original captured start time. The current readers and existing atomic-publication/strict-deadline controls require no earlier visibility. Scope: one existing TEST fixture, −6 physical lines (94→88); complexity 1, reliability 9, confidence 8. Existing genuine normal-SDK and Windows natural-mode qualification remain pending on the resulting head. This repairs a source-proven readiness race, not a proven cause of job 149773888386.


### M19 · P7/P8 — report only the original failed neighbor observation

The original J5 Sentry Linux SDK run48723054742/job149773888386 passed primary SIGTERM completion, its acknowledgement, neighbor health, Runtime closed/released, original Host exit0 and SDK-root absence, then exhausted the existing neighbor-closed wait. Stdout contains no neighbor lifecycle rows; artifact16496200126 is unread. This does not identify missing signal delivery, process-group escape, forced termination or a file-write failure. Existing lifecycle observation is a child NDJSON read, and the selected provider already orders original-owner cleanup before SDK EOF/close.

Before editing, approve only `scripts/legacy-agent-host/desktop-native-process-host.ts` (898698214067e20d21d6d25ca62cad0d0e0ac5cd) and focused controls in existing `scripts/legacy-agent-host/desktop-native-process-ui.test.ts` (2cf1284f9e076a73bdeb379d1d373f833fc4f1e5). In the original neighbor wait predicate, clear a local cached observation immediately before its existing lifecycle read, retain only that successful read's already-validated maximum3 object rows, and keep the identical `some(event.event === 'closed')` acceptance. On failure, a same-file synchronous reporter projects only those cached rows and emits at most one fixed `TEST_NATIVE_NEIGHBOR_LIFECYCLE_FAILURE` marker, then throws the identical original error. It performs no additional file read, HTTP request, process action, await, retry or timing observation. Undefined cache means the original read/parse/row validation did not provide rows; it is not specifically classified as a filesystem error.

The closed output contains fixed schema/source (`original-predicate-observation`), `atomicWithFailedWait:false`, `establishesCauseOrEffects:false`, observation available/unavailable, event count0–3 or null, at most3 event/reason pairs, and closed-presence boolean or null. Event literals are listening/closing/closed/unknown; reason literals are SIGTERM/SIGKILL/natural-ttl/natural-request/unknown/null. A literal in the file is not signal-delivery evidence. Parsed rows without closed remain distinguishable from unavailable rows; absent or invalid diagnostic input cannot become absence/custody proof. Project only data properties through fixed values; never serialize raw rows, getters, PID, path, credential, or error content. Bound the serialized marker to1024 bytes; projection/sink failure preserves the exact original error.

The original30s deadline,100ms interval, read count, primary/root/neighbor oracles, SIGTERM requirement, cleanup, artifacts and source-freeze checks remain unchanged. No CLI/workflow change: the marker is emitted at the owner because the current Linux wrapper discards native proof on rejection and prints only its summary. Existing controls exercise finite projection, unavailable/malformed/oversized rows, getter/private-data refusal, one sink invocation, and exact primary-error identity including a throwing sink. Estimated delta:25–40 helper lines plus the small cached-wait/catch block,45–65 TEST lines, no new files; complexity2, reliability9, confidence8. Source review only; actual native cleanup and Node/type/lint qualification remain pending.

### M15/M17 · P5/P8 — POST-EDIT adoption of external Header TEST commit

Commit8d597fe9ba98a57a9fe28aefa42b1bfd145a0b1b (parent45ea5d009851be894a66dea191d87ec82f07cadb, tree8d153926162711c5fba5bda5ffac39665c1392d2) was already published by a concurrent writer before this record. This is an explicit post-edit adoption and independent source review, not a pre-edit authorization or a team-authored publication. Its only source change is +7 TEST lines in `packages/legacy-agent-host/tests/host-fingerprint-identity.test.ts`, blob30086bdb275bd6681e543e4bb61a880a36571bb8→971c46c7fc257aa84db0490f97edc13ec1b7510c.

The Windows case defers its equal-bytes path replacement at the first nonempty Header callback. Exact current production2f3deb5e pins the originally created identity before that callback; the next callback is syncDirectory/checkDirectory after FD close and before read-back. Thus the original captured-identity refusal, fresh-reader acceptance, unchanged bytes and sticky old-reader rejection remain substantive. It adds a TEST sequencing dependency on those two existing callback positions; no production guard is removed. Full source inversion restores the prior TEST bytes. Actual Windows replacement-stage/errno has not yet established the comment's OS explanation, and neither native success nor the cause of the earlier replaced=false failure is claimed. Preserve this external commit and qualify its resulting head normally.


**Post-edit source reconciliation.** The authorized cache-only implementation changes exactly the same two existing TEST files: `desktop-native-process-host.ts` +57 physical lines (574→631), and `desktop-native-process-ui.test.ts` +75 (771→846). The delta exceeds the estimate because the reporter reads only own data properties, handles getter/inherited/unknown inputs without treating them as absence, and the focused controls cover those cases plus private-data exclusion and original-error preservation. `closedPresent` is true only for a positively recognized closed row; otherwise it remains null for unavailable/unknown event observations, and is false only for a fully known parsed sample without closed (including a valid empty sample). No additional read, await, process/HTTP action, deadline or accepted result was introduced. Full remote readback and inverse comparisons restore the original two blobs; the authorized base, other source files and prior ledger entries are preserved. This is source-level verification only: Node, TypeScript, lint, formatter and genuine SDK/native execution have not been performed for this candidate, and the original neighbor cleanup failure is not claimed resolved.

### 2026-12-10 — dependent GetTok live Add: original roster fence

M01/P8 on child `367e23c2`: native run `48601961668`, job `149350738990`, failed
after its first four passed phases at `main-managed-live-add-managed-member-wait-dialog-close`
(150004 ms, zero upstream calls, three owned process groups retired, no Host Stop ACK).
The four-file Main correction confines existing committed-roster observation to
original `team.roster.replace` preparation, avoiding self-reentry into its held
command fence; normal bind/unbind/cold recovery and all owner/revision guards remain.
Real command-fence/managed-draft regression: RED at 5 s → **22/22 GREEN** across
the three affected suites; changed-file lint/format and source-size guard PASS.
Parent `13d868ef` is included by local ordinary merge `593cb9`; protocol **5/5**,
parent `2ad8002c` fixture **7/7**, Main boundaries **42/42**, harness controls **2/2**.
The full artifact hash, source-loader digest and scope limits are recorded in
`docs/validation/host-gettok-integration.md`. No new native or complete typecheck PASS.


### J10 — Windows Product: закрытый marker причины недоступности Create (pre-edit, TEST only)

Оригинальный J9 run `48756536671`, job `149885317072`, исполнил checkout `6214d068071469cbba3e0a9701ed25291793f6aa` / tree `60c917a7b811773b36fbff0bda809799edf6889f`. Исходный 240-секундный wait завершился ошибкой `UI read timed out: original Create completed; no mutation retry`. Последующая закрытая выборка сохранила `create.visible=1`, `create.disabled=1`, `launch=checked`, `authorityNotices=1`, `alerts=1`, `invalid=0`, `spinners=0`, но не роль notice и не его уже существующий marker. Проверки native-ready и Restart ещё не достигнуты; причина отказа и Host effects не установлены. Artifact `16509438717` (4073 bytes), upload SHA-256 `4026683a2090133bd34860773f0608d9d9d37f83908e19f370419fcc8553b73b`; ZIP не прочитан.

Связь со Stage1 §0: это диагностическое уточнение в существующих M01/M15 и P5/P8; исходная база main — `314f7affc9eb0c9feaac419c3896e103b11969c3`. Production rendering Notice в этом изменении не меняется: используются его существующие закрытые marker и role, без нового вычисления launch authority. Выполнение main не утверждается. Выборка делается после исходного timeout, не атомарна с failed wait и сама по себе не устанавливает причину отказа, dispatch либо наличие или отсутствие Host effects.

План ограничен двумя существующими TEST-файлами: `scripts/e2e/windows-product-host-ui.ts` (`fd231203553b81646647f9dc995cd3dfe97b38ae`) и `scripts/e2e/windows-product-host-ui.test.ts` (`fdb13d32e8079401784538a041ff0a39fb667d85`). В той же единственной failure-only CDP-выборке сохранить только уникальный `#create-team-launch-authority-blocker`: роль `status|alert|unknown` и существующий marker длиной не более 1536. В Node читать только собственные data properties, затем канонизировать marker существующим `readProviderLaunchAuthorityMarker` из `src/shared/utils/providerLaunchAuthorityMarker.ts` (`0ade90ad4a2652f200b549212ce6f67a37a346b2`). Выводить `authority` с закрытой ролью и декодированным каноническим `v/state/providers`; отсутствующий, неоднозначный, некорректный, неканонический или oversized marker остаётся unknown. Не выбирать произвольный notice при количестве 0 или более 1. Raw attributes, текст, IDs, paths и произвольные свойства в вывод не попадают. Selector счётчика спиннеров уточняется до `svg.animate-spin,svg[class~="motion-safe:animate-spin"]`, чтобы учитывать существующий класс продукта; это только точность наблюдения.

Сохранить прежние counts и их bounds, owner checks до/после выборки, сериализацию до изменяемого sink, единственный failure stdout и идентичный исходный exception. Не добавлять CDP-вызовы, действия, retry, provider/model/project changes или deadline; исходные 240 секунд, все бизнес-assertions и дальнейшие native gates остаются. Ближайшие controls проверяют status/alert, единственный/отсутствующий/неоднозначный notice, canonical/invalid/private/oversized marker, отказ чтения attribute/getter, действительный motion-safe selector, privacy, одну выборку, два owner checks и сохранение исходной ошибки.

Оценка: +22–30 строк helper и +65–90 строк существующих controls; точные дельты фиксируются после source review. Сложность 3/10, надёжность 9/10, уверенность 8/10. Это план диагностического уточнения по прочитанному исходному коду, не установленное исправление product cause и не новый Node/TypeScript/formatter/native PASS.


### J10 — Diagnostics: локатор исходного verifier и закрытый контекст MSB4018 (pre-edit, TEST only)

Stage1 §0: существующие M01/M15 и P8; baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`. В J9 run `48756536663` Windows job `149885321059` и Linux job `149885321127` исполнили synthetic `33801da99aa0a4b7a6e82af774d8deae2d363d4d`, tree `60c917a7b811773b36fbff0bda809799edf6889f` = J9, под Node26.12.1. Оба остановились на первом `version-exit` с общим `Verification failed`; последующие scenarios не квалифицированы. Wrapper уже сохраняет original child stdout/stderr в private artifact, но не публикует исходный stack locator. Windows дополнительно сохранил CMake4.5 / VS18-2026 / compiler-ID failed / MSB4018 / staging failed; эта запись не доказывает непосредственную причину verifier отказа. Linux inner cause не наблюдена. ZIP не прочитаны: Windows artifact `16510129982`, 1398706 bytes, upload SHA-256 `71589392fe7a8f335c8faefd65bceed96e0aa0aef15f920ab8e4f4b78947719c`; Linux `16510508338`, 1395188 bytes, `0f061d5eb1a195afea4888db103bfaa5208297d54b103b7c7d7dde6bd0148b5f`.

Изменение ограничено тремя существующими TEST-файлами: `scripts/e2e/opencode-diagnostics/run.mjs` (`a201581a49f6d77c631c1ac19231e7d1e5e7b320`), `platform.mjs` (`395f46fc745052cbbbb6747c6ec3b9afc8e841fa`) и `platform.test.mjs` (`3215b7b94f8a43163bee8b0cb367b99c671d73c6`) в том же каталоге. Из УЖЕ полученного `result.stderr` вывести первый распознанный stack frame только по фиксированному allowlist owning harness/scenario basenames, с положительными ограниченными line/column и фиксированным scenario либо unknown. Вход не более64KiB UTF-8, без усечения; отсутствующие, oversized и непригодные данные остаются unknown. Один best-effort marker не более1024 bytes размещается после исходного сохранения artifact и перед неизменным общим throw. Raw stderr/stdout, сообщения ошибок, пути, имена функций и произвольные свойства не выводятся. Это локатор наблюдённого stack frame, не доказательство первичной причины; projector и sink не могут заменить исходную ошибку.

В существующем `projectWindowsConfigureDetails` дополнительно использовать только уже прочитанные CXX message-v1 events последнего configure document, относящиеся к MSB4018: закрытый `compilerIdTask` (`CL|unknown`) и не более четырёх уникальных `exceptionKinds` из фиксированного списка известных .NET типов. Неизвестные типы не копируются; отсутствие распознанного типа не означает отсутствие exception. Новые поля в старом retained JSON остаются unknown при отсутствии/непригодности, сохраняя прежние compiler/configure/staging/code facts. Native error codes/HRESULT и предположения об environment не добавляются. Новых файлов, чтений, CDP/RPC, процессов, probe, retry, timer, переменных окружения или product changes нет; все исходные assertions, deadlines и cleanup сохранены.

Ближайшие controls: Linux/Windows stack locations, точные owner/number bounds, отсутствующий/oversized/malformed/private stderr, незнакомый owner, privacy и сохранение неизвестности; для CMake — известный CL/тип, неизвестные и лишние типы, last-document/CXX isolation и отсутствие raw text/path в результате. Оценка: platform +28–40 строк суммарно для двух узких проекций, wrapper около5 строк плюс import, существующие controls около55–85 строк. Итоговый platform должен оставаться не более800 физических строк (исходно757), без изменения cap/baseline и без нового helper file/refactor. Сложность3/10, надёжность8/10, уверенность8/10. Source-only план; не заявлены найденная runtime cause, исправление environment или новый execution/native PASS.


### J10 pre-edit — retain the original V2 model-probe phase observation (M15/M17; P5/P8)

Stage1 §0 comparison remains main `314f7affc9eb0c9feaac419c3896e103b11969c3`; this is evidence for the existing Stage1 V2 acceptance path, not a claim that main ran or passed that new path. Current J9 `6214d068071469cbba3e0a9701ed25291793f6aa`, run `48756536780`, Linux job `149885323002`, admitted the original model-probe request twice as `running` (the second call is the same-command replay), then its first read returned `held`. No model request occurred and catalog execution had not started. The actual underlying refusal is unknown. Original artifact `16510844564` (14,675 bytes; upload SHA-256 `dd462049d8af124444ce18b90333005a0b90fcd24c048e20641adcfbfc82b16f`) was not downloaded.

The existing production probe already emits `legacy-agent-host: opencode-probe` with finite phases, including separate startup timer, parent and lifecycle abort observations. The current TEST stderr consumer drops that prefix. Before edits, scope is limited to the three existing TEST files `tests/fixtures/native-opencode-team/passive-diagnostics.ts`, `tests/opencode-v2-model-probe.native.ts`, and `tests/native-host-close.test.ts` under `packages/legacy-agent-host`. In the same existing line decoder, privately match the known original command hash and first Host epoch, then retain one separate last-observed record: one of the producer's 72 fixed phases, sequence 1–72, elapsed milliseconds 0–3,600,000, and existing submit facts projected through fixed enums. Hashes, commands, paths and raw text never enter the receipt or stdout. Preserve the original passive events, counters and reservations; add the closed record to the existing receipt/failure envelope within its unchanged 2,048-byte cap. Missing, malformed or unobserved data remains unknown; a last observed phase is neither atomic with failure nor proof of its cause or native effects.

Estimated delta: 50–65 TEST helper lines, 3–5 caller lines and 55–80 focused controls for correlation, chunking, bounds, privacy and unchanged ordinary-event behavior. No extra listener, read, probe, native action or clock; the original 60-second probe, 30-second startup, 75-second wait and 240-second test bounds and every acceptance/cleanup assertion remain unchanged. Complexity 3/10, reliability 8/10, confidence 8/10 for source design only. Local tests, typechecking, lint and native qualification remain unexecuted; a resulting-head run is required.

### J10 pre-edit — complete the existing packaged harness module re-export (M15; P7/P8)

Against the unchanged Stage1 §0 baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`, current J9 packaged run `48756536747` / job `149885315283` tested synthetic `33801da99aa0a4b7a6e82af774d8deae2d363d4d` (the J9 tree) on Node 26.12.1: 188 of 189 controls passed. The candidate-evidence seed/start control failed during ESM linking because its existing mocked platform module did not re-export `readWindowsConfigureDetails`, now imported by the real harness. Artifact `16512446704` (17,081 bytes; upload SHA-256 `a1a1fe014e886b6d15f1e566a15e9b33d11adaa9396b863a27787cdd1e8c50d2`) remains unread as a ZIP.

Before editing, scope is one existing TEST line in `scripts/e2e/opencode-diagnostics/packaged.test.mjs` (`e14a19b3404786a57386c7bc0a892515bda36db1`): add `readWindowsConfigureDetails` to the same re-export list from the actual platform helper. Net line growth is zero. Preserve the real function, loader identity, seed/start behavior, all assertions and deadlines; no fake implementation, production change or gate removal. Complexity 1/10, reliability 9/10, confidence 9/10 for the source correction. The existing actual child-module control must qualify it on the resulting head; no local execution or native PASS is claimed.

### J10 pre-edit — preserve the captured Team label when copying a Host Team (M01/M15; P5/P8)

Stage1 §0 baseline is main `314f7affc9eb0c9feaac419c3896e103b11969c3`. In current J9 run `48756536789` / Linux job `149885324927`, the existing physical Launch dialog, config-only refusal/preservation and subsequent save passed; the Copy editor then proposed an opaque `host-team:` selection key as its new name, failing the unchanged name assertion at `teams-create-page-desktop.mjs:2418`. The old `handleCopyTeam` remained byte-identical to main, but the Host projection now separates the opaque API selection key from its captured `displayName`. This proves a presentation compatibility defect; it does not qualify later native steps.

Before edits, scope is exactly `src/renderer/components/team/teamCopyData.ts` (`8d9b8c16002612f827d32f10ba121d401ff14b88`), its existing caller `TeamListView.tsx` (`52b6df619e7eba25249a63af100ace59658aedc5`), and `test/renderer/components/team/TeamListViewCustomTemplates.test.tsx` (`c792e3341785871b451b7e2bbe750330245b843e`). Resolve the source by its exact existing key; for a Host row, derive the copy-name seed from that same row's captured display label using the existing Create-name sanitizer and unique-name logic. Missing or empty source labels refuse through the existing catch. Preserve legacy naming, all opaque keys passed to saved-request/data APIs, and every copied provider, member, settings and working-directory value. No new store, public contract, capability, selector or E2E oracle change.

Estimate: 14–20 production helper lines, a shrinking caller replacement keeping `TeamListView` within its existing 1,444-line limit, and 40–70 focused existing-component TEST lines. Actual Copy controls must prove opaque-key API affinity, label collisions, copied fields and missing/empty-label refusal; the original legacy control remains. Complexity 2/10, reliability 8/10, confidence 8/10 for source design. Type, lint, component and native qualification remain pending on the resulting head; no execution PASS is claimed.

### J10 pre-edit — History: closed observation of the existing native-custody refusal

Stage 1 §0: existing History/Schedule and stopped-import acceptance, P5/P8; baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`, observed candidate J9 `6214d068071469cbba3e0a9701ed25291793f6aa`. Run `48756536817`, Linux job `149885323520` and Windows job `149885324106`, reached the original Schedule failure with `native-custody-unverified`; the retained pre-import census contains A/B work-sync entries. These observations do not identify the rejecting predicate or establish native custody. No admission repair is inferred.

Before source edits, authorize exactly eight existing paths: the three stopped-import owners `createLegacyStoppedTeamSource.ts`, `legacyStoppedSourceDiagnostic.ts`, and `createStoppedImportDiagnostic.ts`; existing tests `legacyStoppedImportSource.test.ts` and `stoppedImportDiagnostics.test.ts`; `desktop-retained-open-diagnostics.ts` and its existing test; and `project-scoped-team-history-desktop.ts`. At the original native-custody refusal, preserve the original short-circuit order, single directory census, predicate, fences and identical thrown error. Record only immutable finite observations (`launchAbsent`, `nativeIdentityEmpty`, `originalReleasePresent`, and `firstBlockingArtifact: not-read | work-sync | other-native`) through the existing private error-diagnostic association and existing application/prepare diagnostic sink. Reuse or ambiguity produces unknown; no raw artifact names or new authority are introduced.

The TEST runner will explicitly add failure-only reads of the original disposable profile’s fixed `user-data/logs/app-errors.ndjson` and rotated `.1.ndjson` after existing cleanup. Reuse the existing POSIX private-root/UID, no-follow/nonblocking open, single-link, original FD/path/parent/currentness checks and unchanged limits (2 MiB per file, 8,192 records, 64 KiB per line). This is new diagnostic file I/O, not a new product probe. Preserve the existing retained-open reader’s PID/hash policy and controls. Windows remains diagnostic-unknown under the same ownership policy. The existing profile plus the original Schedule time interval and exactly one matching durable record is only non-atomic observation; missing, stale, invalid or multiple records remain unknown. No PID/intent correlation, admission, custody, or exact-cause proof is claimed.

Extend the nearest actual owner, durable formatter and bounded-file controls for the unchanged HOLD/no-staging behavior, original census count, finite fields, privacy, reused errors, sink failure, stale/ambiguous records and original reader compatibility. Preserve every existing business assertion, action, timeout, cleanup and primary failure. Estimated delta: 45–70 production diagnostic lines and 257–365 TEST/reader lines across those eight existing files; no new file or workflow. Complexity 4/10, reliability 8/10, source-confidence 8/10. Source review and resulting-head qualification remain required; no execution or native PASS is claimed.

Exact History scope anchors for that pre-edit record:

- `src/features/agent-backend/main/infrastructure/stopped-import/createLegacyStoppedTeamSource.ts` — `0671b6d6dbea54deb7173a214aa496407bb90552` (+15–22).
- `src/features/agent-backend/main/infrastructure/stopped-import/legacyStoppedSourceDiagnostic.ts` — `543c09ff28b21a975badfdb06f9a478bc78b0255` (+25–40).
- `src/features/agent-backend/main/infrastructure/stopped-import/createStoppedImportDiagnostic.ts` — `40c0577790123d91412bad834e4a4da72ec4e32d` (+5–8).
- `test/features/agent-backend/legacyStoppedImportSource.test.ts` — `f3f7b21111f36425b3cf6e933103899f9e26b57c` (+45–65).
- `test/features/agent-backend/stoppedImportDiagnostics.test.ts` — `edd062e535514de40e960142b29e223949caf38d` (+25–40).
- `scripts/legacy-agent-host/desktop-retained-open-diagnostics.ts` — `d53c30bca86b4c2795882e241b191a83b3ba75f0` (+90–120, including mechanical reuse of the existing private reader).
- `scripts/legacy-agent-host/desktop-retained-open-diagnostics.test.ts` — `e9704357fe480448bea22ba6dd026e86eaa49391` (+85–120).
- `scripts/e2e/project-scoped-team-history-desktop.ts` — `f4ba4904792e40ab36aa4240aa940b31de05a07a` (+12–20).

### J10 pre-edit addendum — existing `real-connected` diagnostic scenario

Stage 1 §0 M01/M15, P8; baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Current J9 Counts Windows run `48756536823` / job `149885325023` passed the native CLI summary-only path, 22 controls and 54 platform controls, then failed the existing `real-connected` wrapper at `run.mjs:94`; its captured child stderr was hidden by the generic wrapper failure. Add only the already-existing closed scenario name `real-connected` to the J10 failure-projector allowlist in `scripts/e2e/opencode-diagnostics/platform.mjs` (prepared blob `425f866e05539b7e5b31ba2bc6f820080693c488`) and one nearest control in `platform.test.mjs` (prepared blob `bb96f3265a2660c2a8d28e764f372f509403cf4b`). Estimated one allowlist edit and 1–3 test lines. All fixed-owner/line/column bounds, 64 KiB input and 1,024-byte output limits, unknown behavior, existing result/throw, reads, actions and timers remain unchanged. This localizes the original failing source frame only; it does not establish the underlying failure or grant PASS. Complexity 1/10, reliability 9/10, source-confidence 9/10; execution remains pending.

### J10 pre-edit — closed location of the original FULL child failure

Stage1 §0 existing genuine-free FULL service acceptance, M15/P7/P8; baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`. J9 run `48756536823`, job `149885324962`, synthetic `33801da99aa0a4b7a6e82af774d8deae2d363d4d` (J9 tree), passed original preflight/admission; its one Vitest child exited1 after approximately20s. The wrapper hides its captured output, so the primary cause remains unknown. Artifact `16512320873` was retained but its ZIP has not been inspected. This is the existing service FULL control, not Host/native qualification.

Before source edits, authorize only `scripts/prove-opencode-full-team.mjs` (blob `bedae1f113aea693cb9f0b23f7daff7e3b2b5780`) and `test/scripts/proveOpenCodeFullTeam.test.mjs` (`19323afba8314692f11971d4bcb07f5443f3a0b1`). Add a failure-only closed projection of already-captured child stdout/stderr, accepting at most64KiB UTF-8 per stream without truncation. Emit only fixed known source-owner names, bounded positive line/column numbers, and a finite reported error-class enum; unrecognized, malformed or oversized input remains unknown. Never emit arbitrary messages, function names, paths, model identifiers, credentials or raw output. A caught logger/projector failure must preserve the original child status or original generic spawn-error path. One best-effort marker is bounded to1,024bytes; no additional file read or process is introduced.

Extend existing injected-child controls for recognized/malformed/private/oversized output, throwing logger, exact nonzero/error result preservation, and exactly one original invocation. Preserve the original preflight/price/auth checks, child argv/environment,40min child bound, all test deadlines, owned-state retention and cleanup. Estimate≤35 implementation lines plus45–65 focused test lines; no new file/framework/workflow. Complexity2/10, reliability8/10, source-confidence9/10. Source review and resulting-head execution remain pending; no cause, native PASS or security finding closure is claimed.

### J10 pre-edit addendum — Windows failure-marker object oracle

Stage1 §0 M01/M15, P5/P8; baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`. J9 WindowsConsole run `48756536800` / job `149910221574`, synthetic `33801da99aa0a4b7a6e82af774d8deae2d363d4d` (J9 tree), reported23PASS/1FAIL/0SKIP. The completion-failure control compared arrays of serialized JSON strings and failed only because `actions` and `launch` were inserted in different orders; the fields and values were equal. The same order-sensitive assertion remains at line166 of prepared test `e5fea4524d3d16990c08e4829fe5b508699056ae` and has been independently read.

Authorize exactly `scripts/e2e/windows-product-host-ui.test.ts`: replace that assertion with validation of the exact `TEST_WINDOWS_CREATE_FAILURE ` prefix on every captured line, parse its JSON suffix, then compare the complete object array against `phase === 'stdout' ? [] : [expected]` (estimated +3 lines). Keep exact output cardinality, empty output on sink failure, every field/value, sink-mutation/privacy checks, original-error identity, owner/read/action counts and all existing assertions. No helper, product, timing, native action or schema change. This removes serialization-order dependence while preserving the semantic oracle. Complexity1/10, reliability9/10, source-confidence9/10; resulting-head test execution is still required.

### J10 post-edit source review and qualification limits

J10 is prepared from published J9 `6214d068071469cbba3e0a9701ed25291793f6aa` against baseline main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Each implemented scope had its authored pre-edit record applied first. Independent reviews compared immutable old/new source bytes, exact inverses and bounded interfaces. The batch repairs the Host Copy label/API-key mismatch, the controlled packaged-module re-export and the Windows JSON-object test oracle; the remaining additions expose bounded original failure evidence. Existing acceptance predicates, deadlines, native actions and ownership fences remain. History explicitly adds failure-only fixed-file diagnostic reads under the original POSIX policy; Windows stays unknown. Its actual implementation is 82 production diagnostic lines plus 318 TEST/reader lines across the same eight planned files; the historical estimate is not rewritten. No local Node, compiler, formatter, repository-test or native execution is claimed for J10; qualification must run on the resulting published head.

A new **J9 qualified receipt** is PRMonitor run `48756536692` / job `149885321307`, direct J9, Node 26.12.1 on Ubuntu 26.04: 49 files / 762 tests passed. The original CLI journey and Device Flow with the real OS-encrypted keychain passed, as did current→previous→recovered consumer qualification. All 67 original/embedded visual pairs stayed within the unchanged 0.5% / 1 px gate (maximum 0.342%, geometry 0), with the four final outcome assertions passing. This qualifies that controlled journey; GitHub was the fixture issuer, so it is not proof of a real GitHub issuer or production identity. The original uploaded artifact is `16513693129`; its ZIP was not locally inspected.

The 11:11 UTC J9 inventory was 53 SUCCESS, 26 SKIPPED, 44 QUEUED, 8 RUNNING, 26 FAILURE and 2 CANCELLED across 159 jobs; skipped, queued and incomplete work is not PASS. Remaining actual failures include V2 Linux’s held initial probe, Windows’ unconfirmed input terminal, Darwin x64’s incomplete cold chain, History custody refusal, disabled management Providers, Darwin Quit’s unresolved evaluate, and frontend management’s 60 s aggregate timeout during the project-default block. The Windows native cohorts each reported 171 passing cases and three platform-specific skips before cancellation at the unchanged 60 min job ceiling; this does not qualify the unfinished cohort or downstream gates. Original Windows/diagnostics/FULL failures still require their newly exposed evidence and resulting-head execution. The formal current CodeQL check reports two new alerts (one HIGH, one MEDIUM), with exact locators unavailable; completed analysis/upload and partial credential-hash source work do not close these findings or historical #628. No suppression, dismissal, timeout waiver or overall acceptance is recorded.

### J11 pre-edit — restore NodeNext resolution of the existing stopped-import diagnostic graph

**Mapping and evidence:** Stage1 §0, M01/M15, P8; comparison baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. Original J10 run `48772408297`, job `149939634949`, checked out `c0c096f780e29a1a36decbaea85cffe19652f2ec`. Host/package builds passed; the subsequent root `tsc --project tsconfig.legacy-agent-host-scripts.json` gate reported TS2835 at `createStoppedImportDiagnostic.ts` lines 1 and 3. That NodeNext graph also reaches the two extensionless contract imports in `legacyStoppedSourceDiagnostic.ts`. This is an import-resolution blocker; no native result follows from it.

**Authorized scope:** replace exactly four relative module specifiers with their `.js` forms in two existing production files: both `./legacyStoppedSourceDiagnostic` imports in `src/features/agent-backend/main/infrastructure/stopped-import/createStoppedImportDiagnostic.ts` (current blob `ef6278278a58e313df80d3e89d502b765568e0d0`), and both `./retainedLegacyOpenDiagnosticContract` imports in sibling `legacyStoppedSourceDiagnostic.ts` (current blob `f9cfe226b58028b33e82627547a877dd92de6f85`). Net production line growth: zero. Preserve imported bindings, type-only/runtime distinctions, the existing diagnostic observation, custody/admission guards, errors and all test oracles. No new runtime caller, helper, dependency, deadline or fallback. No test-file edit is needed: the existing owning tests use static Vitest imports, and the retained reader imports the original contract `.ts` at runtime. The complete source scope is exactly four specifier replacements in the two production files above, with zero net line growth.

**Verification and limits:** review the four literal replacements and exact inverse against the original blobs, then require the original NodeNext gate on the resulting head. No compiler, test or native execution is claimed by this source repair. Complexity 1/10; reliability 9/10; confidence 9/10.

### J11 implementation and qualification

The authorized NodeNext repair is complete in the two existing stopped-import diagnostic files: exactly four relative import specifiers now end in `.js`, with zero net line growth and no test-file change. Full remote readback and inverse comparison preserve every other source byte. The implementation retains the original imported bindings, type-only/runtime boundaries, admission and custody guards, diagnostic fields, errors and oracles. This is source verification only: the original root scripts TypeScript gate, the full compiler graph and runtime/native qualification remain pending on the resulting head. No PASS or resolution of the separate management-duration/startup failures is claimed.

### J12 pre-edit — retain the original standalone Schedule-history observation

**Evidence and scope:** Stage1 §0, existing Schedule/History acceptance and P8 evidence requirements; comparison baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. Original J9 FullCI run `48756537073`, job `149912264958`, checked out `6214d068071469cbba3e0a9701ed25291793f6aa`. The first emulated Codex login flow passed; the following Claude runtime flow became INCOMPLETE at the existing standalone Schedule wait (`desktop-emulated-runtime-ui.ts:520`, through lines 55 and backend-smoke 423/787). It had issued one original Run now and waited for exactly one history row with status `completed`. The last history result was not retained, so pending, refusal, failure and cardinality remain unobserved. The subsequent Codex runtime flow was not reached. Separate native Schedule 2/2 and owner 35/35 results do not qualify this UI flow.

**Four existing TEST paths:** `scripts/legacy-agent-host/desktop-schedule-history-observation.ts` (`2d3ab760a33f0dca1910242a2f58cde4772a0a9d`, estimated +45–60 lines); `desktop-emulated-runtime-ui.ts` (`2037b96291558b7672413a7c94f354395ba09f18`, +4–7, must remain at most 800 physical lines); `desktop-proof-evidence.ts` (`5c71504b4dd6c3baa5cb2f843bb160ff97b866e3`, +3–5); and `desktop-team-ui-smoke.test.ts` (`c0198c2c4eea0ed2828c0723e250a8cfce83f713`, +60–85 focused controls). The existing automatic observer and its separate controls remain unchanged. No new file or workflow.

Add a closed companion observation in the existing helper. Clear it immediately before the SAME original `history(LEGACY_SCHEDULE_ID)` await, capture only closed scalars from a resolved array, and return that IDENTICAL original array to the unchanged predicate. Keep the original 75-second wait, 100-ms polling, actions, assertions, read count, error and cleanup. Add no clock, file read, IPC, probe, retry or early failure.

The optional failure subsection is included only for INCOMPLETE Claude runtime mode. Its fixed provenance is `existing-standalone-schedule-history-poll`, schema version 1, `atomicWithFailure:false` and `establishesCauseOrEffects:false`. Cardinality is `unknown|empty|single|multiple`; status is `unknown` or exactly the ten shared ScheduleRunStatus values: `pending`, `warming_up`, `warm`, `running`, `completed`, `dispatched`, `skipped`, `failed`, `failed_interrupted`, `cancelled`. Inspect only own data properties for array length and the single row's status; multiple rows never select an arbitrary representative. Missing, malformed, accessor-backed or failed inspection/read produces unknown. Store no raw rows, identifiers, prompts, errors, paths, credentials, exit codes or timestamps. Revalidate and copy the closed cache at summary output. The subsection is at most 512 bytes; existing overall envelope limits remain unchanged. Observer/sink failure must preserve the original operation result or error.

**Controls and limits:** cover all ten statuses, empty/single/multiple and sparse arrays, original object identity and immutability, latest-value replacement, clear-before-rejected-read, private/accessor/hostile values, tampered cache, snapshot independence, mode/status inclusion and output bounds. Source-only preparation; no compiler, test, native or cause-resolution claim. Complexity 2/10; reliability 9/10; confidence 9/10.

### J12 pre-edit — observe the cost of original Windows model-probe TEST work

**Evidence and mapping:** Stage1 §0, existing Host process/model-probe acceptance and P8 evidence requirements; baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. The retained J9 Windows x64/ARM cohorts each reported 171 passing cases and three platform-specific skips before the unchanged 60-minute job ceiling cancelled the unfinished cohort. Individual relevant cases took approximately 10–23 minutes. Those durations do not identify a KDF, filesystem, Header, credential-policy or native cause. This observation must not be represented as whole-process CPU attribution or native qualification.

**Exactly two existing TEST files:** `packages/legacy-agent-host/tests/fixtures/readiness-origin.ts` (baseline `7bd025ba9e1a0af9c229008b1fb27206d9b1e5e2`, estimated +100–140 helper lines) and `packages/legacy-agent-host/tests/saved-team-model-probe.test.ts` (`f97be840708bdb0d33ea7678a131fba2fde56bbf`, about +6 callsite lines and +50–70 focused controls). Observe the three agreed cases around lines 671, 1304 and 2576. All nine existing subcases of the second case remain included: native, local, initial, settings, missing, copied, foreign, unclean and late. Only the third case's template modes are restricted to `fresh`; its `holdNext` branch and other template modes remain outside instrumentation.

Observe the actual original synchronous `Header.read`, `TeamOwnerStore.validateNamespace` and fixed filesystem delegates (`realpathSync`, `lstatSync`, `openSync`, `fstatSync`, `readSync`, `readFileSync`, `readdirSync`, `closeSync`). Separately measure the already-invoked original `crypto.scrypt` from invocation to its actual callback, forwarding that callback immediately with its original arguments. Reuse the existing direct replacement/`syncBuiltinESMExports` TEST pattern; preserve `realpathSync.native` and property descriptors. Do not wrap authority promises, add reads/KDF/native calls, inspect or retain arguments/materials/results, change guards, cache authority, alter deadlines or add timers.

Report only fixed labels, finite counts and durations through one bounded `t.diagnostic` of at most 4 KiB per selected case, with `coverage: observed-original-ports`. Counts and durations are best-effort observations of those original delegates. End-of-observation descriptor equality cannot exclude an arbitrary temporary replacement and does not establish complete process/native coverage. Known descriptor mismatch, outstanding callbacks or observer faults are explicitly incomplete. Inclusive owner/FS rows overlap and must not be summed; the separate outermost synchronous elapsed union avoids double-counting that nesting. Async KDF wall time is neither CPU time nor a measured queue-wait component. The original command is plain `node --test --test-reporter=tap` over the existing explicit file list; it does not disable process isolation, and this test file declares no concurrent cases or subtests. This does not establish coverage of work in other processes.

Install and restore the owned wrappers in `try/finally` around the existing case body, before its existing `t.after` cleanup. Preserve the original invocation order, values, thrown errors, assertions and nested mock restoration. Controls must exercise original delegate/callback behavior, nesting, incomplete observations, descriptor/native-property restoration, private-data exclusion and the bounded output. Complexity 3/10; reliability 8/10; confidence 8/10, source-only. The resulting source, compiler/tests and actual Windows cohort still require qualification; no cause or performance improvement is claimed.

### J12 pre-edit — expose bounded original output from the first retained-app startup failure

**Evidence and mapping:** Stage1 §0, existing retained V1/V2 coexistence acceptance and P8 evidence requirements; comparison baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. The original J9 first-start failure rejected the existing `originalLinuxProcessPresent` assertion before CDP was established. Its child exit/signal fields did not establish a cause; original stdout/stderr were available only in the private artifact log, whose ZIP has not been inspected. No heap, build, import or runtime cause is currently proved.

**Exactly three existing TEST files:** `scripts/legacy-agent-host/desktop-retained-open-diagnostics.ts` (`54c8acc08bb24c2b5ff3c2a5ec4719184a6d2226`, estimated +70–95 helper lines); its existing `desktop-retained-open-diagnostics.test.ts` (`8de717e5482ed7ceda85c29384cfd3117d8651e6`, +80–110 focused controls); and `scripts/legacy-agent-host/desktop-retained-opencode-coexistence.native.ts` (`b892ad9fe6effd1d4998de934a8d86937b49f4c5`, +4, 795→799 physical lines). The 800-line `desktop-retained-opencode-app.ts` remains byte-identical. No new file, workflow or product change.

Wrap only the existing first `start(0, legacyEnvironment)` rejection. The original start runs exactly once; successful startup bypasses the reader and sink entirely. Following rejection, attempt one closed failure marker of at most 1,024 bytes, catch diagnostic/sink failures, and rethrow the IDENTICAL original error. Preserve the original startup guard, 180-second bound, cleanup, artifact write and subsequent business assertions. Do not retry, launch, signal, probe or observe another process.

This explicitly adds failure-only TEST file I/O: read only the fixed `coexistence-app-0.log` under the original fixture root through the existing finite file port. Require a canonical private same-UID root and a canonical private same-UID single-link regular file; reject symlinks and changed root/named-file/FD identity. Retain `O_NOFOLLOW|O_NONBLOCK`, pre/open/post identity checks and final named/root checks. Admit at most 256 KiB for the WHOLE file, with one open and one bounded data read; no scan, retry, truncation or tail selection. Strict UTF-8 and complete-line projection are limited to 4,096 lines and 4 KiB per line. Missing, unreadable, unsafe, oversized, changed, malformed or unusable observations remain closed unknown reasons.

The output identifies the original MERGED startup stdout/stderr log, with exact provenance `window: post-first-start-rejection`, `atomicWithFailure:false` and `establishesCauseOrEffects:false`. It reports only the finite text classes `heap-limit`, `module-resolution`, `build-error`, `syntax-error`, `type-error`, or a closed no-match/unknown result. It never outputs raw text, paths, identifiers, hashes, credentials, error messages or exit/signal claims, and never attributes a line to one stream. The read does not attest that the log is closed: an earlier startup rejection or cleanup failure can leave it open, and a stable FD snapshot alone cannot prove closure. A missing/unusable file remains unknown. Existing retained/History readers, ports and their policies remain unchanged.

**Controls and limits:** exercise real bounded files and finite fault ports, exact/overflow size and line bounds, invalid UTF-8, missing/unsafe/changed files and roots, private text, and closed pattern projection. Exercise the actual extracted first-start catch with an injected original start: one invocation, successful-start bypass, exact rejection identity and swallowed observer/sink errors. Source review only; original scripts compiler, helper controls and real startup/native qualification remain pending. Complexity 3/10; reliability 8/10; confidence 8/10. This localizes reported output without claiming to fix or diagnose the underlying startup failure.

### J12 implementation and qualification record

The three pre-ledgered diagnostic changes are implemented in nine existing harness/test paths. Root and independent peers reviewed the exact immutable source blobs and full inverse comparisons; the changes remain within the authorized paths. These are source approvals, not executed compiler/test results or formal GitHub review approvals.

Actual net source growth is **500 lines**: Schedule history **151** (+55 helper, +7 UI, +3 evidence, +86 controls); retained-app startup **160** (+60 reader, +4 parent, +96 controls); original model-probe cost observation **189** (+121 fixture helper, +68 test/callsite changes). The Schedule control addition is one line above its pre-edit estimate; this actual count is recorded without revising the historical estimate. The capped UI, evidence and coexistence files remain at 796, 777 and 799 physical lines. The 800-line app launcher is byte-identical, and the existing 139-file source-size baseline was not raised.

Schedule evidence uses the same original history read, result object, completion predicate and 75-second/100-ms wait. Startup evidence explicitly adds one bounded failure-only read of the fixed original epoch-0 merged stdout/stderr log after first-start rejection. Its stable snapshot does not attest log closure, distinguish the two streams or establish cause/effects. Cost observation forwards the original synchronous delegates and real crypto callback, restores owned descriptors before the existing cleanup, and reports only best-effort `observed-original-ports` measurements. Inclusive rows overlap; asynchronous KDF wall time is not CPU time or measured queue wait. No production admission, authority, runtime action, retry or deadline is changed; diagnostic failures preserve the original errors.

No compiler, Node/test, formatter/lint, Windows/native execution, cause resolution or performance improvement is claimed for this candidate. The recorded **11:40:38 UTC J11** snapshot contained **37 runs and 118 jobs: 98 queued, 20 skipped, none running, successful or failed**. This is a timestamped predecessor snapshot, not a J12 result; queued work is not PASS. The separate read-only workflow audit confirmed existing same-PR supersession without head-SHA concurrency groups. It produced no workflow/cancellation/runner change and did not establish the queue's cause. Original CI and native qualification remain required on the published resulting head.

### J13 pre-edit — type the existing diagnostic-sink controls

**Evidence and mapping:** Stage1 §0, existing Host process acceptance and P8 qualification; comparison baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. Original J12 run `48777129491`, Windows x64 job `149955793292`, checked out `bf930ef7e6fbc6274c9b9e225cba75ae835e79bd`. After bootstrap Node 26.12.1, the workflow selected and asserted the original Node 24.21.0 runtime. In step 11 the ledger, controller and Host source builds completed, then `tsc -p packages/legacy-agent-host/tsconfig.test.json` reported only TS7006 at `saved-team-model-probe.test.ts:2713:47` and `:2750:47`. The following broker/Header/native gates were not reached. This does not contradict the separate Sentry root NodeNext scripts gate PASS. The original log is retained; artifact `16520466285` is unread.

**Exactly one existing TEST file:** `packages/legacy-agent-host/tests/saved-team-model-probe.test.ts`, current blob `537525102435afc64dc94da459c67205c037707e`. In the two existing `t.mock.method(t, 'diagnostic', …)` sink controls, replace `value => { output.push(value); }` with `(value: string) => { output.push(value); }`. The payload and collection are already strings. Exactly two type-annotation replacements, zero net line growth; no cast, new helper, runtime behavior, assertion, callback action, KDF, guard, deadline or workflow change.

**Qualification:** verify the two exact replacements and full inverse, then require the original Host test TypeScript gate on the resulting head. No compiler, controls or native execution is claimed by source review. Complexity 1/10; reliability 9/10; confidence 9/10. The earlier source-only review did not execute this compiler gate; this entry records its now-observed blocker.

### J13 source qualification — diagnostic sink parameter types

After the pre-edit entry was applied, the two diagnostic sink callbacks in `packages/legacy-agent-host/tests/saved-team-model-probe.test.ts` received explicit `string` parameter types. Independent immutable-blob review verified both exact replacements, a complete inverse to the J12 source, one changed TEST file and unchanged 2776-line size. The change adds no executable statements and changes no observer, assertion, custody check, deadline or workflow.

This addresses the two source locations reported as TS7006 by the original J12 Windows HostProcess test compilation. Source review is complete; no compiler or runtime check was executed for this candidate. The original `packages/legacy-agent-host/tsconfig.test.json` gate and subsequent Host/native gates must qualify the resulting published head. Separate J12 Sentry, NativeTar and DevProfile successes remain scoped predecessor evidence; dependency review success does not close CodeQL findings.

### J13 pre-edit — build the isolated Host before the existing FULL source imports

Stage1 §0: restore the prerequisite of the existing FULL proof and P8 qualification against main `314f7affc9eb0c9feaac419c3896e103b11969c3`, without changing its acceptance contract. The original J12 job `149955790412` / run `48777129335` tested synthetic commit `395b0d63bb558657fc9f1f0701b73f1fb36c9af7`, whose tree is J12 `5d4d2f590058bb57fbc864675ece592e5f5d70fd`. The parent reported 78 passing controls; the original Vitest child then exited 1 with `reportedClass: unknown` and no recognized frame. Artifact `16518509416` remains unread. The precise child failure is not established.

Source review proves a missing cold-build prerequisite independently of that opaque failure. The FULL test imports `TeamDataService`, then the shared atomic-write module, whose runtime imports resolve `@agent-teams/legacy-agent-host/lifecycle` and `@agent-teams/task-change-ledger/review-io` through their `dist` exports. Those outputs are not checked in. This job currently performs frozen dependency installation and directly invokes the FULL wrapper; its install hooks and runtime staging do not build either workspace package, and the selected Vitest configuration supplies no source aliases for them. The existing Host build invokes the ledger build through its `prebuild`, and the neighboring job already uses that command.

Change only `.github/workflows/provider-real-runtime-e2e.yml` (original blob `6b39c068343a5bff37eebf38c15aa6d2e3d628f6`): insert the following two lines immediately after `Install FULL test dependencies` and before `Prove genuine free lead, Alice, Bob, relaunch and owned Stop`:

```yaml
      - name: Build isolated Host before FULL source imports
        run: pnpm --filter @agent-teams/legacy-agent-host build
```

Scope: one existing workflow, +2 lines (259 → 261). Preserve the original preflight and model admission, FULL command and assertions, pinned runtimes, environment, matrix, 40-minute child and 65-minute job limits, artifact handling and cleanup. The new step must complete before the original FULL invocation. No fallback, retry, skipped check or acceptance widening is introduced. Complexity 1/10, reliability 9/10, confidence in the source prerequisite 9/10; the exact original child cause remains unknown. Source review only: the added build and the original FULL journey must qualify the resulting published head, and no Host/native or FULL success is claimed.

### J13 source qualification — TEST compilation and FULL build prerequisite

The two pre-edit plans were applied before their respective source changes. The reviewed slices contain two existing files: `packages/legacy-agent-host/tests/saved-team-model-probe.test.ts` receives exactly two explicit `string` sink parameter annotations, with no line growth (2776 lines); `.github/workflows/provider-real-runtime-e2e.yml` receives the existing Host build command as a two-line step between FULL dependency installation and the original FULL invocation (259 → 261 lines). Total source growth is two lines. Independent immutable-blob comparisons, complete inverses and tree-scope checks confirmed these exact changes and preserved all other source bytes in each authorized slice.

The annotations address the two TS7006 locations observed in the J12 Windows HostProcess test compilation. The workflow change supplies the source-proven missing workspace build prerequisite; it does not establish the original FULL child's still-unknown failure cause. Product logic, authority and custody checks, test assertions, runtime pins, admission, time limits and cleanup are unchanged. No compiler, formatter, test or native execution was performed for these candidate changes. The original Host test type gate, added build and unchanged FULL journey must qualify the resulting published head. Separate J12 successes remain scoped predecessor evidence, and dependency review success does not resolve the pending CodeQL findings.

### J13 pre-edit — calibrate the existing Darwin x64 TEST candidate to the observed runner build

Stage1 §0 and the existing V2/P7/P8 qualification, with main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`: original J12 job `149955794598` / run `48777129753` checked out `bf930ef7e6fbc6274c9b9e225cba75ae835e79bd`. The unchanged `macos-15-intel` / `darwin-x64` lane actually ran macOS 15.8.3 build `24H241`, while its TEST candidate field still selected `24G830`. The exact-build assertion in `prepare-opencode-v2-native.ts:94` refused this mismatch before native-artifact compilation. The preceding controls reported 84 passes and one skip; no complete candidate-custody or native-business qualification was reached.

Change only `.github/workflows/opencode-v2-stage1-preflight.yml` (blob `4695ab6c718b935b280a2deeeea8ad39ac78ad17`): in the existing `macos-15-intel` / `darwin-x64` matrix row, replace `candidate-build: 24G830` with `candidate-build: 24H241`. One literal replacement, zero line growth; keep the runner label, architecture, other matrix rows and all commands unchanged. This explicitly selects the observed TEST tuple for measurement. The production qualification table and its existing `24H241`/`x64` rejection control remain unchanged; the existing arm64 qualification cannot qualify x64.

The original exact source/platform/build checks, isolated candidate artifact boundary, real custody and cleanup proof, receipt verifier and deadlines remain intact. For this unqualified x64 tuple the producer still sets `PRODUCT_ADMITTED=0`; product-path business steps remain gated and the final gate must still report HOLD. This change claims neither product admission nor native business success. Validate the resulting head through the existing candidate preparation and full custody verifier; any later product qualification requires its own measured evidence and review. Complexity 1/10, reliability 9/10, source confidence 9/10. No compiler, fixture or native execution was performed during this source review.

### J13 source qualification — Darwin x64 candidate calibration

After its pre-edit entry was applied, independent immutable-source review confirmed exactly one replacement in the existing `macos-15-intel` / `darwin-x64` matrix row of `.github/workflows/opencode-v2-stage1-preflight.yml`: TEST candidate build `24G830` → observed `24H241`. The complete inverse restores the original workflow, its size remains 655 lines, and tree comparison confirms no other change in this slice. J13 now contains three reviewed source paths (one TEST file and two workflows), with total source growth still two lines.

This enables the existing candidate measurement on the observed runner build. The production qualification table, x64 rejection control, exact tuple checks, full custody verifier, business gating and final HOLD remain unchanged. No build or native execution was performed for this source change; candidate custody and subsequent product qualification remain pending, and no new product admission or native-business PASS is claimed.

### J13 pre-edit — qualify ordinary readiness after the proven Retry restart

Stage1 §0, existing M01/M15 and P5/P8 diagnostics compatibility against main `314f7affc9eb0c9feaac419c3896e103b11969c3`: original J12 Linux Diagnostics job `149955791595` / run `48777129620` tested synthetic `395b0d63bb558657fc9f1f0701b73f1fb36c9af7`, tree `5d4d2f590058bb57fbc864675ece592e5f5d70fd`. Its controls reported 117 passes and two skips. After the original Retry/restart sequence, ordinary `verify` failed because Refresh was absent while the retained global status was fulfilled, installed, ready and `captured-host`, without a diagnostic or restart instruction. The ready product view intentionally hides that prerequisite, and the captured V1 status intentionally omits executable path/version. Artifact `16520996751` remains unread; its uploader digest is `fe900057fa3e8a7f0a67618f6094fc9da4c0988ace9697cb9cfaeb2ab27562e6`.

Add one explicit post-restart TEST verification phase, invoked only at the existing parent call after its unchanged proof: fresh original `--version` 1.19.4 and executable-path check, invalidation/status checkpoint, manifest/file pins, physical titlebar Close, original PID/birth drain, same-manifest relaunch and repeated pins/no-reused-process checks. Keep the original pre-restart Retry path and every version/path assertion intact. The new phase requires the latest fresh, fulfilled GLOBAL installed/ready `captured-host` V1 status with a valid producer source revision and no diagnostic/restart instruction. Missing, overflowed, pending, rejected, stale, wrong-scope, wrong-generation or later non-ready evidence must refuse. Then run the same three-ready-connections check, physical Re-check, four exact fixture sources/models, original native PID/request correlations and cleanup. No fabricated V1 version/path, arbitrary ready fallback or skipped business oracle.

Scope is exactly five existing TEST files:

- `scripts/e2e/opencode-diagnostics/run.mjs` (`37caa6af23a4046dd27417154ee1a76be4fa1947`): select the explicit phase only at the existing post-restart call; approximately 0–2 net lines.
- `scripts/e2e/opencode-diagnostics-desktop.mjs` (`b7139528e9d8552822c061d6092d8add5758a001`): bounded post-restart branch using the existing observation and visible readiness checks, followed by the unchanged catalog proof; approximately 15–25 net lines.
- `scripts/e2e/opencode-diagnostics/diagnostic-restart.mjs` (`4dd6d1ac2b8c2fc0341aa043e5feaa7f4b09c1ec`): pure strict qualifier and matching closed TEST phase attribution; approximately 30–45 lines.
- `scripts/e2e/opencode-diagnostics/catalog-observation.mjs` (`d9895343042884a6008a0df10eef6d8c3b2c7bc5`): retain only bounded generation/revision fields from the same already-observed getStatus result, preserving receiver, arguments, original promise/result and existing caps; approximately 3–5 lines.
- `scripts/e2e/opencode-diagnostics/catalog.test.mjs` (`46f54c9a35029665deef19fa2b15015393be69af`): extend the real observer field assertion and focused positive/latest/stale/pending/rejected/overflow/scope/source/generation/revision/diagnostic controls; approximately 70–100 lines.

Preserve the existing 90 × 1-second observation budget, original Retry and restart-retirement controls, product code, runtime pins, IPC/native call counts, physical actions and cleanup. No new probe, retry, timeout or selector fallback is introduced; the phase consumes existing observations. Estimated total 118–177 net lines, with actual counts and source-size checks reported before publication. Complexity 3/10, reliability 8/10, confidence 9/10 in the observed TEST contract mismatch. Source-only preparation: focused controls and the unchanged native/catalog journey must qualify the resulting head; no current product or native PASS is claimed.

The post-restart phase is selected by the literal `--after-restart` argument on the existing parent `verify` call; its optional command argument defaults to false, preserving all earlier calls and the existing `mode: verify` failure schema. Its freshness timestamp is captured immediately before the existing observer clear/arm/navigation sequence, because the original getStatus may settle during navigation. The original Retry `verifyStarted`, waits and deadlines remain unchanged. This records an observation boundary only; it adds no status/invalidation RPC, probe or action and does not fabricate a successful version-probe fact. The captured V1 source revision must match the existing producer’s lowercase 64-hex contract.

### J13 pre-edit — align the existing exact summary expectation with the approved Schedule observation

Stage1 §0 and the existing P8 harness controls, against main `314f7affc9eb0c9feaac419c3896e103b11969c3`: original J12 jobs `149955798973`, `149955798976`, `149955799055` and `149955799073` all checked out `bf930ef7e6fbc6274c9b9e225cba75ae835e79bd` and stopped in the same Node 24.21 control at `desktop-backend-observations.test.ts:2426`. Each reported 818 passes, one failure and one skip. The full-object expectation omitted the J12 `standaloneScheduleHistoryFailure` field for the Claude runtime INCOMPLETE case. These failures occurred before their assigned product UI probes; they are not new Launch or native failures.

Change only `scripts/legacy-agent-host/desktop-backend-observations.test.ts` (blob `591979f9e1a37ddd63f3c4ce70fa4e2791fd2ae8`): extend the existing expected object with an explicit conditional literal for `mode === 'emulated-claude-runtime-ui' && status === 'INCOMPLETE'`. Assert all six fixed fields explicitly: `schemaVersion: 1`, the original history-poll `source`, `atomicWithFailure: false`, `establishesCauseOrEffects: false`, `cardinality: 'unknown'` and `runStatus: 'unknown'`. Keep the full `deepEqual`, all five modes, both failure statuses, PASS and unrelated-mode assertions. Do not derive the new expected value by invoking its producer or remove any actual field.

Exact planned replacement at the existing expected-object line (+7 net lines;3713→3720):

```ts
        { status, receipt: '/TEST/receipt.json', emulatedReadinessFailure: projectDesktopEmulatedReadinessFailure(selected),
          ...(mode === 'emulated-claude-runtime-ui' && status === 'INCOMPLETE' ? {
            standaloneScheduleHistoryFailure: {
              schemaVersion: 1, source: 'existing-standalone-schedule-history-poll',
              atomicWithFailure: false, establishesCauseOrEffects: false,
              cardinality: 'unknown', runStatus: 'unknown',
            },
          } : {}) });
```

No production/projector/import, observation, action, timer, workflow or acceptance change. Complexity1/10, reliability9/10, source confidence9/10. The existing exact-summary control and its original Node cohort must rerun on the resulting head; source review is not an executed PASS. The separate frontend2 launch-state ENOENT warnings remain unresolved and are outside this edit.

### J13 source qualification — post-restart diagnostics phase

The five authorized TEST files were applied after the pre-edit entry and its explicit-flag clarification. Independent complete-source and tree-scope review confirmed +129 net lines: parent runner +1, desktop verifier +14, restart qualifier +23, existing bridge observer +3 and focused controls +88. The parent’s original Retry checkpoint, pins, physical Close, PID/birth drain and same-manifest restart proof remain byte-identical, as does the original Retry inner body. The explicit post-restart phase uses the recorded pre-arm/navigation boundary, requires the latest settled GLOBAL captured V1 status and preserves the existing Connected/catalog/native-correlation proof and observation budget. No successful version-probe fact is fabricated. The original bridge promise/result contract, bounds and failure schema are preserved. This is source qualification only; focused controls and the original desktop/native journey still require execution on the published head.

### J13 source qualification — exact summary control

Independent immutable-blob review confirmed the single existing summary-control change: an explicit six-field unknown Schedule observation is expected only for Claude runtime INCOMPLETE, with +7 lines (3713 → 3720). Complete inverse and tree comparison confirm that every other byte and path in this slice is unchanged. Full-object equality, all five readiness modes, both failure statuses, PASS and unrelated-mode controls remain intact. No projector or product behavior changed, and the previously failing Node cohort has not been rerun for this candidate.

Together with the previously reviewed J13 changes, these slices account for nine source paths—seven TEST/harness files and two workflows—with +138 net source lines, plus the existing ledger. No source review is reported as a compiler, test, native or security PASS.

### J13 pre-edit — register the mixed-lane fixture for its existing publication drain

Stage1 §0 and the existing P8 safe-e2e controls, against main `314f7affc9eb0c9feaac419c3896e103b11969c3`: original J12 frontend2 job `149955799031` / run `48777129431` checked out `bf930ef7e6fbc6274c9b9e225cba75ae835e79bd` and failed the global unexpected-warning oracle for `launches mixed OpenCode lanes after a fresh abandoned lane index lock`. The two warnings report launch-summary persistence and secondary OpenCode Tom finished-status publication failing with ENOENT on the same TEST path. The exact remove/rename interleaving was not recorded.

The existing test source omits this service/team from `launchStateQueuesToDrain`. Its existing afterEach already drains registered publication queues before resetting the global sandbox path and deleting the temporary directory, including assertion-failure cleanup. Lane state becoming finished does not itself await the asynchronous status publication; the existing drain helper documents and handles that boundary.

Change only `test/main/services/team/TeamAgentLaunchMatrix.safe-e2e.test.ts` (blob `e554e3c67b0ff482103d0f8cf3f7bb86cf85d6ae`): in that exact named case, immediately after `const svc = new TeamProvisioningService();` and before its registry assignment, insert:

```ts
      launchStateQueuesToDrain.push({ svc, teamName });
```

One TEST line, 25424 → 25425 lines. Reuse the existing cleanup owner and bounded idle check; preserve every launch action, lane assertion, warning assertion, timeout and production path. No new helper/test, retry, warning suppression or formatting sweep. Complexity 1/10, reliability 9/10, source confidence 9/10. The original case and its warning/cleanup gate must qualify the resulting head; no local test or native execution has been performed.

### J13 source qualification — mixed-lane TEST cleanup

After the pre-edit entry was applied, independent immutable-source review confirmed one added registration in the existing abandoned-lane-lock case of `TeamAgentLaunchMatrix.safe-e2e.test.ts`: the original service/team is enrolled in `launchStateQueuesToDrain` immediately after service construction. The complete inverse restores the original file; its size changes from 25424 to 25425 lines, and tree comparison confirms one changed TEST leaf. The existing afterEach publication-queue fence now covers this case before sandbox-path reset and temporary-directory removal. Every original launch action, lane assertion, warning assertion and bounded drain remains unchanged. The missing registration is source-proven; the precise historical remove/rename interleaving was not observed, and no runtime success is claimed.

With this slice, the reviewed J13 source scope totals ten existing paths—eight TEST/harness files and two workflows—with +139 net source lines, plus the existing ledger. The source comparisons and scoped reviews are complete. Compiler, test, FULL, desktop and native qualification must run on the resulting published head; these source reviews are not executed PASS results or security closure.

### PR #982 — exact-base Linux History comparison in the existing workflow

**Stage1 §0; M02/M08 and M16/M18, P5/P8.** Current candidate is J13 `dc3578baa179f81b7f123e668b75a84389f1ddff`, tree `f97c436ec69081ec13f5c7df7ab53e2a7e133079`; the last verified main baseline is `314f7affc9eb0c9feaac419c3896e103b11969c3`. The existing evidence lookup did not establish an exact-main History execution. That comparison therefore remains INCOMPLETE; neither the current History failure nor source similarity establishes main’s product result.

The approved scope is **one existing workflow**, `.github/workflows/project-scoped-team-history-desktop-e2e.yml`, original blob `f44fad13ad152d734b14b9dc6bc5f36af3cf2b22`: append one independently reported Linux comparison job, **+41 physical lines, 162 → 203**, restricted to a non-draft `pull_request` whose number is **982**. Checkout uses the event’s exact `pull_request.base.sha`, with credentials persistence disabled. The job copies the original Linux recipe verified in main314’s workflow blob `80c81cebb054b6f2309f311f8226dcf53aef60c1`: `node-ci` installation profile, the base checkout’s `.node-version` and frozen dependencies, xvfb, strict Electron verification, and `xvfb-run -a pnpm exec tsx scripts/e2e/project-scoped-team-history-desktop.ts`. It uploads the original PNG/JSON evidence types under a distinct base-SHA artifact name.

All existing 162 workflow lines remain byte-identical, including head job names, three-platform matrix, assertions, guards, path filters, permissions and concurrency. The new job has no dependency on head-job success, no `continue-on-error`, no extra permissions or secrets, and retains the original 60-minute job ceiling. A baseline failure remains an actual failed job. This is necessary §0 product-baseline verification through the existing normal Actions workflow; it introduces no new workflow or alternate execution service and does not launch an isolated micro-publication or restart the current J13 cohort.

Verification will first establish the actual checkout SHA, runner image, Node/Electron versions, installation outcome and reached History phases. The shared `ubuntu-latest` label does not prove identical runner images, and the base checkout may legitimately select different runtime/dependency versions. Failure before the product scenario leaves parity INCOMPLETE with the specific prerequisite failure recorded. A successful baseline qualifies only the original Linux History scenario at that base SHA; it does not qualify the candidate, other operating systems or a later main revision. If the base changes materially, its recipe and evidence require renewed relevance checking.

**Source-only estimates:** complexity 1/10, implementation reliability 8/10, confidence in the bounded source design 9/10. No workflow, compiler, Electron or E2E execution has been performed for this addition. Root will apply this record before any source mutation and include the job only in the next approved coherent batch.

## Post-edit record — PR #982 exact-base Linux History comparison

The pre-edit record was applied before source changes at tree `84aaa35e2044f50507138f68b2aea5ac1989bdfe`. The prepared candidate is `f155ff6e24a37124e12f755b93293c0903848cbd`; its only workflow change is `.github/workflows/project-scoped-team-history-desktop-e2e.yml`, blob `f44fad13ad152d734b14b9dc6bc5f36af3cf2b22` → `8804ba41a1b9768cbb43309fdc9dcd373e8bf414`, **+41 physical lines, 162 → 203**. Root’s complete readback/inverse and an independent full-source peer review confirmed the exact original 162-line prefix and the approved append.

The new job is restricted to non-draft PR #982, checks out exact `event.base.sha`, and retains main314’s original Linux recipe and 60-minute ceiling. Existing head jobs, required names, matrix, guards, triggers, permissions and concurrency are unchanged. There is no dependency on head-job success or `continue-on-error`; a baseline failure remains failure. The distinct artifact identifies the tested base SHA.

**Source review only:** no baseline job has been executed or qualified by this change. The actual base SHA, runner image and runtime versions must be established from its eventual original run. The existing main History comparison remains INCOMPLETE until that evidence is available. This candidate is reserved for the next coherent publication and does not independently restart J13.

## Pre-edit record — packaged failure-only retained management history

**Stage1 §0; M01/M15, P7/P8.** Current candidate is J13 `dc3578baa179f81b7f123e668b75a84389f1ddff`; the last verified main baseline remains `314f7affc9eb0c9feaac419c3896e103b11969c3`. The original J12 OpenCode Packaged job `149955783327`, run `48777129409`, reported a generic management failure without the private finite management outcomes in its job output. The artifact remains unread. This does not establish the failing management branch, absence of dispatch, or a product cause.

The scope is **one existing TEST runner**, `scripts/e2e/opencode-diagnostics/run-packaged.mjs`, original blob `97f9262af04d2b5e8e74f34457a8050c49da50b6`: **+12 physical lines, 606 → 618**. Add one named import of the existing `readColdDashboardManagementOutcomes` from `./real-runtime.mjs`, then one guarded emission inside the existing `verified.status !== 0` branch, after the existing evidence.json diagnostic catch and before the unchanged verification assertion. The existing reader, blob `73803b4f725a96904056616e22a6316b948bfe00`, remains unchanged.

The fixed marker `TEST_PACKAGED_MANAGEMENT_HISTORY` contains `scope: 'retained-profile-history'`, `atomicWithFailure: false`, `establishesCauseOrEffects: false`, and the reader’s **complete `{ status, records }` result**. Incomplete or unavailable history is therefore preserved explicitly. The entire emitted line, including its newline, is limited to **4096 UTF-8 bytes**.

This explicitly adds **failure-only file I/O** through the existing reader: its two fixed profile log files, existing 2 MiB per-file and 16 KiB per-line limits, maximum 16 retained rows, and four finite outcome fields remain unchanged. No raw log text, message, path, credential, PID or request identity is emitted. The retained profile can contain earlier or background operations; these records are neither atomic with the failure nor correlated to the current RPC and cannot establish its cause or effects. This change claims no strengthened ownership, file-reader or security guarantee.

Successful verification bypasses the new read. Reader, serialization or output failures are caught before the original assertion. Original verification outcomes, actions, cleanup and deadlines remain unchanged; the diagnostic adds bounded reader work on the failure path, so identical failure-path wall time is not claimed. No product or reader changes, new helper, workflow, test file, retry, probe or assertion relaxation are included.

**Source-only estimates:** complexity 1/10, implementation reliability 8/10, confidence in this bounded reuse 9/10. Exact runner and reader sources have been reviewed; no compiler, runtime, native or packaged execution is claimed. Root must apply this record before authorizing the one-file source change, and the result remains part of the next coherent batch.

## Post-edit record — packaged retained management history

The pre-edit record was applied at tree `247b1647a82ed9b4692405c675e89cbe7e6bbb4b` before source mutation. Prepared candidate `cf2f83de8b37f2cddc6ebbf635cf8279aab00d4e` changes only `scripts/e2e/opencode-diagnostics/run-packaged.mjs` for this slice: blob `97f9262af04d2b5e8e74f34457a8050c49da50b6` → `1e0af4ba251f535f48d4e0dca600b0ed30b9711a`, **+12 lines, 606 → 618**. Root’s immutable readback and an independent full-source inverse review confirmed the exact approved addition.

The failure-only marker reuses the unchanged existing reader `73803b4f725a96904056616e22a6316b948bfe00`; successful verification performs no new read. Reader status is preserved, and the marker explicitly identifies retained profile history as non-atomic and insufficient to establish cause or effects. Earlier or background operations remain possible; no current-request or PID correlation is claimed. The additional failure-path file I/O and complete-line 4096-byte cap match the pre-edit record.

**Source verification only:** no compiler, packaged, native or E2E execution was performed. The original packaged failure remains unqualified pending execution of the eventual published candidate. Together with the independently reviewed History baseline job, the prepared batch contains **two source paths, +53 net lines, plus the existing ledger**; J13’s published ref and running cohort remain unchanged.

### Pre-edit — closed failure evidence through the existing Diagnostics parent transport

**This record replaces the withdrawn, unapplied two-file +28-line proposal.** That proposal omitted the parent wrapper’s captured-stderr boundary; it must not be applied separately.

**Stage1 §0; M01/M15, P5/P8.** Published candidate J13 is `dc3578baa179f81b7f123e668b75a84389f1ddff`, tree `f97c436ec69081ec13f5c7df7ab53e2a7e133079`; the last verified main baseline remains `314f7affc9eb0c9feaac419c3896e103b11969c3`. This TEST-only slice exposes evidence already collected for three actual failures. It changes no product behavior and does not establish their underlying causes.

The motivating originals are:

- **Linux Diagnostics `149988063153`, run `48786480742`:** controls reported **120 PASS, two SKIP, zero FAIL**. Original Retry → restart → ready and the subsequent delayed/error/partial/catalog-retry scenarios passed. The next `connected-summary` scenario failed the original proof that count 4 appeared before page two completed, at `catalog.mjs:419`. The suite did not pass.
- **Windows Product `149988067617`, run `48786480796`:** startup readiness returned, but the original default-Host selection read failed with `ENOENT` for `user-data/agent-backend/host` before Create. The catch already computes closed `result.hostStartup`, currently retained only in the artifact. Create and teammate Restart were not reached.
- **Counts Windows `149988065886`, run `48786481055`:** synthetic checkout `5bb25e5636f8d0c1efc803a9ea73eb0e001afe8d` had the J13 tree. Policy **22/22** and platform **57/57** controls passed; Host/ledger build and OpenCode 1.19.4 staging completed. The original `real-connected` verifier failed at `real-runtime.mjs:214:10`, the initial cold Dashboard count assertion before Settings. Its result enum and retained management history were not exposed in the parent job output. Artifact `16525521255`, **5496 bytes**, uploader SHA-256 `aba54321fa39276e9ae69ebacc6735ed6932a5531d9d7d43da5f8e1d254e9727`, remains unread.

The approved scope is **five existing TEST files, +176 physical lines**:

| Path | Original blob | Planned change |
|---|---|---|
| `scripts/e2e/windows-product-teammate-restart.mjs` | `b34a07b7897a2d7c0a7131042114cfa062de06d8` | **+2**, 421 → 423 |
| `scripts/e2e/opencode-diagnostics/catalog.mjs` | `54aaecd7c2f9b9cf55fc8a9d4d19c60fbaa01713` | **+26**, 530 → 556 |
| `scripts/e2e/opencode-diagnostics/real-runtime.mjs` | `73803b4f725a96904056616e22a6316b948bfe00` | **+68**, 483 → 551 |
| `scripts/e2e/opencode-diagnostics/run.mjs` | `f1204e2b1202921cf0a081998088507ac9f80a1d` | **+5**, 165 → 170 |
| `scripts/e2e/opencode-diagnostics/catalog.test.mjs` | `dc33d15e683ed8629489953ae6d0118e738d931b` | **+75**, 995 → 1070 |

**Windows direct output.** Immediately after the existing `result.hostStartup` assignment, emit one guarded `TEST_WINDOWS_HOST_STARTUP_FAILURE` marker containing only that already computed closed projection. Do not invoke its projector again or expose raw logs, errors or paths. Sink failure is caught before the unchanged original throw.

**Linux connected-summary producer.** Only when the existing proof is absent, emit a closed marker before the unchanged assertion. Its fields are the three existing-observation booleans, finite/null `beforeAt` and `transitionAfterAt`, at most two validated directory-page completion rows, and the total validated connected-summary completion count with its last eight rows. Rows contain only finite times and nonnegative counts. The producer uses the existing `directoryPage` validation and already retained records; labels, provider identities, cursors, response objects and raw UI text are excluded.

**Counts producer.** Retain the original cold Dashboard object in a local variable, preserving its existing fields, order and conditional management-history reader call. Serialize and write that same object once to the original artifact. Only after that write and before the unchanged assertion, emit the two closed failed-result possibilities and the existing complete management-history `{ status, records }` result. No additional management-history read is introduced.

**Parent transport.** Add the pure `projectCountsFailure(scenario, stderr)` export in the existing `real-runtime.mjs` and use it in the existing first nonzero-result branch of `run.mjs`, after original artifact persistence and before the unchanged generic localization marker and throw. It accepts only:

- `real-connected` → `TEST_COLD_DASHBOARD_FAILURE`;
- `connected-summary` → `TEST_CONNECTED_COUNT_FAILURE`.

Captured stderr must be a string of at most **65536 UTF-8 bytes**, without truncation, containing exactly one matching marker line. Input and emitted marker lines, including their newline, are bounded to **4096 UTF-8 bytes**. Missing, malformed, duplicate, oversized or wrong-scenario evidence returns null; there is no raw-output fallback.

The parent freshly parses JSON and explicitly reconstructs the allowed fields. Unknown extra keys are omitted. Cold Dashboard output retains only the two failed result enums, reader status `observed`/`incomplete`/`unavailable`, and at most sixteen existing four-field management outcomes. Its scope is explicitly **retained profile history**, without current-request correlation. Connected-summary output revalidates boolean, timestamp, count, array-size and completion-order constraints before reconstruction. Both forwarded records carry `diagnosticOnly: true`, `atomicWithFailure: false` and `establishesCauseOrEffects: false`.

**Controls and invariants.** Two focused controls in the existing `catalog.test.mjs` exercise both actual schemas, preservation of finite observations, both cold failure outcomes, secret extra fields and unrelated noise, wrong scenarios, malformed/duplicate markers, byte limits including multibyte input, and invalid row/count/time bounds. These are planned controls, not executed results.

There are no additional file reads or writes, UI reads, clocks, processes, probes, listeners, retries or waits. The original management read, artifact serialization/write, assertions, request correlation, native delays, deadlines, cleanup, normal output and separate post-restart branch remain intact. Only bounded diagnostic emission is added. No production, permission, runner, workflow or `platform.mjs` change is included.

**Source-only estimates:** complexity **3/10**, implementation reliability **8/10**, confidence in the bounded design **8/10**. Full source review and inverse verification are required after implementation; no compiler, test, native or E2E execution is claimed. Root must apply this replacement record before any source mutation and include the resulting five-file slice in the next coherent J14 batch without independently interrupting J13.

## Post-edit record — closed failure evidence through the parent transport

The unified pre-edit record was applied before source changes at tree `a2c5a8a20dc447ccf9e8368e7fac8ec71a53216a`, ledger blob `aa2c5b5d23a9b86e4a66e2f870663330cff99319`. The final five-file candidate is `fbef2400baadb1216aa5ce4269d6ac3220ff8262`.

| Existing TEST file | Final blob | Actual change |
|---|---|---:|
| `scripts/e2e/windows-product-teammate-restart.mjs` | `4ad5319793ad5ad875c6431596c9f8d6bad53567` | **+2**, 423 physical lines |
| `scripts/e2e/opencode-diagnostics/catalog.mjs` | `97a6ccd97df25277ffe587ba7222a4805cce6f48` | **+26**, 556 |
| `scripts/e2e/opencode-diagnostics/real-runtime.mjs` | `a3bfc077b9cfeeb36f553cd8678db37a99c52c65` | **+68**, 551 |
| `scripts/e2e/opencode-diagnostics/run.mjs` | `4a0449084367150de9446e4ddff1ac0d88a33630` | **+5**, 170 |
| `scripts/e2e/opencode-diagnostics/catalog.test.mjs` | `5c0e51bdf2842603875b4a4f6b1377b046977ee8` | **+75**, 1070 |
| **Total** | | **+176 net lines** |

Independent review read every complete immutable blob. Explicit unique-block inverses restored the complete originals; the existing test content is byte-identical apart from the one import and two appended controls. Untruncated comparisons through the root, scripts, e2e and diagnostics trees proved that exactly these five leaves changed from the applied pre-edit base, with modes unchanged at `100644`. The ledger and earlier prepared J14 changes were preserved.

The Windows marker uses only the already computed startup projection. Both Counts/catalog child markers now cross the existing captured-stderr boundary through explicit closed reprojection before the unchanged generic marker and failure. The original management-history reader body and single call, artifact fields/order, serialization/write, catalog proof, assertions, error propagation, normal output, post-restart branch and cleanup remain preserved.

Source review confirmed the finite schemas, 65536-byte captured-input bound, one-marker requirement, complete-line 4096-byte limits, unknown/invalid rejection and removal of private extra fields. The two added controls meaningfully exercise those properties by inspection. They were **not executed**.

This is source-only approval, not compiler, test, native or E2E qualification. Including the earlier baseline-workflow and packaged-history slices, the prepared J14 batch contains **seven source paths, +229 net lines, plus the existing ledger**. No published ref or current J13 run was changed by this review.

## Additional preliminary J13 evidence — History Linux

Original job **`149988062698`**, run **`48786480759`**, directly checked out J13 `dc3578baa179f81b7f123e668b75a84389f1ddff`. Its actual environment was **Ubuntu 26.04.1**, runner image `ubuntu-26.04` version `20261129.15.1`, **Node 26.12.1**.

The first failure marker reported:

- Stage **`schedules`**, elapsed **46744 ms**.
- Last `renderer-evaluate` **fulfilled in 1 ms**.
- Primary error **`Timed out: schedule dialog`**, through `waitFor:850` → `verifySchedules:1735` → `run:2794`.
- Available UI body reporting **`import:native-custody-unverified`**.
- Available original pre-import census containing **`work-sync`** for both project A and project B; absence remained explicitly unknown.

Unlike the current Windows original, Linux also emitted the retained private guard projection:

```text
status: observed
phase: prepare
category: native-custody-unverified
outcome: not-dispatched
prepareBoundary: source-describe
launchAbsent: true
nativeIdentityEmpty: true
originalReleasePresent: false
firstBlockingArtifact: work-sync
```

This is an **original-profile/time-window observation from the post-cleanup app log**. Its explicit flags remain `atomicWithFailedWait: false` and `establishesCustodyOrCause: false`. It records the observed prepare boundary; it does not prove active native ownership, establish all effects, or authorize weakening the custody guard.

The result repeats the J12 SourceDescribe/work-sync observation and the current Windows public refusal/census. The current macOS failure remains a separate startup renderer-bridge timeout. Schedule and downstream native acceptance are unqualified. No teardown-watchdog message appeared in this Linux original.

Artifact **`16527255049`**, **2,229,376 bytes**, uploader SHA-256:

`911504f69e7259ca20166fc467598db9a8479193586bbf79de414a44af86fcf3`

The ZIP was not read. The original was fetched once and retained as `ci-log-149988062698`. No additional job polling, source edits or ref changes were performed.

### J14 PRE-EDIT — wait for the existing V2 Providers tab to become actionable

The current J13 V2 Management original job `149988221566` first fails at the existing Providers-tab click after 207 reads over its 30 s actionable-click window. In `scripts/legacy-agent-host/desktop-opencode-v2-management-ui.ts` (`dce444104131cc4d13e6b98f0636c04dc0fb55e2`), the preceding, already-existing 150,000 ms readiness wait checks only that the tab exists. The owning product renders this tab while disabled (`RuntimeProviderManagementPanelView.tsx`, `77a793eccfb110704b85ff805e1620f057f3f5b6`, with the panel also requiring `providerContextReady`). Existence therefore does not satisfy the prerequisite for the following physical click.

Before editing, scope is exactly this one existing harness file: change only that readiness predicate to find the same tab and return `Boolean(tab) && !tab.matches(':disabled')`, using the agreed two-line expression. Expected delta is +1 physical line, 303 → 304. Preserve the existing 150,000 ms deadline, wait label, observation owner, physical click and its own budget, all credentials, assertions, native functional limits, and cleanup. This adds no wait, retry, action, or deadline. It does not establish that the provider context will become ready; the original wait can still fail.

This is a Stage 1 §0 qualification-harness prerequisite correction against the existing main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`; no product behavior, admission, or baseline PASS is claimed. Although this file is a harness, the source-size policy classifies it as production: it remains below 800 lines and does not change the frozen baseline. The existing genuine E2E remains the validation gate; no mirror unit test is added. Complexity 1/10, reliability 9/10, source confidence 9/10. Source review only; compiler and runtime execution remain pending.

### J14 POST-EDIT — V2 Providers-tab readiness prerequisite

The applied `scripts/legacy-agent-host/desktop-opencode-v2-management-ui.ts` blob `90bfe71c1b19178cd896dd52ba0b69a7910620ef` was independently read back and approved against `dce444104131cc4d13e6b98f0636c04dc0fb55e2`. Removing the sole predicate change restores the full original file. Actual delta is +1 line, 303 → 304: the same existing 150,000 ms readiness observation now requires the original tab to exist and not match `:disabled`, before the unchanged physical click. All downstream assertions, budgets, owners and cleanup remain unchanged; source-size baseline is unchanged. This corrects the proven premature readiness declaration, but does not establish that the product context will settle or that the current failure is repaired. Source-only review; compilation and actual E2E qualification are pending.

### J14 PRE-EDIT — expose the original FULL environment-guard stage

Current J13 original `48786481055/149988066376` ran synthetic `5bb25e5636f8d0c1efc803a9ea73eb0e001afe8d` with tree `f97c436ec69081ec13f5c7df7ab53e2a7e133079`. The 78 existing controls and newly added Host/ledger build passed. The child then refused at the existing environment guard: `TEST_FULL_CHILD_FAILURE` reported `environment-guard`, frame `prove-opencode-full-team.mjs:227:11`, while the exact original predicate remained unobserved. Artifact `16524978446` (630 bytes; uploader SHA256 `994a6106a09c11436180b218501b296466363a1fcd56c70b34d5b5959e17a59d`) remains unread. No FULL business success or specific configuration cause is established.

Before editing, scope is exactly two existing TEST files: `scripts/prove-opencode-full-team.mjs` (`cca129dd5e48c881af019a1f7f754bc2791187d3`, +27, 584 → 611 physical lines), and `test/scripts/proveOpenCodeFullTeam.test.mjs` (`5c2c87016162e20f3167dfe9f6d8b71fd1be14fc`, +65, 906 → 971). A local stage variable tracks the unchanged six original predicate groups: `opt-ins`, `root-project-identity`, `manifest`, `isolated-paths`, `saved-env-equality`, and `worker-bookkeeping`. Only the original FULL refusal with `env === process.env` emits a caught finite marker; the original generic throw remains exact. No environment value, manifest content, path, credential, command or arbitrary message is output.

The existing private child-failure projector reads this marker from its already captured stdout/stderr, before its existing frame handling, and adds `environmentGuardStage` only to an `environment-guard` receipt. Exactly one valid recognized marker across both bounded streams is required; missing, malformed, duplicated, incomplete or oversized evidence yields `unknown`. The existing 64 KiB per-stream and 1 KiB parent output limits, class/frame/status fields, child invocation, guard criteria, allowed environment, admission, runtime pins, functional budgets and cleanup remain unchanged. No extra read, probe, process, action, timer or retry is introduced.

Existing wrapper controls cover both streams, all six stages, privacy, malformed/duplicate/oversized markers and unrelated classes. One focused control uses the actual original guard with owned fixture files to exercise its six refusal groups, quiet synthetic-environment handling and a throwing sink; synchronous test substitutions are restored in `finally`. This is Stage 1 §0 / M15 / P8 diagnostic support against main `314f7affc9eb0c9feaac419c3896e103b11969c3`, not an admission change or a substitute for native qualification. Expected total +92 TEST lines. Complexity 2/10, reliability 9/10, source confidence 9/10. No compiler, test, native or FULL runtime execution is claimed.

### J14 PRE-EDIT — preserve config-owned descriptions in new stopped-team captures

Current J13 Teams Linux original `149988404298` passed the restored Launch modal and config-only save, then failed the unchanged Copy → Back → Continue description assertion at `teams-create-page-desktop.mjs:2478`: empty text instead of the fixture's persisted description. The fixture puts that description in `config.json` and omits it from `team.meta.json`. The exact import source `createLegacyStoppedTeamSource.ts` currently copies saved settings only from metadata, plus language from config. Consequently it discards a config-only description. Both Host-backed `getSavedRequest` and `getData` subsequently project the same captured saved settings; the existing main314 Copy fallback cannot recover the omitted field. The original test did not retain a pre-Back description observation, so this source-proven omission does not establish that every possible draft-lifecycle issue is absent. Separately, current Windows original `48786481220/149988404225` fails earlier at the restored Launch-modal wait and never reaches Copy; no Windows repair claim follows from this slice.

Before editing, scope is exactly two existing paths:

- `src/features/agent-backend/main/infrastructure/stopped-import/createLegacyStoppedTeamSource.ts`, original `6bf94df277acd69b36a0963598e4818ff747b9e6`: +1 production line, 421 → 422. In the existing captured-draft object, insert `...pick(config ?? {}, ['description']),` immediately before `...pick(meta, settings)`. Metadata retains precedence, including intentional empty text. Present invalid/null metadata is still validated and refused by the original strict saved-settings schema; absent config and absent descriptions remain absent.
- `test/features/agent-backend/legacyStoppedImportSource.test.ts`, original `b173764ba3c63ffd1856a73d07b531de44a0ca07`: +65 TEST lines, 1304 → 1369. Nine focused cases use the existing real source/export fixtures: config-only description, metadata precedence, explicit empty metadata, absence in both records, an actual saved-only team without native config, and four invalid selected values (wrong type, null metadata overriding a valid fallback, NUL, and over-limit text). They retain exact original config/metadata bytes, validate the full exported snapshot and verify that changing the captured description without its digest is rejected. All original cases and assertions remain byte-identical.

The fallback uses only the config already read under the original captured source, backup/provisioning/launch fences and privacy checks. It adds no source read, writable authority, store, API, runtime inference, UI fallback, timer or retry. `sourceRevision` already hashes the complete original config and metadata; its meaning is unchanged. The full captured header remains covered by the existing snapshot digest and repeated-description/file comparisons. All admission, native-custody, currentness and cleanup requirements remain intact.

This correction applies to new captures/imports only. Existing published Host settings and retained import intents are not rewritten or rebound; replay retains its original fingerprint checks and the original definition. This is Stage 1 §0 product parity against main `314f7affc9eb0c9feaac419c3896e103b11969c3`, whose Copy path explicitly preserves descriptions stored only in config. No main execution or already-imported-state migration is claimed. Total source delta +66 lines; production remains below 800 and the frozen source-size baseline is unchanged. Complexity 2/10, reliability 9/10, source confidence 9/10. The exact proposal and inverse were checked in memory only; compilation, owner controls and current E2E execution remain pending.

### J14 POST-EDIT — new-import description preservation

The authorized two-file candidate is tree `c84a39ad47e02a0b4ed14b825baca79124542223`, based on the ledger-bearing tree `6fdf87fdc5bc76b0d68798083f7763a8c783a55f`. Actual source delta is exactly +66 lines: the import owner adds one config-description fallback before metadata (+1; 421 → 422), and the existing owner test adds the frozen nine cases (+65; 1304 → 1369). Final blobs are `c08bdbb7730c29ed508bd494437e474aed118cde` and `cb3ae0547902f25ade71f74b1c0e7646617552ec`. Complete remote readbacks match the prepared bytes, full inverses restore both originals, and untruncated tree comparisons establish exactly these two changed leaves with unchanged modes and surrounding content. The applied pre-edit ledger is retained.

The implementation preserves metadata precedence and intentional empty text, applies the original strict validation to the selected value, and uses only already-captured config under unchanged source fences. The existing source revision and full snapshot digest/currentness checks remain in force. Existing published definitions and retained import replay are unchanged; this correction applies to new captures/imports. All original tests and assertions remain byte-identical. No UI, renderer draft, timeout, native-custody, admission or source-size-baseline change was made.

These are source/readback findings only. The new owner cases, compiler/lint gates and the genuine Copy E2E have not been executed here; no runtime repair or native qualification is claimed.

### J14 PRE-EDIT AMENDMENT — reject ambiguous FULL guard-stage markers

Source review of the prepared FULL candidate `012316e8c8f2bff627f3af2ef4adad898ed333ef` found that the parser counts only lines beginning with the marker plus its trailing separator. A bare malformed marker alongside one valid marker is therefore ignored, incorrectly leaving apparently unique evidence. Before further source mutation, amend only the same two preplanned TEST paths: in the existing parser, count the entire marker family using `startsWith(prefix.trimEnd())`, and extract a stage only when `marker.startsWith(prefix)`; otherwise use the invalid empty value so the existing closed validation returns `unknown`.

Add exactly two negative controls, valid-plus-bare and bare-plus-valid. The two runner replacements add no lines: its total remains +27 and 611 physical lines. The existing test total becomes +67 and 973 physical lines; combined FULL delta is +94 instead of the previous +92. This strengthens the already-required unique-valid-observation rule. Original environment guards, six stages, class/frame/status handling, input/output caps, invocation, cleanup, errors and budgets remain unchanged. No new paths or runtime behavior are introduced. Source-only correction; no executed parser, guard, child or native qualification is claimed.

### J14 POST-EDIT — FULL guard-stage observation and ambiguity handling

The final FULL slice uses `scripts/prove-opencode-full-team.mjs` blob `60d567db9b974f7ebea8011655fc54040d20da6f` (+27; 584 → 611 physical lines) and `test/scripts/proveOpenCodeFullTeam.test.mjs` blob `e86f1bccd694b09956770d3879ea97ca2fc3fdfb` (+67; 906 → 973), in combined tree `f8963230fb088454a9767d25923a0fac540d369d`. Actual total is +94 lines. The initial pre-edit record and the subsequent ambiguity amendment were applied before their respective source changes. Root and independent peer read the final remote blobs, verified the exact changes and full inverses to the original files, and approved the source scope.

The six closed stages observe the original environment-guard groups without changing their predicates. The existing parent failure path reprojects only a unique valid stage from its already captured output. The final parser counts the entire marker family, so a bare malformed marker beside a valid marker—in either order—cannot appear to be unique evidence; it yields `unknown`, as the two added negative controls require. Original guard refusal, child invocation, class/frame/status handling, 64 KiB stream and 1 KiB output caps, budgets and cleanup remain unchanged. No new file read, probe, timer, environment permission or retry is introduced.

This is source-only qualification of the diagnostic implementation. No compiler, control, child or native execution was performed here. The actual J13 guard predicate remains unobserved until a resulting run provides the new closed evidence; no guard repair or FULL business PASS is claimed.

### J14 batch — prepared source scope and retained J13 qualification

This coherent batch contains 12 source paths and +390 net lines, plus this ledger: the existing-workflow exact-base History comparison (+41), packaged retained-profile failure history (+12), five existing failure-projection paths (+176), the V2 Providers-tab readiness prerequisite (+1), FULL guard-stage observation including its ambiguity correction (+94), and new-import description preservation with owner controls (+66). Each source slice follows its recorded pre-edit scope. The frozen 139-file source-size baseline is unchanged; the changed import owner is 422 lines and the legacy V2 UI harness is 304. Original functional deadlines, admission and custody requirements remain intact. The History comparison is an actual baseline E2E job for non-draft PR982 at `event.base.sha`; it has not yet run. Packaged history adds the explicitly recorded bounded failure-only file read; its retained profile records are neither atomic nor request-correlated and do not establish the failed operation's cause or effects.

Retained J13 originals provide specific successful boundaries. Host Linux `149988065579` completed the full Node cohort with 282 passes and one Windows-specific skip, followed by broker (63), retained Main (216), POSIX (38), executable Node/Electron (6 each), packaging (74), and actual automatic-custody/cleanup checks. V2 Linux `149988067838` passed its genuine native tools/MCP/approval/cold-resume case (1/1), then failed the separate 240 s model probe at stage `directory` with code `cleanup_unknown`; cleanup was reported true and the cause remains unproved. Darwin native `149988066196` passed 30/30, including three actual lifecycle cases and offline restart, within its app-service/native scope. Linux Diagnostics `149988063153` passed the original Retry → restart → ready flow, then failed the later connected-summary proof. These results qualify those stated boundaries, not the entire goal or every platform.

Other required outcomes remain incomplete or failed. History has no completed exact-main comparison; current platform failures and the non-atomic retained source-describe/work-sync observation remain separately scoped. Cross-team `149988221732` passed its Task Board phase and then refused the owner continuation as forbidden/not-dispatched; its missing declared profile-global admission is outside this batch. Darwin Installer `149988221748` failed its startup budget before Main/UI, and Darwin Chat `149988221741` failed a CDP Runtime.evaluate wait. Packaged controls passed 201 cases, but actual cold runs still failed at a version timeout (`149988065741`) or management availability (`149988064709`); their ZIPs remain unread. Counts/Alice `149988066356` retained the original Create form through its 240 s wait and 2364 resolved reads, without reaching native launch. Teams Windows `149988404225` failed its restored Launch-modal wait before Copy; the new-import description correction addresses the separately proven Linux Copy source omission and does not repair already-published Host settings.

Security check `149999951767` still reports one HIGH and one MEDIUM finding whose current locations are not mapped; no dismissal, false-positive determination or security closure is claimed. PRMonitor CLI/device metadata success and the visual lane still running at the retained 13:55 snapshot are not treated as original-log-qualified product proof. No new census is inferred here.

J14 source/readback review is not compiler, test or native execution. The resulting published head must obtain its own normal qualification; the listed J13 passes do not become J14 runtime PASS, and the remaining failures are not waived.


### GetTok Host source witness — pre-edit, 11 December 2026

Stage1 §0, existing M01/M15 and P8 GetTok installation/Stop qualification; main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`, current Host source `2861110f31b94c66357b6940a5cfdc240c07953e`. Original GetTok Native run [48465771098](https://github.com/get-tok/get-tok/actions/runs/48465771098), Desktop `3ddb67c3`, failed at `opencode-install` / `selected-native-ready`: ordinary Host and captured V1 were installed/ready with a source revision, but the public version was absent. Original artifact `16362989639` (24,286 bytes; SHA-256 `4805e1ffc6177512be4a3335c1194d9b010fea4f0f02b3aba40cef9b28af4dad`) confirms zero upstream/runtime events. Current captured status deliberately omits unproven installer fields; the GetTok fixture still invents them.

Correct only the existing GetTok TEST witness and its consumers: retain the original public version, derive a separate qualified installation version from the real manifest and original native file, reuse `readPeerInstalledSelection` plus the existing `captureV1InstalledFiles` identity reader, and require the selected original owner to match the staged Node/Host paths and hashes. The ordinary bootstrap policy already pins 1.19.4; do not generalize that pin. Preserve repeated source/status/manifest/native identity checks and the original full journey, Stop, quota/refusal, keychain and restart assertions. The file witness is not a separate physical process qualification. No production API, native backend, dependency, timeout, retry or runtime pin change. Expected delta: 60–110 harness lines, two consumer field selections and 100–180 TEST fixture/control lines; complexity 3/10, reliability 8/10, confidence 9/10 in the observed mismatch. Verify an absent-version positive and contradictory version/source/owner/pin negatives, then the unchanged installed Native journey on the published exact source.

### Stop control fixture — pre-edit, 11 December 2026

The current exact Host source builds with pinned TypeScript 7.0.2. The existing RuntimeOwner/V2 SPI/CapturedProcess cohort executes 162 PASS, one conditional platform skip and one failure: `rejects NUL explicit Stop command IDs before retiring or sealing the session`. The fixture supplies the two printable characters backslash and zero, while production correctly rejects an actual NUL. This is a demonstrated TEST input defect at the existing M15/P8 Stop guard. Change that one input to explicit `String.fromCharCode(0)` and assert its NUL code point; keep the unchanged rejection, persisted-state and zero-close assertions. Approximately +2 lines; complexity 1/10, reliability 9/10, confidence 10/10 in the literal mismatch. Do not broaden production validation or claim the incomplete cohort PASS before rerunning.

The first strict compiler pass identified TS7016 at the reused JavaScript file-pin reader. Add only its 12-line `packaged-installation.d.mts` signature for the existing export, preserving the unchanged implementation and all compiler options; do not introduce an untyped import or duplicate reader. Missing files in the initial sparse checkout are restored before the complete compiler rerun and are not reported as product failures.

### GetTok Host source witness — scoped qualification

The corrected captured-status fixture fails against the original witness at the exact `selected-native-ready` assertion, reproducing the native receipt. The corrected four existing GetTok harness suites pass 80/80 with zero skips; the unchanged peer selection-file owner passes 12/12. New contradiction and identical-byte pointer-replacement controls additionally require their specific refusal, preventing an unrelated exception from satisfying the negative. RuntimeOwner/V2 SPI/CapturedProcess executes 163 PASS, zero failures, one existing platform skip after the NUL fixture correction. Host and ledger build with pinned TypeScript 7.0.2; the complete original Desktop E2E TypeScript scope passes, including the new declaration and changed tests. Changed-file fast lint, source-size guard and diff check pass. Only the edited witness/runner/declaration and fixture section are formatted; unrelated formatting debt is preserved.

Independent exact-diff review approves the new witness and Stop fixture. The full `pnpm typecheck` attempt on the restored source/test checkout receives SIGKILL (exit 137) without compiler diagnostics, so full repository typing remains INCOMPLETE locally and must pass in CI. File/controlled-process checks above are not an installed GetTok Native or whole-PR qualification. The next consumer step is one immutable Desktop pin in existing GetTok #18, followed by its unchanged full normal-Host journey. Legacy runtime #237 mechanisms are not imported: actual Host Stop already closes its captured Session, preserves primary failures and requires confirmed native custody.

### Cross-team owner-outage fixture — pre-edit, 11 December 2026

Stage1 §0, M05/M18 and P5/P8; main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`, current source `aab8abc79a815bab7cc50918f9857d2e233dbc27`. Retained Cross-team job [149988221732](https://github.com/777genius/agent-teams-ai/actions/runs/48786480672/job/149988221732), source `dc3578baa179f81b7f123e668b75a84389f1ddff`, passed its Task Board epoch and then returned `forbidden/not-dispatched` in the original `unavailable-a` continuation. Artifact `16528570326` (3,709,440 bytes; SHA-256 `60894144bdee1fccaa88fba7c82b8dc1822ed750a6d06afde1e398905a4b6cbb`) retains Main's `phase: descriptor, code: hold` and a discovery snapshot with `state: hold`, `initialization-failed`, and no bindings. The fixture removed A's raw profile before cold startup, but the trusted descriptor loader must capture every declared raw profile before admitting any handle. This is an invalid global source fixture, not missing permission and not an A-only transport outage.

Correct only the existing TEST continuation: keep both original digest-bound profiles present and hold A's existing real profile-writer lease during the one outage epoch. A must refuse its original Host startup while B stays independent; release only that fixture-owned lease in cleanup and preserve all original negative no-reroute, product/binding identity, native-refusal, rollback, deadline and cleanup assertions. Reuse the existing owner-routing fixture/test files, add a focused real owner-lease control with readable unchanged profiles and independent B startup, and retain the existing missing-profile refusal coverage. No production admission, permissions, Host custody, retry or architecture changes. Expected delta: approximately 20 fixture lines, a bounded replacement in the existing UI harness, and 50–100 test lines; complexity 3/10, reliability 8/10, source confidence 10/10 in the retained failure. Focused controls and the unchanged full Cross-team Desktop lane on the resulting source remain required; no new runtime PASS is claimed here.

### Cross-team owner-outage fixture — focused qualification

Three focused owner-routing controls pass with zero failures/skips on Node 24.24.0: original scalar capture, changed-profile refusal, and the actual Host constructor refusing A's held writer while B independently acquires and releases its own writer. Both physical profile witnesses and bytes remain current; the unchanged product census is identical before and during A's writer refusal. Test cleanup disposes B and releases the fixture writer even on assertion failure. The UI harness releases that same lease after epoch cleanup (including rejection), with an outer preparation-failure release, and remains 799 lines under its original 800-line cap. The original Host-script TypeScript project passes; changed-file fast lint has zero errors and one unchanged `no-unsafe-finally` warning; source-size and diff checks pass. These are local source/file/owner controls, not a full Desktop, native-provider, or whole-PR PASS. The unchanged Cross-team lane must still complete on the resulting published source.

### Windows packaged Host CMake input — pre-edit, 11 December 2026

Stage1 §0, existing M01/M15 and P7/P8 packaged Windows qualification; main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`, current Host source `aab8abc79a815bab7cc50918f9857d2e233dbc27`. OpenCode packaged Windows run [48804634099](https://github.com/777genius/agent-teams-ai/actions/runs/48804634099), job `150051558086`, fails in `Package without publishing` before CMake configuration: the original `stage-windows-broker.ts:19` lookup receives `where.exe cmake.exe` / `ETIMEDOUT`, null status and SIGTERM with no output. Native wrapper isolation passed immediately beforehand; packaging and the app journey remain unqualified. This is a demonstrated build-input discovery failure, not evidence of a missing compiler or a native broker defect.

Keep the existing staging owner and actual native build. Reuse the already accepted PowerShell `Get-Command cmake.exe -ErrorAction Stop` selection in the three existing OpenCode/Anthropic packaging steps, and retain the exact CMake path already selected by Electron packaged CI. Only the packaging entrypoint reads the explicit build input; it passes that path through `stageHost` to `stageWindowsBroker`. A supplied empty, relative, missing or invalid executable must fail without discovery fallback. Absent input preserves the existing ordinary development/release/draft discovery. Canonical-path, exact executable name, regular-file, configure/build, PE architecture, staged hash and manifest verification remain mandatory. No new generic resolver, dependency, process runner, timeout, runtime environment capability or staged-binary shortcut.

Expected change: approximately 25 owner lines and 8 workflow lines, plus focused controls in the existing staging and packaging-entry test files. Exercise original file validation and CMake launch arguments with only subprocess execution controlled; prove no `where.exe` call for explicit success/refusal and preserve absent-input lookup. Preserve the original failure when configuration refuses, without packaging afterwards. Run the exact Node 24.21 controls, then the existing full Windows qualification on the published source. Local controlled-process checks do not qualify MSVC compilation or a native Windows app.

### Windows packaged Host CMake input — local qualification, 11 December 2026

In an isolated checkout of exact `aab8abc`, the original unchanged staging implementation fails the new explicit-input control (exit 1): an empty supplied path is ignored and discovery reaches the native build instead of refusing it. The candidate passes both complete existing control files under the pinned Host Node 24.21.0: 12 PASS, zero failures/skips. Cases include empty/relative/missing/NUL/wrong-name/directory inputs without discovery, the original real-file/CMake argument checks, unchanged configuration failure, existing absent-input lookup, packaging argument delegation and prevention of packaging after staging refusal. Changed-file fast lint and `git diff --check` pass. No shared dependency links or original acceptance checkout were changed. Canonical integrated typing and native Windows compilation/packaging remain required; this controlled result does not close the distinct predecessor `broker-build` failure or qualify the app journey.

### J15 PRE-EDIT — confined workflow authentication for the pinned PRMonitor rollback inputs

This slice supports Stage 1 §0 and the existing dependency/consumer rollback qualification for #1330. The original J13 PRMonitor run 48786480685/job 149988239221 passed the actual CLI journey, Device Flow with the system keychain, and all 67 visual comparison pairs. Its final combined gate failed on rollback: the first pinned public GitHub API download returned HTTP 403 at `cohort-rollback.ts:215`, called from line 439 for publisher run 46787009526. The status alone does not establish rate limiting or another cause. The public repository and pinned successful publisher were independently observable through the official connector, which does not establish the CI token's eventual result. Main remains the pinned comparison reference 314f7affc9eb0c9feaac419c3896e103b11969c3; this record makes no new main execution claim.

The authorized proposal is confined to three existing files: `scripts/e2e/pr-monitor/cohort-rollback.ts` (afb51140eb4e3549f280feac64eb2df78853a782; +15, 728→743 physical lines), its existing `cohort-rollback.test.ts` (17dec7ec01f2e907bb97134018fda26d15a15edb; +77, 234→311), and `.github/workflows/pr-monitor-desktop-e2e.yml` (8a8039fe436f0e9f0ed835d421387b8d829ff0bf; +1 net, 133→134). Total: +93 lines, no new file. The rollback step receives the existing `${{ github.token }}` only through `PR_MONITOR_COHORT_GITHUB_TOKEN`. Its original preceding pinned Git fetch omits that key with `env -u`; the script's existing command helper copies `process.env` into `NodeJS.ProcessEnv`, retains its original CI setting, and deletes only the dedicated key before all child commands. The parent environment is not changed by either production helper.

Before any download, the existing helper checks the parsed HTTPS `api.github.com` origin, the exact `/repos/777genius/pr-monitor/` path prefix, and absence of URL user information. A present dedicated token supplies the Authorization header; absence retains unauthenticated local behavior. Fetch uses `redirect: 'error'` so the credential cannot follow a redirect. Existing 60-second request deadline, response-size bounds, fixed publisher/source/desktop identities, manifests, archive hashes, consumer commands, cleanup, workflow permissions, and final outcome assertions remain unchanged. No token fallback, extra permission, retry, alternative publisher or skipped qualification is introduced.

Two straightforward named exports expose the existing TEST-script `command` and `download` helpers to its existing tests. Added controls directly exercise accepted and refused URL boundaries before fetch, optional authentication, redirect policy, one-attempt HTTP and transport refusals, unchanged primary transport error, and an owned Node child that reports only token presence plus a synthetic sentinel and CI value. Global fetch and the changed environment keys are restored in `finally`; no environment dump, real API call, or secret is part of these controls. Full memory-draft inverses have been checked. Implementation, compiler, tests and the real rollback qualification remain pending; this is not a verified repair of the HTTP 403. Complexity 3/10, reliability 8/10, confidence 8/10, based on source review only.

### J15 PRE-EDIT — retain the declared Cross-team profiles while holding the actual A writer lease

The original J13 Cross-team run 48786480672/job 149988221732 passed its ordinary epoch, then the unavailable-owner continuation returned `forbidden`/`not-dispatched`. The existing TEST fixture removed A's declared profile before starting fresh Main. Source review shows that descriptor initialization captures every declared profile before global authorization becomes ready; removing A can therefore prevent the intended authorized A-unavailable/B-independent scenario from reaching its owner boundary. This is a TEST setup correction under Stage 1 §0, not an admission or custody exception, and no new main or native execution result is claimed.

The frozen scope is exactly three existing TEST-purpose files under `scripts/legacy-agent-host/`: `desktop-owner-routing-fixture.ts` (2ff7b4b6a737d993501fe31dc244864434d14031; +17, 241→258), `desktop-owner-routing-ui-smoke.ts` (855b5e6b6cfd91414bfc922150e336186615315d; net 0, remains 800), and `desktop-owner-routing-product.test.ts` (4e68417d88c73c4761b916602fea99a57b137914; +45, 529→574). Total +62 lines; no new file or workflow. These TypeScript harness files still count under the production source-size policy despite their TEST purpose; 258/800/574 stay within the existing cap and the frozen baseline is unchanged.

The fixture will reread A through the existing `readTeamHostProfile(profilePath, profileSha256)`, require the same original profile, and acquire the actual existing `ProfileWriterLease` for its original owner storage root with zero acquisition timeout. Fresh Main keeps both original A/B profiles, their exact bytes/hashes, the shared project and original public grants. The held-state check delegates to the actual lease's currentness guard. No mock admission, replacement owner, custom transport, cache, or weakened lock predicate is introduced. The native Host's original lease acquisition remains the unavailable-owner boundary.

The smoke flow replaces only profile withholding/restoration with this genuine held lease. It releases A after the original unavailable epoch has finished and before the unchanged physical A/B lock-absence assertion; the existing outer cleanup also releases it on setup/drain failures. A cleanup error remains fatal on an otherwise successful path, while a failing path retains its primary error and records cleanup failure. Original A hold/unavailable and no-dispatch checks, B UI/Task and byte-identity assertions, original-handle evidence, one-Host census for the unavailable epoch, normal recovery, actions and deadlines remain unchanged.

The nearest existing controls exercise real A lease conflict, independent B ownership, unchanged original inputs, release and reacquisition, and invalid original-profile refusal before lock creation. This is source-only preparation: no test, compiler, formatter or native qualification has been executed. The original genuine scenario must qualify the resulting head. Complexity 3/10, reliability 8/10, confidence 8/10.

### J15 PRE-AMENDMENT — cover raw Git and esbuild within the qualification's token scope

Independent review of the first AUTH candidate found that its copied child environment did not cover the existing raw, buffer-preserving Git `execFile` call or the esbuild service boundary. Candidate 16967316a88485387f7f9fc8f29d2d2149e0db86 is therefore not approved as satisfying the no-child-token requirement. This amendment supersedes the earlier design statement that the parent environment is never changed: the dedicated key will instead be temporarily absent throughout the original qualification and restored on every exit, including failure during initial setup.

Within the same three-path AUTH scope, the existing exported `qualifyCohortRollback` becomes a thin wrapper around a private inner function containing the unchanged original body. The wrapper captures the dedicated token, removes only `PR_MONITOR_COHORT_GITHUB_TOKEN` from `process.env`, and restores its original value or absence in `finally`. A single module-local active flag refuses an overlapping qualification before reading or changing the environment, preventing one invocation from restoring the key while another is still running. The ordinary single CLI invocation is unchanged. The captured value is passed explicitly only to the original publisher, manifest and archive downloads; `download` no longer reads ambient token state. Raw Git byte handling, esbuild use, other environment values, commands, pins, deadlines, size bounds, permissions, admission and result assertions remain unchanged. The workflow's existing dedicated step key and initial `env -u` remain as already authored.

The exact additional delta against runner 04bf0e80860388909dfd2dcdd3361edf2060d1e1 and test 5d9441e06218565c4e17af0c941d588402156fa7 is +19/+37 lines. Final AUTH totals against the original J14 files are runner +34 (762 physical lines), existing TEST +114 (348), unchanged workflow delta +1 (134), for +149 across the same three files. No new module or exported execution/context abstraction is added; the tests also import the already-existing qualification export. The previous +93 estimate is superseded by this concrete complete boundary.

The existing controls retain URL, redirect, response, pin and original error checks, and now distinguish an explicit synthetic token from an ignored ambient value. The actual qualification wrapper is exercised with an owned invalid temporary parent so the original first filesystem await rejects before consumer setup. Controls verify immediate key absence, overlapping-entry refusal, restoration after early failure, and absence remaining absent. Two harmless owned Node children exercise both the ordinary command helper and the same raw promisified `execFile`/buffer port used by Git, reporting only key presence, a synthetic sentinel and CI. This does not claim a live GitHub request or a full raw-Git/esbuild qualification. Test mocks and changed environment values are restored in `finally`; pending original failure is observed before cleanup. Memory-only full inverses have been checked; no amended source tree has yet been written or executed. Complexity 4/10, reliability 8/10, confidence 8/10, pending final source review and targeted execution.

### J15 PRE-AMENDMENT — explicit numeric type for the AUTH test's call counter

Actual local validation on Node 24.24.0 with pinned TypeScript 7.0.2 reported TS7022 at `scripts/e2e/pr-monitor/cohort-rollback.test.ts:272`: the newly added `const before = calls.length;` receives an implicit-any inference diagnostic. The AUTH runtime controls had passed 8/8, but that result does not satisfy this compiler gate.

Before any further source mutation, authorize exactly one annotation in that existing test: `const before = calls.length;` → `const before: number = calls.length;`. The current test blob is 9506db9e9fc72ee2159d770c00b3b20faf2c981a; the composed base is 84224a37d5d446991440694e6676be564501de2e. The file remains 348 physical lines with zero net LOC. This changes no runtime expression, callback, assertion, authentication boundary, timeout, workflow or API and introduces no cast.

After the exact replacement and full inverse/readback check, rerun the same desktop-E2E TypeScript gate and the nearest AUTH controls on the amended bytes. Compiler success remains pending; no cause beyond the observed inference diagnostic is asserted. Complexity 1/10, reliability 9/10, confidence 9/10.

### J15 PRE-EDIT — use the existing literal encoder at the reported Desktop Launch data slots

The retained original J13 CodeQL result reports the MEDIUM `js/bad-code-sanitization` pattern at `scripts/legacy-agent-host/desktop-launch-ui-smoke.ts:220`. The two preceding generated-code data slots still call bare `JSON.stringify`, although the same already-imported module provides the canonical `desktopJsLiteral` encoder. This establishes a concrete serialization-boundary inconsistency to correct; it does not establish exploitability or formal alert closure. The original analysis used CodeQL CLI 2.27.6 and JavaScript query pack 2.5.2; the separately inspected primary query source was not byte-bound to that exact pack.

Authorize only three literal replacements in the existing file, current blob 087f5ced765f307f38832d0b618dd86369fa894d: extend its existing `createDesktopUiControls` import to include `desktopJsLiteral`; replace `${JSON.stringify(options.prompt)}` with `${desktopJsLiteral(options.prompt)}`; and replace `${JSON.stringify('OpenCode provider, ' + options.fixture.openCodeV2.displayName)}` with `${desktopJsLiteral('OpenCode provider, ' + options.fixture.openCodeV2.displayName)}`. The frozen delta is +3/−3, zero net LOC, and the file remains 795 physical lines under the unchanged source-size cap. No other source, module, workflow, analysis policy or fixture changes are included.

The existing encoder in `desktop-ui-controls.ts` 6563022de989dea640f001979b7aad724dfe6341 remains unchanged. Both inputs are the original typed string data; the executable source and wrapper at line 220, owner checks, predicates, clicks, assertions and deadlines remain byte-identical. The nearest existing VM-backed control, `original conversation serializes its required preview as literal data`, already exercises this encoder with quote, backslash, separator and markup-like input while retaining exact action/count assertions; no duplicate test is added.

After application, verify the exact three replacements and full inverse, run the relevant existing compiler/control gates, and obtain the normal fresh CodeQL result. No suppression, dismissal, security PASS or closure is claimed before that result. Complexity 1/10, reliability 9/10, confidence 9/10, based on the closed source scope.

### J15 PRE-WITHDRAWAL — remove the unneeded Launch encoder change after exact alert mapping

The definitive annotations for J13 check 149999951767 identify the new HIGH finding at `management/identity.ts:27` and the new MEDIUM finding at `mcp-server/test/stdio.e2e.test.ts:66`, titled `Information exposure through a stack trace`. The Launch `js/bad-code-sanitization` row came from the all-findings SARIF output; it was not mapped to that new MEDIUM annotation. The earlier Launch pre-edit record therefore described a serialization inconsistency without establishing that it addressed the current security gate.

Before the next source mutation, withdraw the unpublished Launch slice by restoring only `scripts/legacy-agent-host/desktop-launch-ui-smoke.ts` from e32b6e6c09f3c59a957bd7135eb0a88822fdea8a to its exact original blob 087f5ced765f307f38832d0b618dd86369fa894d. This reverses the three encoder/import replacements, leaves the file at 795 physical lines and removes it from the pending source-change set. No other source, guard, workflow or policy changes are authorized by this withdrawal.

Retain the prior audit entries and this correction rather than rewriting history. The existing VM encoder control's pass does not establish relevance to the actual new MEDIUM finding. No exploitability, false-positive classification, dismissal, security PASS or closure follows from either that control or this withdrawal. Any correction for the now-mapped MCP fixture finding requires its own exact pre-edit scope and fresh normal security qualification.

### J15 PRE-EDIT — redact the mapped MCP fixture's caught HTTP 500 detail

The definitive annotations for original J13 check 149999951767 map the new MEDIUM finding, `js/stack-trace-exposure`, to `mcp-server/test/stdio.e2e.test.ts:66`. The existing control-server helper places a caught exception's message, or its string conversion, into the HTTP 500 JSON body. This slice addresses that mapped data exposure in the TEST helper; it makes no claim about exploitation, the separate HIGH finding, or formal security closure.

The exact scope is one existing file, current blob 8d84503cf3d60088192a8cf63ac79f54af7d9d02. In `startControlServer`, change only `catch (error)` to `catch` and replace its caught-error serialization with `res.end(JSON.stringify({ error: 'Internal server error' }));`. Keep the original status 500, JSON content type, listener binding, cleanup and all successful or explicit 409/404 responses. The seven existing helper callers have no assertion requiring caught 500 exception text; their failure status and the existing tool-result error handling remain unchanged.

Add one 17-line regression beside the existing controls. It uses the actual helper with a handler that throws a synthetic private detail, performs one HTTP fetch, requires status 500 and the original JSON content type, checks the exact generic JSON body and absence of the private detail, and closes the server in `finally`. No new import, test infrastructure, API, workflow, retry, timeout or production change is introduced. The frozen complete-file delta is +19/−2, net +17, from 2832 to 2849 physical lines; all original assertions remain in place.

After applying this pre-edit record, first run the new owned 127.0.0.1 HTTP control against the original catcher and require the expected private-detail/body assertion failure. Then apply the two catcher substitutions and rerun the same control, followed by the relevant existing MCP type gate and stdio E2E suite. Verify the final three-part diff and full original-byte inverse. Normal fresh CodeQL analysis remains required for the alert verdict; no suppression, dismissal, HIGH-finding closure or security PASS is inferred from local tests. Complexity 1/10, reliability 9/10, confidence 9/10.

### J15 PRE-WITHDRAWAL — supersede the unpublished Cross overlay with the concurrent owner's version

The publication lease advanced from aab8abc79a815bab7cc50918f9857d2e233dbc27 to its already-published direct successor 1ae37f25316847f3e2e89db3617f074418a16b0e. That successor includes its own changes to the same three Cross files. Its design retains both declared profiles, uses the real A writer lease and Host-constructor control, and preserves the original scenario assertions. This record does not represent pre-edit approval of that externally written commit.

Before local adoption, authorize withdrawal of our unpublished overlays for `scripts/legacy-agent-host/desktop-owner-routing-fixture.ts`, `desktop-owner-routing-ui-smoke.ts`, and `desktop-owner-routing-product.test.ts`. After the bounded external-source review is complete, retain those three files exactly as published in 1ae37f25316847f3e2e89db3617f074418a16b0e; do not overwrite them with our earlier 1747d92e/4e2fef59/0ae0081f candidate. Preserve the complete external successor, its ledger append, and all of our historical pre-edit, source-review and execution records through the normal append reconciliation.

The earlier 26/26 Cross pass belongs only to our now-superseded candidate. It does not qualify the different external Cross bytes. Rerun the external cohort and relevant final gates after adoption before attributing any execution result to it. Our remaining new source delta is AUTH's three files (+149) and the one MCP fixture (+17): four existing source paths, +166 net, plus the existing ledger. No further alteration of the external Cross implementation, admission, actions, assertions or deadlines is authorized by this withdrawal.

### J15 POST-EDIT — AUTH and MCP targeted verification, with the Cross result kept historical

The reviewed AUTH and MCP components account for four existing source paths and +166 net lines: AUTH +149 and the MCP fixture +17. Their final source, complete inverses and independent reviews are recorded above. The typed AUTH test includes only the additional `number` annotation required by the observed TS7022 diagnostic. The Launch encoder change has been withdrawn; `desktop-launch-ui-smoke.ts` is restored to original blob 087f5ced765f307f38832d0b618dd86369fa894d and is not part of this correction.

Actual local AUTH execution on Node 24.24.0 passed 8/8 controls with no failures or skips. The desktop-E2E TypeScript rerun passed after the annotation. The controller/Host/ledger builds and the relevant scoped TypeScript gates, including the legacy Host scripts compiler, also passed.

The MCP HTTP regression was verified test-first: the original catcher produced the expected private-body assertion failure; the fixed catcher then passed the focused control, with 36 tests outside that selection. The subsequent controller build, MCP `typecheck:test`, and full existing `test:e2e` suite completed with exit 0: three files, 37 passing tests, no failures or skips. Independent review approved the exact constant-response correction and its real HTTP control. The final targeted MCP fastlint completed cleanly with exit 0.

The prepared source set passed the source-size guard at 5837 production files, unchanged frozen baseline 139 and limit 800, and passed `git diff --check`. The earlier five-path targeted fastlint result remains 0 errors and 3 warnings. The canonical whole-project typecheck ended with exit 137 and no TypeScript diagnostic; it remains incomplete and is not recorded as a pass. These gate receipts belong to the prepared bytes before the latest publication-lease reconciliation.

The earlier aab8abc79a815bab7cc50918f9857d2e233dbc27 reconciliation preserved its external six-path change. The later successor 1ae37f25316847f3e2e89db3617f074418a16b0e now supersedes our unpublished Cross overlay under the separate withdrawal record. Our historical Cross run passed 26/26 controls with no skips, including both new real-lease controls, in 162.154 seconds; that result applies only to the withdrawn candidate. The different external Cross bytes require their own execution receipt after adoption, so no final Cross source or aggregate-head qualification is inferred here.

The officially mapped HIGH finding at `management/identity.ts:27` remains unresolved. Local MCP red/green verification does not constitute a fresh CodeQL verdict. Live PRMonitor rollback, full packaged Electron/native business journeys, and the complete normal CI/security qualification of the eventual published head remain outstanding.

### J15 POST-ADOPTION — external Cross source retained and independently requalified

After the Cross pre-withdrawal record was applied and read back, the normal fast-forward adopted external successor 1ae37f25316847f3e2e89db3617f074418a16b0e. All thirteen external paths were preserved, our three unpublished Cross overlays were removed, and both ledger histories were retained through append reconciliation. The external Cross source received independent review and remained unchanged, with the reported physical sizes 248, 592 and 799 lines.

The actual full Node cohort for these adopted Cross bytes passed 25/25 tests with no failures or skips in 31.226 seconds. The integrated legacy Host scripts compiler passed again on the adopted source. This new receipt qualifies the external cohort's local control scope. The prior 26/26 result remains attached only to our withdrawn candidate and is not substituted for the new 25/25 result.

Our remaining new source delta is AUTH's three files and the MCP fixture: four existing paths, +166 net, plus the existing ledger. Final source-size/lint and exact blob-scope checks for the reconciled publication tree remain separate receipts; this adoption and local cohort pass do not establish full packaged Electron, live rollback, normal CI or CodeQL qualification.

### J15 PRE-EDIT — promote only the measured Darwin 24H241/x64 tuple

Stage 1 §0/P7 and §§8–10, together with the existing two-phase `opencode-v2-stage1-preflight.yml` workflow, permit the measured candidate tuple to enter the ordinary qualification table. The independent review confirmed that procedure in plan d29dd3dccf23b597de6fc99873c3f963bd218939 and workflow 42a072624eada1c7d7fd9a8bada3c6d2669132aa; no additional platform or owner permission is introduced.

The original aab8abc79a815bab7cc50918f9857d2e233dbc27 run 48804633955/job 150051566908 passed the genuine Darwin 24H241/x64 custody candidate in 36.706 seconds and its verifier. Root downloaded artifact 16537102078 (5571 bytes) and verified SHA-256 de6459d65531e26967eb11365480de59e1fa5b1dda389bb6af5352220f68a32b against the uploader receipt. The retained candidate record binds that source/build/architecture and reports PASS, replacement refusal, sibling survival, confirmed cleanup and distinct start identities. Its exact inputs include Bun SHA-256 c35307c7d45d65c5a385a58c4a6cb0bb9499e4e626abdee207c177a77ba666ab and manifest SHA-256 3ef7c1c684a1156ffccd8601c3dafb75ab2984f436e5f6dbbb24ccadaa5235e4. The old table intentionally left PRODUCT_ADMITTED=0 and productQualified=false, so the subsequent product HOLD and unreached business scope are retained as such. The adopted 1ae37f25316847f3e2e89db3617f074418a16b0e changed none of the relevant Host source, native fixture or qualification table since that measured run.

Authorize exactly two existing files. In `packages/legacy-agent-host/src/process/qualifiedDarwinBuild.ts` (2fd6c4820c3573a6b04e12e287fbf58b8d17d7e8), add only `(value === '24H241' && architecture === 'x64')` beside the existing arm64 branch: 14→15 physical lines. In `packages/legacy-agent-host/tests/registered-process-build-selection.test.ts` (468284fdea78516dea31f9301c1c432239ce5382), add the positive x64 predicate and selected-manifest readback, retain refusal of an arm64 manifest under x64, and replace the now-obsolete 24H241/x64 negative with the next unmeasured 24H242/x64 negative: 321→324. All other negative controls remain unchanged. Total +5/−1, net +4; no new file, range, architecture, workflow, dependency or weakened guard.

Verify the exact diff and full inverses, then run the existing build-selection controls and relevant compiler/source-size gates. The next genuine qualification must use the ordinary table without the TEST candidate override; original full business, Desktop and packaged requirements remain mandatory. This promotion establishes the measured finite OS/architecture prerequisite, not those downstream product results or a complete CI PASS. Complexity 1/10, reliability 9/10, confidence 9/10 within this measured tuple scope.

### J15 POST-EDIT — measured Darwin tuple and final publication gates

The two-file Darwin promotion matches the approved finite scope: `qualifiedDarwinBuild.ts` f5b1cd5e00c324b08394dc28d176f2154a354d6c is 15 physical lines, and the existing build-selection test 69645aa3043da1e517fcd51543bad546da21696c is 324. Full readbacks, original-byte inverses and independent source review confirmed +5/−1, net +4, with all other tuple and artifact guards retained. The previously verified genuine 24H241/x64 candidate remains the native evidence for this prerequisite; its historical product HOLD is not relabeled as a business PASS.

The initial local build stopped before the compiler with ENOSPC, exit 228. Moving the already checksum-verified 58,088,022-byte Node archive to `/tmp` restored capacity without changing the staged Node runtime. The exact original build was then retried: task-change-ledger and Host builds with TypeScript 7.0.2 passed, followed by the complete build-selection cohort, 11/11 tests with no failures or skips in 409.6 ms. These selection controls do not substitute for the next normal-table native and downstream product qualifications.

The prepared publication tree 3829c2a3b71e18986e4d8bdd421815d33e9444c4 is based on adopted 1ae37f25316847f3e2e89db3617f074418a16b0e. Its recursive comparison confirms exactly seven changed leaves: six existing source files, +170 net, and the existing ledger. The external Cross source remains adopted rather than overwritten. Final targeted fastlint over the five changed code paths completed cleanly with exit 0; the source-size guard passed at 5837 production files, frozen baseline 139 and limit 800; `git diff --check` also passed. The earlier canonical whole-project typecheck remains incomplete at exit 137 without a TypeScript diagnostic.

A separate local `capturedManagement.safe-e2e.test.ts` run on 1ae with pinned Node 24.21 failed with callback count 0 versus expected 1 after its original 10-second wait, 56.37 seconds total. Its cleanup reported `nativePidsAbsent: true` and one shutdown. The aab CI receipt failed later at the 60-second test deadline after the preferences/global-default phase. These are different recorded boundaries, not evidence of a reproduced shared cause; the six-file correction does not change that path or its runtime/timeouts.

The actual HIGH identity annotation remains unresolved. Full packaged Electron/native business journeys, live rollback and fresh normal CI/CodeQL qualification of the published successor remain required; the local passes above establish only their stated scopes.

### Inactive WorkSync diagnostic read — pre-edit, 11 December 2026

Stage1 §0, existing History/Schedule and stopped-import compatibility M02/M08/M16/M18, P5/P8; main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`, tested source `1ae37f25316847f3e2e89db3617f074418a16b0e`. Original History Linux job [149988062698](https://github.com/777genius/agent-teams-ai/actions/runs/48786480759/job/149988062698) remains failed at Schedule with the recorded source-describe/work-sync observation. Artifact `16527255049` was read and its 2,229,376-byte ZIP matches SHA-256 `911504f69e7259ca20166fc467598db9a8479193586bbf79de414a44af86fcf3`. Main opens the original Schedule dialog directly; the candidate first requires the existing stopped import. The original ZIP does not identify the particular WorkSync file or writer, so this comparison alone does not establish the entire E2E failure's cause.

A separate disposable real-service control on pinned Node 24.21.0 reproduces a concrete migration defect: the same actual importer describes a never-launched inactive TEST team, one public `feature.getStatus` then creates exactly `.member-work-sync/report-token-secret.json`, and the importer refuses it with absent launch, empty native identity and no original release. Actual initialized TeamBackup lifecycle identity, source admission, config/task/kanban/member readers, JSON/HMAC storage and empty provisioning owner were used. Token issuance occurs once with zero reconciliation and zero queued work. A distinct config-notification control, using only the existing TEST quiet-window option, produces one actual reconciliation and additional status/journal/index files; that intentional write path remains separate and unchanged. Neither control launches a native process or qualifies History/Desktop acceptance.

Correct only the diagnostic reader and its existing facade: preserve whether the same original store read returned a stored status; a newly computed inactive observation issues no report token and cannot trigger the facade's missing-token refresh. Keep `execute`'s existing status DTO, public contracts and schemas; do not infer read provenance from persisted diagnostic text. Stored inactive/expired-token reads, active cold reads, explicit reconciliation, existing token files and all import custody refusals remain unchanged. Add the real public-facade regression to the existing stopped-import source controls and extend the existing expired-token control to a stored inactive row carrying the nonpersisted diagnostic marker. No artifact deletion, manufactured release, native timeout change or new admission permission. The composition file must remain within its existing 800-line cap. Targeted controls, typing/lint and unchanged History/native lanes remain required before qualification; this bounded fix does not claim to remove the independently demonstrated config-event import barrier.

### Inactive WorkSync diagnostic read — focused qualification

Six focused controls across the two existing files pass on Node 24.21.0. The actual public facade leaves the initially importable inactive TEST source byte-identical, with no token issuance, reconciliation or queued work. Explicit inactive reconciliation still creates its original token/status records; subsequent stored reads retain those exact bytes and the importer still refuses them. Active first-read reporting, expired stored active and inactive tokens, the persisted nonpersisted-marker adversary, original native-custody refusal and the active-to-inactive refresh remain covered. The separate config-event control confirms its original write behavior and is not presented as a repaired or accepted full History run.

The strict focused TypeScript project extends the repository compiler settings, includes the four changed source/test files and the existing ambient declarations, and passes without waivers. Changed-file fast lint, production Prettier checks and diff checks pass. Source-size validation passes for 5,808 production files with the existing 139 frozen exceptions; `createMemberWorkSyncFeature.ts` remains exactly 800 lines. The source change keeps the original status DTO and one original store read; only the internal reader result carries read provenance. Existing artifact refusal, stored refresh, lifecycle persistence and native custody are unchanged. Full integrated repository typing and the unchanged History/Host/native lanes on the resulting published source remain required; these local file/service controls establish no native or whole-PR PASS.

### J16 PRE-EDIT — private causal probe for empty WorkSync metrics materialization

The fresh main 314f7affc9eb0c9feaac419c3896e103b11969c3 History baseline passed its supported UI/schedules scope. The aab8 History run 48804634070/job 150051566376 instead refused source description with `launchAbsent: true`, `nativeIdentityEmpty: true`, `originalReleasePresent: false` and `firstBlockingArtifact: work-sync`. Root verified artifact 16535988805 against SHA-256 92df77ac0e00ca0603170ea5174784bb584076c38544c44cd5989c973a2188cf. The existing outer WorkSync fence is correctly wired. Source inspection identifies ordinary `readTeamMetrics` → metrics-index repair → the real file-lock helper as a possible creator of an empty `.member-work-sync/indexes` directory. It does not establish the first writer in the historical CI run.

Authorize a private probe in exactly one existing file, `test/features/agent-backend/legacyStoppedImportSource.test.ts`, current blob cb3ae0547902f25ade71f74b1c0e7646617552ec. The frozen delta is +42 physical lines, 1369→1411, comprising two actual WorkSync-owner imports and one test in the existing fixture. The published e650bf6e02cddafe380b5be7de165a858ee06b20 did not change this source or its owners. No production source or behavior is changed by this probe.

Use two separate original real-owner fixtures sequentially. Fully await the first original fenced description and require its admitted header/custody before creating the second fixture or switching the original paths root. In the second fixture, invoke the actual `MemberWorkSyncStorePaths` and `JsonMemberWorkSyncStore.readTeamMetrics`. Require all four metrics counts to be zero, no recent events, unchanged original configuration bytes, exactly the additional `.member-work-sync` entry, and only an empty `indexes` directory beneath it. Both fixture names remain `test-source`; the final parity assertion compares the original admitted name and obligations without comparing root-specific source revisions.

Run the same second fenced description without changing its guards. Every rejection must first assert the actual `LegacyStoppedImportHold` class, `native-custody-unverified` reason and the exact four closed custody facts, then return that original error to the final admitted-header parity assertion. Only a RED at that final parity assertion, after all preceding checks pass, counts as evidence for this controlled causal sequence; any earlier failure invalidates the probe.

This authorizes only the private TEST mutation and its focused execution. Original ledger-write methods continue to throw `TEST-query-must-not-write`; there is no staging/export, provider/native call, mocked authority, whitelist, new infrastructure or changed deadline. A production correction, or publication of the intentionally failing regression as part of such a correction, requires a separate source-closed plan after the result. Complexity 2/10, reliability 8/10, confidence 8/10; execution and historical-cause attribution remain pending.

### J16 POST — the controlled empty-metrics read reproduces the original refusal

The private probe was executed from local blob `648046ad82f085751d89207a17308f217cc22e3f` in `test/features/agent-backend/legacyStoppedImportSource.test.ts`. Its actual size is **1410 physical lines, net +41**, rather than the pre-edit forecast of 1411/+42. The difference is one blank line; the complete agreed control and unconditional rejection-class, reason and custody-facts checks remain present.

The untouched first fixture was admitted by the original fenced description. In the second fresh fixture, the actual metrics read returned four zero counts and no recent events, preserved the original configuration bytes, and created exactly the otherwise-empty `.member-work-sync/indexes` directory. The unchanged source then rejected with the actual `LegacyStoppedImportHold`, reason `native-custody-unverified`, and all four expected facts: launch absent, native identity empty, no original release, and first blocking artifact `work-sync`.

All those checks completed before the sole failure at the final admitted-header parity assertion, line 390. The focused run reported **one intentional FAIL and 46 unselected tests**; the test took 120 ms and the overall run 31.03 seconds. This establishes that the ordinary empty-metrics read is sufficient to produce the original refusal in this controlled sequence. It does not identify the first writer in the historical CI run or constitute a product test PASS.

The probe remains private and unpublished. Production source, custody guards, provider/native behavior and deadlines are unchanged. Any proposed correction and its regression expectations require a separate reviewed pre-edit scope.

### J16 PRE-EDIT — preserve fresh source admission during an empty metrics read

Stage1 §0, existing History/Schedule and stopped-import compatibility M02/M08/M16/M18, P5/P8. Integration base is `2dfb4d339f7269e3ed2c343ef3f5d8609f7fb8a6`, with relevant main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. The preceding private probe proved that an ordinary empty JSON metrics read creates an empty WorkSync index directory and causes the original importer to refuse the otherwise admissible source. That executed RED remains historical evidence; it does not identify the first writer in the failed CI History run. Preserve the external inactive-diagnostics correction and its complete regression unchanged.

The frozen correction uses exactly three existing files, **+190 net lines**:

- `src/features/member-work-sync/main/infrastructure/JsonMemberWorkSyncStore.ts`, original `f4479d843dd76135a4ad0427965e0fdf111f411d`: **1576→1590, +14**, within its existing frozen cap of 2355.
- `test/features/agent-backend/legacyStoppedImportSource.test.ts`, current `5dc5b01168fd27caf62e8e4d4b50e167b2d56008`: **1448→1478, +30**, retaining all 79 external lines.
- `test/features/member-work-sync/main/JsonMemberWorkSyncStore.test.ts`, original `7ab72035a0262002500b03175b4a11a64541e565`: **2610→2756, +146**.

Inside the existing queued and admitted metrics repair, return before acquiring its file lock only when the observed index, canonical statuses and legacy members are empty, and legacy events are nullish or an actual empty array. Preserve the existing readers and error policies. Every remaining repair uses the original locked reread, rebuild, guarded write and audit; preliminary observations are never written as a retained snapshot. Existing directories, importer custody checks, native behavior, deadlines, dependencies and the 139-entry frozen baseline remain unchanged.

Convert the private probe to the expected passing regression: the same ordinary metrics read leaves source names and configuration unchanged, creates no WorkSync directory, and preserves the original admitted header. Eight additional store cases cover canonical/legacy status/event recovery, corrupt or unavailable canonical data, malformed legacy events, an earlier queued write and fresh rereading after a held real file lock. Complete-source review and inverse checks establish the frozen scope; these successor controls remain **unexecuted** while the local executor is unavailable. Run the two affected cohorts and relevant typing, lint and source-size gates through available normal execution, followed by unchanged History/Host/native qualification on the published source. Complexity 2/10, reliability 8/10, confidence 8/10; no successor test, CI or product PASS is asserted.

### J17 PRE-EDIT — initialize the account before accepting a queued Create action

Stage1 §0, existing Create/Launch M16/M18, P5/P8; relevant main `314f7affc9eb0c9feaac419c3896e103b11969c3`, candidate `1d4bea0e66fecf1a547e75bc77a425dd8e8ddd51`. The real Alice/Bob run 48804633918/job 150051566477 clicked Create once but produced no Create receipt or persisted progress; artifact 16537946905, SHA-256 `d6ebdda8ca7ef071ca2e4baec2a23ac0a7e7cce9421d67bca8f757c4ed9ea10d`, displayed the unchanged form with the queued-action cancellation message. The historical changed-key component is unproved. Source comparison identifies a closed reachable route: main keeps Create disabled until selection is ready, whereas the candidate accepts a queue with an undefined account token; the real account hook automatically selects its sole connected account, changing the scoped key and cancelling that action without a user edit. The recorded bootstrap restart precedes this form and does not directly cancel its queue.

Make the one-line correction in the existing Create owner: classify initial account loading with no bound token as blocked. An unchanged draft with a known token and pending preflight or a same-token refresh remains queueable; an actual account/context change still cancels through the unchanged scoped key. Installation/settings and save-only controls retain their existing conditions. Retain the merged #1372 source and ledger changes in full. The frozen source/test delta is **+133 net lines** in two existing files:

- `src/renderer/components/team/dialogs/CreateTeamDialog.tsx`, original `b3a827b81657f46f56c262e59926e945395e679f`: **3002→3003, +1**, within the unchanged current cap **3041** (main's corresponding cap is 3109).
- `test/renderer/components/team/dialogs/LaunchTeamDialog.test.ts`, original `350ae8477b769eb387ecc914cd1d8cf517958734`: **10608→10740, +132**.

The new control mounts the actual Create dialog, account hook and queue, with actual provider diagnostics. Delay the initial public account reply, require disabled Create, then let the hook select its existing TEST account automatically. Keep the exact captured Host preflight reply pending, accept one unchanged Create click, and require exactly one dispatch with matching readiness after release. Restore the public API fixtures in `finally`. Preserve and run the existing real queue-hook account-change/same-key controls and account-hook selection/retry controls. No queue-key relaxation, account fallback, native/harness change, repeated click, extended deadline, new dependency or baseline adjustment is authorized. Exact source inverses reproduce both original blobs. The new control and current-source qualification remain **unexecuted** while local execution is unavailable; normal CI and unchanged native Alice/Bob acceptance remain required. This addresses the source-proven readiness gap without declaring the entire historical Alice/Bob failure explained or fixed. Complexity 1/10, reliability 8/10, confidence 8/10.


### J18 — Restore existing source-size and Desktop E2E type qualification (PRE)

Scope: Stage 1 §0 / P8 qualification on `5bcd58484681e9d3e5e244501912dfb6099dbe5d`; append to recovery-ledger blob `21b47737df913852e625da3b4bf76dc7d7362ba2` after a fresh branch/overlap check. The current external handoff reports source-size failures and the missing declaration for the existing packaged-provider diagnostic import. Independent source inspection confirms the two unexcepted oversized owners and the existing JavaScript export/TypeScript consumer contract; no compiler or full repository guard was executed in this session.

| Existing owner / adjacent declaration | Physical lines before → after | Exact bounded correction |
| --- | ---: | --- |
| `src/main/ipc/agentBackend.ts` (`2391a9f47ef11298318bc6067fd61cea5537de19`) | 801 → 800 | Consolidate the two imports of the same path-decoder owner; retain the entire implementation and public API. |
| `packages/legacy-agent-host/src/composition/runtimeSourceGrantAuthority.ts` (`7ed130a6b465aa1ed3a9be742edb1a27dd4cc7d4`) | 853 → 731 | Move the complete structural-history helper/memo type to the existing physical index owner; preserve the old value/type exports. |
| `packages/legacy-agent-host/src/adapters/profile/FileRuntimeSourceIndex.ts` (`bbe22269d9dadc0a0544176253c1e3b9d4d08aca`) | 603 → 728 | Receive that exact unit, changing only its two relative type-import paths and adding the required existing Node comparison import; actual per-instance memo custody stays with RuntimeSourcePreparation. |
| `scripts/e2e/anthropic-compatible-status/provider-ui-diagnostics.d.mts` (new) | 0 → 11 | Declare the three existing string exports and the nullable, closed diagnostic projection with an `unknown` input; no `any`, suppression or runtime change. |

This is **four source/declaration paths plus this ledger**, net **+13** source/declaration lines. The source-size policy `949dfa8acca86fc7d47d83b77baa36937fe3cda8`, 800-line limit and 139 frozen exceptions remain unchanged. Independent source review and exact full-file inverses confirm the existing bodies and owner boundaries; the diagnostic JavaScript, its actual packaged test consumer, configuration and externally owned GetTok live-membership files stay unchanged. Qualification still requires the original source-size guard, strict Host/Desktop E2E graphs and existing history-memo/source-selection/provider VM controls on the resulting source. No new behavioral test, executed PASS, fresh native result or whole-goal completion is claimed.

### GetTok Native normal-Host scenario — pre-edit, 11 December 2026

The owner approved parallel work on distinct parts of #982. This lane covers the existing GetTok Native consumer through the normal selected Host and its existing get-tok/get-tok#18 consumer pin; the other continuation retains general PR qualification, PR Monitor, Darwin, History and Counts. The starting Desktop source is `2dfb4d339f7269e3ed2c343ef3f5d8609f7fb8a6`, main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`. Preserve the other continuation's changes and reconcile the current source before each expected-head publication. Scope remains Stage 1 §0, existing M01/M02/M04/M07/M08/M14/M15/M16/M17/M18 and P7/P8 compatibility; no Stage 2 or new funding authority.

The original genuine-storage GetTok run [48814993695/job 150088181694](https://github.com/get-tok/get-tok/actions/runs/48814993695/job/150088181694) uses GetTok `c6b86a70ab1b21d8b37c544d50988ccbedbfd3c9` and Desktop `1ae37f25316847f3e2e89db3617f074418a16b0e`. Its retained 366,651-byte artifact `16539003297` matches SHA-256 `4275563d5f1199b10bc29fda143c201a72db100eed6c3afc12b40de15ec4b1b9`. Source-pinned normal Host, captured OpenCode 1.19.4, browser sign-in/shared status and native secure storage passed. Three original recipient funding source/key identities were saved. The joined scenario then failed its saved model/route/provider comparison before the first launch, with zero upstream calls and runtime events. The raw saved response was not retained, so no particular null payload is asserted.

The concrete harness mismatch is that normal UI Create returns the opaque `host-team:` selection, while the harness discards it and invokes legacy `window.electronAPI.teams.getSavedRequest` with the authored funding name. That raw handler reads legacy saved files. The existing renderer `/api/index.ts` adapter instead reads the original selected Host product; its saved-settings projection preserves the authored model values. The same harness still uses a legacy launch DTO, runtime session fields, raw log stream, legacy delivery lookup and sender field downstream. Correct those existing observations and actions coherently before attributing a native product funding failure.

The planned edits are confined to the existing GetTok harness: `support.mts` uses the actual renderer API; `teamFlow.mts` retains both the UI-captured Host selection and logical funding name, all three source/key/model/route comparisons, and visible original Launch controls; the main journey and `usageProof.mts` carry those distinct identities; `runtimeProof.mts` and `runtimeOutputWitness.mts` use generation-scoped Host logs and typed send; `teamStop.mts` uses the selected Host's ordinary Stop; `exhaustionProof.mts` uses original Host delivery/activity evidence. Extend only the nearest existing GetTok Evidence/Failure/LaunchDiagnostics/Lifecycle controls as needed. Expected source delta is approximately 250–400 added and 200–300 replaced/removed lines across seven helpers plus the existing journey, with 150–250 focused control lines. Complexity 6/10, reliability 8/10, confidence 8/10 for correcting the observed ownership mismatch.

No product API, package, funding hook, ledger write, TEST Host selector, timeout increase, legacy fallback or manufactured run row is authorized by this slice. Generic consumed/terminal delivery is insufficient to establish a reply or explicit allowance refusal. Preserve original recipient/source/key identity, actual runtime generation and real-run/source partitions, cumulative source/model/day accounting, explicit exhaustion refusal without upstream fallback, restart/retention, Stop and physical cleanup assertions. Static review suggests that the existing funding/run-discovery composition may lack a normal-Host join, but the current native execution has not reached that boundary; reproduce any such failure before recording its nearest-owner product correction. Focused negative controls, scoped typing/lint, independent source review and a fresh ordinary GetTok Native run on the published source are required. Local harness controls do not establish the full native journey or whole-PR acceptance.

### GetTok Native normal-Host scenario — diagnostic read pre-edit

The existing `launchDiagnostics.mts` renderer projection also calls the raw legacy preload. Once the original Host selection and published run replace the legacy identifiers, that read cannot observe their owner. Extend the same harness slice to this ninth existing path by importing the canonical renderer API inside its existing finite observation. Preserve the observation deadline, exact selection/run filters, closed evidence fields, privacy exclusions and diagnostic assertions; do not introduce a raw-preload fallback or treat absent legacy fields as successful Host evidence. Expected change is under 25 lines, with any directly affected checks kept in the existing LaunchDiagnostics suite. This reads the same owner as visible Launch and adds no product API or launch authority. Independent review and the original fresh Native execution still apply.

### GetTok Native draft withdrawal and integrated-source adoption, 11 December 2026

Before publication, the remote lease advanced through merge `1d4bea0e66fecf1a547e75bc77a425dd8e8ddd51`, which integrates #1372 into the existing Stage 1 branch, and its direct successor `1296720be67321a4909223f364343323589fdf01`. The merged implementation already supplies canonical renderer calls, original UI selection and Launch, exact Host command/member/generation/input output, logical-family Stop, actual funding/run attribution and an explicit server-side allowance-refusal witness. The previous nine-path local draft is superseded. Its author made no test edits, ran no qualifying checks and published no commit; the old tests had not yet been reconciled with that draft.

Preserve the complete unpublished draft before withdrawal: the 141,930-byte checkpoint has SHA-256 `8e09cd8c09f3ed6adcc5286c5fac4ca7558c0b116e2e0a377822679fb74a70ad` and contains the nine exact source bodies plus the original ledger append and their hashes. Restore only those nine owned draft paths and the staged ledger baseline, fast-forward the isolated branch to the reviewed successor, then reappend this retained history. Keep every integrated #1372 path and the successor's initial-account Create fix. No old draft overlay is authorized on the new implementation. The prior static funding and refusal gaps apply only to 57ea; actual current Native qualification remains required.

### Integrated GetTok V1 qualification inconsistency — pre-edit

On integrated `1d4bea0e66fecf1a547e75bc77a425dd8e8ddd51`, retained unchanged in `1296720be67321a4909223f364343323589fdf01`, `runtimeProof.mts` blob `ae7bbf89f4fdfa2c464955de8412b419281686ec` declares the existing fixture qualification pin 1.19.5 but requires manifest version 1.19.4, calls the peer-selection reader without its existing expected-version argument (default 1.19.4), and finally requires the raw public version to equal 1.19.5. These predicates cannot accept a current 1.19.5 installation or an otherwise valid versionless captured Host. The matching Evidence fixture mixes the qualification constant with literal 1.19.4 template/expectations and uses 1.19.5 as an alleged mismatch. Independent source review identified the contradiction; the earlier actual Native receipt on `e6a96c311a766985a203c63b993ef7399c6aa003` already records a ready 1.19.5 installation before its later live-Add refusal.

Correct only the existing runtime proof and its nearest Evidence controls. Use the existing qualification constant for the manifest and explicit peer expected-version argument, retain the original raw public version and its presence-sensitive consistency check, and qualify a versionless status through the separately verified `qualifiedVersion`. Align the fixture template and positive expectations with that same constant; keep genuinely different public/manifest/template negatives, descriptor-identity refusal, currentness and ordinary Refresh trace. Preserve all file/path/hash, original Host Node/profile and funding/refusal guards. This is a harness merge correction with no runtime upgrade, product selector, new package, deadline change or fallback. Expected delta is under 15 helper lines and under 40 existing control lines; complexity 2/10, reliability 9/10, confidence 9/10. Reproduce the relevant current-source control failure, run the corrected focused controls and existing harness suites, then scoped typing/lint and independent exact-source review before expected-head publication. Actual Native E2E and its separate live-Add hold remain open.

### Version correction qualification and duplicate-draft withdrawal

The original positive Host installation control on 1296720be fails at the contradictory manifest predicate. The local two-file correction then passes the positive installation plus five specific mismatch controls and original descriptor replacement control: 7/7. All 151 existing GetTok harness controls pass without skips in 26.294 seconds. Changed-file fast lint, formatting and strict inherited GetTok typing pass. The ordinary Host build initially ends with exit 137 without a compiler diagnostic; the same build completes with two compiler workers and a 1536 MiB soft memory limit. No compiler option, source gate or runtime contract is relaxed. Integrated Desktop-E2E typing subsequently retains only the unrelated missing declaration for `anthropic-compatible-status/provider-ui-diagnostics.mjs`; the production size check separately reports the inherited 853-line runtimeSourceGrantAuthority and 801-line agentBackend files. These whole-source gates remain unqualified in this local observation.

Before publication, a fresh lease finds that the other continuation has already published `d7ab7b7a77a78a2461c610fe9d345aab2d7b01d9`, correcting the same conflict. Independent review approves that published version: its generic installed-V1 capture remains bound to original native/profile/Host files, the final qualification still requires 1.19.5, and versionless public status stays versionless. Its removal of the extra cold Refresh retains the existing original selection and currentness proof. Preserve those exact published files instead of creating a competing fix. The unpushed local variant is retained in the 122,216-byte checkpoint with SHA-256 `84d3705d3b2866e092c61ff2e5f1810ccc818f4f00db61fbac5739185bd9c322`; its validation counts belong only to that variant until the published source is separately checked. Restore only the two known local paths, fast-forward to d7ab7b7 and keep this history. The remaining distinct work is the actual Native live-Add rejection, not another version correction.


### Published version correction — focused verification

The exact published d7ab7b7 source passes the seven focused installation, version-mismatch and original descriptor-currentness controls without skips. The withdrawn local variant's 151-test receipt is not transferred to the published source. Other source and Native gates remain separately required.

### Original live Add rejection — passive intent evidence pre-edit

Stage 1 §0, existing normal-Host GetTok compatibility and live Add/remove acceptance; main baseline `314f7affc9eb0c9feaac419c3896e103b11969c3`, candidate `d7ab7b7a77a78a2461c610fe9d345aab2d7b01d9`. Preserve the complete merged #1372 integration and the other continuation's Create/version fixes. This continuation owns only the following existing four harness/control paths and this ledger; general CI and other acceptance repairs remain with the parallel continuation.

The original Native run [48801435635/job 150040357889](https://github.com/777genius/agent-teams-ai/actions/runs/48801435635/job/150040357889), Desktop `e6a96c311a766985a203c63b993ef7399c6aa003` and GetTok `c1bead001e314169544e94de979b36b9536d0e2f`, passed browser sign-in, real secure storage, original saved funding, cold reopen, saved Add/Cancel and both real ordinary-Claude replies. Its retained 360,225-byte artifact `16539115281` has SHA-256 `61e965dc0793c279ddbd3e2847efdf3dafd0c3ddf4b8f32f7ed74692bc7437ef`. The live managed Add then remained visible with exact `hold/rejected`, no spinner and enabled Add/Cancel controls; the close-only harness waited 130,362 ms before recording that settled refusal. There were zero GetTok upstream arrivals. The actual failing Host guard, later paid turns, financial partitions, exhaustion and positive business Stop are unqualified. Physical process-group cleanup is a separate receipt.

The nearest harness owner is `addManagedMemberThroughUi` in `scripts/e2e/gettok-native/teamFlow.mts`. Keep its one original submit and absolute 120-second wait budget. Capture a clean finite pre-submit dialog state; only closure of the original dialog is success. A newly observed exact, settled backend rejection fails immediately; unknown, malformed, ambiguous or pending observations continue within the original budget. Preserve Cancel behavior, the existing two-second failure-observation allowance and the original error if diagnostics fail.

In existing `scripts/e2e/gettok-native/gatewayDraftProof.mts`, add bounded passive baseline/observation helpers for the original fixture's live `storage/app.db`, `application_command_ledger`, namespace `captured-team-roster`, operation `team.roster.replace`. Read the exact logical handle used by the ordinary Add adapter, using `node:sqlite` readOnly with live WAL, bounded parameterized reads and guaranteed close. No database writes, migrations, PRAGMA, copied DB, new storage worker or effectful Host roster lookup/read. Capture pre-click IDs, then require exactly one new consistent command: scope/handle/idempotency/operation, original peers, added member, OpenCode provider and exact selected managed model route. Verify the existing canonical payload hash and retained result hash/envelope. A completed ledger row may contain a confirmed rejection and never proves roster mutation. Missing/unreadable/locked/malformed/overflow/ambiguous evidence remains unavailable. The existing original owner, logical-child relation and source must remain current; no latest/timestamp or child-as-logical fallback is allowed.

`exerciseLiveMembership` in existing `scripts/e2e/gettok-native/liveMembership.mts` passes its already captured authored owner, logical selection, execution child/run and original peer roster to the one submitted Add. Supplement the uniquely identified Main command with bounded, exact-source Gateway `runs.json` milestones if present; absence is not proof that Host capture never occurred. Export only finite identities/hashes/status/refusal and explicit recorded-milestone facts, never metadata/result JSON, settings, credentials, DB/WAL or unrelated rows. Main begin precedes dispatch, covering a capture-observer failure even when Gateway persistence is absent; pre-begin refusal remains unavailable and complete capture/continue/settle history is not claimed.

Extend only `test/scripts/gettokNativeLiveMembership.test.mts`: unique pre/post original command, logical versus child identity, peer/member/model/owner/hash/envelope mismatches, duplicate and pre-existing rows, missing Gateway uncertainty, private-sentinel exclusion, settled rejection, deadline/stalled reads and original-error/cleanup preservation. Include a small real read-only SQLite WAL fixture. Estimated source change 160–220 lines and controls 120–180 lines; complexity 4/10, reliability 8/10, confidence 8/10. Run these controls, existing GetTok harness, strict inherited GetTok typing and changed-file formatting/lint; independently review exact final blobs before expected-head publication. Actual unchanged Native E2E remains required. No product contract, native action, retry, deadline increase, workflow, dependency, funding assertion or acceptance gate is changed.


### Original live Add rejection — final diagnostic qualification

The four-file candidate passed independent exact-source review. Main retains the original logical command even if supplemental funding/Gateway evidence is missing or changes. The Gateway join requires the same source and recovered original command before uniqueness, so earlier same-source probes cannot obscure or substitute for Add; duplicate original-command rows remain unavailable. Capture metadata is checked against the original child team and launch. The finite UI refusal is retained before optional owner reads, and late reads cannot initiate later evidence writes after the existing observation allowance. One submit, original wait budget, all business assertions and the Cancel operation remain unchanged.

The focused file passes 14/14 controls. After the final exact-command correction, strict inherited GetTok E2E typing, four-file lint/formatting and diff checks pass. The complete existing GetTok harness passes **153/153, zero skipped**, in 26.202 seconds on the adopted `5bcd58484681e9d3e5e244501912dfb6099dbe5d` parent plus these changes. One earlier parallel invocation ended with exit 1 and a zero-byte log, without a test receipt; it is not counted as a pass or assigned a guessed cause. The same final harness command completed normally when executed alone. The external successor changes only `.gitignore`; its eight lines and every existing source are preserved. No compiler option, acceptance gate, deadline, dependency or Host authority was relaxed.

Reviewed source blobs: gateway proof `623baf7dd5f57b546ac931d24957c16012b65177`, UI flow `c1755f76585a02869a1bdf27b18588c879baa097`, live scenario `0b22e1827d7190be8a6e8248f5e4025e73c88af0`, focused controls `6a7e02aad0011e35e2ed52bcb6251b0ed9bc5bd1`. The formatted patch is larger than the initial estimate because it includes explicit existing-schema/SQLite/WAL/hash validation and concrete finite failure controls. It still uses only the four existing paths, with no telemetry framework or product change. This qualifies the diagnostic correction only. The original Native live Add and the later joined financial/Stop journey remain unqualified until actual execution.

### Managed project-child composition — temporary reproduction pre-edit

The same actual Native refusal justifies one isolated diagnostic variation of existing `test/features/agent-backend/hostManagedLiveRoster.test.ts`, original blob `1e388576b63c834dee76529806722c08cec6b89c`, on the current 5bcd source (Host production unchanged from the built integrated source). The direct managed-live control has no logical project parent; the separate project-readiness control uses synthetic capture without Gateway/V1 composition. Source review does not establish a simple provider, child namespace, inherited backend or post-Cancel revision defect. No production fix is authorized by that uncertainty.

Create only temporary sibling `hostManagedLiveRoster.perProject.repro.test.ts`, retaining the existing admitted controlled-session case and actual Host/Gateway/registry owners. Use ordinary registry-create, project-prepare and returned original child roster/launch receipts, then one logical managed Add. Never seed live Team/Runtime state or successful usage rows. Require both original peers, exact logical funding/child capture and controlled readiness, preserving the existing 180-second test and 30-second disposal bounds. This first variation isolates project composition; it does not add Cancel or native-binary qualification. Expected total 650–780 lines, mostly copied fixture, at most 180 new lines; stop and report if more than 800 lines or another fixture layer is required. Complexity 5/10, reliability 8/10, diagnostic confidence 7/10.

Run the single named case through installed Vitest with one worker and no file parallelism. No installs, native executable, model network request, product edits or workflow changes. Retain a finite outcome and original identities in scratch, require confirmed Host disposal before deleting only the fixture-owned directory, and keep an unconfirmed-cleanup directory for inspection. The temporary source is not staged or published; remove it after review unless an observed reproduction supports a separately recorded minimal permanent control. This control cannot substitute for actual Native E2E.


### Parallel source-gate correction — integrated publication checkpoint

Before publication the remote advanced to `bc1554bc7e5fbe3dc6eb6ea5c5d5a9d15ce793fc`. Preserve its five paths and its 14-line ledger append, then append this continuation's retained history. The four reviewed GetTok blobs are unchanged. Independent dependency review confirms the moved 123-line structural-history block is identical apart from its relative type import, authority re-exports preserve the original API and memo custody, and no application-module cycle is added. The duplicate IPC import and declaration file introduce no runtime behavior change.

The unchanged source-size guard now passes: **5,849 production files, 139 frozen exceptions, 800-line limit**. Current Host rebuild attempts terminate with SIGKILL and no compiler diagnostic; one measured direct compiler attempt reports signal 9 after 13.569 seconds with peak child RSS 647,832 KiB. The cause is not assumed and no current-source build PASS is claimed. Reduced-memory execution and normal published CI remain in progress. The 153-test/typing/lint receipts above qualify the four reviewed diagnostics on the stated predecessor; this exact integrated source still requires its remaining build, whole Desktop E2E typing and Native gates. The temporary project reproduction must wait for a matching completed Host build before execution. No gate or compiler option is waived to publish this bounded reviewable fix.


### Gateway diagnostic scope identity — pre-edit correction

The temporary real-registry control's static review exposed a concrete diagnostic-only mismatch in published `3840bf1372f20effa0d93a17396df052b301632c`. `DesktopBackendFeature.listBindings` publishes `teamResourceRef = crossTeamTeamResourceRef(ownerFingerprint, scope)`, an opaque navigation hash; Gateway capture stores native `teamId`. Comparing those two namespaces directly makes genuine capture metadata unavailable. The Main intent and early UI refusal remain correct. `parseHostTeamRunId` contains handle/launch/roster, not native teamId, so it cannot supply a guessed replacement.

Correct only existing `gatewayDraftProof.mts` and its focused LiveMembership controls. Keep exact original source/command/owner/local-context/payload, current opaque catalog identities, execution handle and original launch comparisons. Remove the unsupported raw team-ID equality and explicitly label the recorded capture's independent join as handle/launch only; it is not complete native binding or execution qualification. No new Host read, hidden decoding, weakened business assertion or substituted identity. The control must use the real exported `crossTeamTeamResourceRef` producer with a full scope to show that public reference and native team ID differ; retain foreign-handle/launch, owner drift, ambiguity, hash and privacy refusals. Expected source delta under 10 lines and control delta under 40 lines; complexity 2/10, reliability 9/10, confidence 9/10. Require focused controls and independent exact-source review, then publish this small correction atop the latest preserved head. Full Native acceptance remains open.


### Temporary composition control — direct current-source execution

The Host compiler still terminates with signal 9 and no compiler error, including measured attempts with peak child RSS 180,496 KiB and 327,492 KiB. This does not establish an out-of-memory cause, and repeated rebuild attempts are stopped. No current compiled Host or packaged qualification is claimed.

For the already approved temporary diagnostic control only, replace its 15 direct Host `dist` import prefixes with the corresponding current `src` paths, preserving `.js` specifiers for the existing Vitest TypeScript resolver. Eight runtime imports select the actual current fingerprint/configuration/readiness/store/TeamHost/probe/identity/context owners; seven imports are type-only. Their recursive Host imports stay in source, with no Host self-package import. The unchanged Main public contract helpers remain the same as the built predecessor. The existing fixture contributes only its self-contained controlled Session and success helper; its unused dist goalHost factory is never called. No config, alias layer, product file, compiler flag or native selector changes. This permits a bounded current-source composition diagnosis through the existing test transformer, while the full Host build and actual Native/packaged acceptance remain separate open gates. Keep the same single temporary file, original timeouts, exact-owner effects and verified cleanup; no additional supported scenario or test fallback is introduced.


### Gateway diagnostic scope identity — qualification

Using the actual opaque-reference producer, the new fixture fails against the previous comparison (13/14 controls pass, genuine captured metadata is unavailable). The correction passes 14/14 focused controls and the complete **153/153 GetTok harness, zero skipped**, in 24.765 seconds. Changed-file lint, formatting and diff checks pass; independent review approves gateway blob `2a99d9beba2f448f792550a7b301048415aae37e` and control blob `09af15c811696ee353bd1537e278cb25a52316d4`. The source delta is one unsupported comparison removed and one explicit limited-join field added; total source/control delta is 23 insertions and four deletions.

Current whole Desktop and subsequent scoped typecheck invocations terminate with signal 9 and no diagnostic, like the current Host build. They remain unqualified, and earlier typing receipts are not transferred to these interrupted executions. No further local compiler retry is used to infer a pass. The normal CI/native lanes on published source remain required. The already approved single current-source composition control is executing separately through Vitest; its outcome is not yet recorded here.


### Temporary composition control — incomplete execution receipt

The single approved current-source Vitest attempt on tracked `3840bf1372f20effa0d93a17396df052b301632c`, Node 24.24.0, prints only `RUN v3.2.6` and then receives signal 9 (exit 137) during collection. It produces no fixture, admission, capture, readiness or cleanup receipt. This is INCOMPLETE, not a reproduced product refusal or a current-source composition PASS. The cause of termination is not established. The bounded post-check finds no fixture-owned directory or matching Vitest/tinypool process and confirms all ten recorded source/control hashes unchanged; absence does not promote unobserved custody cleanup to PASS. No retry is made.

The 691-line temporary source (Git blob `4162be48cfc144f01ca3c6d056e208a21d4b440d`, SHA-256 `6a0e16318f21b3cc883dbf89178d4f00f54396629437c2c4908c782d7f9add9f`) and its before/after/log receipts are retained outside the repository for diagnosis. Only that untracked temporary file is removed from the active worktree; no unexecuted reproduction is published. Before the diagnostic identity correction is published, preserve the parallel documentation/archive commits through `987a8bc2319cf99cbfb92d3b89eb5d059919103c`; none overlaps its two source paths or this ledger.


### Native roster settlement identity — demonstrated cutover defect / pre-edit

Stage 1 M16/M18, P5/P8; candidate `1e6f45719845dc2bc4edfb69ea3d56b052ac0211`, main `314f7affc9eb0c9feaac419c3896e103b11969c3`. A bounded independent source trace finds the same namespace error in the production uncontinued-capture settlement: `HostGatewayRosterSettlement.ts` compares native logical/captured team IDs with opaque `teamResourceRef`, then searches the execution binding by that invalid equality. The public catalog producer is the actual `crossTeamTeamResourceRef(owner, fullScope)` function. Existing controls use raw native IDs as public references, masking the mismatch. This prevents disposal of the original never-continued Gateway preparation after a proven Host rejection; it is a critical cutover custody defect, not established as the cause of the original Add refusal.

First add one regression to the existing settlement test using real opaque references from the actual producer, preserving the original command, owner, request digest, model route and runtime binding. Execute only this targeted control through the existing Vitest runner; record RED or INCOMPLETE honestly. For the correction, retain exact owner/context/logical-family/native-team verification through an existing Main-only source owner, not by dropping checks or decoding the opaque reference. Prefer a narrow helper on the existing original Host-operation capability if no qualified private accessor already exists. Require a unique execution binding; foreign owner/team/command, changed currentness, ambiguous child and a published concurrent generation must retain custody. Keep the current metadata store as the sole settlement writer.

Expected bounded delta: at most 110 production lines and 120 test/fixture lines across the current owners, with no new framework, renderer API or store; complexity 4/10, reliability 9/10, confidence in the demonstrated mismatch 10/10. Complete the owner-seam plan and independent review before production editing. The source-size cap remains 800 lines. Current Host build and real Native acceptance remain required; a control of disposal is not successful Add or native Stop.


### Native roster settlement identity — reviewed bounded source result

Production correction: original native team identity is checked by the existing Main-only original-operation capability against the exact context, handle, private owner and complete scope-derived opaque reference; captured reads recheck currentness before and after. Settlement requires one qualified execution in the original logical family. Original command/digest/revision/provider and captured-generation/disposal-CAS arguments remain intact. No Host request or reconciliation operation is introduced. Author self-check plus independent acceptance and root reviews cover production blobs `244dcd275c3f1ded6da5efe89acaab0c01165117`, `07e29a1f696aab41692a260475ef55c7ceefa14c`, and `4214fda2961e3d7c7439ff6adabbebaf06dcf737`.

The single canonical Vitest baseline invocation receives signal 9, exit 137 during collection, before assertions; it is INCOMPLETE, not RED. No canonical retry is used. A separate scratch controlled-port execution loads the exact source bodies with Node built-in type stripping and actual identity/parser/provider/run-ID helpers; unrelated ports throw and the disposal writer is an argument recorder. **19/19 controls PASS**, including original-source opaque refusal versus corrected direct and project-child joins, both captured-association states, full-scope/private-owner/context changes, ambiguous native children, foreign command/digest/native team, newer captured generation and currentness revocation. The foreign native-team input changes both capture and binding consistently, so parser consistency alone cannot satisfy that negative. This qualifies those source decisions only; it is not canonical module resolution, the store writer, whole typing, current Host build, native allocation or Stop. Compact result SHA-256 `90684160dc80d59b32770a535adb6ad71d0d68c4db1f81b11e9f895df1e48089`.

The existing settlement test now has 23 cases (13 added), uses the actual opaque producer and retains the original project and generation cases. Its final blob is `6982b3f92e5c042a6cfee76c442373feb468dd37`. The one other explicit CapturedHostReadScope test double, BudgetStop, gains a five-line throwing unused native-match capability (`f99c1fb12f53a5e70110ded1ff217914ca09831f`), preserving the required production contract. Fixture blob `bab301954145a5a7a9157883e1b331cd37e8fd71` differs from independently reviewed `fb8efaf505d165c42aa3721111d11dd7bef237ad` only by moving one import into sorted position. Six-file fast lint, applicable formatting and diff checks pass. The targeted test/fixture delta exceeds the initial 120-line estimate because all original scope dimensions, ownership/currentness refusals and the required second test-double consumer are covered; the duplicate positive was removed, and no new scenario or framework is added.

### Ancestor Native run — version-fixture result

Run `48826879328`, job `150130403521`, on ancestor `3eab338b903b6bdd3c8777f5c4ff50b423992b58` finishes before the Native journey: the build-step harness reports 151 tests, 142 PASS and nine version-fixture failures, zero skipped. Its manifest/selected-version mismatches are the already integrated `d7ab7b7` correction; current 153-test receipts remain distinct. No new native Add/financial/Stop result was produced. Native runs `48847518775` on `1e6f457` and `48854412260` on `51636b1` were later cancelled by normal branch successors before any job steps; both have zero artifacts and provide no Native qualification. No rerun or manual dispatch occurred.


### Parallel P1 integration — preserved scope

Before this settlement publication, adopt the external commits through `4a13359a797d073a316c35d050c691b103e7fcdf` without rewriting history. The independent `51636b1` change directly repairs the reported successful save-only Create → detach → interrupted edit path: the explicitly selected Host saved roster supplies the exact route provenance, and binding plus actual stored source are updated atomically. Its four new transaction cases cover process/document interruption and older authored provenance. The broader unpublished local creation-association candidate is archived outside the worktree and is not part of this change; no duplicate schema, store, source-origin port or lifecycle wrapper is introduced.

Two concrete boundaries remain under narrow review: interrupted original creation before the first `markSaved`, and promotion of a receipt already pinned to a different Host selection. Neither is called fixed by the later-detach controls. The immediate follow-up plan for the latter is an existing-owner guard in the reconciler and unbind transaction, plus focused cases in the existing transaction fixture; expected production delta at most 40 lines, complexity 3/10, reliability 9/10, confidence 9/10. Preserve authored-name → explicit Host promotion, but never overwrite a different recorded Host owner in a binding, source or retained rollback. No permission, funding or retirement gate is relaxed.

The six reviewed settlement source/control blobs above are byte-identical after the fast-forward. Their 19 controlled-source receipts and lint/format review remain bounded as stated; canonical current-source build, test and actual Native/financial/Stop qualification still belong to the normal published CI lanes.

### J19 PRE — retain fresh canonical storage checks at existing authority boundaries

Stage 1 §0, existing M15/M17 source and writer ownership. Candidate is `ef549befafa6a14efa824141cde9aeada8529edd`; relevant main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`. `InstalledRuntimeSourceAuthority` checks the actual acquired root before and after every source observation, including failed installation. The current writer lease and the existing runtime-source/command-store realpath helper instead reuse canonical-path observations for 250 ms. A controlled filesystem-resolution probe on the unchanged helper, with a fixed monotonic clock and no physical path manipulation, returned its first canonical result after the mocked resolver changed. This is stale authority evidence, not a native exploit or a qualified product result.

Remove only those two cached observations in `ProfileWriterLease.ts` and `recentRealpath.ts`; retain the existing helper export, root/inode checks, acquired-lease provenance, lock protocol, consumers and failure policy. Extend the existing `profile-writer.test.ts` and `recent-realpath.test.ts` with controlled resolver change/error checks at ordinary current-read, acquired-authority and release boundaries. Failure must preserve the original lock and ordinary unchanged-root behavior. Estimated delta: about 27 production lines removed and 60–90 test lines added; complexity 2/10, reliability 9/10, confidence 8/10. Require focused controls, Host build/types, source-size/lint and independent diff review. This restores an existing per-access invariant; no new authority, API, platform or Stage 2 scope is introduced. Current native/full qualification remains separate.

### J20 PRE — retain exact funding ownership across interrupted Host save

Stage 1 §0, existing M01/M08/M16/M18 saved-team and recovery behavior, candidate `ef549befafa6a14efa824141cde9aeada8529edd`, main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Inherited [P1 review](https://github.com/777genius/agent-teams-ai/pull/1372#discussion_r4883295063) remains reachable: `createConfiguredTeamOperation` publishes through `team.registry.create`, but the Gateway integration records no durable link before dispatch. Renderer-owned `markSaved` happens later. If the process exits between those operations, the original plain-name draft receipt selects legacy saved-roster recovery, which can retire funding belonging to the already published Host team. Neither a matching display name nor an uncertain Host response establishes abandonment.

Use the existing usage-source receipt as the owner of an optional exact Host-create marker: original owner/context/command/payload plus binding timestamp, captured atomically before dispatch for selected managed sources. Keep the existing store, lock and size limits; do not create a second queue or turn save-only creation into a runtime/usage record. Extend the existing saved-model recovery reader to look up the original creation and use its published logical handle. Adopt that verified selection into the existing source/binding and clear its marker only after successful reconciliation. Null, held or unavailable original outcomes retain custody; definitive non-dispatch may clear only the marker installed by that call. Unsubmitted/cancelled drafts without a create marker keep their existing cleanup. Source-only and retained-previous-source recovery must use the same evidence.

The bounded change touches the existing Gateway domain/store/service/facade, managed-draft recovery and app-shell Host operation/ownership composition, with a small helper in each owning layer if needed to retain file-size limits. Estimate 250–350 production and 200–300 regression lines; complexity 5/10, reliability 8/10, confidence 8/10. Verify interrupted publish before renderer acknowledgement, cold recovery without reselection, exact owner/context/command/model and receipt mismatches, definitive refusal, normal cancelled-draft cleanup and storage write failure before dispatch. Run the existing Gateway and Host-operation cohorts, types/lint/source limits and independent review. Native joined funding E2E and current full CI remain required; no cross-repository server change, new funding authority or Stage 2 feature is included.

Independent review of the first draft identified an encoding regression: the same valid 134,654-byte creation payload repeated across 33 selected source markers exceeds the unchanged 4 MiB store limit. Deduplicate only those identical payload bytes inside the existing JSON store codec, retain exact validated references on decoding and emit no unused payload entries. This is one store publication with the existing source receipts, not a new work queue or authority. Add a capacity/readback control and malformed-reference refusal; retain the original byte limit and abort before Host dispatch if publication fails. The formatted first draft is +452/-44 production and 309 test lines across 17 paths; the increase covers original replay, source-only/replacement recovery and definite non-dispatch proof. The codec correction remains bounded to the existing store and nearest tests.

### J16 verification correction PRE — preserve established status-recovery events

The first local execution of the previously published `57ea6e6b` controls, on the current `ef549bef` source plus J19, reports two incorrect new assertions: canonical and legacy-status repair return the established `status_evaluated` and `would_nudge` events, while the new expectations require an empty array. The original main `314f7aff` and current nonempty repair both use `updateMetricsMember`/`appendMetricEvents`; the J16 production change only adds the empty-source early return. Preserve that existing recovery and event-history behavior. Change only the affected expectations in `test/features/member-work-sync/main/JsonMemberWorkSyncStore.test.ts` to assert the exact generated event payloads and the original legacy event, then verify a repeated read preserves the same event identities without duplication. No production change, relaxed assertion or new event policy. Estimated ten test lines; complexity 1/10, reliability 9/10, confidence 9/10. Run the complete single-file cohort with one bounded worker. The interrupted two-file run ended with signal 9 while loading its second file and is not a completed cohort or native PASS.

### J19 and J16 local qualification — 11 December continuation

The canonical task-change-ledger build passes. The Host build with unchanged `tsconfig.json` and pinned TypeScript 7.0.2 passes with the compiler's `--singleThreaded` scheduling option, `GOMAXPROCS=1`, `GOMEMLIMIT=256MiB`: exit 0, 24.277 seconds. All checking and declaration emission remain enabled. Earlier ordinary/reduced-memory attempts ended with signal 9 and no TypeScript diagnostic; they remain failed executions, not product failures or passes. The successful run emitted this checkout's Host, with no shared sibling build output.

J19's complete existing writer/realpath test files pass **19/19, zero skipped**, including the real child-process crash/reacquisition case; the realpath test retains its original compiled-consumer import. Four-file fast ESLint, formatting and diff checks pass; independent source review confirms only removal of stale canonical observations. Current native deadlines and full CI remain required.

The corrected J16 JSON store file passes **64/64, zero skipped**, exit 0 in 6.81 seconds, using one Vitest forks worker and a 512 MiB Node heap. The test-only delta is +13/-1; exact recovery event fields, separate stable IDs, unchanged legacy event and no duplicate event on reread are checked. No product event behavior changed. The separate stopped-import file and actual History/Schedules qualification remain open.

### J20 interrupted save — reviewed implementation and focused qualification

The production-composition control with pre-dispatch retention disabled is RED: the real Host registry has published the team, but cold Gateway cleanup removes its binding. The final implementation retains the exact existing source marker before dispatch, recovers the original published logical handle, and adopts that owner into the source and binding before clearing the marker. Uncertain original outcomes preserve custody. Genuine unsubmitted drafts retain normal cleanup. A later replacement A → B → Cancel restores A with its new binding timestamp; replay validates the original published creation without recapturing stale funding.

Independent review found and corrected two product defects in the first draft: a failed recovery lookup could replace the original dispatch outcome, and repeated payload copies exceeded the unchanged 4 MiB store cap. `HostTeamOperations` now preserves the original create error when lookup fails. The existing JSON codec stores each identical payload once, validates its digest reference, reconstructs the original receipt exactly, and uses the same serializer for publication verification. No new queue, registry, store or ownership authority is introduced.

Final targeted results are **12/12** production-composition controls, **12/12** existing Host draft-transaction controls and **19/19** existing JSON store controls: **43 PASS, zero skipped** in those three completed suites. The final 12-case run takes 19.53 seconds and supersedes an earlier replay assertion that could be masked by a successful lookup. Both healthy repeats now use the actual create implementation and explicitly require no recovery lookup. Tests cover interrupted publication, original-operation mismatch/uncertainty, definitive non-dispatch, normal cancellation, source-only recovery, replacement/cancel/replay, failed marker publication, shared-payload capacity and malformed encoding. The optional broader draft-recovery run ended with signal 9 during collection; it is not a completed result.

Independent final source and corrected-test review is APPROVED. The 17 production-file aggregate is `b254503b9d54fc5b44a84c0f8ccedbb4bc35e1d4abd4b9a7f57ef2bd71dc3538` (SHA-256 of sorted `path<TAB>sha256(file)<LF>` rows); corrected owning-test Git blob is `692c3f476498f5dd0f194ad2b1dfc1a2977d4409`. Final J20 size is +527/-48 production and +492 test lines across 17 production and two test paths. The increase from PRE covers the demonstrated error-outcome and encoding defects plus the existing lifecycle boundaries. The two focused production helpers are 98 and 139 lines; `HostGatewayRuntime.ts` remains 798 lines. Fast ESLint and formatting pass, including the corrected replay assertions. The unchanged source-size gate passes 5,851 production files, 139 frozen exceptions, the original 800-line cap, and no new exception.

The retained-option TypeScript graph rooted at all 20 changed Desktop production/test entrypoints plus existing ambient declarations passes with pinned TypeScript 7.0.2, `--singleThreaded --checkers 1`, `GOMAXPROCS=1`, `GOMEMLIMIT=256MiB`; no type-check option is relaxed. A full canonical Main graph attempt instead ended with signal 9 and no compiler diagnostic, so full typing remains unqualified locally. The separate stopped-import test ended before a test verdict with Tinypool `ERR_IPC_CHANNEL_CLOSED`; its cause is not inferred. These scoped results do not replace current full CI or genuine Desktop/native acceptance.

The two changed J19 test entrypoints also pass with the complete inherited Host test compiler options. The full Host test graph attempt ended with signal 9 and no diagnostic; the scoped result does not qualify that full graph.

The complete Desktop-E2E compiler graph likewise ended with signal 9 without a TypeScript diagnostic. Its current full CI gate remains required; no compiler failure is rewritten as PASS.

### J20 integration with the parallel saved-provenance correction

Before publication, remote `51636b148172bfee05272ad1b17f474635c40933` adds the complementary ordinary saved-roster provenance correction. Preserve its entire 16-case transaction test (blob `b2bd8c8a0d419fa77c958044bc207cb6445f76c1`) and all behavior. Resolve only the three overlapping application files: the shared read/model port carries both exact pending creation and explicit saved owner; reconciliation both adopts proven saved ownership and clears its resolved marker; detach staging changes the in-mutation stored source only after the exact saved managed route and OpenCode provider match. The automatically merged ownership reader retains both original-create lookup and explicitly requested owner evidence. No catalog-name inference is added.

Independent review of the actual integrated files is APPROVED. After executor recovery, the unchanged new creation suite passes **12/12** in 19.15 seconds and the complete external transaction suite passes **16/16** in 42.04 seconds, both exit 0 with zero skipped. These 28 controls use one CPU, one forks worker and a 384 MiB Node heap; assertions, deadlines and repository configuration are unchanged. The interrupted IPC/threads attempts before recovery are not qualified. Integrated five-file fast lint/formatting and diff checks pass. Strict retained-option typing rooted at all 20 changed Desktop entries plus the complete external transaction test also passes. The reviewed 17-file integrated production aggregate is `3447dc9321dcc3826c4e4eca7b43365d9038950d5a5f865393128ffc4a2458e5` using the same sorted manifest encoding above. The original JSON-store cohort remains tied to its unchanged reviewed store implementation.

The later archive-only successors `4a13359` and `f73a92f`, and external GetTok harness successor `ca111fc`, are preserved separately; none changes these reviewed production/test blobs. The actual local History attempt stops before app startup because the disposable D-Bus daemon cannot open its socket (`Operation not permitted`). The same private-bus readiness check after executor recovery confirms this environment restriction. No History/Native PASS is claimed, no selector or deadline is changed, and current genuine CI acceptance remains required.

### J20 published-source verification

On published `e970c127488aff8c2085b75a1be4263cc083fa3f`, tree `91bb16924507e01bcabd0cb50fe43aaccdd05b19`, the canonical settlement suite passes **23/23** (16.27 s), saved-creation suite **12/12** (25.48 s), and complete external draft-transaction suite **16/16** (60.29 s): **51/51 PASS, zero skipped**, exit 0 throughout. This includes the external `529e615` captured-reader/fixture dependency, not just the earlier integration. Each file runs separately on CPU 0 with one forks worker, 384 MiB Node heap, unchanged configuration/assertions/deadlines. HEAD/tree are identical and the worktree is clean before and after. Independent reviews approve the exact `529e615` private-native/opaque-public join and disposal custody. Genuine Native acceptance remains open.

### J21 PRE — restore the prompt bound and source-size gate after readiness edits

Stage 1 §0, existing M01/M08 launch validation and mandatory source gate. Main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`; current source is `e970c127`. Compared with `1e6f457`, `887b759` changes two `initialPrompt` string maxima from 100,000 to 170,000 while editing millisecond budgets. They are string limits, unrelated to readiness duration. Its added TeamHost comment also changes that file from 800 to 801 physical lines; the unchanged current source-size guard fails exactly this file.

Restore only the two original string bounds in `executeTeamLaunch.ts` and `initialRuntimeModelAdmission.ts`, and remove the redundant added comment from `TeamHost.ts`. This is three changed source lines; no exception, timing-code change, new abstraction or compatibility policy. Keep the unresolved readiness/observer-budget review separate. Complexity 1/10, reliability 10/10, confidence 10/10. Verify the exact diff against the original limits, independent review, the unchanged source gate, and the canonical Host build with bounded compiler scheduling. No new mirrored test or expanded cohort is needed for this restoration.

J21 qualification: independent exact-diff review APPROVED; both prompt files return to their original pre-887 blobs, and TeamHost changes only from 801 to 800 lines. The canonical full Host build on `e970c127` plus these three corrections passes with pinned TypeScript 7.0.2 and unchanged checking/emission, using CPU 0, `GOMAXPROCS=1`, `GOMEMLIMIT=256MiB`, `--singleThreaded --checkers 1`. The unchanged source-size guard passes **5,851 production files, 139 frozen exceptions, 800-line cap**; diff checks pass. This supersedes the local source-size failure for these exact sources. Readiness/product/harness deadline review and actual current Native/full qualification remain open.


### Readiness successor — preserve existing input and source limits

Stage 1 M16/M18, P0/P5/P8; current parent `529e615db2539d71ee9b72d8755304b6a92be60f`, unchanged main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Independent review of integrated `887b759` proves two accidental string-schema changes: `executeTeamLaunch.ts` and `initialRuntimeModelAdmission.ts` widened `initialPrompt.max` from 100,000 to 170,000 characters although Main ingress, `TeamLaunchOwner.start` and persisted-record validation still enforce 100,000. This is unrelated to the intended millisecond budget; oversized input can now reach preparation before its original owner rejects it. Restore only those two string maxima and add 100,000/100,001 boundary controls in the two existing Host test files, preserving native-open/callback and persisted-byte assertions and the independent 256 KiB aggregate limit.

The new redundant TeamHost comment also makes that existing production file 801 physical lines against the unchanged 800-line policy. Remove only that comment; do not change the policy or exception baseline. Expected production delta: two one-line restorations and one comment removal; tests approximately 35–50 added lines. Complexity 2/10, reliability 9/10, confidence 10/10. The distinct 170,000 ms readiness budget remains below current 180,000 ms Main/probe ceilings and retains the existing shrinking cutoff. The external `ca111fc2` already aligns the actual submitted Add observer at 200,000 ms, preserving immediate finite refusal and one submit. No duplicate timeout/harness change is planned here. Canonical current Host build and actual Native qualification remain required.


### Saved creation integration — exact pending owner before detach

Adopt external `e970c127488aff8c2085b75a1be4263cc083fa3f`, including its original-create receipt in the existing usage source, private registry lookup and shared bounded payload serialization. Preserve both ledger histories and the independently reviewed eight foreign-Host transaction controls; the only three-way conflict is the reconciler import list, resolved by keeping both imports. The original pending-creation design from this continuation remains archived, not merged.

Independent source review identifies one concrete reachable gap in the integrated owner guard: before first markSaved, binding/source selections are authored names and only `source.hostCreation` identifies original Host A. Direct detach bypasses saved-model lookup, so an explicit B can mutate the pending draft before the existing reader rejects A/B. An expected receipt without a draft owner can also reach the final direct-removal branch. Qualify only marker-bearing attempts through the existing saved-model reader inside the existing configuration fence, then compare explicit retained owners with the resolved target (`saved.ownershipSelection ?? ownershipSelection`) and recheck the exact binding/draft/source-marker witness in the mutation. Missing/unpublished or changed proof holds custody. No new store, schema, command or permission is added.

Extend only the existing saved-creation controls to cover original A before markSaved, foreign B detach/removal, unchanged store/credentials on refusal, and legitimate original-owner recovery. The necessary integration delta may add 55–65 production lines beyond the prior 31-line guard to cover all already reachable unbind branches with one reader call; complexity 4/10, reliability 9/10, confidence 9/10. Existing ordinary authored/legacy paths remain unchanged. This remains Stage 1 M16/M18, P5/P8, against unchanged main `314f7affc9eb0c9feaac419c3896e103b11969c3`.

Before this integration, actual canonical tests on `529e615` plus the reviewed guard/prompt corrections passed 58/58 across the complete transaction (24), settlement (23) and BudgetStop (11) files, zero skipped. Both new Host prompt-boundary controls passed (2/2). Normal Host build passed on that source and again after adopting `e970`; the full workspace typecheck was interrupted at the root Desktop compiler with signal 9/exit 137 and no TypeScript diagnostic. No cause or whole-workspace PASS is inferred. The changed integrated Gateway paths are being qualified again; older passes are not substituted for their result.


### Current Host test typing — observed existing history control failure

The normal Host `tsconfig.test.json` check on `e970c127` plus the reviewed prompt correction completes with two actual TS2339 diagnostics in existing `tests/runtime-source-history-memo.test.ts`, lines 64 and 66: the test fixture infers its empty `memo` as `{}` before reading the production memo's optional `.value`. Unlike the interrupted whole Desktop check, this is a diagnosed gate failure. In the existing history control only, type the empty memo fixture with the actual exported `RuntimeSourceHistoryMemo` contract; preserve the assertion and production contract, without `any` or relaxed compiler flags. Expected 2–8 test lines, complexity 1/10, reliability 9/10, confidence 9/10. Require the unchanged Host test typecheck and the existing affected test on the current build. This is Stage 1 existing history/qualification scope, not a new runtime change.

### Verified owner follow-up on the integrated `a52737a` source

External `a52737ade2ce16ee32df8d3351b12c3c60dca273` already published the identical three prompt/source-limit restorations; this continuation preserves that commit and adds only its two reviewed boundary controls. The normal Host build after `e970` includes those same source bytes. Both prompt boundary controls passed (2/2), and the memo-only fixture correction passes the unchanged Host test typecheck plus all three existing history-memo tests. These are scoped results, not a whole-Desktop or Native verdict.

The integrated original-owner repair changes two production files (+98/-14 including the earlier explicit-Host guard). Frozen blobs: reconciler `8e8c8257842be3a7c56ea3e8376e1bde9066a8dc`, unbind `f93166c3afa6b48779bbb37084faf2ecf0271a81`, saved-creation controls `74c5d5d840a596fc87d1ff9fb0832e251ee40fe6`, transaction controls `a89fb195f69cd43c2151468a1a33deae84c2755c`. Independent review APPROVED these exact blobs. The current canonical four-file batch passes **77/77, zero skipped**: saved creation 19, draft transaction 24, original-capture settlement 23, BudgetStop 11; 92.35 seconds, exit 0, identical source/test hashes before and after. Ordinary original-owner detach/Cancel and retained-source recovery remain exercised alongside foreign-owner, unpublished-original and changed-witness refusals.

Fast lint passes all seven changed code/test files; the four changed Gateway files and memo fixture pass formatting. The unchanged source-size guard passes **5,851 files / 139 frozen exceptions / 800-line cap**, and `git diff --check` passes. A broader optional whole-file formatting check also reported the two Host boundary-test files; both unmodified HEAD versions already fail that check, and applying its full output would rewrite thousands of unrelated lines. No such rewrite or formatter-policy change is included.

The full Desktop compiler remains **INCOMPLETE**: the normal command and one resource-bounded attempt with unchanged checking (`GOMAXPROCS=1`, `GOMEMLIMIT=256MiB`, `--singleThreaded --checkers 1`) receive signal 9 before a TypeScript diagnostic; later project checks were not reached. No cause or success is inferred. The unchanged full Host Node cohort is running with source/dist frozen; it has exposed existing Goal Restore/Restart failures. One exact Restore control was independently reproduced (1 selected / 1 failed): Restore succeeds, but subsequent `goal_propose` returns `evidence-unavailable` instead of finalizing. Its log SHA-256 is `47443b18ddd0e4958c774673929939e8ed56c89c305f2a36e3eb0991f352b177`. Diagnosis remains separate from the verified Gateway repair.

Current Windows run [48860661312](https://github.com/777genius/agent-teams-ai/actions/runs/48860661312/job/150250390250) on `a52737a` fails during original broker build before Host selection; the subsequent missing Host root is a consequence, not evidence for a path/wait repair. Original artifact `16563220971`, SHA-256 `53361fc7e9560c13188bbf75b73fa4717db820e19951b907c619551b5e934552`, lacks the CMake child diagnostic, so no compiler/product fix is inferred. Current Native run `48860662007` and source CI `48860661847` were queued at 19:59 UTC. Required current source/merge-tree qualification and actual Native completion remain open; no checks, permissions, assertions or timing gates are relaxed.

### J22 PRE — attribute the native connected count to its actual filtered publication

Stage 1 §0, existing provider-management/count parity and P8. Main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`; current source is `a52737ade2ce16ee32df8d3351b12c3c60dca273`. Original Linux Diagnostics run `48786480742`, job `149988063153`, executed `5bb25e5636f8d0c1efc803a9ea73eb0e001afe8d`. Its artifact `16525361041` was downloaded and verified against SHA-256 `c5d42564491519ba910bb13412a86a7ac87e290c49099440082883dff2581908`. The actual first all-summary page completed at `1796994935108`, page two at `1796994940367`, and the filtered connected page at `1796994943657`; the final visible header reports four connected external providers. The original oracle failed because it requires the count transition before page two. The old CLI fixture deliberately delays filtered/page-two responses by 3/9 seconds; the native `/provider` endpoint has no filter/cursor selector and uniformly delays these snapshots by three seconds. Thus the old fixture's scheduling premise no longer holds. The observed final count alone does not qualify the failed run.

Change only the existing `scripts/e2e/opencode-diagnostics/catalog.mjs`, its test file and README. Replace the page-two timing exclusion with a direct passive observation of the existing count publication and first-page cache. Resolve one already loaded same-origin Script resource for the exact cache module from the current main frame, preserving its complete URL/query; refuse absent or ambiguous instances. Import that observed module, then synchronously sample the visible Providers count and its loader, the existing global cache/count/read-token getters and renderer time. Never publish, reset, invalidate or request provider data through this observer. Require a visible non-four count before the actual filtered completion, then visible settled four with `summary-connected`, the exact filtered DTO `fetchedAt`, unchanged runtime revision/read token and no invalidation. The actual cache must still match the original incomplete first 100 unconnected rows, `authoritative:false` and original `fetchedAt`; a full-directory fallback cannot establish this proof. Bind the filtered five unique connected IDs to the original second-page IDs. Keep complete 105-row/five-model/native-correlation checks, ordinary UI action, uniform fixture responses, scenario order and original 120-second observer/15-second endpoint budgets. The success loop must obtain this proof within its existing budget. This is a causal producer check, not a promise that filtered completion always precedes page two.

Estimated delta: 100–140 harness lines plus 180–240 focused control lines and a short existing README correction; complexity 4/10, reliability 8/10, confidence 9/10. Independent plan review approves this bounded scope. Validate both completion orders and refusal for missing/hidden count, stale or wrong publication/fetchedAt/revision/read-token, invalidation, changed/authoritative/full cache, wrong filtered identities, absent/ambiguous module, and incomplete actual catalog/models. Then qualify the fresh native catalog recipe on the published source. No product code, fixture result injection, scheduling override, timeout increase or retrospective PASS is authorized by this correction.

### J23 PRE — retain closed evidence for the actual Windows compiler-ID exception

Stage 1 §0, existing M01/M15/P8 Windows startup acceptance. On current `a52737ad`, Windows Product run `48860661312`, job `150250390250`, passes dependency installation and Host build but fails before Create with ordinary Host `selection-failed / broker-build`. Artifact `16563220971` matches SHA-256 `53361fc7e9560c13188bbf75b73fa4717db820e19951b907c619551b5e934552`; it contains no compiler cause beyond this category. Earlier Diagnostics run `48786480742` artifact `16526909697` matches `3f57814a6d46d3ef48d4f3514bd425eb9bec4382c6b922463f63d0638aa7d609` and records CMake 4.5.0 / VS18-2026, failed CXX compiler identification, `MSB4018` in task `CL`, and `exceptionKinds:null`. Its old compiler/version observations are not transferred to the current run. The same default staging/build/collector path remains; all captured MSVC/SDK discovery variables are present in that original. Main `314f7aff` did not run this new Host broker staging. No missing build variable, source compiler error or toolchain fix is established.

Extend only the existing final-CXX/MSB4018 diagnostic projection with at most four distinct hashes of bounded qualified exception TYPE headers and at most four distinct unsigned 32-bit HRESULT values explicitly present in standard HRESULT/header syntax. Preserve the existing readable exception-kind allowlist; never infer HRESULT from a type or hash message/stack/path text. New empty arrays mean no matching header/code was observed, while missing or malformed retained fields remain unknown (`null`). A fifth distinct observation sets the existing overflow indicator. These values diagnose an unclassified exception without success claims or repeated guessed allowlist edits. No raw unknown type, message, stack, path or environment value is emitted; only the already read final configure event is examined.

Keep `platform.mjs` within its current 800-line bound (now 788) by adding one small pure `windows-build-exceptions.mjs` helper for projection and strict retained-field validation, plus its existing caller/re-projection hooks. Do not move unrelated code or create a second reader. Expected 50–80 helper lines, about eight caller lines and 80–120 lines in existing `platform.test.mjs`; complexity 3/10, reliability 8/10, confidence 8/10. Validate known/unlisted type headers, explicit HRESULT forms, omission without invention, duplicates/caps, malformed retained values, last-document/CXX isolation, and exclusion of raw private text. Existing source checks and a fresh Windows diagnostic/native outcome remain required. No product code, compiler/generator pin, build environment, workflow or retry/deadline change is included.

### J24 PRE — inspect more paths from the original CodeQL database without changing its gate

Stage 1 §0 and the existing security qualification. Current source is `a52737ad`, main `314f7aff`. Original CodeQL run `48786481025` analyzed `5bb25e5636f8d0c1efc803a9ea73eb0e001afe8d` and reports HIGH `js/insufficient-password-hash` at `management/identity.ts:27`. Its only artifact `16526486214` matches SHA-256 `769d16cbe5160bad2064b99d935011735a4e812da63250f96d9851657728ed6b`; the report is partial (36 flows, 507 locations, one invalid notification and four invalid flows), with no limit reached. The four explicit paths of this grouped finding terminate at a command-ID filename hash, but the annotation also names API/auth key sources whose complete paths are absent. The official CodeQL `database interpret-results` documentation specifies four paths per alert by default. The numeric default does not explain the independent omission counters. Two independent source reviews distinguish actual historical fast secret verifiers from protected KDF-over-SHA, current private observations and nonsensitive filename hashes; broad removal of compatibility is not an established fix for this finding.

Add a bounded diagnostic postprocessing step only to the existing JavaScript/TypeScript CodeQL job, after its original collector/artifact, and give the existing Init its output ID. Use the exact Init `codeql-path` and `codeql-version` and Analyze `db-locations` outputs. Refuse missing/ambiguous/non-JavaScript/invalid paths; do not search for a replacement database or CLI. Invoke only `database interpret-results` over that same already-computed database with no new query arguments, one thread, maximum 24 paths, SARIF 2.1.0, no file contents/snippets/query help, and a separate task-specific runner-temp output. Bound the interpreter to two minutes and captured output; failures report diagnostic unavailable without raw stderr or another analysis. Do not change the original Analyze argv/configuration/SARIF/upload/result, required checks, permissions, job budget, alert severity or rule selection.

Run the unchanged existing location-only collector in a child with its own task temporary directory and the exact new SARIF path, preserving the original JSON and its exclusive-create semantics. Keep all existing privacy/source/cap checks (64 MiB input, 512 flows, 1,024 threads, 4,096 locations, 1 MiB report). Retain only the second location JSON plus closed interpretation provenance in a separately named `paths24` artifact; never upload the new raw SARIF/database. Provenance records that this reinterprets existing results, maximum paths 24, CLI version, current source/run/attempt/job, original analysis outcome and original projection status/omissions. The original partial result remains partial even if the new interpreter omits earlier analysis notifications. Maximum 24 is a diagnostic limit, not a completeness claim. No legacy proof, KDF preimage or product source changes are included.

Prefer a small workflow-local invocation using Node built-ins and the existing collector, approximately 45–70 added workflow lines, rather than a new orchestration framework or mirrored tests. Complexity 3/10, reliability 8/10, confidence 9/10. Independently review the exact workflow diff, parse YAML/embedded JavaScript and validate the argument/output boundaries; the next ordinary CodeQL run must prove the diagnostic step. Compare resulting findings by rule/primary location and actual source coordinates, not unstable result indices. This does not close HIGH or authorize suppression/dismissal. Official references: https://docs.github.com/en/code-security/reference/code-scanning/codeql/codeql-cli-manual/database-interpret-results and `github/codeql-action@819595899d1cfe1cc8699600736abce75d59edb3` Init/Analyze outputs and interpreter implementation.

J23 validation follow-up PRE: the focused eleven parser/reader controls pass, but changed-file fast ESLint reports four existing `no-regex-spaces` errors in `platform.mjs` at the unchanged CMake event separators and CXX header predicates. Replace only the literal runs of 2/4/6 spaces with the equivalent ` {2}` / ` {4}` / ` {6}` quantifiers. This four-line representation correction preserves exact indentation, all parser predicates and file size. No broad formatting or new test is needed; rerun the same eleven meaningful controls and scoped lint, then independently review the exact equivalence. Complexity 1/10, reliability 10/10, confidence 10/10.


### J22–J24 integrated verification before publication

Adopted external `5aa0a4085522fd884e1c4988fba551c5722554d3` and `579fe0a5d44cbc482a9f1a899ceb24a373254a43` without replacing their changes. The latter has exactly two renderer/task-recovery files and an independent exact-blob source review APPROVED: original payload, backend object, opaque owner, fresh epoch and unique ready connection qualify only a receipt lookup; already-started effects retain custody and are not redispatched. Its source/test blobs are `c7a4a800eb681b0cff6d4c7d4716a8b2ae553871` / `82d3dcbfc2436ee9854c5bd27eaed12b520b85e2`. This review is separate from execution evidence. Main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`.

J22 independent source/test review APPROVED the exact harness, controls and README. Review caught and corrected an intermediate observer error: publication must be retained as soon as the count proof is complete, without waiting for all model catalog responses; final catalog/model qualification remains separate. The regression retains that publication even if a later invalidation occurs while models finish. Five focused controls pass, then the complete unchanged `catalog.test.mjs` entry passes **36/36, zero failed/skipped/cancelled**, exit 0, 18.129 seconds, with actual native-fixture HTTP requests. Command: `taskset -c 0 node --test --test-concurrency=1 scripts/e2e/opencode-diagnostics/catalog.test.mjs`. Frozen blobs: harness `d6040463ccb4aa8606deaf4102a3ed11a785d1c4`, tests `97b2c31dd870487cf0eb5b3b5439836610b887a3`, README `1332a480e67f5f40ed51319c1653b653f38a2c98`. The first pnpm invocation initiated dependency installation and was killed before tests; it is not counted. The actual Electron/native catalog still requires a fresh ordinary CI run; the old Linux failure is unchanged.

J23 has two independent source reviews APPROVED, including the four exactly equivalent indentation quantifiers. The four new negative/positive controls fail before the hook; the existing seven plus new four controls pass **11/11**, zero skipped/cancelled, before and after that lint-only representation correction. Syntax checks pass. Frozen blobs: platform `537c21bcabd61d326b27358356189c3c04a53fd7`, helper `7ca1261150496aa7319409097f3aa32da458c3ee`, tests `69ebe2f3dec902f91db11a0c8cc2c00ff478a8fa`. The pure helper is 43 lines and platform is 794; these E2E paths are outside the existing production-size guard, so their bounds are checked separately. This only improves failure evidence; no Windows compiler or startup success is established.

J24 independent exact-workflow review APPROVED blob `94f167cc1e2615124fa40d5337d7744aa5e0f743`. YAML parsing, embedded JavaScript syntax and structural comparison pass: excluding `id: init` and the two added diagnostic steps, the workflow equals its parent. The final +94 workflow lines exceed the rough PRE estimate because input/provenance and failure-output guards are explicit; there is no new collector or framework. The official pinned action normalizes `javascript-typescript` to the sole `javascript` database key; no fallback is introduced. CLI stdout/stderr capture is bounded to 256 KiB and execution to 120 seconds; the existing collector limits SARIF reads to 64 MiB and the projection to 1 MiB. Raw SARIF writing has no separate byte quota and is not described as having one. Only the two privacy JSON files are uploaded; original status/omissions remain in metadata. Actual interpretation and useful additional paths await ordinary CI; HIGH remains open.

The integrated unchanged source-size guard passes **5,851 production files / 139 frozen exceptions / 800-line cap** and `git diff --check` passes. Scoped fast ESLint is **INCOMPLETE**: the original three-file run emitted only the four diagnosed indentation errors; after their correction, the root attempts, including a five-file run with 384 MiB V8 heap on CPU 0, ended with exit 137 and no lint diagnostic. No cause or PASS is inferred. No lint rule or CI gate is relaxed. The two successful test cohorts, static workflow checks and source reviews do not substitute for current Desktop/Native, full qualification or security results.

### First Restore — retain its exact original descriptor for historical evidence

Stage 1 existing Restore/history/completion acceptance, P5/P8; reproduced source `5aa0a4085522fd884e1c4988fba551c5722554d3`, integrated parent `c2bff1cdbac7bc29eccd3a5aff8ae1a43c2ab636`, main `314f7affc9eb0c9feaac419c3896e103b11969c3`. The existing manual-generation checkpoint control fails after a successful Restore: original manual input and file remain, no successor input was sent, but `goal_propose` returns `evidence-unavailable`. The isolated exact test fails once with unchanged source/dist, as recorded above. Source review demonstrates that the first Restore replaces `definition.members` and records only the successor/full source binding; the initial-observation and historical-workspace readers need the complete original descriptor, which this direct-profile path no longer retains. The three configured-Restart refusals are separate: their member-action journal already stores a fingerprinted source, so this fix does not claim to explain them.

Repair only the existing Restore journal publication and its readers: add an optional exact original `ExpectedLaunchMember` to a new restoration row, cover it in that row's fingerprint, validate full source-binding/member/configuration/base-identity/generation/predecessor relationships, and use that validated source in `initialRuntimeMemberProfileOriginal` and historical workspace witnesses. Keep truly old rows readable under their original fingerprint form; missing historical proof still holds, and a removed or malformed new source cannot downgrade to an old record. No invented preparation/current-generation substitute, new store, replay effect or relaxed evidence guard. Five existing production files, estimated 60–100 lines plus 70–120 lines in the existing restore-read controls; complexity 5/10, reliability 8/10, confidence 8/10. Independent design review precedes implementation in an isolated checkout; the original full Host cohort stays frozen. Require exact replay/cold/no-write, source corruption/deletion/ordering and old-format controls, unchanged actual Restore completion scenarios and existing negative evidence/Restart anti-adoption checks before integration.

### Existing command-cache controls — observe the actual receipt decoder

Stage 1 existing mandatory Host qualification; current source `5aa0a408`, main `314f7aff`. The full cohort reports 15 command-cache controls failing. One exact isolated reproduction confirms that all 132 original reads return the expected receipt, but the decoder counter observes 0 instead of 2. The test spies on `storedManagementCommandSchema.parse`; production now parses the enclosing command/cancellation union, whose internal parser does not invoke that constituent's public `.parse` method. This is a demonstrated observer mismatch, not evidence that the cache or its ownership checks failed. Update only the existing test helper to count actual outer runtime-source receipt JSON decodes, preserving every original cache-count, physical-read, eviction, byte-budget and refusal assertion. About 5–10 test lines; complexity 1/10, reliability 9/10, confidence 9/10. Qualify the complete existing cache test file and obtain independent review. No production codec, cache window or security gate changes.

Qualification on the isolated `c2bff1cdbac7bc29eccd3a5aff8ae1a43c2ab636` source plus this seven-file delta: strict task-change-ledger build, strict Host build and complete Host test typing all exit 0 on pinned Node 24.21.0 / native TypeScript 7.0.2, with unchanged compiler options and bounded compiler parallelism. Restore journal 25/25, original manual Restore completion 1/1, existing Restore scenarios 3/3, existing evidence scenarios 5/5 and complete command-cache file 29/29: **63/63 PASS, zero skips/cancellations**, original assertions retained. Source hashes match before/after the run. Exact independent source review APPROVED both the six-file Restore delta and the separate cache observer. Fast ESLint passes all seven files; diff whitespace passes. The unchanged source-size evaluator over all current Git production blobs plus the working delta passes **5,881 files / 139 frozen exceptions / 800 lines**; the sparse working tree is not treated as the full denominator. The initial installed-pnpm launcher exited 1 without output; the successful build/type commands above executed the repository's actual pinned compiler scripts directly, and do not claim that launcher passed.

This publication excludes the prior continuation's unpublished Restart preparation and revoked-operator teardown alternatives; the parallel continuation owns their integrated solution and Goal debit repair. Original full Host output has no terminal receipt and is not a full PASS. Actual Host-default Desktop/GetTok Native, applicable platform/provider/package lanes, Full qualification, security and final merge-tree review remain required. Keep source commits limited to demonstrated remaining defects: documentation-only archival pushes restart the PR's cancel-in-progress qualification cohort and cannot substitute for completing it. No assertion, permission, deadline, source pin or required check is relaxed.


### J25 PRE — prepare the real initial Launch in the three configured-Restart controls

Stage 1 §0, existing Restart/Resume isolation and original goal custody; main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`, current source `ff3cf56a76e6acd31b3db47ae1641827ac2507bc`. The original single-case attempt in `configured-restart-first-5aa-repro.log` ended with SIGKILL and is not a semantic result. A later frozen-source run in the other continuation's `restore-fix-5aa-focused.receipt.json` completes with three TypeErrors in `autonomous-goal-restart.test.ts`: the initial `team.launch.read` correctly returns null before any capture, then the test dereferences `launchId`. The exact fixture and test blobs match current source (`8942ea27868ac38868549cf74ccd68a061839d31` / `82cf3355aab1ab83ed4081728388717a0ef172be`). These failures precede configured start and all intended negative assertions.

Change only this existing test file: use the ordinary public `team.launch.capture` with `{ initial: true }` and an owned TEST command before the first read, as the existing `runtime-team-host` controls already do. A small local helper verifies the actual returned launch uses the fixture's original scope runId and opens no provider. Preserve the original reads, configured model selection, original/successor generations, custody/debits/deadlines, Resume refusal, automatic-claim and canonical notification assertions. Do not change common `goalHost`, product capture/read semantics, deadlines or assertions to fabricate a Launch. Expected 12–20 test lines plus three call sites; complexity 2/10, reliability 9/10, confidence 9/10. Independently review and run only these three existing scenarios on the unchanged current Host build. The external Restore product repair remains separately owned and reviewed.

### J26 PRE — restore exact TEST operator state after revocation assertions

Same Stage 1 source/main; existing captured artifact and workspace ownership controls. Original `host-three-failure-clusters-5aa-repro.log` has two actual `hookFailed` results in `claude-evidence-composition.test.ts`, at fixture teardown `await runtime.close()`, after the revocation/root-identity assertions. Both tests leave `human` revoked. Teardown resets only its synthetic writer lease; the existing close census deliberately requires the original operator read authority, yields `complete:false` on revoked human, and therefore holds. This is a demonstrated test cleanup/authority contract mismatch, not proof that the preceding artifact or inode assertions failed.

Change only the two affected tests and, if useful, one small local state-restoration helper in the same file. Snapshot and restore only the exact original TEST human grant after the negative assertions, without rolling back other Team state; restore the first test's temporary withLaunchAuthority override as well. Use finally so assertion failures remain failures and still reach correctly authorized cleanup. Preserve all original artifact, file-content, inode/symlink, currentness and revocation assertions, and the ordinary runtime.close in the fixture. Do not swallow a close failure, skip cleanup, weaken the product census or reopen provider work. Expected 15–35 test lines, complexity 2/10, reliability 9/10, confidence 9/10. Independently review and run the two observed failing controls; only then include nearby existing authority controls if needed to qualify the shared test helper. No product change or new suite is required.


### J27 PRE — defer the Goal debit until actual Runtime admission

Stage 1 §0, existing configured Restart/Goal lineage and notification isolation; main `314f7affc9eb0c9feaac419c3896e103b11969c3`, integrated source `150b21e78dcec52996b01c036a87ec66715055a2`. J25's unchanged three negative scenarios now reach real configured start on the published ff3 Host source: **2 PASS / 1 FAIL**, exit 1, 23.244 seconds, frozen test blob `5968b7f0e039cbe4b7109e8c997ce306146ff594`. The third fails its original assertion that a denied fresh lead receives no automatic debit. The canonical worker notification produces no successor Runtime input/native submit, but `goal.debits` contains `TEST-worker-task-for-fresh-lead` with the fresh Restart binding. The original runtime delivery, TeamOwner and TeamGoals source bytes remain unchanged by external 772 Stop and archive successors; their entire history is preserved.

Source tracing proves the order: `runtimeDeliveryPort` calls `owner.authorizeDeliveryIntent(..., 'admit')` during repeatable asynchronous input preparation; `TeamGoals.authorizeInput` writes a debit there. Only later does actual Runtime admission call the existing `goalWorkSync.authorizeWorkspace`/originalGoalLead check, which correctly refuses the fresh Restart lineage. The defect is the earlier debit, not the lineage check. Do not relax the original assertion or duplicate ancestry policy in the Team owner.

Make one explicit `prepare` action in the existing three internal paths. TeamOwner maps prepare to the same strict admit checks in its delivery authority (never the retained-read path), then passes prepare through the existing Goal authorization. TeamGoals preserves the exact association/intake/human exceptions, goal/revision, active/deadline/current-continuation, existing-witness and attempt-limit checks; for prepare return true immediately before the debit assignment. The existing deadline latch is retained. RuntimeDeliveryPort uses that action only in the preparation guard. Actual admit still charges atomically under the existing Runtime/Team fences after the original lineage check; dispatch still requires its witness. Concurrent preparations reserve no attempt, and actual admission rechecks the limit. No store, state schema, refund, restore proof, new policy owner or Runtime read under the Team fence is added.

Estimated 6–14 changed product lines across `TeamOwner.ts`, `TeamGoals.ts` and `runtimeDeliveryPort.ts`; preserve their 800-line cap (currently 798/793/111). Extend only the existing cancelled-intent lifecycle control with prepare refusal, keeping read/control and admit/dispatch expectations. Complexity 3/10, reliability 9/10, confidence 9/10. Independent review; normal Host build; the three existing Restart scenarios, the two before/after debit-write recovery cases and the existing cancelled-intent control; source-size, affected lint and type checks. Preserve original crash/witness/once-only dispatch assertions. J26 separately passes its two original cleanup controls, zero skipped, exit 0 in 7.926 seconds, with independent exact-blob review.


### J25–J27 exact integrated verification

Independent reviews APPROVED J25 test blob `5968b7f0e039cbe4b7109e8c997ce306146ff594`, J26 test blob `1110aad2aa89166e1bcddfe47792e28f37d388f4`, and the J27 production/lifecycle blobs: TeamOwner `14550d54189b91c74159b9ca2f69d058e4dbc421`, TeamGoals `d31e5b65f0a17b8c515ff7d461dd1bd89766b3b8`, runtimeDeliveryPort `ccdb7ce3018dc8f6afe54f953c9352664889a61e`, lifecycle `c2f534d52be8dc5881610040e6b068c9a631faa6`. The J27 product delta is +7/-6; file sizes remain 798/794/111. Preparation retains the prior deadline latch and all admission predicates; it omits only the new debit assignment. Debit and witness remain one Team-state write before the separate Runtime receipt write; no cross-store atomicity is claimed.

On integrated `150b21e78dcec52996b01c036a87ec66715055a2` plus these reviewed changes, the normal full Host build passes in 29.283 seconds, followed by the complete Host test typecheck in 54.831 seconds. Both use pinned Node 24.21.0 / TypeScript 7.0.2, CPU 0, one checker, `GOMAXPROCS=1`, `GOMEMLIMIT=256MiB`; checking/emission and source scopes are unchanged. The source aggregate is 752 files, SHA-256 `af479a9d83c5bf862d30df4ade755fc798bc3bc45267f39e2d44f06f840e39f6`; the emitted aggregate is 1,504 files, `f8be2dd638bc9e98a179c8f63fb5a6af3e256d226d03f313877fe9fe9f718e9c`. Both remain identical before/after the following actual controlled execution (sorted repository-relative path, NUL, bytes, NUL encoding).

| Existing controls | Actual result | Log SHA-256 |
| --- | --- | --- |
| Configured Restart / Resume / original-worker notification | 3/3 PASS; 25.409 s | `47dd3cfaefc1fcc9758b0bf299f369be177c174400b9da53231fc2340c152f05` |
| Failure before/after debit publication, one original attempt/dispatch | 2/2 PASS; 15.681 s | `2ffdd735a238effc58a18644701150baab66acb02f58197bd52357fa0ed2e22d` |
| Original revoked/trash cancellation versus new preparation | 1/1 PASS; 0.904 s | `04c71eb71280aa82fab53d2093abf2bf8648c1657febf599ec88cf12cf787525` |
| Original operator and workspace identity refusal, strict teardown | 2/2 PASS; 8.405 s | `8dd7d67688070e311253482127ed99e8b99ec6e08801fd7e91fbd03d98e9a2b3` |
| External 772 removed-member Stop composition control | 1/1 PASS; 3.425 s | `a3aa044ac23bc49879818a01b1a668022a3bc2a5593e6735923440c9961a031d` |

Total **9/9 PASS**, zero failed/skipped/cancelled, exit 0 for every selected invocation. Original test deadlines and assertions remain; source and dist stay frozen. The removed-member control is an actual focused composition fixture, not a complete public Desktop live-roster/Stop lifecycle; its independent exact-source review approves the existing authority, journal, released-custody and ordinary projection fences. External 772 and archive successors are preserved.

All six changed code/test files pass the unchanged fast ESLint configuration in separate serial processes. `runtimeDeliveryPort` retains one pre-existing `no-unsafe-finally` warning at the untouched settlement guard; there are zero errors and no rule override. The unchanged source-size gate passes **5,852 files / 139 frozen exceptions / 800 lines**, and diff checks pass. Earlier interrupted combined lint attempts remain incomplete; the J22/J23 five published JavaScript paths separately passed on `ff3cf56a` (4.627/3.497/6.222/3.776/3.090 seconds, exit 0 each) with the same configuration and no source changes.

These are current controlled Host/module results. Genuine Native/Desktop, current full qualification, CodeQL HIGH and fresh Windows/catalog diagnostics remain separate. The original Goal Restore descriptor repair belongs to the other continuation; its independent source review and scoped recorded tests do not silently qualify an unpublished or changed integrated tree.

Publication integration: archive-only successors `c2bff1cdbac7bc29eccd3a5aff8ae1a43c2ab636` and `7e869bcb58ed59f299968db0bc7401d2b3964732` were verified and adopted before this delivery. They change only the historical frontend-parity evidence directory; every tested source and test byte above is unchanged. No qualification is inferred from their cancelled or skipped CI.


### J28 PRE — bind the first live Codex default to the same canonical account home

Stage 1 §0, existing first-capture account selection; main remains `314f7affc9eb0c9feaac419c3896e103b11969c3`, integrated source `d4bc1df0455c52639af7d3bb16df55935bb473b5`. Independent source review of `7d199bdf` found that the optional live default is read through the configured CODEX_HOME alias and then carried as a bare model string across asynchronous selection. Locked preparation resolves the account directory later. An alias retargeted from TEST account A to B while the live read is pending can therefore attach A's default to B's captured profile. This is a source-proven missing identity join; an actual controlled negative result is still required before claiming reproduction.

First extend the existing real selection test fixture with owned TEST account directories and a retargetable alias. Exercise both a retarget during the pending live read and one immediately before ordinary locked preparation; verify the stored account environment and model, not merely the helper's return. The old source must reject the new expected isolation assertion. Then carry the observed canonical account home with the optional default through the existing internal input, use that canonical home for the live CLI environment, and consume the hint only when it matches the canonical home resolved inside preparation. A stale hint follows the existing static fallback; a newly configured model still wins. An unresolvable/nonexistent account home keeps the existing optional-read failure fallback. Previously captured templates, version admission and foreground-currentness checks remain unchanged. No credential store, auth migration, permission change, provider call replay, durable field or general account-identity redesign.

Expected about 10–25 product lines in the two existing composition files plus 35–65 lines of meaningful controls in their existing test file; complexity 2/10, reliability 9/10, confidence 9/10. Obtain independent review, run the existing selection suite and new negative controls on the repository's normal runner, qualify affected typing/lint/source-size, and preserve concurrent changes when publishing. The combined Host build/Restore/Goal qualification is independent and must not reuse an older dist tree.


### J28 exact fix, integrated consumer and Host qualification

The two real selection negatives first FAIL on unchanged published resolver `12c47b2d83ac4edc8d7eebf8aba44857c2ed86a4` and prepare `bed856ab74d6a1160a76a161d8277638e4d4a376`: both persist canonical account B while retaining `TEST-live-account-A`. Failure is at the stored model assertion, after the stored environment assertion passes; it is not a callback-string mismatch. Original negative test blob `1797adfec825b4892512c1aeb732c58a470ef8ad`; exit 1, 37.256 s, two failures and 45 deliberately unselected cases. RED log SHA-256 `df1c4e2471ad54935799422acba678c2a0376efd6ade296d4adbb620472b46e2`.

The bounded fix is +9/-6 product lines. Optional discovery resolves the canonical account home before config/live reading and supplies that same home to the existing reader. Its transient hint carries model and home together; the existing locked preparation uses the hint only if its own canonical home still matches. User config keeps first priority, captured seeds remain preserved, and an unmatched/unavailable hint uses the existing static fallback. No directory creation is moved into discovery and no durable/auth/schema owner is added. Independent review APPROVED final resolver `72306a30d410d8b1db767f8bbb2307888417f7e8`, prepare `3ebe93e471e85068d95d62c9cb08934a1f0b37ed` and selection test `a0d3c1d0d297e55adbaa32a0cee4f3a4940be89c`. Both original negative assertions and timings are retained; the final test differs from the first reviewed GREEN only by a line wrap and existing-import sorting.

On integrated d4 source plus the fix, the normal Vitest forks runner passes the full selection file **47/47**, management catalog **56/56** and Host task-submission recovery **55/55**: **158/158 PASS**, no skips, exit 0 in 65.203 s, log `a24eee0bf27380988d853120270c5ef88ff1bb13aa0560fb6af90f145e19c6db`. The selection assertions cover configured priority, first-capture-only behavior, prior template retention and both account-alias timings.

Concurrent `28c34f02ef39013821ccb22163630744ad477070` was then adopted without changing any J28 blob. Its three-file literal-task-URL correction received independent exact-source approval: translation `cb1a6610d72275fd3c01aba02dacf346768f3d6f`, Markdown code ranges `07fb9a4285c8495d29842fbdf8beb8d62230e836`, tests `7bf7517c7fd5a1ae5c68469952187ebff6cce0ce`. On that combined source and the final normalized J28 test, **47/47 selection + 31/31 existing Host Team mutations = 78/78 PASS**, no skips, exit 0 in 34.970 s; frozen six-file hashes before/after, log `b0651fe5a5798d96f4b1f53fd7e5e9f19279757e84cdb596545bca03ca604812`. This replaces the overlapping selection result; the totals are not added together. A preceding attempt without the runner heap bound ended before a test summary with `ERR_IPC_CHANNEL_CLOSED` and is INCOMPLETE, not a product assertion result or inferred OOM. The successful final invocation uses the same 512-MiB Node bound as the completed 158-case invocation, without CPU affinity or changed test deadlines.

Strict TypeScript checking of all six changed/integrated source and test roots, with all transitive dependencies and the original compiler options, passes in 31.501 s. This is a scoped Desktop check, not full-root typing. All six paths pass the unchanged fast ESLint configuration; prepare retains its two prior warnings (unused portIsFree and existing finally throw), with zero errors or overrides. Production Prettier and whitespace checks pass. Whole-file formatting of the old selection test was already nonconforming in the parent; unrelated formatter edits were discarded, retaining only the new expression's line wrap and required import sorting. The unchanged source-size gate passes **5,856 production files / 139 frozen exceptions / 800-line limit**.

The current Host source was separately rebuilt normally in 36.314 s and its complete test project typechecked in 68.527 s on pinned Node24.21.0/native TypeScript7.0.2, preserving strict options and emission. Source aggregate: 752 files, SHA-256 `a144648d6e369bb5e83b6e579b29d4e8631fb78d24b6a3d4d829185da3aaaa88`; dist: 1,504 files, `eac2b87803840a99d813519f0484ba1c2606b0c2f6ff5e9a59f8f2bf4d01e927`. Both remain identical after the consumer integration; external 28c changes no Host source.

| Selected existing Host controls on that frozen build | Passing terminal results |
| --- | --- |
| Configured Restart / Resume / original worker notification | 3/3 |
| Before/after Goal debit publication recovery | 2/2 |
| Revoked/trash input preparation | 1/1 |
| Operator/workspace refusal with strict teardown | 2/2 |
| Removed-member Stop composition | 1/1 |
| Restore journal, including first Restore after live Add | 25/25 |
| Actual manual checkpoint Restore / existing Restore scenarios | 1/1 + 3/3 |
| Existing Goal evidence scenarios, ordinary pinned-Node command | 5/5 |
| Receipt cache / trusted task refusal / task start | 29/29 + 1/1 + 7/7 |

These are **80 distinct selected Host controls with passing terminal results**, zero skips/cancellations in those passing invocations, not the full Host cohort. One earlier evidence invocation under the continuation's CPU-0 affinity/384-MiB wrapper returned only 3 PASS / 1 FAIL: the fourth case did not observe the worker runtime.open response within its unchanged 5-second observation deadline; no fifth verdict was emitted. Its failure remains recorded (log `97da00797f3377f7f6f13a24195865247d1e285638cb16e0882cb5e3711fa89b`). No source, assertion or timeout was changed. The ordinary package-style command, without those local scheduling/heap overrides, then completed all five original cases in 25.750 s (log `e6d943d1f6befa39a0d56b1fc957f5824d6232906135e63289ee2100da35d2c4`). The earlier anomaly's exact mechanism is unproven; the later result does not rewrite it or establish a new product fix.

Full Host cohort, actual Host-default Native/Desktop/GetTok, applicable package/platform/provider lanes, current CodeQL HIGH and Full qualification remain separate. No queued/cancelled check, diagnostic-only change or historical receipt is promoted to PASS. Final merge still requires the original Stage 1 gates and ordinary merge-commit policy.

### Cold credential refusal — keep original unavailable status before fresh preparation

Stage 1 provider management/replay, M15/P5/P8; parent `8269d9d3744e8b9aac2bd465d651429d97594d2e`, main `314f7affc9eb0c9feaac419c3896e103b11969c3`. Three original cold-command cases reproduce an extra fingerprint-material capture after the target was retained as unavailable; original read/lookup/replay remain side-effect-free. The fresh credential callback uses generic native preparation, whose private profile admission can clear the unavailable marker. A diagnostic in-memory trace identifies only the new refused command as the extra capture. Repair only that fresh credential callback through the existing ordinary selection preparation inside its captured native-selection lifetime. Do not add a blanket check to the shared profile preparer: independent review found that it would refuse already-qualified cold Team probe recovery. Retain successful source recovery and the private original-proven Team route. Approximately 7 production lines and 8 existing test lines; complexity 2/10, reliability 8/10, confidence 8/10. Require unchanged historical bytes, no new receipt/material/native effects, a specific held refusal and repeated refusal, complete target controls, positive retained credential/source recovery, strict types and independent review.

### Existing seed-cache controls — retain the actual owner and pending slot

Stage 1 existing Host qualification on the same parent/main. The original two failing controls reproduce with unchanged source: shared-waiter test returns held because it supplies two different original-owner callbacks and the same failing operation guard to both waiters; finalizer test throws while parsing an obsolete private key format. Update only those existing test fixtures: one original callback for both shared waiters, separate operation guards, prove one real derivation; use the actual newly published pending key and reuse the same owner for the reentrant read. Preserve sticky loss, surviving waiter, own-finalizer join and unrelated-work non-join assertions. No production seed-cache, ownership, codec or timeout change. Approximately 20 test lines; complexity 2/10, reliability 9/10, confidence 9/10. Require the two exact controls and existing distinct-owner/cache controls plus independent review.

### Partial launch — retain the actual owned preparation until claim

Stage 1 existing partial launch/readiness custody, M02/M07/P5/P8; parent `8269d9d3744e8b9aac2bd465d651429d97594d2e`, main `314f7affc9eb0c9feaac419c3896e103b11969c3`. An unchanged complete `model-file-handoff.test.ts` run terminates normally with 27 passing cases and two underlying failures (plus the failed subtest parent), no skips/cancellations; the historical Restart parent and all nine children pass. Concrete product defect: after A enters the actual two-phase preparation and B is refused, aggregate settlement deletes A's original file handoff because it recognizes only claimed opening, not the owned pending preparation. Add only a separate settlement retention branch qualified by the existing `launch.assertOpeningOriginal(memberId)` and the existing exact handoff/attempt/incarnation/profile/request/consumer/cutoff checks. A raw preparing journal row is not authority. Keep take/consumption restricted to claimed opening. The partial-start test must observe unclaimed preparation first, then real claim/provider context after continuation; retain the original retention/clear/no-allocation assertions and add no-take-before-claim. The seal failure is a fixture timing mismatch: public abandonment resolves before actual preparation settlement, as already proved in runtime-open-preparation controls. Await that original launch's settlePreparations before asserting cleanup, no Runtime construction and exactly one progress callback. No new deadline, implicit allocation, authority weakening or global cleanup. Estimated 10–25 production lines and 10–25 existing test lines; complexity 4/10, reliability 8/10, confidence 8/10. Require independent exact-diff review, the two original failing controls, negative stale/unowned preparation and existing preparation lifecycle controls, then the full original handoff file on fixed source.

### V1 model-identity controls — qualify the actual member before Restart

Stage 1 existing V1 exact-model/native-Restart qualification, M02/M09/M15/P5/P8, same parent/main as above. Both existing negative cases fail their initial positive Restart control before the tested receipt mutation: their cast-only MemberEntry contains no qualified profile identities, and the current original-profile reader correctly returns runtime-profile-original. A six-case controlled audit reproduces this stack on the current build without vendor launches. Correct only the V1 test fixture using the existing createMemberObservation/qualifyMemberObservation with its actual original owner and physical Header; derive configuration/identity pairs through readMemberProfilePairs. Preserve the historical markerless V1 probe, native-model identity, positive capture/Restart, both original malformed/substituted proof refusals and zero additional receipts. Do not replace historical proof with a new protected probe or relax production identity validation. Estimated 15–30 existing test lines; complexity 3/10, reliability 8/10, confidence 8/10. Require the unchanged two behavioral controls on the qualified fixture, full existing V1 identity file and strict test typing/review.

### Partial-launch integration — expose the existing original-owner capability

The unchanged strict Host build after the reviewed settlement delta completes with TS2322 at executeMemberAction.ts:568: its local Launch Pick omits the existing assertOpeningOriginal capability now required by settlement. Both actual production callers supply the full TeamLaunchOwner. Add that single method name to the local narrow type; keep the capability required, without optional guards or casts. This is a type-boundary completion of the plan above, one production line, complexity 1/10, reliability 9/10, confidence 9/10. The previous build terminated SIGKILL without diagnostics; the lower-peak compiler completed normally and exposed this concrete type error. Neither is PASS. Require the normal strict build and exact-diff review before running the fixed tests.

### Initial Restart controls — publish and adopt the actual initial member

Stage 1 existing initial model admission/Restart, M02/M09/P5/P8; parent 8269d9d3744e8b9aac2bd465d651429d97594d2e, main 314f7affc9eb0c9feaac419c3896e103b11969c3. All three original initial-Restart controls fail attachInitialRuntimeModelAdmission because the default fixture qualifies an already selected historical launch member, while this API requires a true preselection entry. The original binding, admission, attempt, Host, start and deadline checks match. Use the fixture existing freshAggregate:true option. Retain its actual launchEntries array and expose a fixture-only adoption helper updating both the entries map and that same array when the test replaces the genuinely qualified cold candidate; createRuntimeTeamLaunch retains the original array. Replace the stale absence assertion with presence and exact equality to the original protected base descriptor. Preserve crypto counts, duplicate/replay behavior, no early Stop, one successor, predecessor, retirement and base digest checks. Two existing test/fixture files, approximately 15-25 lines; complexity 3/10, reliability 8/10, confidence 8/10. An in-memory positive trial passes with product unchanged. Require independent exact-diff review, all three existing controls and the existing shared-fixture consumers; do not relax admission or original-profile guards.

### V2 cold catalog control — provide its existing trusted capture dependency

Stage 1 existing catalog preparation/deadline lifecycle, M15/P5/P8, same parent/main. The original direct-constructor unit fixture has no selected raw profile before initializeProfiles and omits the captureProcessPreparation dependency that real Host composition supplies. readProviderCatalog intentionally captures the original selection before initialization, so the fallback correctly holds. Correct only this existing fixture by providing the existing trusted capture port: synchronously capture the exact original coordinates/profile before initialization, then check the current caller, raw identity, target availability and original cutoff before real prepareTarget and again after its await. Retain the original admittedAt/deadline, unchanged journal and all four restored/absent/expired/sealed outcomes. This qualifies the catalog owner initialization/deadline contract only; it does not independently prove Host source cryptography. No production capture reordering, authority substitution or deadline reset. Approximately 25-45 test lines; complexity 3/10, reliability 8/10, confidence 8/10. Require independent exact review, the existing complete V2 recovery file and strict test typing.

### V2 cleanup control — isolate lifecycle behavior from wall-clock preparation latency

Stage 1 existing V2 catalog cleanup/retirement, M15/P5/P8; integrated parent 28c34f02ef39013821ccb22163630744ad477070, main unchanged 314f7aff. The complete four-file fixture cohort terminates 59/60, zero skipped/cancelled: all three initial-Restart controls, 14 native-member actions and ten runtime-authority controls pass; V2 is 32/33. Its unchanged unknown-cleanup case rejects before Host construction/native catalog because real account preparation reaches the original 1000ms cutoff (observed 1139ms). An unchanged canonical isolated run without CPU pinning also fails at 1079ms; CPU affinity is not established as the cause. The relevant product/fixture paths match the earlier baseline, target warmup is already present and no reusable account warmup port exists. This correct elapsed-budget refusal is not a demonstrated product regression or cleanup defect.

Correct only the existing three mocked-native cleanup UNIT fixtures with a test-scoped logical Date.now clock. Keep the configured 1000ms budget and actual target/auth/account derivations. For each real owner.catalog invocation record its original absolute deadline, invoke synchronously, then advance that logical clock by17ms while real preparation awaits; the existing native mock must assert that its received deadline is exactly the original recorded value. Preserve all existing error-identity, confirmed-retirement, successful reuse, unknown/rejected original-owner retention and expiry controls. This establishes cleanup lifecycle and logical original-deadline preservation; it deliberately does not claim real preparation latency below one second. No product deadline, native E2E timeout, crypto, proof, cache or preparation shortcut changes. Approximately 12 existing test lines, complexity 2/10, reliability 9/10, confidence 8/10. Independent design review approves this boundary. Require exact-diff review, all three cleanup cases and the complete V2 recovery file on the integrated build; retain both original failed receipts in evidence.

### Verified bounded follow-up and integrated build

Independent exact source reviews APPROVED the credential refusal, seed-cache observers, partial-preparation retention and required Launch capability, V1 original qualification, initial-Restart registry adoption, and both V2 fixture corrections. Product blobs: Coordinator ab2e992f7ee4258a28f9bea423f65c908aff016f; preparation 99999eb882869c68b77faa5debe0bf228098c2e1; action type 6a4f228c717ca44d23e61ef051f870417e026d18. Final V2 test blob7d6dfdc35a2691614c4f97170167c1f44478754d. These are independent technical reviews, not GitHub review votes.

On 8269d9d3 plus the respective reviewed files: complete management targets13/13, positive retained credential recovery1/1, corrected seed controls2/2 and distinct-owner controls2/2 pass (18/18 total); focused partial/unowned/authority handoff7/7 and existing preparation lifecycle5/5 pass; full V1 identity15/15 passes. The four-file fixture cohort completes 59/60 with zero skipped/cancelled: initial Restart3/3, native-member actions14/14 and runtime authority10/10 pass, while V2 is32/33. The repeated unknown-cleanup wall-clock cutoff failure is preserved above, not retrospectively counted as success. Actual before/after source and compiled/dependency manifests are unchanged for these runs.

Fast-forward integration to28c34f02ef39013821ccb22163630744ad477070 preserves the parallel Goal preparation/admission debit fix, evidence teardown, literal task-reference repair and archival history. Our ten code/test files remain byte-identical through integration. The sparse qualification copy materializes nine unchanged tracked test prerequisites; its three workspace aliases resolve to its current Host/ledger/controller while external installed dependencies are unchanged. Strict ledger and Host builds pass. Complete Host test typing first terminates SIGKILL with an empty log, then completes exit0 in57.599s with unchanged strict checking, GOMAXPROCS1/GOMEMLIMIT128MiB/GOGC25; all1330 source/test/dependency-source files are unchanged. No cause is inferred for the earlier signal.

On that integrated build with the reviewed cleanup-clock fixture, the entire V2 recovery file passes33/33, zero failures/skips/cancellations, exit0,84.61s test time. The manifest covers752 Host source,406 test/fixture and1504 compiled files, all seven installed direct dependencies, the three current workspace aliases, package/lock metadata and pinned Node24.21.0; before/after SHA256681fac1a76a349684a7c689dc982f6eb0fcc1df540dcece139c463c7b0d0e756. Fast ESLint passes all ten changed files with zero warnings in7.148s; whitespace passes. The unchanged size evaluator over all d4bc1df Git production blobs plus the three production fixes passes5885 files/139 exceptions/800-line cap; later28c changes are preserved and its current full-source CI remains required. No source-size policy changed.

The complete canonical Host suite (278 files, including the full original handoff file), available original Linux process qualifications, current Desktop/GetTok Native/OS-provider lanes, security and Full qualification still require terminal results on the resulting source/merge tree. All existing required checks and branch protection remain intact. This bounded publication is not a full E2E or merge-ready claim; do not replace pending gates with earlier scoped PASS.

### J29 — expect the existing Restore source guard at its actual refusal boundary (PRE)

Stage 1 existing Restore/cohort qualification, M09/P5/P8; source parent c8245f8ba3aa609cfb71114d1e41a11c4650473b, main 314f7affc9eb0c9feaac419c3896e103b11969c3. The unchanged canonical 278-file Host run records a real assertion failure in launch-cohort-ready.test.ts:152: its successful Restore publication, exact replay and cold-read controls pass, but the subsequent negative case expects validateRestoreJournal to accept a deliberately changed restore.sourceBinding while the saved row.source.binding still identifies the original generation. The retained-source check introduced by 8269 correctly refuses this inconsistent journal immediately with hold/restore-journal-corrupt. The existing test incorrectly expects that corruption to survive until reopen. This is not a timeout or demonstrated product Restore failure.

Change only this existing negative expectation to require that exact early refusal. Preserve the following reopen refusal, the separate cohort-witness corruption control, successful cold reads, exact replay, unchanged historical bytes and final restored positive check. Do not change the product validator, original descriptor, digest, source fixture or any deadline. Estimated 0 production lines and one test assertion; complexity 1/10, reliability 9/10, confidence 9/10. Require independent exact-diff review, the complete existing four-case cohort-ready file with zero skips/cancellations, unchanged lint/strict type validation and the remaining canonical run result. Preserve the original failing full-run receipt; a focused passing rerun will not turn that full cohort into PASS.

### J29 — verified assertion and current integration

The exact one-line test change is independently APPROVED: test blob `8b1aa23fefd141e62a69441061e48ef41a37f44f`, unchanged validator `e773458898fd4d7bc3ea49b99ce0761e71ff87b3`. The complete existing cohort-ready file passes **4/4**, zero failed/skipped/cancelled, exit0 in9.961s on c824's normal compiled source; original log SHA256 `585f5a407f7e7ab219f29862ececd58cdc8d705423b9eb88ba60a99c8d273d1e`. The corrupt-source reopen and independently corrupted cohort-witness controls still execute. Fast ESLint and whitespace pass without overrides.

Integrated the concurrent `1f39f784` realpath implementation and `befd1e39` bounded GetTok failure diagnostic without changing their files. On befd1e39 plus J29, the normal pinned Node24.21.0/TypeScript7.0.2 Host build passes in23.099s and the complete strict Host test project passes in51.183s. The1158 Host source/test files are unchanged before/after (SHA256 `c7aee0f047150cb0bc0548509be444a5f77940e69828a12d75c96c4a9dc6a412`); normal emitted dist1504 files SHA256 `6da1bc1d61b018ae0bf6bd7921c5995f4df435951674f4535cf10aaf87740058`. The three complete existing recent-realpath, profile-writer and cohort-ready files pass **23/23**, zero failed/skipped/cancelled, exit0 in9.830s, with selected source/test/dist bytes unchanged; log SHA256 `d4d3480c7f2278edcc4beaa6d437b80c26559929030c4487c63cc648fc0cb721`. These23 include the same four cohort controls; do not add their earlier passing invocation again. This verifies Linux integration, not Windows native startup latency or the complete Host cohort.

### Original Linux process qualifications on c824

Four original qualification commands completed on clean c824 source with pinned Node24.21.0 and Electron44.10.1: both actual native-process qualification runs exit0 with completed/cleaned/automaticAndWarm true; the original descriptor-control file passes6/6 on each runtime, with zero skips/cancellations. Native durations30.262s/31.726s. The3520-file and9-input before/after manifests are identical (canonical JSON SHA256 `eda9f5677ee44e34bb0a60bec4a311df98ea0cb16a9190c1f561836e124a2cbc`); all four log/artifact hashes were independently verified. Original logs: Node process `55c9fc38a07dfddc61977de61b046f5aba34b27a0dc6c21396211827370797af`, Electron process `05decdfaaa9e52fb6369099e424c7218efdb651758202489329b6fb8c94d7882`, Node descriptors `964b594814807a687dbf5f71b61fa1629f5d33b86ff1a49e108c4eb0aa2c34f4`, Electron descriptors `b36d4b0fff43cf4afa6f0ff399c899c78b0259580adefe751fa806eaab03f5f9`. Electron runs use its original RUN_AS_NODE process mode; these qualify Linux process ownership/cleanup and descriptor boundaries, not GUI, provider inference, Main transport or P7 packaging. The later1f39 source delta is outside that frozen c824 manifest and still needs its applicable current qualification.

### J30 — preserve the accepted Windows canonical root at every current-owner fence (PRE)

Stage 1 existing M15/M17/M18/P8 ownership and Windows qualification; source befd1e39a6e8fa6ebfa36f609508f4dea3c856e0, main314f7affc9eb0c9feaac419c3896e103b11969c3. Original current Windows x64 and ARM64 process jobs150346323798/150346323416 in run48887850431 each complete with292 tests:143 pass,145 fail,4 skip. Both receipts report nativeApi=true, nativeRead=ok, nativeEquivalent=false, errorCode=null. Their marker already normalizes case/extended prefixes, so casing alone is not a demonstrated explanation. The first ordinary management-journal write is refused by FileManagementCommandStore.checkDirectory; writer controls also report ProfileWriterUnavailable. This matches the concrete 1f39 mismatch: constructors/acquisition still accept the JS-canonical root, while current fences compare a differently resolved native result with that original string. No filesystem identity change is required for the observed refusal. The separate Header gate keeps its existing Windows JS resolver and passes18 controls, with one platform skip. Do not infer a specific drive mapping or syscall error from the bounded marker.

Use the existing recentRealpathSync helper to retain JS resolution on win32 and native resolution elsewhere, with a fresh call on every fence. Route only ProfileWriterLease's current-root check through that same helper. Keep JS acquisition, root selection, lstat/dev/ino, sticky loss, lock/custody checks, all deadlines and store formats unchanged; introduce no cache, fallback, alias normalization, new abstraction or authority. Adapt the existing fresh-observation test to observe both actual resolver methods; preserve every changed/unavailable/recovered observation and original no-cache assertion. Update the existing writer-test comment to describe the platform-specific resolver. Estimated two production files, roughly8 production lines and10 existing test lines; complexity2/10, reliability9/10, confidence9/10 for the observed constructor/current-fence regression. Require independent exact review, original management/source/writer controls, strict Host build/test types, and the ordinary current Windows jobs. Linux controls cannot by themselves qualify Windows. The separate native V2 startup failure on befd (open148751ms, original attempt131988ms >120000, no model calls) remains unresolved by this compatibility correction; do not widen its budget or claim it fixed.

Integration completion in the same existing writer test: its direct raw-TypeScript import now fails before assertions with ERR_MODULE_NOT_FOUND for src/adapters/fs/recentRealpath.js (pinned Node24.21.0, ordinary selected Node test, exit1). Normal production emission resolves that existing helper in dist. Change this one test import to the normal compiled ProfileWriterLease.js, as the other package controls and this file's real child-process fixture already do. No loader, compiler option, assertion, source guard or test timeout changes; require the normal build before the complete writer file.

### J31 — retain bounded CPU evidence for the already-failing Windows ARM64 native startup (PRE)

Stage1 existing M15/M17/M18/P8 startup diagnosis, same main/source as J30. Original WinARM receipts from7f7 job150338696239 and befd job150346322028 both record profile-over-limit/rawDiscarded:true before JSON parsing. The16777217-byte observation is the capped lower bound above the existing16MiB limit, not the actual size. Both used the existing10000-microsecond profiler interval. Windows x64 already selects the existing50000-microsecond preset after its earlier identical oversized-profile diagnosis; ARM64 currently falls through to10000. This prevents identifying the startup cost while preserving bounded data handling.

Change only the platform condition in the existing opencode-v2-embedded-host.native.ts harness so the first source Host on either supported Windows architecture uses that same50000 preset. Preserve packaged behavior, all later Host epochs,10ms elsewhere,16MiB refusal-before-read, file-identity/parser limits, closed output categories, raw-profile deletion and all functional/observation deadlines. One existing harness condition;0 production lines, complexity1/10, reliability9/10, confidence8/10. Require independent exact review, strict test typing and the existing two real-child profiler controls for default10ms and explicit50ms. This is a diagnostic correction only; it neither guarantees the next profile fits nor establishes or fixes the cause of the startup failure.

### J30/J31 — verified current-source controls and preserved parallel integration

Independent exact reviews APPROVED J30's helper `9a8ac067efc7a18779b5b4cf6fe4c687e18728d2`, writer `88ed30ab08055415c05c7d1d5b420961dd8f27a6`, existing recent-path test `97f2f8a47b609bcbb279dc0e3938f4b7dcea47ba`, existing writer test `31bf40c9930601c04a9f653190e466b740e5d0a3`, and J31's one-condition harness change `5f7da6fe25be5bc87079b8be949897338892a8ac`. J29's reviewed assertion remains `8b1aa23fefd141e62a69441061e48ef41a37f44f`. The parallel GetTok dialog diagnostic738721144a3834bb1ba18e5277305daacc6efafb is preserved as an ancestor; all six reviewed blobs remain identical through integration.

Normal pinned Node24.21.0/TypeScript7.0.2 Host build passes24.958s. Complete strict Host test typing first terminates SIGKILL with an empty log at59.798s; that invocation is INCOMPLETE, not a type failure or PASS. With the same compiler/options and no overlapping local lint process, the complete project subsequently passes exit0 in55.458s; the1158 Host source/test files are unchanged before/after, SHA256 `9410e353994ebfb78e7f1b849641317a9f260b75eda96c9ed394ef90d30c9045`. The earlier signal's cause remains unproven. Fast ESLint passes all five J30/J31 source/test paths without warnings or overrides. Whitespace and the ordinary source-size guard pass:5883 materialized production files,139 unchanged frozen exceptions,800-line limit.

All five complete existing recent-realpath, profile-writer, management-command-store, runtime-source-selection and runtime-source-fingerprints files pass **226/226**, zero failed/skipped/cancelled, exit0 in190.270s on the normal rebuilt Host; log SHA256 `24426a2bc6ffa1c896cf1c879eaaeee8c51550ab119fd285d146a8d71bd03587`. Both original real-child profiler controls (default10000 and explicit50000 microseconds) pass **2/2**, zero failed/skipped/cancelled, exit0 in1.026s; log SHA256 `c4fd8bd6b3c2792c3718944b4f5a0943ac3592f44dbda89718c6366ed0bc6ef2`. These validate Linux behavior and the existing sampler, not a new Windows verdict or repaired native startup.

Before J30, the original protocol cohort passes **63/63** and original ten-file retained Main cohort **216/216**, both exit0 without pending tests on befd plus J29. Their2818-file before/after source/compiled manifests match, SHA256 `25038f24142e26bed52dc0792cb7bafd9ce607b27f2ae5a5e60c9faabf5549ac`; logs `0d267927cb05c9256d5166b0fc7d31879eb81d747872075679181f51e23eba30` and `1378a84013077f1b8d4d67538b1641b4bc0579f15f707cae0505e1dc1be00519`. The existing afterPack file initially returns73/74 because this sparse checkout lacks tracked tools/linux-node-exec. Materializing that unchanged tracked directory, without changing the test or packaging implementation, gives the complete **74/74 PASS**, exit0 in7.240s, log `f853c804a607184524f8f07e2fbb3d0ccc54f734c220eaa1f24966970bc6353c`. The original failed setup invocation remains recorded. This is packaging-contract qualification, not an installed P7 workflow. Full current-source Host, Windows, Desktop/GetTok Native, CodeQL HIGH and Full qualification remain required.
### J32 — observe the current cold Restore refusal before choosing a correction (PRE)

Stage1 existing M09/P5/P8 Restore and initial preparation only; source99fc82c5e623b350b71ace38e7f323664ba3ef92, main314f7affc9eb0c9feaac419c3896e103b11969c3. The unchanged mixed V2 Host control also fails in a complete isolated current-source run:1/1 failed, zero skipped/cancelled, exit1 in42.557s; the original native Open, input, checkpoint, Stop and cold journal equality pass, while Restore returns ok and all observed preparation promises settle without opening the second controlled provider. Its original member budget is15000ms. Separately, the current cold no-allocation initial control records preparation-unavailable under its original1000ms budget; an interrupted observation channel does not provide a terminal verdict for the combined invocation. Neither result establishes deadline expiry as the cause.

First add bounded failure-only diagnostic fields to the existing mixed Restore assertion: current observed time, the existing bounded original-readiness observer, and only the selected member's latest persisted attempt status/reason/claim/no-allocation/timestamps. Preserve the exact assertion, test flow, all clocks, crypto, physical sources and original errors. No new product diagnostic port or recovery behavior. Estimated0 production lines and12 test lines; complexity1/10, reliability9/10, confidence9/10 for improving evidence, not for fixing Restore. Then reproduce the same test and trace the actual refusal. Any correction requires a separate concrete finding, independent exact review and the original positive/negative controls. Preserve the original failed receipts and the incomplete combined invocation.

That unchanged-flow mixed diagnostic invocation ends with a test-child SIGKILL at83.606s, before any test assertion report; source/dist2257-file manifests remain identical. Treat it as INCOMPLETE, not a new product assertion result; the earlier complete current-source failure remains authoritative. For the separate cold-initial case, attach a read-only rejection observer to the existing RuntimeOwner.prepareSession flight and return that exact flight. Bound observations to four entries containing only the operation kind, observed time, original deadline, known typed code/reason and first compiled module/line. Preserve the actual promise rejection and all clocks. This supplies the currently hidden cause without changing product behavior or creating a new diagnostic API.


### J33 — retain the independent Desktop descriptor bound in the shared physical reader (PRE)

Stage1 existing protected source/profile boundary, M15/P5/P8; source99fc82c5, main314f7aff. The canonical Host run records both sync/async physical capture controls rejecting neither role at their old256KiB+1 expectation. History establishes a deliberate host-profile expansion:51456f73 to16MiB,9b41315f to64MiB, corresponding Main writer e6d299a5, b783e48f64MiB negative and c0708217300KiB positive through the actual Host reader. Retain that accepted64MiB Host limit. Conversely, before shared-reader consolidation9810c204, loadDesktopBackendDescriptor independently refused named/opened size above256KiB, read at most cap+1 and rechecked actual length. The consolidation documentation promises to preserve this cap. No descriptor-specific expansion or positive above256KiB was established; the current Main oversized-descriptor test also fails on schema and cannot prove physical size enforcement.

Restore the descriptor's256KiB bound in the existing shared reader with one role-indexed maximum helper used at all three existing sites: stat cap, post-read byte cap and async cap+1 allocation. The sync original-size+1 allocation remains bounded by both preceding stat checks. Preserve captured/frozen role, UTF-8 and permission differences, SHA, identity, growth/refusal, sticky loss and all source guards. Update only the existing two sync/async role-loop tests to use64MiB for host-profile and256KiB for desktop-descriptor, real exact-cap/cap+1 valid JSON and matching SHA, with explicit physical size assertions. No malformed-payload substitute, new public policy or storage abstraction. Approximately8 production and6 test lines; complexity2/10, reliability9/10, confidence9/10. Require independent exact review, both complete physical controls, the original Main descriptor/writer boundaries and strict Host build/test types. Run the64MiB controls sequentially without another local heavy test.

### J34 — observe the actual material-pair boundary in the existing synchronous-source control (PRE)

Stage1 existing bounded synchronous OpenCode source observation, same source/main. The full cohort's runtime-team-host test spies on public PreparedRuntimeProfileIdentity.prototype.digest and sees zero because the retained implementation reads both private material digests inside static readMemberPairs. This actual production boundary is invoked by createMemberEntry and validates base/effective proofs before and after metadata, followed by original-owner recheck. Change only that existing spy target to PreparedRuntimeProfileIdentity.readMemberPairs, still calling its original implementation. Retain the positive nonzero count, equality of one versus three nested reads, a fresh later observation, one provider allocation, physical Header rename refusal and irreversible observed loss. Existing separate base/effective proof mutation controls must also execute.0 production lines,1 test line; complexity1/10, reliability9/10, confidence9/10. Require independent exact review and the original complete observation controls; no test-only product hook or skipped physical check.

J32 diagnostic refinement: the first complete observed cold-initial run fails1/1 in5.965s with preparation already fulfilled, claimed=true/noAllocation=true and no preparation rejection. Add the same bounded observer at the existing RuntimeSessionPreparation.open consumption boundary, associating only its actual original deadline via a test-local WeakMap. Return the exact original promise or rethrow the exact synchronous error; preserve all assertions and clocks. This distinguishes preclaim preparation loss from an allocation refusal instead of guessing from the projected no-allocation status.

### J35 — qualify exact original capture replay through the existing live Add response (PRE)

Stage1 existing M10/P5/P8 live membership; source99fc82c5, main314f7aff. The canonical cohort's NDJSON roster and captured-run OpenCode controls both pass their first real target capture, then incorrectly expect liveRosterPending. The actual projection changed deliberately in28b1fb49e603f3820fa4fd7d144dbe4d09c54adb: captured/preparing records with their persisted capture return the original private liveRosterCapture.7270fb09 only moved that projection to the shared helper. Owner lookup still checks original principal, full payload fingerprint and requestDigest under the original store fence. Both same capture replay and wrong captureDigest continuation return the exact known capture before setting continuation, tracking opening or invoking model/native preparation. The private response contract permits this bounded original view without granting continuation authority.

Update only these two existing expectations to deep equality with their first successful capture response. Assert that the original captured journal bytes, saved roster and allocation count remain unchanged; retain zero model preparation on the foreign-digest case, then execute the existing exact-digest continuation and subsequent membership controls. No product response, command owner, lookup, digest, timeout or admission change. Approximately12 test lines,0 production; complexity1/10, reliability9/10, confidence9/10. Require independent exact review, both complete original scenarios and unchanged type/lint gates. Preserve the original full-run failures.

### J32 — cold-initial semantic fixture keeps the exact original clock (correction PRE)

The complete observed current-source run now proves the refusal: consumption at1797031586583, original deadline1797031586500, hold/opening-original-lost at launchPreparation.js:206. Real preparation succeeds and claims the attempt, but consumption is83ms past the unchanged1000ms fixture budget. This is a correct expired-original refusal, not evidence that cold recovery can ignore its deadline.

Use the existing test-suite pattern of scoped Date plus setTimeout mock timers only after actual cold metadata checks, immediately before this controlled-provider runtime.open. Keep all real KDF, files, Header, source and authority checks. Retain the exact original prepareSession flight, signal when its actual preparation begins, advance the logical clock17ms, and await the original RPC. Assert the persisted start time and deadline are exactly the captured logical start and start+1000; compare the actual preparation evidence deadline too. Settle the remaining original983ms timer after successful allocation, reset clock in finally before actual cleanup, and preserve the test's real30s limit. No production timeout or model/native latency claim changes. Approximately15 further existing test lines; complexity2/10, reliability9/10, confidence9/10. Require independent exact review and all existing initial-member warm/cold/partial/expiry controls. The original real-clock failed receipts remain failures.

J35 follow-up PRE: the corrected14-case observation/roster cohort completes13 PASS/1 FAIL, zero skips/cancellations,203.312s. All12 selected observation controls and the complete NDJSON roster scenario pass. Captured-run OpenCode now passes exact capture/foreign-digest boundaries and runs/closes the actual controlled failing model probe once. Its later assertion omits the existing uncontinuedCapture field. Commit268145629090e3920b03158e8009a6acb7eac640 deliberately retains this exact original capture only on rejected receipts without publication, after confirmed target/probe cleanup. Extend the existing exact expected object with uncontinuedCapture:view from the first successful capture; preserve every subsequent held/resourceReleased/no-readiness/roster/peer-custody/no-allocation and idempotent-replay assertion. One test field,0 production; independently reviewed contract. The13/14 result remains failed until the entire corrected scenario completes.


### J36 — qualify the existing embedded client capture observation before a product change (PRE)

Stage1 existing M15/M17/M18/P8 native startup/currentness, source99fc82c5e623b350b71ace38e7f323664ba3ef92 and main314f7affc9eb0c9feaac419c3896e103b11969c3. Current WinARM job150365221450/run48893296745 fails the unchanged original120000ms startup/input contract with0 model requests. Its J31 CPU artifact16580092790 now fits the unchanged16MiB cap at50000us; it attributes substantial sampled time to physical Header and Team writer families, but covers the entire first Host including input observation and cleanup, with overlapping classifications. It does not prove startup-only cost or the benefit of a particular optimization. Source inspection finds captureClient entering two complete currentness observations around synchronous private-reference/config capture, before any client creation or await.

First change only the existing Main hostOpenCodeV2EmbeddedMember.test.ts fixture and behavioral controls. Exercise the actual EmbeddedMemberProvider and captured owned.readNativeEffectivePermissions through its existing controlled server/client ports; provide an explicitly TEST-only observation port, count outer/nested scopes at the first existing isOriginalLive callback, and verify client/native read callbacks remain outside the scope. Preserve the actual callback/result and include a fresh second read. At that actual server callback, owner loss or an outer closing guard failure must refuse any new client. Original callback errors and a real pre-aborted AbortSignal.reason must retain exact identity even if the TEST outer observer also fails while closing. This controlled port qualifies consumer wiring/error precedence only, not physical Header/Team authority, native startup latency or vendor execution. Existing real producer tests remain responsible for material/header/original/callback/reentry/async/sticky-loss semantics.

No production edit until a completed RED run of these controls and independent design review. Any later candidate is limited to this existing provider file: one synchronous wrapper around its unchanged capture body, with existing entry/final guards retained, scope closed before client creation/await, and a body-failure holder preserving exact original body/abort errors while an independent outer guard failure retains the existing unavailable surface. No new harness/product hook, deadline change, cache, authority across await, fallback or gate waiver. Estimated90–150 existing test lines first and10–20 production lines only after RED; complexity3/10, reliability8/10, confidence8/10 for wiring, no startup-fix confidence claim. Require focused actual RED/GREEN, the original complete Main file and relevant producer controls, strict typing/review, then normal native qualification. Tests/builds remain serialized by the root agent.

### J32–J35 — reviewed bounded publication and current qualification limits

Final independent combined source review APPROVED production reader12d38a824bf8e60c21f8d982e8f657b5632de9c2, bootstrap testb8ad2198ed1b4ad34610774e7f8461adbef3ca2d and Host testbd2da9e780d0fd2976015a2fb2c7710ad8734cd7. The final Host delta from separately approved01b479a26a64079609fd47443b37c4e0387b686f is exactly the one uncontinuedCapture:view field. No product deadline, authority, source currentness, readiness or admission guard changed. Preserve concurrent a058528bb6d024c3429f0fe7c6567c7744ac6892 as ancestor: it only adds bounded attached/nativeReady/custody/sealed flags to the existing GetTok output-proof failure message. All three reviewed blobs remain identical after fast-forward integration. J36 above is a planned test-first investigation; its product change is not included in this publication.

On99fc plus these unchanged owning-source files, normal pinned Node24.21.0/TypeScript7.0.2 Host build passes in21.127s. Both full physical role/cap cases and the corrected cold-initial case pass3/3, zero failed/skipped/cancelled, exit0 in7.867s. They use real exact64MiB Host and256KiB descriptor files, valid JSON/digests and cap+1 negatives. Source/test/dist2257-file manifests match before/after, SHA256 fce3ec1f51385b7d5616c8de735c98a15750bce8c9d0b174f4544ecd04033d59; log2f4b0966bae9c522d7b27797ca69865604501e445aadb5f5021310d3536b18e8. The cold case's logical17ms clock is semantic qualification, not a real one-second performance result; its prior measured83ms-late consumption failure remains recorded.

The selected actual observation/roster cohort completes13/14, zero skipped/cancelled,203.312s: all12 real producer observation controls and the full NDJSON roster scenario pass. The OpenCode case fails only when its expected rejected receipt omits the retained uncontinuedCapture field, after reaching the original controlled probe once and preserving the earlier capture negatives. Manifest2257 files matches, SHA256 a80ba5e25f66bdae1728cd992431021c9fbc0226948ae706bf2f62402cc92a1e; logb9960c9432742fc35b4b3bee7a678418cbe5676aa990da7b75fd2496dc40f5fd. The reviewed one-field correction is not yet a terminal PASS: subsequent combined and standalone invocations receive test-child SIGKILL before assertion verdicts, at10.977s and57.680s. The initial observation invocation likewise receives SIGKILL; keep these INCOMPLETE and do not rewrite13/14 as success. The separate mixed Restore remains unresolved; its original complete current-source failure is not replaced by later diagnostic invocations killed before their assertions.

Fast ESLint passes all three changed source/test files with zero warnings and no overrides. The unchanged source-size guard passes5883 production files,139 frozen exceptions,800-line cap; whitespace passes. Complete strict Host test typing is attempted twice with unchanged1158-file before/after manifest e4abc029390ad810087f8a6102cd284064c920fcd99dfbde6d5d0ad2b7d65b2b: both terminate SIGKILL with empty logs (8.429s using GOMEMLIMIT128MiB;32.712s using64MiB), so no complete current test-type verdict exists. The two original Main descriptor/writer files stop after43.195s with ERR_IPC_CHANNEL_CLOSED and no test summary; that attempt is also INCOMPLETE. The signals/channel loss do not establish an assertion or TypeScript error, and their external cause is unproven.

Current99fc WinARM native run48893296745/job150365221450 still fails: open150964ms, original attempt134478ms against120000,0 model requests and no input terminal; cleanup is confirmed. J31 now yields a bounded8833805-byte50000us CPU projection with rawDiscarded=true. Its Header/Team sampled costs cover the entire first Host, overlap between classifications and are not startup-only measurements. The old canonical c824 receipt records2819 top-level passes/11 failures but no terminal/after manifest after the C10 timeout; its namespace-local PID lacks a namespace/start-ticks identity, so later absence in a different tool namespace cannot prove liveness or death. No external process was signalled. Fresh complete current Host, applicable Windows/Desktop/GetTok/native/P7, strict types, security including the unresolved CodeQL HIGH, and Full qualification remain required before the requested normal merge.


### Parallel follow-up integration PRE — ready cohort and V1 cleanup only

The independent follow-up checkout integrates published `a345e68c8350150256d474b1ef4fd92d66004a99` and preserves its published source, bootstrap, runtime-host and diagnostic changes, including the J36 plan. Only two previously reviewed test corrections remain distinct: `launch-cohort-ready.test.ts` and `opencode-management.test.ts`, approximately29 inserted/8 removed test lines, no production edit. The original c824 canonical checkout and its incomplete execution record remain frozen. Backups of all five prior unpublished files and their exact diff/manifest are retained outside this checkout before integration; no concurrent workdir or branch is reset.

**Retained ready-cohort control, M02/M09/P5/P8.** Keep the first structurally inconsistent alternative source and its `restore-journal-corrupt` refusal. Then make the alternate retained source binding and its `restoreSelectionFingerprint` internally coherent, preserve the original cohort witness, require structural validation to succeed, and require cold reopening to refuse specifically with `hold` / `cohort-ready-record`. Keep all positive Restore publication, replay, cold-read and unchanged-byte assertions. This separates two independent checks without relaxing either. Existing reviewed test blob `92fd368ff0528c7ce090271b2135f3f88accd270`; complexity2/10, reliability9/10, confidence9/10. Requalify the complete file against the integrated production build.

**V1 cleanup semantic control, M15/P5/P8.** Keep the original1000ms management budget and real protected-material derivation. In this existing mocked-native cleanup case only, retain a scoped logical clock, record each original catalog deadline, advance17ms while actual preparation awaits and assert the same absolute deadline at native run. Preserve both unknown/revoked modes, original close barrier, revocation after close starts, repeated unknown refusal, no replacement work and exact cleanup ownership. The existing adjacent queue-expiry control is unchanged; it also uses a logical clock. The old c824 `held` failure during preparation supports a timing inference, not a measured KDF duration or a demonstrated product cleanup defect; this semantic fixture is not one-second wall-clock qualification. Existing reviewed test blob `c187faaff08e5da69c6f79e81adeeb84c8ad1c3b`; complexity2/10, reliability9/10, confidence8/10. Requalify the complete V1 management file and seek strict typing without changing compiler options.

The unpublished parallel99fc cap fixture assumed one64MiB bound for both physical roles. J33's historical producer/reader analysis supersedes that assumption: Host profile64MiB and Desktop descriptor256KiB are distinct retained contracts. Keep a345's role-specific product helper and both exact-cap tests; do not republish the obsolete parallel fixture or count its2/2 result as qualification of the corrected descriptor policy. Likewise preserve a345's actual member-pair observer, stronger exact captured-response/journal/roster assertions, failed-probe `uncontinuedCapture` and cold no-allocation semantic clock. The earlier parallel live-Add1/1 PASS is useful historical evidence but does not qualify a345's additional whole-file assertions.

Before this integration, the two remaining complete files pass16/16 on99fc, zero failed/skipped/cancelled, exit0 in14.199s; log SHA256 `66c44913f1ac3520d12a480df679f33a63c02efc850c4af57596cccb3f948d1b`. Source/test/dist/dependency/alias/Node manifests remain identical around that execution. The final four-file fast lint passes6.289s; full strict Host test typing remains INCOMPLETE after two SIGKILL attempts with no TypeScript diagnostics, and a narrower four-root attempt also receives SIGKILL. No signal is treated as a compiler verdict. Temporary type-diagnostic configs are removed. Rebuild the integrated Host, run the two complete remaining files and current a345 bootstrap/live-roster controls, review the exact final delta independently, then publish with a compare-and-swap branch lease preserving concurrent commits. Complete current-source Host, native platforms, Desktop/GetTok, security and Full qualification remain gates before the authorized ordinary merge.

**Rejected performance candidates, no product change.** Two independent call-graph reviews reject wrapping the whole `prepare.call` in either `launch.authorized('control', ...)` or `launch.store.fenced(...)`: the former introduces the wrong profile-principal grant for native actions; both move synchronous Runtime member reads/locks inside Team, reversing the explicit Runtime→Team contract. The retained Team wrapper can additionally throw in its post-callback original check after creating a preparation flight but before assigning `opening.flight`, leaving abandonment without its handle. The whole-case CPU sample projection does not justify that change. A separate review rejects replacing fresh Windows JavaScript canonical checks with a retained native-path witness because native final-target identity does not preserve the existing full-path alias refusal. Keep current guards and lock order; these are source-established risks, not reproduced incidents.

### Parallel fixture publication — exact review and incomplete current execution

Independent integration review approves the exact two blobs above on a345: both Restore validation layers and every positive/replay/provenance/cleanup/no-allocation/budget assertion remain. The V1 management and retained Restore/readiness product files are unchanged from99fc. Published a345 bootstrap blob `b8ad2198ed1b4ad34610774e7f8461adbef3ca2d`, runtime-host blob `bd2da9e780d0fd2976015a2fb2c7710ad8734cd7`, and role-bound reader blob `12d38a824bf8e60c21f8d982e8f657b5632de9c2` remain untouched. The complete a345 ledger is retained as a byte-for-byte prefix.

Two subsequent full strict Host build attempts on a345 receive SIGKILL without diagnostics; both source/output manifests stay identical, so no current-source successful build is claimed. The first lasts14.840s. The second resource-diagnostic invocation takes19.719s including its wrapper, records494820KiB maximum RSS, and retains all original compiler options; this observation alone does not prove the signal's cause. Independent source review permits a narrower strict compilation of the single changed reader and its imported closure solely to prepare a current runtime for scoped tests, with original strict options and exact output auditing. That attempt starts but execution control is lost when the environment disconnects and reports offline. Its actual terminal status and output delta remain UNKNOWN; it is not a PASS and no outputs are used for qualification. The temporary delta-build config and checkout remain frozen pending recovery.

Because the reviewed fixture corrections are already backed by the historical16/16 result and their exact source review, save the bounded three-file change through GitHub rather than lose it with the unavailable executor. The API-produced test blob SHAs must equal the two independently reviewed local blob SHAs before any tree/ref update. Preserve the current parent, update only these two tests and this appended ledger, and use the exact expected branch head with no force. This publication is an in-progress recovery commit, not completion of current E2E or permission to merge without remaining gates.

A separate audit corrects the interrupted canonical coverage denominator: pinned Node24 globally sorts the selected278 files. The last observed runtime-team-host file is217, leaving61 whole files and57 statically expanded cases after its C10 revoke=false stopping point without emitted results. All278 remain in the current canonical set. Run the untouched tail in terminal, unfiltered serial batches before the remaining full-file cohorts; do not count partial c824 records as a current complete pass. The selected-file V2 and real-child C10 traces still show whole-test cancellation while their original operation deadlines remain live; no timeout increase or logical-clock substitution for those cross-process controls is justified. Full qualification, current native/Windows/Desktop/security results and final independent review remain outstanding.

### J36 — completed actual consumer RED and bounded production correction (PRE)

On a345e68c8350150256d474b1ef4fd92d66004a99, the unchanged provider242118d6002590b559c89e34bd55e3e98936f719 and reviewed Main test44b41e95663fda876b82ffcbd1a2a8da818438fd complete the five selected controls with5 FAIL/5 selected, normal exit1, no execution errors,15.465s. Nine unselected tests are skipped by the explicit filter, not qualified. The first three controls reach the actual native-reference callback with depth0/outer2/nested0; callback/AbortSignal error identities pass but the expected conflicting outer close never runs.4168 source/dist/direct-dependency/test/config files are identical before/after, manifest4caa8b1dd343b47e040450e006b615d6e4dc3e80f3637d6f9fea48bff8704d36; loga82931f88c27c38d2302db417c0c8fd6c97340989a5c74da3f21f369cdec56fa. This is a causal wiring RED, not a native latency measurement.

Independent test/design review approves the bounded next step: preserve the existing capture body byte-for-byte as private readClient; have captureClient use the existing observePrepared only when available. Retain an explicit body-failure holder so the exact original callback/abort throw survives an outer closing failure, while an independent outer guard failure keeps the existing unavailable error surface. The synchronous scope ends before returning wire/check/attest to either original caller, therefore before client creation, native IO or any await. Both original assertCurrent/check boundaries, absolute deadline, signal, native-reference identities and later standalone attestation/disposal guards remain. Approximately17 production lines in this existing file, no cache or product API. Require independent exact review, five-control GREEN, all14 original/added Main cases without skips, normal Host build and strict type/lint/source-size gates, followed by actual current native qualification. No startup success is inferred from the local tests.

### J32 — observe the existing mixed V2 Restore preparation and consumption (follow-up PRE)

Stage1 existing M09/M15/P5/P8 checkpoint Resume, candidate a345e68c8350150256d474b1ef4fd92d66004a99 and main314f7affc9eb0c9feaac419c3896e103b11969c3. The unchanged current mixed Host V2 scenario completes1/1 FAIL in42.557s: initial Open/input/checkpoint/Stop and cold journal checks pass, selected Restore returns ok:true, but the controlled native factory remains at one allocation after the original launch settles. Later diagnostic invocations end SIGKILL before the final assertion and are INCOMPLETE. Source trace shows the existing launch owner catches preparation/consumption errors and resolves its completion, so successful Restore RPC alone does not locate the refusal. No timeout cause or product defect is inferred.

Add only bounded call-through observation in that existing runtime-team-host.test.ts case immediately before the selected Restore. Match the exact target/reference/source binding; observe RuntimeOwner.prepareSession, its original result/settlement, and the issued RuntimeSessionPreparation.assertCurrent/open methods. Preserve original arguments, flight, promise and thrown object; never call extra guards, replace authority, change clocks or skip allocation. Record at most12 scalar phase/time/deadline entries, suppress repeated successful currentness observations, and retain only typed error codes/reasons plus bounded relative compiled stack sites. Reuse the existing final assertion message; preserve all assertions and production code. Approximately90–120 test lines, complexity2/10, reliability8/10, confidence9/10 for phase observation only. Require independent exact review, strict Host test typing and a serialized rerun of this unchanged scenario. A fulfilled preparation followed by an internal pre-consumption guard refusal may remain opaque; elapsed wall time alone is not proof of deadline failure. This diagnostic is not a timeout fix or native qualification result.


### J32 — correct the diagnostic Runtime-binding projection after a completed failure (PRE)

After the normal J36 Host build and complete strict Host test typing pass, the isolated mixed V2 Restore with diagnostic blob46add2660cb29f9ca5fd14ec037468819ff9ee55 completes0/1 PASS, normal exit1,38.994s, zero skipped/cancelled. Its2650 owning source/test/dist/metadata inputs remain unchanged (aggregate e5b9b25a9ab22971f4d19e648cf5191f631875a25d8648a6679583b21898ab73; log81a8b50f43453fdccb85ff9a40c7485c04ca32d0a571e3e720936055567c37e4). The assertion retains opens1 versus2 and failed/preparation-unavailable, claimed:false/noAllocation:true; observation331ms after the15000ms attempt cutoff alone does not establish the cause. Both readiness and restoreEvents are empty.

Read-only source review finds a concrete observer mistake: endpoint.binding is DeliveryBinding with teamName, while the actual Runtime restore source is normalizeBinding(delivery), exactly backend/team/run/member/generation. Deep equality against the wider endpoint object therefore never selects this Restore. Correct only that comparison to the existing normalizeBinding(originalBinding); retain equality of every Runtime identity field, exact reference and target predicates. No product change, extra authority read, clock change, deadline increase or assertion relaxation. One diagnostic expression; complexity1/10, reliability9/10, confidence10/10 for the projection mismatch, no Restore-fix claim. Preserve the failed receipt and require another single normal isolated attempt on the corrected frozen test; an empty observation still cannot by itself prove that preparation was not entered. Integrate the parallel de121cf3 test-only successor and its complete ledger prefix first; J36 source16a911/Main44b41 remain byte-identical.

### J37 — carry the existing MCP-build prerequisite from dependent PR1330 (PRE)

Stage1 existing native app lifecycle qualification only. PR1330 remains open at6630ed971dad56cd2efe55d323618878a671924f, one successor to the already integrated608cbae2. Its sole delta is nine test lines: resolve the real current MCP launch specification in an explicit120000ms preparation stage before fake-server/harness creation. The build owner already has the same120000ms build budget; the ordinary harness still resolves again, checking source fingerprint and output hash. This separates cold compilation from the existing30000ms harness setup stage; it does not qualify cold compilation plus setup within30000ms or establish faster native startup.

Independently reviewed scope is only the import and eight-line prerequisite in the current OpenCodeLocalProviderAppLaunch.live.test.ts blob75951f0208c3d73c717f1703610701444ab35dd7. Preserve its newer isolateRuntimeData and diagnostics/cleanup changes; never replace it with the older whole PR1330 blob. The existing pending-operation owner, failure/cleanup join, case timeout, native/model/Stop/lane assertions and all current bundle validation remain. Nine test lines, zero production; complexity1/10, reliability9/10, confidence9/10 for prerequisite ownership. Require exact diff review and current type/lint/live qualification. The dependency's current Full/CodeQL/macOS-native successes are distinct from its cancelled Darwin-x64 packaged job and queued packaged full gate; neither cancellation nor queue is PASS, and PR1330 is not yet merged. No workflow, protection, release or product timeout is changed.


### J32 — trace the existing inline-key Restore preparation phases (PRE)

The corrected exact Runtime-binding observer (Host testdfea28f1a50b8ccd9b481d2d8470b294bdddbeaf) now selects the actual Restore. On integrated de121cf3 and unchanged J36 production/dist, a single normal isolated run completes0/1 PASS, exit1,37.612s, no skips/cancellations or execution errors.2650 before/after inputs match (aggregate b9fdd722dfe727083d816edda1572737804c08523a296b2aa3a751a681693b4e; logc1a2e97dfb28c24ffd7a62f7c39978ef66b7f08fe282f7232352fdd25f6fca25). The actual prepare starts117ms after attempt admission and rejects15012ms later,129ms after the same15000ms cutoff, with TeamLaunchError hold/opening-original-lost; settlement is confirmed, without prepared/current/open events. This establishes preclaim refusal after expiry, not the inner operation responsible or expiry as the sole original-loss condition.

Independent owning-source traces find no outer claim/settlement wait cycle: Team awaits public reservation.result/settlement, which settle before claim, not pending.completion/pending.settled. This inline V2 Restore has needsLauncher=false, so the adapter registers no launcher settlement dependencies; the KDF queue releases work from the actual crypto callback rather than a launch claim. Neither changing claim ordering nor replacing fixture clocks is justified by this evidence.

Extend only the existing selected mixed-test observer through three actual public preparation stages: PreparedTeamModelIdentity.prepare/token, PreparedOpenCodeAccount.fresh, and PreparedOpenCodeV2MemberBinding.prepare. Match the selected Runtime request/profile and the actual returned nominal proof/token; do not reconstruct tokens or invoke extra guards. Return each exact original promise/flight/value and preserve original arguments/throws. The token interceptor observes only its existing call to join the actual management profile without publishing it. Record only fixed scalar start/ready/reject phases and existing sanitized error fields, retaining the twelve-event cap (twelve distinct events on success). No source/profile/token/credential/checkpoint payload is emitted. Approximately80–110 local test lines, zero product lines; complexity2/10, reliability8/10, confidence8/10 for locating the inner stage. Require independent exact review, strict Host test typing and one serialized original-budget run before any product or fixture correction. This is bounded diagnosis of an existing Stage1 Restore failure, not a new product API, native-qualification claim or permission to relax guards/deadlines.


### J36/J37 — reviewed bounded consumer correction and current qualification

The final J36 provider blob16a911f30354c6abe63745eef38d6657e8eaca12 and Main test44b41e95663fda876b82ffcbd1a2a8da818438fd are independently APPROVED. Removing the17-line capture wrapper and restoring the original private method name reproduces the prior provider body exactly. Both original consumers now capture their native references inside one existing synchronous observation; client creation, native work and asynchronous completion remain outside. No source/permission guard, absolute deadline, custody transition or public API is removed. The body-failure holder preserves the original callback/abort error even when the test's independent closing guard also fails.

The actual-consumer RED above is followed by five selected GREEN controls (exit0,15.623s; logec5e6ff248c730f652ca97b7d27d72d8c34f8d162bfe8369c8f0e4189dd88f74), then the entire Main file **14/14 PASS**, zero skips/cancellations, exit0,33.393s (log30556837010e5526440533259008acef7ec96db0748f96252040a16d38e4d37b). Their4168 source/dist/dependency/config inputs are unchanged (aggregate3a7bbebb0297fe7ed99dd372ae17764d14f9815d99a3cd33b34a9c663506a528; manifest JSONc849241081fed4c7a22b38b3f85657045d17bc00f1e441b8e3249c900d071cfc). The five selected cases are included in14; do not count them twice. The TEST observation port establishes real consumer wiring, original error identity and refusal before client/native creation; it does not substitute for physical authority or prove native startup latency.

The normal pinned Node24.21.0/TypeScript7.0.2 Host production build passes22.522s with zero diagnostics; emitted dist changes are expected. The complete strict Host test project first passes47.233s on the original J32 diagnostic. After integrating de121cf3 and the final J32 inner-phase testb9f6be6880ac2feeb99728fc3e5172ed8028c341, that complete strict project passes again48.602s, followed by fast lint5.559s, both zero diagnostics. The latest4774 source/dist/test/dependency inputs are unchanged (aggregate02ec4e2b90a9e2d3a40dd1d795f040f8abb63d8aa4abe55f8ff8c7ce82d8f18f; manifest JSONc9a40fc457e6f79f55e70412aadeb53e3d9cabcf042fc509817c688525851aed). Compiler strictness/configuration are unchanged; serialized resource settings are GOMAXPROCS1/GOMEMLIMIT128MiB/GOGC25 and the recorded Node heap bounds, with no CPU-affinity override.

The entire existing Main agent-backend strict type project passes61.022s, all four then-current edited source/test paths pass fast lint8.897s, and the ordinary source guard passes1.668s:5883 materialized production files,139 unchanged frozen exceptions,800-line limit. Their10352 inputs are unchanged (aggregate069936b613f692dd967af8c3cb6dad595ba403f96741570a1aa5a2fbf92b5792; manifest JSON8f1ab866e6b06fff30a35c53cd18c28d6c0ce8be0092abdb1879406d45cf8ef4). The later Host-test-only inner diagnostic is covered by its latest full strict/lint results above. These scopes are not full Desktop typing or Full qualification.

J37's current live test25d3e129a1cfdf941a89ca4d26041eef7a091de4 is independently APPROVED: removing only its nine imported/prerequisite lines exactly reconstructs75951f0208c3d73c717f1703610701444ab35dd7. The newer PR982 isolation/cleanup/diagnostic changes remain intact. Its live/native result remains pending. Dependent PR1330 remains open at6630ed971dad56cd2efe55d323618878a671924f. Full, CodeQL, native macOS and the Windows x64/ARM64, Linux x64 and Darwin ARM64 packaged jobs succeeded; Darwin x64 job150322082206 in run48816451090 was cancelled after two lengthy package builds and approximately58 seconds of UI work, and its full gate remains queued. The cancellation is consistent with the existing90-minute job budget but the retained artifact has no direct timeout annotation. One normal rerun request after fresh state verification returned HTTP403, “The workflow run containing this job is already running”; no rerun started. Preserve the current workflow and retry only when eligible, without cancelling the queued gate or changing its budget. Neither prior successes nor the imported nine lines mean PR1330 has merged.

### J32/J33/J35 — terminal integration results and remaining original refusals

The complete de121cf3 cohort-ready and OpenCode-management files pass **16/16**, zero failed/skipped/cancelled, normal exit0 in15.177s on the rebuilt J36 Host. Their4472 source/dist/test/dependency inputs remain unchanged (manifest JSONa3820164fdd3917b4a3bf50e64f2970cc60c2e9cdcd2266e23ee24de1be09ac0; logb96596b61c5ba4175c7b453b057a8730afb96b2a608669a501651f05033e6865). This is fresh qualification of the incoming two-file delta, distinct from its earlier historical16/16 receipt.

The selected captured-run OpenCode live Add case now completes **PASS** in16.131s, including the final exact uncontinuedCapture assertion and later refusal checks. The paired selected-file checkpoint V2 Restore case reaches its unchanged30000ms whole-test timeout and is reported testTimeoutFailure/cancelled at30.157s. The combined invocation exits1 normally, one PASS and one cancellation, no skipped cases; loga0bf8e787805e5420bb453b9a29a07ea3020b871967b20e951ff27cb93b63cac and the same unchanged4472-input manifest. This closes the earlier J35 final-assertion failure; it does not make the pair or the full Host cohort PASS. The selected-file case's timeout covers fixture/admission, initial Open, checkpoint, Stop, cold restart and Restore; the artifact does not identify which stage expired. No deadline increase or claim that Restore was reached follows from it.

The original mixed V2 Restore with final bounded inner-phase diagnosticb9f6 completes **0/1 PASS**, normal test exit1 in39.689s, zero skips/cancellations and no interrupted execution. Its2650 source/dist/test/metadata inputs are identical before/after (aggregatefb83f32465b007a4a2efd7bc236b9d7a2bdcc156d9960802ff29ad6f3a4ff56a; manifest JSONe210864aadc53beab971d5d1e6f46e16a3b36985df0c80332ec649cc3d97091b; log191bbae246fb355f6b3ca6125bb602f73851cb2dde18adbface7f529f8e60ea0). Seven real scalar events show prepare, profile-start/ready, account-start/ready, prepare-reject and confirmed settlement. Profile readiness to account start takes8262ms; account start to readiness1912ms; account readiness to rejection1552ms. The account is ready with1527ms remaining, then opening-original-lost is observed25ms after the original15000ms cutoff, before member-binding preparation or native allocation. These intervals include guards/queued/other work; none is an isolated KDF measurement, and expiry is not proved to be the sole original-loss condition. Existing Open/input/checkpoint/Stop/cold-journal assertions remain passing before the final opens1-versus2 refusal.

Two independent read-only reviews reject wrapping assertPreparationCurrent in the existing observe as an optimization for this actual inline V2 Restore. This route has neither a V1 probe nor file-readiness handoff; its body calls the local full assertCurrent once, while launch/readiness/Runtime owners retain their own checks. The proposed wrapper would replace one local full check with two without coalescing those independent owners. No such product change is made. Existing whole-prepare Team fencing remains rejected because of original-principal, lock-order and flight-custody hazards. Any next optimization needs an observed real repeated boundary and retained negative controls, not an artificial RED or a larger budget.

The two complete original Main descriptor/writer files finish **50/51 PASS**, normal exit1,97.458s, no execution error. writeImmutableHostSnapshot passes8/8; desktopBackendFeature passes42/43. Its existing finite-IPC case fails at initial-start: expected a successful original launch/admission, received code:hold. The cap/digest/symlink/POSIX/Windows descriptor controls pass; that separate initial-start refusal has not been attributed to J33. The10100 source/dist/test/dependency inputs are unchanged (manifest JSONe561c359739bcff1332e4edc11950794fa1041548ea0b67fb4ad0e88e1365cd0; log5711ff3e2920c036e004e371941110777c0902602bf7b14387a278f693be43a2). Preserve this failure and the prior incomplete IPC invocation; do not call the whole Main qualification green.

At the latest de121cf3 CI observation, native ARM64 ownership job150403242071 succeeds, while macOS History job150403247076 fails at startup: its original renderer bridge Boolean Runtime.evaluate receives no response for30017ms. No business History scenario or startup-status call is reached. The retained failure snapshot does not distinguish the first unanswered evaluation from earlier successful false polling. The original artifact SHA256 is8f286369f9a95cfbe6e6e72992627eda9c661cf2644134a42c68c95b0e902f7f; failure JSON34f4fd63c8df937a8b372724fcbb639c81468eec2ac70fef9b336d83bfbc19c3. Queued native/Windows/Desktop/GetTok/CodeQL jobs, current whole Host qualification, the remaining Restore/Main failures, security evidence and Full remain unfinished; independent approval of this bounded batch is not approval to merge PR982.


### Parallel continuation — integrate concurrent a4fa before publishing the Desktop bridge fix

The expected-de121 branch update refuses after another continuation publishes `a4fa3296aff3296fa783f62b0c618a3e956faabf`. That commit already publishes the exact reviewed J36 provider16a911/Main44b41 and independently reviewed bounded Restore diagnosticb9f6 plus the nine-line MCP prerequisite25d3. Preserve that complete commit and its ledger as the parent; the parallel publication below changes only the three Desktop bridge harness/control files and this appended record. The previously constructed e7991261 object was never published. No concurrent workdir, provider proof, test assertion or prerequisite is replaced.

The following parallel records were prepared and qualified on de121 plus the exact J36 source before this concurrent publication. Their source scopes and historical failures remain explicit. References to J37 in these records identify the parallel Desktop bridge work; the earlier main J37 remains the MCP-build prerequisite. Current a4fa already provides the completed inner Restore phase trace above. It supersedes uncertainty about the observed account-ready boundary: reuse that exact trace and inspect its profile-ready-to-account-start gap before adding another diagnostic layer. The old five-case receipt does not qualify the newer b9f6 test bytes.


### J36 integrated continuation PRE — preserve the recovered synchronous client capture

After executor recovery, the source workdirs under /workspace/scratch remain available; the independent /tmp follow-up checkout and its unarchived diagnostics are gone. The disconnected strict delta build therefore still has no recovered terminal result or output qualification. A new independent checkout starts from published `de121cf3bf536251c4002bbc9c573e559ae60e66`; its source is reconstructed from Git, with its own dependency directories and Host/ledger/controller workspace aliases pointing into this checkout. The controller's actual runtime entry is its unchanged tracked `src/index.js`; no missing controller-dist build is invented. Rebuild the unchanged ledger and the complete Host normally before running current-source tests.

Recover only the two exact J36 files already described by the existing plan: provider blob `16a911f30354c6abe63745eef38d6657e8eaca12` and Main test blob `44b41e95663fda876b82ffcbd1a2a8da818438fd`. An independent source review approves their17-line provider wrapper: the unchanged synchronous client capture runs inside the existing prepared-material observation, which exits before client creation, native custody work or awaits. Preserve all original currentness, abort, absolute deadline, server/pin/session/endpoint checks, every later pre/post-await check, cleanup and error priority. No physical Team frame, new grant, authority substitution, persistent cache or budget change is introduced. The five added consumer cases require separate captures, exact owner/outer-guard refusal, no native/client work after loss, and original callback/abort error identity if observation close also fails. Approximately17 product lines and125 test insertions/3 deletions; complexity3/10, reliability8/10, confidence8/10 pending actual current Host/native behavior.

The recovered complete Main test receipt is terminal exit0,14/14 PASS with no name filter,33.393s, completed2026-12-12T00:10:16.864112Z. Its4168-row before/after manifests match (`c849241081fed4c7a22b38b3f85657045d17bc00f1e441b8e3249c900d071cfc`), include both exact source hashes, and its raw log hash is `30556837010e5526440533259008acef7ec96db0748f96252040a16d38e4d37b`. This qualifies that complete consumer file on the recorded a345-plus-J36 source; it is not a measured startup improvement, complete Host result or native E2E PASS. de121 changes only the two independently reviewed ready/V1 fixtures and ledger, so the published provider/source baseline is unchanged. Verify exact integration and inputs, run normal strict builds/types and relevant untraced original Restore/native cases, then qualify the previously unexecuted canonical tail with preserved timeouts. Keep current full CI/security/native/Desktop and final-review gates. Do not change the concurrent agent's workdir or adopt its separate dirty runtime-host fixture implicitly.


### Current de121 plus exact J36 qualification — completed results

The reconstructed checkout completes its normal pinned Node24.21.0/native TypeScript7.0.2 ledger build (exit0,1.687s), full strict Host production build (exit0,20.270s), and full strict Host test typing (exit0,45.089s). Source inputs remain stable; the complete test-type before/after manifests are byte-identical, SHA256 `ba6c79ac283591586c1460b7fabc2729be9a0093c7a92d69746d67de3e11a8ce`. Both complete ready/V1 management control files pass16/16 with no filter, skipped or cancelled tests, exit0. This is2/278 current canonical whole files, not complete Host qualification.

The separate unchanged-deadline focused Restore invocation completes with exit1:0 PASS,1 FAIL,4 CANCELLED,0 skipped,161.336s. The mixed V2 case records only1 of2 expected allocations and preparation-unavailable267ms beyond its original15000ms deadline. Both selected-file checkpoint versions and both C10 crash/revoke variants hit their original30000ms whole-test limits. The recorder confirms unchanged source; all five remain unqualified. J36 therefore has no established Restore latency or native-startup success claim. Preserve these failures and diagnose the actual remaining cost without extending deadlines, weakening provenance/authority or altering cross-process clocks.

### Parallel Desktop bridge — compose the existing passive Desktop bridge observation with its original startup cutoff (PRE)

Stage1 existing Desktop project-history E2E harness, exact de121 macOS job150403247076/run48904344502. Installation, strict Host build and Electron verification pass; the first passive bridge readiness gate terminates on an individual Runtime.evaluate local30000ms timer while its existing180000ms macOS startup budget remains live. The observed elapsed startup time is59364ms; native-history is not reached. The evidence identifies the first property-read expression but does not prove the reason for renderer delay or a product startup defect. Keep original Linux60000/macOS180000 outer budgets and30000 maximum per observation.

Add a private transport error-identity marker bound to its actual originating client and method. Only the first fixed passive bridge observation may translate that same client's genuine local Runtime.evaluate timer into pending. Capture the current client per attempt; forward min(30000,remaining) through observeEvaluations, do not send at nonpositive remaining time, and reject readiness arriving after the original cutoff. Rethrow every other error unchanged into the existing waitFor known-close/context handling, preserving legitimate macOS renderer replacement, same owned app debugger endpoint and500ms reconnect throttle. A local observation timer itself never reconnects. Preserve the exact shared transport timeout error surface, pending-map cleanup and late-reply discard. All action/IPC waits, including the immediately following startup.getStatus gate, retain their existing semantics. Clamp the75ms pause only for the first passive gate; never refresh its cutoff. Existing reconnect fetch/connect await is unchanged and unbounded, so do not claim a new hard wall-clock bound for that separate path.

Independent design reviews approve this constrained integration and supersede an earlier always-fatal-close proposal that would regress documented renderer reload recovery. Implement minimal fixed-expression/helper wiring with meaningful controls: actual local timer then timely readiness; permanent timeout and late true refusal; same-text protocol error remains fatal; client/method binding; no reconnect for local timers; retained known-close/context recovery without cutoff refresh; transparent timeout forwarding; generic action/IPC and native Quit timer refusal unchanged. Estimated35–65 harness lines and100–170 control lines,0 product changes; complexity3/10, reliability8/10, confidence8/10 for budget composition, not macOS qualification. Require exact independent review, complete affected transport/helper controls and original CI Desktop E2E before any success claim. No rerun, suppression, larger budget or workflow gate change is part of this patch.


### Parallel J36 and Desktop bridge — exact reviewed integration, terminal scoped qualification and remaining gates

Independent exact J36 integration review approves provider16a911f30354c6abe63745eef38d6657e8eaca12 and Main test44b41e95663fda876b82ffcbd1a2a8da818438fd on de121. Both unchanged current files pass fast ESLint with zero warnings. After materializing every tracked production input in the independent checkout, the normal size guard passes5885 production files,139 unchanged frozen exceptions and the800-line cap. The full Host production build/test typing and16/16 complete ready/V1 controls above are terminal current-source successes; the recovered complete Main14/14 qualification remains explicitly bound to its recorded source. The five focused Restore failures remain failures: those fixtures inject a controlled provider before the embedded client factory, so J36's native captureClient wrapper is not exercised by their provider path. Do not represent J36 as their performance correction.

Independent J37 exact-source review APPROVED transport blob `e0a65772482ab3400a50745c79594af3ad94f96e`, history harness `0163529e5c3d0361800a1019e433288b44243b7e` and test `c4930702d99d86b3bbf577e1d602c05c1a2de721`. The complete original CDP test file runs on pinned Node24.21.0 without any name filter:15/15 PASS,0 failed/cancelled/skipped/todo,exit0; TAP688.537ms, whole recorded invocation2.387s. Its four actual transport/helper/control inputs and installed ws dependency remain byte-identical before/after; log SHA256 `377812e04eb92aff0e6f6191e9e91802b7c0d2c71fce3aea5d37effca0e764ce`. Fast ESLint passes all three changed harness/control files with zero warnings. No Desktop launch or macOS E2E success is claimed by these controlled checks.

The existing normal Desktop E2E type config omits the history harness, so an external include-only config extends that exact config and selects both changed TypeScript roots plus the existing src/types declarations, retaining every original compiler option and exclusion. The first attempt fails only because the external config directory cannot resolve its implicit Node/React type roots. Adding an evidence-only symlink to this checkout's existing node_modules restores normal package lookup without compiler/declaration/source changes. The second unchanged-options native TypeScript7.0.2 invocation completes exit0 with no diagnostics and stable source inputs. Config SHA256 `297c4d986f6814810c7ea98f9d191514a370faa664ce6814a5eb24a5ae99974b` and the actual alias/type packages are separately bound before/after. This is affected-source strict typing, not the complete root/Desktop type gate.

On published de121, Windows ARM64 owned-native run48904344253/job150403242071 is terminal PASS. Independent artifact16586809865 review verifies exact source-SHA binding, three complete30-scenario Node/Electron/Host native logs plus their sentinels, five substantive Claude/Main/service receipts, and eight independent controller completions with rootExitCode0/activeProcesses0. Preserve explicit limits: no Desktop/release/live-vendor-auth qualification, optional direct-I386 is unconfigured, and this de121 job does not qualify the unpublished J36 overlay. The same current macOS history job remains failed before native-history; CodeQL's expanded current report and Full qualification are still unavailable. Publish the reviewed J36/J37 delta with an exact expected-head lease, then require fresh applicable current-source gates and normal merge only after completion.

### Parallel Restore diagnosis — locate the existing Restore preparation cost before choosing a correction (PRE)

The current mixed Restore misses its original15000ms preparation cutoff before claim; factory-open diagnostics are therefore too late. Source inspection identifies repeated synchronous member proof/Team authority checks inside retained binding preparation, but the completed receipt does not establish whether that phase was reached before refusal. Use one external, non-shipping diagnostic preload for this exact original test: observe actual Runtime preparation flights, checkpoint/identity/account/credential/binding phase boundaries and bounded synchronous proof/authority counters. Preserve every original receiver, argument, return/Promise, error, clock, deadline, lock and production check. No raw profiles, credentials, request bodies or error messages enter the output. Bound events4096, spans1024, flights32 and counters512; retain truncation/failure flags and exact source/dist/preloader hashes. ALS contexts and passive Promise settlement observers add overhead, so this run supplies phase evidence only and cannot establish latency qualification. No product correction is authorized by aggregate whole-case sampling alone. Require independent exact probe review before execution, then independently review any concrete minimal source correction and rerun original untraced controls with unchanged budgets.0 production lines; the temporary diagnostic is approximately260 lines outside Git; complexity3/10, reliability8/10, confidence8/10 for locating phase cost, no fix claim.


### Parallel continuation — current template/worktree lifecycle fixtures (PRE)

The first complete ca1 canonical tail batch executes all16 selected original files with pinned Node24.21.0, original serial runner flags and unchanged test budgets. It terminates normally with exit1 after871.434s:359 tests,351 passed,8 failed,0 cancelled/skipped/todo. The five template failures still use startup material callbacks removed by the intentional e91550e metadata-only initialization change. One worktree assertion expects the old pending projection instead of the exact retained private capture. Two positive live-worktree scenarios refuse at capture/continue before reaching their later original-resource substitution controls; their cause is not established. Preserve every failure.

The recorder also rejects source stability:1461 external dependency ctimeNs fields differ. All22776 recorded paths retain the same endpoint content hashes, bytes, device/inode, mode and mtime; every other manifest section is unchanged. Endpoint equality does not establish uninterrupted immutability, so this result receives no qualification credit. Preserve the original terminal and raw manifests. Physically separate the small dependency closure within the available local storage, retain monitored exact large SDK binaries where copying is unavailable, and keep the recorder's existing complete identity checks unchanged. This environment correction changes no repository package/dependency/version/lockfile.

Before source edits, integrate reviewed concurrent commits931c42d/e8265b4/cea3fc8 and the bounded a330facd GetTok button-observation correction. The exact incoming source review finds no Stage1 blocker: saved definitions awaiting a project receive the selected Launch project through existing source/probe provenance, captured launches retain their original workspace, edited saved Launch requests carry their original saved revision, and existing240000ms GetTok outer budget remains. The three published Desktop bridge files and both proposed test baselines are unchanged at a330. This integration changes Host production and requires a fresh normal Host build; the old ca1 compiled-output binding does not qualify it.

For runtime-template-composition.test.ts, preserve baseline blob64051ecbc2fb016328913687d9bb0421964bf337 and the independently approved five-case design (plan SHA256ec0b3b19d7a706ba57d20baf163b174b44d65dc0d23d532ee99acefa0aeab440). Narrow only the writer-loss rejection to exact HostFingerprintIdentityUnavailable; keep material loss and unpublished-template held assertions. Exercise actual RuntimeTeamInitialization with actual RuntimeTeamCaptures, delegate restoration and revoke the owner before its existing final check; retain rejected promise identity, fresh-owner recovery, unchanged Header and zero allocations. For composition drainage, use a source-owning profile and pause its actual awaited source-metadata initialization after delegation. For close, pause a genuine registered public opening after its real beforeOperation; prove the lookup observer through an initial exact-invalid read, then require post-seal exact hold before any lookup, no new work/allocation and actual drainage. Release all barriers and observe all started promises without masking the primary failure. Preserve all original15000ms test limits. Approximately110–155 inserted/75–100 removed test lines,0 production lines; complexity3/10,reliability8/10,confidence8/10 pending exact review/types/execution.

For runtime-worktree-capture.test.ts, retain original SHA25680bafc61c628dcdc3eea74c777f8285e63878869133005f8ddf1db3e91782ff1. The independently reviewed candidate is blobc5264097028abec6aeb3ce2058e35b10881b7c9a/SHA25603a5e675403bba65ccee1ef3e974339e0c2a58b650fd2c65f25c2ffaf69e232a,64 insertions/6 deletions. Require duplicate capture to equal the original exact response; retain all foreign/cold replay, inode/HEAD, roster and no-allocation assertions. The two other cases keep their original calls, awaits, arguments, positive assertions,1000ms member limit and100000ms capture/continue allowance. On failure only, retain the original lead-open projection and read the two existing owner files without currentness/authority work. Emit at most one4096-byte closed-field diagnostic per case, select attempts by actual currentAttemptId, and rethrow the identical original error. The two reads are sequential observations after failure, not an atomic failure-time snapshot. No raw identifiers, credentials, paths, payloads or errors enter that diagnostic. All later substitution/sticky-refusal assertions remain byte-identical. Complexity2/10,reliability8/10,oracle confidence9/10,observation confidence8/10; no cause-fix claim for the two positive refusals.

Require independent exact staged-template review before integration, full strict Host test typing and complete affected files after any concrete fix. Initial explicitly filtered worktree/Restore invocations may diagnose the remaining cause but never replace complete-file qualification. Reuse the approved external Restore probe only to resolve the measured remaining preparation gap, preserving every original clock/deadline/guard/error and marking instrumentation overhead. Current saved-model/Main/renderer transfer consumers, canonical remaining Host files, real Desktop/native/security and Full qualification remain open. These fixture corrections do not authorize Stage2, broader scopes, a larger budget, gate changes or merge without the existing final acceptance.


### Parallel fixture qualification and exact revoked-writer cleanup correction (PRE)

The integrated a330 Host production build completes exit0 in9.237s; the full strict Host test-type invocation completes exit0 in18.267s. Both source snapshots remain stable. The initial build attempt never launches a compiler because raw snapshot persistence fails with ENOSPC; preserve that incomplete receipt. A new independently AST-reviewed recorder stores the identical canonical manifests as deterministic gzip outside child execution, with decompressed content hashes verified. All command, identity, equality, TAP and qualification decisions remain unchanged.124 installed packages/7262 files/68,823,090 bytes now have verified independent copies and the same207 dependency edges; four large SDK packages remain shared and strictly monitored. No install/version/lockfile changes.

The first complete revised template file completes36/37 PASS, one failure, no skips/cancellations,4.752s, source stable. The only failure follows successful case30 assertions: RuntimeSourceIndex.close retains its real unconditional cleanup-writer check, and this test has deliberately revoked that writer. Before further edits, require the source cleanup result to reject with exact ManagementCommandError held, while the independent empty management cleanup must fulfill. Keep both assertions after finally so any primary body failure remains primary. No writer authority is restored, no cleanup is omitted and no product/deadline changes are introduced. Exact independently approved candidate blob7295f5ad15423a8506d053b2aed102da4f779ded, SHA25614e6b664ebc7f4bf253f6efacbedf254475ef6c41460b9c24e8d2a5d0273c311, four lines replacing one; complexity1/10,reliability9/10,confidence9/10. Rerun the complete file and preserve the original36/37 failure.

The explicitly focused worktree diagnostic completes1/3 PASS,2 failures, no skips/cancellations,47.586s, source stable. Exact repeated-capture/cold-replay behavior now passes. Both positive live targets fail during continue after the original lead is allocated/owned/native-ready. Their target attempts remain unclaimed with noAllocation=true and preparation-unavailable; their original1000ms preparation budgets are followed by compensated Launch membership and rejected Team receipts with real publication/compensation. These sequential after-failure observations narrow the stage, but do not establish the first exception or prove deadline expiry is the sole cause. Preserve both failures and the unchanged budgets; no full worktree-file qualification follows from this filtered diagnostic.


### Parallel template completion and bounded Main initial-start diagnostic (PRE)

The corrected complete template file now completes37/37 PASS,0 failed/skipped/cancelled/todo, exit0,4.797s, source stable, with original15000ms case limits. The prior36/37 failure remains recorded. The worktree positive failures and earlier Main50/51 failure remain unresolved.

Before editing the Main test, retain baseline blob05b3bfb942b1bd4ae7620e1e900e5be4db481c71/SHA256f30413bf1942062694abfdf946517f3db18450b8e4fb63591adc2832de71551b. The exact independently approved diagnostic candidate is blob296403d0f13eaa9ccdd7e1b7b94a255807a592cf/SHA25667e88ac19c20ba5cac691d7087c68e0e793024bd8b00ba57412c9b74899455e7,90 insertions/4 deletions,0 product lines; complexity3/10,reliability8/10,confidence8/10 for diagnosis only. Observe the existing synchronous BackendOperationsFacade.failure solely during the existing initial-start invocation. Preserve the exact receiver, arguments, return/throw and property descriptor; restore before three sequential failure-only fixture-file count reads. Emit at most one4096-byte closed-field row with fixed class/code/outcome, up to8 allowlisted source positions and actual elapsed time; never raw errors/stacks/requests/profiles/credentials. Rethrow the identical original assertion, retaining its priority over restoration/diagnostic failure. Preserve the original1000ms profile budget, call, assertions and every later negative/no-extra-dispatch control. Elapsed time alone or absent filtered frames are not proof of cause.

The separately approved external mixed-Restore probe completes as diagnostic-only0/1 FAIL,38.048s, source stable, no skips/cancellations. Its exact36 source/dist inputs and preloader remain unchanged, records are complete and within caps. The original Restore deadline is unchanged. Actual phase observations reach target preparation, two fresh credential preparations, account, checkpoint and member-binding preparation before refusal. Nested guard counters identify extensive Team authority reads during original preparation checks; inclusive/nested observations must not be added as independent work or called pure KDF time. Source investigation must identify a concrete bounded read operation before any correction; no broad Team/Runtime fence, persistent cache, omitted guard or deadline increase follows from this trace.


### Incoming 3f0 integration, complete Main observation and bounded original-failure fixture (PRE)

Preserve the independently reviewed a330 successor3f0e67832fa1fd26070f867d528517bcf7def070 and all11 incoming files. The shared Launch capture constant remains170000ms; original Host/roster capture limits, Main per-selection deadline and240000ms readiness epoch are unchanged. Queued UI intent changes150000 to270000ms by default and Launch derives its wait from participant count; the GetTok passive wait changes240000ms to participant count times170000 plus60000ms. These are explicit waiting-policy changes, not unchanged waits or readiness renewal. The original final proof-expiry/current-context checks and one guarded submit remain. Independent source review is recorded with incoming binding99f1aea5a748d8c376ff66f30b294d8ee3c9a33483032a5500325c0c5c39fa50. Native/Desktop/Full qualification remains outstanding.

The a330 Main initial-start diagnostic first failed before collecting tests because the sparse checkout lacked the tracked pricing resource. Materialized25 existing resource blobs,3144516 bytes, from the exact original HEAD without source changes. The same selected test then passes1/1 (42 unselected), exit0,19.290s, recorded inputs stable. Both complete Main files subsequently emit51/51 PASS,31.063s, zero skipped tests. Root mistakenly ran git status while that latter invocation was active, refreshing only the Git index; all source/dependency bytes and the staged path/blob listing stay identical, but the strict recorder reports recordedInputsStable=false. Preserve that receipt and drift8dce1dbf42619784cb40ce38b7f89871f0a031115fab48566bd778efa593eec5; do not claim frozen-input qualification. Future read-only status commands use no optional Git locks. The complete strict Host test project on final template14e6 and worktree03a5 passes19.304s, source stable.

Before editing the incoming VM fixture, preserve baselinea7b19cc9fede8cda414d28dc29ad2e471fc7f505. Its extracted captureRequestReadinessBudget function now references the shared imported constant, but the original controlled VM context has no such binding. Apply only the independently approved actual Host-dist import and VM binding, candidatecf5924267b1b836bd2f63644a868c2baefb66ae5/SHA256fee8b0dad2db598bb1acebe41195e575215559d0860bb99ef14737356de00a23,2 insertions/1 deletion, zero product lines; complexity1/10,reliability9/10,confidence10/10 for the binding defect. Preserve every timing assertion, extracted original function and existing limit. Rebuild the incoming Host and run the whole existing observation-budget file.

For the still-failing two live worktree continuations, apply the separately staged exact first-cause observer to the existing03a5 fixture only: candidate350d59d3950d489c2065aa184e440e7709af0508/SHA25673c69ebc2525c541a17a9ad95329f45389c2e17792867139d0ce86fd058bfe10,126 insertions/3 deletions, zero product lines; complexity3/10,reliability8/10,confidence8/10 for cause attribution. Root independently reviewed the exact candidate against actual checkRecord/retained Launch source. Temporarily call through only the actual retained runtime.prepareMember and bounded store.fenced, preserving descriptors, receiver, arguments, original flight/Promises/throws. Record the first fence error before opening.lost latches, its error identity match and fixed fields; classify expiry only with the exact checkRecord failure plus original false sealed/lost, identical active slot/deadline and default clock. Otherwise cause stays unknown. Add no clock reads, guards, retry, authority or native work; restore before the one bounded failure-only output. Preserve all original continuation/assertion bytes,1000ms member and100000ms capture budgets and later substitution/refusal controls. This observer is diagnostic-only and does not itself repair latency.


### Incoming Launch diagnostic privacy and removal of temporary Main observation (PRE)

On3f0, the new Launch dialog observer returns arbitrary innerText and notices to acceptance/preparation evidence, and the new harness failure embeds that text. Existing outer evidence redaction remains, so this is an expanded unclassified evidence surface, not proof of an unredacted console leak. The real UI can include caught preparation/funding error messages. The incoming test's harmless innerText did not cover that new channel. Independently approved minimal correction keeps text inside the actual renderer and returns only dialogOpen/checking/errorNoticePresent plus four fixed failure classes. Preserve the existing5s read, two consecutive failure observations, incoming aggregate wait and exactly one guarded click. Exercise the actual serialized observer with TEST secrets and owner/run markers in innerText and notices; preserve failure-before-click and checking-to-ready behavior. Three existing files,108 additions/44 deletions, zero product changes; complexity3/10,reliability9/10,confidence9/10. Exact candidatesa71506dec9716692bc5717e3a43311a7d6baf84a/a3ee2fe8c00d075a6f78f6439ca06f84e23c3cd2/fba6b2ada2a16206f32d2cf9090246f06c6075f3, patch4556262255a5a43283b68a7af1874948b309b12f081dec96a4dcb9ef61d355fb. Both root and transcript_scope approve source; complete GetTok tests/type/lint remain to execute.

The temporary Main initial-start observer was root-owned and unpublished. Its collected real51/51 run is preserved with the index-refresh caveat; restore only that test file to unchanged incoming blob05b3bfb942b1bd4ae7620e1e900e5be4db481c71 before final qualification. This removes90 temporary observation lines, not an original assertion or behavior change. Initial-start and every downstream refusal/dispatch assertion return to the exact original test. No product code changes.

The first current3f0 whole-file VM/worktree invocation completes52 tests:50 PASS,2 FAIL,0 skipped/cancelled/todo, exit1,163.981s, source stable. All37 observation-budget cases pass; worktree13/15 passes. The first-cause fixture records original deadline refusal in both live positives with unchanged active slot, false sealed/lost and no changed-original result. One prepared flight fulfilled before the later original check; the other rejects with the identical captured first fence error. These are original configured1000ms refusals, not worktree/MCP substitution regressions. The full terminal and bounded rows remain retained.


### Positive member fixtures: correct the configured allowance to ordinary Desktop (PRE)

Scope M03/M09/M15/P8, main314f7affc9eb0c9feaac419c3896e103b11969c3 and current3f0e67832fa1fd26070f867d528517bcf7def070. The failed1000ms worktree and15000ms mixed-Restore receipts remain valid evidence that those explicitly configured short attempts refused; they are not silently relabelled PASS. Further source review corrects the diagnosis premise: buildHostProfile.ts shared session/member limits.timeoutMs is300000 and is copied into Claude/Codex/OpenCode templates. The15000 values nearby belong to separate management profiles. These two functional fixtures were not using the ordinary member configuration. No generated product timeout, business clock, guard or permission needs changing.

Historical mixed-fixture commit578d0a0390196e370d0176a0c50547428237a27b intentionally selected a15000ms positive-case allowance instead of its inherited1000ms and updated the same original-span assertion. Commit002801ba4772658511efbd1be73bc62bfced16c4 restored it after merge loss, explicitly distinguishing protected preparation from the common1s fixture. Neither records a15s external launch SLA. Current main OpenCode readiness policy also uses300000ms defaults, though its whole-bridge budget is a different boundary and not interchangeable proof. Exact retrieved history/review72bf4c10743e1be439f6b4461327e9788fd45a145b0a522607c1a28239494153 preserves these distinctions. Stage1§0 compares supported user outcomes, not internal timings absent a required external contract.

Apply the independently approved minimal fixtures only. Worktree candidate1cc2571eece845dc00031b92a022ce884f11d495/SHA256b7eeef8c098dc58a67f77abc8ec842d594d30cecba9f55fac9ecf552989c6824 differs from published d9f525 by3 additions/2 deletions: ordinary300000ms member allowance with comment, and the exact original response on duplicate capture. All other15case bytes, six100000ms private capture allowances, the separate30000ms descriptor mutation, owner/MCP/worktree/sticky/no-extra-open checks remain. Remove only root's unpublished worktree observer additions; their actual failure records remain preserved. Complexity1/10,reliability9/10,confidence9/10 for fixture parity, not latency improvement.

Mixed V2 candidatee2bd8ff90b561288db580fbe036f4dc18583e149/SHA25642a029e018d79832c15db642604898159adb1774ca3ac84b331815fa84d6335f differs from published b9f6 by4 additions/2 deletions: named300000ms positive member allowance selected BEFORE capture/admission, its assignment, and the SAME assertion that deadline minus startedAt equals that original configured allowance. Every other published byte, including J32 observation, common1s/foreign1000ms controls, request/claim/source/credential/checkpoint/native-allocation assertions and outer limits remains. Complexity2/10,reliability9/10,confidence9/10 for fixture parity. Root and transcript_scope independently approve exact source, with restore_review/ci_audit corroborating profile propagation.

Qualification must now show the complete worktree file and original mixed Restore succeed under the ordinary supported configuration; it does not establish1s or15s performance. Rerun strict Host test typing and the existing expired/replacement/no-renewal controls without modifying their clocks or assertions. Do not add speculative product micro-optimizations or remove physical observations to accommodate the former test-only budgets.


### Ordinary mixed Restore passes; preserve incoming a283 and bound full lifecycle harness (PRE)

The exact reviewed mixed fixturee2bd8ff completes the actual unchanged lifecycle and all original assertions:1/1 PASS,0 skipped/cancelled/todo, exit0,48.942s TAP (47.135s case), source stable, no external profiling. Initial Open/input/checkpoint/Stop/cold reconstruction and Restore/second allocation all complete. This qualifies the ordinary configured member allowance, not the former15s performance. Complete strict Host test typing also passes16.826s on the final minimal fixtures.

Preserve incominga2839918046c3a37d67154cba2fb0c4c81334fca, the sole child of3f0 changing only GetTok teamFlow. It replaces two consecutive error observations with60s continuous failure-presence grace, reset by an error-free read. Existing outer preparation deadline/read budget and no-click-while-checking/failure remain. Source review finds a bounded harness waiting policy; commit rationale alone is not native/E2E proof. Reapply only the approved three privacy lines to that incoming file, candidate4cdae979e44a9093f04198aba51f20bc246a4460/SHA2562f078ca57a2c1076d6e6f19a2c5e7580ae822df30684cd9175054d9726c10db8. Controlled grace/reset/privacy tests are being adapted; do not claim the old two-read oracle tests this new policy.

Existing selected-file checkpoint v1/v2 and C10 real-child revoke=false/true fail at their30s whole-test watchdog, covering fixture/admission, Open, checkpoint, Stop, cold reconstruction/Restore and final assertions. The Node test deadline is distinct from the original30s member/file-issuance/RPC/cleanup deadlines. Retained source-stable failure records establish outer cancellation, not an operation-expiry cause or total-lifecycle30s product SLA. Existing package test command already uses600000ms canonical watchdog. Apply only two independently approved declaration changes to explicit600000ms (also keeps the C10 child bounded because its argv omits the parent CLI watchdog), candidate258004147f7e602ebdc04f0bc206362c3244484d/SHA256e21cb67d87fac09772c334e24a7900c9c93f21eb3646a1cea0ea02d2b1683a85,2 insertions/2 deletions from reviewed mixed candidate; complexity2/10,reliability9/10,confidence9/10 for identifying harness scope. Every30s operation/issuance/RPC/cleanup limit, real child exit86, Header/lease/custody/currentness, retained started/deadline/no-renewal, refusal and native allocation assertion remains byte-identical. This permits a fresh functional result; it predicts neither PASS nor faster runtime.

The first complete Main type project on3f0 fails only because checkout reapplied sparse patterns and removed the previously materialized tracked pricing resource. Its source-stable failure receipt is retained. Add the existing resources directory to this isolated checkout's local sparse pattern before the next integration, materialize exact HEAD resources, and keep compiler options unchanged. This is workspace repair, not a repository/source/type suppression.


### Incoming continuous-failure grace: exact boundary and reset coverage (PRE)

Before changing the existing GetTok failure/privacy fixture, preserve reviewed baseline fba6b2ada2a16206f32d2cf9090246f06c6075f3 and incoming a283 flow plus the three approved privacy lines (4cdae979e44a9093f04198aba51f20bc246a4460). Apply independently root/transcript_scope reviewed test candidate dec29aac3c985ddb30529aa908aa74f9906db985, SHA25652ee587c8e9e86e0417b63e9e30da35056bfa2bb0fe25e6d656aee62d5a0d0ad. One former failure block becomes two cases,25 net added lines, all outside-block bytes unchanged; complexity2/10,reliability9/10,confidence9/10 for the controlled unit boundary. Test-scoped Date.now is advanced only by the actual DOM observation sequence, with original real200ms polling, actual imported launchOwnedTeam and actual serialized renderer projection. Verify continuous failure remains pending at59999ms and refuses at60000ms; an intervening clear/checking observation resets the start, then receives its own full59999/60000 boundary. Preserve outer230000ms preparation budget, zero Launch clicks, finite exact reads, fixed closed error/evidence and absence of private prompt/config/credential/owner/run values. The adjacent checking-to-ready one-click case stays unchanged. No real E2E clocks or product behavior change. Run all complete GetTok script files and strict Desktop E2E typing; unit logical time does not qualify wall-clock E2E.


### Reviewed fixture and closed-diagnostic qualification checkpoint

On a283 plus the eight-file reviewed delta, the four complete Host files (native-emulated-source-observation-budget, runtime-open-preparation, runtime-template-composition, runtime-worktree-capture) finish147/147 PASS,0 failed/skipped/cancelled/todo,179.533s TAP, exit0, frozen recorded inputs. The final worktree fixture passes all15 cases, including both original live positives and every substitution/refusal control. The original mixed Restore remains the recorded1/1 scoped PASS; the four selected-file/C10 lifecycle cases additionally complete4/4 PASS,174.099s TAP, exit0. That latter focused receipt has sourceStable=false solely because the Git index inode changed while its exact bytes/blob, all source and all dependency bytes remained equal. Preserve this metadata caveat and do not promote the focused receipt to whole-file qualification.

All10 complete GetTok script files finish156/156 PASS,0 skipped/cancelled/todo,33.426s TAP, exit0, frozen recorded inputs. The real imported flow exercises the60000ms failure boundary and reset with the controlled unit clock; every private-text and no-extra-click assertion passes. This is script-level coverage, not real Desktop/native evidence. Strict Host test typing passes14.822s; the complete Main agent-backend type project passes36.313s; Desktop E2E script/test typing passes7.561s. All three compiler commands use the existing configs/options and stable recorded inputs. Focused ordinary fast lint passes with no diagnostics; the unchanged source-size guard passes5886 production files,139 frozen exceptions and the800-line limit. Independent exact source review approves all seven code paths and the append-only ledger.

The first six-file Main/renderer run ends with ERR_IPC_CHANNEL_CLOSED without an aggregate test verdict, exit1,46.501s, stable recorded inputs; its worker-loss cause remains UNKNOWN. Existing TEST_LAZY_HOST_STARTUP_OBSERVATION contains the expected forbidden/not-dispatched result and process-relative performance.now timestamps, not evidence of41s validation. All26 direct/optional Vitest dependency edges agree with the exact lock snapshot. A second unchanged six-file run adds only the stock verbose reporter and completes113/115 PASS, two actual failures,94.449s command time, stable recorded inputs. Both failures are in unchanged desktopBackendFeature.test.ts: initial-start Launch returns hold instead of the expected admission, and the closed-before-marker control reaches its original startup deadline instead of the expected completed-operation refusal. The other five complete files pass. Preserve both failed runs; investigate the two concrete causes without attributing them to unproven timeout or worker explanations. No Main source change is included in this checkpoint.

The full278-file Host denominator, whole runtime-team-host file, final Main result, real Desktop/native/security and required Full qualification remain pending. The latest remote a283 check snapshot has99 queued,21 skipped and one Windows process job running; no current final security/native/Full success is implied. This checkpoint publishes the already-reviewed minimal test/harness corrections while those existing Stage1 acceptance paths continue.


### J38 — distinguish the existing History renderer's unanswered evaluation (PRE)

Stage1 existing macOS project History qualification, sourcea4fa3296aff3296fa783f62b0c618a3e956faabf and main314f7affc9eb0c9feaac419c3896e103b11969c3. The original de121 macOS job150403247076 fails at startup with one retained renderer-evaluate timeout30017ms and startup elapsed59364ms. The existing artifact contains only the last evaluation; it cannot distinguish an unanswered first command from a later request after successful false bridge polls. The first startup expression is the actual Boolean renderer bridge gate, before startup-status or business History actions.

Extend only the existing observeEvaluations recorder and failureDiagnostics projection in scripts/e2e/project-scoped-team-history-desktop.ts (original711eea423a39b06d385002d7c0a31d3a7399332e). Record a per-connection ordinal, evaluation attempt number and prior fulfilled count before the original call. Recognize the exact already-generated bridge expression with a fixed label and retain its actual Boolean result only when fulfilled. Copy these scalar values in the existing pre-probe failure snapshot. Preserve the original call, promise result/error, finally ordering, all CDP commands, polling, connections, deadlines, browser settings and target selection. No new query, listener, URL/expression/IPC payload capture, timeout retry or reconnect behavior. Approximately17 added/3 removed diagnostic lines, zero product; complexity1/10, reliability9/10, confidence9/10 for answering the first-versus-later request question, not for fixing renderer startup. Require independent exact review, original targeted fast lint/parser and the next ordinary History artifact. Existing root/desktop-e2e type configs do not include this script; their general PASS must not be claimed as direct typing of it. The source-size guard already excludes this e2e path and has no baseline entry; no policy/exception change. Publish this diagnostic with the next bounded qualified batch, preserving the newly published J36 native qualification opportunity.


### J39 — retain the original Main initial-start refusal details (PRE)

Stage1 existing finite IPC/context ownership qualification, sourcea4fa3296/main314f7aff. The complete J33 Main cohort finishes50/51 PASS; its existing two-lazy-Host case returns hold at initial-start. The positive control requests an initial readiness origin for two OpenCode workspaces from the fixture owner's unchanged1000ms request budget; earlier positive probes supply their separate90000ms context and do not qualify this origin. BackendOperationsFacade deliberately maps readiness loss, routing loss and other errors to a bounded public code/outcome, while the current partial matcher omits outcome. The terminal log does not establish an expired guard or a product cause.

In that existing case only, preserve the awaited initial result in a local value and measure elapsed monotonic time around the same invoke. Move the already-existing launch-starts read immediately before the unchanged success matcher. Include a bounded failure message with the public response, measured elapsed, original request budget and whether the same fixture Host recorded a launch request. Retain the exact request and toMatchObject assertion, all subsequent wire/probe/negative assertions, original budgets, crypto, process lifetime and source checks. No additional guard, private-facade interception, source read or product API. Approximately6–10 test lines, zero product; complexity1/10, reliability9/10, confidence9/10 for dispatch-boundary observation only. Require independent exact review and one serialized selected-case attempt with current input manifests; do not infer expiry solely from elapsed time or raise the budget without a separate concrete finding.


### J38/J39 — integrate the reviewed parallel successor without losing either observer (PRE)

Remotecea3fc8f7c5cf6c49e0898555e7dc25490e6437c contains four normal successors of our publisheda4fa: the narrowly opted-in passive bridge budget composition, a GetTok Locator type correction, prospective saved-model project propagation, and the edited saved revision carried into per-project Launch. Independent exact source reviews APPROVED the four harness/control files and seventeen Host/Main/renderer code/test paths. This is integration review, not current runtime qualification. Preserve the complete remote source and ledger prefix, including its explicit parallel J37 naming and historical receipts. The separate continuation already owns a non-shipping mixed-Restore phase/counter preload; reuse its eventual evidence rather than adding a duplicate set of local counters.

Merge our14-line J38 recorder into the incoming History observer while retaining its optional timeoutMs tuple and exact evaluate(...args) forwarding. The incoming tests execute the actual extracted observer in a VM that must also receive observedConnectionCount:0; add exactly that initial scalar to the existing test context. Preserve every remote transport/client/method identity guard, original startup cutoff, fixed passive expression, action/IPC behavior and fifteen existing test assertions. Approximatelyone additional fixture line beyond the already reviewed J38 delta, zero product. Require exact independent combined review, the complete existing CDP control file, lint and a directly inclusive affected-source strict typecheck if claimed. The remote fifteen-case receipt does not automatically qualify the combined bytes.

J39's unchanged complete finite-IPC case now passes the one selected diagnostic attempt:1/1 PASS with42 name-filtered tests, normal exit0, case4.208s, whole invocation21.885s; log1baefaf211a41f64df9e47c52d6d374f1e2a605dfae0cb51b76c2971a8825442. The10101 before/after source/dist/dependency inputs are identical (manifest JSONf5e9b1475b93da8949ba27766223a4b9ee485cee5da52983ea2d32c69823cb68). Since the assertion passes, no failure detail is emitted. This does not explain or erase the earlier complete-file42/43 refusal; retain the diagnostic and original1000ms budget, and qualify the complete file on the integrated successor. No inferred timeout correction is made.

Dependent PR1330's previous packaged workflow subsequently reaches terminal cancelled; its full gate actually fails with PACKAGED_RESULT:cancelled. After fresh verification of unchanged6630ed97 and completed workflow state, one normal rerun of Darwin-x64 job150322082206 is accepted at2026-12-12 01:15:18 UTC. This is an accepted execution request, not PASS. Preserve the cancelled receipt and wait for the normal replacement job and dependent full gate.


### J40 — locate the existing selected-file Restore whole-test timeout (PRE)

Stage1 existing checkpoint/Restore custody control, integrated sourcecea3fc8f7c5cf6c49e0898555e7dc25490e6437c/main314f7aff. The selected-file V2 case terminates at its unchanged30000ms whole-test cutoff in our original paired invocation; the independent continuation also records both selected-file versions timing out on its explicitly older test/source scope. These receipts do not locate fixture, initial Open, checkpoint, Stop, cold restart, Restore, or teardown. The other continuation's selected mixed-Restore preparation counters answer a different preclaim-cost question; do not duplicate those counters here.

Add only a local passive recorder in the existing selected-file loop, before the first fixture await. Record first observations of at most fifteen fixed phase labels at the existing await entry/return points for fixture, initial Open, checkpoint, Stop, cold restart and Restore, plus existing withFileKey entry/return and body-completed after the final assertions. A returned label means the original await returned, not that its RPC succeeded. Publish one bounded scalar snapshot from the existing test signal's passive abort listener or a synchronous after hook; emission errors cannot replace original failures. Remove only the added listener. Keep payloads, paths, credentials, errors, native identifiers and binding data out of the record. No extra RPC/guard/clock update, await, race, timer or teardown action; the existing withFileKey call-through, both preclaim checks, nominal proof assertions and completed-account count remain intact.

Approximately30–45 test lines, zero product; complexity2/10, reliability8/10, confidence9/10 for locating whole-case progress only. Preserve every original30000ms case timeout, business deadline, real crypto, custody/restore assertion and cleanup ordering. Require independent exact reverse-diff review, full strict Host test typing/scoped lint and one serialized original V2 invocation on the normally rebuilt integrated source. Classify PASS/FAIL/cancellation from the actual TAP, not the recorder; abort alone does not prove timeout and body-completed does not prove teardown success. This is not authorization to increase a budget or change a cross-process clock.


### J38 — combined History observer and transport controls qualified

Independent exact integration review APPROVED History80ea5169b52dcb3f911a68a81673799cba479063 and CDP testf8b39944b49d7d9c83f0162c75bd28d5eb2d59e7 oncea3fc8f. The former is precisely the incoming optional-timeout forwarding plus our17-add/3-remove scalar observer; the latter adds only the missing observedConnectionCount:0 to the existing VM context. All incoming fixed-expression, nominal client/method timeout checks, original cutoff and action/IPC behavior remain. The full existing CDP file passes15/15, zero failed/cancelled/skipped/todo, exit0,284.835ms TAP and0.307s whole invocation; log192aee457fb4cafe53e9cf24598fbe0c289eafe2decc624b56d8940c4ead7b75. Two-path fast lint passes4.132s with zero diagnostics.

A direct affected-source strict TypeScript7.0.2 check also passes exit0 in2.520s with zero diagnostics. Its evidence-only include configuration selects History, the CDP test and existing src/types declarations while extending the unchanged desktop-e2e configuration, options and exclusions; dependency lookup uses the existing checkout node_modules. Config SHA256578b923b507038b183b3e4a33a4153a5add70457e6cdc896933ac2c195a05b5d. All50601 recorded files and dependency bindings remain identical before/after (manifest JSON78eaa0c89d2b2a90c4f98d64425818cae4a4d3d5968557a68a642590d9892ceb; terminal receipt5f8435bf06e4a0c123460074cff0e39095c087355974e145211f5ae82e3f8198). Pinned Node24.21.0, original strict options, recorded heap/Go limits and unchanged CPU affinity are retained. This qualifies the combined harness/control source and directly included typing, not an actual Desktop launch or macOS History scenario.


### Incoming GetTok submit observation — bounded source integration review

Remotea330facd70243d27a2204ce2305e86a8397e1b2b adds only the existing GetTok native teamFlow harness change, blobed665ecb21b8efe85c74f85e5365ed01d22a5138. Independent root source review APPROVED this bounded observation: absence of the original Launch team button remains pending, and a failed two-second disabled-state read is treated as not ready during its replacement by the preflight UI. The harness still clicks only the original Launch team locator after it is observed enabled; it does not click Skip preflight or synthesize another launch authority. The existing240000ms outer poll is unchanged and bounds each predicate through its existing withDeadline; it is not refreshed by the short read. All subsequent original accepted-run, saved roster, gateway binding and native assertions remain intact. A permanently unavailable or ambiguous button still fails the outer gate; the existing subsequent page/locator reads retain their error paths. This is harness-source review, not a GetTok Desktop PASS. Integrate the exact committed successor only after the current local qualification finishes; its single changed harness file is outside those Host/Main control scopes.

The first complete Main strict invocation on integratedcea loses its execution-channel handle before a terminal receipt is available. Its original running receipt and empty log remain, and a separate interruption observation records INCOMPLETE, exitCode:null and unknown process liveness; another PID namespace is not evidence that it ended. Do not reinterpret it as compiler PASS, a diagnostic failure or a known signal termination. Root verified the exact project/config chain has noEmit:true and no incremental/composite/build-info options, then authorized one fresh explicitly named terminal attempt on the same immutable source and unchanged compiler flags. No original process was signalled, no old artifact overwritten, and global absence of overlap is not claimed. If that separate attempt loses its channel too, do not loop retries; preserve the evidence and continue independently available gates.


### J40 — current integrated source qualification and located selected-file cutoff

On integrated cea3fc8f7c5cf6c49e0898555e7dc25490e6437c with the independently reviewed J38/J39/J40 observers, the normal pinned Node24.21.0/TypeScript7.0.2 Host build completes PASS in20.563s with zero diagnostics. The complete strict Host test project passes53.050s and the separately named fresh Main feature strict attempt passes105.258s, both zero diagnostics. The earlier disconnected Main attempt remains INCOMPLETE with unknown process liveness; the fresh result does not rewrite it. The actual twenty-path fast lint passes4.083s. Its prior attempt lacked a persisted child exit when the after-manifest write failed with ENOSPC; that attempt remains incomplete. Only byte-identical complete evidence manifests were deduplicated through hard links, preserving every path and byte; partial artifacts were retained.

Materializing the two previously missing tracked production files from exact HEAD closes the5883-versus5885 checkout-coverage gap: bin/kill-dev.js is20 lines/blob9d4812e86da7b016c3b4220e7c04e7e81b1a2ae7 and docker/vite.standalone.config.ts is137 lines/blob4c84f0bf94d00b1c7428049b37a5d15498d12525. With the incoming22-line savedTeamModelProject file, the current ordinary source guard passes all5886 production files,139 unchanged exceptions and the800-line cap in0.731s. No size policy or source bytes changed for materialization.

Three complete existing consumer files finish normally with no filters or skips: desktopBackendFeature43/43 PASS in32.849s (log56aaf6b967634ebcda6e6231731db2b37c0985a543905cf8cca56606fd6b7cc8), capturedTeamPreparation54/54 PASS in14.847s (log005cc421ac5174c64c65532fdb34ee823934dc490eacd65ccf18ad35bdf8d881), and useLaunchDialogRosterSubmission2/2 PASS in2.841s (log5f6c56556019f8adeb24fffa19e931a0c54ed8795a54e488a4066ead04af6489). The43/43 receipt qualifies the current whole Main file; it does not explain or erase the historical42/43 initial-start hold. All13288 post-build source/dist/test/dependency inputs, including5886 tracked production files, remain unchanged (aggregate9ad25e3d98faf31ddae21c72ec5d093cc45921ce2670925fc5415596fd185bf5; manifest JSON215ec20400ce9dc53535e7463d071df98d8cef6d6c674e276a144058ae14cd6f).

The complete saved-team-model-probe invocation loses its execution channel after three successful cases and the existing adjacent-source diagnostic. It has no persisted child exit, totals or after-manifest and remains INCOMPLETE with unknown process liveness. Preserve its running receipt and log04b7a7ded4b500ff78f06a9b331710e2d03f66cd34d9b75040ae5d3b055ea525. No second complete-file attempt has been started. Absence of its PID in a new executor namespace is not evidence of termination.

The first J40 selected-file V2 attempt on exact Host test2211814a85eb5349e2d0402cb257d23b07205786 now has a normal terminal child exit1:0 PASS,0 assertion failures,1 cancellation,0 skipped,32.404s invocation. TAP identifies the unchanged30000ms testTimeoutFailure at30.159s; log969b0477174b3b2fdda33298446989aea45a70769a61128495666dcd23d58f7d. The same13288-input before/after manifests match. The external provenance wrapper adds only a passive parent wait heartbeat every25s; it does not change child arguments, environment, clocks, signals, deadlines or assertions. Its SHA256 is9768ee8816da7835414917763ed1815a907ace69902e5f769695a1f5e4f69efb, derived from the unchanged runnerd69fe125102cf3c1d14a8e231ef7658650dd56dc2bf411dffe4c81d4a961d6f8.

The bounded actual phases locate the cutoff: fixture1763ms; initial Open15021ms and its success/allocation assertions passed; checkpoint42ms; Stop20ms; cold restart175ms. Restore starts17022ms after whole-case entry. No with-file-key-entered, Restore-returned or body-completed event is observed before cancellation. This proves the whole-case budget interrupts an in-progress Restore after the earlier lifecycle work, not which internal Restore operation dominates or whether the original business deadline would succeed. Preserve the failed receipt and independently trace the fixture's original operation budgets before choosing a correction; do not infer a product latency fix or enlarge an operation deadline from this observation.


### Integrated Launch queue successor — exact source review

Normal fast-forward integration preserves a330 and its successor3f0e67832fa1fd26070f867d528517bcf7def070 together with all local J38/J39/J40 changes. Independent review approves the production portion of the eleven-file successor: LAUNCH_CAPTURE_BUDGET_MS replaces the same170000 literals; the240000 readiness epoch, each actual Host/probe cutoff, Main original-intent/read/admit/cancel/expiry checks and native budgets are unchanged. Only the UI queued-click allowance changes from150000 to the readiness epoch plus30000, or the longer participant-derived Launch wait. The same draft key, blocked/edit cancellation, existing handleSubmit and ready-only transition remain. The imported existing package subpath contains portable constants; its new export requires the normal Host rebuild before consumer qualification. Extending UI patience cannot revive earlier proofs that expire during sequential checks, and is not evidence of a successful multi-member Launch.

Review finds one concrete harness observation defect: the new checking/failure predicates search a dialog text already truncated to1800 characters, while the actual preparation status follows the participant form. They can therefore miss a pending or failed footer state and press the still-enabled queueing button. Product admission remains guarded, but the harness has not proved its intended all-checks-complete precondition. Correct only this observation before treating the integrated GetTok harness as qualified. The inherited two-second disabled-state catch remains fail-closed under the original outer poll; no speculative rewrite of that separate path is included.

### J41 — compose the selected-file lifecycle test ceiling (PRE)

The terminal J40 trace locates a whole-case30000ms cancellation after the successful initial Open and at most13.1s of Restore. Exact source review confirms that this selected-file fixture supplies30000ms to each member operation, unlike the separate mixed Restore's15000ms. restoreMemberSession copies the original profile timeout, publishRestoreSelection requires equality and creates a distinct original Restore attempt, projectLaunchRestorations initializes its clock to zero, and startMember sets that attempt's startedAtMs plus30000 exactly once. Replays keep the same issued deadline. The fixture also retains its separate30000ms transport watchdog for each RPC. Thus the whole-case timer currently interrupts Restore before its own original admitted window can elapse.

Change only the selected-file loop's whole-test ceiling to120000ms, with a comment documenting two distinct30000ms Open/Restore allowances and60000ms of remaining lifecycle/cleanup allowance. This is a finite test ceiling for fixture, Open, checkpoint, Stop, cold restart, Restore and teardown, not a new per-step timing guarantee. Preserve all original operation deadlines, per-RPC watchdogs, real clocks/crypto, guards, assertions, preclaim nominal custody checks, phase recorder and cleanup. Approximatelythree test lines, zero product; complexity1/10, reliability9/10, confidence9/10 in correcting the proven ceiling composition, no claim that Restore itself will succeed. Independent source review approves this exact scope. Qualify both original selected-file versions; any original operation refusal remains a failure. The separate mixed15000ms refusal is unaffected and still requires a genuine preparation correction.

### J42 — classify the complete observed Launch state before bounding diagnostics (PRE)

In the newly integrated GetTok native harness, compute two fixed booleans for checking and preparation failure from the complete already-read normalized visible dialog text inside the same DOM evaluation. Keep exported diagnostic text bounded to1800 characters and error notice text to600; preserve the existing error-notice precedence, English status predicates, one read per observation, button/click sequence and participant-derived outer cutoff. Consumers use those booleans instead of reclassifying the truncated string. No new query, endpoint, action, identity/credential output or timeout is added. Approximately10–15 harness lines and25–40 meaningful control lines, zero product; complexity1/10, reliability9/10, confidence9/10. Add actual serialized-function VM controls with a long visible prefix followed by checking or blocked status, verify bounded returned text and the exact classification, then run the complete affected original harness tests and queued-submit controls plus directly affected lint/types. Require independent exact review before publication; these controls do not replace actual native GetTok E2E.


### J43 — bracket the observed repeated credential-checkpoint source reads (PRE)

The parallel completed a330 mixed-Restore diagnostic contains88 bounded events, no outstanding spans, no truncation or observer errors and terminal exit1. Its36 recorded source/dist SHA256 values match the corresponding current owning files. It observes account and checkpoint completion, member-binding entry about63–65ms before the original15000ms cutoff, then refusal about29–31ms after it. The checkpoint phase executes158 readMemberPairs and1896 withLaunchAuthority calls. These are actual method executions with overlapping attribution, not independent lock acquisitions or a latency qualification; the preload adds overhead. Retain the earlier ordinary untraced mixed Restore failure as the original functional gate.

Two independent source design reviews approve a narrow credential-only seam. Add one optional synchronous observePreparedSources callback to the private checkpoint preparation options and capture it once with the original callbacks. The Runtime owner supplies its existing local observe only when account.credential exists. Execute the exact former checkpoint.current body through that observer: retain the direct assertCurrent, original request equality, proof.filesCurrent and nominal credential.isCurrent calls. Keep preparationCurrent's original operation/deadline check outside the scope, and keep all awaits, opaque reads/readbacks, KDF, capability construction and native effects outside it. No outer Team lock is held and no result is cached across calls or awaits. The existing observer rechecks physical profile/Team authority at entry and after a successful read, retains nested live object/credential/configuration checks, decrements nesting in finally, preserves a thrown body error and retains sticky loss/thenable refusal. Its closing guard is not an unconditional finally check.

Do not enable this seam for selected-file or legacy file checkpoints: proof.filesCurrent there is an acyclic physical/hash reader with no repeated outer owner callback; wrapping that route would turn one full owner check into two. Standalone callers retain the exact old fallback. Approximately10–20 product lines across the existing two owners, plus bounded real-consumer controls in the existing Runtime test file; complexity3/10, reliability8/10, confidence7/10 in restoring timing margin until the original untraced gate runs. No statement that all158 reads disappear or that native startup is fixed follows from the design.

Require exact independent reverse-body/callsite review, normal Host build and full strict Host test typing, then the unchanged original15000ms mixed Restore. Add meaningful actual-Runtime controls for a physical Header/owner loss inside the real checkpoint credential read and for a changed real credential/configuration source, refusing before new native allocation; restoring observed-lost bytes cannot heal the captured owner. Preserve and execute existing closing authority/Header/journal and nested asynchronous-observation controls as appropriate. The already qualified selected-file V1/V2 cases keep their unchanged fallback; verify their source exclusion exactly. Controlled observer instrumentation is qualification of refusal semantics only, never timing evidence. Any further change requires a separate concrete finding; no deadline expansion, detached cache, synthetic clock or authority substitution is included.


### J41/J42 — terminal lifecycle and Launch-observation qualification

Independent exact J41 review verifies Host test57c4ffb46fbf60d770d9025488aa684e3d5872ec differs from the approved2211814 only by two explanatory comment lines and the whole-case120000 ceiling. On integrated3f0e and the normal strict Host rebuild (PASS21.346s), both original selected-file checkpoint cases complete **2/2 PASS**, zero failed/cancelled/skipped, normal exit0 in79.744s; logcc0890cb59797feced05571f151042516c3fed9a06640e2a507d101b69ccad77. V1 initial Open15009ms, Restore18795ms, body35866ms; V2 initial Open15323ms, Restore24393ms, body41310ms. Each remains within its original separate30000ms operation allowance. Both observed with-file-key entry/return, actual restored second allocation, retained original bytes/nominal bindings, final assertions and teardown succeed. This closes the selected-file whole-case timeout without changing either operation deadline; it does not close the separate mixed15000ms preparation refusal.

Independent exact J42 review APPROVED harnessc62fb0cbd0439c625784e247ab5e9f9990542044 and test1f83f1e0cfe3cc4bd9bacff6bb09a7cb40f8feac. The complete original GetTok Launch diagnostics file passes **17/17**, zero failed/cancelled/skipped, normal exit0 in0.566s (loga3e465d5e1464822225438ffe0d49336518ac7f9fbf9f81124e18f6c60a2fdff), including the two actual serialized-function long-footer regressions. The entire queued-submit file passes **3/3**, zero skipped, exit0 in2.374s (log81efbb639a64bb7874005828f82040b2a5f2a879e4d8a4dac8228463c63fdb2a). The full existing Desktop E2E strict TypeScript project, which directly includes GetTok harness and test roots, passes17.627s with zero diagnostics. Twelve-path fast lint exits0 in7.418s with zero errors and five pre-existing LaunchTeamDialog hook warnings in unchanged sections; it is not a zero-warning result.

All these post-build invocations preserve the same13288-input manifest, including all5886 tracked production files, JSON SHA2569df45ab34d4adb17f3109fda9af650008028e1a3a56b089335ae0d416b288fc3. The normal fast-forward had re-applied sparse materialization rules to two untouched files; both were restored from their exact HEAD bytes before the frozen manifest or any new Node invocation. No source guard coverage gap is carried forward. These scoped successes do not claim actual Desktop/GetTok native E2E or Full qualification.

The previous a330 Windows ARM64 native job150433108847/run48913063806 fails normally at02:00:14UTC before the next source push. Artifact16589284914 SHA25615fade7ef92117da321baad52ccd96d0fe4435c3dd82e3a27a6082368cd57f2e contains host receipt5b49e29147c5366d9c4296d0b8beb25c31e3877c201c3dc60d472be3179bd3ca: open145179ms; bootstrap-timeout at original attempt128970ms against120000ms; claimed/nativeReady/contextApplied true, everReady/usable false, modelRequests0, cleanup true. The later original input observation exhausts its unchanged120000ms ceiling. The50ms CPU projection covers273.578s including cleanup; overlapping method attribution is not startup-only latency or independent call counts. J36 is therefore not qualified as a native-startup fix. Current3f0 native/security/Full jobs remain independently required. PR1330's included changes do not require a separate PR merge; its already accepted ordinary retry is supplementary validation, not an extra scope gate for PR982.


### J43 — candidate result and decision to retain the smaller functional correction

The independently source-approved credential-only candidate builds normally in24.321s with zero diagnostics. Its unchanged ordinary mixed Restore still fails0/1, normal exit1 in39.105s, no skips/cancellations and stable13288 inputs (manifest JSON76b6be896c4542187a3b3300a30acda487293f52cb63375b05fda56218ef9ce1; logc9e204d7f7033d1a916bba064550a9961eb403d12d9ea66aaf26321acde5cdd2). Account readiness leaves2045ms before the original15000ms cutoff; rejection is observed111ms after it, before a recorded binding entry. This does not establish the candidate as a functional correction or quantify its cost reduction. Its separately prepared128-line actual-Runtime negative-control candidate passed independent source review but was never applied or executed.

A concurrent completed second phase diagnostic and its owning-source/history review reveal a different acceptance issue: the15-second value belongs to this positive TEST fixture, not an external Desktop latency requirement. Real buildHostProfile shared member limits are300000ms for Claude/Codex/OpenCode and their templates; nativeMemberRuntimeCapture retains the compiled member value. The nearby15000 management-profile defaults and180000 descriptor request allowance are separate contracts. Commit578d0a0390196e370d0176a0c50547428237a27b introduced this fixture's15000 and its original-span assertion as a positive-case allowance;002801 restores that fixture after integration. The owning plan explicitly distinguished it from shared one-second test defaults and expiry-negative cases. Do not treat an assistant's previous preservation assumption as a new product SLA.

The root therefore preserves the uncommitted J43 source/test candidates and failed receipt as analysis, and restores only its two exact product edits to original blobs9b9cb7dd5ed1838ddb4c32b183fe822556965bfd and8d92900d0d1a2f01df0930a9df084ce936aa4055. No optional checkpoint observer or128-line test framework is published. A new ordinary build must replace candidate dist before qualification. Potential repeated-read efficiency remains a separate measured native-readiness concern, not a prerequisite manufactured by this short positive fixture.

### J44 — align only the mixed positive fixture with its actual Desktop member budget (PRE)

Reuse the parallel continuation's exact four-add/two-remove mixed-case correction: a named local memberTimeoutMs=300000 matching buildHostProfile, assigned to this fixture's selected member before its first initial-model capture, with the existing startedAtMs/deadlineMs span assertion comparing to that same value. Preserve the assertion that original Open/Restore authority is issued once, the same-command no-reallocation checks, all retained checkpoint/selection/credential/Header bytes and cold restart assertions. Do not renew an issued cutoff or change any production/management/probe budget or expiry-negative case. The original native Windows test's120000ms member allowance and180000ms open RPC are separate and remain unchanged; its observed failure is not closed by this fixture correction.

Approximatelyfour added/two changed test lines, zero product; complexity1/10, reliability9/10, confidence9/10 in correct fixture provenance pending actual ordinary complete-case execution. Keep our already-qualified J41 selected-file120000ms whole-case ceiling and its independent30-second operations; no broader600000 selected-file envelope is needed. Require exact independent integration review, normal Host rebuild from the restored source, full strict Host test typing, original mixed positive case and applicable unchanged deadline-negative controls. Record PASS only from their terminal receipts. The parallel continuation continues its separate worktree/C10/canonical-tail scope; reuse its evidence when available instead of duplicating that work.


### J44 — ordinary mixed Restore and unchanged expiry controls qualify

On integrateda2839918046c3a37d67154cba2fb0c4c81334fca, the original restored Host source builds normally (24.343s), and the exact J44 positive mixed case completes1/1 PASS, zero failures/cancellations/skips in50.827s, normal exit0. Log075a26b81b96df48657fbcabaf0a0a6edceed468aa58fac7a789ed122a99abb3 retains the original checkpoint, second allocation, restart and same-command assertions. The four unchanged aggregate/retained-restore/cutoff+0/cutoff+1 deadline controls complete4/4 PASS in0.718s (logea30133a6bf79e4e9bf251186989497d5c18e589518a1e60e197d2176f10e3fc). Full strict Host test typing passes51.735s with zero diagnostics.

The integrateda283 GetTok successor requires a continuously classified error for60000ms before failing the positive Launch wait; a different error does not reset that interval, and any error-free observation resets it. It retains the already-captured participant-derived outer deadline and the original pending/ready/button conditions. This is harness patience, not new product admission or retry. The complete current Launch diagnostics file passes17/17, zero failed/cancelled/skipped in60.721s (loga2c4c4700fa2a1dfb615276d501e6822be2a54e9c055b2b7deb82938841e8b30), including the original failed-dialog control and long-footer regressions. Four directly affected files pass fast lint4.484s with zero output; the complete source guard passes5886 production files/139 frozen exceptions/800-line cap in0.820s.

All completed invocations preserve13288 inputs; common post-build manifest JSON SHA256ed16b90de4fdf124e9c49f112b3f166f418c4f59a27456d6784153b784c4de04. The full current Main feature typecheck instead receives SIGKILL (exit-9) at72.723s, no compiler diagnostics, with unchanged before/after inputs. Preserve that terminal INCOMPLETE receipt. The execution environment exposes no cgroup memory counters, so do not assert an OOM cause. One separately recorded recovery uses the identical pinned compiler, project, source and single-checker settings with lower resource allowances (GOGC10, GOMEMLIMIT96MiB, Node heap384MiB) and passive process-tree memory observations. Its eventual outcome must be recorded independently; neither the previous same-project PASS nor absence of diagnostics qualifies the interrupted invocation.


The separately observed Main recovery also receives SIGKILL, exit-9 at59.610s, no diagnostics and unchanged13288 inputs. Its passive samples show process RSS1265852KiB at25s and1738724KiB at50s; this locates substantial memory use but does not establish who sent the signal. Retain both INCOMPLETE receipts and stop repeated local full-project attempts. Current Full/type CI remains required; completed local Host types and narrowly owned tests are independent successes.

### J45 — qualify the ordinary Desktop member policy in the positive native scenario (PRE)

Two independent primary-source audits trace native120000 to TEST-only commitf8a43c6714b6bc4f14de44e87903652fbc1a0847 (12November), which changed only two positive fixtures from60000 after a Darwin context PUT at60.7s. Ordinary Desktop shared member300000 was introduced by592b4034c224be9518439ef4f0ad486e13181278 (5December), is copied into the current OpenCode template and is consumed by prepareHostSelection. Stage1 section0/P7/P8 and frozenV01–V08 at866568ee421fa595f0c99d4e3dbc0f173062a87d specify functional/native/custody acceptance, not a total120-second startup SLA. The earlier Windows outer-ceiling amendment preserved its then-selected120s clocks within that amendment; this is a separately justified prospective fixture choice. The real a330120s failure remains failed and J36 remains unqualified as a latency correction.

In the existing opencode-v2-embedded-host.native.ts positive profile only, select300000 before capture, matching ordinary Desktop. Preserve the existing captured-runtime-functional-ceiling-v1 policy: each original command gets its one post-ACK input-observation window from that captured member value, so these positive windows also become300000. Do not describe this as bootstrap-only, add a separate arbitrary input ceiling, renew any issued anchor, retry a command, weaken terminal/ownership/negative assertions or infer a performance improvement. The same scenario function is bundled into packaged native qualification; no separate Desktop TEST recipe needs changing for this failure.

One executable literal and four explanatory comment lines change (five added/five removed), zero product; complexity1/10, reliability9/10, confidence8/10 in scenario provenance, actual native success unknown. Keep engine startup120000, Open/Restore RPC180000, read-only snapshot min(parent,now+30000), other RPC60000, native outer Windows600000/Darwin-x64420000/others300000, packaged exit observation480000 and cancellation/cleanup90000 unchanged. Require independent exact review, the complete existing native-v2-input-observation-budget controls with their120s/smaller captured budgets, Host test typing and affected lint. Fresh complete actual source and packaged native results remain required before acceptance; no local helper test can substitute for them.

### J46 — compose the actual crash-and-cold-recovery C10 whole-case ceiling (PRE)

Independent source review confirms two distinct original operation windows: the child's initial Open30000, then its original Restore30000. The cold parent resumes that exact Restore after real child exit86; it must retain the original startedAtMs/deadlineMs and does not receive a third window. The previous whole-case30000 timer can preempt this lifecycle before either original operation's own cutoff is exhausted. The separate continuation observes full C10 outcomes53.413s and40.970s under its broader whole-case allowance, but its terminal receipt remains sourceStable:false/qualified:false because only Git-index ino/mtime/ctime changed. Preserve that receipt's qualification verdict; unchanged SHA/index contents do not retroactively replace it.

Change only C10's whole-case declaration to120000, with two comments describing Open plus the original Restore and bounded remaining fixture/recovery/cleanup allowance. The child runs the same declaration and remains bound by the parent's existing signal. Preserve every original profile/per-RPC clock, real process death, original Header/lease/checkpoint/journal read, retained/claimed evidence, revoked zero-allocation result, no replacement readiness, exact argument/assertion and cleanup. Approximatelythree test lines, zero product; complexity1/10, reliability9/10, confidence9/10 in correcting whole-case composition. Keep the separately qualified selected-file120000 unchanged. Require exact independent hunk review and one complete current-source two-case C10 invocation; no original operation failure is relabelled or retried.


### J45/J46 — terminal controls and the remaining original C10 refusal

The exact native candidate29b99353fbbaeca3217db1db5575bfbedb0c9d93 passes two independent source reviews; its only executable change is the positive member choice. The complete unchanged native input-observation file passes11/11, zero failed/cancelled/skipped, normal exit0 in0.534s (log01a8170236813db04b584a35a77cba44e06157360ed33067d9809d88feb06858). Full Host test typing passes47.463s and all seven changed source/test paths pass fast lint5.612s, both with zero diagnostics. These controls qualify the fixture policy and preserved expiry semantics; actual source/packaged native qualification on the new selected profile remains open.

C10's exact09d389ddcb8f4d1407c0d465165f0c1151e76ac8 test removes only the proved premature whole-case cancellation. Its current two-case invocation completes normally in94.861s with1PASS/1FAIL, zero skipped/cancelled (log97c914dc3fcb67c16b6f5077c70acb2a40105ff47a738662bafe377c868285e7). revoke=true passes39.023s. revoke=false fails53.129s at the unchanged cold.opens() assertion: actual0, expected1, after the original result's ok:true parse. No public refusal reason or original remaining budget is emitted there, so do not infer expiry or source loss from timing alone. Preserve this actual failure and diagnose that existing result/captured original attempt; do not extend its30-second operation window, retry it unchanged or claim C10 acceptance. The selected-file120s whole-case control remains its separately qualified2/2 result.

All four current J45/J46 invocations preserve the same13288 complete inputs, including5886 production files (manifest JSON31498555239874775d983b3215e5bf73575dcebe70f1b8a2209b009643b53273). Publishing these reviewed bounded harness corrections does not declare merge readiness: C10's original operation, complete canonical qualification, current native/Desktop/GetTok, Main/Full/type and security gates remain required. The older native120s failure and both interrupted Main compiler receipts remain unchanged historical evidence.


### J47 — integrate the published fixture/privacy successor and preserve both observation corrections (PRE)

While the reviewed root batch was being prepared for publication, the parallel continuation publishes ec51a857f40f2ce19707e278b8e8578f432d1da5 on originala283. Preserve that complete eight-file successor and its append-only ledger before publishing our unpublished local6dbcbd2f97f2b7386c2480514ff2b4a16d4e29f7 changes. Independent exact incoming reviews approve the three Host fixture corrections and three GetTok privacy files. Its147/147 Host receipt qualifies four complete unchanged-input files, including template7295f5ad15423a8506d053b2aed102da4f779ded, worktree1cc2571eece845dc00031b92a022ce884f11d495 and native-observationcf5924267b1b836bd2f63644a868c2baefb66ae5; the original full canonical cohort remains outstanding.

Keep the root's exact J38/J39 diagnostics, J45 native candidate and Host test09d389ddcb8f4d1407c0d465165f0c1151e76ac8. Exact comparison to incoming Host258004 shows only the root's selected-file phase observation and narrower independently reviewed120000 whole-case ceilings; mixed300000 is identical. Preserve our selected-file2/2 qualification and actual C101/2 failure rather than adopting the incoming600000 ceilings or its index-unstable C10 receipt.

For GetTok use the entire incoming privacy DTO and all existing grace/reset/private-text/one-click tests. Arbitrary text remains inside the renderer; exports are only dialogOpen/checking/errorNoticePresent and the fixed failure classification. Compose J42 by removing only the premature1800-character slice before classification. Adapt its two long-footer controls to the incoming actual serialized-function hostRenderer, assert one observation/no submit, the exact four-field DTO and absence of TEST private values from returned evidence. Do not restore raw text/notices, change error priority, grace/outer deadlines or click/read behavior. Approximatelyone harness line and25–35 meaningful test lines beyond incoming, zero product; complexity1/10,reliability9/10,confidence9/10. Require exact combined review, complete affected GetTok tests, directly inclusive Desktop E2E strict types and lint. Current native/C10/Main/Full/security gates remain open.


### J47 — combined privacy/full-dialog qualification

Independent exact review approves harnessfc4515b86a1d0ec883675283a701fec322dadad8 and test0ba8ac9469eb588791acd70c96088c079aee7e44. Reversing only the removed slice restores incominga71506; removing only three imports and the22-line two-case block restores incomingdec29aa byte-for-byte. teamFlow stays exact4cdae979e44a9093f04198aba51f20bc246a4460; all incoming privacy/grace/reset/one-click controls remain.

On integratedec51, the complete combined Launch diagnostics file passes19/19, zero failed/cancelled/skipped, normal exit0 in2.597s; log03c103e3b448dd5764ba75cb1ec4427946f09e0e9496ee2723715a740aad0931. The existing full Desktop E2E strict project passes17.950s with zero diagnostics, and both changed GetTok paths pass lint3.987s with zero output. All13288 complete inputs match before/after, manifest JSON68b987f9492b00c24547450d45e18b47edf421bb7c2ca1e31a78083c2140aa23. This qualifies the composed harness without exporting dialog text; it is not actual GetTok Native acceptance. Previous source/operation failures and remaining current gates are unchanged.


### Remaining Main original-deadline failures: bounded first-cause observation (PRE)

On published ec51a857f40f2ce19707e278b8e8578f432d1da5, M01/M09/P8 retain two unchanged Main failures from the113/115 full-file run. Source confirms the initial-start uses a single1000ms fixture request allowance covering both source preparations and final send, whereas ordinary generated Main config uses180000ms with170000ms readiness cap. The negative closed-marker case uses a separate whole-start3000ms helper cutoff while normal initial client validation and handshake do not receive the recovery-only absolute remaining callback. The generated Desktop startup profile is60000ms. These differences alone do not prove either observed failure cause or authorize changing a guard.

Reuse the exact previously reviewed positive observer296403/67e88ac19 to capture the actual first BackendOperationsFacade.failure boundary and bounded original source frames. Add only the independently root/restore_review reviewed existing-phase/pending observer to the original closed-marker case. Combined candidate b516ef769f22d57959274cef266d65b4055e2ed4/SHA256f7b3f46a4fe0cb1c5f8d668574e4045b80616e61ffcad4dd8c1b057933d91ffd is162 insertions/11 deletions, zero product lines; complexity3/10,reliability8/10,confidence8/10 for diagnosis only. Preserve every original call, argument, Promise,1000ms request and3000ms startup, deadline-before-invoke, waitForStartupMarker implementation, exact error assertion and all absence/effect oracles. No retries, clock replacement, new guard/native work or timeout changes. Negative observation uses the existing startup diagnostic sink, at most16 closed phase rows and a nonthrowing observer on the original Promise, then one4096-byte snapshot before cleanup. Process-relative timestamps are not elapsed durations without their original origin; missing rows alone are not proof that an event never happened. Restore the environment/sinks/descriptors and preserve original failure priority. This temporary test instrumentation will be removed after diagnosis and will not be represented as latency or full-file qualification.

The unchanged focused two-case diagnostic completes2/2 PASS with41 unselected, exit0,20.427s, stable recorded inputs. Initial-start takes4.457s for its complete multi-operation case and never enters the failure observer. Closed-marker completes487ms: original deadline21498.797, validation phase18500 to18873, child/admission18886 and original unavailable settlement18972.294, before cutoff; no sink rows dropped. These process-relative points describe this successful diagnostic only and do not explain the prior full-cohort failures. Run the same original six-file cohort once with the same bounded observers and stock verbose reporter, without new instrumentation or changed arguments/deadlines, to capture any original first refusal in the previously failing scope. Preserve both outcomes; no source remedy or latency conclusion follows from the focused PASS.

The same original six-file cohort with bounded observers now completes115/115 PASS, exit0,50.453s command time, stable recorded inputs. Initial-start completes3.902s for its whole multi-operation case without entering the failure observer. Closed-marker completes582ms; original unavailable settlement28478.695 precedes its original30923.099 cutoff, with no local dropped rows. This proves successful original paths in this invocation, not the cause of the preserved113/115 or IPC failures. Stop diagnostic repetition without an observed first refusal. Remove only the root-owned temporary162-line observer addition, returning Main test to exact published05b3bfb942b1bd4ae7620e1e900e5be4db481c71/SHA256f30413bf1942062694abfdf946517f3db18450b8e4fb63591adc2832de71551b. Keep all original1s/3s test configurations, assertions and product source. One ordinary complete six-file run after removal is required; do not call the unresolved historical failure causes fixed.

The final ordinary six-file Main/renderer run after removing temporary observers completes115/115 PASS, exit0,63.555s, recorded inputs stable, exact published Main test05b3/f304 and original1s/3s configurations. Preserve earlier113/115 and worker-IPC failures with cause UNKNOWN; no product or timing remedy was made or claimed. Stop further Main repetition unless a new concrete failure appears.

Before the full Host run, preserve the exact canonical package script and all278 files. Its actual shell operand order is274 root tests, one team test, then Claude/OpenCode/Codex fixture models; the older external recorder only admits globally sorted subsets. A separately reviewed recorder copy b85149939323b6259bed5022fcbeeee47f280407573679aa6bdb716f9c33bd31 adds only admission for this exact complete unfiltered order, bound to package bd053d40569ae95575369b22b80b1269171e423fec695ca29f1e63fcbda59f14 and script e5d0f8fc3c6dea07a270a4107fa33c6b848f63ba92479f1f89f8be4deebc9bbc. Original fb3319 recorder stays unchanged; no duplicate, omitted or filtered files, altered runtime flag, environment, snapshot/TAP/exit/qualification logic, retry or affinity override. Eleven added lines replace one admission condition, zero repository code; complexity1/10,reliability9/10,confidence9/10 for matching the original canonical invocation. External plan95d024233a6270c1f58ee4310eb784ff87c664060f6adbb25c8f20fb454b08f8 and launcher30728eb2a41732ac255abe542c647110eb49835b5f734f6866d4216e4e51b522 bind the current ec51 source and original order. Existing strict Host test types pass on identical current tests; current Host production src/dist remains unchanged from the successful3f0 build. This PRE is preparation, not a278-file runtime result.


### Follow-up P8: shared temporary filesystem exhaustion and current-source integration (12 December 2026 UTC)

The original-order complete 278-file Host invocation on ec51 was interrupted through its original tool session after the shared `/tmp` mount reached zero available bytes. The retained log contains 344 passing and 423 failing top-level lines, including the first exact `low-disk` refusal and repeated later ENOSPC writes. These are partial observations, not a completed suite verdict; the remaining failures have not been independently classified. Tool session 7637 returned 130. No terminal recorder receipt or after-manifest exists, and the Node child's own terminal code and final input stability remain unknown. The raw log, before-manifest and explicit interruption decision remain preserved. No source, assertion, disk guard or other task's cache was changed or removed.

The actual goal preflight requires 1,610,612,736 available bytes before provider discovery. Its unchanged unsupported-version assertion correctly refuses to count the earlier disk rejection. A private `/run/pr982-c6ee55e33972-temp` directory has mode 0700, the current user owner, and 5,225,697,280 available filesystem bytes. These are directory/statvfs observations, not an executed CLI probe. PRE: run the unchanged complete preflight file with an explicitly recorded TMPDIR on that filesystem; require the original unsupported-version/account/no-allocation assertions. Product/test LOC change: 0; environment setup complexity 1/10, diagnosis reliability 10/10, recovery confidence 9/10 pending the actual run.

Integrated current remote 0f498b99, the sole child of ec51, after independently reviewing its exact seven code/test paths. Host production source is unchanged. The incoming ledger suffix and the existing local 5,712-byte evidence suffix are both preserved. Source-only reviews accept the complete renderer-local classifier, fixed-field history diagnostics, C10/selected-file watchdog selection, native positive profile and Main diagnostic assertion; they do not provide execution qualification. PRE: perform only the affected existing complete files and strict projects, retain actual native/Desktop/security/Full gates and investigate the separately reported C10 failure before any corrective edit. No competing timed runs or blind retry is authorized by this note.

### Follow-up review: GetTok aggregate wait and proof expiry

Conversation comment 7642750275 identifies a real change in the acceptance waiting policy. Exact teamFlow blob 4cdae979e44a9093f04198aba51f20bc246a4460 uses N * 170000 + 60000 for the full saved roster. The existing Launch dialog queue serializes Host provider plans, and Main awaits participants sequentially. The original 170000 Host operation budget, original proof expiry, configuration checks and one guarded submit remain unchanged. Main rechecks every earlier proof; the renderer checks current draft and time before submission. No expired-proof admission defect caused by this waiting delta was established, so no product fix or rollback is proposed.

The stable ec51 ordinary Main cohort (115/115) and GetTok script cohort (156/156) prove their controlled assertions, not healthy native preparation beyond the former 240 seconds. The existing complete Launch dialog file contains seven additional serialization/barrier cases to execute. A future native PASS under the larger bound will not be represented as proof of the old 240-second bound or as repair of the distinct Restore/managed Live Add failures. Actual current native GetTok qualification remains required.

### P8 PRE: retain the actual account fixture before mock restoration

The current 0f two-file Main/Launch invocation completed 234/235 assertions with stable recorded inputs and actual exit 1. All 43 Main cases passed. The sole failure is the initial OpenCode account-binding case: the late `getMockImplementation()` result is undefined. Installed Vitest 3.2.6 clears its explicit implementation slot in `mockRestore`, while ordinary mock calls still fall back to the original factory function. The full-file afterEach hooks therefore expose a fixture-reference defect; they do not establish an account or queued-Create product defect.

M02/P8, baseline 0f498b99 and test blob e6e2b9c9e9a4b782206b33006077747cce7f7045: move the existing original-function getter to module scope after imports, before any hooks. This retains the exact initial function without an extra loadView call. Preserve every response, account token, Promise barrier, refusal, single-submit assertion, deadline and cleanup. The independently reviewed candidate is e91161f36fef3491b12bde9d0027eda0782660fd, +3/-1 test lines, zero product changes; complexity 1/10, reliability 9/10, causal confidence 10/10. Verification must run the complete 192-case Launch file so preceding restoration hooks execute, plus affected lint and the existing required type gate.

Current completed evidence: unchanged preflight full file 2/2 PASS after explicit TMPDIR recovery; all ten GetTok script files 158/158 PASS; complete CDP file 15/15 PASS; strict Host test project PASS. Each recorded input set is stable. These are scoped results, not native/Desktop/Full qualification. The separately audited author's current saved-model-probe file is 54/54 PASS, actual exit 0, with identical source closure and preserved raw manifests; its unrelated temporary C10 diagnostic does not enter that file's execution. The old C10 1/2 failure and later diagnostic 1/1 PASS remain separate, and the original cause remains UNKNOWN.

The current complete Main test type project ended with SIGKILL after 68.879 seconds, with no diagnostics and stable source. OOM is not established. PRE: one compiler-only resource adjustment, retaining the exact project and strict command, with GOMAXPROCS=1, GOGC=50 and GOMEMLIMIT=768MiB explicitly recorded. No compiler option, checked file, timeout or application setting changes. Product LOC 0; complexity 1/10, reliability 8/10, recovery confidence 7/10. A second signal without diagnostics remains incomplete and must not be relabelled PASS.

### P8 POST: complete account-fixture verification and unchanged qualification limits

Applied exactly the independently reviewed e91161f36fef3491b12bde9d0027eda0782660fd test candidate. The entire Launch dialog file completes 192/192 PASS, actual exit 0, 80.001 seconds, stable recorded inputs; log bb79c2f30bbc23340ffbcf0e2edf661ebe3c023e234bb4050c5da6c7893a2f2c. This includes the previous account-binding failure, all preceding cleanup hooks and the seven actual dialog serialization/barrier cases. Fast lint and Prettier check pass on the same bytes. The earlier 234/235 result is retained. Main's unchanged 43-case full-file success comes from that earlier invocation, not an invented new combined 235/235 run.

The strict Desktop E2E project and existing additional History/CDP strict project pass with stable inputs. One Desktop type attempt did not start because the command contained a misspelled pinned-Node directory; its FileNotFoundError receipt remains a preparation failure, not a compiler verdict. The corrected command uses the exact previous successful argv. The one Main compiler resource-adjusted attempt again ends with SIGKILL, after 26.519 seconds, zero diagnostics and stable inputs. No additional local Main compiler retry is scheduled; the final required CI/type gate remains open.

The author's full native input-observation file also has an auditable 11/11 PASS, exit 0, before/after manifest 31498555239874775d983b3215e5bf73575dcebe70f1b8a2209b009643b53273 and raw log 01a8170236813db04b584a35a77cba44e06157360ed33067d9809d88feb06858. Its actual native harness 29b99353fbbaeca3217db1db5575bfbedb0c9d93 and test cfed46383eea19c809082d6bb9d851f5b21e947b exactly match current inputs. The test reads that one harness and uses Node builtins with controlled clocks; it does not run a native binary. Reuse is limited to these eleven controls, not native platform qualification.

Next existing boundary: run the complete current runtime-team-host file, without a name filter or extra timeout, under the explicitly recorded recovered TMPDIR. The original operation clocks and 120-second selected-file/C10 whole-case watchdogs stay unchanged. This is the required affected-file denominator after 0f, not a repetition claiming to explain the previous C10 failure. Preserve any actual failure and returned observations before selecting a correction. Final native, packaged/Desktop, security and Full gates remain required; the unsupported CodeQL endpoint and absent browser context do not establish alert 628 clearance.

### P8 POST/PRE: full Runtime result and bounded first-cause investigation

The unchanged complete runtime-team-host file finishes 110 tests: 108 PASS, two FAIL, zero skipped/cancelled, actual exit 1 in 867.968 seconds. Recorded inputs are stable; before/after manifest d2b3d287575d0d893000d152f810e51e1e4a307086b75e37e561a200c580f534 and log 820fca8df26e3af5c78a5886d4cc42fa4036f0a069eb2d099e5983bdfa39b4a0 are retained. Both selected-file Restore cases and both C10 cases pass in this invocation; this does not explain the preserved historical C10 failure. Case 80 fails its queued-delivery assertion after the original provider-create path reports a caught unknown failure. Case 82 returns matching successful concurrent Restore receipts but nativeReady is false. Neither observation establishes a timing cause or authorizes a longer operation budget.

Integrated independently reviewed remote 03f070213b462bed436d427dead02089678940be, preserving both local unpublished paths byte-for-byte. Its sole twelve-line change writes the already registered synthetic GetTok fixture key into the fresh private OpenCode data store, using exclusive creation and private permissions. Host production/test source is unchanged. The prior full GetTok scripts and Desktop strict results apply to 0f; the affected current scripts/types and genuine native journey still require verification.

PRE for the two concrete Runtime failures: inspect retained originals and add only temporary bounded observations at the existing test callback/owner boundaries if the source alone cannot identify the first failing condition. Preserve the exact original return values, promises, exceptions, assertions, generations, authority, deadlines and cleanup. Emit only fixed labels and scalar facts from already evaluated operands; do not add provider or authority reads, retry, synthetic readiness, renewed budgets or raw profiles. Run the existing two cases once with that diagnostic source, then choose a minimal correction from actual evidence and remove temporary observers before final complete-file qualification. Estimate 20-80 temporary test lines, zero product changes; complexity 2/10, observation reliability 9/10, causal confidence remains 5/10 until the original refusal is observed. A focused result does not replace the 110-case denominator.

The reviewed temporary scope is fifteen added callback-observation lines for case 80 plus eighty added/four reindented lines for case 82. The latter uses one pass-through RuntimeSessionPreparation.open spy immediately around the original two concurrent Restore RPCs, with eight bounded in-memory events and an original Error reference. It restores the method and projects only allowed code/reason/source-frame coordinates after the original receipt; no raw stack, message, profile or extra authority read is emitted. The actual temporary delta exceeds the initial estimate by fifteen lines, with no added product behavior. Both observers will be removed before the final candidate. The selected positive checkpoint case inherits a one-second fixture allowance but asserts no duration; this observation alone is not an expiry diagnosis or authorization to change it.

### P8 PRE: correct the two proven positive-fixture assumptions

The single focused diagnostic invocation reproduces both failures, 0/2 PASS, actual exit 1, 10.597 seconds, stable recorded inputs. Log a8c56970f0ff866c40332df4a96495eef3a9436b63b9f8da1ce9347d41a449ed records case 80's exact first callback refusal: observed-preparation/assertion. The selected configuration actually calls prepareForOriginal, which directly captures the effective profile and does not dispatch prepareDerived. Therefore the old observer leaves configured undefined and itself prevents provider creation. Independently reviewed minimal fix: observe prepareForOriginal with the same original delegation, filter, profile copy and returned identity. All persisted selection/digest/identity, queued delivery, replay and corruption assertions remain exact. Five added/five removed test lines; complexity 1/10, reliability 9/10, causal confidence 10/10.

The same diagnostic records case 82 entering RuntimeSessionPreparation.open at 1797049026930 and synchronously throwing TeamLaunchError hold/opening-original-lost at 1797049027165. Its original captured attempt started at 1797049026089 and expired at 1797049027089. The actual source stack identifies launchPreparation.js checkRecord:232. Source review confirms the prepared claim had passed before consumed=true; the original open callback runs synchronously, the active entry is removed only after that call, and the deadline callback does not abandon a consumed opening. The 235ms guard interval crosses the remaining 159ms allowance; each OR operand was not separately instrumented, and no cryptographic performance cause is claimed.

This positive checkpoint scenario inherits a one-second common TEST fixture allowance but asserts no one-second external contract. The ordinary current Desktop Claude member profile uses 300000ms. The independently reviewed correction sets that same allowance only in this case's changeProfile before initial capture, preserving source/target timeout equality and every existing readiness, checkpoint-source, concurrent replay, delivery, usage, stale-generation and authority assertion. The original expired one-second receipt remains a genuine failed invocation. Common profile, production clocks and exact-cutoff negative controls are unchanged; no old attempt is renewed. Approximately four added test lines; complexity 1/10, reliability 9/10, causal confidence 9/10 for the fixture mismatch, without claiming that every earlier failure has the same cause.

Remove both temporary observers completely, apply these two narrow fixture changes, then run strict Host test types and the complete 110-case file with original runner flags. Preserve the complete-file result as its own evidence. The existing exact one-second/+0/+1 expiry controls remain required and unchanged; no new product mechanism, fallback, cache or retry is introduced.

### P8 POST: final positive fixtures qualify the complete Runtime file

The exact independently reviewed Host test candidate bc010d1a9707b4ce171a3deab8ca18b317fc94ef first passes the strict Host test project, then the complete unchanged 110-case selection: 110 PASS, zero failed/skipped/cancelled, actual exit 0 in 795.503 seconds. Inputs remain stable, before/after 0ebde556cb431e0ac97f3150cc6d8436b8493cfc4fd65fc352ce2d3a6fdccf79; raw log 61b0e6dd965fd09050d87f4c782bf4fc485c4a15b7dd87a89854b8441c03c3da. Cases 80/82, both C10 branches, selected-file V1/V2 and all existing exact-expiry controls in this file pass. Both temporary diagnostic observers are absent. This closes the affected Runtime-file denominator, not the distinct canonical 278-file, native, Desktop, packaged or final CI gates. The previous 108/110 and diagnostic 0/2 results remain immutable failed invocations with their original inputs.

### P8 PRE: three new Windows retained-Main failures on published 03f

Windows x64 job 150481044581 in run 48927373337 fails step 14 on published 03f. Its first two commands finish with 289 PASS/4 skipped out of 293 Host tests and 63/63 broker protocol tests; the third retained-Main cohort finishes 213/216 PASS. Two capturedHostClient pressure cases report request-timeout/unknown with the existing 3000ms startup/request setting. These cases were not part of the earlier Main43 or six-file115 runs. The current log does not distinguish initial handshake/native binding from the subsequent launch request. PRE: add only a temporary test-local fixed phase and bounded projection of already recorded primitive calls, emit after the original failure and rethrow the identical error. Preserve all 48 members, 24 preparation/32 Stop pressure barriers, native custody 2000ms, Stop 1500ms, queued Stop 20ms, original 3000ms limits and every assertion/cleanup. Run the existing complete owning file once for first-cause evidence. Estimate 25-40 temporary test lines, zero product changes; complexity 2/10, reliability 9/10, causal confidence 5/10 pending evidence. No budget or product correction is yet justified.

The third failure is the actual effects/pins source-callsite test: source.split(begin) has length 1 instead of 2, before its behavioral assertions. The exact published source contains the expected begin/end once; committed marker drift is excluded. Byte-level analysis proves the same valid source represented with CRLF loses this literal-LF begin match, while CRLF-to-LF normalization restores the entire original source and both uniqueness checks. The six-file Windows artifact binds the correct source HEAD but contains no physical source/EOL settings, so CRLF as the historical runner cause remains an inference. PRE: normalize only CRLF after this existing source read, following the already established readers of the same scenario. Keep both exact uniqueness checks, extracted production tail, effects-read count, pin order and original error identity. Verify the equivalent LF/CRLF inputs and complete existing owning file; no fallback marker or synthetic production tail. One test-line change, zero product changes; complexity 1/10, reliability 9/10, confidence 10/10 in the demonstrated portability defect and 8/10 in attribution to the observed Windows failure. Current Windows qualification remains required.

### P8 POST/PRE: current GetTok scripts, source portability and retained Windows observation

All ten current 03f GetTok script files complete 158/158 PASS, actual exit 0, 30.832 seconds, with stable recorded inputs; log 9e8d4b771074dd9390643bc774fd18c1cfcce8a16429fcbd7d1939091fd30db1. This verifies the updated script closure, not the queued joined native/Desktop journey.

Applied the independently reviewed source-marker blob 8ae850766a85be1bf9431f9b49f5fdc3080bbe68 and pressure-observation blob cfbdcafbf77961f901605026d5da3e57a38936b1. Their complete existing two-file Linux invocation passes 56/56, actual exit 0 in 50.314 seconds, stable recorded inputs; log 727d12199003c42de74e2b0113aeaee1a93ddd34341ccc3f9842967adf68ee53. The actual source-callsite behavioral assertions execute successfully. Independently checked LF/CRLF normalization yields the same whole source and 221-byte extracted tail 35a0d610407f21d0b808c7c65df35a0de6bd4991a5b8b71b4f0efa265c347566. The pressure failure observer does not emit because both cases pass; this does not establish the earlier Windows first cause. These Vitest receipts retain the stated incomplete transitive dependency inventory and are not Full qualification.

PRE delivery: retain the reviewed, failure-only 29-line test observer for the next ordinary owning Windows CI invocation, because Linux success supplies no Windows phase evidence. It emits only fixed mode/phase and the six original numeric counters after a failure, preserves the identical thrown error and existing cleanup, and changes no startup/request/custody/Stop deadline, queue size, call or assertion. This is a diagnostic candidate, not a claimed Windows repair; remove it after the actual original failing boundary is understood and qualified. No speculative client timeout or product edit is authorized by the Linux PASS. Publish the coherent reviewed fixture corrections and evidence, require the current Desktop E2E strict project and final applicable CI/native/Desktop/security outcomes, and continue the Windows investigation on the resulting exact ref.

The full Desktop E2E strict project now passes on the current inputs, actual exit 0 in 7.949 seconds, stable before/after c13a2af7b5a55a8ac39002b6ad6103373b8a2964b042adff20596435511f98be and zero diagnostics. A directly applicable fast-lint check of the two changed Main test files reports one import-sort error in capturedHostClient.test.ts. Its import block is byte-identical to published 03f; the newly added phase observations introduce no imports. PRE: move only the existing node:util declaration after node:url and the existing retainedNativeCustodyInputs named binding after assertRetainedServiceCapacity. The existing parser/formatter rule, imported bindings, non-builtin module order and entire executable test body remain unchanged. Two moved lines, zero product changes; complexity 1/10, reliability 10/10, confidence 10/10. Re-run only the affected existing lint check; the preceding full-file runtime result keeps its exact source hash and this import-only equivalence is reviewed explicitly. Do not relabel the original lint exit 1 as PASS.

The exact import-only candidate aa68450a3c5df8e4a73ff9fa16241f394bfeac9f passes that affected fast-lint command, exit 0 in 4.090 seconds, stable recorded inputs and empty diagnostic log. The entire executable test body is identical to the earlier 56/56 candidate; that runtime receipt remains bound to cfbdcafbf77961f901605026d5da3e57a38936b1, with only the reviewed standard-library declaration/named-binding ordering difference. No additional 56-case run is invented. All current native/Desktop/Windows/security and Full qualification requirements remain open until their actual owning evidence completes.


### J48 — expose the already-returned cold C10 result without new authority reads (PRE)

The J45 C10 positive cold branch resolves its original RPC and passes the existing ok:true parse, then records zero provider allocations instead of one. Source review confirms that Restore returns the Runtime projection after startMember completion; a caught preparation failure can complete that RPC without native allocation. The original test does not emit the public projection or remaining original budget, so elapsed whole-case duration alone cannot distinguish expiry from a different refusal.

After the unchanged ok:true parse, retain its parsed response in a local variable and add a bounded message to the same opens()==1 assertion. Export only fixed enum/boolean phase/custody/native flags from that already-received JSON response, explicitly labelled capturedOriginal snapshot fields, one after-response clock's relative original elapsed/budget/remaining and existing preparation/account/provider counters. Runtime fixture responses cross NDJSON/JSON.parse and the already-asserted original booleans are primitives; no raw identities, paths, material, errors, getters, BigInt or cycles reach JSON.stringify. Keep the original.read() fenced/currentness operation after the allocation assertion; add no owner/source read, RPC, guard, wait, effect or deadline.

Two independent exact reviews APPROVED candidatea207e06ec7ebf2d3ab26c22836f34ee808cf1fb5 from09d389; patch SHA2563fcc8c4e76285e4348344084cda895e42f9a78c48fcb1a14479b80a4b46c1863,25 additions/2 removals, zero product. Complexity1/10,reliability9/10,confidence9/10 for bounded triage. deadlinePassed describes the moment of the response assertion, not proof that expiry was the first cause; capturedOriginal is not a current durable record. Require one current selected revoke=false diagnostic invocation, original source manifests, affected lint and Host test typing. Preserve the original failure and do not repeat unchanged or change the operation budget from this observation alone.


### J48 — selected diagnostic attempt completes without reproducing the original refusal

On published0f498b99e71428c1bf427c8be4c4cb81526c7642 plus the reviewed diagnostic only, original C10 revoke=false completes1/1 PASS in44.565s, normal exit0, no failures/cancellations/skips; loge2a8d7cd6a0c857cc4a666d4e0747623381f9fc3860d12b143eb98b5e19ea709. The original30-second operation and120-second whole-case clocks are unchanged. Since the allocation assertion passes, no diagnostic message is emitted. This successful scoped attempt does not establish the cause of J45's real refusal or prove it repaired; retain both outcomes and the conditional observation for a future actual failure. Full current Host test typing passes54.117s and affected lint6.193s, zero diagnostics. All13288 inputs stay unchanged, manifest JSONb41796d2b5d95b7ed42a88ba4c856099eefb52ae07e565e75abe547df3389563.

### J49 — finish the current complete saved-model file under its original runner

Independent exact coverage review finds54 current top-level cases in saved-team-model-probe.test.ts blobe7fc73b3be581c496d32678121d15369f9b8c469. The historical ca1 segment completed53 cases with592.755s summed case durations, but its overall batch was unqualified and current saved/project owners differ at21 existing source/dist paths plus the new project helper. J40 still has only three published successes, no exit/final/after manifest and UNKNOWN process liveness; do not alter those artifacts or signal an unidentified process. The long fourth case intentionally performs72 real recoveries; its historical217s and373 completed scrypt callbacks are not evidence of a hang.

Run the complete current original file once with the pinned Node and unchanged --test-concurrency=1 --test-timeout=600000 options, no name filter, new test instrumentation, deadlines or behavior edits. Preserve current source/dist/dependency manifests and the existing passive parent heartbeat, record the true terminal totals, and do not automatically retry a lost channel. Full54 qualification is separate from canonical278 and actual Native/Desktop/GetTok. The ordinary CI shard1 selects all278 files; Host process acceptance selects only19, so its success cannot stand for the full cohort.


### J49 — current complete saved-model qualification

The original complete saved-team-model-probe.test.ts now finishes54/54 PASS, zero failures/cancellations/skips/todo, normal exit0 in551.312s. Log SHA256930daf4dad577b3927cc54af81f5451e7018f5ae3d8676cb051fef74cc91a314; all13288 input files match before/after, manifest JSONb41796d2b5d95b7ed42a88ba4c856099eefb52ae07e565e75abe547df3389563. This is published0f498 plus the already reviewed unrelated J48 diagnostic; the actual saved test, owning Host source and compiled output are frozen throughout. It closes this current full-file gap without filtering, changing the original runner's600000 default or replacing real crypto/filesystem checks. The old J40 lost-channel record remains UNKNOWN/INCOMPLETE and is not rewritten.

### J50 — qualify the entire current Runtime/Host file

Run the existing complete runtime-team-host.test.ts once, with the normal pinned Node/serial600000 runner and no name filter. Retain every explicit test limit, the published narrow selected-file/C10 lifecycle ceilings, ordinary mixed fixture and J48's bounded failure diagnostic. The prior focused selected-file, mixed and C10 results do not constitute a full-file result. The ordinary CI package command covers this file, but the separate19-file Host process lane does not. Current source CI has not yet started its canonical shard, so this full direct consumer qualification resolves a concrete remaining gap.

Official Node24.21.0 source confirms FileTest has no aggregate file timeout; the CLI default is inherited by individual tests unless their own option overrides it. The external parent wait heartbeat adds no whole-command watchdog. Do not change either setting or infer a hang from a long file. Require actual full terminal totals and unchanged input manifests; retain any original operation assertion failure for specific diagnosis and do not retry automatically.


### J50 — terminal full-file failure with a proven filesystem-capacity failure

The complete Runtime/Host invocation terminates normally with43 PASS/67 FAIL out of110 tests, zero skipped/cancelled/todo, exit1 in344.961s. Log SHA2568725e420d6e445a33fc7bd83b24725a04bd8faee3ba27241dbbfcd9b43e6b558; all13288 inputs remain unchanged, manifest JSONb41796d2b5d95b7ed42a88ba4c856099eefb52ae07e565e75abe547df3389563. Retain its original FAIL verdict and full log. Explicit ENOSPC begins in selected-file case30 at TeamOwnerStore.write/atomicWriteFileSync;14 explicit capacity failures and later generic writer/fingerprint failures follow. The actual fixture filesystem /tmp had zero available bytes when inspected after the run. The previous preflight measured the distinct workspace filesystem only. Do not classify the67 failures as67 independent product regressions, or infer that an earlier failure necessarily had the same cause.

The early cold-conversation case2 still fails the original member-terminal poll after Restore returned ok:true; the two nested-observation cases return hold/unknown before their intended observations. Their original causes remain unknown. Source inspection establishes only a possible masking path: a preparation refusal can return a projection without allocating a replacement provider, leaving the fixture's old session and its prior submitted input in place. Timing and the positive RPC envelope alone do not prove that this path occurred.

### J51 — restore owned temporary capacity and expose the existing cold reply state (PRE)

Before another command, preserve the J50 evidence and isolate new TEST temporary files and Node compile cache in a fresh task-owned /dev/shm/pr982-fea792f4c784-j51 area. This is a different available writable filesystem; its statvfs does not carry NOEXEC. Keep the pinned Node, compiler, serial runner, test assertions,200 poll turns and every original runtime/RPC/test budget unchanged. The external parent must preflight both workspace and effective temporary/cache filesystems at the existing256MiB minimum, record their available bytes and sample capacity with its existing25-second heartbeat. These filesystem quotas are not physical-memory reservations.

The already-saved checkpoint ZIP alone is relocated with exact bytes/mode/Library attributes and its original absolute path retained as a symlink; SHA2566c89473ae6f4776b7d6b731fe0db9c9e04a8d8ac83560f5f32c78e1011113e78 is verified before and after. The relocation receipt records workspace350412800 available bytes and the destination5156397056 bytes. No foreign cache, source, dependency, canonical manifest, unknown process or historical J40 temporary directory is removed or changed.

Apply only the independently reviewed conditional case2 diagnostic: retain the already-returned Restore phase/custody/boolean flags and existing allocation/session counters, and project the record already read by each existing terminal poll. Export fixed enums, booleans and counts; close optional diagnostic/terminal fields to their finite enums. Add no authority or filesystem reads, timers, retries or input effects. Emit one failure-only bounded TEST_MEMBER_REPLY_FAILURE record, suppress any diagnostic-construction error and rethrow the exact original assertion error. Approximately41 added/5 removed test lines, zero product; complexity1/10,reliability9/10,confidence9/10 for observation, root cause still unknown. Require independent exact review, one materially environment-corrected selected invocation, affected strict Host test typing and lint, then decide from the actual result whether a further semantic correction or full-file qualification is needed. No successful diagnostic attempt by itself erases the original failure or proves its cause.


### J51 — cold reply refusal reproduces with available temporary capacity

The reviewed c333511b43d562fd9b6ba534da2928109b50a1ac diagnostic finishes0/1, normal exit1 in8.464s, zero skipped/cancelled, unchanged13288 inputs. Log SHA2561c1e5a45d7c263843d992ed60cefd6650b6437d94923ee6ce3e1641ea1700bbb; manifest JSON2c1a0dae996db56474c3f901e0b5b74577b50451355e9b080f55bc9fce67ca63. The effective temporary/cache filesystem has5156397056 available bytes before and5147828224 after; workspace331059200 before/330989568 after. This invocation has no ENOSPC and its refusal cannot be treated as a proven consequence of J50's later full-disk failure.

The actual already-returned Restore projection is unopened/released, sealed/nativeReady/attached false, with zero additional opens and no new session. The last existing terminal poll sees the new Runtime record with one admitted input, no terminal outcome, and both input/operation comparisons against the old session false. This proves that the existing fixture's prior submits.length===1 can mask no replacement allocation. It does not identify which original preparation/source/deadline guard refused the Restore. Preserve the1000ms captured member budget and existing200-turn predicate while locating the original rejection through the existing preparation flight; do not increase clocks or infer expiry from the6.238s whole-case duration.

### J51B — complete the actual bootstrap/profile consumer file

Independent coverage review finds only the historical three-case J32/J33 qualification for runtime-team-bootstrap-profile.test.ts b8ad2198ed1b4ad34610774e7f8461adbef3ca2d. The147-case cohort excludes it. With the selected J51 terminal collected, run that complete existing file once under the same pinned Node/serial600000 flags and newly recorded temporary environment, preserving its own10/15/30-second watchdogs and actual64MiB profile boundaries. No source or assertion edits, GUI, native credentials or external API are needed. This closes a concrete full-file coverage gap while the separate cold-Restore rejection is investigated; record the actual terminal result and preserve the complete current input freeze.


### J51B — complete bootstrap/profile file qualifies

The complete current runtime-team-bootstrap-profile.test.ts finishes72/72 PASS, zero failed/cancelled/skipped/todo, normal exit0 in21.125s. Log SHA2564c3c50be037099bfffe42d70b055346a1a433b46497c662208a4ca89c0f49b2b; all13288 inputs remain unchanged, manifest JSON2c1a0dae996db56474c3f901e0b5b74577b50451355e9b080f55bc9fce67ca63. Both real64MiB profile boundaries and every adjacent initial/recovery/source-loss case run in the original full file; no heap override, test filter or deadline change is introduced. This closes that full-file gap. The separate Runtime/Host cold Restore refusal and canonical/native/Desktop/GetTok/security gates remain open.


### J52 — locate the original cold Restore preparation refusal (PRE)

The J51 projection establishes no replacement allocation with healthy temporary capacity, but neither the exact rejection nor expiry. Reuse the existing selected-file diagnostic pattern at RuntimeOwner.prepareSession for this one exact Restore reference, normalized source binding and target backend/team/run/member. Call the original method with the original receiver and arguments, return its exact flight and promises, and preserve any synchronous throw. Observe at most two result/settlement events; close error codes to finite owner/filesystem codes and sanitize at most three repository-relative compiled source sites. Capture the supplied original deadline only as data and observe remaining time after the original call; a timestamp at observation is not automatically proof of the first rejection cause. Emit these observations only through the existing failure-only record.

The proposed patch adds43/removes1 test lines beyond J51; zero product, additional guards, filesystem reads, retries or changed budgets. Complexity2/10,reliability9/10,confidence8/10 in locating this refusal. Require independent exact review before application and one selected original case with the existing frozen source/temporary-capacity recorder. Keep the old J50/J51 failures. If the preparation result succeeds and rejection occurs later, report that limit rather than inventing a cause or extending the1000ms member window.

Independent coverage review of111 root/parallel terminal receipts also confirms that full team-launch.test.ts, team-readiness-preparation.test.ts and team-roster.test.ts are not yet qualified: the old canonical tail lists them as planned, and the147-case group/72-bootstrap/54-saved results do not include them. A single ordinary serial three-file invocation is admissible after the selected diagnostic terminates, if source remains frozen; controlled providers/model probes require no external native provider or GUI. Preserve every original test, watchdog and cleanup operation. Do not claim the three-file result as the entire278-file canonical qualification.


### J52 — selected cold Restore succeeds without reproducing the refusal

The independently approved32bc7b17fe411a51ae59819b9171d715cda8641f conditional preparation observer preserves the original invocation and completes1/1 PASS, zero failed/cancelled/skipped, normal exit0 in7.572s. Log SHA256d034256dad7e432e593388a923938985d4d62503c2f4031130f189f8074376a6; unchanged13288 inputs, manifest JSON504a2d09d3537b0a00d5a1fda83a8bf95da520e52a131b20ef30d292260756f1. The failure-only diagnostic is not emitted. The result qualifies this particular original conversation/provenance/cold-read scenario but does not establish or repair the cause of J50/J51's no-allocation outcomes. Preserve their receipts and the bounded conditional observer, do not increase the original1000ms budget or run another unchanged selected attempt.

Proceed with the separately justified three complete contract files, then the complete Runtime/Host file under the already corrected effective temporary filesystem and conditional diagnostics. J50 never qualified that complete file because of actual capacity failures. This whole-file qualification remains necessary even though the selected diagnostic succeeds; it is not a substitute interpretation of the original failed invocation. Require actual full totals and unchanged inputs before reporting either result.


### J52 — three complete team contract files qualify

The ordinary unfiltered serial group team-launch.test.ts, team-readiness-preparation.test.ts and team-roster.test.ts completes103/103 PASS, zero failed/cancelled/skipped/todo, normal exit0 in14.150s. Log SHA2567a0cf5f9728045579c7b0b23540bf9cceed1e49d62157f16dbeb778430d0d279; all13288 inputs remain unchanged, manifest JSON504a2d09d3537b0a00d5a1fda83a8bf95da520e52a131b20ef30d292260756f1. No test filters, native substitutes, changed deadlines or source modifications are introduced. These three concrete full-file gaps are closed; current canonical278, complete Runtime/Host and native/Desktop/GetTok/security acceptance remain separate gates.


### J52 — first actual manual Windows ARM64 native receipt, with its exact limits

On published0f498b99e71428c1bf427c8be4c4cb81526c7642, job150466199553/run48922904112 completes the actual manual model/tool/MCP/approval/media/Stop/cold-Resume step successfully. Artifact16596435753 ZIP SHA2563bea3b3cb7224c013d8d51c806a5e941aa55b306f410e77087ef62b97ffa1b60 contains the independent PASS receipt SHA2568594b8a93416baa57b18218a3ce6a8192dfc200cf7c8d78de70e99653e4e06fb: Node24.21.0/WinARM/OpenCode2.1.4,313921ms, cleanup:true,cancelled:false,11 model requests and no model failures; all seven native phases complete. The original Windows Job custody receipt also passes, including surviving-descendant cleanup and preservation of the neighboring Job. openElapsedMs64541 reaches ready/context-applied with the captured300000ms member profile. Two distinct original input windows retain their post-ACK anchors73394/141909ms and individual300000ms ceilings; do not combine those phases into one input window or claim this result isolates the causal effect of J45's budget selection.

The whole job is CANCELLED during the subsequent automatic-approval case after the branch advances. Later management/catalog/permission/product-proof steps are skipped. The receipt explicitly has desktopQualified:false/releaseQualified:false. This is actual scoped manual-native qualification on0f498, not a full Native/Desktop/current-success claim. The incoming03f07021 changes only a GetTok TEST harness; fresh whole-lane/current checks remain required.

### J53 — integrate the published GetTok credential fixture and qualified Launch mock correction (PRE)

At the03:55 ordinary snapshot the remote successor is03f070213b462bed436d427dead02089678940be, direct parent0f498. It adds twelve lines only to scripts/e2e/gettok-native/teamFlow.mts (4cdae979e44a9093f04198aba51f20bc246a4460 tofcaa86d1b7fab663a1b8b2a2dde9ef7b77bcdf37). Two independent source reviews confirm that the existing per-run synthetic credential is already redacted and is written before desktop.start into the fresh TEST XDG data directory's opencode/auth.json with0700 parent and exclusive0600 file. The exact selected provider key matches configuration/model/Host account capture; the existing currentness/namespace/binding checks and native credential import remain in force. Keeping the original config key preserves Main's existing credential-backed classification and no-direct-probe behavior. No real user account path or operation budget changes. Correct only two misleading comment lines to distinguish original account-source capture from the V2 child's owned namespace; independently approved candidatefb835f896d682598132806e6ccf735727d0d02bb, patchabfcae4d2210081c6830dd26c9c387ca9f17d2ddfdbfaf8fdcc5b0bbf698d65d. Actual GetTok native qualification of this fixture remains open.

The parallel ordinary Main/Launch cohort terminates234/235 with the sole failure originalLoadView is not a function. Its narrow fixture correction captures the original factory implementation once at module initialization before afterEach restores the explicit mock slot. Exact test patch4f497999f03aecf154ad69352bdae5a1c5ebc789699258fc7aac48d8c66f1df3 adds3/removes1 lines, baselinee6e2b9c9e9a4b782206b33006077747cce7f7045 toqualifiede91161f36fef3491b12bde9d0027eda0782660fd. No mock calls/responses, barriers, assertions, cleanup or clocks change. Its complete corrected Launch file passes192/192 in80.001s, normal exit0, exact before/after manifest36cead33cf61eb810ca907df32c414ace1bd6cf6ef4efbf12e21008811a0a0c3; logbb79c2f30bbc23340ffbcf0e2edf661ebe3c023e234bb4050c5da6c7893a2f2c. Affected lint and formatting also pass. This is not a new combined235 PASS or a Main strict-type result; the parallel strict compiler interruptions remain recorded.

After the root's active full Host terminal, recheck the remote head and integrate through the ordinary successor path, retaining every incoming change and our append-only evidence. Apply only the exact reviewed Launch test and comment candidate if not already published. Approximatelythree test lines andtwo comment lines beyond the incoming successor, zero product; complexity1/10,reliability9/10,confidence9/10. Run the applicable strict Host test and Desktop E2E projects and affected lint against the actual combined freeze; preserve existing source guard, required checks, original clocks and normal merge policy. Do not re-run the already-qualified192-case Launch file merely to duplicate the parallel receipt. All later qualification must identify its actual source/dependency tuple and remaining limits.


### J52 — complete Runtime/Host result: two localized failures remain

The corrected-environment full invocation terminates110 tests with108 PASS/2 FAIL, zero cancelled/skipped/todo, normal exit1 in923.067s. All13288 inputs remain unchanged, manifest JSON504a2d09d3537b0a00d5a1fda83a8bf95da520e52a131b20ef30d292260756f1; log SHA256da6dfead76e6d26e7c277e81537893ad30bc4c05a7a9b61d9c9a43390caf3447. Effective temporary capacity stays above5.14GB throughout and no ENOSPC appears. Original case2, mixed Restore, both selected-file variants, nested asynchronous observations and both C10 branches pass in this whole-file execution. This does not retrospectively establish the causes of their earlier failed attempts.

The remaining failures are case80 selected-provider queued delivery (1526.215ms, after original settleLaunch) and case82 selected-checkpoint nativeReady:false after concurrent Restore returned equal ok:true responses (5650.255ms). Retain the overall FAIL; do not describe108 successes as a full-file PASS. A separately started parallel full file also completes108/110 with precisely these two failures in867.968s, stable recorded inputs and log820fca8df26e3af5c78a5886d4cc42fa4036f0a069eb2d099e5983bdfa39b4a0. Its execution overlaps this run, so this agreement is not independent proof of a timing cause.

### J54 — observe the actual selected-profile owner and locate checkpoint readiness refusal (PRE)

Two independent source reviews localize case80 to a stale TEST spy: selected configuration calls executeRuntimeLaunch -> prepareMemberProfile -> PreparedRuntimeProfileIdentity.prepareForOriginal -> direct capture. The test instead observes prepareDerived, whose initial profile carries PRIVATE-model rather than TEST-selected. Thus its selected configured witness is absent at the existing onProvider assertion, before ControlledSession creation/open count; the real log records provider-create/driver-open unknown at that boundary. Replace only the existing spy/type/call-through with the actual prepareForOriginal method, preserving receiver/arguments, model/member predicate and returned real identity. Exact reviewed patchccd92e1c8e5b7b0edb35c75c4227480549686beac2f3d3ff26ea88dda6852818 changes5/5 lines,32bc7b17fe411a51ae59819b9171d715cda8641f to6752a6bcfa33c9cd3a837046d2a48d3723a3c6e8. Retain every persisted profile/digest/identity, original queued input, cold replay and no-second-allocation assertion. No extra case80 diagnostic is necessary; require one focused complete original scenario after correction.

Case82 has a distinct, still-unproved origin. Retained post-cleanup journals from the two failed runs show a selected claimed/no-allocation outcome, but those are postmortem values and do not prove the first refusal or expiry. At the existing nativeReady assertion add only a failure-conditional bounded snapshot of the already-returned Runtime projection, original-generation comparison and current in-memory opens/handoffs/sourceChecks/proof/restored counts and the original fixture timeout. No extra filesystem/authority reads, clock samples, timers or changed predicates. Preserve and rethrow the exact original assertion error. Source candidate0644e04e290ceb4be1cf94e4282b83b5759f39fc, patchbbd2ca07a3c5fa87ed866d746e8a6d6ac8cddd3c63e82d879c0b2af640918fcf adds25/removes1 lines beyond32bc; require independent exact review and compose the nonoverlapping hunk with the approved case80 fix. Approximatelyfive test-line replacements and25 diagnostic lines, zero product; complexity2/10,reliability9/10,confidence9/10 in the stale-spy correction and8/10 in the diagnostic, checkpoint refusal cause unknown. Preserve all1000ms member, RPC and whole-case clocks. Do not fix an unobserved expiry or suppress source/authority guards.

The04:12:41 fresh remote snapshot still reports03f070213b462bed436d427dead02089678940be. With the root full process terminal collected, integrate that ordinary successor and the exact J53 candidates before the next combined freeze. If the branch changes again, retain and review its delta instead of overwriting it.


### J54 — place the selected read-only-source run's evidence on its actual writable filesystem

The initial J54 preflight refuses before spawning Node: workspace220061696 available bytes is below the unchanged256MiB threshold, while the owned temporary/cache filesystem has5147283456 bytes. No running/log/final test artifact exists and no test result is claimed. The source freeze remains20fbd36e1f027285908febbab4200941140d8af10e3403dd47b8f3099717c072.

Independent exact source review confirms that the two selected cases mutate only mkdtemp(TEST) roots; checkout/dist/dependencies are read-only. Move only this new recorder's outputs and regular copied canonical/freeze files to /dev/shm/pr982-fea792f4c784-j51/qualification-j54, reading historical input catalog lists from ROOT.parent. Keep the256MiB requirement on every actual writer filesystem: evidence OUT, effective temporary root and Node compile cache. Record workspace free bytes without gating this one explicitly reviewed read-only-source step. Every other command, including build/types/lint, retains the original workspace256MiB gate as well. No numeric threshold, source/input hash, pin, command argument, runtime/operation deadline, assertion or guard is lowered or changed. Old recorder and the refused preflight remain intact. This is a correction of evidence placement and writer capacity measurement; no foreign data or source/dependency files are moved or removed.


### J54 — selected configuration correction qualifies; checkpoint readiness remains refused

The reviewed exact writer-capacity recorder runs the unchanged two selected scenarios:1 PASS/1 FAIL, zero cancelled/skipped, normal exit1 in13.011s. Log SHA2564f6c90d876a1e6ed8ff6be363c9d9c2a7d8fd50f19ed41783e3cc09bacdc7932; all13288 inputs match before/after, manifest20fbd36e1f027285908febbab4200941140d8af10e3403dd47b8f3099717c072. Evidence is under the owned /dev/shm/pr982-fea792f4c784-j51/qualification-j54 directory; the earlier refused workspace preflight never executed tests.

Case80 completes its whole original scenario in5.038s after only the stale-spy correction, including persisted selected identity, queued delivery, cold replay and no second allocation. Case82 still fails nativeReady after6.375s. Its bounded record observes unopened/released, diagnostic:null, nativeReady/attached/sealed false, generationChanged:true, opens1/handoffs1/sourceChecks0/checkpointSources0/restoredPayloads0, originalTimeoutMs1000. No new provider open or checkpoint-source test callback occurred. The later corruption/revocation checks have not run at this boundary; do not blame them or infer expiry from whole-case duration.

### J55 — observe consumption of the original prepared Restore (PRE)

createRuntimeLifecyclePorts invokes RuntimeSessionPreparation.prototype.open after aggregate claim. Observe only this case82's exact Restore reference, normalized source binding and target scope. Retain one entered flag and at most one fixed-code/three-relative-compiled-site failure, using the existing bounded stack projection. Call the original once with the same receiver/arguments, return the same Promise, observe only rejection and rethrow the exact synchronous error. Add its record to the existing failure-only assertion diagnostic. No clocks, filesystem/authority reads, extra guards, retries, assertions or deadlines change.

Two independent exact reviews approve candidatec2109cdc5969a4177ef015fbd24ba071984c7bdc fromc46efcd826842a7f51391e0929254c082c025e79; patch434b07c0c4930344ccdcc6cb601f09be3a90687dd145af0efaa7aa7313e36000 adds36 test lines, zero product. Complexity2/10,reliability9/10,confidence8/10 for locating the original rejection. Run the original complete checkpoint scenario once with the same pinned Node flags/1000ms fixture budget and current-source freeze. Its writes are a subset of the independently reviewed J54 pair, so keep the same actual-writer256MiB gates and owned-memory evidence location; all other commands retain the original workspace gate. Preserve earlier failures. An unentered matching observer does not identify a particular earlier guard, and absence of a projected failure is not by itself fulfillment proof.


### J55 — actual prepared Restore rejects at the original opening fence

The single unchanged checkpoint scenario completes0/1 FAIL, normal exit1 in7.814s, with all13288 inputs unchanged (manifest3c914ded14d5736db9238d4ab4620a98d2acc9879d24b8df0197df18ce3cbad2). Log SHA25691b2070f08d2ac52a815a285486b04ce3f7379d6f5df48a1a18748fe7d3acf19. The exact prepared-open observer is entered and its original Promise rejects with hold; the first compiled frames are launchPreparation.js:206,232,248. These map to checkRecord opening-original-lost, whose disjunction checks sealed/lost/active identity/original deadline. This proves the boundary but does not yet distinguish those four conditions. No new provider/checkpoint-source call occurs; do not infer expiry solely from elapsed case time or change the1000ms original fixture budget without cause evidence. Evidence stays in the owned qualification-j55 directory.


### J56 — measure the unchanged original Restore cutoff (PRE)

Independent source traces exclude a competing opening on this exact interval: identical Restore calls coalesce, active removal follows the awaited open, and no Stop/Seal/restart occurs. The observed open-reject means the preceding synchronous prepared-original and aggregate-claim guards succeeded. For the ordinary Claude/Linux fixture there is no prepared provider/account callback; consume -> commit -> checkRecord is synchronous. Prior sticky loss would have failed the preceding guard; the first commit guard failure propagates without a catch-and-continue mutation. Deadline is the only remaining changing predicate, but record its actual value and observation times before changing any fixture policy.

Two independent exact reviews approve patch6e400923cbe754019a6ce9bead74ddf8c503fc8f2de1f5cae08571d710f2d2a6 changing26/7 diagnostic test lines, c2109cdc5969a4177ef015fbd24ba071984c7bdc -> aa3fe39976c6ca5fdbcec310eda4ab6603665916. Observe the first matching prepareSession third-argument deadline and entry time, matching open entry time, and original rejection callback time/remaining milliseconds. Preserve exact receiver/arguments, preparation flight, open Promise and original errors; no extra filesystem/authority reads, RPC, retry or policy/operation deadline. A rejection callback timestamp is not the exact instant of the internal guard. Complexity2/10,reliability9/10,confidence9/10 for numeric original-cutoff evidence. Run the original complete checkpoint scenario once on the fresh full freeze with unchanged1000ms policy.

A separate read-only audit approves workspace telemetry-only for the exact host-test-types and desktop-e2e-types commands: both full config chains use noEmit with no incremental/composite/build-info/references/plugins/tracing, ordinary direct -p, and the pinned native7.0.2 launcher reads metadata then executes an already-installed binary. Coverage environment variables are absent; OUT/TMP/cache remain the only writers and keep the unchanged256MiB minimum. All other command gates, pins, flags and manifests remain unchanged; this does not extend to host-build or cached fastlint. No compiler result is implied by this source audit.


### J56 — actual original cutoff is exhausted during synchronous commit

The unchanged scenario terminates0/1 FAIL, normal exit1 in7.789s, stable13288 inputs; manifest9993088e9228c4da84804b42d3baf897b176170753f37a2e8e0dbcd88bd2787b, logc4a0a9ca8d8fecf3a62e0f52d98642e0b2f4586c84a361c44cf7789290990ef9. The original captured deadline is1797050630744; prepare enters at1797050629857 (887ms remaining), prepared open at1797050630451 (293ms remaining), and its hold rejection callback at1797050630793 (49ms beyond). The rejection remains opening-original-lost before any replacement provider/checkpoint-source callback. Combined with the independently traced synchronous no-competing-mutation path, this establishes exhaustion of the original1000ms positive fixture policy, not a renewed deadline or competing Restore. The callback timestamp still does not claim the exact nanosecond of the guard.

### J57 — align only the positive selected-checkpoint fixture with Desktop policy (PRE)

Choose the existing ordinary Desktop member policy300000ms from src/main/composition/buildHostProfile.ts before initial capture, only in this positive checkpoint integration fixture. The generic fixture remains1000ms, and all negative original-expiry controls, source/currentness fences, same-attempt deadlines, RPC30000 and test framework limits remain unchanged. This also chooses the fixture member input policy before capture, as the actual Desktop profile does; it is not a bootstrap-only switch and no later Restore renews a prior original deadline.

Outside candidate0b2df2792f53f8aa5d65df69c016552b7ebff411cc7fe556384b66f29fc64653 adds five test lines, aa3fe39976c6ca5fdbcec310eda4ab6603665916 -> d4f33cd14d140fbbbad6f1b3959ed5429d389c6f, zero product. Complexity1/10,reliability9/10,confidence9/10 for the observed fixture defect. Require independent exact review, complete original checkpoint scenario, four unchanged original-expiry controls, strict Host test types and affected lint; then complete whole110 Host file on the current frozen tuple. Existing failures remain recorded. No Main, Native, Desktop or full canonical acceptance is implied by this fixture correction.


### J58 — retain the three exact Windows Main failures and repair source-EOL portability (PRE)

On03f07021, Winx64 job150481044581/run48927373337 finishes the process-contracts step with a failure solely in retained Main. Host contracts complete289PASS/4SKIP/0FAIL (293 tests,1667.377s); protocol cohort completes63/63PASS. Retained Main completes213/216PASS with three failures in207.37s. Artifact16598307195 ZIP SHA25694d97e50c45751ffb4a22d3c991ed6078cb79e3625c73eb2900b46c5f646ae69; retained-main.log SHA256fbe0a55f58517e9100d3fe0fde6864be10d1de01b52db8e816744009e74e4c5d. These scoped PASS results do not turn the whole failed job green or substitute for canonical278.

The actual-effects/pins callsite test fails at its strict literal multiline source anchor before producer execution. The real current producer has one exact LF anchor; semantically identical CRLF bytes reproduce the same anchor-length1 failure. Actual CI checkout EOL bytes are not preserved in the artifact, so this establishes a concrete portability defect compatible with the observed failure rather than proving those unavailable bytes. Independently approved patchd8947f0fb6df06f6847916d0356bf5110beb0a73a7e1c34e09925a9a1aad6a91 changes4/2 test lines,34a83f7e02ff63baa4c2bf42524b98575cc46178 ->8c540d50991daea84b3ab49d31af4f1f191e04a3. Exercise the existing actual producer case as LF and CRLF, normalize only line endings before unchanged unique anchors, and retain all exact effects-read/order/observer/pin/error-object identity assertions. Zero product; complexity1/10,reliability9/10,confidence9/10 in portability correction, actual Windows EOL remains inferred.

The two retained Host queue/cleanup cases report only request-timeout/unknown from the client timer; the failed awaited boundary is not recorded. There is no proven production queue/capacity defect or basis to change any budget. Proposed patch107f0865a1208fe0907e81dad4cb69d4e2373dcc64c1f3c7961dcd919eeea3b5 adds20 test-only lines,dac121bd540b88d11f14a224c49b4f814617b3f4 ->28920c72a6d72ed8bb0b9739334b3b132644acb7. Observe closed stage plus six existing TEST primitive counters only on failure, before unchanged finally releases barriers; preserve exact original error. All real-child path, awaits/assertions,24/32/48 admission checks and3000/2000/1500/20ms deadlines remain unchanged. Complexity2/10,reliability9/10,confidence8/10 for identifying a future refusal boundary. Apply only after independent exact review; complete both original test files locally and require current Windows acceptance rather than transferring a Linux PASS.


### J57 — complete selected checkpoint scenario passes with the captured Desktop policy

The original complete scenario passes1/1, zero skipped/cancelled/todo, exit0 in16.921s; all13288 inputs remain unchanged, manifest02f7bb9245dab0aedeea0b89ed4a5f4699bd9766354810e8e312adcfdcc232df, log4a099c68a0ad800cfc6d8332aba862f4d9a5c6a7ab93950539adb8adfe05fe16. This execution reaches the previously unentered checkpoint-source qualification/corruption/authority checks, then original history/delivery/usage and stale-control assertions. It validates the narrowly changed positive fixture, not the whole110-file result or current Windows/Desktop acceptance. Earlier1000ms failures remain intact.

### J58 — correct the diagnostic output before application

Independent exact review catches that global test/setup.ts monitors console.error/warn and asserts no such calls in afterEach. Preserve the proposed v1 artifact but never apply it. The v2 candidate uses only console.info; patcha69ee5a2e107b24279806e56059c5d9ebd57ebf69e509aea06d8ca5e7dbf6039, +20/0, basedac121bd540b88d11f14a224c49b4f814617b3f4 ->cf8532cca334897456d05d3955273c2c9e7376ee. Both reviews approve its exact primitive counter/closed-stage projection, unchanged awaits/deadlines/assertions, failure-only snapshot before finally and exact original rethrow. No bypass of the existing console error/warn check. Stage denotes the last entered region, not a proven timeout cause.


### J59 — integrate the already-published parallel fixes without duplicating qualification (PRE)

Fresh remote9e079f2bd3b80b6ef3ecec9bd10dc7b57d3b7566 advances03f with five files: the shared ledger, both positive Host fixture corrections, the Windows Main failure observer/source-EOL correction and exact Launch e911 fixture. No product source changes. Preserve both complete append-only ledger suffixes and every incoming change through the ordinary successor path.

The incoming Host blobbc010d1a9707b4ce171a3deab8ca18b317fc94ef contains the same two proven functional corrections and claims its own complete110/110 receipt. Keep that exact shipping Host candidate. Our additional C10/case2/case82 observers were temporary first-cause investigation, not product behavior or original acceptance assertions; retain every candidate/raw receipt/numeric cutoff proof and the full prior working-tree version in the integration checkpoint and Git stash, but withhold those extra observers from shipping. Independently verify the actual parallel110-case log, terminal and input closure before reusing it; do not use a ledger claim alone or invent a new root run. The original failures and unknown causes remain recorded.

Keep the incoming capturedHostClient import sorting and phase/counter DTO. Its console.error would violate the existing global empty-console-error afterEach gate on the very failure it observes; make only the already independently reviewed console.info correction, preserving identical error/deadlines/barriers/cleanup. Retain the reviewed LF/CRLF parameterization of the actual source-callsite test atop the incoming normalization, exact Launch candidate and two-line GetTok comment correction. Require affected whole Main files, strict applicable types/lint and unchanged four exact-deadline controls on the resulting tuple. This integration introduces zero product lines; complexity2/10,reliability9/10,confidence9/10, evidence reuse conditional on the independent receipt audit.


### J60 — keep the unchanged Main test runner on its actual writer filesystems (PRE)

Independent writer audits approve the original four deadline controls and whole Host file as read-only-source commands with all writes under effective owned TMP/OUT/Node cache. The incoming exact whole110 result is now independently verified against2259 Host src/dist files, broader3111 package/fixture/dist files, all1389 tracked package paths,130 resolved installed packages/7710 files and the pinned Node; all match. Reuse this scoped Linux result without repeating the whole file solely for discarded temporary observers.

The unchanged two-file Vitest command additionally writes node_modules/.vite and the ESM bundle-loader node_modules/.vite-temp. Installed Vitest3.2.6 offers no accepted cacheDir CLI, and substituting runner/native loading would change the current config __dirname semantics. Therefore preserve the exact default command/config/loader and relocate only this isolated checkout's own2.7KB results cache and empty loader-temp directory into the owned memory area, retaining their original paths by symlinks, with exact byte/mode metadata before/after. No source or dependency package file moves; no foreign cache/process is touched. Minimum256MiB remains on every resolved writer filesystem including both caches, evidence OUT, effective TMP and Node compile cache; workspace remains recorded as read-only for these reviewed commands.

Affected ESLint keeps its existing config, files, --cache and content strategy, changes only --cache-location to the owned OUT path and adds no --fix. Host build and unreviewed commands retain the original workspace256MiB gate. Run the original full capturedHostClient and capturedRuntimeSourceNativeAdmission files, the four unchanged deadline controls and affected lint; no new timeout, heap, config-loader, barrier or assertion setting. Complexity2/10,reliability9/10,confidence9/10 in the inspected writer mapping.


### J60 — current Main owners, unchanged expiry controls and affected lint qualify

The two complete Main test files finish57/57PASS, exit0 in59.935s, without skipped/cancelled cases. Raw loga4c57739aba5a806fc2157e2f3ff5207eb5fedec28499c07a5e9632e3cc90e8d; manifestd58fd376506be6aafe3f22089ae7d32908720895549dab59dab94a7a0f00a737 remains identical over all13288 recorded inputs. Both line-ending variants execute the actual producer assertions; both pressure cases pass locally and emit no failure diagnostic. Linux success does not identify or repair the preserved Windows timeout; the bounded phase observation remains for its next ordinary current Windows run.

Four original aggregate/retained/exact-cutoff controls finish4/4PASS, exit0 in0.926s, log0547b974be429dd1bdfca355ee3d913dfb29c77322325b54a450699a2587cbe6 on the same frozen manifest. Affected three-file fast lint finishesPASS, exit0 in5.954s with an empty diagnostic log and unchanged manifest. The command/config/loader and all test guards, RPC/native deadlines and original timers remain unchanged; only inspected disposable caches are on their actual owned writer filesystem.

The shipping Host exactbc010 full110/110 receipt is independently verified at donor03f plus that candidate, with log61b0e6dd965fd09050d87f4c782bf4fc485c4a15b7dd87a89854b8441c03c3da and manifest0ebde556cb431e0ac97f3150cc6d8436b8493cfc4fd65fc352ce2d3a6fdccf79. Its complete strict Host test project also exits0 in16.740s, empty diagnostic log, stablemanifestd4de3cdb11ced820130301656c4ede2f6e4b5f7d810f74cf81f1170951abe9e2. All2259 Host source/dist files,3111 broader package files,1389 tracked package paths,130 resolved packages/7710 exact files and Node binary match our incoming9e tree. This is reuse of existing exact source/dependency evidence, not an invented9e execution. RootJ58 Desktop E2E strict types also passed18.248s; the only recorded J58-to-J60 input differences are these two test files (Host temporary observer removal and Main phase observer composition), outside the Desktop E2E compiler inputs. No Main strict-type PASS is invented after the earlier SIGKILLs.

Final scoped independent review approves the four-file delta and lossless ledger integration, with actual current local tests/lint now satisfying its conditions. Publish as an ordinary successor to9e079, preserving exact incoming Host/Launch and zero product changes. The current full canonical278, actual Native/platform/packaged/Desktop/P7/GetTok/security/J24/Full gates and final whole-PR acceptance remain outstanding. Current sourceCIs pending/queued are notPASS; no workflow retry, protection change, reviewer request or separate1330 merge is introduced.


### J61 — qualify the incoming completed-evidence policy and restore phase bounds (PRE)

Remote a0953691af8020f9799619f0f1a2db56266d3d32 is an ordinary successor to our published65d2b1402fc826e9f73c5aee37987a27d485793a. Its13-file delta introduces a real completed-model-check evidence lifetime, chosen once at first executeTeamModelProbe admission from the captured roster: min((participants+1)*170000,1800000)ms, with340000ms minimum. This is not a projection-only change or a renewal of the original execution budget. Two independent producer/store reviews find original ModelProbeOwner execution/finalization and preparation deadlines unchanged; unfinished probes cannot complete using this later evidence cutoff. The initial persisted field is fingerprint-bound, replay retains it including legacy absence, parent continuation remains bounded by its parent cutoff, and a new Launch still takes the minimum of its own original deadline and all original evidence cutoffs. Actor, source, configuration, account, roster, model, workspace, target and retirement checks remain. Do not claim an unverified five-member95-second native receipt or whole-current acceptance from the rationale alone. Prior65d Host110/saved54/Main57 results remain exact predecessor evidence until the affected current closure is qualified.

A concrete Main DTO regression extends the completed-only window to running/held/cancelled responses. Independently reviewed patch41ea5964f1ffa038be8526c73aeb6de287eafd4723c94bc4877a276e3c4cc76c restores the existing PURPOSE_PROBE_MAX_MS180000 plus15000ms projection slack for those three phases; only completed receives LAUNCH_EVIDENCE_MAX_MS1800000 plus the same slack. Projector9cca182bf9292fca9ff10cb4585e988619f25b92 ->7b997c326be3087ba09e5628a7ad7413ae813206. Eight boundary rows run through the existing real IPC bridge and HTTP facade, retaining dispatch-count, unknown-hold, privacy and malformed-request assertions; testaae2ff61577f338eb6a69f887e13976ba3ee5ef2 ->67c9a4dbd120f956ca6133b5b54c7483bae778d6. Exact delta+41/-3; product+9/-3. Complexity2/10,reliability9/10,confidence9/10 in the phase correction, pending execution.

The preserved9e079 Windows x64 process artifact contains a separate precompletion failure in the original model-probe replay scenario. Its TEST synthetic5000ms clock starts before asynchronous target/account preparation, unlike production: startPreparedManagementProbe awaits prepare, prepareOpenCodeModelProbeAdmission awaits the account, then ModelProbeOwner.admit captures admittedAt before the synchronous native factory. Independently reviewed patch4ceb75feabb8c452f3d7dab279b0bcb72eb33ad27386e65a5b7ff03ec00d45ac moves the fixture's single now+5000 assignment to that factory admission boundary. Initial0 is diagnostic-only and omitted until admission. The exact5000 budget then remains unchanged across native phases, repeated run and cleanup; private-unapproved still refuses beforehand. Testab2f231474605f8ee9924bab68055a90c5698851 ->118b35e16d9e2659a86ca043d4664c40eb7f5bb9, +4/-2, zero product. All original negative/identity/count/cleanup assertions remain. Complexity1/10,reliability9/10,confidence9/10 in matching production admission; the historical first failing predicate is not separately observed and is not declared proven.

Integrate the complete incoming commit through ordinary Git ancestry, preserve this append-only ledger and both approved narrow patches. Rebuild Host from current source and freeze the new actual inputs; require applicable strict Host/Desktop E2E types, whole affected model-probe and original expiry/cancellation controls, new evidence-window policy, real saved-probe producer, origin protection, Main IPC/HTTP transport and captured preparation, GetTok diagnostics/harness, affected lint and production source-size policy. Use exact complete current receipts where independently verified, never a prior SHA label alone. Preserve the existing256MiB startup minimum on every actual writer filesystem and investigate only owned inactive artifacts for capacity; no foreign/shared Git/cache/process changes, no reduced operation/test timers or acceptance assertions. Actual Native/Desktop/Windows/GetTok/security/canonical Full and final independent whole-PR qualification remain required.


### J61 — materialize independently verified current compiler outputs (PRE)

A completed parallel a095 build already exists: a095-host-build-1, exit0 in8.179s, original pinned Node24.21.0/TypeScript7.0.2 command. Independent comparison verifies130 resolved package nodes/7710 files, versions/edges/five absent optional edges/modes,1187 Host-source/config and workspace-dependency inputs, and the pinned Node. The current donor emitted bytes match its qualified after-manifest dcf027a8f8f7a5261f9b8321719c627971c6e267624a1deb40d34dbff05c532e. Only13 of1506 own Host outputs differ,343324 bytes; exactly the donor build's emitted content changes, all0644. Our two patches modify Main and a Host TEST only, outside this compiler project.

Reuse this existing build through exact-output materialization at the unchanged own dist paths. Require final closure approval, verify regular owned source/destination paths and all expected hashes/modes, stage only the reviewed differences with sufficient measured physical capacity and atomic per-file replacement, preserve prior outputs in owned memory, and verify the complete1506-file inventory afterward before any consumer. Do not relocate dist or change import.meta/module-parent/dependency resolution. This is the qualified donor build plus verified copied outputs, not a new local build or a new local build PASS. The256MiB preflight for an actual compiler/build invocation remains unchanged; no build is started below it. If transfer fails or inventory differs, outputs remain unqualified until corrected. No foreign tool/source/dependency/cache or shared Git mutation is needed.


### J61 — exact compiler output transferred; local type result unavailable

At05:35:21UTC the independently approved transfer completes:13/343324 changed bytes, all1506 output hashes/modes match the qualified donor inventory, old own paths remain ordinary files, and measured workspace availability is154431488 bytes both before and after. No local compiler/build was invoked. The root materialization receipt and previous outputs are retained in owned qualification-j61/materialization.

Root then freezes13289 inputs, aggregatef672c1d90f900cdf70fc710aaed8718378ae669f04c35f3eeb7d3c581bddaf51,5886 production paths, and starts the complete Host tsconfig.test project with the reviewed admission-anchor patch. The environment disconnects and transitions to offline; the original session collection returns exec-server transport disconnected/recovery timed out. No terminal result is available. This attempt is UNKNOWN/INCOMPLETE, neverPASS or a proven test failure. No local retry, process signal or cleanup follows.

Independent review verifies actual donor a095 build8.179s and full Host test-types17.938s exit0. Its five complete owner files finish133/133PASS in590.289s, log829a42355a9d1816ad4f722a307c90ff849f394e95e1c21b0a1a1801358eb1eb, stable manifestfb3670195e3033820e6c83300f49886e15efd406d7e1efa415e6c6d5eebdc4f0. That result covers the unmodified a095 management test, not our later admission patch. The four other files share verified production/dependencies, but the final separate selected-test-byte read was interrupted; no new root subtotal is invented. Ten GetTok script files complete158/158PASS in30.997s, logacc23601a424a1a464e3a6ed231e9fcd4e12b89b91eb0c7b629e5ab491e7c7c5, stable manifest71435376d7e9c36cadff18ffe03556770a4c779afede4feaac841d02b6e60ac1. These are diagnostic-only Node script controls with512MiB heap, not actual Native/Desktop/Full. The recorded7070 source/resource comparison differs only at our Main projector; final extra dynamic-import read was unavailable. Donor Main65/65 on original a095 likewise does not cover our projector patch, and its receipt notes incomplete transitive Vitest dependency inventory.

The saved checkpoint pr982-a095-j56-j61-checkpoint-20261212.zip, SHA25665004603d68fd5a843702ee8b1d721fd66ebf68603cf9ec1c910b31263a63610, preserves105 entries including J56-J60 receipts,65d publication, reviewed initial candidates and actual a095 donor receipts. It was completed before materialization and therefore does not contain the later transfer/type outcome. Current canonical Host denominator is279 files (275 top-level,1 team,3 explicit native model fixtures), not the historical278.

### J62 — preserve completed-origin held responses in the Main bound (PRE)

Further independent review withdraws approval of the initial J61 completed-only candidate before publication. There is a real owner path for a long-lived held response: FileManagementCommandStore.persist renames the completed row before syncDirectory; an exception afterward can leave that completed disk row while ModelProbeOwner.finish retains debt. cancelRetained can similarly retain debt when retirement publication or confirmation is uncertain. The actual snapshot then exposes held/ok:false while modelProbeEvidenceExpiresAt still reads the original stored completed evidenceCutoff. Rejecting every held response beyond195000ms would turn this legitimate finite refusal into a generic unknown outcome.

Keep Host production, schema, evidence lifetime, custody and currentness untouched. Only running/cancelled use the existing PURPOSE_PROBE_MAX_MS180000 plus15000ms projection slack; completed/held use the existing LAUNCH_EVIDENCE_MAX_MS1800000 plus the same slack. The existing ok && phase !== completed rejection remains, so a held DTO can never grant readiness. The eight real IPC/HTTP boundary rows accept195000/reject195001 for running/cancelled and accept1815000/reject1815001 for completed/held. All prior privacy, malformed-input, dispatch count, no-lookup and original outcome assertions remain; restore Date.now in finally. Two independent source reviews approve this superseding narrow policy. Complexity2/10,reliability9/10,confidence9/10 in contract compatibility; execution is pending. The original J61 candidate remains investigation history and must not be published or accidentally reapplied from the disconnected checkout.

Prepare this corrected Main candidate and the already independently approved single5000ms admission fixture as an ordinary successor of currentf264973b0e32947979f2949d22b23a347cf9a0db, preserving its entire Unix PATH/explicit Claude namespace change. The offline workspace cannot supply new test results; retain that limitation explicitly and use ordinary current CI for qualification. Do not call a source approval or a successful publication an execution PASS. Require current strict types, both complete changed test files and captured preparation, applicable lint/source guard, existing Native/Desktop/GetTok/security/canonical Full gates and final independent whole-PR review before merge. No force push, retry dispatch, required-check change, reviewer assignment, or separate1330 merge.

At the05:40UTC GitHub-only snapshot, f264 has99queued/21skipped/1running and no terminal PASS/FAIL; Source plan has no runner and canonical/full jobs do not yet exist. The old a095 macOS History job is cancelled with no assertion or terminal result and no artifact, so it isINCOMPLETE. Supplementary1330 run48816451090 attempt3 and its packaged full gate have now completedSUCCESS on unchanged6630ed97 at05:29:43/05:29:42UTC; this closes that supplementary retry validation only.


### J63 — resume qualification after environment recovery (PRE)

The environment reconnects after06:01UTC with the repository intact but its temporary memory filesystem reset. The prior J61 full Host test-type session has no remaining terminal receipt; keep UNKNOWN/INCOMPLETE and do not infer a pass or a test failure. Restore the saved105-entry checkpoint by its exact SHA25665004603d68fd5a843702ee8b1d721fd66ebf68603cf9ec1c910b31263a63610, verifying each entry. Preserve all four old working-tree edits in stash2bf06569bf0a3f02e0af3064f2c8a3e66e33538b before ordinary fetch/switch to published799cc5fd06876c5e5339ef7f05396264737f9f77. This retains investigation history; never reapply the superseded completed-only Main candidate over approved v2.

Verify the exact published tree5b85ce4616172ff352066fbf8a5a731e1d0b021a and all four independently approved blobs. Recheck all753 Host source files and1506 emitted outputs against the restored successful a095 compiler manifest; they remain exact, so no duplicate build is needed. Recreate only the task-owned TMP/Node cache and the lost targets of this checkout's existing Vite cache/config-loader symlinks at their original paths. No package/source directory relocation or foreign cleanup. Preserve unchanged256MiB capacity gates on actual writer filesystems and the original build gate.

Create a fresh current-source freeze and collect actual terminal results: the complete Host test-type project after the last unknown attempt, whole management-model-probe file, actual Main transport and captured preparation, and the two incoming f264 composition test files unless exact completed receipts cover them. Qualify the affected test/source lint and production size guard; reuse other complete donor evidence only after exact owning-input comparison, including Desktop E2E types and GetTok controls. Maintain the pinned original commands, assertions and runtime/cleanup budgets; root remains the sole local Node/compiler owner. Ordinary ready-PR CI independently includes canonical279 and all20 original Stage1 Desktop/P7/coexistence/Codex gates on the applicable head/merge snapshots. Keep799cc stable while they run; do not publish merely this progress entry or start redundant workflows.


### J63 — current changed owners and strict project checks complete

On exact799cc source with stable13290-input manifestf4e57d05d549a9d805f5d57d212bd73555c4cca1dbcabc26e936587443f9829c, full Host test types pass43.715s and the current Desktop E2E strict project passes22.870s; both exit0 with empty diagnostic logs. The latter is a real fresh qualification: its imports reach the changed Main projector, so the a095 donor type result was not reused.

Four whole Main files pass72/72 in47.310s, logf3fec86f2d894a745f269cd872f556db6b65c554bd3c9eabb0911498e7840e03. They include the actual IPC/HTTP boundary loop, captured preparation and all3 PATH/7 restart-Claude cases. The full changed management-model-probe file passes20/20 in40.976s with no skipped/cancelled cases, loge6ebf5642c2886aa688fe63bb1829f60a9613fe1d66c665fb9ffb81a9762f3e0. These executions preserve the original budgets and include expiry/cancellation/replay cleanup controls. Whole-file proof is local Linux on pinnedNode24.21.0, not Windows/native/merge-tree acceptance.

Affected20-file fast lint exits0 in8.177s with zero errors and three warnings, logf6ea8275581434c68998eecde44ac10766b90c06b5d79b712193758869d53435. All three warning statements are unchanged from65d: management close-error rethrow, prepareHostSelection unused portIsFree and its lock-cleanup rethrow. Do not silently call this warning-free or make unrelated style changes. Production source guard exits0 in0.374s:5886 files,139 frozen exceptions,800-line limit, log838cff4b3b45b5b25f57adf38d1b626125854fcf8ad49658248de6755df4c8c0. Every command has identical before/after manifests (JSON SHA1e997d2ec17cef87910170ac77ec0668208d95df26df31781f9f5e6cedc88f47) and no source changes.

Independent current-source review completes the interrupted donor comparison: the other four owner test files match their exact a095133-case receipt, all753 Host sources/1506 outputs and their owning package inputs; only the separately requalified management test differs. Ten GetTok script files and their1016-file local import closure also match the actual158-case receipt and do not reach the changed Main/projector paths. Preserve each donor's recorded dependency-inventory limitations and original execution identity; these are scoped evidence reuse, not new root133/158 executions or Native/Desktop proofs.

### J64 — qualify the complete Runtime consumer of the changed Host policy (PRE)

The a095 completed-evidence policy changes shared ModelProbeOwner schema/record/readiness inputs used by Runtime Launch and retained restore. The last complete runtime-team-host110 receipt binds predecessor65d; no complete a095/799 Runtime receipt is available. Execute this one existing whole110-case file on the already-frozen799 source, including original cold replay, checkpoint V1/V2, both C10 and original expiry/custody controls. This addresses the changed owning graph, without rerunning the already matched133/158 donor cohorts. Use the original pinnedNode command, --test-concurrency1,600000ms outer test limit, all original inner budgets/assertions and existing task-owned executable TMP/receipt/cache writers. No filters, retries, extra observers or product edits. Keep the PR head stable while ordinary canonical279/Native/Desktop/GetTok/security/Full CI proceeds; this full-file Linux result will not replace those gates.


### J64 — complete Runtime current-source result

At 2026-12-12 06:34:04 UTC, the original unfiltered runtime-team-host.test.ts completes 110/110 PASS in 902.712 seconds, exit 0, zero failures/skips/cancellations/todos. Raw log SHA256: 5ca1f4f7acc8addc39391d3de4b1b4532ec55c881670ac3766cadcff6b052942. Actual local HEAD and headAfter both remain 799cc5fd06876c5e5339ef7f05396264737f9f77; all 13290 input entries match the prior freeze and before/after manifest SHA256 1e997d2ec17cef87910170ac77ec0668208d95df26df31781f9f5e6cedc88f47. Original Node24.21.0, serial concurrency,600000ms outer test limit and all inner budgets/assertions remain. This now qualifies the whole Runtime consumer cohort against the changed a095 Host policy and current Main integration; it is local Linux evidence, not current Windows/native/Desktop or merge-tree Full qualification.

### J65 — one current Main feature strict-type qualification (PRE)

The last successful existing main-feature-types receipts belong to older inputs (J36 61.022 seconds; J40 105.258 seconds). Later J44 attempts on a283 ended -9 without diagnostics; neither OOM nor a compiler failure was established. Current a095/f264/799 owning inputs and the recovered environment require one fresh terminal qualification of this existing feature project and its import graph. The independent writer audit confirms noEmit in both feature-to-root config and CLI, no incremental/composite/references/buildinfo/build/profile/trace output, and an installed TypeScript7 launcher that only resolves and executes the compiler. Expected writers are owned OUT/TMP/Node cache; checkout and dependency paths are readers. Visible MemAvailable is about7.3GiB but cgroup hard limits/counters are unavailable, so do not claim proven memory headroom or a guaranteed result.

After collecting the preceding Runtime terminal, make a separate copy of the immutable J63 runner with only main-feature-types added to its already reviewed read-only-workspace classification. Retain the original runner for its prior receipts. Preserve256MiB capacity checks on all actual writer filesystems, keep host-build's workspace gate and source/currentness checks unchanged, and keep Node24.21.0/TS7.0.2 plus GOMAXPROCS=1/GOMEMLIMIT=128MiB/GOGC=25/NODE_OPTIONS=--max-old-space-size=512 and original compiler flags unchanged. Execute exactly once, with no parallel root Node/compiler. A new -9 remains INCOMPLETE, without identical retries. This existing feature strict graph is not the whole root tsconfig CI verdict. Keep the remote PR head stable while ordinary required workflows proceed.


### J65 — current Main feature strict result

The one original main-feature-types invocation completes PASS, exit0 in83.475 seconds, with an empty diagnostic log (SHA256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855). It uses the exact existing feature config/flags and pinned Node24.21.0/TS7.0.2; no heap or resource changes. The separately retained J65 runner SHA256 is32a7e0589c8b0bfbfaa55ecb2331006c3a3a1a6ce226b64e5e043edc1f85e188; independent review confirmed its sole change is the previously justified read-only-workspace classification. HEAD799cc and all13290 frozen inputs remain identical before/after. This is the complete existing agent-backend feature strict graph; ordinary CI's complete root tsconfig remains its own gate.

Independent J64 review also confirms raw Runtime TAP110/110, all manifest entries, exact original runner and a fresh bounded rehash of all753 Host sources/1506 outputs with modes and inventories unchanged. Current local qualification has eight complete successful receipts (three strict projects, Main72, management20, Runtime110,20-path fast lint and production source guard). Lint retains the same three preexisting warnings; no broader acceptance is implied. Do not push this progress-only ledger while current799cc CI is running.

Independent J65 terminal review confirms the exact approved command/runner, zero-byte diagnostics, full before/after byte equality and successful writer preflight. Final receipt SHA256:5c3a5fa06813cabec46f9ee388032b3c5cb9279f23feb318d9b3aac0344893c5. No additional local test is needed for this resolved type gap.


### J66 — original Windows native gate configuration (PRE)

The 06:40 UTC current799cc snapshot identifies actual Windows ARM64 job150516498274 / run48938185286 FAILURE after successful existing cohorts: Host19 files293 cases (289PASS/4SKIP/0FAIL), protocol63/63 and retained Main217/217. The next original native Job/control step fails during module loading, ERR_MODULE_NOT_FOUND for @main/utils imported by CapturedHostClient.ts. This is not a passing Windows native gate or a demonstrated Windows Job assertion failure. The controller reports drained, rootExitCode1 and activeProcesses0; the wrapper's cleanup-error text does not establish a process leak. Original decoded job log SHA2567dcad61441bca1bb6d05d69a91f24c26ea41cf388592c56079d10b1dd9302078 and artifact ZIP SHA2568a9d6bed3e4747eafa0422f189ff39403c2f0dea31a06831a3cee6afc24da2a0 are retained. Current Electron templates also succeeds: actual renderer/IPC/SQLite/filesystem,15 checks and restart persistence; it is not the full Native/P7 journey.

Independent trace confirms gateController.cpp forwards all arguments, appends its original sandbox authority, and starts Node with that fresh sandbox as cwd. Installed tsx4.23.15 finds an implicit config from cwd, while nativeGate imports CapturedHostClient and its documented @main/utils alias. Both original HostNode/Electron calls in host-process-acceptance.yml omit an explicit config. Adjacent emulated/retained gates and all three Sentry nativeGate calls already pass the absolute root tsconfig. Keep production aliases and controller confinement unchanged.

Before edits, use one diagnostic pair under pinned Node24.21.0 and the existing tsx CLI: import the original nativeGate module from a fresh owned temporary cwd, first without and then with the absolute root --tsconfig. Dynamic module import keeps nativeGate's standalone main guard false, so no native scenario, fake Windows platform, target process, Job controller or new gate execution is attempted. Capture the original loading failure and successful complete module load separately. This only verifies loader resolution; the real Windows controller gates remain mandatory. Existing source/dependency manifests and actual writer256MiB preflights stay enforced. Root is the sole Node executor; no retry loop, heap change or deadline adjustment.

The narrow candidate changes only the two existing Host-process commands by supplying the absolute root config to tsx, and the matching README command (including its already-required debug-service fixture argument) with a short cwd explanation. Expected workflow delta4 additions/2 removals; documentation only otherwise. Parse/diff the workflow to preserve every other job/step/command/assertion/timeout and source admission rule. Obtain independent exact-diff review, preserve the eight completed local source receipts whose owning code remains identical, then push this concrete fix normally and observe fresh required CI. No standalone nativeGate invocation, reduced gate, rerun-only workaround, source relocation or unrelated Sentry change. Complexity2/10, reliability9/10, confidence9/10 for this module-resolution correction; real native qualification remains open.


### J66 — CLI diagnostic incomplete; module-loader-only alternative (PRE)

The one original tsx CLI invocation exits1 in0.329 seconds before loading the gate, because the local platform refuses its auxiliary Unix IPC listener with EPERM. Raw log SHA25698ab27f63d95ba4d355ac85554b7a312d17fcbfe6d08e09d39b62d3ab401175e. It did not reproduce the Windows alias error; no after invocation or automatic retry ran. Keep this result INCOMPLETE for the proposed CLI comparison. No permission escalation, socket workaround, alternate port or platform-control change is permitted.

Use only the installed supported Node --import tsx module loader for a narrower read-only module-import comparison, if independent source audit confirms that it shares the original CLI child's ESM resolver/config path and has no CLI IPC server. Keep the same actual Node24.21.0, current nativeGate module graph and owned temp cwd; config is absent in the before environment and the absolute root TSX_TSCONFIG_PATH in the after environment. The native function is never called. This reduced diagnostic verifies resolver/config behavior only; it cannot assert original CLI, controller cleanup, Windows native or Electron success. The source-only cause and candidate already match actual Windows stack/controller code; genuine CI supplies the missing platform proof.


### J66 — loader result and exact candidate

The supported Node --import loader (the exact loader used by the tsx CLI child) reproduces the same @main/utils ERR_MODULE_NOT_FOUND from the fresh owned cwd without config: exit1 in1.014 seconds, raw log SHA256d6619fb3fb8e73a391396fad9faa0b4c7fecf1e18d6ac20ec075f77800a60091. With only TSX_TSCONFIG_PATH set to the absolute original root config, the complete original nativeGate module graph loads and exports runNativeGate: exit0 in1.523 seconds, log SHA2564804c53822db8fb78928e3d571a21fbae0716c1b6bd79819998745b8c67c385f. No native function is called. Before/after all13290 inputs remain identical; module diagnostic runner SHA256184da441f33d6d0e2d0261a7cec86738664256c13d9018d2d919a5b07a433fa7. Installed loader audit confirms no CLI server in this entry path; it retains a best-effort unref'd parent IPC client, so zero socket calls are not claimed. The original CLI comparison stays INCOMPLETE. Actual Windows/Electron gates must still run.

Candidate changes only the two original Host-process tsx command bodies, each adding the absolute root config definition and --tsconfig argument. Structural YAML comparison confirms exactly two /run values changed; all job/step selection, controller/runtime/binary arguments, outputs, deadlines and verdict checks remain. The README command now supplies that config and the already-required sixth debug-service fixture, with a short explanation of controller cwd. No production source, native controller, test assertion, source-size exception, dependency or other workflow changed. Current eight local source receipts retain their owning code; preserve their original799cc execution identity rather than labelling them a new successor run.


### J67 — preserve the incoming multi-route GetTok correction (PRE)

The final remote-head check before J66 publication found df13381268c87e457a0dcbba4e5af6244e37befd instead of799cc. No branch mutation occurred. It is one ordinary successor of799cc, changing11 Main/Gateway/test files, with no overlap against the three reviewed J66 candidate paths. Its purpose is to prepare every selected OpenCode/GetTok route before the first model probe pins the shared config, retaining subsequent per-member preparation and source currentness. Preserve this already-published code and review its actual owner/cancellation/serialization boundaries before combined acceptance; do not overwrite it with an expected799 ref update.

Fetch the exact commit and make its missing promisor blobs available from the authenticated immutable repository-file responses, checking every content Git blob against its reported identity before placing it into the local object store. Then advance this owned detached checkout to df133 while preserving the disjoint workflow/README/append-only ledger edits. The earlier exact J66 workflow/README approval remains valid for those unchanged blobs. Its historical local-source and module-loader results retain799cc identities; they are not automatically new df133 Main/GetTok executions.

Bounded searches found no completed df133 donor receipts in the known c6ee/ed3/1fa task locations. Independent Runtime reuse audit verifies unchanged Host/package/vendor/tool/lock/config trees,4935 actual package/dependency/vendor/controller inputs, the pinned Node binary, six consumed tool files and the exact24,170-byte workflow verifier slice (SHA2560043cbd6). Therefore the completed110-case Runtime consumer does not need an unchanged rerun. The three changed Main/Gateway test files and the affected strict type graph need fresh qualification, together with the source-size/lint delta as required; actual joined GetTok/Desktop/Native and full current CI remain separate. Select the smallest complete existing owner cohorts covering changed composition and wrappers, preserve original assertions/budgets, and use the existing owned writer paths under the same capacity/source controls. Root remains the only Node/compiler executor. Do not treat expected queue/cancellation states as terminal success or failure.


### J68 — qualify foreground cancellation in new route preparation (PRE)

Independent df133 source review preserves exact paid-route/member/provider ownership, source retirement/currentness, existing configuration owner, original single-member probe admission, funding separation and foreground serialization. It identifies one narrower unqualified effect: BackendOperationsFacade checks the foreground guard before/after the whole prepareProbeSources await, but createDesktopBackendFacade drops that guard before the new batch. If the original request is superseded while configuration work awaits, selected.current and artifact ownership may still pass, allowing later batch routes to write config/credential/artifact state before the outer guard finally refuses. No cancelled readiness/probe dispatch or cross-owner custody bypass is claimed.

Add one deterministic regression in the existing HostGatewayRuntime test fixture, holding its normal configuration or connector pre-write boundary, revoking only the original foreground assertion while owner/roster/source remain current, then releasing. It should prove no new write/next-member preparation after revocation and no funding snapshot/Host dispatch. First run that one control against unchanged df133 implementation and record its actual result. Root alone executes tests; the test author may edit only its assigned existing test file. Do not weaken existing refusal/replay/physical-config identity assertions.

If the control confirms the gap, propagate one Main-only currentness assertion through the new batch interface and composition callback, compose it with the selected source currentness at existing write boundaries, and check it outside per-member refusal handling before any next member. Ordinary route refusal must still allow remaining routes; request revocation must stop this obsolete batch. Use no new store, permission policy, timeout, background job, retry or cancellation framework. Keep admitted in-flight effect cleanup and the ordinary per-probe preparation. Review the exact patch independently, then run the complete three changed owner test files, relevant composition coverage and affected strict/lint/source-size gates on the integrated candidate. Scope remains Stage1 existing multi-member Launch. Estimate40–80 production lines plus one focused existing-file control; complexity3/10, reliability8/10, confidence8/10 until the actual RED/GREEN control and whole-file results are available.


### J68 — controlled RED confirms the foreground effect

The one selected regression executes on original df133 implementation and fails at the first substantive real-store assertion, not loader setup or timeout. Actual gateway.json has hasRuntimeArtifact false→true for both original routes after the foreground guard is revoked while the first configurationOperation is held. Terminal exit1 in25.270 seconds; one failed case and105 intentionally filtered cases, no full-suite verdict. Raw log SHA2568de6fed0e99f909c8827e03914638a4634e288892bf105d37523f0a6ed9fe511. All13292 inputs remain unchanged (aggregate202500acabf35700204129cc59080f51a8ec9fdf49d221e917c7c6c6a0ee3c63); original test blob6e4969eaf1295bc2db2685f83917c13088e55f6d and runner SHA256e0591d561fb45086095a34913d78e61e39009a4be52fcefb365f3f77cb12d63a are retained.

Proceed with the independently reviewed three-file correction: required Main-only assertion in HostTeamOperations, original guard/router closure in createDesktopBackendFacade, and combined foreground/source assertion in HostGatewayProbeSources at configuration entry, before materialization and outside the ordinary route-refusal catch between members. The existing connector already invokes its predicate synchronously at entry and before real writes, with existing credential staging cleanup. Do not change HostGatewayMemberArtifact, marker rollback policy or native/runtime admission. An already-entered marker mutation can finish as conservative partial-effect evidence; no subsequent connector or next-member effect may be admitted after revocation. Update only the two existing positive test call sites for the now-required assertion; keep every new regression assertion. Then qualify whole existing owner files and strict/lint/source gates, not merely the single green control.


### J69 — whole current Main/Gateway qualification (PRE)

Independent exact-source review approves the three-file foreground correction (+29/-8 lines): HostTeamOperations e81bad32988b46eba51ef892b169d2f52381e84a, createDesktopBackendFacade c3a7b83b178361edd4cc554cb4339764761e1e2a, HostGatewayProbeSources586e821e72893a373ab92bb56e38f25cb29c7d82. The test e8111c9c4d6c4b0df5a244d162c23a4847904826 preserves all61 RED regression lines; only two previous positive callsites receive the required stable assertion. No MemberArtifact/controller/Host source or deadline changed.

Freeze the integrated df133 plus reviewed J66/J68 candidate and run four complete existing owner files without a name filter: capturedTeamPreparation, HostGatewayRuntime, OpenCodeLocalProviderConnector.gateway, and desktopBackendFeature. The fourth covers changed Desktop composition and its retained actual Host boundaries; its fixture roots, generated Host entries, profiles, config and registry writers are under the existing realpath(mkdtemp(tmpdir(),TEST-desktop-backend-*)), and the repository cwd use only reads the selected Node executable. The other three owner writers were independently audited: all Team/Gateway/runs/config/credential/lock files live under explicit task TMP or the existing test setup HOME. Preserve current .vite/.vite-temp relocation, Node compile cache and evidence OUT; workspace is read-only telemetry for this audited cohort, with256MiB still required on actual writer filesystems.

Use pinned Node24.21.0 and the existing Vitest CLI, one worker and no file parallelism, preserving every existing test deadline and assertion. Then run the unchanged Main feature strict project and Desktop E2E strict project on this new graph, targeted fast lint for the11 incoming/changed TypeScript files, and the unchanged800-line/139-exception source guard. Source now includes5888 production files because df133 added two helpers. Root remains sole Node/compiler owner. Preserve failed RED and original CLI EPERM independently; do not replace them. Retain the separately verified Runtime110 and unchanged Host build evidence with their original execution identity; actual Windows/native/GetTok/Desktop/canonical/root-quality/Full checks remain current-tree CI requirements.


### J69 — current owner cohort, strict projects and guards complete

The frozen integrated candidate completes four unfiltered existing files,229/229 PASS in246.881 seconds: HostGatewayRuntime106, desktopBackendFeature43, capturedTeamPreparation55 and OpenCodeLocalProviderConnector.gateway25. Raw log SHA2566e4873a3677819f28813aa478d566710b073bbc0b897aac34e65c23a0d47e12a. The previously failing foreground-supersession control now passes alongside the ordinary route-refusal continuation and real physical-config no-op control. No skips, cancellations, retry or changed test deadline. These are original default Vitest3.2.6 commands, one worker, pinned Node24.21.0.

The complete Main feature strict graph passes82.663 seconds, and the complete Desktop E2E strict project passes19.384 seconds, both exit0 and empty diagnostics. Targeted11-file fast lint passes5.728 seconds with zero output/errors/warnings. Source guard passes0.517 seconds:5888 production files, unchanged139 frozen exceptions and800-line cap; its log SHA256ae8e4f133d7307353aa1fee9bc9b65204d918726701756d6707e26a34f095074. All five completed commands retain identical13292-input before/after manifests, SHA2564ce0eeb90978896d1025bc8fbfc020168cebce296c25b1ddfe2aac845c41c06a, aggregate95294a23158f9be0ee75a2e6d6ac5a44b167c7502e167a799bb7e3fc3d658c3d. Local HEAD remains df133 plus the exact reviewed worktree blobs; these are not invented already-committed successor runs. Runtime110 retains its independently checked unchanged owning closure and original execution identity.

A third, non-author reviewer independently approves the seven-file outgoing source candidate and checks all actual RED/GREEN/type/lint/source receipts. Publication and later ordinary merge remain separate decisions: applicable current-tree CI, real native/platform/Desktop/GetTok, canonical279, root quality/security and Full qualification must complete. The 07:26–07:27 df133 snapshot introduces a separate Windows diagnostics failure on merge tree2bd72b4f: CMake reports compiler-missing/CL task MSBuild4018 before the version-exit UI diagnostic. The available log contains no original inner exception. Its cause remains under investigation; do not label it fixed by this candidate, infer a compiler replacement or relax the scenario. The two reviewed corrections can be published as one normal successor while that independent failure is investigated.
