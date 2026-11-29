# Preserve b49 preparation contracts while integrating reviewed parity corrections

Status: proposed narrow integration plan. The incoming commit is `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`, tree `e9b64e2f78ae946fc1dc934d7d70052a4d77d6bf`, parent `155706c8b49cdf286aeefd8b0d0df6f78269fdfe`. Review and publish this plan before repository implementation. It does not declare the broader Family C requirements complete.

## Evidence and integration boundary

Stage 1 independently received 195 protected-identity/preparation paths while our correction branch added reviewed original-retention, Cross-Team, Taskboard and viewport fixes. Preserve the incoming single physical fingerprint header, protected raw-material derivation, actual nominal account/template/checkpoint proofs and their late-currentness/preclaim checks. Do not overlay the old C foundation draft or introduce a second identity owner. The broader protocol reconciliation remains draft #1322 work.

The normal merge preview of the already published Runtime-observation correction and b49 has one textual conflict, in `runtime-team-host.test.ts`. The automatic ModelProbeOwner join preserves our retained-debt guard but produces 801 physical LF. No merge result is qualified merely because Git can combine it. Retain the current cost-viewport correction and all existing tests/docs. Review every overlapping join and the exact current parent before publishing the combined source.

Actual CI job `141127315084` / run `46192831809` fails during the ordinary Host production build at `prepareOwnedTeamModelReadiness.ts:76`: `input.effort?: string` does not satisfy the existing model-probe effort union. No native ABI operation ran after that failure. Separate exact-source reviews found the action-context and Windows-template consumer defects below, and an invalid template fixture. Their source findings are not test receipts.

## 1. Use the real existing model-probe input contract

In `prepareOwnedTeamModelReadiness.ts`, import the already exported `modelProbeInputSchema` and parse the exact constructed input through that schema before passing it to `prepareTeamProbeAdmission`. Preserve all existing command/profile/config/context/provider/model/optional effort values. The existing owner already applies this same schema in startPrepared. Do not cast `string` to the effort union, map an unrecognized variant to undefined, broaden the schema or change accepted effort values. The earlier typed call must consume the actual parsed input and retain the same original cancellation/currentness guards.

## 2. Pass the protected action context in its existing wire shape

In `captureActionModelReadiness.ts`, use the prepared identity's existing 64-hex fingerprint for the context passed to the owner. Preserve the currentness check performed by the old token() call with an explicit assertion at this handoff. `token('action-model-')` is a tagged label containing a prefix, protocol version, salt and fingerprint; it cannot pass the owner's unchanged exact-64-hex context decoder. The derivation already uses the `team-model-context-v2` domain and the original full profile/action selection. Do not change that material, its domain, selected scope, action attachment, deadlines or existing selectionDigest. Keep token() for callers that need a versioned profile label.

Extend the existing model-file-handoff.test.ts fixture, which already owns the actual action capture, Launch, Runtime and journal setup. Exercise captureActionModelReadiness.prepare into the real team-readiness owner boundary, rather than supplying an already valid context directly. Cover the selected original reaching its existing account-admission boundary and refusal after original loss/change at the completed-identity handoff. These finite tests need not launch a real provider or claim a successful native model probe. Preserve all existing missing-input, native-allocation, cancellation and stored-context assertions. Also retain the strict permitted-effort/unknown-variant behavior at the new parsed input boundary.

## 3. Keep Main BASE association separate from positive Runtime preparation

Incoming `resolveRuntimeRecipe` correctly requires a real PreparedRuntimeRecipeTemplates or RetainedRuntimeRecipeOriginal for a provider template. Main's unchanged `capturedWindowsSourceAssociation.ts` calls it without either nominal, although this consumer only needs an exact original BASE recipe comparison. That makes valid template associations refuse; exact-member selection is a separate branch.

Add one small pure projection to the existing `runtimeRecipe.ts`, backed by its existing selectRecipe logic, that returns only `{kind:'member'|'template', recipeIdentity}` using the existing shared runtimeSourceRecipeIdentity. Re-export it through the existing owned-process/index.ts entry and use it in capturedWindowsSourceAssociation.ts. It must not derive/return Runtime profile, principal/session/config IDs, a native capability or a nominal preparation object. Keep duplicate and original-selection checks, and compare projected kind/identity with both the captured original association and supplied origin. Preserve full scope/account/environment membership, physical source/executable pins, preclaim/deadline/foreground guards and the ordinary refusal catch. The real Runtime resolver's nominal gate remains unchanged.

First run the existing Windows SourceHistory positive cases against the uncorrected consumer after the necessary production compile fix; a compile/import failure is not their behavioral RED. Run the complete existing file after the repair, preserving foreign Team/account/scope/source/environment negatives and exact-member/management positives. A pure projected BASE comparison still uses the historical identity recipe; completing residual fast-secret witness coverage requires the separate coordinated producer/consumer plan. This fix makes no broader security-coverage claim.

## 4. Reconcile actual response waiting and source-size boundaries

