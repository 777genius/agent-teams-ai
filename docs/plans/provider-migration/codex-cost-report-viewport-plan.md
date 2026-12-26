# Codex cost proof: open the existing full-screen viewport before expanding the original report

Status: bounded proposed fixture correction; no implementation or execution qualification. Publish the reviewed plan before applying its source changes.

## Observed failure and scope

The actual Goal `4b525710b16dd29f40756044b78b6a81f2493fe3` Linux emulated Codex job `141107546623` in run `46186516719` obtained the original `/cost` report, then failed `UI scroll timed out: original Codex /cost report header; no effect retry`. Its original artifact `15281454383` (ZIP SHA256 `bddce7d8588ac09027ee7843e73caae2adb29738537bb3e12f690b630390054b`) preserves the INCOMPLETE receipt and screenshot. The receipt shows the same exact original message selector and twelve bounded wheel observations: the first has deltaY=-80, followed by eleven with deltaY=0. The screenshot shows the persistent Goal panel and Composer leaving only a thin clipped message viewport. This establishes a failure of this visibility preparation sequence; it does not establish a provider command, persistence or native process failure.

The existing helper already opens Full Screen, proves every fragment of the exact original reply, captures the screenshot and restores the prior layout. It currently tries to expand the report first, requiring its entire header to fit in the small viewport. Move the existing expansion block after the existing Full Screen read/open gate. Keep the exact original message ID/card uniqueness, expanded attribute checks, one ordinary header click, all full-screen state checks, actual fragment visibility proof and layout restoration. Observe the card after the layout change so a stale DOM node is never retained.

## Exact implementation boundary

- `scripts/legacy-agent-host/desktop-native-commands-ui-proof.ts`: reorder only the existing `captureDesktopCodexCostReply` phases and ordinarily format that changed function. Do not change Send, business commands, CDP ownership, click/scroll implementation, wheel budgets, read deadlines, failure cleanup or the provider/runtime fixture.
- `test/scripts/desktopReplyVisibility.test.ts`: extend the existing finite viewport tests to invoke the real cost helper, real UI controls and real reply-fragment evaluator against a controlled DOM and explicit geometry. Simulate only the test transport delivering mouse releases and browser layout, as the existing test already simulates layout. Cover a collapsed header taller than its sidebar viewport, an already expanded report and an already full-screen report. Verify original report identity/content, exact control click counts, one screenshot only after full visibility, prior full-screen-state restoration and zero business-command transport. Include original-card ambiguity or changed original ownership refusal without a screenshot or fallback target.

Preserve every existing test assertion. The clipped-header case must produce a behavioral failure against the unchanged helper; import errors or missing API failures are not RED. A finite DOM test cannot establish Chromium layout or a native end-to-end PASS.

## Review and qualification

Root reviews the complete existing helper, actual CI receipt/screenshot and UI-control visibility rule. Independent source review checks the exact plan and candidate. Publish the plan, then apply the two reviewed paths, run the complete existing test file with its original configuration/deadline, canonical Host-script types, applicable normal lint/format, whitespace and unchanged production source-size guard. Keep all failed or resource-incomplete checks explicit. The actual ordinary current-source Codex Desktop workflow remains the required end-to-end gate. Do not resend `/cost`, substitute a successful reply, hide the Goal panel, change product state, manually rerun/dispatch/cancel CI, or claim native/vendor qualification from finite tests.
