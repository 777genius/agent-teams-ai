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

| Invariant                                           | Source observation                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed native resource and one authorization attempt | Main composition owns the origin; saved custody is rejected for another or unknown origin. The controller coalesces initiation, generates state and S256 verifier, binds an IPv4 loopback listener before opening the system browser and cancels attempts on owner-window loss.                      |
| Exact callback correlation                          | The listener checks method, host, path/origin, one exact state, issuer, one code and no code/error mixture. It consumes one response and rejects canceled attempts.                                                                                                                                  |
| Main-only custody                                   | The native grant and managed inference secrets use a separate instance of the existing secure API-key owner with secure-backend enforcement. Preload exposes sanitized status and commands, without a token-read command. Nonsecret JSON retains mutation and cleanup receipts.                      |
| Late/cross-account results cannot select authority  | Generation checks prevent late authorization or recipient results from selecting another account. Account switching retains old grant revocation obligations. Binding launch validation requires the currently selected matching account/grant; the native server remains authoritative per request. |
| Recipient lost-response recovery                    | Exact binding, operation and revision are written before ensure/revoke. Repeated operations reuse their original identities. Main validates model/runtime/group and same-origin endpoint before passing the credential to the existing gateway owner.                                                |
| Per-recipient runtime ownership                     | Existing gateway fingerprints and usage sources remain per lead/teammate. OpenCode remains the execution runtime; a managed binding refuses another runtime/model, and an unbound participant cannot silently reuse an old private model route.                                                      |
| Historical funding is observed and immutable        | New gateway sources, launch snapshots, events and runs retain gettok/other provenance. Repository merges refuse contradictory known provenance, preserve known provenance across an update without it, and leave legacy unknown classification in Other.                                             |
| Usage filters are presentation only                 | Source filtering reaches snapshot projection with the complete ledger; it is not a budget setting, importer selector or current allowance query. Runless gateway aggregates are filtered by retained provenance.                                                                                     |
| Cumulative corrections replace the same bucket      | Gateway source/day/model determines event identity. Native retained history revisits one old day per source/refresh; 3→5 is a replacement. Omitted native model rows retain prior data as incomplete rather than inventing zero.                                                                     |
| Current allowance stays separate from history       | Subscription status is a separate native read model with exact named paid-period bounds. The ring uses one matching paid window and decimal arithmetic; daily/weekly restrictions stay separate. Stale/partial status is identified, subject to R9-01 above.                                         |
| Normal failures preserve custody                    | Failed revoke retains the same retry obligation; missing analytics throws into degraded source state. Missing or altered managed credentials block launch. Existing gateway runtime/draft/history owners remain in use.                                                                              |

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