Use the incoming exact-ID pendingAnswers implementation as the single runtime-team-host test answer path. It first finds an existing exact-ID frame; otherwise it registers that exact-ID waiter and cleans its timeout, abort listener and map entry on response or failure. Preserve all incoming tests and all four of our missing-policy/unopened-reply/replay/full-input controls. Their explicit 10-second bounds and original t.signal remain; the incoming 30-second transport-only watchdog cannot extend them. Remove the now unused awaitResponseFrames option, its three property call sites and node:events once import if unused. Do not keep a dead opt-in branch, resend a request or change product/native/UI deadlines.

Move the complete unchanged ModelReadinessPreparationRequired error class from ModelProbeOwner.ts to existing commandRecords.ts, next to its ManagementCommandError base and existing stored-command contracts. Import it where the owner uses it and re-export it from the existing ModelProbeOwner surface so callers keep one class identity and instanceof behavior. This is a cohesive contract placement, not line compression. Preserve the entire retained-debt guard and current cleanup checks; no source-size exception, limit increase, new module or broad formatting is permitted. Check actual formatted changed-region line counts and the unchanged production guard.

## 5. Repair the actual invalid TEST profile

The new runtime-template-identity fixture supplies OpenCode only HOME and TEST_KEY. The actual unchanged OpenCode schema also requires XDG_CONFIG_HOME, XDG_DATA_HOME and XDG_CACHE_HOME. Populate these from the fixture's actual owned temporary directory, or actual dedicated subdirectories if a test needs them. Preserve the real schema and all algorithm, original-loss and historical-adoption assertions. A setup parse failure is not a behavioral regression of the protection algorithm.

## Finite path manifest and gates

Production edits (seven):

1. packages/legacy-agent-host/src/composition/prepareOwnedTeamModelReadiness.ts
2. packages/legacy-agent-host/src/composition/captureActionModelReadiness.ts
3. packages/legacy-agent-host/src/management/ModelProbeOwner.ts
4. packages/legacy-agent-host/src/management/commandRecords.ts
5. packages/legacy-agent-host/src/composition/runtimeRecipe.ts
6. packages/legacy-agent-host/src/owned-process/index.ts
7. src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation.ts

Existing test edits (three): packages/legacy-agent-host/tests/runtime-team-host.test.ts; packages/legacy-agent-host/tests/runtime-template-identity.test.ts; packages/legacy-agent-host/tests/model-file-handoff.test.ts. Existing Windows SourceHistory tests are verification inputs, not automatically new edits. The normal incoming merge also preserves all 195 incoming paths; this manifest counts only deliberate corrections beyond that reviewed parent and retained existing correction branch.

Independent review must check complete candidate bytes, source provenance and original contracts; root reviews the combined diff twice, including the three-way merge and final post-hook bytes. Run the normal pinned Host production build and complete test type graph, affected Host files, actual Windows source/history/currentness cohort, original retained-probe debt controls, canonical script/Main typing and lint, format/whitespace, source-size and Team Provisioning guards as applicable. Preserve unsuccessful/resource-limited outcomes as unqualified; no stale compiled-output GREEN, compiler substitution, relaxed schema/assertion/timeout or new native budget. Do not mistake finite Windows port tests for physical Windows/Desktop qualification.

Use normal local commits and hooks, expected-head nonforced publication, then ordinary current-source CI. No manual workflow dispatch, rerun or cancellation. Merge only applicable correction/Goal PRs into Stage 1 after real required checks; keep #982 open, ready, unmerged and auto-merge disabled. No main merge, release, default-runtime activation or genuine provider invocation is introduced by this plan.


## 29 November 2026 amendment: align existing fixtures with actual preparation contracts

Status: proposed test-only follow-up; publish this reviewed amendment before changing the five test files below. The observed Creation-page job is 141191460420 at Goal ba6918c6375aadfe146a22190856106c445bd950. Its Main test typecheck failed before the UI fixture ran: 18 TypeScript diagnostics belong to exactly FOUR Main test files, not five. The saved original log is 64,530 bytes, SHA256 3e99815d599e57ab3082bd35d11196316ece96052f8cdff63b50704c80be04a7. The fifth file addresses separate observed Host test expectations; it is not another diagnostic from that Main typecheck.

The four Main originals were byte-identical between integration 38fb64bc21d8dc16389afb157b92ca94ae40897e and root 165814b81de7324b28f0b74d7e30d8923bd73113 when read. Preserve the incoming Goal and b02 changes when applying this amendment to the subsequently merged tree. Do not replace whole files from an older snapshot. This is source/design analysis, not an executed result for the current tree.

### Exact finite manifest

1. test/capturedSkills.test.ts
2. test/features/agent-backend/capturedWindowsSourceProofLifetime.test.ts
3. test/features/agent-backend/hostOpenCodeV2SessionCredentialDiagnostics.test.ts
4. test/features/agent-backend/nativeExtensionsNativeExtensionProcess.test.ts
5. packages/legacy-agent-host/tests/saved-team-model-probe.test.ts

Only these five existing tests and this existing plan are deliberate edits. There is no production, dependency, compiler, workflow, native budget or timeout change. Preserve the reviewed b49 production contracts, protected identity algorithms, original lifetime checks, guarded action-context handoff, current unavailable-target behavior and final Goal initialization/clone boundary.

