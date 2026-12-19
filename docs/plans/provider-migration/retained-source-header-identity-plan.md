# Retained Main source identity header

## Confirmed problem

At `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`, the initial Main runtime-source preparation pins the existing `FileHostFingerprintIdentity`. The shared `prepareOriginalReceipt` path for published and unfinished protected receipts instead derives a proof from the receipt's descriptor without observing that header. Its lifetime guard checks the captured profile, seed and grant only. A published source proof can therefore remain current after the original header is lost or changed.

The production Main custody caller checks only the captured profile file in its supplied `assertOriginal`. The existing lifetime test covers header loss for the initial source but does not cover that loss for a published source. This is a gap in Main's independent admission proof; it does not establish that the Host would also authorize a native allocation.

## Approved narrow implementation

Root independently reviewed the source and approved this plan before implementation on 2026-11-28.

- Change only `packages/legacy-agent-host/src/owned-process/runtimeSourceSelections.ts` and `test/features/agent-backend/capturedWindowsSourceProofLifetime.test.ts`, plus this plan.
- For a receipt with `selectionFingerprintKdf`, capture the existing header using the original Host owner/profile coordinates. Require its descriptor to equal the receipt descriptor.
- Retain the captured header's `assertCurrent` in the existing lifetime guard so observed loss is permanent for the issued proof, including asynchronous preparation and cache reuse.
- Never create or repair a header here. Preserve markerless legacy receipts, the initial path, per-request cancellation separation, and every existing history, grant and native qualification check.

## Verification

First extend the real Main/Host fixture tests while keeping production unchanged:

- Run the existing profile/header sticky-loss controls for both initial and published sources.
- Refuse a protected published source with a missing header or a different descriptor before deriving a proof.
- Retain request A-to-B reuse, shared waiters, no native execution and unchanged filesystem checks.

Root will run the baseline against the newly built current Host, record meaningful RED, then release the source edit. After the narrow fix, run the same tests and the relevant existing source-history cohort. No production source changes or heavy test/build work overlap the scheduled build. Independent source review follows the final diff.

## Results

- Baseline: the original production blob `ebe153d6f8f81da5606bf5925d2b11908e87d61b` with the nine-case regression candidate produced six passes and three expected failures in 9.712 seconds. The failures were the published proof accepting header loss and protected preparation accepting a missing or mismatched header. Root retained the unchanged input hashes and the results in `source-header-red.json`, `source-header-red.log` and `source-header-red-vitest.json` under the session evidence directory.
- The approved six-line production addition captures and compares the existing header only for protected receipts, then retains its guard in the same proof lifetime. Final source blob: `dc1b480a461dbbb3b1c789110b5d4183fce1e2fe`; test blob: `56f52e51dea0098d57e76a7fd38b63ef11511d1d`.
- GREEN: all nine tests passed, with zero skips, in 8.276 seconds against the fresh canonical Host build. Peak RSS was 264,832 KiB and every tracked input hash remained unchanged. Evidence: `source-header-green.json`, `source-header-green.log` and `source-header-green-vitest.json` under the session evidence directory.
- Root and an independent frontend reviewer approved the final source/test diff. This finite qualification exercises Main preparation with real Host stores and inert fixture binaries that are never executed; it is not a Windows physical E2E result or approval of the entire upstream batch.

## Change assessment

- LOC: production +6 / -0, 274 total lines; tests +24 / -3, 202 total lines, four additional cases.
- Complexity: 2/10. The patch uses the same existing header reader and proof guard as the initial path; no new state machine, persistence or recovery operation.
- Reliability: 9/10 for the scoped invariant, supported by actual RED/GREEN, cache-lifetime controls, refusal before derivation and no-effect assertions.
- Source confidence: 9/10 after two independent reviews. Full Windows native/E2E confidence remains unqualified by this finite test.
