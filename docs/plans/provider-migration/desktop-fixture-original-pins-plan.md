# Desktop fixture original pins and standalone parity — R5

Status: proposed exact source changes plus finite qualification plan. No repository edits, execution or publication have occurred for R5. This is a new reconstruction after private caches were lost; no earlier R1/R2/R3/R4 file or checksum is asserted to survive.

## Fixed sources and observed failures

Use 3e6d0ecf59fdfebfe1144b4519018decab79a47a for the strict existing reader and owner-routing continuation, preserving its later original-observation correction. Integrate current Stage1 1c34c79f7c54b2722a57980728686f026052c562 normally first; do not substitute Stage1's older short reader for the more complete correction.

Actual Cross-Team job141122668334 on 05f96a7271fba6389944c9a63911ff4ca791335b failed before app start at prepareDesktopOversizedCommentUiFixture's profile.runtime===undefined assertion. The authorized fixture now contains exactly two captured unopened Cross-Team input policies. The seeder should accept only that already-supported strict fixture shape, not arbitrary runtime settings.

The strict reader independently pins profile/descriptor/Node, enforces exact TEST owner/storage/team/principal scope and, when present, exact two selected Claude policies, executable/account directories and actual unopened Runtime records. Reuse that reader; deleting the runtime assertion by itself is insufficient.

A separate current standalone task-board-ui option selects TEST-desktop-diagnostic-host in prepareDesktopBackendFixture via the explicitly pinned diagnosticHostEntry. desktopProofEvidence does not preserve that selection, and assertScope always demands TEST-desktop-real-host, so this legitimate runtime-free fixture is rejected. Capture the actual builder-selected build ID and compare exactly; do not merely allow any self-reported profile build ID.

prepareDesktopOwnerRoutingContinuation hashes files before an async strict-reader call, then rereads the original byte buffers and compares parsed values. Whitespace-only physical changes can pass that parsed-value equality while the later saved buffers no longer match the original pins. Hash the exact retained buffers before any continuation root or backup is created.

## Exact production manifest

Six existing scripts, no new executable module or workflow:

1. scripts/legacy-agent-host/desktop-backend-fixture.ts
2. scripts/legacy-agent-host/desktop-proof-evidence.ts
3. scripts/legacy-agent-host/desktop-claude-native-selection.ts
4. scripts/legacy-agent-host/desktop-oversized-comment-ui-smoke.ts
5. scripts/legacy-agent-host/desktop-backend-smoke.ts
6. scripts/legacy-agent-host/desktop-owner-routing-fixture.ts

One repository plan document. No product DTO, persisted product schema, runtime version, native session, model input, retry or timeout change.

## Exact implementation

A. Return the optional diagnostic selection through ...(options.diagnosticHostEntry ? { hostBuildId: owner.buildId } : {}) from the actual fixture builder, and carry fixture.hostBuildId in existing proof evidence outside the SHA-only pins object. Keeping this property optional preserves the existing readSavedDesktopFixture():Fixture and other reconstructed ordinary fixtures; no new required field is fabricated for retained artifacts. The shared reader chooses the captured evidence value, with undefined/absent old ordinary evidence retaining the exact existing real-Host default. Accept only the two existing closed TEST build IDs; null and other invalid explicit values refuse. Pass that exact selection into assertScope's full owner equality; descriptor expectedBuildId continues to match the same owner. Diagnostic selection requires no Runtime and requireCrossTeam=false. It cannot qualify Cross-Team/native input policies or owner-routing continuation.

B. The oversized-comment seeder takes the actual finite fixture (root, node, hostBuildId and original profile/descriptor pins) plus the existing task ID/subject. Its sole backend-smoke caller passes that same fixture without an extra line or recomputed pins. Capture root/node/optional hostBuildId and both expected pin strings before the first await. Pass a new pair of those captured strings to readDesktopTaskBoardFixture before lease acquisition; every later check uses the same captured values. A later mutation of fixture.pins cannot replace the expected original. Preserve the exact TEST base task, TEST-human principal, 600,000 UTF-8 byte comment, existing single command and completed-receipt requirement. The base task has no native delivery adapter; do not copy the separate MCP author correction into this case.