### 1. Skills uses an actual prepared management target

captureSkillRoots now requires the existing fourth ExtensionManagementIdentity argument. Its real captureExtensionRoots consumer accepts a fresh protected ManagementTarget or an actual historical original; a fresh unmarked DTO is not valid authority. The fixture's current hard-coded selectionDigest/resourceId does not become valid by adding an argument.

Make the existing fixture asynchronous and prepare its actual Claude profile through the existing ProviderManagementCoordinator.prepareProfileTarget using the fixture's real temporary storage and original-currentness guard. Consume that real prepared target, including its selectionFingerprintKdf, through the existing SkillCoordinator managementTarget port; retain the actual selected-target/currentness checks and existing original argument when applicable. Do not fabricate a descriptor, nominal, legacy command, digest, root identity or native process. Retain the wrapped durable store, fence and exact beforeEffect/afterRoute seams used by the existing tests.

Await this setup at its existing callers, mark synchronous test callbacks async where necessary, and use Awaited<ReturnType<typeof fixture>> for the fixture-dependent helper type. Register each actual coordinator for cleanup before its first preparation await. Make the existing teardown asynchronous: await actual coordinator.close on setup or assertion failure and remove TEST roots in finally. Some Skills controls deliberately retain held durable rows; only the actual held-row-associated OpenCodeManagementError('held') is an expected close refusal. Unexpected cleanup errors still fail, and cleanup never changes a held record or claims a clean result. Preserve all existing filesystem, original receipt, no-replay, held outcome, import-byte, watcher and IPC assertions. Preparation may create the normal identity metadata in the TEST storage root; it must not create the absent Skills target directory or run a provider.

In the four-rootKinds case, pass the actual prepared Claude target into the deliberately incompatible Codex-root negative. Separately prepare the actual Codex profile with its TEST CODEX_HOME through the existing coordinator API and pass its actual target into the Codex positive. Do not make the negative pass because of an invalid placeholder target, or reuse Claude authority for the Codex positive.

### 2. Recursive filenames have an explicit UTF-8 overload

In capturedWindowsSourceProofLifetime.test.ts, add encoding: 'utf8' to the existing recursive readdirSync options. Keep the same sorted physical file census, stat/read operations and exact before/after comparison. Do not cast a string-or-Buffer union, drop entries or change the original physical replacement/header/retained-proof assertions.

### 3. Credential diagnostics retain real captured and prepared material

The observer is now the seventh argument to captureOpenCodeV2SessionCredential, so infer Phase from parameter index 6. A raw CapturedOpenCodeV2Key no longer has a digest. For each existing TEST auth-file scenario, retain the real OpenCodeV2CredentialScope capture and await PreparedOpenCodeV2Credential.fresh with its actual original-currentness guard. Take scopeDigest from that real prepared value.

Inject the real PreparedOpenCodeV2Credential class into the existing VM context, because the extracted production function performs its nominal check. Pass the prepared value as argument four, leave selectedKey and selectedFile undefined for this ordinary auth-file scenario, and pass the optional observer as argument seven. The helper may make its own real raw capture and must verify material binding normally. Do not pass the ordinary auth capture as a configured selected-key nominal or replace the preparation check with a mock.

Keep all 12 scenarios and all three observer modes. Preserve identical prepare-Promise reuse, original operation/disposal error identity and precedence, restored-object identity, exact phase order, currentness-observation equivalence across observer modes, one actual injected-client disposal and unchanged auth-file bytes. Include the new awaited preparation within the fixture's existing temporary-root cleanup boundary. Keep the real cryptographic preparation and the existing native-client substitution; no native transport runs.

### 4. Native Extension Process receives the real target before its existing process seam

The current constructor takes ManagementTarget as argument four and the existing CapturedProcess factory as argument five. Make this fixture asynchronous, prepare the exact captured Claude profile through the real ProviderManagementCoordinator against a dedicated TEST storage root and its original-currentness guard, and pass the resulting target in that position. Preserve the existing process-port injection as argument five.

Retain every current executable/cwd/scope/target assertion, the owner and physical-directory replacement negatives, once-only dispatch, release/unknown distinction, late-revocation behavior and bounded diagnostic-output control. Register the preparation coordinator and the actual NativeExtensionProcess for cleanup as soon as they exist; await both owned cleanup paths even on setup or assertion failure, then remove the TEST roots in finally. Preserve the deliberately unconfirmed process-close result; teardown does not turn it into a physical release. The real target preparation performs no provider launch. Do not suppress target validation, add a cast, manufacture an old command or replace the native process wrapper under test.

### 5. Host expectations distinguish first failure from retained identity loss

The independent source analysis is recorded in checkpoints/provider/20261129-restored/saved-team-windows-expectations-r1/REVIEW-R1.md, SHA256 edf4634b8ff4f6b3b5905e8fc987a93b13b9812eb3069ef4745a61f30ce6e1b5. Two observed failing Host cases contain three exact expectation sites:

