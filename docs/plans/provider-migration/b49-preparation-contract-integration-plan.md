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
