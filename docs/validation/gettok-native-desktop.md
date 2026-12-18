# Native GetTok Desktop validation record

This document records the candidate implementation, its original validation map and subsequent integration checkpoints. Release qualification applies only to the revisions actually executed.

## Qualified final integration checkpoint — 2026-12-09

The production follow-up in [Desktop PR 1385](https://github.com/777genius/agent-teams-ai/pull/1385) is merged at `40ae6f77a25ba4220ba4e871cc6931e10bbb24db`. It fixes cleanup of a successfully stopped run after in-memory tracking was released, and retirement of the stopped primary publication before restart/rollback. Cleanup failure preserves the original error and independently owned secondary delivery; successor publications remain protected.

[Native subscription qualification run 48375162848](https://github.com/get-tok/get-tok/actions/runs/48375162848), **attempt 1, SUCCESS**, executed the final production revision pair:

- Desktop: `40ae6f77a25ba4220ba4e871cc6931e10bbb24db`.
- GetTok: `9d27e3899ab5715b09a574471c552dc73558edd1`.

The actual `TestNativeSubscriptionDesktopJourney` passed in **1160.29 seconds**, completing at 2026-12-09 19:06:04 UTC. All **nine joined phases**, **52/52 harness tests with no skips**, canonical full-workspace Desktop typechecking and the Desktop build passed. The independently read artifact contains `passed: true` and all nine completed phases; all three Stop receipts (`before-detach`, `after-cancellation`, `after-exhaustion`) contain `acknowledged: true`. Its source receipts match both revisions above.

Actual Electron and OpenCode 1.19.5 ran with `os-keychain` / `gnome_libsecret`, secure files and real secure restart. Native metering replaced the same cumulative bucket from USD 3 to USD 5. Exhaustion retained the original paid period, `2026-12-01T00:00:00Z` through `2027-01-01T00:00:00Z`, with USD 10 used and USD 0 remaining. The next lead message failed with `USAGE_LIMIT_EXCEEDED`; upstream calls stayed **36 → 36** through refusal and team stop. These are observations from the new artifact, not values copied from the earlier checkpoint.

[Artifact 16325260158](https://github.com/get-tok/get-tok/actions/runs/48375162848/artifacts/16325260158) is **1050451 bytes**, with independently computed ZIP SHA-256 `c6b036624c251591688b4cadfeb0576ee2c9b363438ffba69855a1a9975691a9`, matching the upload log and GitHub metadata. The installed request profile remains 262144 maximum input bytes and 32000 output tokens through `max_completion_tokens`.

The reproduced correction batch passed **1061/1061 tests in 25 files**. After final cleanup-failure hardening, the **432/432 tests in the four affected suites** passed again, with no skips. Changed-file formatting, changed-source fast ESLint, source-size and Team Provisioning architecture guards passed; independent engineering review approved the final code. These local batches are separate from the canonical full Desktop CI.

All **eight jobs** in [GetTok CI run 48375162730](https://github.com/get-tok/get-tok/actions/runs/48375162730) passed, as did [Shared Identity E2E 48375162903](https://github.com/get-tok/get-tok/actions/runs/48375162903). At **2026-12-09 19:07:28 UTC**, [Desktop Full qualification 48375104446](https://github.com/777genius/agent-teams-ai/actions/runs/48375104446) remained queued; [Team history Electron E2E 48375104345](https://github.com/777genius/agent-teams-ai/actions/runs/48375104345) had its Ubuntu job running and Windows/macOS queued. Those separate checks are not recorded as PASS.

This checkpoint qualifies the final integrated Native scenario on the exact pair above. Synthetic users, payments and upstream remain the accepted qualification boundary; real Paddle sandbox collection and the actual DeepInfra route are outside it. The earlier unknown Stop failure remains historical and is not assigned a cause by these successful runs.

## Historical qualified native checkpoint — 2026-12-09

Desktop PR 1362, child PR 1374 and follow-up PRs 1381 and 1383, together with GetTok PR 16, are merged. [Native subscription qualification run 48353437003](https://github.com/get-tok/get-tok/actions/runs/48353437003), attempt 1, passed on this exact revision pair:

- Desktop: `44b75f59273a89464d56e1be83e5159c333a4de4`.
- GetTok: `0e15a26d6428b2855df89ce0cbb5e4fd59c4a8b8`.

The actual `TestNativeSubscriptionDesktopJourney` passed in **830.48 seconds**. All **nine joined phases**, **52/52 harness tests**, canonical full-workspace Desktop typechecking and the Desktop build passed. The artifact's `passed.json` records the completed phases; `native-stop-before-detach.json`, `native-stop-after-cancellation.json` and `native-stop-after-exhaustion.json` each record `acknowledged: true`.

The run used actual Electron and OpenCode 1.19.5 with the `os-keychain` / `gnome_libsecret` backend, including secure restart and credential reuse. Native metering replaced the same cumulative bucket from USD 3 to USD 5. Exhaustion retained the original paid period, `2026-12-01T00:00:00Z` through `2027-01-01T00:00:00Z`, with USD 10 used and USD 0 remaining. The next lead message failed with `USAGE_LIMIT_EXCEEDED`; upstream calls stayed **36 → 36** through refusal and team stop. The parent native SQL assertions passed for the original purchase and interval, two positive-cost key IDs and unchanged wallet balance.

[Artifact 16310658467](https://github.com/get-tok/get-tok/actions/runs/48353437003/artifacts/16310658467) is **1046747 bytes**, with ZIP SHA-256 `112fe82e410ae9737f57cb7e6ffb495a38f725b28148ffb9b649fb8b279df998`. Its `source-pins.json` identifies the Desktop revision above; the run identifies the GetTok revision. These receipts qualify that revision pair and do not automatically qualify later code changes.

All **eight jobs** in [GetTok CI run 48353436959](https://github.com/get-tok/get-tok/actions/runs/48353436959) passed. Separately, [Desktop Full qualification run 48353312140](https://github.com/777genius/agent-teams-ai/actions/runs/48353312140) was still **queued as of 2026-12-09 17:41 UTC**. That is its last recorded state here, not a full Desktop CI PASS.

The earlier [Native run 48344921318](https://github.com/get-tok/get-tok/actions/runs/48344921318) failed at the stop before detach on Desktop `1a885d76a362fd349acc45a773529709c0257de8`. Its generic failure path discarded the Stop exception, so that artifact cannot establish the original cause. PR 1383 preserves a finite set of sanitized Stop failure details; it does not change production Stop semantics. The subsequent successful run is execution evidence for the recorded pair, not proof of a fix for that unknown earlier cause.

The requirements matrix and earlier execution notes below preserve the original candidate evidence. This checkpoint supersedes their historical pending status only for the successful checks and revision pair explicitly recorded above. Real Paddle sandbox collection and the actual DeepInfra route remain outside this synthetic qualification.

## Historical integration checkpoint — 2026-12-09

Desktop child PR 1374 and GetTok PR 16 are merged. The GetTok main [Native subscription qualification run 48314022110](https://github.com/get-tok/get-tok/actions/runs/48314022110) passed on GetTok `ce5371f26a766c76e9bf192296d99f01150b7f76` with Desktop `639a05640511a9ea536f63b0ebc724e3ec9f0236`. That result includes the joined Electron/OpenCode journey; it does not qualify later Desktop changes.

The follow-up at that checkpoint closed the reviewed enrollment-custody races, protected credential mutations after failed reads, confirmed the parent receipt directory before remote mutations, preserved live managed detach drafts and ordinary lead defaults, and made accepted team creation/addition/relaunch acknowledgement retries idempotent. Legacy UUID drafts require persisted exact-receipt observations and a decrease in OS uptime before automatic abandonment recovery; a final mutation-time check protects observations refreshed by another Main process. Application restart alone is inconclusive for those legacy owners.

The final combined local regression batch passed **655/655 tests in 37 files, with no skips**, using genuine Node 26.12.1. Changed-file formatting and fast ESLint, the source-size guard and the Team Provisioning architecture guard passed. The independent reviews accepted the corrections, including the reproduced recovery race. Two canonical full-workspace typecheck attempts exited with SIGKILL/137 without TypeScript diagnostics; neither is a PASS. Full types/build and the joined native journey were still required on the final Desktop revision in CI at that checkpoint; their later execution is recorded above.

## Frozen scope and owners

- Desktop base: `777genius/agent-teams-ai@ece8522d7768e25fcc68de63dbb96ccba68c28f6`.
- Plan: platform PR 78, `51a25eb6bbd2cb921ed421c2609947a60271272f` (the five native subscription documents).
- Existing PR 982 was open and unmerged at N0, `ca5d5a7177eaec8e1ea8bff79a1b618e1260142d`; this branch does not assume it was released.
- Native owner artifact: `@get-tok/native-client@0.1.0`, vendored archive SHA-256 `bcd9ed64dcf793b66433d257726b5d07b1bc3f54f343cee477d167ea9efcff8b`. Desktop imports its public package exports, not GetTok source or the Foundation runtime.
- Candidate profile: actual OpenCode runtime, `openai-chat`, separately owned lead and teammate credentials. No new `TeamProviderId`, no claim for Claude/Codex or another wire protocol.
- Main owns `AGENT_TEAMS_GETTOK_ORIGIN`. The release origin is compiled into Main; a nonempty runtime value overrides it for development and isolated native fixtures. The native client's existing canonical HTTPS origin rules and isolated `127.0.0.1` HTTP fixture rules still apply.
- GetTok owns login, grants, inference admission, paid periods, eligible models, managed keys, revocation and authoritative usage. Desktop owns system-browser PKCE initiation, credential custody, participant binding, existing runtime dispatch and read-only presentation. Purchases and renewal stay in the existing `/subscriptions` portal.

## Release origin input

The owner-approved production origin is `https://gettok.org`, stored without a trailing slash. `electron.vite.config.ts` embeds this default as the Main-only `__GETTOK_ORIGIN__` value, so a normal installed application works without a repository variable or the end user's shell environment. The existing repository Actions variable `AGENT_TEAMS_GETTOK_ORIGIN` remains an optional nonempty override; both `release.yml` and `build-linux-windows-draft.yml` pass it to the packaging build.

For a local build, the same build environment variable or its existing Vite `.env` input can override the default. At runtime, a nonempty `AGENT_TEAMS_GETTOK_ORIGIN` takes precedence, preserving the isolated native E2E fixture. Empty or whitespace-only values retain the build origin or the approved default. The native client's origin validation and existing credential-origin checks still apply. Promoting an already-built draft retains the origin compiled into those assets; it does not rebuild them from a later variable value.

The owner supplied this production origin explicitly. That approval establishes the build default; it is not a claim that the production service or a new installer has passed the native qualification journey.

## Original Host config namespace

The generated native Host retains its original `agent-backend/host/opencode-config` XDG directory. The existing local-provider writer receives this one explicit directory from Host composition; ordinary connectors still require their canonical `HOME/.config` layout and refuse unrelated environment overrides. Gateway credentials and ownership markers remain in the existing `opencode-home/.config` namespace, with the exact config path included in their ownership identity. The writer checks the owned config directory before both publication and retirement and refuses a replacement symbolic link.

This compatibility fix preserves the saved profile and its captured environment. It assumes the historically generated namespace from the parent branch; it does not migrate or dynamically select the temporary `opencode-home/.config` candidate introduced by this unreleased PR. Focused regression coverage uses a persisted original profile, the real writer and native configuration reader, and exact artifact retirement. That coverage does not replace the joined native qualification for the current revision.

## Original candidate requirements and proof matrix

The evidence and remaining-work columns in this matrix describe the original candidate review, before the successful joined run recorded above.

| Requirement                                                          | Implementation                                                                                                                                                   | Current executable evidence                                                                                                                               | Remaining release evidence                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| System browser, one PKCE attempt, loopback correlation, one-use code | `GetTokConnectionController`, `getTokLoopbackCallback`, renderer-owned cancellation in native IPC composition                                                    | Controller tests cover concurrent initiation, cancellation, stale identity and rotation; four real TCP callback cases pass                                | Normal GetTok Vue login and explicit approval through actual Electron shell launch                             |
| Secure main-only access, refresh and recipient secrets               | Isolated `gettok-secrets` instance of the existing secure API key owner; public preload exposes presentation and recipient requests only                         | Recipient owner tests prove ordinary key store isolation and sanitized binding DTOs                                                                       | Real OS keychain encryption, restart decryption and renderer/log/artifact inspection                           |
| Lost responses retain recovery obligations                           | Durable enrollment, pre-dispatch refresh-unknown and revocation receipts; exact recipient operation before mutation                                              | Lost ensure ACK, lost revoke ACK, restart during unresolved refresh, shared rotation, stale account response, retained historical grant tests             | Joined interrupted response and restart exercise against native Go service                                     |
| Native model authorization and real engine separation                | Packed owner client catalog; model selection persists managed binding and selects existing OpenCode engine                                                       | Controller/recipient tests; unsupported runtime and stale credential-route tests                                                                          | Actual catalog and managed lead + teammate inference, tool handling, cancellation and response fidelity        |
| GetTok appears first in provider selection                           | Shared tab, unresolved-lead option, existing `TeamModelSelector` and both roster rows                                                                            | Hook tests preserve existing binding and prevent inspection-only mutations                                                                                | Visible unresolved lead, teammate and saved editor keyboard/mouse flows                                        |
| Separate lead and teammate funding                                   | Existing gateway owner allocates one immutable source/fingerprint per recipient; managed lead adapter                                                            | Runtime owner tests verify lead setup and no inherited credential prefix                                                                                  | Two actual runtime recipients with distinct native key receipts and attributable settled usage                 |
| Same-runtime ordinary selection clears funding                       | Picker unbinds exact saved receipt before existing provider callback; private bind compares starting receipt                                                     | Hook test for OpenCode→OpenCode detach; in-flight replacement/unbind race test passes                                                                     | Actual saved editor and next runtime launch must use ordinary fixture source                                   |
| Model synchronization does not copy GetTok funding                   | Gateway binding remains per recipient; inherited raw model strips private route prefix                                                                           | Runtime adapter preparation tests                                                                                                                         | Actual sync-model control plus independent ordinary teammate route                                             |
| Shared card and one global indicator                                 | One main snapshot, one renderer external store, shared view model and UI component; failed current IPC reads retain visibly stale data                           | View and renderer tests cover exact paid bounds, cancellation, stale/missing/contradictory/unlimited state, daily availability and failed-read races      | Live card/header consistency, one indicator and keyboard tooltip                                               |
| Existing Usage All/GetTok/Other filter                               | Immutable source provenance on event/run; legacy unknown maps to Other; projection filters include runless aggregates                                            | Source projection tests; immutable funding merge/restart tests                                                                                            | Live toolbar interactions plus exact native source totals                                                      |
| Retained fingerprint history and corrections                         | Old sources remain; rotating repair revisits retained history; missing native buckets remain retained and incomplete                                             | Importer tests include late correction and same bucket 3→5 replacement, not additive 3+5                                                                  | Joined actual native analytics cumulative bucket 3→5 after two metered requests, retained after detach/restart |
| Exhaustion in the joined runtime chain                               | After actual upstream cancellation, the same native lead settles another USD 5 in the original paid period; fresh owner status must show 10 used and 0 remaining | Harness requires an explicit allowance refusal on the next actual lead message and unchanged upstream call count; source review passed; joined CI pending | Actual joined Electron/OpenCode execution and original-period native SQL witnesses                             |
| Existing cost meanings remain valid                                  | `actual_cost` retains existing gateway request-cost interpretation; funding provenance is separate                                                               | Importer and projection tests                                                                                                                             | UI request-cost interpretation checked against subscription covered amount and zero wallet debit               |
| Preserve existing gateway lifecycle                                  | Reuses gateway draft owner, runtime artifact owner, source retention and secure storage service                                                                  | Focused gateway/runtime/draft tests                                                                                                                       | Existing regression gates, native full typecheck, lint and build                                               |

## Historical candidate checks

The following results retain the original local attempts, including their failures and pending work. They are not the current status of the later qualified revision pair.

The final owner archive is installed through its public exports. Compiler invocations use native TypeScript 7.0.2. The repository's unchanged ESLint parser dependency is distinct from its compiler; no legacy or global typecheck is used.

- **119 focused tests passed in 11 files** on the final archive. These include 16 connection cases, four real TCP callback cases, four recipient cases, 11 shared status cases, three renderer freshness races, four picker cases, 21 existing binding/lifecycle cases and 56 Usage cases. Log: `desktop-native-reviewed-tests.log`.
- Existing gateway/runtime/draft regression suite: **44 passed in four files** before the last auth/view-only fixes. No later change affects those runtime source paths.
- Focused genuine TS7 diagnostics over native main/preload/contracts/controller tests, Usage core/importers and the complete joined harness: **passed**, 3.13 seconds, maximum RSS 218652 KiB. This focused scratch configuration is diagnostic evidence, not the canonical full gate. Log: `desktop-native-final-ts7.log`.
- Native Oxfmt passed on explicit changed TypeScript/JSON paths. Existing import-sort rules also formatted touched imports only; this is formatting, not a lint gate. Production source-size and Team Provisioning architecture guards passed. All seven joined harness/support modules pass Node syntax checks.
- The final archive integrity was generated by pinned pnpm 11.22.0 in an isolated consumer, whose frozen install passed. Full workspace lock-only regeneration was killed with exit 137; only the generated archive integrity changed in the existing lock. A clean full Desktop frozen install remains required in CI. The local shared dependency tree has a pre-existing patched-dependency metadata mismatch and is not clean-install evidence.
- Canonical full `pnpm typecheck`: **not passed**. Latest exclusive native run killed before diagnostics after 28.77 seconds, maximum RSS 889160 KiB. Log: `desktop-typecheck-exclusive.log`.
- Unchanged canonical `pnpm lint:ci:files` over 68 changed paths: **not passed**. Killed before diagnostics after 10.79 seconds, maximum RSS 714404 KiB. Log: `desktop-native-scoped-lint.log`. Fast lint is used only for iterative corrections and does not replace this gate.
- Actual Electron 44.10.1 binary downloaded into task-owned storage; its version command passed. The actual renderer scenario has not run.
- Owning runtime resolver verified `runtime-v0.0.161`; archive SHA-256 `3d389fe0b213019672092a784e801dcd0bd13ecac9c45943df0578d76cb22a70`, source commit `5841f978fa0c03345eb8c1fd05ed94530d8ed612`. Fresh OpenCode engine policy pins 1.19.5. Download/version receipts do not qualify inference.
- Full actual Electron/browser/OpenCode/native-Go/payment-SDK execution, canonical build and remaining full regression gates are **not yet passed**.

## Historical review corrections

Connection receipts are bound to the exact configured native resource before reading secure credentials or making native requests. Existing origin mismatches or receipts without a confirmed origin are rejected without forwarding their secrets.

A one-use refresh is durably marked unknown before network dispatch. A process loss requires normal sign-in rather than replaying a possibly consumed token. In-process callers share the refresh; only rotated secure custody plus durable completion clears the marker. Independent R3 review found the original crash window; restart and completion tests cover the fix.

Receipt confirmation and commits also synchronize the receipt directory's parent, covering creation of `gateway-provider` inside the existing application-data directory. File synchronization alone does not confirm a directory entry ([Linux `fsync(2)`](https://man7.org/linux/man-pages/man2/fsync.2.html)). The shared directory-sync helper retains its existing best-effort behavior when the platform reports directory synchronization as unsupported, including its Windows-specific cases; actual storage errors such as `EIO` and `ENOSPC` still reject strict operations. Node describes synchronization as [operating-system and device specific](https://nodejs.org/api/fs.html#filehandlesync). These regression tests verify ordering, failure handling and process-restart recovery. They do not establish power-loss durability on Windows or filesystems that cannot synchronize directories.

A failed current renderer read preserves prior data but marks it stale. Publication and subscription generations prevent older failures from replacing newer healthy main events. Independent R9 review found the original positive-sequence cache issue; three mounted hook tests cover failure, healthy recovery and race ordering.

Native history omissions never manufacture a zero. Prior model/day buckets remain with incomplete-source status; an authoritative later row replaces the same cumulative bucket from 3 to 5. The native owner independently detects retained settlements missing their analytics rows. Both independent R3/R9 findings were re-reviewed and closed at these code/test boundaries; actual OS custody and joined execution remain separate gates.

The independent R10 harness review also found that a raw Playwright error could escape to the parent CI log. Joined failures now emit only a constant failure code and controlled phase markers. Outer setup/cleanup errors likewise emit a constant, with exit status 1. The actual harness subprocess test feeds malformed private synthetic input containing a password and callback code/state and confirms none appears in output. This failure-path test does not qualify the successful joined runtime chain.

A later renderer review found that the model picker's operation lock also blocked Cancel while the initial sign-in request was pending. Cancel now reaches the existing main-owned cancellation handler directly. A mounted regression holds sign-in unresolved, invokes Cancel and verifies delivery before sign-in completes; the affected picker/freshness suites pass eight tests (`gettok-native-cancel-tests.txt`). The same head still needs the full canonical CI and joined runtime gates.

## Gate commands

Use the repository's pinned Node and pnpm versions. A clean frozen installation is required before interpreting a full release gate.

```sh
pnpm install --frozen-lockfile
pnpm guard:source-file-size
pnpm guard:team-provisioning-architecture
pnpm typecheck
pnpm exec vitest run --maxWorkers=1 src/features/gateway-provider/__tests__/native src/features/gateway-provider/renderer/hooks/__tests__/useGetTokConnection.test.tsx src/features/gateway-provider/renderer/hooks/__tests__/useGetTokModelPicker.test.tsx src/features/token-usage/core/domain/__tests__/snapshotProjection.test.ts src/features/token-usage/main/infrastructure/__tests__/GatewayUsageImporter.test.ts src/features/token-usage/main/infrastructure/__tests__/JsonTokenUsageLedgerRepository.test.ts
pnpm exec vitest run --maxWorkers=1 src/main/services/team/provisioning/__tests__/TeamProvisioningMemberGatewayRuntime.test.ts src/main/services/team/provisioning/__tests__/TeamProvisioningOpenCodeRuntimeAdapterPreparation.test.ts src/features/gateway-provider/__tests__/GatewayProviderService.test.ts src/features/gateway-provider/__tests__/GatewayDraftRecovery.test.ts
pnpm lint:ci:files <changed TypeScript files>
pnpm build
node --test test/scripts/gettokNativeFailure.test.mts
```

On a memory-constrained runner, serialize the native compiler (`GOMAXPROCS=1`, an appropriate `GOMEMLIMIT`) with other Go compilation. Resource exhaustion is a failed gate, not a reason to replace the canonical compiler or skip it silently.

## Joined harness contract

Run the child from the Desktop checkout inside the parent's single process tree:

```sh
GETTOK_NATIVE_E2E_FIXTURE=/absolute/private-fixture.json \
GETTOK_NATIVE_E2E_TMP="$RUNNER_TEMP" \
GETTOK_NATIVE_E2E_PLAYWRIGHT=/absolute/gettok/frontend/node_modules/playwright \
node scripts/e2e/gettok-native-desktop.mts
```

The equivalent package command is `pnpm test:e2e:gettok-native`. Optional variables are `GETTOK_NATIVE_E2E_PNPM`, `GETTOK_NATIVE_E2E_BROWSER` and `ELECTRON_OVERRIDE_DIST_PATH`. Inherit the genuine unlocked desktop session's `DISPLAY`, `XAUTHORITY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_CURRENT_DESKTOP` and `DESKTOP_SESSION`. The parent must propagate the explicit installed Playwright package path; the GetTok frontend freezes Playwright 1.65.1. Evidence is written to `$RUNNER_TEMP/gettok-native-desktop-*/evidence` when that temporary-root variable is supplied, or the operating system temporary directory otherwise.

Before sign-in, the harness requires the actual selected backend to report `os-keychain` and rejects `basic_text` or unknown backends. It then inspects only persisted safeStorage ciphertext metadata and private file permissions, restarts the actual app and proves the same grant and lead credential are decrypted and reused by real dispatch. Neither a mocked vault nor a browser-only flow satisfies those assertions.

`GETTOK_NATIVE_E2E_FIXTURE` points to a private mode-0600 JSON file with `origin`, `email`, `password`, decimal-string `userId`, `modelId`, `groupId`, `profiles`, `subscriptionId`, `meteredCost: true`, and `denialWitness`. `denialWitness` is a required absolute path to a private witness file in the same directory as the fixture; the real server-side observer writes the correlated terminal refusal there. The fixture contains an ordinary synthetic login, never a native application token or a pre-created managed inference key. A paid native cycle must be created by the real payment owner chain for that user.

`profiles` must contain exactly two `{ groupId, groupName }` entries for the shared top-level `modelId` and `subscriptionId`. Their group IDs must be distinct, and the first entry's ID must equal the top-level `groupId`. The loader trims display labels and requires two nonempty names that remain distinct without regard to case; it preserves every ID. The parent fixture creates Economy first and Standard second, authorizes both active groups for the same model and provider, and includes both groups at rate 1 in the ordinary paid purchase. Use the maintained [native integration workflow](../../.github/workflows/host-gettok-native.yml) to prepare the parent, its test-only witness and the resulting private fixture.

The candidate metering fixture uses `gpt-5.1` on synthetic upstream `http://127.0.0.1:18423`. Explicit teammate turns report 3000, then 2000 input tokens; startup reports zero. The native fixture must price input at USD 0.001/token and output at zero so real admitted/settled native requests produce a source/model/day bucket with cost 3, then 5. The Desktop ledger is never written by the harness.

After detach, genuine secure restart, ordinary same-runtime relaunch and actual native upstream cancellation, the harness relaunches the saved team and sends a 5000-input-token lead turn. A fresh owner read must show the original subscription and paid-period bounds, USD 10 used and zero remaining. The next distinct lead message must produce the existing per-message OpenCode runtime-delivery failure, correlated to the same current user input and its native structured APIError's exact committed response UUID as the real server's terminal HTTP 402 `native_subscription_allowance_exhausted` witness. A generic runtime error, timeout, authentication failure, profile rejection or a witness from an older turn cannot pass. Upstream call count must remain unchanged through that refusal and team stop, proving no upstream dispatch or ordinary-funding fallback.

The retired teammate's exact settled cost of USD 5 remains unchanged after exhaustion and disconnect, retaining distinct daily buckets when the original turns cross UTC midnight. The canceled dispatched lead request can legitimately retain uncertain custody and make that key's analytics range incomplete; the harness does not manufacture a complete lead bucket. Fresh subscription status and the parent fixture's native SQL assertions independently require settled cost 10, two positive-cost key IDs, the original paid purchase/interval and unchanged wallet balance. Joined failure evidence retains only allowlisted refusal codes/messages and controlled identifiers, never raw runtime errors. Independent source review accepted this continuation; focused native TS7 diagnostics, Node syntax checks and changed-file formatting passed. The successful run recorded above supplies the joined execution and original-period SQL witnesses for that revision pair.

The qualified synthetic purchase has input bounds of **262144 bytes** and **32000 output tokens**, maximum request cost **USD 263**, and at most **two outstanding accepted admissions** per payer (`MaxAccepted`), shared across its native keys and workers. These values come from the [GetTok fixture's original purchase catalog at the qualified revision](https://github.com/get-tok/get-tok/blob/0e15a26d6428b2855df89ce0cbb5e4fd59c4a8b8/integrations/payments-host/src/test/synthetic-host.ts#L199-L205). Their derived synthetic outstanding ceiling is **USD 526** (2 × USD 263); the paid allowance remains **USD 10**. This ceiling is neither a monthly charge nor a limit of two requests over the whole scenario. Settled admissions release this capacity; a dispatched request with uncertain cancellation remains in owner custody until reconciliation. The parent checks the production tariff upper bound against the original SDK-issued paid terms before launching Desktop.

The two-profile Host/GetTok integration harness passed on 2026-12-14 in [Native subscription qualification run 49309707418](https://github.com/get-tok/get-tok/actions/runs/49309707418/job/151723626712), on Desktop `abf0031f3b512449da91a5d2318ee4dff985e135` and GetTok `59cbf51875de7c73ac025f61f0804111f90577e5`. The actual `TestNativeSubscriptionDesktopJourney` passed, with the original exhaustion witness and six successful GetTok workflows; GetTok PR #40 was merged. The current Desktop candidate still requires its own exact-pair qualification. Its workflow pins the merged GetTok revision `965155b898ad4001d7426970c56220303b7306b2`, whose checked-in test fixture contains the bounded original response-UUID witness and uses `maxAccepted: 8` before purchase creation. The workflow records the exact source hashes; it does not apply the separate Stage 1 baseline patch to this already integrated server. This test-only capacity keeps retained uncertain admissions from masking the paid-period exhaustion check; it does not alter the two-admission terms or evidence of the earlier qualified pair. The newer harness also sends a 65536-byte bounded request, within the unchanged 262144-byte purchased input limit.

The owning fresh-install OpenCode pin is 1.19.5: its [request preparation](https://github.com/anomalyco/opencode/blob/v1.19.5/packages/opencode/src/session/llm/request.ts) uses the [model output bound](https://github.com/anomalyco/opencode/blob/v1.19.5/packages/opencode/src/provider/transform.ts), whose default for this custom model is 32000. The successful run's `qualified-request-profile.json` records OpenCode 1.19.5, `maximumInputBytes: 262144`, `maximumOutputTokens: 32000` and the actual `max_completion_tokens` control. The harness asserts that exact installed version, an observed managed request maximum of 32000, the ordinary fixture's explicit 8192 maximum, and every actual upstream request within the purchased input/output bounds. A mismatch fails without altering or silently clamping requests.

The Desktop harness owns an isolated app profile, ordinary OpenCode fixture config, Chromium browser context and upstream. It drives real GetTok selection controls and normal browser login/approval. Readback uses the existing preload APIs and persisted non-secret receipts. The app sees the true native client transport and the actual OS secure-storage backend.

This executor isolates localhost namespaces per command. Therefore PostgreSQL, Redis, native GetTok, the payment SDK host, fixture creation, upstream, browser and Electron must all be started as descendants of **one orchestration command**. Independent background tool calls cannot communicate over their localhost ports.

## Historical local host limitation

The earlier local executor rejected AF_UNIX socket creation. A real authenticated nonce-TCP D-Bus session could run, but GNOME Keyring could not bind its required control socket. Real Qt qdbus successfully listed names over authenticated TCP. Official KeePassXC 2.7.10, built with Secret Service support, did not register its service in either an offscreen Qt run or an authenticated TCP Xorg display. Further local workarounds were stopped. The joined gate therefore runs on a normal genuine GNOME Keyring runner; the successful CI pair is recorded above. No mock encryption, forced `basic_text`, patched keyring or claimed OS-keychain pass is permitted.

The joined test must fail clearly if the actual selected backend is unavailable or plaintext. Keep the incomplete gate visible until a runner with genuine supported secure storage executes the chain.

## Current Host read timeout investigation — 2026-12-15

**PRE, M02/M08 native response after a secure cold restart.** The original
[run 49461701942](https://github.com/777genius/agent-teams-ai/actions/runs/49461701942)
on Desktop `3c3dad79e83d724e589c52f8cd4543cf2f1dc2d2` and GetTok
`965155b898ad4001d7426970c56220303b7306b2` failed at
`teams.getTeamAgentRuntime` after its existing 30-second deadline. The earlier
Standard USD 3 + 2 settlements and tool roundtrip passed; the final financial
and SQL qualification did not. The retained artifact `16849634940` has SHA-256
`2cfc9c0523381cf014403e4526a91a389434100c9c29e13d5701d87ad98f7cc6`.

The original evidence identifies a fresh whole-team snapshot during the detached
member's output proof, but does not distinguish the opening and closing reads
or their underlying Host operations. Small actual Host/store fixtures did not
reproduce the 30-second failure. No product performance fix is established.

The nearest correction is passive harness evidence: label the existing proof
phases and observe the original renderer backend calls, preserving their exact
arguments, receiver, Promise, result and refusal. Keep only bounded operation
names, timings and concurrency counts, without private payloads. Calls in that
window may also belong to ordinary UI refreshes; they are not independently
attributed to the proof. Restore only the observer's own wrappers after capture.
Check transparency, failures, bounds, privacy and cleanup with deferred original
calls, then run the unchanged native journey on the resulting exact source pair.
All original 30-second/300-second/parent deadlines, fresh whole-team brackets,
generation/authority checks and financial assertions remain required.

The reviewed diagnostic change passed all **514/514** existing joined-harness
tests including 21 added cases, with no failures or skips. Its owning Desktop
E2E TypeScript graph, changed-file typed lint (zero errors; two existing member-key
lookup warnings), and source-size guard passed. Independent review also
required and verified that observer setup completing after the parent deadline
cannot dispatch another snapshot. These are harness validation results, not a
native financial PASS; the new exact-pair run remains required.

### Preserve an original Host refusal before the proof deadline

PRE, 2026-12-15: review of `1370afcf` found a diagnostic-only regression in
the M02/M08 failure path relative to `3c3dad79`. A Host snapshot can reject
before the parent proof deadline, but awaited observer cleanup or failure
evidence in its `finally` can delay that rejection until the outer poll
times out. This replaces the original error, without creating a false pass.
See [the exact review](https://github.com/777genius/agent-teams-ai/pull/1392#discussion_r4925679248).

The owning fix records bounded failed-snapshot diagnostics without delaying
the rejection into `poll`. The caller drains that diagnostic only after its
catch owns the original error, then preserves the existing failure witness
and teardown order. Initial failures drain outside the poll; successful
snapshots still finish observation before proceeding. A parent timeout that
wins before a late Host rejection remains the result. Addressed regressions
must cross the original parent deadline during delayed stop/evidence and
retain exact error identity, failure phase and no additional proof reads.

POST, local validation: the two original-before-deadline regressions fail on
`1370afcf` and pass with the correction. The added inverse ordering case keeps
the parent timeout when it wins first. All **37/37** owning output-proof tests
and **517/517** joined-harness tests pass, with no skips or failures. The owning
Desktop E2E TypeScript graph passes; changed-file typed lint has zero errors
and the same two existing member-key warnings. Independent review approved the
exact error-identity, cleanup and no-extra-RPC behavior.

Separately, the unchanged `1370afcf` / GetTok
`965155b898ad4001d7426970c56220303b7306b2` original native
[run 49485390640](https://github.com/777genius/agent-teams-ai/actions/runs/49485390640)
completed **PASS** on 2026-12-15. The original Go journey passed in2562.75seconds
after the real exhausted-upgrade browser and joined SQL assertions. Two paid
profiles settled USD5 each; wallet100 stayed unchanged, subscription and actual
usage both reached USD10, operator coverage stayed0, exhaustion returned the
original402 without another upstream request, and acknowledged disconnect left
zero active native grants while retaining history. Original artifact16858000989
has SHA256 `dfedc3827daac761a46ad4dd3f067747025c6c7d94135a4afb9f667ce6fb6331`.
This is a native PASS for that exact published pair; it does not qualify this
subsequent failure-path change or the remaining common Full/packaged gates.

### Observe the original native readiness bracket — 2026-12-15

PRE, M02 normal Host launch: the unchanged Desktop
`c1fc01866fffdf9d958ff4b4d8c696c3688d3d78` / GetTok
`965155b898ad4001d7426970c56220303b7306b2` original
[run 49502936351](https://github.com/777genius/agent-teams-ai/actions/runs/49502936351/job/152397750864)
failed at `saved-team-first-launch` with `Timed out: actual native team readiness`.
Artifact `16869618765` has SHA-256
`2179b290fb1d3197550f42a0e250b135875c29625f013bfffda2c7ca578f9475`.
The published UI ready snapshot was updated within the existing 240-second
window, but the evidence does not identify when the harness read it or retain
a completed fresh Host status bracket.
The durable ready snapshot was captured after that window. Neither observation
replaces the failed original qualification. Compared with the prior `1370afcf`
PASS, the final five preparation flights retained the same 210 authority checks
per flight and observed concurrency of five, while their recorded duration was
about 2.25 times greater. This does not identify the pending readiness operation
or establish a product performance correction.

The nearest evidence correction records only three closed harness phases around
the existing awaits: published UI read, fresh Host status, and closing UI read.
Keep fixed-size counters, monotonic timings, pending/returned/rejected outcomes
and the existing stale-status count. Freeze the observation before the existing
post-decision evidence write; late completions cannot change it. No additional
RPC, await, timer, retry, deadline, owner check or readiness decision is introduced.
Validate pending fresh/closing reads, stale observations, original error identity,
late completion and a failing diagnostic clock using the owning Node fixtures.
The resulting source still requires its original exact-pair native execution.

POST: the candidate records three fixed phase summaries around the existing UI,
fresh-status and closing-UI awaits, including counts, last monotonic timing,
pending outcome and recognized stale-status count. The snapshot is detached and
frozen before the existing evidence write, and is included in the existing Host
failure receipt when no accepted progress row exists. Original exceptions,
request counts, ownership assertions and 240-second readiness decision are
unchanged. Direct Node 24.24.0 owning tests passed **74/74**: the existing launch
fixture retains all deadline/ownership checks and now distinguishes pending fresh
and closing reads, stale supersession and the identical original rejection. Eight
helper checks cover closed projection, bounded rows, clock failure, monotonic
timing and late-callback immutability. No dependency installation or Desktop/native
launch was performed in that isolated candidate. On the combined delivery tree,
the complete joined harness passed **527/527** under the pinned Node 24.21.0,
with zero failures, cancellations or skips. The original Desktop E2E TypeScript
project and changed-file fast lint also passed. Independent review approved the
diagnostic transparency and bounded projection. These results do not qualify
the new native source pair; its original financial journey remains required.