- Physical configuration-directory replacement: expect ManagementCommandError code held. PreparedManagementTargets compares the actual captured physical coordinates; replacement is loss of that original. Keep the preceding positive read, the exact completed cancelContextual result, runs === 1 and all following controls.
- In each of the two repeated-inspector blocks in assertRetainedProductRosterTransfer, preserve identity equality with the injected Error on the FIRST assertCurrent call. Change only the SECOND call on that same inspector to expect code held. inspectMemberModelReadiness retains refusalObserved after the first failure and refuses before another timing observation. Keep the existing timing/observation counts and all surrounding error and no-effect assertions.

Do not alter production error classification, reset the retained inspector, repeat preparation or introduce retries. Keep every adjacent b02/Goal journal, template, PATH and initialization correction.

### Qualification and publication

First independently review the exact candidate against the actual merged originals and this amendment. Apply only the five test changes after normal publication of the reviewed plan. The historical Main compiler failure and the separate actual Host failures are the baseline evidence; an import, setup or stale-build failure must not be reported as a behavioral regression.

Root then runs the canonical pinned Host build when required by these imports, the unchanged complete Main test typecheck, the four affected Main Vitest files and the existing saved-team-model-probe cohort with their normal deadlines. Use the current supported Node/runtime and the normal Host test path, not a substituted compiler or stale dist. Confirm that setup reaches the original assertions; clearing TypeScript diagnostics alone does not qualify the real prepared-target fixtures. Do not add casts, ignore diagnostics, weaken schema checks or change test/native timeouts to make the gate green.

Run the normal scoped formatting/lint/type and applicable source-size/provisioning gates, preserving unrelated source formatting and existing production caps. Commit through normal hooks and publish with expected-head nonforced verification, then rely on ordinary current-source CI. No manual workflow rerun/dispatch/cancellation, new provider invocation or claim of Desktop/native qualification is introduced here.

## Current-code CI compatibility implementation appendix R1

# Finite current-code CI compatibility amendment — R1

This is a plan before implementation, against actual combined code 50ac6378eac8c82f3ef98b6879e9cd6b62642e7f and published C plan 9037da947c663b637464e61eb20b40cac68046c9. It supplements the already published five-test fixture plan 895a1d9f3a73bb0bd0f171b378b889eb9d7985fb. No production policy, compiler configuration, assertion outcome, timeout, dependency, new module or native invocation is authorized by this amendment.

## Evidence and exact edits

The root canonical Host test typecheck, Node24.21.0 / pinned TypeScript7.0.2, reports eleven diagnostics in five existing test files. Full receipt: root-20261129-restored/five-fixture-qualification-r1/host-test-types.log, SHA256 de88351df715b56b77ca9e077797376d0ecf51522cf647de0e16cd5aea0a1950. Main complete typecheck exited137 without a result; it is not a passing gate and is not evidence for changing compiler limits.

1. packages/legacy-agent-host/tests/opencode-v2-host-spi.test.ts: replace the single process.listeners(custom diagnostic event) call with the already imported official getEventListeners(process, same event). Keep the actual onceListener absence assertion and all hostile observer controls. The Node process overload accepts Signals here, whereas getEventListeners has the correct EventEmitter event interface. No listener is changed or simulated.
2. packages/legacy-agent-host/tests/passive-driver-close-diagnostics.test.ts: give the expected array at the existing deepEqual assertion its actual Entry[] type. The generic assert currently narrows the actual entries to {epoch:number}[] through an inferred spread, making four subsequent real fields inaccessible. Keep deep equality and every outcome/stage/deadline assertion; add no cast of the actual capture or fabricated field.
3. packages/legacy-agent-host/tests/runtime-team-bootstrap-profile.test.ts: give the owned cleanup list an explicit structural type of its four actually consumed resources (Host, input, output, readline), removing its ReturnType<open> inference cycle. Keep actual returned raw/call methods and both lifecycle cases; retain registration before teardown and original cleanup.
4. packages/legacy-agent-host/tests/runtime-team-host.test.ts: retain one actual runtimeMemberProfileSchema import and the existing OpenCodeMemberProfile type import; remove only duplicate schema binding and the unused attachLaunchReadiness import. Keep the used modelReadinessMechanismDigest import and all Goal/578 test bodies.
5. packages/legacy-agent-host/tests/saved-team-model-probe.test.ts: remove only the second identical PATH:f.root entry from the same physical-directory test environment. The effective runtime value remains exactly f.root. This supplements, and does not replace, the three reviewed held expectations. The separate missing native-file-witness failure found in execution remains unresolved; this amendment does not authorize weakening it.

Root's scoped fast lint found two import-order violations and the predeclared RuntimeSourceIndex cleanup slot in capturedWindowsSourceProofLifetime.test.ts. Apply only ordinary import sorting in that file and nativeExtensionsNativeExtensionProcess.test.ts. Give the former cleanup slot its explicit initial undefined value so its intentionally registered-before-preparation lifetime is preserved; do not move cleanup registration below an await or silence the rule. These two files already belong to the five-test plan.

