# Owned readiness effort validation

## Evidence and scope

28 November 2026. Reviewed base: `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`.
The correction was planned before implementation; subsequent execution evidence
is recorded separately below.

The exact-source [registered Linux ABI job](https://github.com/777genius/agent-teams-ai/actions/runs/46192831809/job/141127315084)
failed its existing Host build at 21:44:15 UTC. The compiler reported TS2345 at
`prepareOwnedTeamModelReadiness.ts:76:75`: the inferred `effort?: string` cannot
cross `prepareTeamProbeAdmission`'s `ModelProbeInput` boundary. The ledger build
completed; native ABI execution was skipped. Artifact `15282631313` is not ABI
qualification. Earlier optional Electron native rebuild errors were not this
step's terminal failure.

`profile.variant` is a string in the captured OpenCode profile, while the existing
`modelProbeInputSchema` accepts the eight established effort values. The same
strict schema already validates this input inside `ModelProbeOwner.startPrepared`.
The new asynchronous admission call now requires that validated type earlier.

## Agreed correction

Change only the existing `prepareOwnedTeamModelReadiness.ts` composition and
`team-readiness-preparation.test.ts`, plus this plan.

Parse the unchanged constructed input with the existing `modelProbeInputSchema`
before `prepareTeamProbeAdmission`. Keep the later owner validation in place.
Preserve provider/model/context identities and optional effort absence. An
unsupported variant must reject before account admission, journal publication or
native factory use. Do not cast the string, widen the schema, silently drop the
variant, add a default or change any cancellation/currentness boundary.

## Regression scope

Use the existing real `ModelProbeOwner` and preparation barrier fixture. Record
the actual input delivered to its existing account-admission observation seam.

- The existing absent-variant case must preserve an omitted `effort` property.
- A supported `high` variant must reach admission unchanged.
- An unsupported TEST variant must fail the original schema before admission,
  native construction and durable writes.

Existing process-origin mutation, cutoff mutation and cancellation cases retain
their original barriers and assertions. No provider or Electron process is needed.

## Runtime follow-up after the canonical build

The canonical ledger/Host build passed with the effort correction. The complete
six-case readiness file then failed before its first preparation barrier with
`TypeError: Unsupported management value`. The currentness predicate passes the
valid absent `prepared` field directly to `managementValuesEqual`; an absent
`processOrigin` has the same defect. That helper intentionally accepts serializable
management values and must not be changed globally.

Compare these optional fields inside one named object envelope. Preserve strict
present-value equality and the distinction between absent and explicit `null`;
do not normalize either value. Add a successful absent-process-origin case and
barrier cases proving optional-field addition, removal and explicit-null mutation
are held before admission or durable effects. Existing cases remain unchanged.

Independent source review found the same defect on replay when a valid retained
preparation has an anchor but no origin. Compare the original anchor and optional
origin together in one envelope. Qualify a successful replay through the real
owner and a strict retained record, plus changed-anchor and absent-to-null-origin
refusals. Preserve the original retained row and prove no fresh admission or native
factory use. This remains inside the same composition and regression file.

## Qualification gates

The exact-source CI compiler error above is the baseline RED. After implementation,
run the canonical ledger/Host build, complete strict Host test types and the full
readiness-preparation file on pinned Node 24.21.0 / native TypeScript 7.0.2.
Root owns those execution gates and independent review; this implementation lane
does not start competing builds. Preserve all failures and source attribution.
No CI dispatch, retry, deadline change or native qualification is authorized here.

## Size, confidence and current evidence

Measured scope against `b49`: production 7 additions / 7 removals, retaining an
87-line file; regression file 148 additions / 3 removals, now 285 lines and 14
cases. Complexity 3/10; source-diagnosis confidence 9/10; reliability target 9/10
after the complete execution gates. These scores are design assessments, not
substitutes for test results.

The combined canonical ledger/Host build passed in 25.359 seconds. The expanded
readiness file then passed 13 cases; its new retained-positive case used an
invalid historical V1 nested-model identity. The fixture now uses the established
`V1_NATIVE_MODEL_PROBE_PREFIX + runtimeDigest(originalProfile)` identity for both
profile and revision, matching the existing V1 identity regression. The original
nested model and every production check remain unchanged. Final full-file replay
then passed all 14 cases on pinned Node 24.21.0 / native TypeScript 7.0.2:
14 PASS, zero failures, skips or cancellations; exit 0, 8.305 seconds wall time.
The production and test inputs stayed unchanged throughout the run, and the
observed OOM counter remained 240. Evidence: `owned-readiness-final-green.log`
and `owned-readiness-final-green.json` in the local qualification evidence folder.
This qualifies the original preparation barriers, optional-field comparisons,
effort validation and retained-row replay; it is not native-provider or Desktop
E2E qualification.

The frozen production blob is `bc75218da29005d6da3dcdf251f7c6168606580a` and the
final test blob is `360acf06fe82bf51bbe10dd114bbdd896c90fb49`. Both received
independent source review; the fixture-only historical identity correction was
reviewed separately before the final run.

Complete Host test typing subsequently exited 137 after 30.842 seconds, with no
TypeScript diagnostics and an OOM-counter increase from 240 to 242. The latest
canonical batch build also exited 137 after 14.745 seconds, with no TypeScript
diagnostics and an OOM-counter increase from 245 to 246. Neither is a PASS; their
logs remain `host-b49-complete-test-types` and `host-b49-final-batch-build`.
The installed compiler advertises `--singleThreaded`; root owns the separate
lower-concurrency build attempt with the original graph and strict options.

## Final focused test typing

Native TypeScript 7.0.2 checked both changed Host test entrypoints and their full transitive imports with the original `tsconfig.test.json` strict options, no emit, and single-threaded scheduling: PASS, exit 0, 2.513 seconds, peak child RSS 159584 KiB, unchanged captured source/test hashes. Evidence: `host-b49-changed-test-types.json` and `.log`; exact inherited temporary configuration is retained as `tsconfig.pr982-current-host-tests.json`. This is a focused check, not the complete Host test-type gate.

## Final build boundary

A separately scheduled ledger build with native TypeScript single-threaded mode passed in 2.096 seconds (exit 0, peak child RSS 143308 KiB, unchanged inputs). The subsequent complete Host compile was not started: available memory was 1847880 KiB, below the finite 1945600 KiB headroom floor after repeated OOM kills. Evidence: `final-ledger-single-thread.json` and `final-host-single-thread-preflight.json`. This does not replace the incomplete final canonical Host build or the complete Host test-type gate. The corrected extension module and both changed Host test entrypoints have their separately recorded strict focused PASS results.