Under the existing ProfileWriterLease, immediately before constructing/mutating the Team Owner, synchronously reread the pinned profile and descriptor bytes, compare the profile to the already qualified original, and observe the same captured unopened Runtime rows. There is no await between that final guard and the synchronous original command. Repeat those checks before returning the proof after async product/proof reads. Lease release stays in the original finally. The Runtime observation establishes the existing unopened/released constraints and the same bounded projection; it is not a claim of byte-identical Runtime storage. Any byte-identical storage claim in qualification must use actual full stored bytes.

C. At entry to prepareDesktopOwnerRoutingContinuation, capture root/node/profilePath/descriptorPath, both expected pin strings and a shallow snapshot of its string-valued appEnvironment before any await. Use those captured coordinates for reads, the returned original observer and deliberate later install. The returned original observer also uses captured profileSha256, never a later hash of the publicly returned mutable Buffer. The install still replaces its descriptor SHA explicitly; do not compare the old descriptor after that intentional switch. Immediately after the two existing retained-buffer reads, assert digest(originalDescriptorBytes)===captured descriptorSha256 and digest(originalProfileBytes)===captured profileSha256. Keep the parsed equality and all ownership/currentness guards. Retain exactly those checked buffers in the existing continuation artifacts and final original observer.

D. Preserve Goal56b2/adb97's real MCP correction (large comment authored by actual Alice plus completed-phase assertion). That separate original test can refuse a 270KiB owner notification before any publication; its reserved commentId is not publication proof. No speculative cache clock change/test and no weakening of comment paging assertions.

## Review and physical qualification

Recheck the six exact callsites on the actual combined checkout, ordinary TypeScript/format results and final physical line counts. Proposed unformatted counts against 3e are 798/769/492/222/794/231; they are not final gate evidence. Stage1 backend-smoke is already800LF, so keep its sole caller change at the same line count. If ordinary formatting reaches a cap, use meaningful existing-module factoring; no line compression, new exception or modified frozen allowance.

Use a finite disposable TEST fixture driver with the actual built Host exports, the already pinned local Node/executable inputs, actual writer lease and actual FileRuntimeStore; no provider process/model allocation. Cover original runtime-free real Host, explicitly selected runtime-free diagnostic Host, original two unopened Cross-Team policies and one canonical completed large comment. Confirm original profile/descriptor pins and exact task/comment command; compare full actual Runtime records for any storage-preservation assertion.

Negative controls: wrong profile/descriptor pin, arbitrary/foreign owner, wrong build ID or forged diagnostic selection, diagnostic with Cross-Team Runtime, extra/changed lead or account/executable policy, existing opened/owned Runtime, and changed physical profile/descriptor before the final leased mutation. None may create the large-comment command or authorize native work. For owner continuation, replace each file by semantically equal whitespace-changed bytes at the retained read, including a simultaneous change of the mutable input pins object; the exact retained-buffer hash must reject before creating owner B or writing backups. Preserve existing parsed-scope and original-observer controls. Use ordinary built-in test interception only to place the race; retain actual filesystem and production functions.

Run the relevant existing finite owner-routing/reader checks, normal lint and 800LF guard, then the existing Desktop CI lane on the exact combined source when its ordinary workflow runs. A finite driver or a historical lane is not a current Desktop PASS. Preserve the genuine/native budgets and all current unknown outcomes.

## Publication order

Independently review this plan and source candidates twice (callsite/compatibility, then adversarial originals/custody). Commit/publish the plan through normal hooks first. Apply the bounded six-file change, run finite qualification and final source guards, and publish only the verified exact tree through expected-head nonforced CAS. No mutation while the execution environment is unavailable. Final integrated CI and remaining native gates stay explicit.

## R5 independent review correction

Provider source review found that copying only the pins object left expected digests mutable across awaits. Root also found readSavedDesktopFixture's explicit Fixture return without a build ID. R5 captures expected strings/coordinates before awaits and keeps the newly selected diagnostic property optional; it also refuses explicit null build IDs. Provider independently source/design approved the exact amended six paths, including the final captured-pin observer substitution. Root reviewed the caller and compatibility boundaries separately. These remain source-level results pending ordinary compile, formatting and tests, not execution results. A finite mutation of the returned Buffer together with a physical replacement must not rebind the expected original.