Two existing finite scenario helpers have a stale strict pattern. Actual teamLaunchModelProbe delegates to PreparedTeamModelIdentity.token, whose new preparation token is team-probe-v2-<32 lower-hex salt>-<64 lower-hex fingerprint>. Current scripts/legacy-agent-host/desktop-emulated-import-ui.ts:19 and tools/owned-process-broker/nativeEmulatedSourceReadiness.ts:127 still require only team-probe-<64 hex>. Change these TWO assertions to the exact new v2 pattern, not an optional v1/v2 union or broad string predicate. Preserve configRevision equality, the actual receipt/group joins, completed/ok/released checks, exact one native input per probe and all effect assertions. These helpers assert newly prepared probes, not historical replay. Full source/log evidence is frontend/20261129-restored/ci-ba691-three-jobs-r1/REVIEW-R1.md, SHA256 769bb2150da8f9bb6d8b07e2ee980b1dfe7e228595ba47d6bf0eea141571e994.

The distinct capturedOpenCodeLaunchTransfer positive ready=false is not diagnosed by these pattern changes. The native Linux credential namespace mismatch and Windows post-ACK timeout remain separate current investigations, with no outcome or budget change here.

## Qualification and publication

Root and one independent agent review the exact finite changes. Publish this plan through normal hooks and exact-tree expected-head CAS before applying its new code hunks. Format only touched files with the canonical formatter, run strict scoped lint where configured, current Host build and entire Host test typecheck, then the affected existing finite tests under their original runtime and timeout. Reuse the completed 52-pass Main cohort only for unchanged bytes; changed files require their relevant checks. Run current full Main typecheck when the actual environment can complete it; retain an interrupted attempt as inconclusive. No compiler fallback or uncaptured dist result qualifies the source.

The seven newly enumerated existing paths are five Host tests and two script/tool helpers; no test module is created. The two import/lifetime cleanup edits are already among the five-test plan paths. This finite CI repair is tracked separately from the C implementation union; original C component literals and historical matrices are preserved verbatim. Full native, whole-C and final PR gates remain pending.

## Current finite CI, witness and integration follow-up R2

These literal source-reviewed corrections preserve the original qualification gates. Publication is not a build or behavior PASS.

<!-- BEGIN EXACT C-FOLLOWUP-01 sha256=7e59e529524b6ff0d8b22659a4e7898e6a197b949f6f41d756bfce5b2f56e3a1 -->
# Finite follow-up implementation amendment R2

This is a new reviewable additive amendment before implementation. The current local parent is e76294ed17d11fe3b9f2fdf306fbd74b0da77a9b, published as bc5a279661b5a14cdef499c29393853eb504a615. Root is the sole repository applier, runner and publisher. The original 18 source matrices and 17 design/qualification literal embeddings remain unchanged. No result below qualifies an unapplied candidate.

## Existing native observation helper: cohesive cap repair

Root's ordinary formatting of the already approved CI compatibility correction exposed tools/owned-process-broker/nativeEmulatedSourceReadiness.ts at 960 physical LF. Move its complete final readEmulatedCodexReadinessObservation function, including its TEST-only completed-exit observation comment, byte-for-byte into the EXISTING tools/owned-process-broker/nativeEmulatedSourceCold.ts. The destination already owns the finite cold source lifecycle scenario. Add only its actual lstatSync/readFileSync imports there, remove the now-unused lstatSync from Readiness, and re-export the function from Readiness so all scenario call sites preserve their current API. The function body, unknown fallback, complete field checks, evidence interpretation and bounds are unchanged. Both files already participate in the source fixture fingerprint. There is no new module or observer owner and no dependency cycle: Cold imports the scenario Job only as a type.

The existing runtime-team-host.test.ts actual-source VM regression reads this function from a URL and executes that real export. Change ONLY that reader URL to nativeEmulatedSourceCold.ts. The separate poll-budget source reader remains pointed at Readiness. Preserve every positive/negative assertion and source execution, without copying the function into the test. Apply normal formatting and the unchanged 800-physical-LF/139-frozen-exception source guard. No whitespace compression, new exception or formatter rollback is permitted. A remaining over-cap result remains a failure.

The separate readEmulatedSourceActionProbe legacy unkeyed selectionDigest expectation remains a known unqualified mismatch with the current PreparedTeamModelIdentity producer. This move does not relax or remove that assertion. Its eventual correction requires a separately concrete exact producer/consumer join and real positive/negative verification. The prospective OpenCode preflight failure likewise remains open; incoming Goal5316529 adds diagnostics but is not evidence of a repair.

## Host-only source issuer placement

Independent DAG inspection found that runtimeSourceGrantAuthority.ts is reachable from Main through the shared owned-process exports. Keep pure authority/family/selection/legacy/lineage calculations there. Move only the actual installed issuer, factory, private brand and genuine-capture assertion implementations into the EXISTING Host-only composition/readProfile.ts, which already owns the G2 strict raw-profile parser and under-lease physical installation. TeamHost and Host RuntimeSourceIndex use the actual runtime exports from readProfile. Type-only aliases/re-exports may remain where erased. Main must not gain the full Host parser or a RuntimeSourceIndex owner through this shared leaf.

