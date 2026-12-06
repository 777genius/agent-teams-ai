# Independent native Desktop review: R3 and R9

Reviewed on 2026-12-06 by the native payment owner, independently of the Desktop
implementation author. The exact working-tree source hashes are in
`gettok-native-r3-r9-source.json`, based on Desktop
`ece8522d7768e25fcc68de63dbb96ccba68c28f6` and plan PR78
`51a25eb6bbd2cb921ed421c2609947a60271272f`.

This is source review with nearest regression requirements. It does not turn
focused mock-owner tests into proof of real OS-keychain/Electron/OpenCode/native
Go interoperability. That joined scenario and the canonical full TypeScript
gate remain separate requirements.

## Findings

### R3-01 — P2: refresh uncertainty is not durable before dispatch

**Invariant:** a crash or lost response during single-use refresh cannot cause
the next process to treat the old refresh token as definitely unconsumed.

**Finding:** `GetTokConnectionController.token` calls `client.refresh` before
persisting `refreshUnknown`. Only its catch handler records uncertainty. A
process crash after the native service rotates the token, but before secure
save/catch, leaves the old token and a locally usable connection. Startup then
retries that potentially consumed refresh token. The existing lost-response
test exercises a caught rejection, not this crash window.

**Impact:** renewal of native session custody can be lost and a legitimate
connection unnecessarily withdrawn by replay handling. This review found no
authority expansion or wallet exposure from the path; it fails closed at the
native owner.

**Proposed fix:** persist a per-grant pending/unknown refresh obligation before
the network mutation. Clear it only after rotated credentials are securely
stored and the local completion is durable. A crash after secure save but before
completion may conservatively require browser recovery.

**Nearest recheck:** suspend refresh after dispatch, instantiate a fresh
controller from the same durable state/custody, and verify it requires recovery
without calling refresh on the original token. Retain coalescing, account-switch,
late rotated custody and lost-response assertions.

**Status:** sent to the Desktop owner; fix/recheck pending at initial review.

### R9-01 — P2: rejected snapshot IPC can retain a falsely fresh view

**Invariant:** a failed current-status read must preserve last-known values
with explicit uncertainty, while never replacing a newer successful update.

**Finding:** `useGetTokConnection.subscribe` catches `getSnapshot` rejection by
publishing the `empty` snapshot with sequence zero. `publish` discards every
sequence below the previously cached snapshot. After a prior sequence greater
than zero and a remount/IPC failure, the old connected snapshot can therefore
remain `stale: false` with no error indication.

**Impact:** the card, header indicator and picker can present last-known paid
allowance as current until another main-process event arrives. Native inference
authorization remains in the server and is not bypassed.

**Proposed fix:** mark the retained projection stale for a failed request only
if no newer main-owned update has superseded that request. Keep the authoritative
sequence and last-known values; do not synthesize a successful empty status.

**Nearest recheck:** seed a healthy nonzero-sequence snapshot, remount, reject
the IPC read and assert last-known/error presentation. Then publish a healthy
newer event and assert recovery. Also reject an older in-flight read after a
newer success and verify that it does not regress the new state.

**Status:** sent to the Desktop owner; fix/recheck pending at initial review.

## Reviewed ownership and retained invariants