| Rechecked file                                                                        | SHA-256                                                            |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/features/gateway-provider/main/application/GetTokConnectionController.ts`        | `52482c05642e27a9cad21b5280c2a5480f33ec0197931333850ee0d994aa6ba7` |
| `src/features/gateway-provider/renderer/hooks/useGetTokConnection.ts`                 | `6fd7e97f35131c5872fc083367c899fb25a44c75d3c43cabc945773bdae91240` |
| `src/features/gateway-provider/__tests__/native/GetTokConnectionController.test.ts`   | `a279b75236e0b32b5e7ef746f7583c8ed167ff080df9386ec7b2f16b251163fd` |
| `src/features/gateway-provider/__tests__/native/fixtures.ts`                          | `ed3f566c7ac3866533e8ae642d6126882f7ee8267be281dc4310900dff90c49d` |
| `src/features/gateway-provider/renderer/hooks/__tests__/useGetTokConnection.test.tsx` | `3de8f1a23f1e9cddb65da2a7118e5fe91a23e7aa86bf8f8f2ba01ee5a0cec068` |

## PR1362 inline review follow-up on cc9f9dc

The following automated inline claims were checked against Desktop
`cc9f9dcf8236cf2c0e162128bd7ca4bbcb1d1313` before correction. They were treated
as review leads, not as proof. The Desktop owner authored the UI corrections
and nearest regressions; the root reviewer separately inspected the UI diff.
The root also independently read the authentication and recipient/store
production and regression files. The Desktop owner separately reread the
recipient/store correction. Those reviews do not replace the joined runtime.

### Picker, selection and runtime preparation

| Inline finding | Confirmed correction                                                                                                                                                                             | Nearest executable regression                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `4814864954`   | GetTok remains inspectable, but choosing/enrolling requires the actual multi-model setting and OpenCode eligibility.                                                                             | `TeamModelSelectorDisabledState.test.ts`: both multi-model-disabled and provider-disabled models are disabled and dispatch neither enrollment nor selection. The picker hook independently rejects unavailable runtime choices.                                                            |
| `4814919964`   | The Create lead commits provider, model and version-1 draft intent as one selection. The existing model/provider owners share one local transaction and retain their ordinary/default semantics. | `LaunchTeamDialog.test.ts`: mounted real Create dialogs select from Anthropic and from OpenCode, make one complete version-1 write, remount with the same pair, then submit that pair to the existing config owner. `LeadModelRow.test.tsx` proves the atomic callback reaches that owner. |
| `4814983255`   | Pending or failed binding reads cannot authorize an ordinary or GetTok mutation. Inspection remains available; Refresh retries the existing binding read as well as connection status.           | `useGetTokModelPicker.test.tsx`: pending/error cases perform no ensure, detach or selection before read recovery; after recovery the ordinary selection detaches the exact managed receipt first.                                                                                          |
| `4814983258`   | A missing lead model can inherit the raw model from a teammate, never the teammate's private gateway route. Each participant retains its own credential route.                                   | `TeamProvisioningOpenCodeRuntimeAdapterPreparation.test.ts`: both ordinary and independently managed leads receive the raw inherited model for resolution, the metered teammate retains its route, and a blank ordinary teammate receives only the raw model. Inputs remain unchanged.     |
| `4814983261`   | The readiness panel's Use OpenCode action goes through the same managed-source transition; runtime Retry remains an independent diagnostic action.                                               | `TeamModelSelectorDisabledState.test.ts`: after readiness recovers, the managed case must unbind the exact receipt and refresh before invoking the ordinary provider callback.                                                                                                             |
| `4814983266`   | The existing member provider update accepts the selected model in the same array replacement, so a second captured-array write cannot restore the old provider.                                  | `MembersEditorSection.test.tsx`: native selection from Anthropic and OpenCode emits one complete pair, keeps another member unchanged and preserves/resets Fast mode under the existing provider rules.                                                                                    |
| `4815147563`   | An authoritative managed lead model is validated against its exact binding rather than the unrelated ordinary model catalog. A different provider or model still blocks.                         | `memberModelScope.test.ts`: the same native-only model is rejected without authority, accepted with the matching managed receipt, and rejected for mismatched provider/model.                                                                                                              |
| `4815163565`   | Purchased MaxAccepted is documented as two outstanding admissions per payer, shared across its keys and workers. USD132 is outstanding exposure, not a two-request lifetime limit.               | Documentation checked against the native paid-terms owner. The allowance, observed token limits and joined exhaustion sequence are unchanged.                                                                                                                                              |

The root review identified a further in-flight form race: a successful ensure
could finish after OpenCode or multi-model eligibility changed. Completion now
reads the current picker inputs. A lost eligibility result cannot invoke the
captured selection callback; it detaches only the exact returned receipt and
refreshes the binding owner. Deferred mounted tests change the rendered
predicate while either ensure or binding refresh is unresolved. They require
no selection, exact receipt cleanup and a usable cancellation explanation.

The source-size guard initially rejected the added lead callbacks and unrelated
formatter expansion in LaunchTeamDialog. The correction consolidates the
existing selection setters and member provider update, and places shared
schedule edit marking in its existing schedule owner. It removes only the
temporary partial-format workaround. The existing launch helper now also owns
the pure runtime-change warning presentation, leaving room for full-file
formatting under the frozen Launch cap. No cap, exclusion or gate was weakened.

### Authentication, recipient and store review

| Inline finding             | Correction and nearest evidence                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `4814983231`               | Cancellation while the authorization receipt is waiting cannot select a grant. Once the owner has claimed commit, cancellation is explicitly rejected rather than reported as a successful cancellation. Deferred regression cases cover both sides. |
| `4814983233`               | Durable reauthentication state survives cancel and decline; it cannot be restored as an ordinary usable grant. Restart/recovery regressions cover the saved state.                                                                                   |
| `4814983252`               | An unrelated status refresh does not release the renderer's authorization owner. Composition lifetime tests retain owner cancellation for actual window loss.                                                                                        |
| `4814983239`               | The returned subscription must equal the requested subscription before credentials reach the binding owner. The pending operation remains retryable under the same identity.                                                                         |
| `4814983247`, `4814983249` | A failed old-grant or receipt cleanup does not starve independent later receipts. Live/bound recipients remain protected; failed revokes retain their original retry operation.                                                                      |
| `4814983250`               | Lost-create recovery fences the exact operation and phase. A completed disconnect or replacement operation cannot be regressed into revoking/bound state by the old completion.                                                                      |
| `4814983253`               | Nonsecret receipt writes require file and parent-directory synchronization. Real injected EIO at either boundary prevents remote disconnect and preserves secure custody for retry.                                                                  |

The authentication owner reported 23 passing focused cases and its native
TypeScript7 projection. The recipient/store owner reported 11 passing focused
cases and the same native projection. Their preceding regression cases failed
on the prior implementation. The earlier fast-lint process exit137 was a
resource failure and is not a lint pass.

### Verification scope

The UI owner's completed scoped runs covered the complete changed member,
lead-row, validation, runtime-preparation and mounted selector/dialog files.
An initial test preload fixture changed unrelated local-provider detection;
it was narrowed to the separately tested native-connection hook, and the full
99-case selector file then passed. No production behavior or test assertion was
weakened. The final selection consolidation and both in-flight eligibility regressions
passed in a 164-case rerun (121 dialog, 25 member, 10 picker, 8 schedule-owner
cases). Together with the unchanged successful 18 lead-row, 10 model-scope,
5 runtime-preparation and 99 selector cases, the UI scope has 296 passing
cases across eight files. These are scoped runs, not the complete repository
suite. The source-size guard passed without changing its policy: Create3103,
Launch3237 and Members791 physical lines; respective existing limits are
3109, 3238 and 800.

The retained local dependencies print a patchedDependencies synchronization
warning. These runs do not establish a clean installation. Exact cc9f9dc
already passed the clean frozen Desktop install, full unchanged
`typecheck:workspace` and build in GetTok native run47610251882/job145958040608.
The new combined Desktop head still requires its canonical gates and a new
exact-pair joined run. Its own mandatory Desktop workflow remains a separate
requirement; a queued workflow is not a pass. Genuine keychain restart,
real OpenCode lead/teammate dispatch and paid exhaustion remain joined-runtime
requirements.

### Additional non-inline UI review claims

Review `6208216409` also contained eighteen non-inline comments. These were
triaged separately from the twenty-three inline IDs above. The Desktop owner
confirmed four UI defects in the frozen source and corrected them in the
existing component owners:

| Claim                                                                 | Correction and nearest regression                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A participant's failed operation could appear on the next participant | The picker error path checks the captured participant context. Deferred mounted cases preserve a current participant's failure and discard the same failure after switching targets.                                                                                                                   |
| The edited lead lacked its GetTok label                               | The row uses the original participant identity for the binding label while retaining the visible name. The mounted row presents `lead`, looks up `team-lead`, and includes GetTok in both visible and accessible model labels.                                                                         |
| Successful allowance changes were not announced                       | The stable subscription detail block is polite and atomic; actions remain outside it. A mounted update changes the paid remainder from USD7 to USD5 in that same region without invoking an action.                                                                                                    |
| Usage source controls ignored the selected language                   | Four keys in the existing dashboard namespace cover the accessible name, All, Other and the retained-history explanation. Every configured locale receives them. A real mounted en-to-ru change verifies translated labels and explanation, while the control values stay `all`, `gettok` and `other`. |

The option-key claim was not reproduced with the current native catalog owner,
which returns one selected subscription. Including `subscriptionId` in the
existing key prevents a collision permitted by the public catalog contract;
this is recorded as a contract correction, not as an observed runtime failure.

All four affected test files passed together: 44 cases, zero skipped, including
the five new regression cases. Scoped formatting and the unchanged source-size
guard passed before the launch presentation extraction. The normal `i18n:types`
command regenerated the existing declaration artifact. Its small additional
ordering and text-literal changes reflect the current English catalog;
generated declarations were not edited by hand.

There are thirty configured locales in this source tree. The normal
`i18n:validate` entrypoint could not start its tsx IPC socket in this environment
(`EPERM`). Running the unchanged validator through Node's tsx import produced
6161 catalog-completeness errors. An independent replay of that same canonical
validation function over Git HEAD and the working catalogs proved the exact
same 6161-issue set, with zero new issues and none for the four source-filter
keys. The unrelated baseline catalogs were not changed to mask this result;
the full localization gate is not reported as passing.

### Remaining non-inline claims: review6208216409

These thirteen claims were checked against Desktop
`cc9f9dcf8236cf2c0e162128bd7ca4bbcb1d1313`. The root independently reviewed
the authentication and payments reviewers' corrections and regressions.
The Desktop reviewer also reviewed Usage; the authentication reviewer also
reviewed lead resolution. All confirmed defects below are corrected in source;
the final published combination still needs canonical CI and joined runtime.

| Claim                                                        | Correction and nearest evidence                                                                                                                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in attached document ownership after restore            | Attach before awaiting restore and check afterward. A delayed-restore reload starts neither authorization nor browser.                                                                               |
| Recipient ownership began after restore                      | Put the wait inside the existing draft owner. The real composition test retires the original document's work and preserves its successor.                                                            |
| Status generation changed during the final store read        | Check generation after the await. A deferred full refresh cannot replace a new authorizing state with the previous account's connected state.                                                        |
| Restore failure reset snapshot sequence                      | Advance the existing stream. The startup regression observes a strictly newer unavailable snapshot after connected.                                                                                  |
| Initial IPC failure indefinitely disabled sign-in            | The unavailable card offers manual Refresh, which rereads the authoritative snapshot. A mounted failure recovers without a later push or remount.                                                    |
| Account-switch test observed an intermediate snapshot        | Wait for the terminal cleanup message before changing revoke behavior or checking its receipt.                                                                                                       |
| Another day's successful repair hid missing history          | Pin the existing persisted repair cursor until that day is complete. A real JSON-ledger restart retains USD3 and lastSuccessfulAt, accepts the same bucket's USD5 correction, then resumes rotation. |
| Invalid source filter returned HTTP200 and false zero totals | Throw the existing SnapshotFilterValidationError. Real HTTP composition rejects invalid, empty, uppercase and repeated values with400; valid filters retain their totals.                            |
| Ordinary lead depended on an unrelated gateway key           | Resolve managed-only before reading credentials, through the existing owner, exactly once. Real feature/main-adapter tests retain ordinary member, missing managed key and stale-route refusals.     |
| Whitespace catalog ID bound but could not launch             | Not reproduced: GetTok NativePaidTerms.Validate rejects TrimSpace mismatch, and nativeClientResources.Models validates before publishing IDs. Exact native IDs remain unchanged.                     |
| Runtime evidence accepted a quoted error token               | Require the complete trimmed assistant output; preserve output-kind validation. The regression excludes both quoted errors and thinking previews.                                                    |
| Paid-period evidence accepted numeric substrings             | Compare the complete named paid-period line and card detail values with literal unit boundaries. Displayed13 cannot qualify native3.                                                                 |
| Shared-status evidence mixed publications                    | Resample the native snapshot and both surfaces inside one bounded convergence wait. The regression changes publication between reads.                                                                |

Five new authentication regressions first failed; all31 cases across controller,
real composition and mounted snapshot files then passed. Both Usage regressions
first failed, then all24 cases in the complete importer and HTTP files passed.
The lead baseline failed ordinary-key and double-lookup checks, while missing
managed-key refusal already passed; all37 cases across its three owner files
then passed. These retained local dependencies print a metadata warning; no
clean-install or full-repository pass is inferred from these scoped runs.

The root authored the three evidence corrections, independently accepted by
the authentication reviewer. All three new regressions failed before correction.
The combined Node evidence scope then passed nine tests with zero skips,
including actual HTTP tool identity, distinct held-request cancellation,
surviving process-group cleanup, bounded polling and private-input protection.
These are evidence-owner tests, not actual Electron/OpenCode qualification.

### Actual joined follow-up and remaining gates

GetTok run47615483163/job145974534713 pinned this Desktop base exactly. Clean
installation, unchanged full workspace TypeScript7 and build passed. The real
browser confirmed checkout HTTP200 and Active; native SQL found the paid-cycle
grant and captured the original payment identity. The Desktop harness then
exited1 before a secure-storage receipt was retained. Actual Electron readiness,
sign-in, inference and exhaustion remain unqualified. Artifact SHA256:
`72e5de44a9b18a5b2a03a67241174a3b8f25683d0bccda5f338365153fe6fec0`.

Startup evidence now records literal stages, bounded exit values, fixed failure
classes and boolean markers in JSON. It emits no raw child output, error text,
private input or callback URL. A sentinel regression checks every diagnostic
input and a finite public result. This improves the next witness; it does not
claim the startup cause is fixed.

The exact-base Notification Channels job145957268156 found one native fixture
formatting failure. Canonical formatting corrected only its wrapping. Combined
local runtime-artifact, source-size and provisioning guards passed. A full
workspace typecheck ended with resource exit137 and is not a pass. The genuine
focused UI projection passed with canonical renderer/localization declarations;
its one incomplete Set type was corrected without changing test behavior.
Final combined formatting, strict types, canonical CI and joined results must
be recorded against the published revisions. These reviews are not GitHub approval.

### Frozen pre-publication verification

The final combined source passed canonical Prettier on all 117 production-source
paths changed by the complete PR, and on the changed evidence scripts and review
documents. The two actual Node evidence files passed all nine cases without
skips after the startup classifiers were frozen. The unchanged runtime-artifact,
source-size and provisioning-architecture guards passed. Fast ESLint checked
all 58 changed TypeScript/JavaScript paths: zero errors and 37 warnings, with no
rule changes. The final mounted UI run passed all 165 cases without skips.
These scoped results do not replace the mandatory full repository qualification
or the actual joined run on the next published source.

The final genuine TS7 projections also passed with zero diagnostics for the
10 changed ordinary-lead/main and Usage files and for the complete changed
Desktop evidence import graph. Both inherit their canonical compiler options
and declarations. The broader workspace attempt remains recorded as exit137;
the final unchanged CI command must still pass on the published commit.

## Follow-up on a091: late review, startup and actual client boundary

This section supersedes the repair-cursor and pending-startup statements above
for the next publication. The source bases are Desktop
`a09180a52f0528c903958dda26a59c0884558879` and GetTok
`328b1e65fbfbe7a696e759810a2b16621f191b8c`. Each claim was checked against
its owner before correction. Final commits and exact-head CI results belong
to the existing implementation PRs; pending execution is not a pass.

| Comment    | Confirmed defect                                                                                           | Existing-owner correction and regression boundary                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4815602231 | Correct allowance amounts with a stale paid-until date passed the witness.                                 | Format native endsAt in the actual renderer locale/timezone; compare complete card/indicator lines and focused tooltip. Independent stale dates on both surfaces fail.                        |
| 4815602233 | Former-account cleanup retained the completed commit guard and blocked Disconnect of the selected account. | Release completed selection before remote cleanup. The regression withdraws B while A revoke waits.                                                                                           |
| 4815602234 | Repeated Cancel invalidated its own restoration and left authorizing visible.                              | Share restoration while advancing its cancellation generation fence.                                                                                                                          |
| 4815602236 | Actual receipt capture overtook rotation and later exposed obsolete refresh uncertainty.                   | Serialize read capture with writes; the held-capture baseline failed its exact ordering assertion.                                                                                            |
| 4815602239 | A visible rename after rejected directory sync could authorize remote revoke without durable custody.      | Strictly confirm visible state on a fresh owner and after failed persistence before exposing receipts; real fsync failures cover both paths.                                                  |
| 4815602242 | Failed pre-exchange persistence left an exchanging receipt and blocked retry until restart.                | Separate the live worker from its retained receipt; recover uncertainty after it settles without redispatching the original code.                                                             |
| 4815602243 | Late picker eligibility loss retired existing or saved funding.                                            | The draft owner discards only its exact still-provisional receipt. Existing, saved and replaced receipts stay protected.                                                                      |
| 4815602247 | A missing old Usage day starved a later USD3 to USD5 correction.                                           | Persist unresolved day/reason custody separately from bounded rotation; real JSON restarts retain degradation and lastSuccessfulAt until each day recovers, including explicit-zero recovery. |
| 4815602250 | Saved lead route A resolved source B with the same model.                                                  | Compare the normalized saved route with the canonical route of the one resolved source before runtime publication/configuration. A real feature/main-adapter baseline reproduced the defect.  |
| 4815602253 | Padded gateway routes escaped inheritance stripping.                                                       | Trim in the shared model owner; space/tab/newline cases retain only the raw model for ordinary teammates.                                                                                     |
| 4815602260 | Funding errors were hidden while the ordinary model pane was open.                                         | Common picker feedback includes Refresh participant funding; mounted pending/failed cases recover in the same pane.                                                                           |
| 4815602262 | A row locked during enrollment ignored selection but retained the new binding.                             | Pass and recheck live eligibility; retire only the exact provisional receipt. Mounted sync/runtime-resolution cases cover the transition.                                                     |

Root review found another deferred-removal race: discardBinding followed
synchronously by markSaved dispatched removal after ownership ended. The
baseline observed the unwanted unbind. The existing removal owner now rechecks
exact receipt ownership immediately before dispatch. No new cleanup service
or framework was added. Authentication is authored by gettok_n0, lead/Usage
by payments_n0, and UI by desktop_n0. Root reviewed all lanes; payment and
Desktop reviewers independently reviewed the other owners. These reviews are
not formal GitHub approvals.

### Actual startup observation and correction

GetTok [47619421754](https://github.com/get-tok/get-tok/actions/runs/47619421754)
pinned a091. Both embedded-route cases, clean frozen Desktop installation,
unchanged full workspace TS7 and build passed. Actual browser checkout POST200,
Active, native paid-grant SQL and original payment identity capture passed.
Desktop exited1 at package-manager startup before all Electron/CDP/keychain
markers. The bounded artifact SHA256 is
`ab6a78da602121772aa4f1981edce26b43de9303825ef193df57f9e23e4a377f`.

A pristine offline pnpm11.22.0 fixture independently reproduced
ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY when CI and PNPM_HOME were dropped.
Both inherited values preserved the installed graph unchanged; PNPM_HOME alone
caused implicit reinstall. This is a matching reproduction, not recovered
raw CI child output. Both Go-to-Node and Node-to-Desktop boundaries preserve
inherited CI/PNPM_HOME without defaults or verification bypasses. Parent
HOME/XDG isolation and genuine keychain qualification remain intact.

### Installed public client witness and observed focused checks

The paired TestNativeInstalledClientGoBoundary executes the new
gettok-native-client-go.mts through installed @get-tok/native-client, actual
registered Go routes and PostgreSQL. It covers exact account9007199254740993,
capabilities/revision, absent subscription/windows/catalog, typed HTTP401,
pre-dispatch abort and a committed refresh response discarded after real
HTTP delivery. No automatic retry is allowed; SQL requires one grant at
revision2, one revocation proof, no recipients/subscriptions and wallet100.
This route-level case does not claim browser login or normal server startup.

After workspace recovery, all 13 Node evidence cases passed without skips and
the new installed-client entry passed a genuine strict TS7 projection. All 9
installed package files match unchanged archive
`bcd9ed64dcf793b66433d257726b5d07b1bc3f54f343cee477d167ea9efcff8b`.
The four UI files passed 168 cases without skips; their canonical formatting,
genuine strict TS7 projection and unchanged source-size guard also passed.
Retained local dependencies provide preflight evidence; the next published
revision still requires a clean installation and full repository qualification.

Independent payment review found a second live-worker ordering defect after the
first authentication correction: a canceled exchange could persist unknown, let
a successor browser start, then publish its old recovery state over authorizing.
The held real-read regression first failed because that successor was admitted.
The existing controller now fences a live enrollment worker after every current
read, including an unknown receipt, and retains its in-mutation fence. Only after
that worker settles can a fresh recovery proceed. The final three authentication,
store and real-composition files passed 38 cases with zero skips. The five
lead/Usage/JSON-ledger files passed 73 cases with zero skips. Scoped canonical
formatting passed for both lanes. Their final combined strict TS7 projection
passed with the canonical compiler options and actual installed React ambient
declarations. The complete changed evidence import graph also passed strict TS7.

### Final source verification before publication

| Check                                                      | Observed result                                                                                     |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Authentication, durable store and real runtime composition | 38 passed, zero skips.                                                                              |
| Lead, Usage and real JSON ledger                           | 73 passed, zero skips.                                                                              |
| Four UI and draft-ownership test files                     | 168 passed, zero skips.                                                                             |
| Public feature boundary correction in MemberDraftRow       | All 32 affected cases passed again; the other 136 cases retain the preceding result.                |
| Node evidence                                              | 13 passed, zero skips.                                                                              |
| Strict TS7 projections                                     | Main/authentication/Usage, final UI and complete changed evidence graph passed without diagnostics. |
| Canonical formatting                                       | Each changed source lane and this record passed.                                                    |
| Fast ESLint on all 28 changed TypeScript/JavaScript paths  | Zero errors, 14 warnings; existing rules unchanged.                                                 |
| Runtime-artifact and provisioning-architecture guards      | Passed on the final combined source.                                                                |
| Source-size guard                                          | Passed with the existing frozen caps.                                                               |

The public-boundary correction uses the existing useGetTokModelPicker and
useGatewayMemberBindings exports in the mounted test. Its actual draft owner
still verifies both late-lock cleanup scenarios. The final strict UI projection
passed again after this correction. Earlier resource exits and lint failures
remain historical failures; these scoped checks do not qualify actual startup,
Electron/OpenCode inference or the required final-commit CI.

## Saved lead relaunch follow-up on c532

Review comment4815903696 on
`c53245f26eca293099b17e4a7270c327b8cca5ca` identified a saved-team relaunch
failure. Actual OpenCode preparation persists the canonical gateway model route,
and launch prefill retains that route. Renderer validation compared it only with
the raw GetTok model ID, so an unchanged valid lead could not launch again.

| Boundary                    | Correction and verification                                                                                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing main binding owner | Bind and list responses project an optional managedModelRoute through the same canonical route builder used by actual preparation. Source team, member, usage reference and model remain authoritative; the DTO contains no credential. |
| Existing dialog scope       | One current GetTok lead binding supplies both the raw model and exact route. The stored managed/domain shape stays unchanged.                                                                                                           |
| Launch validation           | OpenCode accepts the current raw model or exact projected route. Another source, another model, an empty selection, another runtime or a missing route projection cannot satisfy the saved-route case.                                  |
| Main authority              | Existing validation and stale-route refusal remain before runtime artifact publication or connector configuration.                                                                                                                      |

Both selected regression cases failed on the published baseline. All 26 cases
in the three complete nearest test files then passed with zero skips, including
real feature-to-runtime replacement, bind/list consistency, stale-source refusal,
ordinary service compatibility and saved-prefill validation. The six-file change
passed canonical Prettier, a genuine strict TypeScript7 projection without
diagnostics, unchanged fast ESLint without diagnostics, the existing source-size
guard and diff checks. These checks use retained local dependencies.

Root and the independent payment reviewer accepted the final formatted source.
No new service, IPC endpoint, SDK or renderer copy of the hashing algorithm was
added. Mandatory qualification and the complete joined journey must still pass
on the next published pair; the preceding c532 run cannot qualify this change.

### Actual e087/c532 execution and first draft launch

GetTok [47628464806](https://github.com/get-tok/get-tok/actions/runs/47628464806)
ran against Desktop c532. The source and installed Payments SDK recovery cases,
native-client archive comparison, embedded payment routes, clean Desktop
installation, unchanged full workspace TS7 and build passed. The installed
public-client Go boundary passed in 10.54s. This A18 result used the preceding
Docker-backed fixture selection; the next GetTok change selects the authorized
launcher database before opening the same disposable PostgreSQL owner.

The actual joined process reached ready Desktop/main/preload/renderer and CDP,
genuine gnome_libsecret storage, browser PKCE authorization, an active native
paid grant, the shared status UI and distinct managed lead/teammate recipients.
The completed mixed-provider picker segment also proved same-runtime detach.
The bounded artifact is 15979406408, SHA256
`76e8c97b05b089ecc5bcddf43d32a854ebd0078641b116b14fab8d0455c3a79d`.
The scenario then failed before any team runtime was provisioned; inference,
Usage progression, process restart, exhaustion and final financial SQL were not
reached. The parent Go case failed, so this is not a joined pass.

Source inspection established that the harness saved a config-only draft and
requested bootstrapOnly on its first launch, reaching the existing owner's
“Finish team setup first” refusal before creating a run. The private exception
was not retained in the bounded artifact. The harness now requires an empty saved work prompt and
uses ordinary launch once, letting the existing owner materialize the draft.
Both later launches retain bootstrapOnly. Separate finite request/acceptance
receipts and stage names identify this boundary without exposing private inputs
or weakening the production draft guard.

All 53 existing HTTP team-route cases passed without skips, including ordinary
draft materialization and bootstrap-only refusal. The changed evidence import
graph passed genuine strict TS7, and both scripts passed canonical formatting,
fast ESLint without diagnostics and diff checks. These checks confirm the
existing contract and harness source; actual corrected runtime execution still
requires the next complete joined run. Independent GetTok and payment reviewers
accepted the final source hashes against the actual launch owner.

All eight normal GetTok CI jobs passed on e087 in
[47628464913](https://github.com/get-tok/get-tok/actions/runs/47628464913),
including unfiltered PostgreSQL integration and migration suites. The exact
source tree also passed fork inventory, Security, Protocol Lab and Shared
Identity. Desktop Full qualification and selected packaged jobs remained queued
at this review, which is neither a pass nor a waived requirement.

New c532 review6209581250 comments concerning authentication cleanup, draft
ownership and infrequent historical Usage repair are undergoing independent
validation and correction. This runtime follow-up does not claim their closure
or final acceptance of the implementation.

## Authentication, draft custody and moving Usage follow-up

Review 6209581250 on c532 supplied eight inline comments containing nine
distinct claims. Each was checked against the actual owner and its ordering
contracts. The following corrections use existing owners and public feature
boundaries; no additional service, IPC endpoint, SDK change or weaker guard was
introduced.

| Comment                 | Confirmed boundary and correction                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4815955525, withdrawal  | A queued withdrawal could use an obsolete grant receipt, and a same-grant exchange could become selected while revocation was already dispatched. The existing selection queue rereads the receipt; a per-grant fence spans remote revocation and uncertainty. A same-grant exchange retains custody without selecting a revoking grant; unrelated grants remain selectable.         |
| 4815955525, publication | Post-custody cleanup failure could republish the preceding sign-in state over a successor's authorizing view. Publication separates pre-commit recovery from post-custody cleanup and rechecks current ownership after a recovery read.                                                                                                                                              |
| 4815955529              | Cancel could leave authorizing visible when durable confirmation failed. The existing owner now exposes recoverable unavailability while retaining the storage error and durability guard. Unconfirmed remote revocation is not dispatched.                                                                                                                                          |
| 4815955533              | A fresh JSON owner rewrote its earlier read while confirming durability and could overwrite another owner's newer state. Confirmation now syncs the existing file and directory without rewriting it. Missing installation identity uses the existing exclusive atomic-create primitive and reads back the winner. This does not claim general cross-process mutation serialization. |
| 4815955540              | Saved funding was identified by member name, allowing a replacement source to inherit saved status. The existing draft tracks the saved source identity; same-source timestamp renewal retains saved status, while a replacement remains provisional.                                                                                                                                |
| 4815955552              | Successful ordinary detach left the former managed source in the saved baseline. Exact detach completion updates that baseline before any later enrollment.                                                                                                                                                                                                                          |
| 4815955548              | A failed provisional cleanup could be forgotten or hidden after a successful query/remount. The draft retains the exact cleanup obligation and error, Refresh retries it, and the current mounted observer receives pending/error/revision updates. Query success alone cannot discharge cleanup.                                                                                    |
| 4815955538              | The literal claimed backend removal-after-save ordering was not reproduced: both operations use the same team identity/configuration lock. A related real renderer remove/re-add path could submit stale funding before cleanup settled. The existing binding operation now refuses that save, and the dialogs stay pending through cleanup and a fresh binding query.               |
| 4815955558              | A historical Usage cursor chasing a moving UTC endpoint could never wrap at infrequent refresh cadence. The existing importer persists one fixed sweep endpoint, renews it only on wrap, and still issues at most one historical request per refresh. Real JSON restart cases cover daily and every-third-day refreshes.                                                             |

The authentication regressions first produced six clean assertion failures on
unchanged production source. The final three complete authentication, JSON
store and real-composition files passed 44 cases with zero skips. Draft/picker
regressions first produced seven invariant failures; the final five complete
files, including actual MemberDraftRow behavior, passed 95 cases with zero skips.
Two real JSON Usage cadence regressions first retained 3 instead of the required 5;
the final importer and JSON-repository files passed 43 cases with zero skips.
Omitted Usage is still not inferred to be zero, and exact event/source identity,
retained history, unresolved reasons and freshness remain preserved.

All fourteen changed files passed canonical formatting, genuine focused strict
TypeScript 7 checks and the existing fast ESLint configuration. Authentication
retained one existing warning and draft/picker retained three; Usage had no
diagnostics. The unchanged source-size guard and diff checks passed. Root
recomputed all fourteen final source hashes; the other owner reviewers checked
the final source and observed test receipts. These are independent source
reviews and retained-dependency preflights, not formal GitHub approvals or a
clean final-head qualification.

### Actual 6f57/446d execution

GetTok [47631235197](https://github.com/get-tok/get-tok/actions/runs/47631235197)
pinned Desktop `446d58154653b961eb4035f5f7d6de842b48ed18`. All 23 preceding
steps passed, including source and installed Payments SDK recovery, native-client
archive comparison, both embedded-route cases, clean frozen Desktop installation,
the unchanged full workspace TS7 check and the build. A18 passed in 1.39 s using
the documented launcher's authorized PostgreSQL selection. Its prior Docker
selection is no longer needed by that actual path.

The saved-draft first launch was accepted, proving the preceding first-launch
contract correction executed. Actual Desktop/keychain/browser/shared-status and
the mixed-provider picker segment completed. The primary OpenCode readiness
bridge then rejected its selectedModel as not provider-qualified; the launch
rolled back without a usable lead. Secondary bootstrap proofs do not establish
primary readiness or a successful paid inference. The parent Go journey failed
in 363.98 s. The 20-entry artifact 15980592318 has SHA256
`cefa84b2fea70712a47dfa9d1b56282d55e955828f6016164d49e93033f6299c`;
the retained runtime-progress record has SHA256
`b94aad02f642acdf5103403e32e6ed5f853fe721c078e648e6e8a6c48b1f9c5b`.
Tools, cancellation, cumulative Usage, Desktop restart, exhaustion and final
financial SQL were not reached. There is no joined pass for this pair.

All eight normal GetTok jobs passed in
[47631235225](https://github.com/get-tok/get-tok/actions/runs/47631235225).
The tested merge fcdf0315cbad97b7469abf90e8dd6e09d592f2b5 has the same
tree 755bedd94c0a3a95691f3c156584e24ec38842c6 as published 6f57. Unfiltered,
uncached integration passed for app 503.773 s, identity/postgres 263.423 s and
tests/integration/migrations 74.319 s, including the ordinary mandatory witnesses. Fork inventory,
Security, Protocol Lab and Shared Identity also passed. Desktop Full
qualification and selected packaged jobs remained queued at the latest review.
The next corrected pair still requires the complete actual joined journey and
all mandatory final-head repository checks.

### Saved draft recovery and primary diagnostics

Independent investigation found a separate saved-draft recovery defect. The
ordinary config-only save writes team metadata and teammate rows, while its
implicit team-lead has neither a member row nor a runtime config yet. Destructive
gateway recovery therefore mistook that committed lead for an abandoned draft
after document closure or a fresh service startup. The existing roster reader
now recognizes the implicit lead only when valid member metadata exists, runtime
config is absent, no lead tombstone exists, and the existing TeamMetaStore
confirms a readable, non-trashed definition. Its canonical metadataFileExists and
strict getMeta methods distinguish missing data from unreadable data; uncertain
custody remains pending.

The regression saves through actual createDraftTeamConfig and real metadata
stores without inventing a lead row or launch history. Four baseline cases
failed: document-close and restart lost the saved lead, and two damaged metadata
cases deleted uncertain custody. Five negative cases already passed. The final
two complete recovery and IPC files passed 29 cases with zero skips. Both paths
passed canonical formatting, genuine strict TS7 without diagnostics, fast ESLint
without diagnostics and diff checks. Root and the Desktop reviewer independently
accepted the final two hashes. This fixes owner-close/restart; same-document
navigation does not trigger main recovery, so this is not established as the
cause of the first-launch failure above.

Temporary diagnostics on unchanged production source exercised both the actual
composed preparation and the complete createTeam, persistence and aggregate path.
For an extant managed binding, the primary adapter input contained the exact
qualified lead route. The runtime boundary was intercepted after capture; this
does not claim actual CLI success. The original owner test file was restored.
The existing joined harness now rereads actual bindings after save and records
finite binding-identity/model comparisons before and after launch acceptance.
It requires the exact selected lead/member sources and the persisted qualified
lead route, while preserving original launch inputs, readiness and financial
assertions. The actual first-launch cause remains unresolved until the next
published-pair execution supplies this evidence.

## Per-project execution and native participant model follow-up

The preceding temporary primary diagnostics used shared history. The actual
Create form defaults to per-project history, where the existing context owner
materializes a separate execution team. Gateway bindings and cumulative native
Usage belong to the authored logical team. Exact-name gateway resolution
therefore missed both funded participants when preparing that physical copy.
The ordinary fixture default hid the teammate selection loss, while the lead's
raw model reached the strict provider-qualified readiness boundary. This is a
source-level explanation of the preceding failure; its private request bytes
were not retained.

A regression using real TeamDataService config-only creation,
TeamProjectContextRegistry and TeamProjectContextDraftMaterializer reproduced
three failures on unchanged production: the lead route was absent, the metered
member retained an unqualified model, and the physical OpenCode session had no
funding-source snapshot. Seven other cases passed. The app-shell gateway owner
now resolves an execution alias only through the existing profile-owned context
registry and rechecks its current materialized ownership. Resolved credentials,
provider artifact route and source remain those of the logical participant;
launch metadata keeps the physical team and actual session identity. No binding
or key is copied into the execution team.

A separate serializer regression reproduced two failures and 33 passing cases
on unchanged production: an explicitly selected raw GetTok model was discarded
by generic provider inference. The existing member serializer and its four
Create/Launch/Add/Edit callers now preserve that model only for the current
same-team, same-member GetTok receipt with the matching explicit OpenCode runtime
and model. Ordinary, inherited, pending, failed and foreign selections retain
their existing validation.

The preceding harness's canonical-route assertion on the logical definition
after launch acceptance was invalid in per-project mode. The corrected harness
keeps the original real readiness check, resolves the verified ready execution
team through getProjectContextView, and checks each funded participant's current
qualified runtime model and materialized session through getTeamAgentRuntime.
The snapshot must identify the exact physical team and accepted parent run.
Saved member models preserve authored intent; an existing-team relaunch can also
restore the authored lead model, so neither saved metadata field is used as a
runtime route witness. Actual send, response, cancellation/refusal and session observations use
that execution identity; funding, logical stop and retained native buckets keep
the authored team's identity. Relaunch must return the same owned context.
Saved teammate model/runtime observations also make the serialization loss
explicit before launch.

Per-project Usage requires a logical aggregate scope: selecting only the
physical team hides its source-owned paid bucket, while selecting only the
logical team hides runtime sessions. The existing analytics owner expands a
logical filter with registry-proven execution aliases from retained history;
the team's Usage action selects that logical scope. The original source/model/day
bucket is included once, with physical runs preserved and All/GetTok/Other
partitioning unchanged. Costs are not assigned to a latest project or divided
without native evidence. Verification and actual published-pair execution are
recorded below when complete.

### Actual 724e / f0ad joined observation

Native run [47635561437](https://github.com/get-tok/get-tok/actions/runs/47635561437)
tested Desktop `f0ad704356cd01d8c1e7e1cda96f87e8e440ddfc` against
GetTok `724e918879d1680cc6218ada69f05f24ec86ca2e`. All 23 preceding
steps passed, including clean frozen Desktop install, full unchanged workspace
TS7/build and the source/installed payment SDK recovery cases (four cases each,
zero skips). Within the journey step, A18 passed in 1.52 s and both embedded-route
cases passed before the parent journey.

The parent journey failed in 364.54 s. The actual saved and accepted-launch
receipts preserve the exact lead/member source and key identities. The logical
lead model still matches its raw selection and does not match its qualified
execution route. That invalid harness assertion failed before the readiness
poll, so this attempt provides no new primary-readiness observation. No runtime
progress, paid user turn, tool, cancellation, Usage, restart, exhaustion or final
financial SQL witness was emitted. The owned Desktop process group exited.
The corrected physical-context assertion above is justified by these actual
receipts; the complete journey must still pass after publication.

Artifact 15982008715 has 20 verified entries and ZIP SHA256
`128ddd80fa8b09a39466c47bab2c644169fc89cb9fc5c1d5a0a06faf91dff461`.
Its accepted-launch receipt SHA256 is
`b9df5fac91086b4e81c8051cd0e5656be16809d99be9ff384eaeed97b30adefc`;
its saved-binding receipt SHA256 is
`132f9012c7035e5084f2d4efa504d9fc9ab6b2a0a31c907d01a6473644960bd7`.
Source pins match this exact pair, runtime 0.0.161 and the unchanged native
client archive. This failed attempt is not counted as a joined pass.

### Focused verification of the per-project corrections

The final complete nearest-file runs passed 16 gateway launch-owner cases,
35 member serializer cases and 15 analytics-owner cases, all without skips.
Each new defect first failed on unchanged production source. The gateway owner
and analytics owner/test projections passed genuine strict native TS7 without
diagnostics. The six serializer/caller roots passed their genuine strict
projection; a later test-only cleanup replaced ten pre-existing any casts with
the actual input type and also passed a separate strict test projection.
No runtime fixture values or assertions changed in that type cleanup.

Canonical formatting, existing fast ESLint and unchanged file-size guards
passed for all three owner deltas. The serializer callers retain eight prior
hook warnings; TeamDetailView retains three. The latter action change was
format/lint/size checked and keeps the original line count; full workspace
type qualification remains a CI gate. A Usage test type import was reordered
after its successful test/type run; its production source stayed unchanged.
Root and independent reviewers checked these owner changes and exact final
source hashes. These checks use the retained local dependency tree and do not
claim clean installation, actual CLI execution or a complete joined pass.

Pre-publication review also rejected a proposed assertion that physical saved
member metadata must contain runtime routes. That existing persistence owner
preserves caller intent, and relaunch can restore the raw lead model as well.
The final harness reads current runtimeModel and materialized session identity
from the public runtime snapshot, requires the exact verified physical team
and accepted parent run, and retains subsequent real wire/auth/cost checks.
No persistence or readiness contract was changed to accommodate the harness.
The complete next published-pair journey and mandatory final-head CI remain
required; queued, skipped and failed results are not passes.

### Actual 0b21 / fa64 runtime-readiness observation

Native run [47639165435](https://github.com/get-tok/get-tok/actions/runs/47639165435)
tested Desktop `fa64ed31823438c266e5f19321131ad7623d8242` against
GetTok `0b21f05bac240c964508441c201ba5970a58a6ea`. All 23 preparation
steps passed, including the clean frozen Desktop installation, unchanged full
workspace TS7/build and native archive comparison. The real payment host's source
and installed-consumer suites each passed four cases without skips. Within the
journey step, A18 passed in 1.51 s and both embedded-route cases passed.

The saved receipts now preserve the metered member's selected model and explicit
OpenCode runtime as well as both original participant keys and source identities.
The first launch was accepted, but its actual readiness poll observed failure.
The primary reported `exception:live_config:Error` during post-probe authority
refresh, followed by 15000 ms `/session/status` timeouts in the primary, metered
and ordinary lanes. The exact runtime source identifies the first diagnostic as
a failed live-config read; a configuration-field mismatch has a different
rejection class. It does not establish that another participant changed the
selected model or credential. A successful current runtime-model/session witness
was not reached, and no cause is inferred merely from the absence of the older
provider-qualified-model error.

The parent journey failed in 243.29 s before the first explicit user turn.
Browser authorization/shared status and the mixed-provider selection/detach
receipts passed, and the owned Desktop process group exited. Paid lead/member
turns, tools, cancellation, Usage, restart, exhaustion and the final SQL witness
were not executed. Bootstrap inference is also unproven: the failed published
harness did not retain upstream call observations, and its prelaunch used=0
receipt cannot establish absence of requests.

Artifact 15983304938 has 21 verified entries and ZIP SHA256
`c08b7d1f8fd6757fc7d7216ab4eddeef79f078e1ac53d9d27de8e075821a0753`.
The actual runtime-progress receipt SHA256 is
`8f063f74027ca36ca1aab99b3980826fab66fa928f8dbdd18763f026d8890c9b`;
the saved participant receipt SHA256 is
`acebd72a4a963b8042277b030cf9265084232295bf12764241f7abf24c7f4e42`.
Source pins match this pair, runtime 0.0.161, OpenCode 1.19.5 and the unchanged
native client archive. The full job log SHA256 is
`dbb138fd78769452b07207717b3d0e8aecb2fcf5522d00c53f21f3398aa6f151`.

GetTok's separate normal CI 47639165397 passed all eight jobs on this head;
fork 47639165446, Security 47639165384, Protocol Lab 47639165415 and Shared
Identity 47639165361 also passed. Unfiltered uncached integration execution
passed internal/app in 235.719 s, identity/postgres in 112.789 s and the integration
migration package in 29.180 s. Its checked-out merge
`4285bc785732ca1bfa2127477c6d3bf6cf1e97e7` has exactly the published head's
tree `777d10af01ae1d1fd5afd04d4b09db448eda5951`. These results do not
qualify the failed joined runtime or Desktop's separately queued required gates.

The failure-observation correction retains the same public upstream call/event
metadata already used on success, with explicit before-cleanup and
after-upstream-close phases. No request body, header, prompt, tool result,
credential, raw configuration or process log is added. An empty call list means
no recorded valid supported POST reached the synthetic upstream; it is not proof
that no native admission or other HTTP attempt occurred. The existing 13
failure/privacy/evidence/cleanup cases and strict harness import graph passed,
as did formatting, fast lint and diff checks. Independent review accepted this
observability change; it does not fix or qualify runtime readiness.

### Separate engine and native-custody diagnostics

The isolated diagnostic with the exact OpenCode 1.19.5 binary completed in
8.747 s and observed the expected synthetic `PONG` after one upstream request.
After that turn and its abort cleanup, authenticated direct HTTP reads of health,
config, agents, MCP
and session status returned 200 in 2 to 9 ms. The process exited. This establishes
the engine's behavior in that isolated direct-HTTP run; it does not qualify the
native runtime transport or the joined Desktop scenario. The result SHA256 is
`b1b735275d909b7b6658769651db8628e3f91b8c96ad95f484ccaa05d6570590`.

The exact runtime 0.0.161 CLI was also invoked locally with its actual MCP source,
a fresh synthetic profile and required execution proof. It returned
`unknown_error/native_custody_protocol`, with launch denied, before publishing a
native host reference or reaching the upstream. The required native helper's
`AF_UNIX/SOCK_STREAM | SOCK_CLOEXEC` operation returns `EPERM` in this executor.
This platform restriction occurs before native measurement and does not explain
CI's later post-probe config/status failure. The local native result SHA256 is
`a2ea0f2e9a48218cbd4793407333b92c25280b9ec5d80229b7dbf1578321c38e`.
No runtime, custody, timeout or readiness rule was changed.

The updated failed-journey path records a bounded control-plane observation
before stopping Desktop. It reads only fixture-owned native references, checks their process
identities and sends unauthenticated loopback requests. The receipt contains
process-presence observations, endpoint names, statuses and timings. HTTP 401
means the listener and authentication middleware responded; it does not establish
a successful config read or native authority check. No private header or response
body is used as diagnostic evidence.

After the genuine journey step fails, CI invokes a separate diagnostic with
a fresh synthetic profile, the same verified runtime and engine binaries, and
the current actual MCP source. Required execution proof remains enabled. This
step preserves the original failed outcome and uploads only its sanitized JSON
receipt. Its result is separate from the financial scenario and cannot establish
paid-period, cancellation, Usage or final SQL success. The next published pair
still requires the complete joined journey and all mandatory repository gates.

The final failure/evidence suite passed all 15 cases with zero skips in 10.352 s
on the corrected helper. It exercises actual unauthenticated HTTP, private-header
and body exclusion, stale/foreign/invalid-owner refusal, the shared observation
deadline and the existing descendant-process cleanup. The helper also retains
observed process identities across receipt removal and keeps cleanup unconfirmed
when those identities were not captured or cannot be read. An expired observer
deadline prevents a later HTTP request after filesystem reads finish. Root and
independent review required these checks before publication.

The complete harness import graph passed genuine strict native TS7 after the
cleanup correction, and formatting, fast lint, file-size and diff checks passed.
These are checks against the retained local dependency tree. The fresh diagnostic
uses a separate direct synthetic provider with an 8192-token output limit; the
paid scenario retains its original GetTok route and purchased request profile.
Actual execution through native custody, the complete joined outcome and required
final-head CI remain pending the next published pair.

### Total completion bounds and native process observations

Native qualification run 47645878766 tested GetTok
`018fff761d1ed8dc9f4b6ffe0963498b3b9fee90` with Desktop
`5a586d7612e2d5f29b894179ea6e4fb118e082a4`. All preparation steps passed,
including the clean frozen Desktop install, strict workspace TS7 and build.
The joined journey failed after 240.60 s, before paid lead/member turns. The
installed-client boundary and both embedded callback cases passed separately.
The uploaded artifact 15987085671 has 24 entries and ZIP SHA256
`d98426317489aa7cc7bfcb3a9290f899c125f8751e4ce21d3129a7a733f40952`.
GetTok's separate normal CI 47645878736 passed all eight jobs. These results
do not qualify the joined journey or Desktop's still-pending required gates.

The primary trace reports that the request does not match the purchased text
profile, and no supported request reached the synthetic upstream. Separate
direct probes using the exact OpenCode 1.19.5 binary and actual MCP source
observed `reasoning_effort: medium` with `max_tokens: 32000` for the managed
model. An explicitly bounded direct profile sent 8192 instead. These wire-shape
observations identify an incompatibility with GetTok's previous allowlist;
the original CI request body was not retained and is not reconstructed here.

The updated Desktop oracle requires every native request reaching the final
upstream to carry exactly one `max_completion_tokens` field. The first managed
request must retain its selected 32000-token bound, while ordinary and detached
direct requests retain their explicit 8192-token bound. A missing limit, a legacy
limit or simultaneous limit fields cannot satisfy the native oracle. This
observes the provider-facing request after GetTok transformations without
retaining request bodies, reasoning content or credentials. The financial,
Usage, cancellation and final SQL assertions remain unchanged.

The fresh failure-only runtime diagnostic from the same CI run still failed
with `native_request_timeout`. One direct synthetic upstream request was
observed. The unauthenticated control plane initially responded with 401,
then timed out while the original native and custodian processes remained
present. Cleanup confirmed that both retained process identities exited.
Further direct-engine probes did not reproduce this hang, so no runtime root
cause or repair is claimed.

The diagnostic now samples process state, user/system CPU ticks, thread count
and a closed vocabulary of wait channels before its HTTP observations. Reads
are bounded, anchored to an opened process directory and accepted only for
the original owner and birth identity. Unknown state or wait text becomes a
fixed `other` value; command names, PIDs, paths and arbitrary process text are
not exported. The observation deadline and native custody checks are unchanged.
These samples describe the start of each HTTP observation, not the whole
interval or proof of runtime authority.

The final focused failure/evidence suite passed 17 cases with zero skips in
10.279 s. It includes real HTTP output-limit observations and process snapshot
privacy, malformed-counter and stale-birth cases. The full harness import graph
passed genuine strict native TS7; formatting, fast lint, the unchanged source-size
guard and diff checks passed. Independent review accepted both the final-wire
oracle and the process observations. These local checks use retained dependencies;
actual native custody execution, the complete financial journey and all final-head
repository gates still require the next published pair.