The factory still enforces the real writer lease, true physical-capture nominals and roles, full strict parsed raw-profile equality (including Codex transforms), copied original profile, currentness and sticky source loss. A structural DTO, arbitrary callback or type assertion cannot replace those proofs. The SDK-free shared profile reader and pure grant helper remain the Main boundary. This is an internal factoring within already counted C edit paths, not a new authority, capability, registry, header, wire field or fallback. The provider's r3 candidate supersedes only its unapplied r2 full-parser-import draft. Root composes the precise readProfile overlay with G2, then checks the real dependency graph, build/types and existing authority regressions.

## Exact additional source accounting

The TeamHost catalog factoring candidate adds the existing createHostTeamLifecycleComposition.ts to core C: the prior amended 269 unique /236 planned edit paths become 270/237. Frozen historical counts and matrices remain verbatim.

The missing-witness candidate's statement that all three production files were already in core C is incorrect. Only prepareTeamModelReadiness.ts was listed there. openCodeProbeAccount.ts and PreparedModelReadinessSource.ts are two additional EXISTING production files, and opencode-retained-account.test.ts is one additional EXISTING test. This explicit source-verified override governs accounting; the actual original R1 candidate text is retained as evidence, not silently rewritten.

For an exact combined implementation inventory, record the finite CI compatibility and follow-up paths separately from core C. Their deduplicated union includes the existing five fixture corrections, Host typing/import corrections, native helper regex and this cohesive helper move, the two cold fixture producer repairs, and the three missing-witness seams plus existing retained-account tests. Do not relabel historical matrices or pretend new source modules were created. Calculate the additive combined counts from actual path membership rather than assuming that a component mention is already an edit.

## Integration and qualification

Incoming Goal5316529 has ba6918 and578d0a0 parents; our branch already includes both plus independently reviewed parity corrections. Perform a normal three-way merge after preserving current owned edits. Resolve exact conflicts in the two equivalent readonly Runtime recipe association helpers and related tests without discarding either branch's accepted witness, cold readiness or actual-source controls. Keep the stronger real accepted-file setup and direct missing-target negative from Goal, the legacy-upgrade negative from root, and the relevant protected-template fixture preparation joins. Preserve root R5, Stop, Cross-Team, OAuth/import/order corrections and all published plans. External Goal worktrees remain read-only.

First run canonical current-source Host build, complete Host test typing, scoped lint/format and real source cap. Then run existing saved-team-model-probe and opencode-retained-account cohorts and the finite actual bootstrap/cold fixture regressions. Execute Main OpenCode positive diagnostics and relevant Windows/source tests on the actual integrated output. Existing deadlines, compiler, native budgets and credential authority remain unchanged. Main full typecheck was killed137 and is inconclusive, not a semantic result; do not repeat unchanged resource-killed work without a concrete changed condition. CI proceeds ordinarily without manual reruns, cancellation or new native authorization. Report every remaining failure separately and continue independent implementation.

<!-- END EXACT C-FOLLOWUP-01 -->

<!-- BEGIN EXACT C-FOLLOWUP-02 sha256=fbb1b57c5894467e8906eb798157368add1a46f36ae189e20a20577478ced26f -->
# Missing native file witness: bounded retained-account correction R1

Status: new off-repository source/test candidate, requiring independent review and normal publication of this amendment before repository application. No compiler, test, formatter, native call or execution result is claimed here. Code baseline is 50ac6378eac8c82f3ef98b6879e9cd6b62642e7f; the four current source files matched that baseline when captured.

## Actual defect and unchanged historical branch

Root's fresh saved-team-model-probe run executed 37 tests: 36 passed and one existing missing-native-file-witness assertion failed because capturePreparedModelReference resolved. The separate four Main files passed 52 tests. Source evidence is REVIEW-R1.md in the adjacent missing-native-file-witness-r1 checkpoint (SHA256 183b1e001018ab8880adf6da0d96878158ccea7460cce9e8f34cb78b0bb85ea8). The failure is an operational admission hole, not a reason to relax that assertion.

The actual protected completed probe may have selectionFingerprintKdf but no readiness evidence, no readinessScope.accountDigest and no nativeFileKeyWitness. Those omissions currently make prepareRetainedOpenCodeProbeAccount return no account before inspecting the actual selected configuration. Both prepared-reference readers also skip source/account inspection using the same optional receipt fields. An actual selectedFile therefore bypasses the existing missing-witness refusal. An actual unmarked historical metadata-only row remains its separate zero-preparation branch.

## Exact finite edits

