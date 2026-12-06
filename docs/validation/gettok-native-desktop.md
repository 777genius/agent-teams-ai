# Native GetTok Desktop candidate and validation record

This is a candidate implementation and its reproducible validation map. It is not a declaration that the joined release gate passed.

## Frozen scope and owners

- Desktop base: `777genius/agent-teams-ai@ece8522d7768e25fcc68de63dbb96ccba68c28f6`.
- Plan: platform PR 78, `51a25eb6bbd2cb921ed421c2609947a60271272f` (the five native subscription documents).
- Existing PR 982 was open and unmerged at N0, `ca5d5a7177eaec8e1ea8bff79a1b618e1260142d`; this branch does not assume it was released.
- Native owner artifact: `@get-tok/native-client@0.1.0`, vendored archive SHA-256 `bcd9ed64dcf793b66433d257726b5d07b1bc3f54f343cee477d167ea9efcff8b`. Desktop imports its public package exports, not GetTok source or the Foundation runtime.
- Candidate profile: actual OpenCode runtime, `openai-chat`, separately owned lead and teammate credentials. No new `TeamProviderId`, no claim for Claude/Codex or another wire protocol.
- Main owns `AGENT_TEAMS_GETTOK_ORIGIN`. It accepts the native client's canonical HTTPS origin rules and the isolated `127.0.0.1` HTTP fixture. The release must supply its actual service origin; none is guessed here.
- GetTok owns login, grants, inference admission, paid periods, eligible models, managed keys, revocation and authoritative usage. Desktop owns system-browser PKCE initiation, credential custody, participant binding, existing runtime dispatch and read-only presentation. Purchases and renewal stay in the existing `/subscriptions` portal.

## Requirements and proof matrix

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

## Executed checks so far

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

## Review corrections

Connection receipts are bound to the exact configured native resource before reading secure credentials or making native requests. Existing origin mismatches or receipts without a confirmed origin are rejected without forwarding their secrets.

A one-use refresh is durably marked unknown before network dispatch. A process loss requires normal sign-in rather than replaying a possibly consumed token. In-process callers share the refresh; only rotated secure custody plus durable completion clears the marker. Independent R3 review found the original crash window; restart and completion tests cover the fix.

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

`GETTOK_NATIVE_E2E_FIXTURE` points to a private mode-0600 JSON file with `origin`, `email`, `password`, decimal-string `userId`, `modelId`, `groupId`, `subscriptionId`, and `meteredCost: true`. It contains an ordinary synthetic login, never a native application token or a pre-created managed inference key. A paid native cycle must be created by the real payment owner chain for that user.

The candidate metering fixture uses `gpt-5.1` on synthetic upstream `http://127.0.0.1:18423`. Explicit teammate turns report 3000, then 2000 input tokens; startup reports zero. The native fixture must price input at USD 0.001/token and output at zero so real admitted/settled native requests produce a source/model/day bucket with cost 3, then 5. The Desktop ledger is never written by the harness.

After detach, genuine secure restart, ordinary same-runtime relaunch and actual native upstream cancellation, the harness relaunches the saved team and sends a 5000-input-token lead turn. A fresh owner read must show the original subscription and paid-period bounds, USD 10 used and zero remaining. The next distinct lead message must produce an existing per-message OpenCode runtime-delivery failure containing the exact `USAGE_LIMIT_EXCEEDED` / `monthly usage limit exceeded` or `NATIVE_ALLOWANCE_UNAVAILABLE` / native allowance message. Missing output, a generic timeout, authentication failure or profile rejection cannot pass. Upstream call count must remain unchanged through that refusal and team stop, proving no upstream dispatch or ordinary-funding fallback.

The retired teammate's exact cost-5 bucket remains unchanged after exhaustion and disconnect. The canceled dispatched lead request can legitimately retain uncertain custody and make that key's analytics range incomplete; the harness does not manufacture a complete lead bucket. Fresh subscription status and the parent fixture's native SQL assertions independently require settled cost 10, two positive-cost key IDs, the original paid purchase/interval and unchanged wallet balance. Joined failure evidence retains only allowlisted refusal codes/messages and controlled identifiers, never raw runtime errors. Independent source review accepted this continuation; focused native TS7 diagnostics, Node syntax checks and changed-file formatting passed. The next actual joined CI run remains required.

Purchased request bounds are input bytes 65536 and output tokens 32000, with maximum request USD 66, at most two accepted requests and declared worst-case exposure USD 132. The paid allowance remains USD 10. The owning fresh-install OpenCode pin is 1.19.5: its [request preparation](https://github.com/anomalyco/opencode/blob/v1.19.5/packages/opencode/src/session/llm/request.ts) uses the [model output bound](https://github.com/anomalyco/opencode/blob/v1.19.5/packages/opencode/src/provider/transform.ts), whose default for this custom model is 32000. This is source evidence until the actual runtime is observed. The harness asserts that exact installed version, an observed managed request maximum of 32000, the ordinary fixture's explicit 8192 maximum, and every actual upstream request within the purchased input/output bounds. A mismatch fails without altering or silently clamping requests.

The Desktop harness owns an isolated app profile, ordinary OpenCode fixture config, Chromium browser context and upstream. It drives real GetTok selection controls and normal browser login/approval. Readback uses the existing preload APIs and persisted non-secret receipts. The app sees the true native client transport and the actual OS secure-storage backend.

This executor isolates localhost namespaces per command. Therefore PostgreSQL, Redis, native GetTok, the payment SDK host, fixture creation, upstream, browser and Electron must all be started as descendants of **one orchestration command**. Independent background tool calls cannot communicate over their localhost ports.

## Host qualification blocker

The executor rejects AF_UNIX socket creation. A real authenticated nonce-TCP D-Bus session can run, but GNOME Keyring cannot bind its required control socket. Real Qt qdbus successfully lists names over authenticated TCP. Official KeePassXC 2.7.10, built with Secret Service support, did not register its service in either an offscreen Qt run or an authenticated TCP Xorg display. Further local workarounds were stopped. The joined gate must run on a normal genuine GNOME Keyring runner. No mock encryption, forced `basic_text`, patched keyring or claimed OS-keychain pass is permitted.

The joined test must fail clearly if the actual selected backend is unavailable or plaintext. Keep the incomplete gate visible until a runner with genuine supported secure storage executes the chain.