| Invariant | Source observation |
| --- | --- |
| Fixed native resource and one authorization attempt | Main composition owns the origin; saved custody is rejected for another or unknown origin. The controller coalesces initiation, generates state and S256 verifier, binds an IPv4 loopback listener before opening the system browser and cancels attempts on owner-window loss. |
| Exact callback correlation | The listener checks method, host, path/origin, one exact state, issuer, one code and no code/error mixture. It consumes one response and rejects canceled attempts. |
| Main-only custody | The native grant and managed inference secrets use a separate instance of the existing secure API-key owner with secure-backend enforcement. Preload exposes sanitized status and commands, without a token-read command. Nonsecret JSON retains mutation and cleanup receipts. |
| Late/cross-account results cannot select authority | Generation checks prevent late authorization or recipient results from selecting another account. Account switching retains old grant revocation obligations. Binding launch validation requires the currently selected matching account/grant; the native server remains authoritative per request. |
| Recipient lost-response recovery | Exact binding, operation and revision are written before ensure/revoke. Repeated operations reuse their original identities. Main validates model/runtime/group and same-origin endpoint before passing the credential to the existing gateway owner. |
| Per-recipient runtime ownership | Existing gateway fingerprints and usage sources remain per lead/teammate. OpenCode remains the execution runtime; a managed binding refuses another runtime/model, and an unbound participant cannot silently reuse an old private model route. |
| Historical funding is observed and immutable | New gateway sources, launch snapshots, events and runs retain gettok/other provenance. Repository merges refuse contradictory known provenance, preserve known provenance across an update without it, and leave legacy unknown classification in Other. |
| Usage filters are presentation only | Source filtering reaches snapshot projection with the complete ledger; it is not a budget setting, importer selector or current allowance query. Runless gateway aggregates are filtered by retained provenance. |
| Cumulative corrections replace the same bucket | Gateway source/day/model determines event identity. Native retained history revisits one old day per source/refresh; 3→5 is a replacement. Omitted native model rows retain prior data as incomplete rather than inventing zero. |
| Current allowance stays separate from history | Subscription status is a separate native read model with exact named paid-period bounds. The ring uses one matching paid window and decimal arithmetic; daily/weekly restrictions stay separate. Stale/partial status is identified, subject to R9-01 above. |
| Normal failures preserve custody | Failed revoke retains the same retry obligation; missing analytics throws into degraded source state. Missing or altered managed credentials block launch. Existing gateway runtime/draft/history owners remain in use. |

The reviewer read the relevant controller, recipient, callback, custody,
composition, gateway runtime, usage importer/ledger/projection and presentation
sources rather than relying on the implementation description. No additional
P0/P1 finding was confirmed in this review. These observations do not qualify
physical browser callback forwarding, actual OS-keychain storage, process
restart or two live OpenCode recipients; those require the joined fixture.

## Correction and nearest-boundary closure

The independent reviewer reread both corrected production files and their new
regressions on 2026-12-06. **R3-01 and R9-01 are closed at their nearest code/test
boundaries.** Refresh uncertainty now commits before the network mutation,
rotated custody commits before uncertainty is cleared, and an in-process
refresh is shared. A fresh controller observing an unresolved rotation requires
browser recovery and does not dispatch the old token. Renderer failures retain
last-known values with explicit staleness; request publication and subscription
lifetimes fence failures older than a successful main-process event.

The owner-run `gettok-native-r3-r9-tests.txt` contains 119 passing assertions in
11 files, including the unresolved-refresh restart, successful rotation/shared
refresh, and three renderer freshness races. The reviewer inspected the test
code and verbatim result; these were not a second independent execution. The
run printed a pnpm patchedDependencies/node_modules synchronization warning, so
a clean frozen install remains part of canonical CI validation. The native
main/harness TypeScript 7 projection also exited zero (3.13 seconds, peak
218652 KiB) in `gettok-native-r3-r9-ts7.txt`; it is not the full Desktop typecheck.

Actual OS-keychain restart, joined browser approval and native Go/OpenCode
inference remain joined-runtime acceptance requirements. No unresolved finding
from this independent source review is being relabeled as a full end-to-end
qualification.

| Rechecked file | SHA-256 |
| --- | --- |
| `src/features/gateway-provider/main/application/GetTokConnectionController.ts` | `52482c05642e27a9cad21b5280c2a5480f33ec0197931333850ee0d994aa6ba7` |
| `src/features/gateway-provider/renderer/hooks/useGetTokConnection.ts` | `6fd7e97f35131c5872fc083367c899fb25a44c75d3c43cabc945773bdae91240` |
| `src/features/gateway-provider/__tests__/native/GetTokConnectionController.test.ts` | `a279b75236e0b32b5e7ef746f7583c8ed167ff080df9386ec7b2f16b251163fd` |
| `src/features/gateway-provider/__tests__/native/fixtures.ts` | `ed3f566c7ac3866533e8ae642d6126882f7ee8267be281dc4310900dff90c49d` |
| `src/features/gateway-provider/renderer/hooks/__tests__/useGetTokConnection.test.tsx` | `3de8f1a23f1e9cddb65da2a7118e5fe91a23e7aa86bf8f8f2ba01ee5a0cec068` |