1. packages/legacy-agent-host/src/composition/openCodeProbeAccount.ts: restrict the no-account early return to actual unmarked historical originals. A protected original always consumes the existing real prepared target and captures/prepares its actual source. If that real account remains deferred, enter the existing synchronous account inspection bracket with that same original and prepared value, reaching the existing selected-file/witness validator; then refuse any still-incomplete result. This extra inspection is only on the incomplete branch. Existing accepted-file and ordinary no-file preparation algorithms, KDF descriptors, provenance/retirement and full-original checks stay unchanged.
2. packages/legacy-agent-host/src/composition/PreparedModelReadinessSource.ts: refuse issuing/caching a protected source if its retained-account preparation returned no account. Keep metadataOnly/captureMetadata exact for actual unmarked historical rows.
3. packages/legacy-agent-host/src/composition/prepareTeamModelReadiness.ts: both ordinary prepared-reference inspection and historical native-Restart inspection use an actually prepared account whenever present, even when no account fields were persisted. Preserve the existing withAccountRead bracket, timing observation placement, currentness/provenance and monotonic retirement rules. The actual ModelProbeOwner reference projection still hashes only the same saved fields, so this private source guard adds no receipt field and changes no historical metadata/reference bytes.
4. packages/legacy-agent-host/tests/opencode-retained-account.test.ts: add controls in this existing cohort for the exact unmarked metadata branch with zero KDF/header writes; a real protected no-file positive with omitted evidence, then actual auth-source or full-original loss; and a real deferred selected-file original missing both optional account evidence and witness. Retain every old test body. The existing saved-team-model-probe missing-witness negative is unchanged and remains the real higher-level regression oracle.

There is no new module, nominal class, owner, schema, native operation, deadline, timeout, field algorithm or fallback. The three production files are already inside the published C component scope; this finite correction is separately reviewed before applying it. The fourth path is an existing retained-account test, not a new native fixture.

## Required root qualification

First inspect the exact candidate and patch against the actual integrated originals; preserve concurrent Goal/b02/578 and S1/G3 changes by exact hunks. Publish this finite amendment before applying production. Root then performs the canonical changed-source Host build and the existing saved-team-model-probe and opencode-retained-account cohorts. Preserve the accepted native/local/initial file-witness positives, historical metadata bytes, no-file positives and actual Restart retirement controls. New assertions must reach real prepared targets/accounts rather than fail during setup. A stale dist, import error or resource-killed build is not a behavioral result. Normal scoped formatting/lint/source-size and existing hooks remain required; no native rerun is requested.

<!-- END EXACT C-FOLLOWUP-02 -->

<!-- BEGIN EXACT C-FOLLOWUP-03 sha256=0d492b1147c0ab3e276bbe5fca2edc06669f17d76f327f454095499948ff484c -->
# Finite 578 cold-fixture producer repair — R1

Status: source-reviewed candidate before repository implementation. Root must append and publish this finite amendment before applying the two test hunks. The candidate is based on actual current canonically formatted test bytes after the import/type fixes; exact base/candidate hashes are in MANIFEST-R1.json. It does not replace the immutable 50ac S1 candidate baseline.

## Actual failures and exact correction

The current Host affected-cohort receipt at root-20261129-restored/finite-ci-compatibility-qualification-r1/host-affected.log reports five failures: two lifecycle checks and three calls to legacyAbsentKeyRuntimeFixture. These fail at fixture setup before the cold behaviors under test. The executed receipt is evidence for the failure location, not a passing result for this new candidate.

For runtime-team-bootstrap-profile.test.ts, the public team.lifecycle.read route delegates to HostProjectTeamLifecycle.read. Its exact projection contains kind, revision, deletedAt and cleanupPending; only the internal TeamLifecycleTransitions.view includes deleted:boolean. The fixture currently reads nonexistent before.deleted. Assert actual public deletedAt is null for active and a nonempty string for trashed. Preserve cleanupPending=false, the entire cold response equality, same retained Runtime binding, owner members/grants, unchanged raw selected profile, omitted launchPolicy and zero provider calls. No public field or production behavior changes.

For runtime-team-host.test.ts, legacyAbsentKeyRuntimeFixture already runs the actual ModelProbeOwner against FileManagementCommandStore, waits for its completed/released markerless original, and obtains the actual canonical captureReadinessReference. It also captures the real live TeamLaunchOwner and TeamOwner. The missing step is a real attachModelReadiness call: the helper reads readiness.consumers even though no readiness attachment was ever produced.

Before freezing the original launch bytes, select the actual durable launch definition member and require its binding/baseConfigurationDigest/configurationDigest/configRevision. Enter the real owner.withLaunchAuthority control fence and call the same live launch.attachModelReadiness with that actual selected member, the actual accepted probe reference, existing original runtime.open command/payload, and actor digest from the real principal/revision. The nested callback consumes only the already-held control fence; no arbitrary authorization or fabricated successful readiness is supplied. The cutoff is the minimum of the actual original reference expiry and saved readinessScope cutoff; no budget is renewed. Keep the probe reference markerless and do not manufacture initialProfile or a new probe.

Read back the resulting real launch record, require the exact single accepted group reference and actual consumer, then preserve all existing cold restart/seal retirement, original bytes restoration, absent Runtime record, zero pre-open allocations, exactly one historical probe, actual factory/account consumer checks and pending source/Stop refusals. No readiness object is directly fabricated, no current product guard is disabled, and no native invocation is added by this finite repair.

## Scope and gates

