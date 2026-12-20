# Original Alice/Bob reply correlation — finite repair plan R2

Status: concrete source candidate and review plan only. No repository edit, execution, new native invocation or publication is claimed. Baseline: 1c34c79f7c54b2722a57980728686f026052c562. Recheck the exact merged source before normal implementation.

## Evidence and behavior

The actual settleMessages collector in scripts/e2e/opencode-alice-bob-local-model.mjs filters CHALLENGE replies by sender, recipient and expected ACK text before hasCommittedPeerRead checks replies.length === 1. A second physical row linked by the same relayOfMessageId but carrying different text is excluded prematurely; the surviving expected reply can falsely satisfy the uniqueness proof. Conversely, an unrelated same-text ACK can incorrectly prevent settlement. settleSeed also filters correlated rows by sender/recipient/source before its single-row assertion, so malformed correlated alternatives can disappear there.

The repair collects every object with the exact original relayOfMessageId from the original recipient inbox before content validation. It does not treat that correlation alone as a committed reply. The existing hasCommittedPeerRead still requires exactly one physical reply, the original completed model-directed tool action, exact sender/recipient/text/source, current nonce, ledger message/inbox/correlation, read commit, acceptance and independent silent-ACK native child facts.

## Exact manifest

Two existing executable/source files: scripts/e2e/opencode-peer-read-proof.ts and scripts/e2e/opencode-alice-bob-local-model.mjs. One existing test: test/scripts/opencodePeerReadProof.test.ts. One new repository plan document. No new executable module, persisted schema, workflow, native process, timeout, retry, model turn or provider budget.

Move the finite correlation operation into selectCorrelatedPeerReplies in the existing proof module. Invalid original IDs return an empty set. Select objects by exact correlation only and preserve their object identities. Call that same selector from both settleSeed and the CHALLENGE branch of settleMessages. Keep physical seed/challenge/ACK discovery, receiptFor scoping, all completed-tool and terminal checks, four original peer inputs, two human reports and original Stop/cleanup unchanged.

## Qualification before publication

Extend the existing suite with actual selector plus actual hasCommittedPeerRead composition for seed/challenge in both directions. Prove an unrelated equal-text row does not interfere, one exact original remains accepted, and an extra same-correlation row with changed text, sender, recipient or source prevents completion. Preserve the physical input array/objects. Invalid original IDs and malformed unrelated rows cannot collect an accidental undefined correlation. Existing silent ACK/receipt/native-child negatives remain.

Run the existing finite Vitest file with the pinned Main/Vitest Node and ordinary project configuration after normal formatting. Inspect actual script callsites and finite diff; run relevant existing lint and source-line guard. No fresh native Alice/Bob canary is authorized by this plan, and finite helper results do not qualify the end-to-end native scenario.

Publish the reviewed plan through the ordinary repository hook path before implementation, then execute the finite checks and publish the exact verified code tree with expected-head nonforced CAS. The final integrated CI remains a separate required gate.

## Independent source/design review

frontend_parity independently read all three original files at the fixed baseline and approved the selector plus both exact caller replacements. The review confirms the existing independent tool/action/ledger, seed summary and silent-ACK child checks remain. It approves the described finite regression semantics; final full formatted test bytes, typing and execution remain unqualified. Root separately reviewed those source boundaries and assembled the concrete three-file candidates. No historical native result is transferred to this repair.