Only two already-existing test paths change. No production API, schema, method lane, source module, dependency, timeout, native budget or current ownership rule changes. The exact source repair joins are TeamLaunchOwner.attachModelReadiness and attachLaunchReadiness, HostProjectTeamLifecycle.read and the existing strict launch/probe codecs. The whole-C/S1 plan remains unchanged.

Root reviews and publishes the amendment, applies precise hunks to its actual current test bytes, runs canonical formatting/lint and complete Host test typing, and runs the relevant existing cold fixture cases against current Host output under unchanged timeouts. Report observed results without substituting the previous 209-pass cohort or claiming this candidate has already passed. No local execution was performed by the coordination agent.

<!-- END EXACT C-FOLLOWUP-03 -->

<!-- BEGIN EXACT C-FOLLOWUP-04 sha256=57d6902a127b4155520c287348a1c2943ab7b04e1bf490e2736bcd6013d1158b -->
# TeamHost saved-catalog bootstrap factoring — finite implementation amendment R1

Status: off-repository candidate against the actual root G2 TeamHost candidate and the current existing lifecycle module. This is a cohesive source move to satisfy the unchanged 800-physical-LF gate. No repository edit, formatter, compiler, test, native process, hook or publication was run by this candidate. Root remains the sole applier and runner.

## Exact scope and reason

Root's canonical-format census found the G2 TeamHost candidate at 935 physical LF. Move the complete contiguous block from `const attachTeam` through `registry?.restore(); imports?.restorePublished();` into an exported `createHostTeamCatalogComposition` factory in the EXISTING `packages/legacy-agent-host/src/composition/createHostTeamLifecycleComposition.ts`. `packages/legacy-agent-host/src/composition/TeamHost.ts` remains the startup owner and invokes that factory at the same point after lifecycle and WorkSync construction, before Runtime construction. The destination is one additional existing production edit beyond the recorded C union; it was not present in the exact R2 path ledger. Add it through this finite amendment without rewriting the historical matrices. No production/test module, durable record, map, queue, identity owner or exception is added.

## Preserved construction and authority

The moved block keeps this exact order: attach the static profile Teams; create the stopped-import composition; create the existing attachment composition; construct the registry if the profile permits creation; restore that registry; restore published imports. It returns the same imports, registry and attachments. It does not clone definitions or move the single guarded Goal definition clone out of RuntimeTeamInitialization.

The factory receives the same full copied profile, teams Map, lifecycle stores/retirement, currentness guard, lease writer guard, captured cross-Team source predicate, input preflight and review-default directory. These are the actual existing composition ports. The existing TeamOwnerStore creation, namespace checks, duplicate/case-insensitive name checks, retired-Team filtering, dynamic saved-definition comparison, owner/principal roster read, stored members/grants/settings projection and import context validation stay exact. The existing lifecycle factory still owns its one stores Map and cleanup/backup state. The new export receives that holder; it does not construct another one.

Runtime remains a getter. Both roster-edit validation and conversation reads resolve the same live Runtime at invocation time; they do not capture the initially undefined value. The registry additional-catalog callback closes over the actual local imports created before registry construction. The lifecycle importer callback in TeamHost continues to resolve the returned imports. The bounded source trace shows that bootstrap restore invokes retirement/attachment callbacks, while the lifecycle importer is invoked by the existing backup resource reads after construction; this factoring does not invoke it during the factory call. The two restore calls use the already-initialized local imports directly. No additional readiness event or deferred bootstrap queue is introduced.

All TeamHost text beginning with `// Saved configuration survives` through EOF is byte-identical to the input G2 candidate. Consequently Runtime construction, server/native-custody construction, the explicit startup kick after the server exists, methods, cleanup and catch paths are untouched by this patch. The reviewed S1 cleanup/drain change remains a separate precise hunk; this move is not evidence that the old unconditional lease-release finally is correct.

## Candidate evidence and qualification

The adjacent manifest records exact input and output SHA256 values and complete candidate files. The actual moved block is 106 physical LF. The input G2 TeamHost is 746 raw LF and this candidate is 644; the current lifecycle module is 148 raw LF and its candidate is 281. These raw counts are not the final formatter result or a cap PASS. There is no line compression. Root must apply ordinary formatting to the combined G2/S1 result and run the unchanged source-size guard. If meaningful formatting still exceeds 800 LF, retain the hold rather than reduce whitespace or add an exception.

Use the already counted real `packages/legacy-agent-host/tests/team-host.test.ts` and `packages/legacy-agent-host/tests/runtime-team-bootstrap-profile.test.ts` controls to preserve actual saved/static/dynamic Team initialization and active/retired cold profile behavior when the combined code is qualified. Keep the separately reviewed five-fixture correction and its actual original-readiness producer. This mechanical move adds no new test path or synthetic owner. The normal Host build, relevant existing test/type graph and canonical lint/format/guard steps remain root's qualification work; no result is asserted here.

Publication gate: independently review this exact move, append the single existing-path amendment to the current C documents, and publish through normal hooks before applying this additional destination hunk. The two complete files and unified patch are reviewable now; no other C design is reopened.

<!-- END EXACT C-FOLLOWUP-04 -->
