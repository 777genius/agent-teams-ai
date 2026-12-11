# Inflight implementation qualification

## Final delivery qualification — 2026-12-08

**PASS — product integration merged and post-merge gates verified.** This section and the final acceptance table supersede all historical candidate statuses below. The historical failures remain evidence, not current blockers.

| PR | Qualified source HEAD | Protected squash merge |
| --- | --- | --- |
| [Producer #3](https://github.com/777genius/pr-monitor/pull/3) | `796bb8576836bfbdcc3eb77005035527cb5b1dc6` | `605c45e015b12c34608c98bbfa5a6e61bd0b3e92` |
| [Producer #4](https://github.com/777genius/pr-monitor/pull/4) | `656e1bde6b723aafa5c347319e58ab444b3c568d` | `9adb90cd5d42313d3fefab1f7bcda545cef9906d` |
| [Desktop #1339](https://github.com/777genius/agent-teams-ai/pull/1339) | `0b2f35cd13f7fbafc20c859843cd8bae14c5ea16` | `94ab220c1e3cc13a014153b32825a81e2d18610d` |
| [Desktop #1377](https://github.com/777genius/agent-teams-ai/pull/1377) | `f6687adc1a2722cb94bb8c9f71b1ab77dde87698` | `c5775bcaa44213c2be08f1c683da2e42bcca00ee` |

Producer #3 [source CI](https://github.com/777genius/pr-monitor/actions/runs/47395494396), [publisher](https://github.com/777genius/pr-monitor/actions/runs/47395482669) and [main CI](https://github.com/777genius/pr-monitor/actions/runs/47517527597) passed. Producer #4 [source CI](https://github.com/777genius/pr-monitor/actions/runs/47612575312), [publisher](https://github.com/777genius/pr-monitor/actions/runs/47612570186) and [main CI](https://github.com/777genius/pr-monitor/actions/runs/47715486644) passed (three OS lanes and required gate). The installed 0.2.0 cohort is source-pinned to #4's qualified source HEAD, not its squash SHA. Published artifact commit `9e5d6e68ef048da22df11b2d2b3663dcd42eaff6`, tree `110e9c2db51e3a4e30adf5c38c94491201bb5d05`. The consumer manifest's three SHA-256 values are:

- Core: `f145a48060463dee3825da16c7881a10cd1149191577c19ee0bfd67f4b532b02`.
- GitHub: `b9d6421a6981b27427aa14bc6fb235e79b5a09e1785d41cca1ad32d130110fac`.
- React: `6bc720c7cfd083ad01f2cd8ba0b62daa1f0a201a34ecdd464bf516f8d62ac424`.

Desktop #1339 [PR Full CI](https://github.com/777genius/agent-teams-ai/actions/runs/47717421099), [main Full CI](https://github.com/777genius/agent-teams-ai/actions/runs/47718191611) and [main CodeQL](https://github.com/777genius/agent-teams-ai/actions/runs/47718191575) passed. Its [native artifact 16024942129](https://github.com/777genius/agent-teams-ai/actions/runs/47717421152/artifacts/16024942129) (SHA-256 `c943ad9e58656121a978075aa388417ab673c85cab8453161b0adc8a798bf471`, 409 entries, 283 PNGs) passed CLI 26/26, Device Flow 28/28, paired gallery and E18. Its [packaged run](https://github.com/777genius/agent-teams-ai/actions/runs/47717421111) had four successful platforms but reproducibly failed Windows ARM64 E11/E12, including its targeted retry. That aggregate was not PASS. #1377 closes that gap; the old failures are retained in the [diagnostic record](https://github.com/777genius/agent-teams-ai/pull/1339#issuecomment-7477477828).

### Exact final Desktop candidate

#1377 fixes bounded current-session Windows process discovery and traversal through already-selected intermediate shells without weakening owner/CWD/identity/command-line admission, and prevents the cohort updater from recreating/mutating a moved ref or pushing to protected main. The six-file diff excludes dependencies and Agent Runtime. Substantive review, bounded Git race tests (14/14), fixture process tests (3/3), worktree assertions (6/6), and actual native/packaged acceptance are recorded in the [review evidence](https://github.com/777genius/agent-teams-ai/pull/1377#issuecomment-7492621733) and [qualification comment](https://github.com/777genius/agent-teams-ai/pull/1377#issuecomment-7493370775). All five inline threads are resolved. The owner waived independent formal APPROVED, not substantive review or required checks. No self-approval or protection bypass.

- [Full CI 47965719963](https://github.com/777genius/agent-teams-ai/actions/runs/47965719963): 11/11 applicable jobs successful, including all four test shards, three lint jobs and Full qualification. Four inapplicable jobs skipped by design, not PASS.
- [CodeQL 47965719899](https://github.com/777genius/agent-teams-ai/actions/runs/47965719899): both analyses successful.
- [Native Electron E2E 47965719891](https://github.com/777genius/agent-teams-ai/actions/runs/47965719891): [artifact 16136076572](https://github.com/777genius/agent-teams-ai/actions/runs/47965719891/artifacts/16136076572), SHA-256 `fd319ab4bec23c7934cafc95a3f044c539a6c8578236541b7385087670f12243`, 409 entries. CLI 26/26; Device Flow and system keychain 28/28; paired visual 67/67, tooltip families 40/40, equivalent triggers 2/2, keyboard accessibility correction 1/1; zero masks and geometry errors; maximum changed-pixel fraction 0.0034184 below unchanged 0.005. Actual image review and independent pixel recheck recorded during qualification. E18 current → previous → recovered consumer PASS. Native preflight 725 tests passed.
- [Packaged run 47965719964](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964): classifier, five genuine packaged lanes and full aggregate all successful. Each artifact was checked during qualification for digest, CRC, 53 entries and 27 unique successful checks (135/135 total). E17 packaged renderer loads original board/CSS/font offline.

| Platform | Final artifact / receipt | SHA-256 | Result |
| --- | --- | --- | --- |
| Windows ARM64 | [16142441587](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964/artifacts/16142441587) | `3359da7f8a4de8ae95a51e4d42e15d2876f69df066782e45dc6b6858032de99d` | 27/27 PASS |
| Windows x64 | [16140491591](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964/artifacts/16140491591) | `de973e126720545ff48021892aebebbb115569dcb0e2b6ec0331ff81a3d27f48` | 27/27 PASS |
| macOS ARM64 | [16154358111](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964/artifacts/16154358111) | `170c3e325be53311f8e4e8e201d9e69d8d87beb53f6c5998467e20462efc0d3c` | 27/27 PASS |
| macOS x64 | [16158195478](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964/artifacts/16158195478) | `5799b35a9ac4ee85071f4c370ec91b9a729690d47f0cf22e8bf0ab9a700a064f` | 27/27 PASS |
| Linux x64 | [16143890631](https://github.com/777genius/agent-teams-ai/actions/runs/47965719964/artifacts/16143890631) | `0421e3d7976d083021a1da3ba31eb85658b3ccc99fdae3a7edba6a512bd03f7b` | 27/27 PASS |

Windows ARM64's E11/E12 receipt proves real same-worktree Node seed and non-seed cmd.exe sibling under the selected intermediate shell, matching worktree ID/tool/command, other-worktree exclusion, actual start/stop/restart continuity and read-only Git witnesses. The pre-sync source `2b98a9e4d0e8e64e6cc7598db08cd56094d40731` also passed native and all five packaged lanes; its artifacts are historical, not substitutes for the final synchronized head. Artifacts above have finite retention; the IDs and digests record evidence identity.

### Resulting main

Merged 2026-12-08 at 11:33:20 UTC. Final qualified base `8f2e5a3a27a674946049fb5737e29bdcae24baf7`, synthetic merge `1230160561390c47757b48033bebbe91610dbefa`. All six changed Git blob SHAs match that qualified synthetic merge and source HEAD exactly in actual squash commit `c5775bcaa44213c2be08f1c683da2e42bcca00ee`. The main tip was independently fetched at that commit after merge.

- [Main CI proof 48050896184](https://github.com/777genius/agent-teams-ai/actions/runs/48050896184): plan, validate, Task change ledger Windows smoke and Full qualification successful. Push-path lint/test matrices and other inapplicable lanes intentionally skipped; the complete lint/test matrix was qualified on the content-equivalent PR head, not rerun on main.
- [Main CodeQL 48050896111](https://github.com/777genius/agent-teams-ai/actions/runs/48050896111): 2/2 successful.
- [Automatic main cohort verifier 48050896132](https://github.com/777genius/agent-teams-ai/actions/runs/48050896132): successful. Actual execution log reports `COHORT_BRANCH_WRITABLE: false`, the expected main tip above, and “Vendored PR Monitor cohort and lockfile already match the pinned producer artifacts.” No changes, push or recreated branch.
- Dependency Review is not applicable to #1377's six-file diff (no manifest or lockfile changes). The actual workspace dependency audit in both PR and main validate jobs passed the existing policy: 0 high, 0 critical, 64 moderate, 16 low, 0 info; **not zero vulnerabilities**. No dependency edits or audit policy changes were made.
- Packaged workflow is PR-only. Neither a packaged nor a separate native E2E run on main is claimed; final native/packaged proof is from the content-equivalent PR candidate. Fixture-provider evidence does not imply a production account grant, live deployment or release.

## Evidence and delivery rules

Qualification belongs to an exact commit. The final Desktop candidate is [PR #1377](https://github.com/777genius/agent-teams-ai/pull/1377); the earlier #1339 checkpoints below are historical. All dated sections below are last-observed evidence snapshots; a green step, an older HEAD, a skipped matrix or a metadata-only workflow cannot qualify later code. Historical references are retained for diagnosis, not as current gate status.

The owner explicitly waived an independent third-party GitHub `APPROVED` review and a separate owner gallery signoff for this integration. Substantive source review, fixes and inspection of the actual gallery remain part of the work. Required CI/security checks and protected squash merge remain mandatory.

Producer [PR #3](https://github.com/777genius/pr-monitor/pull/3) was squash-merged at `605c45e015b12c34608c98bbfa5a6e61bd0b3e92`. Its post-merge [CI 47517527597](https://github.com/777genius/pr-monitor/actions/runs/47517527597) completed successfully. The previous immutable 0.2.0 cohort was built from `796bb8576836bfbdcc3eb77005035527cb5b1dc6`; its artifact source must not be rewritten to the squash commit. Normal Producer [CI 47395494396](https://github.com/777genius/pr-monitor/actions/runs/47395494396) and [publisher 47395482669](https://github.com/777genius/pr-monitor/actions/runs/47395482669) qualified that historical cohort. The successor import is recorded below and in [`vendor/pr-monitor/manifest.json`](../../vendor/pr-monitor/manifest.json).

### Tooltip correction after the Producer merge

The native gallery exposed source corrections after Producer PR #3 had merged. The historical continuation was [Producer PR #4](https://github.com/777genius/pr-monitor/pull/4), source `656e1bde6b723aafa5c347319e58ab444b3c568d`. Its parent `5018c80d15c88bb387eb6bef29ab967c4a5f8e2a` and preceding `5174af04c4074d8e8a96f9ac989990049f622f96`, `b5df1314fe4f542e2743e36a228df9a6c66ec4df`, `e4558adcbb69c18c59a081dd4ef51bb8fac5da10` and `cb05740e1a103eb7f130798587fe55ff8ff9e221` preserve the merged main and previous qualified source ancestry without rewriting the old immutable cohort. Independent review covered the fractional containing block, borders, scrollbars and existing collision middleware; the later freshness correction and Windows qualification fix are recorded below.

The first successor's three-OS [CI 47557783697](https://github.com/777genius/pr-monitor/actions/runs/47557783697) and [publisher 47557704078](https://github.com/777genius/pr-monitor/actions/runs/47557704078) passed build/typecheck and failed on the same five typed-lint findings. Source `e4558adc…` corrects those findings and refreshes the exact source custody; the geometry and test assertions are unchanged. Its focused local checks passed pinned typed lint (two files, 200 rules, zero diagnostics), strict TypeScript 7.0.2, nine production-middleware geometry regressions, four replay/tamper regressions, the actual 146-file source replay and pinned formatting. The original source pin remains `55f9859add5a5e968b5af95940d7ab7524abef64`; the adaptation-patch SHA-256 is `22809414f8d5a8c106f4bae276db86045561c9d529f8697fd09126e1e620d491`.

The earlier complete local `pnpm check` attempt stopped before its declared steps in the existing ignored `bun@1.4.3` build-policy preflight; no build policy change was retained. The actual [immutable publisher 47562655923](https://github.com/777genius/pr-monitor/actions/runs/47562655923) completed SUCCESS, including full source qualification, replay, packing and publication. In [Producer CI 47562660737](https://github.com/777genius/pr-monitor/actions/runs/47562660737), Ubuntu and macOS completed SUCCESS; Windows passed typed lint, typecheck and all 252 tests, then failed when the isolated packed-consumer installation exceeded its existing 180-second subprocess limit. This is not an all-platform Producer PASS.

Source `b5df1314…` adds a four-file packed-consumer diagnostic correction after that actual Windows failure. It retains captured stdout/stderr and identifies each child stage, elapsed time, exit status and signal. The original executable, arguments, working directories, strict peer installation, 180-second production deadline and consumer/SSR assertions remain unchanged. Three actual-child regressions cover nonzero exit, timeout with captured progress and failed launch with absent streams. Independent review found no blocker; Node 24.22.3 regressions (3/3), strict TypeScript 7.0.2, pinned typed lint and formatting passed. Product package source, custody and dependencies did not change. Its [publisher 47569946659](https://github.com/777genius/pr-monitor/actions/runs/47569946659) passed strict typing and typed lint, then failed the Foundation tooling dependency boundary because the new helper imported `node:perf_hooks`; packing and publication were skipped. The [three-OS CI 47569951047](https://github.com/777genius/pr-monitor/actions/runs/47569951047) was queued at that observation.

Source `5174af04…` removes only that import and uses Node’s existing global `performance.now()` API. The timing calculations, child invocation, deadlines and assertions remain unchanged. Independent review found no blocker. The three actual-child tests, strict TS7, typed lint and formatting passed. The real Foundation 4.1.0 source-dependencies capability, composed with its canonical readers/schema validator and the unchanged full eight-root policy, reported zero diagnostics; an exact archive of published `b5df1314…` reproduced precisely the original one-error tooling violation. The [immutable publisher 47576364719](https://github.com/777genius/pr-monitor/actions/runs/47576364719) subsequently completed SUCCESS with the full source gate, 252 package tests plus three diagnostic regressions, Foundation architecture, packed-consumer/SSR validation, original replay and publication. The isolated install stage completed in 4,216 ms on that Ubuntu publisher. The separate [three-OS CI 47576372320](https://github.com/777genius/pr-monitor/actions/runs/47576372320) subsequently completed SUCCESS on Windows, macOS and Ubuntu, followed by its Required checks gate. Each lane's actual log and source checkout were independently verified. Those results qualify `5174af04…`; the later `5018c80d…` source requires its own runs.

Desktop `757a53cf…` consumed the cohort pinned to `5174af04c4074d8e8a96f9ac989990049f622f96`, artifact commit `66253b683c224843127e64ee9f527c4ee20b35c4`, tree `4b2590f8d4fd6f18c76530c253ea442482c73922`. All three archive identities, SHA-256 digests and Git blob identities were independently verified against the immutable manifest and SHA256SUMS. All three archives are byte-identical to the preceding verified `e4558adc…` publication; the intervening corrections affect Producer tooling only. Core and GitHub archive bytes remain unchanged from Desktop's previous cohort; the React archive SHA-256 is `b9c51d2bd85af190edcb087e3c8f2b0b17d8f54ee3cf6d495410f88372080df6`. The packed tooltip helper matches the reviewed compiled source after excluding only its source-map comment. Desktop's pinned pnpm 11.22.0 genuinely regenerated the lock for these exact archive bytes in one bounded attempt; the only lock change is the React archive's SHA-512 integrity. Package versions, dependency declarations, workspace policies and all unrelated lock content remain unchanged. The actual native and packaged results for that import are recorded below and do not qualify a successor cohort.

## Inspected Desktop evidence — 11361684

Desktop `113616841160b4f23e2539ef6d7717bed4fb6c45`, tree
`25e71b8b914cee628d9eb77567ae56c53272562f`, retained Producer source
`656e1bde6b723aafa5c347319e58ab444b3c568d` and the genuine root lock recorded below.
Its [native run 47634999773](https://github.com/777genius/agent-teams-ai/actions/runs/47634999773)
completed with a failed final gate. Actual CLI and Device Flow/real keychain receipts
passed 26 and 28 checks respectively; E18 current → rollback → recovery passed.
The paired receipt is `passed: false` with zero completed checks. No paired PNG,
comparison gallery or retained rendering-policy receipt was produced, so the
67/40/2/1 visual matrix was not reached.

The complete native log identifies an `EEXIST` exception while a generated main
chunk attempts to create `visual-rendering.json` again. Rollup's `output.banner`
runs in imported chunks as well as the entry module. The reviewed correction
records successful rendering/window initialization once in that browser process,
after the exclusive receipt write and readiness subscription succeed. Repeated
chunks validate their fixture identity and current text policy; the original
window remains single even after readiness or its eventual close. First-init late,
conflicting and unapplied settings, and an existing receipt file, still fail.
Regressions execute the actual generated banner repeatedly in one VM and retain
the failure of an unsuccessful first receipt write. Actual successor native and
packaged evidence remains required; acceptance counts, thresholds and masks are unchanged.

The [sanitized artifact 15982552749](https://github.com/777genius/agent-teams-ai/actions/runs/47634999773/artifacts/15982552749)
is 7,954,711 bytes with SHA-256
`2483822ba35b626e8a457484dac28cff74a58ea0d0a5f709ab585805c9210f29`.
It contains 112 members and 75 PNGs from the completed journeys, with no paired gallery.
The exact full log SHA-256 is
`4aa1d9fba75857c3f0f43f8771298f2a40f96867c584bd8f90c709fb7d725fbe`.

For this failed native head, [CodeQL 47634999651](https://github.com/777genius/agent-teams-ai/actions/runs/47634999651)
completed both language analyses and processed uploads. A fresh authenticated PR
alert view, bracketed by unchanged head/base/merge metadata, showed zero Open and
five Closed alerts. Closed is the observed UI label, not a claim that every closed
alert is fixed. [Dependency Review 47634999620](https://github.com/777genius/agent-teams-ai/actions/runs/47634999620)
passed the unchanged changed-dependency policy. Neither result clears the separate
Landing workspace audit or qualifies a later source commit.

## Inspected Desktop evidence — 8fe54d27

The first normal attempt of [native run 47623436292](https://github.com/777genius/agent-teams-ai/actions/runs/47623436292) completed **FAILURE** at Desktop `8fe54d271ab066a5884e4946b097b3f957eb9498`, tree `a0a687733aa2470b6055f1511c09dcee47d2a794`, using Producer `656e1bde6b723aafa5c347319e58ab444b3c568d` and the genuine root lock recorded below. The actual CLI and Device receipts report 26 and 28 successful checks, including the system keychain; the actual E18 current → rollback → recovery result is successful. The final native gate explicitly records CLI/Device/rollback success and visual failure. The failed paired receipt retains its three completed prerequisite checks and does not claim the three E10 completion checks.

The complete visual matrix contains 67 strict pairs, 40 tooltip families, two equivalent triggers and one passing accessibility correction. Exactly 66 strict pairs pass. `32-freshness-focus` fails with 6,318 of 1,252,920 differing pixels, fraction `0.005042620438655302`, and zero geometry errors. The strict channel delta 16, fraction 0.005, one CSS-pixel geometry bound and empty mask list remain unchanged. [Artifact 15979379436](https://github.com/777genius/agent-teams-ai/actions/runs/47623436292/artifacts/15979379436) is 43,530,404 bytes with SHA-256 `e0c7003b481d275790d0508bea92fe7fcf1650a8df1457514c2894717f91ff39`. Its independently verified extraction has 407 members and 282 PNGs, including 204 distinct visual PNGs. Recomputing the actual source images, decoded diff images, geometry, tooltip content and matrix summary reproduces the recorded failure exactly.

The actual failed original, embedded and diff images were opened and independently reviewed. Both boards have the same scroll position and font bytes. The freshness tooltip's natural widths are 247.15625 and 247.546875 CSS pixels; their native integer widths place its left edge at 1331 and 1330 respectively. Its declared Desktop terminology remains truthful. A diagnostic partition attributes 4,263 changed pixels to the tooltip envelope, 2,024 to the first two Shipping tracks, and 31 elsewhere; no region is excluded from acceptance. The Shipping pixels are identical within each renderer between this capture and the following Refresh capture. Three unchanged labels have equal background/foreground colors and nearly identical coverage centroids, but their edge-channel coverages strongly support grayscale rasterization in the original and LCD/subpixel rasterization in the embedded board. This diagnoses a rendering-environment difference; it does not establish a future PASS or justify changing the original-compatible tooltip positioner.

### Paired text-rasterization correction

The follow-up changes only the visual fixture's shared Electron main-process setup, its actual receipt validation and the associated source regression/documentation. Before readiness, `originalWindowBanner` requests `disable-lcd-text` for both subsequent windows. It rejects late setup, an opposing `enable-lcd-text` switch and failure to observe the requested switch. An exclusive owner-only receipt records the requested mode, actual switch presence, pre-ready timing and shared main-process PID; the paired runner validates and copies the exact bytes into its gallery. The existing separate original build, production renderer, CSS, terminology, font/cohort archives, lockfile, screenshot capture/comparison code and strict acceptance gates are unchanged. CLI, Device Flow and packaged launches do not inject this visual-only banner.

The existing eight-module native harness regression command passed **64/64**, with zero failures, cancellations or skips, on the frozen correction. Strict TypeScript 7 checking of all four affected source modules and their import graph, targeted fast lint, formatting and whitespace checks passed. Independent technical review found no blocker. These source checks and the installed Electron 44.10.1 binary's switch string do not prove its native rendering effect. The corrected commit still requires its own actual native gallery, five-platform packaged results, required CI/security and normal protected delivery. The original remains pinned to `55f9859add5a5e968b5af95940d7ab7524abef64`.

For `8fe54d27` itself, [cohort refresh 47623433696](https://github.com/777genius/agent-teams-ai/actions/runs/47623433696) completed a verified no-op. Both [CodeQL analyses 47623436185](https://github.com/777genius/agent-teams-ai/actions/runs/47623436185) completed and uploaded successfully; the separate check reports no new alerts in changed code. Complete current branch alert state remains unverified because the authenticated security view is unavailable. [Dependency Review 47623436222](https://github.com/777genius/agent-teams-ai/actions/runs/47623436222) passed the changed-dependency check under the unchanged base policy. Neither result clears the previously observed four HIGH Landing audit records; the prepared four-file correction remains outside approved scope under §12.20. The full-CI planner selected full qualification, while remaining full-CI, OpenCode and packaged lanes were still pending at this checkpoint. These results qualify only their stated scope and source, and are not transferred to the follow-up commit.

## Inspected Desktop evidence — 757a53cf

The [native run 47587633549](https://github.com/777genius/agent-teams-ai/actions/runs/47587633549) executed against Desktop `757a53cf044eccbbe191a002801a0dd7cdc68770`, tree `a7bb673b03d134b7bbadaf517fe757b0a8f2426b`, with the `5174af04…` Producer cohort. The actual CLI receipt passed 26 checks, backendless Device Flow passed 28 checks including the system keychain, and E18 current → rollback → recovery passed with the expected input hashes and continuous preferences. The overall native result is **FAIL**: the complete gallery executed all 67 strict pairs, 40 tooltip families, two equivalent triggers and one accessibility correction, but 13 pixel pairs failed. A normalized green `continue-on-error` step does not override the failed visual receipt and final gate.

The [native artifact 15964434913](https://github.com/777genius/agent-teams-ai/actions/runs/47587633549/artifacts/15964434913) was verified at 42,498,993 bytes with SHA-256 `44145a29a6eb08e2183b74f9a64d92fa1c50fd0a6f6e7e0135b1060fabdf1f2e`. All 406 extracted members, ZIP CRCs, 204 referenced PNG dimensions, source/cohort identities and both owned-font digests were checked. Independent visual review opened every failed original/embedded pair, seven passing risk pairs and the accessibility correction. This is an inspected failure record, not a passing final gallery.

The late header failures exposed a native keyboard-state mismatch: reverse Tab from the first board control wrapped the standalone window to its last board row. Original scrollTop then became 1,062 while the embedded board remained at zero. The pending harness correction uses forward native re-entry only for that first control and retains the existing reverse route for timeline markers. Supplemental families establish and record the same actual Display-button focus before traversal. Before the two non-tooltip detail captures, native pointer movement leaves the clicked title trigger and the harness waits for visible tooltips to close. These changes do not conceal elements or directly reset focus/scroll state.

Freshness also had a real intrinsic-width difference: 247.15625 CSS pixels in the original and 266.8125 in the host. Reviewed Producer source `5018c80d15c88bb387eb6bef29ab967c4a5f8e2a` uses the concise host labels `Local agents`, `Desktop updates` and `managed locally`, with a 12-pixel facts-column gap scoped to the freshness tooltip. Other tooltip grids, timestamps, source-state branches and the immutable original remain unchanged. The maintained adaptation patch has SHA-256 `4f6e5258b1834dd5d58fc13f33fb1e18da5a59915d54242746ce005e42e4a0f1`; original commit `55f9859add5a5e968b5af95940d7ab7524abef64` and all 146 source mappings remain pinned. The Desktop content expectation accepts only the corresponding exact host-label substitutions.

The `5018c80d…` [publisher 47598914226](https://github.com/777genius/pr-monitor/actions/runs/47598914226) completed SUCCESS with the actual full source gate, Foundation architecture checks, 252 package tests plus three child-process diagnostics, packed-consumer entrypoints/SSR, the original 146-file replay and immutable publication. The separate [three-OS CI 47598918356](https://github.com/777genius/pr-monitor/actions/runs/47598918356) passed Ubuntu but failed Windows at the independent packed-consumer install: the child did not exit within the unchanged 180,000-ms limit and was terminated after 180,405 ms with `ETIMEDOUT`/`SIGTERM`. Its earlier `Done` output is not a successful process exit. The root install used the D: pnpm store while the isolated consumer under the default C: temporary directory downloaded its own dependencies; the consumer's entrypoint/SSR stages were not reached.

Source `656e1bde…` keeps Windows temporary fixtures on the existing runner temporary directory, validates that it is on the checkout volume and outside the checkout, and sets `TMP`/`TEMP` only for that Windows job. The consumer remains independent with fresh node_modules, unchanged strict peer arguments, assertions and the 180-second subprocess limit. The existing publisher path filter also includes `.github/workflows/ci.yml`, so this substantive CI correction receives its own source-bound publication through the normal push event. Independent review and nine local Windows-path model cases passed; these cases are not a native Windows result. Its [three-OS CI 47612575312](https://github.com/777genius/pr-monitor/actions/runs/47612575312) remains a separate required gate for this exact successor source.

The verified `5018c80d…` immutable artifact commit is `ab9fabbecf90b5c5efd723e53dc3cc1a8b99d134`, tree `be6954cb37f018b20d596de10d203aab4edc3c39`. Core and GitHub archive bytes are unchanged from the preceding cohort; the 932,088-byte React archive has SHA-256 `6bc720c7cfd083ad01f2cd8ba0b62daa1f0a201a34ecdd464bf516f8d62ac424`. Independent verification accounted for every archive member and exactly six changed React members: the scoped CSS, compiled freshness/component code and their source maps. The packed original-source manifests and tooltip helper remained unchanged.

The exact `656e1bde…` [publisher 47612570186](https://github.com/777genius/pr-monitor/actions/runs/47612570186) subsequently completed SUCCESS on its first normal push attempt. Its actual checkout and complete log verify the full source gate, zero Foundation diagnostics, 252 package tests, three actual-child regressions, four replay tests, seven architecture tests, packed-consumer entrypoints/SSR and the separate original 146-file replay. The clean consumer install completed in 3,556 ms on that Ubuntu job. Independent verification of the new immutable artifact commit `9e5d6e68ef048da22df11b2d2b3663dcd42eaff6`, tree `110e9c2db51e3a4e30adf5c38c94491201bb5d05`, confirmed its own source manifest and all three complete archives byte-for-byte against the verified `5018c80d…` cohort. This permits the prepared Desktop import of source `656e1bde…`; its genuine consumer lock is recorded below, while the three-OS source gate and fresh Desktop qualification remain separate requirements.

Intermediate Desktop `a571011906fc3443acdb1b65f55a8b7cadaa95e7` imported the verified `5018c80d…` cohort and exact freshness expectations. Its normal push triggered [cohort refresh 47615269287](https://github.com/777genius/agent-teams-ai/actions/runs/47615269287), which completed SUCCESS on attempt 1. The full actual log confirms `pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts` completed in 26.5 seconds using pnpm 11.22.0. The resulting bot commit `5aac6cea88668775c88cbcd8aa861ed6898671e9`, tree `de85b619d1ff8349e76cb6f6e7c28dd9648f6884`, has that intermediate as its sole parent and changes only the React archive integrity in `pnpm-lock.yaml`. The genuine new lock SHA-256 is `9e4a3aee556d26623a461cc98430463c739ec35596f44a63943e3b2415264258`. Independent verification bound the completed run, checkout, command/version, successful push, full commit diff and all three archive integrities. The bot manifest correctly retains source `5018c80d…`; the final `656e1bde…` source pin uses the independently verified byte-identical complete archive set.

The combined final harness files passed all 63 existing Node regressions across the eight workflow-listed modules, with zero failures or skips. Strict TypeScript 7 for all three affected harness modules, targeted fast lint, formatting and whitespace checks passed on the same frozen source bytes. Independent combined source/provenance review and the separate actual bot-lock review found no blockers. Reconciliation to the real bot commit preserved those harness changes and the prepared `656e1bde…` manifest. These bounded local checks and genuine lock provenance do not substitute for the final native, packaged or required full-CI gates.

The combined Desktop candidate requires fresh native and five-platform packaged evidence. Pixel fraction 0.005, channel delta 16, one CSS-pixel geometry bound, empty masks and the full 67/40/2/1 acceptance counts remain unchanged.

Desktop `757a53cf…` [Full CI 47587633481](https://github.com/777genius/agent-teams-ai/actions/runs/47587633481) passed all four actual root Vitest shards (27,154 tests passed; 100 skipped), all three lint lanes and the Windows compatibility lane. Each completed log was bound to the checked-out merge tree, which equals the published Desktop tree. Its [validation job 145909951738](https://github.com/777genius/agent-teams-ai/actions/runs/47587633481/job/145909951738) failed dependency audit on four HIGH records for Vue I18n 11.4.16 (`GHSA-9qc3-h48f-7h96`), all through Landing dependency paths. The subsequent workspace truth gate did not execute. The actual Full qualification aggregate then exited with `Required job did not qualify: validate` in full mode with reuse disabled; its metadata-only step was skipped. The prepared four-file Vue I18n 11.4.25 correction remains unapproved under the full-parity plan's §12.20 scope decision; this audit failure remains a blocker for required qualification.


The `757a53cf…` [packaged run 47587633428](https://github.com/777genius/agent-teams-ai/actions/runs/47587633428) has actual, independently inspected 27-check PASS receipts and successful platform jobs for Linux x64, Windows x64/ARM64 and macOS x64/ARM64. These five platform results do not assert an aggregate-job result or qualify a later Desktop head. Each completed platform loaded the expected 725,924-byte Allo font from the packaged `file://` app with SHA-256 `9fcf83756500769576e7253bc6dac94ddfa16769468faa8edecf416a60b12d8c`; its actual board and scoped tooltip screenshots were opened. The macOS x64 [artifact 15972238313](https://github.com/777genius/agent-teams-ai/actions/runs/47587633428/artifacts/15972238313) is 4,206,553 bytes with SHA-256 `6c01604e277322cef376b81d92f63c0f3934ead43f21e38d637608b39054727b`. The macOS ARM64 [artifact 15973320388](https://github.com/777genius/agent-teams-ai/actions/runs/47587633428/artifacts/15973320388) is 2,931,472 bytes with SHA-256 `d71e41d5c8fbf8edfb56e3d6deb4985b3bc7162119f199ca8e98825f3e60a383`. Both Mac E05 witnesses observed all 303 rows, 31 detail batches, 20 REST reads, one final identity probe and actual last-page scrolling; E16 masked private observations before raw response release and completed without publishing a payload or late UI. The artifact does not record an E05 duration, and these observations are not a causal performance or cross-host prediction. Packaged screenshots do not replace the failed strict paired gallery.

The same Desktop head's [CodeQL run 47587633444](https://github.com/777genius/agent-teams-ai/actions/runs/47587633444) completed JavaScript/TypeScript and Actions analysis successfully. The actual post-analysis PR security view showed zero open and five fixed alerts without suppression or manual dismissal. [Dependency Review 47587633424](https://github.com/777genius/agent-teams-ai/actions/runs/47587633424) passed its changed-dependency check; that does not replace the failed workspace audit. [OpenCode native 47587633614](https://github.com/777genius/agent-teams-ai/actions/runs/47587633614) passed 29/29 checks: three actual native authless local-provider app-service cases and 26 fixtures, with no failed or pending tests. Its source-mode candidate and separately skipped external-provider lane are not packaged SDK delivery or PR Monitor visual proof.

## Inspected Desktop evidence — 3b4e6e7, 2026-12-05

These observations apply only to `3b4e6e754a5c6e8e271b596867abca15c3807b3a`, which still consumed the historical `796bb857…` cohort. They do not qualify the subsequent package import or harness corrections.

| Gate                                                                                                  | Actual observed result                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Native Electron 47560533659](https://github.com/777genius/agent-teams-ai/actions/runs/47560533659)   | Aggregate FAIL. Actual CLI receipt PASS (26 checks), backendless Device Flow/real system keychain receipt PASS (28 checks), E18 current/rollback/recovery receipt PASS. The feature type/security prerequisite passed.                                                                                                               |
| Original/embedded visual                                                                              | INCOMPLETE: 42/67 strict pairs, 18/40 tooltip families, 2/2 equivalent triggers, 1/1 accessibility correction. Seventeen pixel pairs failed; every captured geometry comparison satisfied the unchanged bound. Native hover of the opened marker stopped the remaining gallery because the sticky gutter covered the actual trigger. |
| [CodeQL 47560533585](https://github.com/777genius/agent-teams-ai/actions/runs/47560533585)            | Actual JavaScript/TypeScript analysis completed SUCCESS. The inspected PR-filtered security view showed zero open and five closed alerts. All 42 review threads were resolved, including the last finding automatically resolved by GitHub Advanced Security. No finding was suppressed or manually dismissed.                       |
| [Dependency Review 47560533676](https://github.com/777genius/agent-teams-ai/actions/runs/47560533676) | Actual dependency review completed SUCCESS.                                                                                                                                                                                                                                                                                          |
| [OpenCode native 47560533780](https://github.com/777genius/agent-teams-ai/actions/runs/47560533780) | The actual native job completed SUCCESS for this SHA. |
| [Packaged 47560533693](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693) | All five platform jobs executed. Windows x64, Windows ARM64, Linux x64 and macOS ARM64 completed SUCCESS with inspected PASS receipts (27 checks each), actual packaged renderer/font/portal evidence and verified archive hashes. macOS x64 failed E05 after 12 completed checks when the native board read exhausted its unchanged 30-second deadline. The additional metadata-triggered run is not platform evidence. |
| [Full CI 47560533494](https://github.com/777genius/agent-teams-ai/actions/runs/47560533494) | Plan selected full qualification. All four test shards, all three lint lanes and the Windows task-change-ledger smoke passed. The validation job failed dependency audit on four HIGH Vue I18n 11.4.16 records, all under the unchanged Landing workspace (GHSA-9qc3-h48f-7h96). Required full qualification remains unsatisfied; no unrelated security patch is included in this import. |

The [native evidence artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533659/artifacts/15952875639) was downloaded and verified with ZIP SHA-256 `bb302f4e17e92c0e57036fe0f3cf577fd000a8bbcebb88789c810b9585f666df`. Actual JSON receipts and gallery images were inspected. The normalized success conclusion of a `continue-on-error` scenario step is not evidence of success: its receipt and final aggregate govern the result. CLI initial-read timing was 305 ms to start and 5,268 ms to content; Device Flow recorded 0 ms and 5 ms respectively.

The [Windows x64 packaged artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693/artifacts/15954886471) was verified with ZIP SHA-256 `af9940cfa2ecf0b0e4c60bc1d4e4c9b8b6988535c16dc4916f73c778bd7c6508`. Its actual receipt reports 27 passing checks; initial-read timing was 910 ms to start and 10,440 ms to content. The packaged portal screenshot was inspected. This proves the packaged loading/containment scenario for that SHA and does not replace the strict original/embedded visual comparison.

The [Linux x64 artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693/artifacts/15956445463) was verified with ZIP SHA-256 `fc19c4cfc76dc7c7bf9e0745343595eff270b71a35e1efb95ce7cf969a5bfe6d`; its initial-read timings were 607 / 7,426 ms. The [Windows ARM64 artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693/artifacts/15956356685) was verified with ZIP SHA-256 `ebc232e7b380070423a18ef47b57901f510f6693ca74c50567a9fe9a73bb8f31`; its initial-read timings were 876 / 17,033 ms. Both actual receipts passed all 27 checks, both portal screenshots were inspected, and both loaded the expected packaged Allo font. Windows ARM64 completed the full scenario in 41 min 38 sec without a deadline change.

The [macOS ARM64 artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693/artifacts/15957190532) passed all 27 checks and has ZIP SHA-256 `eaa1e13530c22a30b5ad348dfb3b6416edbbd1a503a16dc89470ddf7f666eeab`; its initial-read timings were 513 / 5,216 ms. The [macOS x64 artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47560533693/artifacts/15956413392) has ZIP SHA-256 `d1b25179e2b28abf3f181af7bf7b4ca80d41d46a48dac2b482891f93bf7d24e1` and an actual FAIL receipt after 12 checks. Its first read had succeeded (1,667 / 18,388 ms), but E05 later aborted after 30.002789123 seconds; the subsequent 90-second UI wait then failed. The screenshot shows the cancelled board. All 31 detail-batch requests reached the provider fixture; those receipt entries precede response construction, so they do not establish completed responses. A preceding held-response revocation had settled and a restored board read had succeeded before this separate E05 request.

### Corrections following the 42-pair gallery

The opened-marker trigger was the correct element, but its entire 8.484-pixel-wide box sat to the left of the sticky gutter's right edge. Vertical `scrollIntoView` could not expose it. The follow-up uses measured native horizontal wheel input in the owned timeline scroller, retains the same target handle, re-enters focus through native keys and preserves strict final hit-testing.

The first tooltip-family traversal used six native Tab steps in the original and nineteen in the embedded board. Every captured `32-…` focus pair then contained the same 1,704 changed topbar pixels, while both boards still showed the full Next-live heading in the preceding capture. This evidence and the root/corner source behavior support a different initial focus state as the cause; the old run did not record that starting focus directly. The follow-up establishes the same actual Display-button focus through native click/Escape before that traversal and asserts the strip remains at its unscrolled baseline. It does not mask the topbar or directly mutate scroll state.

The 0.5% pixel threshold, channel delta 16, one CSS-pixel geometry bound, native focus/hover witnesses and full 67/40/2/1 acceptance counts remain unchanged. These corrections and the new tooltip cohort need a fresh exact-HEAD full run.

Independent source review found no blocking issue in the seven changed harness modules, including the fixture corrections below. The final frozen source passed all 63 Node regressions across the eight workflow-listed files, with no skips, and strict TypeScript 7 for all seven changed modules with unchanged inherited E2E compiler options. Targeted fast lint, formatting and whitespace checks passed; source hashes remained unchanged through the combined validation. The real V8 Inspector tests reproduce the captured opened-marker geometry, verify native wheel/hover input, reject a covering pane or focus re-entry that hides the target, and preserve nonzero Next-live scroll as failing evidence. A separate broad feature-typecheck attempt was terminated by the environment with exit 137; the narrow compile is not a replacement for fresh full feature CI.

### Measured fixture costs after the macOS x64 failure

The raw GraphQL fixture rebuilt its 303-row inventory for each requested detail ID. The follow-up builds one number index per repository inside each GraphQL request and preserves request order, duplicate detail objects, repository separation, phase freshness and unknown-node errors. Against immutable Desktop `3b4e6e7…`, 84 raw inventories, 402 response comparisons and 210 error comparisons across all 21 phases and two identity/state variants were byte-identical. The exact 303-detail / 31-batch response SHA-256 remains `f417808d85b8610ab81c6217e530113752109a776d233a80df8c6e61d1625838`. On local Node 26.12.1, five measured executions changed from 445–508 ms to 31–37 ms. This local CPU measurement does not establish how much of the failing Mac’s deadline it consumed.

A separate bounded experiment compared the immutable six-file CLI fixture graph as direct TypeScript and as compiled ESM using the existing pinned toolchain. Every probe still started a real child process. Local medians were 148.31 / 46.29 ms for the auth-token probe and 121.62 / 44.35 ms for the user probe. All 20 successful calls and four denied controls preserved stdout, stderr, audit bytes and exit status. This establishes avoidable fixture startup work; it excludes Electron, native process tracking and Mac scheduling, so the savings cannot be summed into a claimed native PASS. Product credential checks, concurrency, request/data budgets, the 30-second native deadline and the 90-second UI wait remain unchanged.

The maintained executable-fixture writer now compiles each fixture once into a separate owned directory using the repository's existing Vite-resolved esbuild. ESM splitting retains the lazy repository chunk; every invocation still launches a fresh native child and reads current fixture and credential state. The existing Windows recognized Node shim and path guard, POSIX executable launcher and test-root cleanup remain in place. Actual-child regressions cover concurrent GitHub/runtime builds, paths containing spaces and punctuation, lazy-chunk isolation, denied runtime invocation, and eleven source/compiled comparisons with identical exit codes, stdout, stderr and audits. These comparisons include revoked and restored authorization and HTTP 304, 401, 429 and 503 responses. The fresh native and five-platform packaged runs must still validate the resulting execution on their actual hosts.

## Inspected Desktop evidence — a29a8ee6, 2026-12-05

These observations apply only to `a29a8ee6df6ff067b5bccc590e7a230a36a8b65a`, not to later fixes.

| Gate | Actual observed result |
| --- | --- |
| [Native Electron 47532286555](https://github.com/777genius/agent-teams-ai/actions/runs/47532286555) | Overall FAIL. Actual CLI receipt PASS (26 checks), Device Flow/system keychain receipt PASS (28 checks), current/rollback/recovery receipt PASS. Visual receipt FAIL. |
| Original/embedded visual | INCOMPLETE: 22/67 strict pairs, 2/40 tooltip families, 0/2 equivalent triggers, 1/1 accessibility correction. Seven pixel failures; renderer reload returned to the Desktop dashboard before the remaining captures. No full E10 or E01–E18 aggregate PASS. |
| [Packaged 47532286585](https://github.com/777genius/agent-teams-ai/actions/runs/47532286585) | Linux x64 and Windows x64 receipts PASS (27 checks each). Windows ARM64 and macOS ARM64 FAIL. macOS x64 subsequently failed waiting for the first reader result; its native read had started but had not settled. |
| [Packaged 47532430313](https://github.com/777genius/agent-teams-ai/actions/runs/47532430313) | Metadata-only success; the platform matrix was skipped. Not packaged evidence. |
| [Full CI 47532286724](https://github.com/777genius/agent-teams-ai/actions/runs/47532286724) | FAIL at dependency audit: four HIGH Vue I18n 11.4.16 records in unchanged Landing dependencies (GHSA-9qc3-h48f-7h96). Test shards and lint lanes passed. Required `Full qualification` remains unsatisfied. |
| [CodeQL 47532286615](https://github.com/777genius/agent-teams-ai/actions/runs/47532286615), [Dependency Review 47532286674](https://github.com/777genius/agent-teams-ai/actions/runs/47532286674), [OpenCode native 47532286574](https://github.com/777genius/agent-teams-ai/actions/runs/47532286574) | Completed SUCCESS for this SHA. |

The [native evidence artifact](https://github.com/777genius/agent-teams-ai/actions/runs/47532286555/artifacts/15939423268) was downloaded and its ZIP SHA-256 verified as `ab67c0a87d796e20eb4e85ab3683ee32e66a87f9ce864b06936b1aaa2c5dccf7`. Receipts, screenshots, comparison JSON and original source/font provenance were inspected. The two failed packaged screenshots and native traces were inspected as well.

The successful CodeQL workflow still reported three open medium alerts: [651](https://github.com/777genius/agent-teams-ai/security/code-scanning/651), [652](https://github.com/777genius/agent-teams-ai/security/code-scanning/652) and [679](https://github.com/777genius/agent-teams-ai/security/code-scanning/679). Their actual GitHub cards and data paths were inspected. A scan completing successfully does not establish that its findings are closed.

### Corrections following that evidence

- Open the actual collapsed history groups before asserting the stacked-child row in the Windows queue scenario; retain the native source and UI assertions.
- Wait for this project's actual first native read to start before applying the unchanged 30-second read/UI budget. Match context, project and request identity; fail on actual unsuccessful settlement and keep AbortSignal notifications nonterminal. Numeric stage timings distinguish consent/start delay from read/UI delay.
- Resolve visual targets to owned CDP object handles and run fixed geometry, scroll, hit-test and RunSheet-witness functions with structured arguments. Preserve the native input and occlusion assertions, release handles on success and failure, and verify those semantics with in-process V8 Inspector regressions. Alert closure remains an exact-source CodeQL gate.
- Keep the supplemental local-work PR as an unfinished draft, so the original renders its local-run and failed-gate targets outside history while its `bb` session still waits. Separate the two observed test events at the existing common zoom; retain strict native hit-testing for each target. Both the pinned original and consumed row/group algorithms were checked against this fixture.
- Wait for a stable, hit-tested point after tab auto-scroll and dispatch the real mouse events to that same point; verify the original project tab becomes active after opening a local session.
- Re-enter the same project through its real team action after renderer reload, then compare the persisted board preferences. Do not assume Desktop navigation automatically restores on every renderer reload.
- Reset both independent boards to the same view after the separate RunSheet focus test before starting keyboard parity; preserve both original and embedded tooltip witnesses.
- Keep the programmatic board root from acquiring a browser-default outline while preserving focus indicators on its actual controls.
- Split actual LF/CRLF log lines correctly and sanitize credential-bearing diagnostics consistently before writing receipts and logs.

These changes require fresh exact-HEAD native, visual and five-platform packaged results. The strict 0.5% pixel threshold, channel delta 16, 1 CSS-pixel geometry bound and full acceptance counts are unchanged. The remaining tooltip rasterization/positioning differences are still genuine unresolved visual evidence, not masked pixels.

Local preflight for Desktop source `3b4e6e754a5c6e8e271b596867abca15c3807b3a` passed all 58 Node regressions in the eight workflow-listed files, strict TypeScript 7 for the changed harness modules with unchanged inherited compiler options, changed-source formatting and `git diff --check`. The narrow compile does not replace the full feature gate: earlier full and feature typecheck attempts were terminated with exit 137 by the execution environment, so neither is claimed PASS. The local Xvfb/D-Bus session cannot open Unix sockets in this environment; actual native qualification must come from the unchanged CI route.

E09/E16 retain the original invariant: `native-board-abort` is an AbortSignal notification, not terminal settlement. Only the actual completed/threw `feature.read` receipt is terminal; E16 keeps the raw response held after abort and verifies rejection/no private publication after release.

---

## Historical checkpoint snapshot — 2026-12-05

This section records the state observed at the historical `490407d1` checkpoint. Its HEADs, run states and review counts are not current qualification. Later source changes supersede the byte-for-byte restoration statement below; use the live PR HEAD and the exact-SHA evidence described above.

### Producer PR #3 — qualified source cohort

- PR: https://github.com/777genius/pr-monitor/pull/3
- Exact HEAD: `796bb8576836bfbdcc3eb77005035527cb5b1dc6`; PR remains open and mergeable.
- Normal CI run [47395494396](https://github.com/777genius/pr-monitor/actions/runs/47395494396): Ubuntu, Windows, macOS and required aggregate all completed SUCCESS (4/4).
- Immutable publisher run [47395482669](https://github.com/777genius/pr-monitor/actions/runs/47395482669): completed SUCCESS, including pinned-source replay and immutable archive publication.
- Three archive bytes, SHA-256 values, sizes and Git blob identities were independently verified against the producer manifest and SHA256SUMS.
- Exact-head Codex technical review comment [7426335442](https://github.com/777genius/pr-monitor/pull/3#issuecomment-7426335442): no major issues. This is a technical comment, not a formal GitHub APPROVED review.
- Producer review threads: 1/1 resolved. No formal independent APPROVED is recorded.

### Desktop PR #1339 — current integration candidate

- PR: https://github.com/777genius/agent-teams-ai/pull/1339
- Product-source HEAD: `851097deec0c4d30fb10394e027a074754551cb9`; current PR HEAD: `490407d1fc509b3eb2064a55d774551509a5fb30` on `fix/inflight-native-qualification`. The latter adds only this qualification-document checkpoint; no product or test source changed. PR remains open and mergeable.
- `vendor/pr-monitor/manifest.json` pins producer source `796bb8576836bfbdcc3eb77005035527cb5b1dc6`, version 0.2.0 and the three independently verified SHA-256 archive digests. `pnpm-lock.yaml` resolves the three packages from those local archives. Vendor updater run [47416168879](https://github.com/777genius/agent-teams-ai/actions/runs/47416168879) completed SUCCESS.
- The incorrect E09 experiment that treated `native-board-abort` as a terminal read was reverted. The three harness files `scenario.ts`, `accuracy-scenario.ts` and `provider-fixture.test.ts` are byte-for-byte restored to the previously reviewed `4543c0ad` versions (blobs `702580692688d3a710ddbdf2ace395ab2775b095`, `50e1e731f3e910980287ac77ff8d259f945fb23e`, `547d1a3a166626c157ac5536353df1c9a85b3017`). AbortSignal remains a cancellation request, not proof that the underlying `feature.read` has settled; E16 holds the raw response until release and asserts actual completion afterward.
- The native runner calls `qualifyProjectScope`, which calls `qualifyPendingRevocation`; E16 is in the actual native execution path.
- Native workflow deliberately preserves CLI, Device Flow, visual and rollback receipts even on failure, but its final aggregate step requires all four outcomes to be SUCCESS. Intermediate green steps do not qualify the run.
- Exact-head Codex technical review comment [7426326085](https://github.com/777genius/agent-teams-ai/pull/1339#issuecomment-7426326085): no major issues. This is not a formal GitHub APPROVED review.
- Desktop review threads: 16/16 resolved. No formal independent APPROVED is recorded.

### Workflow status — do not count queued as PASS

The following runs were created for product-source HEAD `851097de` and were last observed QUEUED with `runner_id=0`; they are historical for the current documentation-only HEAD `490407d1` and do not qualify it. New runs for current HEAD `490407d1` are listed immediately afterward. Neither set contains Native, visual-gallery, packaged-matrix, Full CI, CodeQL or Dependency Review PASS receipts.

| Check | Run | Last observed state |
|---|---:|---|
| Native Electron CLI, Device Flow, paired visual and rollback aggregate | [47440447230](https://github.com/777genius/agent-teams-ai/actions/runs/47440447230) | Queued |
| Packaged E2E (five-platform matrix) | [47440447579](https://github.com/777genius/agent-teams-ai/actions/runs/47440447579) | Queued |
| Full CI proof | [47440447189](https://github.com/777genius/agent-teams-ai/actions/runs/47440447189) | Queued |
| CodeQL | [47440447209](https://github.com/777genius/agent-teams-ai/actions/runs/47440447209) | Queued |
| Dependency Review | [47440447202](https://github.com/777genius/agent-teams-ai/actions/runs/47440447202) | Queued |
| OpenCode native macOS lifecycle | [47440447382](https://github.com/777genius/agent-teams-ai/actions/runs/47440447382) | Queued |
| Metadata-triggered additional CI/package runs | [47440568172](https://github.com/777genius/agent-teams-ai/actions/runs/47440568172), [47440568167](https://github.com/777genius/agent-teams-ai/actions/runs/47440568167), [47441212415](https://github.com/777genius/agent-teams-ai/actions/runs/47441212415), [47441212341](https://github.com/777genius/agent-teams-ai/actions/runs/47441212341) | Queued |

Additional consumer workflows for the same HEAD are also queued; they do not replace the mandatory gates above. Do not rerun or cancel queued/running jobs merely to obtain new IDs. The Native run has no artifacts until its job actually executes and uploads them.

Current documentation HEAD `490407d1` has these newly created runs (queued/pending at last check, not PASS):

| Check | Run | Last observed state |
|---|---:|---|
| Native Electron CLI, Device Flow, paired visual and rollback aggregate | [47442888223](https://github.com/777genius/agent-teams-ai/actions/runs/47442888223) | Queued |
| Packaged E2E (five-platform matrix) | [47442888325](https://github.com/777genius/agent-teams-ai/actions/runs/47442888325) | Queued |
| Full CI proof | [47442888466](https://github.com/777genius/agent-teams-ai/actions/runs/47442888466) | Queued |
| CodeQL | [47442888210](https://github.com/777genius/agent-teams-ai/actions/runs/47442888210) | Queued |
| Dependency Review | [47442889575](https://github.com/777genius/agent-teams-ai/actions/runs/47442889575) | Queued |
| OpenCode native macOS lifecycle | [47442888376](https://github.com/777genius/agent-teams-ai/actions/runs/47442888376) | Queued |

Additional consumer/updater checks for this HEAD are also queued or pending: `47442891833`, `47442891041`, `47442888228`, `47442888314`, `47442888589`, `47442888220`, `47442888672`, `47442888196`, `47442888493`, `47442888377`, `47442888690`, `47442888374`, `47442888801`, `47442888332`. Do not rerun or cancel queued/running jobs. The Native job is queued with no assigned runner and has no artifacts until it executes and uploads them.

### Remaining acceptance

- [ ] Exact-head frozen install, TypeScript checks and focused regressions.
- [ ] Real Electron CLI, Device Flow/system keychain and E01–E18, including E09 restart/tooltip and E16 held-response revocation.
- [ ] Full original/embedded visual gallery: 67 strict paired captures, 40 tooltip families, 2 equivalent triggers and 1 accessibility correction; preserve existing pixel and 1 CSS-pixel geometry thresholds.
- [ ] Packaged E2E on Linux x64, Windows x64/ARM64 and macOS x64/ARM64.
- [ ] Full CI, CodeQL, Dependency Review and relevant consumer checks at exact current HEAD.
- [ ] Independent formal GitHub APPROVED review for both PRs, owner review of the actual visual gallery, protected merges and post-merge verification of both main branches.

Do not infer that a current gate passed from an older head, an earlier partial receipt, a Codex comment, a resolved review thread, a queued job, a skipped job or a metadata-only workflow.

---

This record accompanies the [approved full-parity plan](pr-monitor-inflight-full-parity.md).
The plan describes acceptance; this file records executed evidence and remaining work.

## Scope and delivery

The implementation remains in [PR Monitor #3](https://github.com/777genius/pr-monitor/pull/3)
and [Desktop #1339](https://github.com/777genius/agent-teams-ai/pull/1339); the earlier [Desktop #1327](https://github.com/777genius/agent-teams-ai/pull/1327) was merged before this follow-up.
The original Inflight UI and pure engine are shared packages. This increment integrates
Agent Teams Desktop; it does not add hosted Web, GitLab, a public package release or
changes to Review Router. The upstream source remains pinned to
`55f9859add5a5e968b5af95940d7ab7524abef64`.

## Historical checkpoint snapshot — 2026-12-04

### Producer #3 — tooltip fix and source replay

Producer [PR #3](https://github.com/777genius/pr-monitor/pull/3) is open at exact
HEAD `796bb8576836bfbdcc3eb77005035527cb5b1dc6`. The product change in
`packages/react/src/features/inflight/components/Text.tsx` aligns the custom
tooltip consumer with HeroUI's `react-aria-components/Tooltip` context entrypoint.
It does not change tooltip content, delay, placement, UI, dependencies or the
upstream Inflight source.

The first exact-source CI at `6ee3efc`, run
[47389651937](https://github.com/777genius/pr-monitor/actions/runs/47389651937),
failed on macOS at `pnpm inflight:verify`: the adapted `Text.tsx` target hash
and adaptation patch still described the previous import. The source custody
was repaired atomically in
[commit 796bb857](https://github.com/777genius/pr-monitor/commit/796bb8576836bfbdcc3eb77005035527cb5b1dc6):
only the `Text.tsx` patch section, its target SHA-256
`aef1a2acf54b6f532b6c2d4166a8e9b615ada93203e94e9ce09a9cf8f89f71e5`, and
the adaptation patch SHA-256
`a2a224ae8f09d6ab5a8c153267c4f89b5647fe4499a9a88940a5a555cf2a7766`
were updated. The upstream ref remains
`55f9859add5a5e968b5af95940d7ab7524abef64`; the original source blob for
`src/components/Text.tsx` remains
`00d72553f12501b9b5cd67530620c645617d3e52`.

The corrected normal three-platform CI
[47395494396](https://github.com/777genius/pr-monitor/actions/runs/47395494396)
is pending. The earlier verified CI
[47348530763](https://github.com/777genius/pr-monitor/actions/runs/47348530763)
and publisher
[47348521894](https://github.com/777genius/pr-monitor/actions/runs/47348521894)
are PASS only for source `7936ce0ec4d56fb642e1bad4c787f2d582411f82`;
they do not qualify the new tooltip fix. No publisher run or immutable artifact
for `796bb857` is recorded yet. A new exact-head Codex review was requested;
the earlier no-major-findings receipt applies to `6ee3efc`, not this new head.
A formal GitHub `APPROVED` review remains outstanding.

### Desktop #1339 — current native qualification

Desktop [PR #1339](https://github.com/777genius/agent-teams-ai/pull/1339)
is open at exact HEAD
`b36561a38bb29c3c57541861c321c378c0bd4ecc`. Its vendor packages still pin
producer source `7936ce0ec4d56fb642e1bad4c787f2d582411f82`; the new
`796bb857` source is deliberately not vendored until its normal CI and
immutable publisher succeed.

The native attempt at Desktop `5b3a3ae` reached the actual Electron CLI and
Device Flow scenarios but failed the E09 forecast-end tooltip witness; the
paired visual run also stopped at the Allo font witness after the 5,000-entry
Resource Timing buffer had evicted the font entry. The isolated E18 package
rollback/recovery scenario passed. This was not an overall native E2E PASS.
The old run ID `47376048990` is no longer retrievable from the Actions API at
this checkpoint and is not used as current evidence.

Desktop then added a strict font witness: it requires a loaded Allo FontFace,
prefers the retained Resource Timing URL, falls back to the same-origin
`@font-face` CSS URL, fetches the actual bytes and verifies the pinned SHA-256.
The 5,000-entry buffer and all visual thresholds remain unchanged. The Vite
optimizer now includes both `react-aria-components` and
`react-aria-components/Tooltip` through the package owner so HeroUI's trigger
and the custom consumer share the same optimized context graph.

Current exact-head workflows are pending, not PASS:
- [PR Monitor real Electron E2E 47394550571](https://github.com/777genius/agent-teams-ai/actions/runs/47394550571)
- [CI proof 47394550494](https://github.com/777genius/agent-teams-ai/actions/runs/47394550494)
- [Electron packaged CI 47394550508](https://github.com/777genius/agent-teams-ai/actions/runs/47394550508)

The current Desktop continuation fixes the invalid font-witness template
delimiters, replaces dynamically interpolated tooltip expressions with a
CDP function call whose selector is passed as data, documents the original
Inflight `+` (1.4× zoom) and `n` (recenter to now) keyboard actions, and
restores renderer visibility even when the pause request itself throws.
These are test-harness/diagnostic corrections; they do not change product
behavior or weaken the E09, E18, visual, timeout or geometry acceptance rules.

### Remaining end-to-end gates

- [ ] Corrected Producer #3 normal CI: Ubuntu, Windows, macOS and required aggregate.
- [ ] Producer #3 pinned-source replay, publisher qualification and immutable package artifacts for `796bb857`.
- [ ] Verify published archive bytes, manifest hashes and vendor blob identities before Desktop repin.
- [ ] Desktop exact-head frozen install, typecheck, focused regressions, CodeQL and full CI.
- [ ] Real Electron CLI, Device Flow, keychain privacy and E01–E18, including E09 tooltip/restart and E18 current → rollback → recovery.
- [ ] Complete original/embedded visual gallery: 67 paired captures, 40 tooltip families, 2 equivalent triggers and 1 accessibility correction, with unchanged pixel and 1 CSS-pixel geometry limits.
- [ ] Packaged E2E on all five platforms; metadata-only jobs do not qualify.
- [ ] Independent GitHub `APPROVED` review for both PRs, owner review of the actual gallery, protected merges and post-merge `main` verification.

Historical run IDs `47357013526`, `47362111051`, `47373255044`,
`47373255057` and `47373255031` are not retrievable from the Actions API
at this checkpoint and are withdrawn as evidence. No queued, cancelled,
skipped, missing or unverified run is counted as PASS.

## Historical checkpoint snapshot — 2026-12-04

### Producer #3 — tooltip-context fix and source replay

Producer [PR #3](https://github.com/777genius/pr-monitor/pull/3) is open at exact
HEAD `796bb8576836bfbdcc3eb77005035527cb5b1dc6`. The product fix in
`packages/react/src/features/inflight/components/Text.tsx` makes the custom
tooltip consumer use the same `react-aria-components/Tooltip` context entrypoint
as HeroUI. Tooltip content, delay, placement, UI, dependency versions and the
pinned upstream source are unchanged.

The previous exact-head CI
[47389651937](https://github.com/777genius/pr-monitor/actions/runs/47389651937)
failed on Ubuntu, Windows and macOS for the same `pnpm inflight:verify`
source-custody mismatch: the adapted `Text.tsx` hash and adaptation patch still
described the previous import. This was one shared source-lock defect, not three
platform-specific product failures. Commit
[796bb857](https://github.com/777genius/pr-monitor/commit/796bb8576836bfbdcc3eb77005035527cb5b1dc6)
updates only the `Text.tsx` section of the full-context adaptation patch, its
target SHA-256
`aef1a2acf54b6f532b6c2d4166a8e9b615ada93203e94e9ce09a9cf8f89f71e5`, and
the patch SHA-256
`a2a224ae8f09d6ab5a8c153267c4f89b5647fe4499a9a88940a5a555cf2a7766`.
The upstream ref remains
`55f9859add5a5e968b5af95940d7ab7524abef64`; the original source blob for
`src/components/Text.tsx` remains
`00d72553f12501b9b5cd67530620c645617d3e52`.

Corrected normal three-platform CI
[47395494396](https://github.com/777genius/pr-monitor/actions/runs/47395494396)
is pending, with no jobs started at this checkpoint. No publisher run or
immutable artifact for `796bb857` is recorded. Codex returned no-major-findings
on `796bb857` (comment-only); formal GitHub `APPROVED` is still outstanding.
Desktop must not vendor this source until normal CI and the immutable publisher
both succeed and the archive bytes/manifests are independently verified.

### Desktop #1339 — current native qualification

Desktop [PR #1339](https://github.com/777genius/agent-teams-ai/pull/1339)
is open at exact HEAD
`7df95b9c90a3ad024e8e059627c3b5f4bdaf8342`. Its
`vendor/pr-monitor/manifest.json` still pins producer source
`7936ce0ec4d56fb642e1bad4c787f2d582411f82`; no unqualified Producer cohort
has been copied into Desktop.

The previous real-Electron native attempt
[47376048990](https://github.com/777genius/agent-teams-ai/actions/runs/47376048990)
on Desktop `5b3a3ae` did **not** pass its aggregate gate. Frozen install,
Electron binary/sandbox setup, PR Monitor typecheck, five Node regression suites,
48 Vitest files / 725 tests and E18 isolated consumer current → rollback →
recovery passed. The CLI and Device Flow journeys reached their real Electron
and credential/keyring paths but both failed their final E09 tooltip witness;
the paired visual journey failed at the Allo font witness before the 67-pair
gallery. The run's final outcomes were CLI=failure, device=failure,
visual=failure, rollback=success. These are not native or visual PASS receipts.

The Allo witness correction at
`72ca1f802d474c0eeb5d55c5257272abcf4faef4` requires an actually loaded Allo
FontFace, prefers the retained Resource Timing URL, and falls back to the
same-origin `@font-face` CSS URL if the 5,000-entry timing buffer has evicted
the request. It fetches the actual font bytes and verifies the pinned SHA-256;
the timing buffer and visual thresholds are unchanged. Vite's optimizer includes
both `react-aria-components` and `react-aria-components/Tooltip` through
`@pr-monitor/react`, alongside the owner-qualified React Aria shim, so HeroUI's
trigger and the custom tooltip consumer share the optimized context graph.

The static tooltip probe at `417f374d` now invokes a fixed
`TOOLTIP_PROBE` through `Runtime.callFunctionOn` and passes its CSS selector
as a structured CDP argument; selectors are no longer interpolated into
executable probe source. Codex's P1 finding on callers that still supplied
JavaScript expressions was fixed at `7df95b9c`: all direct witnesses and the
40-family matrix now pass CSS selectors, while separate expressions remain
only for native mouse/keyboard/focus actions. The Refresh label lookup is
replaced by the scoped `.tb-controls button[aria-describedby]` selector;
row-status and forecast-end selectors are scoped to the first related row.
Codex reviewed exact HEAD `7df95b9c` with no major findings, CodeRabbit
completed its incremental review without additional findings, and the P1
thread is resolved.

The earlier CodeQL run
[47397642934](https://github.com/777genius/agent-teams-ai/actions/runs/47397642934)
was cancelled when the branch advanced; its two code-scanning threads remain
open. The new exact-head CodeQL run below is pending and must clear those
findings before they are resolved.

Current exact-head workflows are pending/queued, not PASS:
- [PR Monitor real Electron E2E 47407050927](https://github.com/777genius/agent-teams-ai/actions/runs/47407050927) — queued.
- [CI proof 47407050829](https://github.com/777genius/agent-teams-ai/actions/runs/47407050829) — queued.
- [Electron packaged CI 47407050911](https://github.com/777genius/agent-teams-ai/actions/runs/47407050911) — queued.
- [CodeQL 47407050883](https://github.com/777genius/agent-teams-ai/actions/runs/47407050883) — queued.

### Remaining end-to-end gates

- [ ] Producer #3 corrected normal CI: Ubuntu, Windows, macOS and required aggregate.
- [ ] Producer #3 pinned-source replay, publisher qualification and immutable artifacts for `796bb857`.
- [ ] Independently verify published archive bytes, manifest hashes and vendor blob identities before Desktop repin.
- [ ] Desktop exact-head frozen install, typecheck, focused regressions, CodeQL and full CI.
- [ ] Real Electron CLI, Device Flow, keychain privacy and E01–E18, including E09 tooltip/restart and E18 current → rollback → recovery.
- [ ] Complete original/embedded visual gallery: 67 paired captures, 40 tooltip families, 2 equivalent triggers and 1 accessibility correction, with unchanged pixel and 1 CSS-pixel geometry limits.
- [ ] Packaged E2E on all five platforms; metadata-only jobs do not qualify.
- [ ] Independent formal GitHub `APPROVED` review for both PRs, owner review of the actual gallery, protected merges and post-merge `main` verification.

No queued, cancelled, skipped, missing or unverified run is counted as PASS. No
production account grant or live deployment is implied by fixture-provider
evidence.

## Historical continuation checkpoint — 2026-12-02

### Latest executed source checkpoint — `7c42283` / `d1d1270`

Producer `d1d127039f2d82732ad6f52179ae9d4d4024f0c2`, tree
`2c979eb73751b10603ec200667a1fbc039379e66`, passed all Linux, Windows and
macOS jobs and the required aggregate in
[CI 46934649287](https://github.com/777genius/pr-monitor/actions/runs/46934649287)
and [CI 46936774623](https://github.com/777genius/pr-monitor/actions/runs/46936774623).
Its [publisher 46934490992](https://github.com/777genius/pr-monitor/actions/runs/46934490992)
passed full package qualification, **238 package tests**, **144-file source replay**
and installed public legacy/Inflight SSR and asset probes. The replay patch has
**139 file diffs, 291 hunks and 698,044 bytes**, SHA-256
`0cb7c8f68800a0dd2257a793dc14201f379b07c4c6f97ba670d24a0ebf802637`.

The immutable published cohort is
`c4f21d512a111d2baf24e90c4be7a4b727777ae6`. All **835 archive files** were
compared with the qualified packages. Desktop installed that coherent cohort at
`6ddc16bdb2d367fcaa712a9633d740850b04a519`; the ordinary
[updater 46946514221](https://github.com/777genius/agent-teams-ai/actions/runs/46946514221)
verified the source/hash pins and regenerated the lock with pnpm **11.22.0**,
including all **2,562 supply-chain entries**, with **zero diff**.

| Package | Archive bytes | SHA-256 |
| --- | --- | --- |
| Core | 124177 | `dbc2acabd5dcb62689364b1de73e98b1f5adf7169658b6762efb58433d0e38cb` |
| GitHub | 101786 | `fcc8b66effa78edf84a5f2125eca23c3cb38f50fab6c7cdb1fe4a7c91f4ac6ef` |
| React | 926005 | `aad2351c51087ad773abc58c1da627ed265d38ab6e91efaf088a1548a066f772` |

The completed [native run 46980291849](https://github.com/777genius/agent-teams-ai/actions/runs/46980291849)
at Desktop `7c42283bc9bc358659fa9cdcb60ae664a1dff5c7`, tree
`2a1ae4491dfc0e6cab1ef19830b2b356baeb0968`, is **FAILED**. Its normal frozen
install, maintained feature typecheck/preflights/security gate and **488 installed
feature/credential tests in 47 files passed**. CLI, Device Flow and visual outcomes
are failure; consumer rollback succeeded. Continued scenario step
`conclusion: success` values do not establish scenario PASS.

The actual CLI receipt has **10 completed checks** and Device Flow has **13**.
Both preserve the entry/consent, native board/legacy inspector, worktree/process/
session, workflow/DAG, A/B pane/tab and held-read/context-cancellation witnesses.
Device Flow also passes pending/cancel, slow-down, fallback login and native
keychain privacy. Each `e10-host-links.json` records **four exact native URL
actions**: board PR #3, detail PR #3, current matrix job **202** in run **40**, and
run **40** attempt **2**. Each has exactly one post-validation main receipt and
unchanged host URL, active tab, PR detail and stable run identity. Stack-parent
and shared-shipping link assertions were not reached.

Both journeys pass the unchanged **303-row** and oldest-PR conditions after
expanding sections, then the complete/unique inventory, pagination, bounded
detail batches, identity revalidation and disclosed partial-CI checks. They next
time out waiting for `release/TEST` in the draft detail. The actual screenshot
already shows selected **PR #1001**, `TEST release branch draft` and Draft state:
the expected-text predicate failed, not the selection. The full inventory
qualifier and subsequent queue/history/forecast/production/recovery remain incomplete.

The paired journey passes the actual owned-font witness: `visual/fonts.json`
records original and embedded Allo with identical SHA-256
`9fcf83756500769576e7253bc6dac94ddfa16769468faa8edecf416a60b12d8c`.
It then fails `scrollToTop()`'s real-input hit test during initial vertical
alignment: `The board viewport is occluded before its real scroll input`.
`visual/comparison.json` is **INCOMPLETE**, with **0/67 pairs, 0/40 tooltip
families, 0/2 equivalent triggers and 0/1 accessibility corrections**. Next Live
activation and RunSheet focus restoration were not reached. No completed gallery
or owner visual approval exists. Font success alone does not qualify visual parity.

The [actual artifact 15660394974](https://github.com/777genius/agent-teams-ai/actions/runs/46980291849/artifacts/15660394974)
is **2,563,786 bytes**, ZIP SHA-256
`6feae80d37ea50797e82ff15fe643d20e15c264131c86f4eb1c312d4624cf916`.
Its complete `cohort/e18-consumer-rollback.json` is **30,765 bytes**, SHA-256
`29c3ca6dfdfa0489baad92091d78b51aea198bf3ff55c7aaf0043e4ab00e7616`.
It records **current → rollback → recovery PASS** at
**22:18:42.942–22:19:00.472 UTC** on 2026-12-02, all three probes successful and
`rootInputsUnchanged:true`. Current/recovered stages bind Desktop `7c42283` /
producer `d1d1270`, with **835 installed files**; rollback remains `cab27298` /
`bd4f35ae`, with **811 installed files**.

Draft-detail and viewport corrections require fresh exact-source execution.
The remaining native actions, unchanged **67/40/2/1** visual matrix, all **five
packaged platforms**, required final CI and owner visual checkpoint remain required.
No tolerance, mask, buffer or original-source baseline is relaxed.

### Historical executed source checkpoint — `27cb154` / `d1d1270`

The following records the preceding source and its then-pending corrections;
the `7c42283` results above supersede its current-status claims.

The completed [native run 46969514599](https://github.com/777genius/agent-teams-ai/actions/runs/46969514599)
at Desktop `27cb154ccb7bd527de1079864c5f8eac1982d5ef`, tree
`08a7fabcd8932cbb85cc02e09956b91633ec9ee7`, is **FAILED**. Its normal frozen
install, maintained feature typecheck/preflights/security gate and **488 installed
feature/credential tests in 47 files passed**. The public tab now opens through
the host's existing lazy loader; its amended behavior regression and architecture
suite also passed locally (**12 tests**) on that exact source.

The CLI receipt has **9 completed checks** and Device Flow has **12**. They passed
entry/consent, the original board and legacy inspector, registered worktrees and
owned process/session witnesses, executed workflow/DAG identity, independent A/B
panes and restored tabs, plus held-read/context cancellation without late private
publication. Device Flow additionally passed pending/cancel, slow-down, fallback
login and native keychain privacy. Both journeys then failed in the inventory
refresh predicate, which demanded the oldest PR's text before opening its collapsed
section. Actual screenshots show enabled Refresh and **Drafts 1 / Shipped 1 /
Quiet 301**. This continuation moves the same oldest-PR assertion after the existing
disclosures, conjunctively with the unchanged exact **303-row** check; it does not
increase either timeout or remove the provider/pagination/batch assertions.

The paired visual journey reached loaded Allo FontFaces, then failed the owned-font
Resource Timing witness before its first capture. It produced **0/67 paired
captures**. No visual tolerance, mask or original-source baseline is changed.
The installed Vite **6.4.4** proof confirmed that the nested Gaia icon barrel
otherwise exposes **5,253 separate imports**. Explicitly optimizing that existing
barrel produces **one ESM entry with all 5,253 exports**, no external imports and
the same installed source identity; the asset-bearing parent stays excluded.
This bounds that module request fanout without changing the **5,000-entry**
Resource Timing buffer or font criterion. It is a strong explanation of the
missing resource entry, not a completed browser/font PASS. The existing failure
message now records resource count, match presence and both origins to distinguish
any remaining failure. The exact-source native visual run remains required.

The [actual artifact 15657501850](https://github.com/777genius/agent-teams-ai/actions/runs/46969514599/artifacts/15657501850)
is **2,487,295 bytes**, ZIP SHA-256
`5e6477b85efa5b7fa9483c387213dd1148a61d73b74dfc1d08afbc5586f10fab`.
Its complete extracted `cohort/e18-consumer-rollback.json` is **30,765 bytes**,
SHA-256 `965055dac803e0ed395f2152c4f255548121bced43de968380452bdc6d338ce4`.
That actual receipt records **current → rollback → recovery PASS** at
**21:21:07.429–21:21:32.956 UTC** on 2026-12-02, all three probes successful,
`rootInputsUnchanged:true`, current/recovered Desktop `27cb154` with producer
`d1d1270` and **835 installed files**. The separately pinned rollback remains
`cab27298` / `bd4f35ae`, with **811 installed files**. The older receipt below
retains its own historical pins and is not substituted for this artifact.

The preceding `adb7698` run
[46955113840](https://github.com/777genius/agent-teams-ai/actions/runs/46955113840)
failed opening the PR tab because the public entry returned another lazy object
to the host's lazy resolver. The function-valued public entry at `27cb154` corrected
that boundary. Continued scenario step `conclusion: success` values still do not
establish scenario PASS; actual receipts and the final aggregate are authoritative.

This continuation also closes specific action-coverage gaps in existing qualifiers:
Next Live must reveal its exact offscreen PR and open its detail; RunSheet must
restore its actual keyboard opener; six real clicks must reach the native main
URL-validation boundary with the exact PR/job/run/stack/shared-shipping targets.
The fixture replaces only the final OS opener with a receipt, keeping the real
renderer, preload, IPC and main validation path. The unchanged original's focus
result is recorded separately from the embedded host requirement. These new
assertions require fresh native/visual/platform execution. Current candidate source
and immutable run links are tracked in
[Desktop PR #1327](https://github.com/777genius/agent-teams-ai/pull/1327).
Historical checkpoints and source-crosswalk links below do not qualify later code.

### Faster successful refresh and actual native continuation

The owner requested more frequent data refresh on 2026-12-02. Successful active
Desktop reads now schedule the next read after **15 seconds**, replacing 30 seconds.
The error policy remains unchanged: normally 60, 120, 240 and 480 seconds for
successive failures, with longer server Retry-After/reset deadlines respected.
Hidden/inactive views still pause, reads do not overlap, and concurrent manual
refreshes share the existing request. This changes the existing scheduler only.
Each board refresh rereads GraphQL inventory and PR details, while REST uses
conditional revalidation; 15 seconds increases refresh opportunities twofold
without the threefold request frequency of 10 seconds.

All **38 focused polling tests passed**, including the actual hook's 15-second
boundary, completion-based rescheduling after a held read, coalescing, hidden and
inactive views, unchanged failure/recovery delays, server deadlines and timer cap.
Focused lint/format checks passed. Two maintained TS7 project executions with
unchanged strict settings and bounded single-threaded execution terminated with
exit 137 before diagnostics; neither is PASS. Exact-source CI must qualify this
change. The native E09 scenario still waits for the actual automatic refresh.

Desktop's existing renderer optimizer now excludes the ESM `@pr-monitor/react`
package. The installed Vite asset transform proved that prebundling moved its
static asset-relative `import.meta.url` paths into a cache directory without the
Conductor/OpenCode PNG files; processing the original package module resolves
both existing assets correctly. The package's generic ESM/SSR syntax is unchanged.
The actual installed transform proof and config load, syntax and scoped lint
checks passed; native image rendering still requires the next actual run.

The completed [native run at `84a9cae6`](https://github.com/777genius/agent-teams-ai/actions/runs/46923429468)
is **FAILED**. Its [actual artifact `15632012646`](https://github.com/777genius/agent-teams-ai/actions/runs/46923429468/artifacts/15632012646)
has ZIP SHA-256
`b0cdab54cbc14721600757b24d739521d8e739aba130c10781bc706b7c5c71f1`.
E18 passed. The device receipt passed E03, native OS credential storage and the
E11/E12 registered-worktree/process/session/non-mutation witnesses, then failed
at the legacy inspector row click. The CLI receipt failed at the host Refresh
click after session navigation. Screenshots show the board's fixed detail panel
covering host controls and the board overflowing its shrunken section into the
open inspector; these are layout defects, not reasons to force hidden clicks.

At historical source `84a9cae6`, the first strict visual pair had **zero geometry differences** and **1.002%**
changed pixels, still above the unchanged **0.5%** limit. The next keyboard
assertion fails because the tooltip is clipped. One of 67 pairs was captured;
zero passed, and the remaining tooltip/equivalent/accessibility matrix is
incomplete. Actual images show missing HeroUI theme surfaces, PNG tool marks and
dither styling. Corrections were published in producer `d1d1270` and Desktop
`e5cace6`/`ee5e13a` (layout and nested-CJS optimization); they require fresh native
evidence. The historical `e5cace6` native run `46934815451` failed on the CJS
interop boundary. The installed targeted Vite/PNG proof passed after `ee5e13a`;
a full local optimizer attempt exited 137 and is not PASS.
Individual step `success` values under `continue-on-error` are not scenario PASS;
only actual receipts/log assertions and the final aggregate establish that result.

Producer `da91f2d` subsequently completed all three platform jobs and its
`Required checks` aggregate successfully in
[CI `46917439016`](https://github.com/777genius/pr-monitor/actions/runs/46917439016).
This validates that source and does not qualify subsequent visual corrections.

### Historical qualified cohort — `da91f2d` / `94c689ad`

Producer
[`da91f2d998277bdd71e5c4cd3a5c571dbe37e467`](https://github.com/777genius/pr-monitor/commit/da91f2d998277bdd71e5c4cd3a5c571dbe37e467),
tree `0f2b605e4fde68b1a2cdad18a751e5b996716769`, is published. Its complete local
`pnpm check` passed: clean builds, maintained strict TypeScript/dependency checks,
typed lint, all architecture/Foundation gates, **238 package tests**, four source
replay regressions, seven architecture regressions, clean packed-consumer
installation and repository formatting. Actual replay against the independently
retained original checkout also passed for **144 files**. The upstream pin is
unchanged. The aggregate replay patch now has **139 file diffs, 292 hunks and
695,681 bytes**; it is not described as a small automatic merge.

This Desktop update consumes the three packages built and packed by that full
local qualification from the same unchanged producer tree. It restores original
CSS layer order within the scoped board, excludes host resets from that scope,
keeps original root lengths and scrollbar geometry, and restores the original
Shipped-section summary. No visual tolerance or original-source baseline changed.

| Package | SHA-256 |
| --- | --- |
| Core | `dbc2acabd5dcb62689364b1de73e98b1f5adf7169658b6762efb58433d0e38cb` |
| GitHub | `fcc8b66effa78edf84a5f2125eca23c3cb38f50fab6c7cdb1fe4a7c91f4ac6ef` |
| React | `be6fb870077403b5a63f19c6e32a6dae8a3102668224e566214679fd016e4211` |

The normal pnpm **11.22.0** lock regeneration changed only the two updated archive
integrities. The following frozen install completed with the ordinary Desktop
native postinstall enabled. All **835 installed archive files** matched the
qualified tarballs byte-for-byte: 259 Core, 249 GitHub and 327 React. The installed
feature/credential suite passed **484 tests in 46 files**, and the maintained
raw/native preflights passed **46/46**, with no skips.

The maintained feature/harness TS7 check passed using the same project and
compiler settings with `--singleThreaded`, `GOMEMLIMIT=384MiB` and `GOMAXPROCS=1`.
Two preceding parallel compiler attempts ended with exit 137 and are not PASS;
the successful execution changes process resource usage only. No source scope,
strictness, dependency declaration policy or assertion was relaxed.

The native workflow-definition witness now runs after the existing explicit
`passed` transition and completed refresh. Previously the fixture remained
`queued`, so production correctly omitted the unstarted current interval and the
scenario opened the failed prior attempt while requiring success. The original
queued/304/independent-lane/stale-review/merge-readiness checks remain earlier.
The completed current run, successful conclusion/current projected interval,
immutable definition binding, declared jobs, dependency edge and actual UI
success are all required. This sequence correction and both producer/host fixes
received independent source approval.

The new producer [publisher](https://github.com/777genius/pr-monitor/actions/runs/46917415567)
has completed successfully for `da91f2d`. Its immutable artifact commit
[`f3c2aa062ed7e0f54a3db38828465947dcc5b467`](https://github.com/777genius/pr-monitor/commit/f3c2aa062ed7e0f54a3db38828465947dcc5b467)
was independently fetched and compared: all three remote archives, manifest
hashes and checksum inventory exactly match the Desktop vendor bytes above.
The archive sizes are 124,177 Core, 101,786 GitHub and 924,760 React bytes;
all 835 installed archive files also match. The actual publisher log confirms
238 passing package tests and the 144-file pinned source replay.
The separate [three-platform CI](https://github.com/777genius/pr-monitor/actions/runs/46917439016)
has passed Linux qualification; Windows was executing `pnpm check` and macOS
was queued at inspection. This is not a complete three-platform PASS. At Desktop
[`94c689ad`](https://github.com/777genius/agent-teams-ai/commit/94c689ad1ced65ece653f343b21215e3c6d3a3df),
the [native run](https://github.com/777genius/agent-teams-ai/actions/runs/46921181143)
and [packaged run](https://github.com/777genius/agent-teams-ai/actions/runs/46921180681)
were pending, and [full CI](https://github.com/777genius/agent-teams-ai/actions/runs/46921181254)
was queued at inspection. These are not PASS or reasons to restart workflows.
A current local capability probe also confirms Unix socket creation is denied
with `EPERM`, so this environment cannot substitute for the CI native runner.

### Historical isolated consumer PASS at `94c689ad`

The unchanged E18/A38/S108 harness completed **current → rollback → recovery**
on 2026-12-02 at **15:59:43.801–16:00:20.537 UTC**, using Node **24.22.3** on
Linux x64, pnpm **11.22.0** and TypeScript **7.0.2**. The complete actual
[30,765-byte receipt](pr-monitor-e18-consumer-rollback.json) is preserved unchanged;
its SHA-256 is
`90d538f6f17eee9fa67aac03c6bba8d24ea54b39642f82cad88598be7b2b1e96`.
It records `passed:true`, `rootInputsUnchanged:true` and three successful probes.

| Phase | Desktop source | Producer source | Installed archive files verified |
| --- | --- | --- | --- |
| Current | `94c689ad1ced65ece653f343b21215e3c6d3a3df` | `da91f2d998277bdd71e5c4cd3a5c571dbe37e467` | 835 |
| Rollback | `cab27298860f03c78f932b6b452e87e442e78966` | `bd4f35aefdae6cb9044657cfd11f74018b189c20` | 811 |
| Recovery | `94c689ad1ced65ece653f343b21215e3c6d3a3df` | `da91f2d998277bdd71e5c4cd3a5c571dbe37e467` | 835 |

Each stage compiles and exercises **12 actual Desktop source files**. The current
and recovered Desktop tree is `1ea65a71e32bf865dfb61a39760b0b80e04956a1`;
the rollback tree remains `66f3e12b7b00ce21e0ad20d5ffa51efc4f6ef974`.
The current/recovery disposable consumer lock SHA-256 is
`68f805aec7946fe837b638fb933d8225aac93c0c6ba91cdf8892ea74a8a10cf4`;
the rollback lock is
`64c72cb2b9bd519621ef320f7f3077d04169b15860615764d2bb286f6328f0f1`.
The historical rollback Desktop originally used producer `77976ef7`; the tested
`cab27298`/`bd4f35ae` pairing is independently qualified here, not relabelled as
that historical installation.

Normal lock generation and frozen installation, strict source/Node declaration
checks, installed-file identities, actual GitHub-module and server-renderer
probes, public/legacy APIs, one React instance, CSS/font identities and scoped
preferences passed. Lifecycle scripts are disabled only in this isolated
consumer; the ordinary Desktop install above executed native postinstall.
This result does not qualify native Electron, visual pairs or packaged platforms.
The earlier actual `6a2ffe39` CI receipt remains available at
[its immutable `94c689ad` record](https://github.com/777genius/agent-teams-ai/blob/94c689ad1ced65ece653f343b21215e3c6d3a3df/docs/plans/pr-monitor-e18-consumer-rollback.json)
and retains its own source and timestamps below.

### Published worktree/font correction at `beefb65c`

Desktop [`beefb65c`](https://github.com/777genius/agent-teams-ai/commit/beefb65c17a12d3f039a29eff4c7a3509cac38b4)
repairs registered-worktree membership and the packaged-font witness.
The collector now intersects canonical registered paths with the selected
repository's actual Git worktree membership, checks the common Git directory,
keeps the selected registration first, deduplicates aliases and preserves the
20-worktree cap and partial coverage. Sessions use the same admitted membership.
The original failure was reproduced through the real singleton ProjectScanner;
the regression now observes both worktrees and both actual fixture transcripts.
Read-only witnesses verify that repository/index/refs/object bytes are unchanged.

The packaged probe now observes a completed CDP Font response from the current
main frame's actual `file://` bundle and hashes its loaded response bytes against
the pinned original Allo asset. It retains offline HTTP(S) blocking, computed
font/loaded FontFace checks and records the witness in the uploaded receipt.
It no longer relies on Resource Timing entries that Chromium excludes for file
loads, and does not substitute a separately read on-disk asset for browser bytes.

The combined maintained TS7 feature/harness check passed with unchanged settings
and the existing execution resource limits. The installed feature/credential
suite passed **484 tests in 46 files**, including **22** membership/collector
and **11** packaged-font tests; those focused counts are included in the total.
The source-file guard passed **4,175 production files**, retaining the existing
146 frozen caps and 800-line limit. These local results are not a successful
native, packaged or visual rerun. The original-pair style/summary corrections
are in the new producer and installed cohort recorded above.

### Historical completed remote checkpoint — `6a2ffe39`

This historical Desktop checkpoint is
[`6a2ffe39f42f6542afc1348159fa2e0f716b367b`](https://github.com/777genius/agent-teams-ai/commit/6a2ffe39f42f6542afc1348159fa2e0f716b367b),
tree `c2e1e422875a93f558058af4c7e40d6728875ea1`. Its implementation source is unchanged from
[`557d32915e0e94332d055b01bc43e25d2ca38707`](https://github.com/777genius/agent-teams-ai/commit/557d32915e0e94332d055b01bc43e25d2ca38707),
tree `6fe141c208cb5322491ad49c7aa6610ef06730c7`. On the exact `6a2ffe39` CI checkout the maintained
feature typecheck passed, the installed feature/credential suite passed
**462 tests in 44 files**, and all **46 maintained raw/native preflights** passed
without skips. The actual E18 consumer **current → rollback → recovery passed**
with the complete remote receipt preserved at its immutable record below.
Native Electron reached real project entry, consent and Device Flow before failing the multiple-worktree
assertion; the first real paired capture failed visual tolerances. Complete
native, paired visual, packaged/platform and owner acceptance remain outstanding.

### Accepted transport and latest upstream review

On 2026-12-02 the owner accepted the existing polling path for this delivery and
asked to preserve future live-update options and the upstream connection.
A37/S114 therefore requires the next active successful poll plus bounded read
latency, honest freshness/progress/error states, visibility handling and one
authorized refresh coordinator. Native nine-event payload patches, event
debounce and upstream SSE latency are deferred, not implemented or claimed.
No GitHub App, webhook, tunnel or additional server is required. A future trusted
event source must use the same authorized read and retain one follow-up when an
event arrives during an active read, rather than creating a second data engine.

The latest reviewed upstream head is
[`7ae8a6a32e8afa643016fd66988decf9820e6a0b`](https://github.com/theexperiencecompany/inflight/commit/7ae8a6a32e8afa643016fd66988decf9820e6a0b),
dated 2026-12-02 13:28:37 UTC. The
[comparison from the accepted pin](https://github.com/theexperiencecompany/inflight/compare/55f9859add5a5e968b5af95940d7ab7524abef64...7ae8a6a32e8afa643016fd66988decf9820e6a0b)
contains four commits and seven changed files: icon assets, HTML icon links,
an icon-generation script and its package script. All 53 `src` files, 15 collector
files, seven deploy files, two fonts, two brand assets and the demo snapshot are
unchanged. There is no functional UI or collector update to adopt during this
qualification; the accepted pin remains `55f9859`.

The original live path remains GitHub webhook → local collector → SSE
notification → browser snapshot reread. The SSE message announces `generatedAt`,
not the complete board. Known job/nonterminal run events may patch existing
state; other relevant events schedule a 1.5-second debounced API reread. Broadcast
is limited to once per second, with a five-minute GitHub reconciliation poll,
20-second heartbeat and separate ten-second local upload. These are properties
of [upstream live-plugin.ts](https://github.com/theexperiencecompany/inflight/blob/7ae8a6a32e8afa643016fd66988decf9820e6a0b/collector/live-plugin.ts)
and [live.ts](https://github.com/theexperiencecompany/inflight/blob/7ae8a6a32e8afa643016fd66988decf9820e6a0b/src/lib/live.ts),
not claims that Desktop runs an SSE server.

The source manifests retain the upstream URL, commit, original Git blob IDs,
adapted target hashes and replay patch. Fresh local verification passed for all
144 targets. This is a traceable vendored adaptation, not six small independent
patches: the `8e24bed4` baseline patch has 139 file diffs and 291 hunks; the
current `d1d1270` inventory and patch hash are recorded above.
`--sync` reconstructs the accepted pin; upgrading to another pin still requires
review of its complete tree, source mappings and conflicts, followed by source
replay, package qualification and the same Desktop acceptance gates. The
[maintenance procedure](https://github.com/777genius/pr-monitor/blob/da91f2d998277bdd71e5c4cd3a5c571dbe37e467/upstream/inflight/README.md)
does not promise an automatic conflict-free upstream merge.

### Actual native and packaged results at `6a2ffe39`

The [completed native run](https://github.com/777genius/agent-teams-ai/actions/runs/46881716714/job/143462251645)
is **FAILED**, with these source-scoped results:

| Boundary                                                     | Actual result                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature TS7, installed regressions and raw/native preflights | PASS: 462 tests in 44 files and 46 preflights.                                                                                                                                                                                                                                                                                                                                                  |
| E18 isolated consumer                                        | PASS: current → rollback → recovery, exact receipt below.                                                                                                                                                                                                                                                                                                                                       |
| E04/E01 project action and explicit consent                  | PASS in both CLI and device journeys.                                                                                                                                                                                                                                                                                                                                                           |
| E03 real Device Flow                                         | PASS for pending, cancel without late polling, successful connection and actual `slow_down` interval of 10,004 ms.                                                                                                                                                                                                                                                                              |
| CLI/device continuation                                      | Both fail `Both registered Git worktrees must be observed`. The actual ProjectScanner supplies singleton groups; the collector incorrectly relied on pregrouped worktrees.                                                                                                                                                                                                                      |
| Paired visual                                                | The first real pair `01-stage-merge-default` captures successfully but fails: 3.414% changed pixels versus 0.5% allowed, with 14px position and 16.65625px canvas-width differences. The keyboard accessibility correction then fails. Matrix remains INCOMPLETE: one of 67 strict pairs captured, zero passed; zero of 40 tooltip families and zero of two equivalent-trigger cases completed. |

The [actual artifact `15611726656`](https://github.com/777genius/agent-teams-ai/actions/runs/46881716714/artifacts/15611726656)
contains the receipts, independent original witness and captured images. Its ZIP
SHA-256 is `c6b993c7ae20e805d277a8f1162b7a5c4b45f22a546aa0b4e0811524d498e2cc`.
The source review identifies host scrollbar/cascade/rem differences and a Shipped
summary mismatch; these are genuine visual/semantic defects, not a reason to
increase tolerances or mask regions.

In the [packaged matrix](https://github.com/777genius/agent-teams-ai/actions/runs/46881718312),
all five macOS/Windows/Linux architecture lanes pass package build
and startup smoke, then pass E04/E01 and fail `Allo was not read from the actual
offline bundle`. The loaded FontFace and computed Allo family had already passed;
the failing probe wrongly expected Resource Timing entries for Chromium `file://`
loads. The correction must verify the actual loaded bundle font bytes, not
remove offline or font-identity assertions. The Linux x64 job reached the same font assertion; its artifact is
[`15620262788`](https://github.com/777genius/agent-teams-ai/actions/runs/46881718312/artifacts/15620262788).
These partial results are not full five-platform acceptance.

Producer source
[`8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a`](https://github.com/777genius/pr-monitor/commit/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a)
now has successful
[Windows/macOS/Linux CI and Required checks](https://github.com/777genius/pr-monitor/actions/runs/46801773268)
and a successful
[qualified-artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46801765990).
The CI merge commit `eedc8ea2afa87f84ba6856fc363045e334a91963` and producer head
have the same tree, `34cd90e5433c656387403f6e4be7e21889043e98`. Each platform
completed the full source gate: 236 package tests, 11 provenance/architecture
regressions, strict packed-consumer validation and the 144-file original replay.
Windows reports the existing toolchain fallback from unavailable `tsrs` to a
successful Bun typecheck; its compile steps also passed.

The immutable
[published artifact commit `493de558`](https://github.com/777genius/pr-monitor/commit/493de558ae7c8aeefd584b2af86ffe92552479b1)
records the exact producer source. A bounded fetch verified all three remote
archive bytes against Desktop's vendor manifest and archives, then compared all
**835 installed archive files**: 259 Core, 249 GitHub and 327 React. This comparison
used Desktop `9bc16e8c6fc5b94b414a3b317429abbe40fb9421` before the subsequent
dependency refresh. Package-manager dependency shims are outside the archive
inventory. The archive SHA-256 values remain:

| Package | SHA-256 |
| --- | --- |
| Core | `0cbfc93fe2d7a14a4cfa4dcdab155b61d258ab01a215f4ebdc547840e8ef3304` |
| GitHub | `fcc8b66effa78edf84a5f2125eca23c3cb38f50fab6c7cdb1fe4a7c91f4ac6ef` |
| React | `8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab` |

Desktop's historical [native job at `9bc16e8c`](https://github.com/777genius/agent-teams-ai/actions/runs/46803514409/job/143195654861)
checked out that exact source and successfully executed the E18 current → rollback
→ recovery consumer at 03:45:07 UTC. Its later CLI/device/paired-visual journeys
failed waiting for the registered sandbox team's Pull Requests action. The
[packaged matrix at the same PR head](https://github.com/777genius/agent-teams-ai/actions/runs/46803514567)
failed at the same entry checkpoint on Linux x64, macOS x64/arm64 and Windows
x64/arm64; those jobs checked merge `55b5be2f8cdba53baf17bcf6e8f76d084efb3739`.
These failures do not provide downstream native or pixel evidence. The separate
[metadata-only packaged run](https://github.com/777genius/agent-teams-ai/actions/runs/46803616523)
was successful with packaged smoke skipped, so it is not platform qualification.

The later [native job at exact Desktop `8082be6f`](https://github.com/777genius/agent-teams-ai/actions/runs/46872105282/job/143428683558)
passed its feature preflight (**457 tests in 44 files**) and reached the real
project action, fixed project tab and explicit-consent boundary. Its CLI, device
and paired-visual receipts each record E04 and E01. All four qualification
scenarios then failed, for different reasons:

| Scenario | Actual `8082be6f` result |
| --- | --- |
| E18 current → rollback → recovery consumer | Failed in the **current** stage before any successful stage. Strict compilation reported TS2307 for `@renderer/components/ui/collapsible` in `ProductionTargetSettings.tsx` and `PullRequestsPage.tsx`: the isolated consumer had not copied the shared host dependency. The receipt has `passed:false`, `stages:[]` and `stageInProgress:"current"`. |
| CLI journey | Failed at `pr-monitor-desktop.ts:684`: `Fixture unresolved review thread was not rendered`. This is downstream of successful entry, not the historical missing-action timeout. |
| Device authorization | Failed waiting for the first real device code. At 11:42:34 UTC, readiness `Peer.Ping` auto-activated another Secret Service before the owned daemon registered. The owned daemon reported another service running; the activated daemon later could not open a display for `SystemPrompter`. The renderer correctly displayed the system-keychain unlock refusal. |
| Paired visual journey | Failed on the first `Page.captureScreenshot`. `comparison.json` is **INCOMPLETE**, with **0/67** strict pairs, **0/40** tooltip families, **0/2** equivalent-trigger cases and **0/1** accessibility corrections. The independent original window was created with `show:false`; the later repair presents that native surface and labels capture errors by endpoint. This diagnosis and source repair are not a successful paired-capture result. |

The [native artifact `15597619659`](https://github.com/777genius/agent-teams-ai/actions/runs/46872105282/artifacts/15597619659)
was downloaded and inspected at `/tmp/inflight-native-8082`. It contains failed
receipts and real renderer screenshots, plus original provenance, font, animation
and initial-scroll witnesses. The visual HTML is an incomplete gallery with no
captured pairs. The earlier `9bc16e8c` E18 PASS remains valid for its own source
and must not be reused as an E18 PASS for `8082be6f` or a later revision.

Eight repairs are published:

| Commit | Correction |
| --- | --- |
| [`1d8993ac`](https://github.com/777genius/agent-teams-ai/commit/1d8993ac14ec90f8cd1447e948b46cd39cd06a7d) | Classify the vendor-refresh workflow's supersession behavior. |
| [`ef47b982`](https://github.com/777genius/agent-teams-ai/commit/ef47b9826e3fa355f294526a337bc1b83d4d0bf4) | Populate the existing repository-group store and await the registered worktree before opening the native project action. |
| [`29bac543`](https://github.com/777genius/agent-teams-ai/commit/29bac5433dbed2040c8e19cc70b483ab27257d6e) | Use accessible host disclosures, retain selected inspector/settings state, update native selectors and repair the malformed PR selection expression. |
| [`8082be6f`](https://github.com/777genius/agent-teams-ai/commit/8082be6f41da5e4ee4faf30c3c2815d69189ede2) | Deduplicate cumulative streamed usage without losing the last observed counts when a later entry has no usage; resolve OpenCode's cross-platform XDG data directory. |
| [`46df766e`](https://github.com/777genius/agent-teams-ai/commit/46df766e62f9695e03cea122103d2007626fc4d2) | Refresh scoped audited dependencies, adapt the two tar consumers to tar 8 while retaining transport completion/checksums, add maintained consumer regressions, and copy the shared collapsible into the isolated E18 consumer. |
| [`65e5ba23`](https://github.com/777genius/agent-teams-ai/commit/65e5ba23963c0c5c1049c3ba9f5f6f4a5d81443a) | Await the refreshed board before inspecting review-thread evidence and update the isolated consumer's disclosure assertion. Published tree: `4137f87c594520be02364e9896cd9e634d9572c5`. |
| [`ce9958d4`](https://github.com/777genius/agent-teams-ai/commit/ce9958d4373c4a23f441ac841b22ec5029b145b5) | Check a non-activating, owned-PID, unlocked keyring before launching Electron; present the independent original window for native surface capture and retain endpoint-labelled capture failures. Published tree: `458b0a6d3695296682490d97941eb6b81a3024d3`. |
| [`557d3291`](https://github.com/777genius/agent-teams-ai/commit/557d32915e0e94332d055b01bc43e25d2ca38707) | Reopen the actual host inspector after current-board reads and remounts while retaining selection/revalidation assertions; use parent-thread usage for parent context while keeping admitted subagent totals. Published tree: `6fe141c208cb5322491ad49c7aa6610ef06730c7`. |

The complete maintained feature TS7 check includes all harness files and passed
with unchanged TypeScript settings. Only execution resource bounds changed:
`GOMEMLIMIT=768MiB`, `GOMAXPROCS=2`. The installed Vitest suite used
`maxWorkers=1`; assertions, test configuration and timeouts were unchanged.
The 462-test installed suite and 46 preflights
are the final-source local results; the preflights do not execute the complete
native journeys. Focused usage/activity and inspector tests are included in the
broader evidence and must not be added to its total.

Earlier host/session verification passed **455 tests in 43 files**, followed by
an overlapping **17-test** focused run after the missing-usage correction. Its
feature typecheck and fast lint passed, the latter with zero errors and four
existing warnings. A typed-lint attempt ended with exit 137 and is not a PASS.
Those earlier results precede the final dependency refresh. The keyring/visual
source files passed fast lint before `ce9958d4`; the context/inspector follow-up
passed fast lint before `557d3291`.

The tar migration received independent source review and a **17/17** private
Node 24.22.3 compatibility proof, including a real native package → child-load
round trip. Benign delayed-footer and late-error cases exposed early prebuilt
installation success; normal TAR padding exposed an aborted node-gyp checksum
stream. The corrected adapters await filesystem work and transport EOF, retaining
checksums, source errors and bounded streaming. The
[maintained compatibility regressions][q-desktop-tar8-consumer-compatibility-test-ts]
use installed consumer source and actual tar with native loading and external
transport/compression boundaries explicitly substituted. The private proof does
not certify the Desktop packaged matrix.

After the dependency refresh at `46df766e`, the normal **pnpm 11.22 frozen
install passed in 72.7 seconds**, including native postinstall; lifecycle scripts
were not suppressed. Against that actual installation, the maintained tar
compatibility suite passed **17/17**. The dependency audit reported **zero high**
and **zero critical** findings, with **16 low** and **63 moderate** findings
remaining. Those install, compatibility and audit results are separate from the
private native-consumer proof and the final 462-test feature suite.

The [keyring readiness tests][q-desktop-keyring-readiness-test-ts] exercise the
gdbus process boundary: [readiness][q-desktop-keyring-readiness-ts] checks a
non-activating service owner, its owned daemon PID and an unlocked default
collection. Their six cases are included in the 46 preflights. Independent review
also checked the visual repair: fixed clock, viewport/DPR matching, pane crop,
real surface capture, thresholds, case counts and cleanup are unchanged. These
source and preflight results do not establish native device or visual acceptance.

### Historical actual isolated consumer PASS at `6a2ffe39`

A new E18/A38/S108 run using the [current consumer harness][q-desktop-cohort-rollback-ts]
completed **current → rollback → recovery** on 2026-12-02,
**13:39:45.885–13:40:08.258 UTC**, using Node **26.12.1** on Linux x64,
pnpm **11.22.0** and TypeScript **7.0.2**. The exact remote **30,765-byte receipt**
was downloaded from native artifact `15611726656`, independently read and hashed.
Its verified SHA-256 is
`9290eacbb2fc9ff9f0fac4562f73af5e7a5b646aa5b98bd45a53cf52038c14c3`.
It records `passed:true`, `rootInputsUnchanged:true` and all three successful
phase probes. Each phase compiles and exercises **12 actual Desktop source files**.

**Receipt availability:** the complete actual CI receipt is preserved unchanged
at [its immutable `94c689ad` record](https://github.com/777genius/agent-teams-ai/blob/94c689ad1ced65ece653f343b21215e3c6d3a3df/docs/plans/pr-monitor-e18-consumer-rollback.json).
The working receipt now contains the later actual `94c689ad` local execution
recorded in the current checkpoint.
The historical `d201297e` receipt remains available at
[its immutable `9bc16e8c` source](https://github.com/777genius/agent-teams-ai/blob/9bc16e8c6fc5b94b414a3b317429abbe40fb9421/docs/plans/pr-monitor-e18-consumer-rollback.json).
No receipt has been reconstructed or relabelled as another execution.

| Phase | Desktop source | Producer source | Installed archive files verified |
| --- | --- | --- | --- |
| Current  | `6a2ffe39f42f6542afc1348159fa2e0f716b367b` | `8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a` | 835                              |
| Rollback | `cab27298860f03c78f932b6b452e87e442e78966` | `bd4f35aefdae6cb9044657cfd11f74018b189c20` | 811 |
| Recovery | `6a2ffe39f42f6542afc1348159fa2e0f716b367b` | `8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a` | 835                              |

The current/recovery Desktop tree is `c2e1e422875a93f558058af4c7e40d6728875ea1`;
the rollback tree is `66f3e12b7b00ce21e0ad20d5ffa51efc4f6ef974`. The separately
qualified rollback producer is the tested pairing; the historical `cab27298`
installation originally pinned `77976ef7` and is not rewritten as using
`bd4f35ae` at that time. Normal generated/frozen disposable consumer locks have
SHA-256 `f1855bdc535dc1ae84ed13730abddaeab93f919c8d38864c7e93231712991c0e`
for current/recovery and
`64c72cb2b9bd519621ef320f7f3077d04169b15860615764d2bb286f6328f0f1`
for rollback. Lifecycle scripts are disabled only in this isolated consumer.
Strict source checks retain the existing browser `skipLibCheck` policy and the
separate strict Node dependency-declaration check. The receipt records actual
GitHub-module and server-renderer probes, public APIs, a single React instance,
CSS/font identity and scoped preference continuity across separate processes.
Its explicit scope excludes native and visual qualification.

An earlier actual E18 run at `ce9958d4373c4a23f441ac841b22ec5029b145b5`
passed at **12:02:36.449–12:03:07.853 UTC**, with its own 30,765-byte receipt,
SHA-256 `3558f1af4cfa3598a5be292b9d09dc20c447a2eb0226e86a658c34916f2955dd`.
That source-scoped result follows the failed `8082be6f` current-stage execution.
The separate local `557d3291` run passed at **12:11:36.861–12:12:00.824 UTC**
using Node **24.22.3**. Its 30,765-byte receipt has SHA-256
`3988d62f6408d9d36b52b7014421beb593d25cda28bad67058b4b997ebf82e17`.
That receipt was recovered intact when the workspace returned; the later actual
remote `6a2ffe39` execution is preserved at its immutable record above. These are
separate source-scoped results, as are the historical `d201297e` and `9bc16e8c`
receipts.

### CI and acceptance boundary

At `6a2ffe39`, [full CI](https://github.com/777genius/agent-teams-ai/actions/runs/46881716934)
completed validation, all three lint jobs, all four test shards and the Windows
task-ledger smoke successfully. Its final `Full qualification` aggregate was
still queued at inspection. This source result does not qualify later changes,
and a queued aggregate is not a reason to restart its workflow.

The earlier [full CI at `9bc16e8c`](https://github.com/777genius/agent-teams-ai/actions/runs/46803514570)
failed dependency audit and root test shard 2/4. The `8082be6f` full-CI run
`46872105652` and packaged run `46872105370` were superseded and cancelled;
cancellation is not a platform PASS. All inspected PR-triggered `46df766e` runs
were also superseded and cancelled, including native `46875486607`, packaged
`46875486410` and full CI `46875486388`. The `8082be6f` four-scenario failure is
historical; the completed exact `6a2ffe39` execution is recorded above.

At the recorded `557d3291` workflow snapshot,
[native run `46878474739`](https://github.com/777genius/agent-teams-ai/actions/runs/46878474739)
was queued,
[packaged run `46878474701`](https://github.com/777genius/agent-teams-ai/actions/runs/46878474701)
was pending and
[full-CI run `46878474829`](https://github.com/777genius/agent-teams-ai/actions/runs/46878474829)
was queued. These are historical queue snapshots, not reasons to rerun jobs.
Final-source required CI, actual native/packaged journeys and a complete visual
gallery require their own successful evidence. The owner's 2026-12-02 polling
decision closes the A37/S114 transport choice without claiming native event
patching or SSE latency. The **67 strict visual pairs**, **40 tooltip families**, **two
equivalent-trigger cases**, **one accessibility correction** and owner visual
review remain unchanged acceptance requirements. Protected merges and resulting
main-branch verification are also outstanding.

## Historical S132 implementation and local E18 checkpoint

The S132 producer source is
[`8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a`](https://github.com/777genius/pr-monitor/commit/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a),
tree `34cd90e5433c656387403f6e4be7e21889043e98`. Its unchanged full local
`pnpm check` passed, including the package builds, native TS7, maintained typed
lint, architecture/topology, Foundation capabilities, formatting and strict
packed-consumer validation. The executed result includes **236 package tests**,
**11 provenance/architecture regressions** and replay of all **144 source files**
against the pinned original. The review corrections prevent a non-PR workflow
binding from admitting the wrong definition revision and prevent restored stage
samples from becoming freshly observed before their run/job evidence is read.

Desktop commit
[`d201297e9fa635072419bd72b77beb771382549b`](https://github.com/777genius/agent-teams-ai/commit/d201297e9fa635072419bd72b77beb771382549b),
tree `6070497f686da62e9919dc8cb48fa55e5e2be667`, publishes the runtime,
native scenarios and coherent Core/GitHub/React 0.2.0 cohort recorded in the
[vendor manifest](https://github.com/777genius/agent-teams-ai/blob/d201297e9fa635072419bd72b77beb771382549b/vendor/pr-monitor/manifest.json):

| Package | SHA-256                                                            |
| ------- | ------------------------------------------------------------------ |
| Core    | `0cbfc93fe2d7a14a4cfa4dcdab155b61d258ab01a215f4ebdc547840e8ef3304` |
| GitHub  | `fcc8b66effa78edf84a5f2125eca23c3cb38f50fab6c7cdb1fe4a7c91f4ac6ef` |
| React   | `8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab` |

The normal pinned **pnpm 11.22** frozen Desktop install passed, including native
postinstall. The regenerated lock changed only the two updated archive
integrities. All **835 package-archive files** matched their installed copies
byte for byte: 259 Core, 249 GitHub and 327 React files. Generated dependency
shims are outside that archive inventory. The installed-cohort host suite
passed **442 tests in 40 files**, including notification credential isolation;
`pnpm typecheck:pr-monitor` also passed. The maintained command
`pnpm lint:ci:files src/features/pr-monitor src/main/startPrMonitorFeature.ts`
passed with **0 errors and 204 warnings** under the unchanged warning policy;
the prior baseline was 188 warnings. Changed TypeScript/JSON formatting and
`git diff --check` passed. The source-size guard checked **4,174 production
files** under the unchanged 800-line default and existing frozen legacy
exceptions, and the provisioning-architecture
guard passed.

The **37 raw provider/local fixture, pixel-gate and E18 preflights** passed on
the installed cohort. The host total includes **21 new history-store/grant/
sign-out cases** and a production local-history reconstruction regression.
These tests exercise actual atomic files, two independent instances, fresh
consent, original terminal timestamps, corruption/unsupported-version rejection,
supported missing-field migration, large configured source policies and
revocation/successor races. The raw provider
preflights also cover separate-reader restoration with Actions unavailable.
The focused results are included in their enclosing suite totals and must not
be added as independent native results.

The actual [E18 packed-consumer round trip](https://github.com/777genius/agent-teams-ai/blob/d201297e9fa635072419bd72b77beb771382549b/scripts/e2e/pr-monitor/cohort-rollback.ts)
**passed with exit 0** on the published Desktop source. Its
[historical 29,910-byte receipt](https://github.com/777genius/agent-teams-ai/blob/9bc16e8c6fc5b94b414a3b317429abbe40fb9421/docs/plans/pr-monitor-e18-consumer-rollback.json) has SHA-256
`f7881f7adf936ccf54a48bb8421e817f52b3138689f68af254912d6542e91f13` and
records `2026-12-02T03:27:14.923Z`–`2026-12-02T03:27:41.910Z` (about 27 seconds).
Each phase compiled and exercised **11 actual Desktop source files**, with these
whole package/source selections:

| Phase    | Producer source                                                                                       | Desktop source                                                                                            | Installed archive files verified |
| -------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Current  | [`8e24bed4`](https://github.com/777genius/pr-monitor/commit/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a) | [`d201297e`](https://github.com/777genius/agent-teams-ai/commit/d201297e9fa635072419bd72b77beb771382549b) | 835                              |
| Rollback | [`bd4f35ae`](https://github.com/777genius/pr-monitor/commit/bd4f35aefdae6cb9044657cfd11f74018b189c20) | [`cab27298`](https://github.com/777genius/agent-teams-ai/commit/cab27298860f03c78f932b6b452e87e442e78966) | 811                              |
| Recovery | [`8e24bed4`](https://github.com/777genius/pr-monitor/commit/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a) | [`d201297e`](https://github.com/777genius/agent-teams-ai/commit/d201297e9fa635072419bd72b77beb771382549b) | 835                              |

The rollback producer was independently qualified by
[publisher 46787009526](https://github.com/777genius/pr-monitor/actions/runs/46787009526).
This execution qualifies the tested `cab27298` + `bd4f35ae` pairing. The historical
`cab27298` installation pinned `77976ef7`; it is not rewritten as having used
`bd4f35ae` at that time.

All three isolated installs checked TS7 source types and Node dependency
declarations, the actual GitHub module, legacy and Inflight server rendering,
retained public APIs, a single React instance, CSS/font identity and scoped
file-backed preferences across separate processes. Browser declarations retain
the host's existing `skipLibCheck` policy; the separate Node declaration check
remains strict. Preferences survived rollback and recovery, unrelated dependency
resolution stayed unchanged and the receipt confirms unchanged root inputs.
The current/recovery consumer lock SHA-256 is
`645e3a342e65a31135d51370d6b25d3a9f107bc338b5490b794a1c9021fc9ce7`;
the rollback lock SHA-256 is
`044ba5a4c698c97bcbd8f3a6b97e975f40527ecd3e28dd19ca097a5cf5a5b44e`.
Lifecycle scripts were disabled only in this disposable consumer. The normal
Desktop install above ran its native postinstall successfully. E18's source/
packed-consumer result does not establish Electron, pixel or packaged-launch
acceptance.

S132 runtime restoration and the E09/E11/E12 restart scenarios are implemented
as detailed in the traceability section below. Native Electron, the paired visual
gallery and its owner review, packaged/offline assets, the required platform/live
observations, final CI and protected merges remain separate acceptance gates.
The local executor's recorded Unix-socket restriction produced no native PASS;
the historical broader build/workspace limits below remain recorded and are not
overridden by these focused source and installed-cohort results.

At this checkpoint the producer's
[platform CI 46801773268](https://github.com/777genius/pr-monitor/actions/runs/46801773268)
was pending and its
[publisher 46801765990](https://github.com/777genius/pr-monitor/actions/runs/46801765990)
was queued. Desktop's exact-source
[Full qualification 46802565408](https://github.com/777genius/agent-teams-ai/actions/runs/46802565408),
[native qualification 46802565380](https://github.com/777genius/agent-teams-ai/actions/runs/46802565380)
and [packaged qualification 46802565147](https://github.com/777genius/agent-teams-ai/actions/runs/46802565147)
were queued at that historical snapshot and were subsequently superseded/cancelled.
Both linked PRs were ready, open and unmerged at that checkpoint. The local receipts
do not replace those required results, the owner visual checkpoint or protected
merge/main-branch verification.

## Historical 939 installed-cohort checkpoint

The producer source at this earlier checkpoint was
[`939c10e8542a68232449f4678afe2145fd3cd697`](https://github.com/777genius/pr-monitor/commit/939c10e8542a68232449f4678afe2145fd3cd697),
tree `7dc210153112bfbdcfae486b9b9033da399ee56c`. Its unchanged full local
`pnpm check` passed: all three package builds, native TS7, typed lint,
architecture/topology, all seven Foundation capabilities, formatting, strict
clean packed-consumer validation, **221 package tests** and **11 provenance/
architecture regressions**. Replay verified the complete **144-file** import
and adaptation manifest against the pinned original. Independent technical
review covered the final deployment-history change and its regressions.

The new deployment-status reader preserves a prior successful completion after
GitHub marks a deployment inactive only when bounded native history proves the
exact job start, attempt and environment. It retains the original completion
time; inactivity does not imply cancellation or current production health.
Malformed or missing proof stays unavailable, while pagination and the status
history retention boundary remain explicitly partial. The React package now
owns its exact Tailwind 4 dependency; the strict packed consumer uses host
Tailwind 3 without relaxing peer checks.

Desktop commit
[`15a12baad29bb2fdb0320cf4e15ff7b0bc9dd83e`](https://github.com/777genius/agent-teams-ai/commit/15a12baad29bb2fdb0320cf4e15ff7b0bc9dd83e)
pins the coherent three-package cohort and normally regenerated lockfile:

| Package | SHA-256                                                            |
| ------- | ------------------------------------------------------------------ |
| Core    | `29ab576a9d3c4e9e4f33420046a9be9308150b38309a2537e78a14d81090e721` |
| GitHub  | `c9c1c0e469fdd41bbe7e9c710c0a440d9189e94ec3ecefcf2ae524c41cfe98b2` |
| React   | `8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab` |

The normal frozen Desktop install, including native postinstall, passed. All
**811 installed package files** matched those archives byte for byte. Actual
resolution keeps host Tailwind **3.4.19** and package-owned Tailwind **4.3.5**.
The installed-cohort feature suite passed **395 tests in 35 files**, including
notification credential isolation, and `pnpm typecheck:pr-monitor` passed.
The multiple-image settings correction in
[`a4ff0c8be41a6a7f778e756c1539bd41e329941d`](https://github.com/777genius/agent-teams-ai/commit/a4ff0c8be41a6a7f778e756c1539bd41e329941d)
also demonstrated its sparse-array regression failing before the fix; the final
two affected suites passed **12 tests**. Source-size and provisioning-architecture
guards passed. The completed native fixture and visual-gate preflight passed
**29 tests**, including both CLI/device held-response release, revocation and
timeout paths. The added deterministic race regression expires the real signal
during the awaited state read and release-receipt write; both boundaries reject
a timeout after the correction. The maintained feature typecheck passed after
the final E16 correction. These checks ran on the recovered working tree
containing the remaining native/visual harness changes; final exact-tree receipts
remain required.

The final-source [publisher](https://github.com/777genius/pr-monitor/actions/runs/46789317143)
and [three-platform CI](https://github.com/777genius/pr-monitor/actions/runs/46789324599)
were still pending at this checkpoint. The local archives are fully qualified by
the exact-source local gate; remote publication, its byte comparison and the
required platform matrix are separate outstanding checks.

The local native attempt was blocked before qualification because this executor
denied the Unix sockets required by the Linux display/keyring session. It produced
no native PASS. The maintained GitHub native and packaged workflows must provide
the actual Electron evidence. The full workspace typecheck was killed with exit
137 without a compiler diagnostic, both normally and with a bounded Go allocator;
this is an unresolved execution result, not a typecheck pass.

The normal local build also stopped at the `tsx` CLI's denied Unix IPC socket.
Executing the same build steps with Node's `--import tsx` entry preserved the
prebuild checks and built the controller, MCP, Electron main and preload, but the
renderer build was then killed with exit 137. Neither attempt qualifies the full
host build or the packaged renderer. The pricing refresh produced during that
attempt was restored and is not part of the change.

The broad workspace test attempt exposed the missing Node-only SQLite binding
in this recovered desktop installation. After installing that existing pinned
alias's native binary and verifying its in-memory query, all **225 tests in the
eight affected suites passed**. The initial broad run was interrupted after this
diagnosis; it is not a full workspace test pass. These local limits do not waive
the unchanged Full qualification or platform/native gates below.

## Recovered checkpoint

The previous producer source `1a671b4459f44d7586c0310a5b876b3b095f68b2` completed
the full local check (161 tests, packed consumer and formatting) and the
[qualified artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46747195551).
These are historical results. They do not certify subsequent fixes or Desktop.

The handoff contained unpublished Desktop accuracy, source configuration and native
scenarios. Those changes and the approved plan were recovered without discarding
the previous implementation. Final qualification must use a coherent, source-pinned
0.2.0 package cohort and its actual installed artifacts.

## Review corrections in this continuation

- Pane navigation uses the actual string returned by `getPaneForTab`.
- Accuracy reloads durable state after a committed write whose view generation
  retires before acknowledgement; it cannot lose an already stored estimate.
- Queue forecasts require a known, unique, contiguous position prefix. Unknown,
  missing and duplicate positions cannot invent a predecessor or an immediate merge.
- Ordinary PR workflow definitions use GitHub's executed `WorkflowRun.file` with
  immutable revision and run identity proof. PR head YAML is not substituted for
  the executed definition. Opaque node IDs and canonical run URLs support large IDs.
- Workflow proof reads preserve inventory capacity and the final queue-verification
  reserve within the existing total request budget.
- The icon dependency is selected within the host's unchanged release-age policy.
- A forecast is acknowledged only when its row intersects the window and every
  clipping ancestor, including the Desktop page's outer scroller.
- Production-settings authority failures immediately clear old private payloads,
  before a delayed follow-up authority read can finish.
- Sign-out and cancellation revoke native authority without resolving a possibly
  missing worktree or origin; an older pending login cannot resume after revocation.
- An unsupported repository after saving production settings immediately clears
  the old repository, list, inspector and selection, while the explicit legacy
  board-to-list compatibility path remains available.
- Consent now requires an immutable repository ID witnessed under the selected
  account. A fresh reader is bound to that ID; a repository-ID mismatch is rejected
  before local or production sources and publication. Detection retires the
  current lease, purges its accuracy history and requires reconnect.
- Accuracy revocation can purge durable history before a restarted session loads
  its first board. Late reads and connect attempts cannot retire a successor grant.
- Acknowledgements and production configuration revalidate repository identity.
  The lease retains the greatest concurrent identity `Retry-After`; an older
  successful probe cannot clear a newer cooldown or proceed to publication.
- Transient production-configuration failures withhold unverified private payloads
  while preserving connection intent. Automatic and manual refresh respect the
  provider's `Retry-After`.
- Default-branch shipping uses bounded same-response repository/run/attempt proof,
  positive immutable ancestry and exact job/deployment joins. Shared PR groups,
  target selection, registry candidates and outcome scoring use one selector.
  Replaced failures and cancelled builds remain historical; unrelated failures
  and unknown or unstarted verification jobs retain their meaning.
- A single production target can configure up to four distinct images. Each keeps
  its own digest, revision and manifest platforms. A failed image cannot inherit
  commit identity or healthy/current status from a successful sibling.
- Clipped text is measured after layout, resize and font loading so the original
  tooltip is available on first keyboard focus, with unchanged DOM geometry.

## Historical 022d source candidate

Producer [commit 022d153](https://github.com/777genius/pr-monitor/commit/022d153118c1e8d531bf48efae519d0c57e3817d)
has tree `32443ee1fc2cbe697ea1dd70ac6d3c8957fe3009`. The initial 30-file Core/GitHub
source/test review manifest is
`55b4074aaed4c3f30877b6e227b7847221f960663523e415b6b5d897fa70ee53`.
Its independent review approved the exact bytes, including the final type-only
fixture annotations; production behavior and assertions were unchanged by those
annotations. React's keyboard correction was separately reviewed.
The final 34-file source/provenance manifest, including the subsequent reviewed
selection-helper extraction, is
`eb573d4d5a21799f91d3f43513432e815550d6c73d95021cb9c4def29b489d85`.

Executed local checks for this source:

- Core and GitHub package compilation passed in the unchanged full-check route.
- The entire maintained `tsconfig.tests.json` compiled with the pinned native TS7
  executable and unchanged project configuration; all **212 package tests passed**.
- All **11 architecture/provenance regressions passed**, including reproducible
  replay, source/patch tampering, conflicts and reconstruction of a prior receipt.
- Source architecture, topology and the normal formatter check passed; formatting
  covered 317 files. The source replay verified all **144 tracked import/adapter
  files** against the pinned original. The only new lock entries are the three
  explicitly local shipping adapters.
- The complete local `pnpm check` did not pass: after Core/GitHub compilation,
  React compilation was killed with exit 137 without compiler diagnostics.
  `pnpm check:changed` was also killed without a diagnostic. These local execution
  limits do not waive either the full source gate or final consumer qualification.

The preceding `37d456e` [publisher](https://github.com/777genius/pr-monitor/actions/runs/46778668158)
completed full package builds, architecture and typechecking, then reported one
typed-lint diagnostic: selection-function complexity 21 exceeded the unchanged
limit of 20. The current commit extracts the existing replacement block into a
private typed helper. Independent review confirmed identical selection semantics;
the exact-config targeted typed lint, fresh Core build, full test-project compile
and all 212 package tests passed after that change. Provenance was regenerated and
the complete 144-file replay passed again. The failed earlier publisher is not
treated as qualification or as an available artifact cohort.

The exact-head [publisher](https://github.com/777genius/pr-monitor/actions/runs/46779664080)
and [platform CI](https://github.com/777genius/pr-monitor/actions/runs/46779670300)
are pending. The final consumer must install and qualify a coherent three-package
cohort from this source after the publisher succeeds.

The 19-file native harness review manifest is
`5d2dc1d666526bb90ea5a6b4b27086b235f8220e9cc176c541ccc6f718955b6a`.
Independent review approved its raw shipping/multiple-image journeys, real
lowercase team registration, native keyboard/focus assertions and symmetric
wheel-based viewport resets. It specifies 67 strict pairs, 40 tooltip families,
two additional equivalent-trigger receipts, and a separately documented
two-image keyboard-first accessibility correction. These are required scenarios,
not executed native PASS results.

## Historical f70 installed-cohort preflight

The identity-review checkpoint used producer source
`f70d6dd54e6bacd3a0944c9bb096c1008de3fcce`, with a coherent local
Core/GitHub/React 0.2.0 cohort. These results precede the shared-shipping,
multiple-image and keyboard-first tooltip corrections:

- **Producer tests and packed consumer:** all 185 maintained tests and `pack:check`
  passed. The repeated pack produced identical archive bytes. The full local
  source check did not complete: typed lint was killed without a diagnostic.
- **Actual Desktop installation:** frozen install and the unchanged policy check
  for 2,566 lock entries passed. All 783 installed package files matched their
  exact-source local archives byte for byte.
- **Desktop tests:** normal Vitest configuration on the installed cohort, without
  source aliases, passed 384 tests in 34 files: 383 PR Monitor tests and one
  notification credential-isolation regression.
- **Raw preflights:** all 16 cases across `local-evidence-fixture`,
  `provider-fixture` and `visual-pixels` passed on the installed cohort without aliases.
- **Native harness TypeScript:** the maintained
  `scripts/tsconfig/tsconfig.desktop-e2e.json` check passed on this cohort.
- **Broader feature TypeScript:** `tsconfig.pr-monitor.json` was attempted again
  and killed with exit 137 without a diagnostic. The check remains unresolved.
- **Independent technical review:** the final 14-file application, adapter,
  persistence, hook and regression-test manifest was approved, including the
  monotonic-cooldown race fix. Its SHA-256 is
  `d8067c4aef254d9de414b6e4b831be48fc8860935873f52e46cd2c1e39889c22`.

Local receipts are `/tmp/pr-monitor-desktop-a25-all-tests.log`,
`/tmp/pr-monitor-desktop-a25-all-raw.log` and
`/tmp/pr-monitor-desktop-a25-harness-types.log`; the feature typecheck log
`/tmp/pr-monitor-desktop-a25-all-types.log` is empty after the killed process.

The exact-source
[artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46763282909)
failed at typed lint: the repository-binding regression used a nullable boolean
assertion. The ordinary follow-up commit
`ef6a28a86c000139989815a6ec9807918dd29ad6` corrects that assertion. No qualified
artifact cohort exists for `f70d6dd`; local tests and package checks did not qualify
that source for final consumption. Subsequent changes require a new exact-source
publisher result and three-archive byte comparison. The harness typecheck and raw
fixtures do not constitute native execution.

The corrected source `ef6a28a86c000139989815a6ec9807918dd29ad6` subsequently passed
[publisher 46768615716](https://github.com/777genius/pr-monitor/actions/runs/46768615716),
including the unchanged full source gate and pinned-source replay. The three
independently fetched archives at artifact commit
`7e7d7f4ebc7f6a3523aaef2794e2c8a65515ab69` matched the earlier local runtime
archives byte for byte: Core SHA-256
`25d25c592cf3c28e14bd8e9c630cf82a0d970a27b0c0a594eac29f1e068d67f5`,
GitHub `1247cbcabe2985f59fc8f431d1e63ab0dd163b4ed1eb5a87e87a38d010b3b450`,
and React `d8d9582967d7eae8e59993d8071a6da8013e8fd421c541741e6d5ab8a16b20d9`.
The source-only assertion correction did not change shipped package bytes. This
establishes a qualified prior archive cohort, not final qualification of the later
shared-shipping, multiple-image or accessibility changes, nor a platform-matrix pass.

The account-bound identity witness uses one existing capped inventory request.
A successful board adds one final identity inventory request. The native E05 audit
requires exactly six inventory and 31 detail requests, with its REST ceiling unchanged.
Acknowledgement and configuration each use one identity request outside cooldown.

### Repository identity proof boundary

The new repository-wide reader checks the trusted expected repository ID before
mapping inventory and admitting board/cache data. Legacy list/get PRs carry the ID
from the same REST PR response; selected detail checks initial and final PR identity.
A returned PR without that proof is withheld. An empty legacy list carries no PR
identity evidence.

The existing legacy checks/statuses/reviews child envelopes do not carry repository
identity. The initial/final PR checks therefore do not establish a complete ABA
guarantee for those child responses when an owner/name is reused. No such guarantee
is claimed. The correction covers the approved new repository-wide cache/endpoints
and strengthens the selected-PR boundary without rewriting legacy transport or
adding an authentication service.

## Historical 77976 cohort qualification

The preceding producer source was `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.
Its local build, typecheck, all 175 maintained package tests, and packed public
entrypoints in an isolated clean consumer passed. The complete local command did
not pass: the environment killed the typed-lint subprocess without a diagnostic.
The exact-commit [qualified artifact publisher](https://github.com/777genius/pr-monitor/actions/runs/46755891110)
subsequently passed its full source gate and original-source replay. The required
three-platform CI matrix is tracked separately and is not implied by this Linux
publisher result.

Desktop's frozen install of all three locally built 0.2.0 archives passed, including
the unchanged supply-chain policy check for 2,566 lock entries. On these installed
packages, the 31 feature/credential-isolation test files passed all 342 tests, and
all 12 raw provider/local-evidence/pixel-gate preflights passed. These results precede
the repository-identity correction and final qualification. The subsequent
revocation composition suite passed 16 cases, and all 32 polling tests passed after
adding the unsupported-repository regression.
The maintained `scripts/tsconfig/tsconfig.desktop-e2e.json` native TypeScript check
also passed at that checkpoint. The broader feature typecheck was killed by this
environment without a diagnostic. These historical checks do not certify the
subsequent identity and cooldown corrections.

At that checkpoint the local native environment rejected both filesystem and
abstract Unix socket listeners (`EPERM`). Private D-Bus and the exact Xvfb invocation
failed before Electron started. Native, keychain, paired-gallery and packaged evidence
must come from the existing suitable CI runners; no native PASS is claimed here.
All three local archive byte streams matched the independently downloaded,
SHA-256-verified source-pinned CI cohort for `77976ef7dd6b558a7cf9c1a2f5bbbd5f6074e3d7`.

The earlier Desktop native run
[46739632765](https://github.com/777genius/agent-teams-ai/actions/runs/46739632765)
failed at TypeScript before launching Electron because the installed 0.1.0 cohort
lacked the Inflight contracts, board entrypoint and GraphQL transport. The current
0.2.0 installed-file comparison and feature tests address that dependency gap;
they do not retroactively turn the earlier native run into a pass.

## Executed native checkpoint and corrections

Desktop checkpoint `9e25875fb94e28745c736c8cf3f9146889f37ec9` reached the actual
Electron runner in
[run 46762348589](https://github.com/777genius/agent-teams-ai/actions/runs/46762348589).
Frozen installation, sandbox setup, feature TypeScript and feature/security tests
passed. CLI, device and paired-visual journeys each failed before the first
acceptance assertion. Their screenshots show the production team validator's
`teamName contains invalid characters` error: generated team IDs used uppercase
`TEST-` prefixes.

All six fixture team IDs now use valid lowercase slugs. A maintained test invokes
the actual production validator, reproduced the exact failure before the change,
and passed both fixture tests after the correction. The production validator,
registered team/header entry path and timeouts remain unchanged. This resolves
the identified fixture defect; the corrected native journeys still require a new
successful run.

The checkpoint's Notification Channels workflow stopped at the changed-production
formatting check, before native execution. Normal formatting of the task-owned
production files resolves the reported style differences. The independently
reviewed identity/cooldown and multiple-image application files were already
canonical and retained their approved hashes.

## Error and recovery interpretation

The plan's retained-board behavior applies when the host can still establish the
board's authority. An optional health-source failure preserves the independently
authorized PR and registry evidence, while clearing the unsupported live claim.
If the repository/account authority cannot be revalidated, private board/detail
payloads are masked. Connection intent remains; recovery performs fresh inventory
and detail reads. This preserves the plan's authority and revocation invariants.
The native E14 and E15 scenarios check these two distinct cases.

## Feature-to-evidence traceability

**Historical candidate checkpoint (2026-12-07, before final #1377 qualification):** The implementation and local-test descriptions and the Native / visual status cells in the feature crosswalk below preserve the earlier candidate snapshot. Their `Pending E05/E10`, `Pending E11`, and similar labels are historical and are superseded by the final delivery qualification at the top of this document. The separate **Live evidence / remaining boundary** column is intentionally retained: fixture-provider receipts do not claim authorized live-account or production evidence.

The existing [§16.12 F→S→T crosswalk](pr-monitor-inflight-full-parity.md#1612-f01f25-acceptance-crosswalk--exact-work-and-proof)
remains the authoritative mapping of F01–F25 to S001–S108 and the planned test
suites. The [§18 source refinements S109–S132](pr-monitor-inflight-full-parity.md#18-additional-24-source-specific-implementation-steps-s109s132)
are attached to the affected rows below. This gives feature implementation steps a
transitive path to concrete source, tests and the existing E01–E18 journeys;
it does not create a second set of 132 completion checkboxes or certify a whole
F/S group from one assertion.

Executed evidence is source-scoped in the latest checkpoint above: producer
`d1d1270` passed full package qualification, all three platform CI jobs and remote
publication. Desktop `7c42283` passed **488 installed feature/credential tests in
47 files**, its maintained feature typecheck/preflights/security gate and an
actual E18 consumer round trip. Both native journeys passed the 303-row inventory
and source assertions, then failed the draft-detail expected-text predicate.
The paired journey passed the original/embedded font-hash witness, then failed
the initial viewport hit test before any screenshot pair. Four exact native URL
actions passed per native journey; the remaining actions were not reached.
The source-scoped positive native checks are
listed above. These shared totals overlap with focused runs and must not be added
to them. Current corrections and remaining action assertions require their own executed
evidence. Historical E18 receipts retain their source pins. The crosswalk's
baseline producer links remain pinned to `8e24bed4` and Desktop links to
`557d3291`; current changes and exact source are identified above. A linked
scenario is an implemented check, not a native PASS. Final-source native,
visual/platform and authorized live-source acceptance remain unconfirmed.
Fixture-provider evidence is distinct from live accounts.

The producer's [complete original-file disposition](https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/upstream/inflight/source-disposition.md)
accounts for all **102 original files** using exactly the §15.2 dispositions:
4 imported unchanged, 54 imported with explicit patch, 35 standalone infrastructure
intentionally replaced and 9 dev-only fixture/reference files; none is additionally
claimed as reused pure behavior through an existing host adapter. Original Git
blobs and concrete host replacement paths are included.
The 144-file replay closure maps 58 original paths plus extracted/new targets;
its successful replay does not by itself account for every standalone collector
or establish behavioral, visual, native or live parity.

### Board, lifecycle presentation and interaction

| Feature / source refinement                   | Implementation                                                                                                                                                                                                              | Executed local evidence and limits                                                                                                                                                                                                                                                                                                  | Native / visual evidence                                                                                                                                                                                                                                                       | Live evidence / remaining boundary                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| **F01 Board/axis**; S109–S110                 | [InflightBoard][q-producer-inflightboard-tsx], [Timeline][q-producer-timeline-tsx] and [repository projection][q-producer-repository-board-projection-ts] retain the board and source time coordinates.                     | [source replay tests][q-producer-inflight-source-test-ts], [projection tests][q-producer-repository-board-projection-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover retained source and the 303-row raw inventory. This is not a pixel/geometry result.                                           | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                           | Authorized real-repository row/time receipt pending; fixture inventory is not a live-account run.                          |
| **F02 Sections/folds**                        | [section derivation][q-producer-sections-ts] and [board state][q-producer-board-state-ts] retain section precedence and folding.                                                                                            | [source replay tests][q-producer-inflight-source-test-ts] and [projection tests][q-producer-repository-board-projection-test-ts] cover source/projection behavior. Executed local evidence does not prove all disclosure interactions.                                                                                              | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts], [paired visual journey][q-desktop-visual-parity-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts].                                                                            | Presentation has no separate live transport gate; current-source section state still depends on qualified provider reads.  |
| **F03 Group/order**; S112                     | [group derivation][q-producer-groups-ts], [view preferences][q-producer-view-prefs-ts] and [stack projection][q-producer-repository-board-stacks-ts].                                                                       | [source replay tests][q-producer-inflight-source-test-ts], [projection tests][q-producer-repository-board-projection-test-ts] and raw queue/stack cases in [raw provider preflights][q-desktop-provider-fixture-test-ts]; pointer, keyboard and saved ordering remain native proof.                                                 | Pending E08/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                           | No separate live gate for view order; verified stack/queue association requires authorized source evidence.                |
| **F04 Stages/CI spans**; S111, S115–S119      | [CI reader][q-producer-board-ci-ts], [run reconciliation][q-producer-board-ci-reconciliation-ts] and [workflow projection][q-producer-repository-board-workflows-ts] retain exact head/run/attempt history.                 | [CI tests][q-producer-repository-board-ci-test-ts], [reconciliation tests][q-producer-repository-board-reconciliation-test-ts], [workflow projection tests][q-producer-repository-board-workflows-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                                                       | Pending E06/E07: [native provider journey][q-desktop-provider-scenarios-ts] must observe running, changed head, retry and historical cancellation.                                                                                                                             | Authorized real workflow transition receipt pending; successful fixture polling is not an event-delivery claim.            |
| **F05 Markers**; S112–S113, S125–S126, S130   | [marker projection][q-producer-repository-board-markers-ts], [local spans][q-producer-repository-board-local-spans-ts] and [session events][q-desktop-sessionactivity-ts] distinguish source-backed Git/queue/deploy facts. | [projection tests][q-producer-repository-board-projection-test-ts], [local-span tests][q-producer-repository-board-local-spans-test-ts], [session regressions][q-desktop-sessionactivity-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts].                                                                | Pending E08/E11–E13 and marker tooltips: [native Desktop entry][q-desktop-pr-monitor-desktop-ts], [shipping journey][q-desktop-shipping-scenario-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts].                                                        | Real authorized commit/push/gate and deployment observations pending; no synthetic marker is accepted as live proof.       |
| **F06 Forecast/progress**; S119–S123          | [shared forecast engine][q-producer-derive-ts], [calibration projection][q-producer-calibration-projection-ts], [forecast rail][q-producer-trackforecast-tsx] and [progress pill][q-producer-progresspill-tsx].             | [engine/DAG tests][q-producer-inflight-projection-test-ts], [forecast presentation tests][q-producer-forecast-evidence-test-tsx] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover calibrated and missing-definition/fallback evidence.                                                                       | Pending E08–E10: [native provider journey][q-desktop-provider-scenarios-ts], [accuracy journey][q-desktop-accuracy-scenario-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                       | Comparable real run history and observed forecast receipt pending; uncalibrated fallback is not measured accuracy.         |
| **F07 Queue/stack**; S112, S122               | [queue reader][q-producer-board-ci-queue-ts], [stack projection][q-producer-repository-board-stacks-ts] and [repository projection][q-producer-repository-board-projection-ts].                                             | [projection tests][q-producer-repository-board-projection-test-ts], [queue revalidation tests][q-producer-queue-revalidation-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] exercise provider positions, ejection/requeue, gaps, duplicate slots and fork ambiguity.                                    | Pending E08: [native provider journey][q-desktop-provider-scenarios-ts] must retain cancelled history and use the new provider entry/head on requeue.                                                                                                                          | Authorized real queue transitions pending; unknown capacity/position stays unknown.                                        |
| **F08 All tooltips**; S118                    | [Tips][q-producer-tips-tsx], [clipped Text][q-producer-text-tsx] and [run tooltips][q-producer-runtips-tsx] retain original content/portals with the explicit keyboard-first correction.                                    | [source replay tests][q-producer-inflight-source-test-ts] and [pixel/acceptance preflights][q-desktop-visual-pixels-test-ts] check custody and gate failure behavior. They do not execute the tooltip interaction matrix.                                                                                                           | Pending E10/T12: [paired visual journey][q-desktop-visual-parity-ts], [supplemental visual cases][q-desktop-visual-supplemental-ts] and [whole-gallery acceptance][q-desktop-visual-acceptance-ts]; 40 families, two equivalent triggers and the declared keyboard correction. | No separate live gate for tooltip geometry; source claims within tooltips require their corresponding source evidence.     |
| **F09 PR detail**; S110, S125–S128, S130–S131 | [DetailPanel][q-producer-detailpanel-tsx], [DetailPath][q-producer-detailpath-tsx] and [detail reader][q-producer-board-details-ts].                                                                                        | [repository reader tests][q-producer-repository-board-test-ts], [projection tests][q-producer-repository-board-projection-test-ts], [project integration tests][q-desktop-projectmonitor-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover counters, partial review evidence and source binding.     | Pending E05/E07/E10–E14: [native provider journey][q-desktop-provider-scenarios-ts], [paired visual journey][q-desktop-visual-parity-ts] and [native Desktop entry][q-desktop-pr-monitor-desktop-ts].                                                                          | Real authorized PR/review/local/production detail receipt pending; partial connections remain explicit.                    |
| **F10 Run graph**; S115–S119                  | [executed-file reader][q-producer-workflow-run-file-ts], [definition parser][q-producer-workflow-definition-ts], [shared flow engine][q-producer-flow-ts] and [RunSheet][q-producer-runsheet-tsx].                          | [executed-file tests][q-producer-workflow-run-file-test-ts], [definition tests][q-producer-workflow-definition-test-ts], [engine/DAG tests][q-producer-inflight-projection-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover exact attempts, a real dependency diamond and unknown/ambiguous graphs. | Pending E07/E10: [native provider journey][q-desktop-provider-scenarios-ts] and [paired visual journey][q-desktop-visual-parity-ts] must prove native lineage, exact job links and focus restoration.                                                                          | Real executed workflow definition/job history receipt pending; PR-head YAML is not interchangeable with the executed file. |

### Local evidence, metrics and production

| Feature / source refinement                  | Implementation                                                                                                                                                                                                                                     | Executed local evidence and limits                                                                                                                                                                                                                                                                                                                                                                               | Native / visual evidence                                                                                                                                                                                                                                                   | Live evidence / remaining boundary                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F11 Agent rail/state**; S125–S129          | [branch activity][q-desktop-branchactivity-ts], [native process probe][q-desktop-nativelocalprocesses-ts] and [session projection][q-producer-repository-board-sessions-ts].                                                                       | [session regressions][q-desktop-sessionactivity-test-ts], [native-process regressions][q-desktop-nativelocalprocesses-test-ts], [process projection tests][q-producer-repository-board-processes-test-ts] and [owned local fixture preflight][q-desktop-local-evidence-fixture-test-ts].                                                                                                                         | Pending E11 on the required native platforms through [native Desktop entry][q-desktop-pr-monitor-desktop-ts]; fixture-owned process existence is not Electron execution.                                                                                                   | Authorized real client/process observation pending where available. Transcript activity alone never proves a running process.                                       |
| **F12 Agent details**; S125–S128             | [session reader][q-desktop-sessionactivity-ts], [external client readers][q-desktop-externalsessionsources-ts], [session navigation][q-desktop-usesessionnavigation-ts] and [PanelCards][q-producer-panelcards-tsx].                               | [session regressions][q-desktop-sessionactivity-test-ts], [usage/request and parent-context tests][q-desktop-sessionusage-test-ts], [OpenCode path tests][q-desktop-externalsessionpaths-test-ts], [navigation tests][q-desktop-sessionnavigation-test-ts] and [session projection tests][q-producer-repository-board-sessions-test-ts] cover Claude/Conductor/OpenCode/bb, branch attribution, redaction and nullable usage.                                                                                                                             | Pending E10/E11: [native Desktop entry][q-desktop-pr-monitor-desktop-ts] and [supplemental visual cases][q-desktop-visual-supplemental-ts] must prove details and allowed session navigation.                                                                              | Real authorized client/schema observations pending; positive fixtures do not claim all installed client versions or account access.                                 |
| **F13 Local Git**; S130                      | [worktree reader][q-desktop-worktreeobservation-ts], [conflict preview][q-desktop-conflictpreview-ts] and [local projection][q-producer-repository-board-local-ts].                                                                                | [worktree tests][q-desktop-worktreeobservation-test-ts], [local projection tests][q-producer-repository-board-local-test-ts] and [real disposable Git fixture][q-desktop-local-evidence-fixture-test-ts] cover two worktrees, dirty/untracked/behind/unpushed and missing upstream.                                                                                                                              | Pending E12 via [native Desktop entry][q-desktop-pr-monitor-desktop-ts]: before/after HEAD/index/refs/object/worktree witnesses and detached/missing-upstream phase.                                                                                                       | Authorized project observation pending; read-only fixture proof does not authorize a user repository mutation.                                                      |
| **F14 TopBar metrics**; S120–S124, S131–S132 | [TopBarStats][q-producer-topbarstats-tsx], [summary engine][q-producer-summary-ts] and [repository projection][q-producer-repository-board-projection-ts].                                                                                         | [projection tests][q-producer-repository-board-projection-test-ts] covers 24-hour overlapping workflow buckets; [engine/DAG tests][q-producer-inflight-projection-test-ts] and [shipping/accuracy tests][q-producer-inflight-shipping-accuracy-test-ts] cover forecast/outcome semantics.                                                                                                                        | Pending E09/E10/E13/E15: [accuracy journey][q-desktop-accuracy-scenario-ts], [paired visual journey][q-desktop-visual-parity-ts] and [shipping journey][q-desktop-shipping-scenario-ts].                                                                                   | Authorized history/live-source metrics pending; merged, shipped and observed-live counts remain distinct.                                                           |
| **F15 ETA accuracy**; S119–S124, S132        | [shared backtest][q-producer-backtest-ts], [accuracy engine][q-producer-accuracy-ts], [host scoring][q-desktop-observedaccuracy-ts], [atomic ledger store][q-desktop-accuracystore-ts] and [historical stage reader][q-producer-stage-history-ts]. | [observed-accuracy tests][q-producer-inflight-observed-accuracy-test-ts], [host accuracy tests][q-desktop-observedaccuracy-test-ts], [ledger storage tests][q-desktop-accuracystore-test-ts] and [stage persistence tests][q-producer-stage-history-persistence-test-ts] pass. Restored cohorts retain original timings and stay stale without fresh job proof; stale cohorts do not supply current calibration. | Pending E09: [accuracy journey][q-desktop-accuracy-scenario-ts] and [history restart assertions][q-desktop-history-scenario-ts] require visible/clipped acknowledgement, production disk history, actual restart, original run-graph timings, recovery and single scoring. | Authorized displayed-forecast/outcome sample pending; replay calibration and persisted fixture estimates are not live accuracy samples.                             |
| **F16 Shipping**; S113, S120                 | [shipping proof reader][q-producer-board-shipping-proof-ts], [deployment evidence][q-producer-deployment-evidence-ts] and [shipping projection][q-producer-shipping-projection-ts].                                                                | [shipping tests][q-producer-repository-board-shipping-test-ts], [deployment-history tests][q-producer-repository-board-deployment-history-test-ts], [deployment reader tests][q-producer-deployment-evidence-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover shared inclusion, replacement and inactive history proof.                                                          | Pending E13: [shipping journey][q-desktop-shipping-scenario-ts] must retain historical cancellation and join the selected build/deployment/images.                                                                                                                         | Authorized merge/build/deploy/live and rollback receipt pending; an inactive deployment alone is not successful completion or current health.                       |
| **F17 Images/production**; S131              | [GHCR reader][q-desktop-ghcrregistry-ts], [manifest parser][q-desktop-registrymanifest-ts], [target reader][q-desktop-productiontarget-ts] and [settings][q-desktop-productiontargetsettings-tsx].                                                 | [registry tests][q-desktop-ghcrregistry-test-ts], [multiple-image tests][q-desktop-productionimages-test-ts], [target tests][q-desktop-productiontarget-test-ts], [settings disclosure tests][q-desktop-productiontargetsettings-test-tsx] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover digest/revision/platform identity, sparse configuration and failed sibling isolation.                                                                                   | Pending E13/E14: [production journey][q-desktop-production-scenarios-ts] and [shipping journey][q-desktop-shipping-scenario-ts].                                                                                                                                           | Explicit real target configuration and authorized registry/health observations pending. A tag, healthy sibling or source failure cannot establish an image as live. |

### Host integration, recovery and source qualification

| Feature / source refinement             | Implementation                                                                                                                                                                                                                                                                                         | Executed local evidence and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Native / visual evidence                                                                                                                                                                                                                                                                                                                        | Live evidence / remaining boundary                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F18 Refresh/freshness**; S114, S132   | [host polling/progress][q-desktop-useprojectpullrequests-ts], [read coordinator][q-desktop-boardreadcoordinator-ts], [source coordinator][q-producer-source-coordinator-ts] and [history restoration][q-producer-history-restoration-ts].                                                              | [polling regressions][q-desktop-polling-test-tsx], [coordinator tests][q-desktop-boardreadcoordinator-test-ts], [freshness tests][q-producer-repository-board-freshness-test-ts], [repository persistence tests][q-producer-repository-history-persistence-test-ts], [stage persistence tests][q-producer-stage-history-persistence-test-ts] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover visibility, coalescing, Retry-After, held-read cancellation and unchanged observation times across repeated outages.                                                                                | Pending E09/E15/E16: [history restart assertions][q-desktop-history-scenario-ts], [failure/recovery journey][q-desktop-failure-scenarios-ts] and [held-response revocation journey][q-desktop-revocation-scenario-ts].                                                                                                                          | **Current polling behavior:** next authorized successful poll observes available effects. Owner accepted polling on 2026-12-02. Known-job patches, event debounce and nine-event/SSE latency remain unimplemented future work, not current acceptance blockers. |
| **F19 View interactions**               | [board state][q-producer-board-state-ts], [viewport controls][q-producer-board-viewport-ts] and [view preferences][q-producer-view-prefs-ts] preserve original controls with a host project key.                                                                                                       | [source replay tests][q-producer-inflight-source-test-ts] and [polling regressions][q-desktop-polling-test-tsx] cover source and scope/disposal boundaries. They do not prove native zoom, pinch, shortcuts, restored focus or preference geometry.                                                                                                                                                                                                                                                                                                                                                                      | Pending E04/E10: [scope journey][q-desktop-scope-scenario-ts] and [paired visual journey][q-desktop-visual-parity-ts].                                                                                                                                                                                                                          | No separate live-service gate for input handling; real host tab/pane interaction remains pending.                                                                                                                                                     |
| **F20 Original styling**                | [scoped stylesheet][q-producer-inflight-css], [asset builder][q-producer-copy-assets-mjs] and [Allo font][q-producer-allovariable-woff2].                                                                                                                                                              | [source replay tests][q-producer-inflight-source-test-ts] and [clean packed consumer gate][q-producer-check-packed-ts] passed at the current checkpoint; [pixel-gate preflights][q-desktop-visual-pixels-test-ts] test rejection/receipt behavior, not actual pixel parity.                                                                                                                                                                                                                                                                                                                                              | Pending E10/E17: [paired visual journey][q-desktop-visual-parity-ts] and [packaged launch][q-desktop-packaged-launch-ts]; actual gallery, offline file renderer, host isolation and owner review.                                                                                                                                               | No separate live-source gate for styling. Native/platform and owner visual acceptance remain mandatory.                                                                                                                                               |
| **F21 History/compact rows**; S109–S110 | [inventory reader][q-producer-board-inventory-ts], [section derivation][q-producer-sections-ts] and [row projection][q-producer-repository-board-row-ts].                                                                                                                                              | [inventory/pagination tests][q-producer-repository-board-test-ts] cover old open PRs and 1,101 same-second terminal rows; [raw provider preflights][q-desktop-provider-fixture-test-ts] covers 301 open plus two recent terminal PRs.                                                                                                                                                                                                                                                                                                                                                                                    | Pending E05/E10: [native provider journey][q-desktop-provider-scenarios-ts] must retain all 303 rows through grouping/folding/scroll and [paired visual journey][q-desktop-visual-parity-ts] must qualify compact history.                                                                                                                      | Authorized repository inventory receipt pending. Pagination completeness and partial child evidence are separate claims.                                                                                                                              |
| **F22 Existing semantics**              | [legacy public reader][q-producer-reader-ts], [host composition][q-desktop-createprmonitorfeature-ts], [IPC adapter][q-desktop-ipc-ts] and [HTTP adapter][q-desktop-http-ts].                                                                                                                          | [legacy reader tests][q-producer-reader-test-ts], [legacy React tests][q-producer-timeline-test-tsx], [transport tests][q-desktop-transports-test-ts], [credential isolation][q-desktop-credentialisolation-test-ts], [host inspector remount tests][q-desktop-inspectordisclosure-test-tsx], [raw provider preflights][q-desktop-provider-fixture-test-ts] and packed consumer checks.                                                                                                                                                                                                                                                                                                          | Pending E01–E03/E17 via [native Desktop entry][q-desktop-pr-monitor-desktop-ts]; actual CLI, Device Flow/keychain, main/preload/renderer and packaged paths.                                                                                                                                                                                    | No production login/credential grant is implied. Existing legacy child-envelope identity limitations remain documented above.                                                                                                                         |
| **F23 Project scope**                   | [header action][q-desktop-prmonitoraction-tsx], [tab integration][q-desktop-prmonitortab-tsx], [authority epoch][q-desktop-authorityepoch-ts] and [grant coordinator][q-desktop-projectmonitor-ts].                                                                                                    | [project identity tests][q-desktop-projectmonitoridentity-test-ts], [registered-entry tests][q-desktop-entryfixture-test-ts], [account tests][q-desktop-githubaccounts-test-ts], [polling regressions][q-desktop-polling-test-tsx] and [raw provider preflights][q-desktop-provider-fixture-test-ts] cover identity/scope races and separate repository fixtures.                                                                                                                                                                                                                                                                                                                  | Pending E01/E04/E16: [native Desktop entry][q-desktop-pr-monitor-desktop-ts], [scope journey][q-desktop-scope-scenario-ts] and [revocation journey][q-desktop-revocation-scenario-ts].                                                                                                                                                          | Authorized project/account switching receipt pending; test-only second ServiceContext registration is not a verified SSH connection.                                                                                                                  |
| **F24 Recovery**; S124, S132            | [poll state/backoff][q-desktop-projectpullrequeststate-ts], [grant coordinator][q-desktop-projectmonitor-ts], [atomic history store][q-desktop-boardhistorystore-ts], [canonical history parser][q-producer-history-checkpoint-ts] and existing [local session readers][q-desktop-sessionactivity-ts]. | **21 host persistence cases pass** in [storage][q-desktop-boardhistorystore-test-ts], [grant][q-desktop-boardhistorygrant-test-ts] and [restart sign-out][q-desktop-boardhistorysignout-test-ts] tests. [Producer persistence tests][q-producer-repository-history-persistence-test-ts], [parser tests][q-producer-history-checkpoint-test-ts], [raw provider preflights][q-desktop-provider-fixture-test-ts] and the [local reconstruction regression][q-desktop-localhistoryfixture-test-ts] cover bounded restoration, fresh consent, corrupt/missing-field admission, authority races and existing-store continuity. | Pending native E09/E11/E12/E15/E16: [history restart assertions][q-desktop-history-scenario-ts], [local-history journey][q-desktop-local-history-scenario-ts], [failure/recovery journey][q-desktop-failure-scenarios-ts] and [revocation journey][q-desktop-revocation-scenario-ts]. Local E18 consumer evidence is recorded separately below. | Real authorized restart/recovery receipt pending; restored history cannot establish a live process, current CI readiness or production health.                                                                                                        |
| **F25 Original demo**                   | [independent original builder][q-desktop-visual-original-ts] pins the original commit/tree/demo/font; [supplemental visual cases][q-desktop-visual-supplemental-ts] remain separate from that unmodified baseline.                                                                                     | [source replay tests][q-producer-inflight-source-test-ts] and [gallery acceptance preflights][q-desktop-visual-pixels-test-ts] passed as recorded above. Neither constitutes executing the independently built original against Desktop.                                                                                                                                                                                                                                                                                                                                                                                 | Pending E10: [paired visual journey][q-desktop-visual-parity-ts], 67 strict pairs and the explicit accessibility correction, followed by owner review. E17 packaged visual/assets evidence is separate.                                                                                                                                         | The demo is qualification-only, never a production/live data source; source integration journeys use raw providers.                                                                                                                                   |

### S114 accepted polling baseline and future event work

The pinned original lists nine events: `pull_request`, `pull_request_review`,
`pull_request_review_thread`, `merge_group`, `workflow_run`, `workflow_job`,
`check_suite`, `deployment_status` and `push`. In the current host integration,
their persisted source effects are observable on the **next authorized successful
poll**, within the reader's source/budget/completeness boundaries. The host does
not receive or incrementally apply those nine native webhook payloads. Original
known-job patches, event-triggered debounce and subsecond update/latency parity
are **not implemented or verified**. On 2026-12-02 the owner explicitly accepted
the existing polling path for this delivery, closing the §12.17/A37 transport
choice. Those event semantics remain future work and are not current acceptance
blockers. Run/attempt reconciliation and safe refresh tests support the polling
path only. The existing snapshot/refresh and authorized read boundaries remain
the extension point; a later event adapter needs scoped invalidation and one
follow-up read for an event received while another read is active.

### S132 restoration and E18 local qualification

S132/§17.9 restart restoration now uses the [public history port][q-producer-history-port-ts],
[canonical parser][q-producer-history-checkpoint-ts] and the host's existing
atomic-write infrastructure through its [scoped history store][q-desktop-boardhistorystore-ts].
It retains bounded 30-hour terminal timings and pending reconciliation identities,
plus seven-day stage statistics. Immutable repository, durable account, context,
project and source policy identify each file. Each version-one envelope is limited
to 1 MiB, with at most eight policy files per scope. Fresh inventory and new explicit consent
precede restoration. A staged candidate can reach disk only under the same
request signal after the final account/repository/project checks. Sign-out also
purges files before a restarted process has created any grant. Confirmed authority
loss purges history, and a retired reader or remover cannot overwrite or delete a
successor's data.

The **21 host persistence regressions** and the producer's
[repository][q-producer-repository-history-persistence-test-ts],
[stage][q-producer-stage-history-persistence-test-ts] and
[parser][q-producer-history-checkpoint-test-ts] tests cover these boundaries.
Missing optional observation fields remain historical, pending identities require
fresh exact-attempt reconciliation, and repeated outages preserve original
timestamps. Restored stage samples do not become fresh from inventory alone or
consume the fresh sample cap. Invalid, foreign, future, oversized and expired
checkpoints report unavailable historical continuity without exposing stored
contents. The existing accuracy-ledger format is unchanged; neither current
readiness/health nor process liveness, credentials, PR text or raw source payloads
is restored from this history.

Local continuity is reconstructed through existing client transcript/session and
Git readers. The [local reconstruction regression][q-desktop-localhistoryfixture-test-ts]
passes through the production parser, collector, Git observation and projection
twice, preserving source session identity, projected IDs and historical markers.
Its commit refers to the owned repository's actual commit; push and gate records
are explicitly historical transcript fixtures, not executed remote pushes or
test-suite receipts. No separate raw local cache was added.

The extended [E09 history journey][q-desktop-history-scenario-ts] waits for the
production-written completed-run file, restarts the actual application with Actions
unavailable, requires zero provider reads before fresh consent, compares original
terminal and displayed graph timings, and then exercises recovery. The
[E11/E12 continuation][q-desktop-local-history-scenario-ts] reconstructs local
history across that restart and probes current process existence independently.
These scenarios are implemented; actual native execution remains a required
S132 acceptance gate. Tab/layout preferences remain restorable, while a new
application process restores no grant or automatic connection.

E18 now has both the executed producer replay/tamper/conflict checks and the
**passed actual consumer current → rollback → recovery** recorded at the current
checkpoint. The [consumer harness][q-desktop-cohort-rollback-ts] and its
[negative gate tests][q-desktop-cohort-rollback-test-ts] identify the tested
source-contract boundaries. The independently verified `94c689ad` receipt
metadata above records the exact three-package cohorts, Desktop source,
regenerated/frozen locks and installed bytes. Its successful probes covered
legacy/public API behavior and preference continuity. The full actual local
`94c689ad` receipt is preserved in this repository, with the earlier `6a2ffe39`
remote receipt retained at its immutable link. This is isolated consumer
and server-rendering evidence; required final CI, actual native/visual/packaged
runs, the owner visual checkpoint, protected merges and main-branch verification
remain required below. No production account or live target was granted or
exercised by these documentation updates.

[q-desktop-provider-fixture-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/provider-fixture.test.ts
[q-desktop-visual-parity-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/visual-parity.ts
[q-desktop-visual-supplemental-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/visual-supplemental.ts
[q-desktop-provider-scenarios-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/provider-scenarios.ts
[q-desktop-pr-monitor-desktop-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor-desktop.ts
[q-producer-inflight-source-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/tools/inflight-source.test.ts
[q-desktop-polling-test-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/polling.test.tsx
[q-producer-repository-board-projection-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-projection.test.ts
[q-producer-inflight-projection-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/inflight-projection.test.ts
[q-producer-inflightboard-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/InflightBoard.tsx
[q-producer-timeline-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/Timeline.tsx
[q-producer-repository-board-projection-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-projection.ts
[q-producer-sections-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/sections.ts
[q-producer-board-state-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/lib/board-state.ts
[q-producer-groups-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/groups.ts
[q-producer-view-prefs-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/lib/view-prefs.ts
[q-producer-repository-board-stacks-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-stacks.ts
[q-producer-board-ci-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-ci.ts
[q-producer-board-ci-reconciliation-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-ci-reconciliation.ts
[q-producer-repository-board-workflows-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-workflows.ts
[q-producer-repository-board-ci-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/repository-board-ci.test.ts
[q-producer-repository-board-reconciliation-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/repository-board-reconciliation.test.ts
[q-producer-repository-board-workflows-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-workflows.test.ts
[q-producer-repository-board-markers-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-markers.ts
[q-producer-repository-board-local-spans-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-local-spans.ts
[q-desktop-sessionactivity-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/sessionActivity.ts
[q-producer-repository-board-local-spans-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-local-spans.test.ts
[q-desktop-sessionactivity-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/sessionActivity.test.ts
[q-desktop-shipping-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/shipping-scenario.ts
[q-producer-derive-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/derive.ts
[q-producer-calibration-projection-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/calibration-projection.ts
[q-producer-trackforecast-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/TrackForecast.tsx
[q-producer-progresspill-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/ProgressPill.tsx
[q-producer-forecast-evidence-test-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/tests/features/inflight/forecast-evidence.test.tsx
[q-desktop-accuracy-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/accuracy-scenario.ts
[q-producer-board-ci-queue-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-ci-queue.ts
[q-producer-queue-revalidation-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/queue-revalidation.test.ts
[q-producer-tips-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/Tips.tsx
[q-producer-text-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/Text.tsx
[q-producer-runtips-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/RunTips.tsx
[q-desktop-visual-pixels-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/visual-pixels.test.ts
[q-desktop-visual-acceptance-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/visual-acceptance.ts
[q-producer-detailpanel-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/DetailPanel.tsx
[q-producer-detailpath-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/DetailPath.tsx
[q-producer-board-details-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-details.ts
[q-producer-repository-board-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/repository-board.test.ts
[q-desktop-projectmonitor-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/projectMonitor.test.ts
[q-producer-workflow-run-file-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/workflow-run-file.ts
[q-producer-workflow-definition-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/workflow-definition.ts
[q-producer-flow-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/flow.ts
[q-producer-runsheet-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/RunSheet.tsx
[q-producer-workflow-run-file-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/workflow-run-file.test.ts
[q-producer-workflow-definition-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/workflow-definition.test.ts
[q-desktop-branchactivity-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/branchActivity.ts
[q-desktop-nativelocalprocesses-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/infrastructure/nativeLocalProcesses.ts
[q-producer-repository-board-sessions-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-sessions.ts
[q-desktop-nativelocalprocesses-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/nativeLocalProcesses.test.ts
[q-producer-repository-board-processes-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-processes.test.ts
[q-desktop-local-evidence-fixture-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/local-evidence-fixture.test.ts
[q-desktop-externalsessionsources-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/externalSessionSources.ts
[q-desktop-usesessionnavigation-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/hooks/useSessionNavigation.ts
[q-producer-panelcards-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/PanelCards.tsx
[q-desktop-sessionnavigation-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/sessionNavigation.test.ts
[q-producer-repository-board-sessions-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-sessions.test.ts
[q-desktop-worktreeobservation-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/worktreeObservation.ts
[q-desktop-conflictpreview-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/conflictPreview.ts
[q-producer-repository-board-local-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-local.ts
[q-desktop-worktreeobservation-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/worktreeObservation.test.ts
[q-producer-repository-board-local-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-local.test.ts
[q-producer-topbarstats-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/components/TopBarStats.tsx
[q-producer-summary-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/summary.ts
[q-producer-inflight-shipping-accuracy-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/inflight-shipping-accuracy.test.ts
[q-producer-backtest-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/src/lib/backtest.ts
[q-producer-accuracy-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/upstream/collector/accuracy.ts
[q-desktop-observedaccuracy-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/core/application/observedAccuracy.ts
[q-desktop-accuracystore-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/infrastructure/accuracyStore.ts
[q-producer-inflight-observed-accuracy-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/inflight-observed-accuracy.test.ts
[q-desktop-observedaccuracy-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/observedAccuracy.test.ts
[q-desktop-accuracystore-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/accuracyStore.test.ts
[q-producer-board-shipping-proof-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-shipping-proof.ts
[q-producer-deployment-evidence-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/deployment-evidence.ts
[q-producer-shipping-projection-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/shipping-projection.ts
[q-producer-repository-board-shipping-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-shipping.test.ts
[q-producer-repository-board-deployment-history-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-deployment-history.test.ts
[q-producer-deployment-evidence-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/deployment-evidence.test.ts
[q-desktop-ghcrregistry-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/ghcrRegistry.ts
[q-desktop-registrymanifest-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/registryManifest.ts
[q-desktop-productiontarget-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/output/productionTarget.ts
[q-desktop-productiontargetsettings-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/ui/ProductionTargetSettings.tsx
[q-desktop-ghcrregistry-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/ghcrRegistry.test.ts
[q-desktop-productionimages-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/productionImages.test.ts
[q-desktop-productiontarget-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/productionTarget.test.ts
[q-desktop-production-scenarios-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/production-scenarios.ts
[q-desktop-useprojectpullrequests-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/hooks/useProjectPullRequests.ts
[q-desktop-boardreadcoordinator-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/input/boardReadCoordinator.ts
[q-producer-source-coordinator-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/source-coordinator.ts
[q-desktop-boardreadcoordinator-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/boardReadCoordinator.test.ts
[q-producer-repository-board-freshness-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/tests/features/pull-request-lifecycle/repository-board-freshness.test.ts
[q-desktop-failure-scenarios-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/failure-scenarios.ts
[q-desktop-revocation-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/revocation-scenario.ts
[q-producer-board-viewport-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/src/features/inflight/lib/board-viewport.ts
[q-desktop-scope-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/scope-scenario.ts
[q-producer-inflight-css]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/styles/inflight/inflight.css
[q-producer-copy-assets-mjs]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/scripts/copy-assets.mjs
[q-producer-allovariable-woff2]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/assets/inflight/AlloVariable.woff2
[q-producer-check-packed-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/tools/check-packed.ts
[q-desktop-packaged-launch-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/packaged-launch.ts
[q-producer-board-inventory-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/board-inventory.ts
[q-producer-repository-board-row-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/core/src/features/pull-request-lifecycle/application/inflight/repository-board-row.ts
[q-producer-reader-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/reader.ts
[q-desktop-createprmonitorfeature-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/composition/createPrMonitorFeature.ts
[q-desktop-ipc-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/input/ipc.ts
[q-desktop-http-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/adapters/input/http.ts
[q-producer-reader-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/reader.test.ts
[q-producer-timeline-test-tsx]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/react/tests/features/timeline/timeline.test.tsx
[q-desktop-transports-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/transports.test.ts
[q-desktop-credentialisolation-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/credentialIsolation.test.ts
[q-desktop-prmonitoraction-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/PrMonitorAction.tsx
[q-desktop-prmonitortab-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/PrMonitorTab.tsx
[q-desktop-authorityepoch-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/hooks/authorityEpoch.ts
[q-desktop-projectmonitor-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/core/application/projectMonitor.ts
[q-desktop-projectmonitoridentity-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/projectMonitorIdentity.test.ts
[q-desktop-githubaccounts-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/githubAccounts.test.ts
[q-desktop-projectpullrequeststate-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/renderer/hooks/projectPullRequestState.ts
[q-desktop-observedaccuracygrant-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/observedAccuracyGrant.test.ts
[q-desktop-loginrevocation-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/loginRevocation.test.ts
[q-desktop-visual-original-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/visual-original.ts
[q-producer-history-port-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/history-port.ts
[q-producer-history-checkpoint-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/history-checkpoint.ts
[q-producer-history-restoration-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/history-restoration.ts
[q-producer-stage-history-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/src/features/github-pull-requests/adapters/stage-history.ts
[q-producer-history-checkpoint-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/history-checkpoint.test.ts
[q-producer-repository-history-persistence-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/repository-history-persistence.test.ts
[q-producer-stage-history-persistence-test-ts]: https://github.com/777genius/pr-monitor/blob/8e24bed4e77dff89b34ae4ffe0b5bc6ae8b4c65a/packages/github/tests/features/github-pull-requests/stage-history-persistence.test.ts
[q-desktop-boardhistorystore-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/src/features/pr-monitor/main/infrastructure/boardHistoryStore.ts
[q-desktop-boardhistorystore-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/boardHistoryStore.test.ts
[q-desktop-boardhistorygrant-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/boardHistoryGrant.test.ts
[q-desktop-boardhistorysignout-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/boardHistorySignOut.test.ts
[q-desktop-localhistoryfixture-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/localHistoryFixture.test.ts
[q-desktop-history-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/history-scenario.ts
[q-desktop-local-history-scenario-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/local-history-scenario.ts
[q-desktop-cohort-rollback-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/cohort-rollback.ts
[q-desktop-cohort-rollback-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/cohort-rollback.test.ts
[q-desktop-sessionusage-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/sessionUsage.test.ts
[q-desktop-externalsessionpaths-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/externalSessionPaths.test.ts
[q-desktop-inspectordisclosure-test-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/inspectorDisclosure.test.tsx
[q-desktop-productiontargetsettings-test-tsx]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/productionTargetSettings.test.tsx
[q-desktop-entryfixture-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/features/pr-monitor/entryFixture.test.ts
[q-desktop-keyring-readiness-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/keyring-readiness.ts
[q-desktop-keyring-readiness-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/scripts/e2e/pr-monitor/keyring-readiness.test.ts
[q-desktop-tar8-consumer-compatibility-test-ts]: https://github.com/777genius/agent-teams-ai/blob/557d32915e0e94332d055b01bc43e25d2ca38707/test/workflows/tar8ConsumerCompatibility.test.ts

## Required final evidence

Final qualification is tied to the exact source, cohort, receipts and main verification above.

| Acceptance | Required evidence | Current final status |
| --- | --- | --- |
| E01 | Team entry, same-project tab reuse and explicit consent | PASS — native CLI/device receipts. |
| E02 | Real CLI/main/preload/renderer path | PASS — native CLI and packaged receipts. |
| E03 | Device pending/cancel, slow-down interval, success and OS credential storage | PASS — native Device Flow/system keychain receipt. |
| E04–E06 | A/B scopes and panes, 303 PR inventory, old-head reconciliation | PASS — native and packaged receipts. |
| E07–E09 | Executed PR DAG, queue transitions, comparable history, displayed forecast, completion and restart | PASS — native and packaged receipts. |
| E10/F20/F25 | Strict gallery, tooltip families, equivalent triggers, geometry/assets/interactions and explicit keyboard correction | PASS — 67/67, 40/40, 2/2, 1/1; zero masks; unchanged thresholds. |
| E11–E12 | Owned native process/session, two real temporary worktrees and non-mutation witnesses | PASS — native and all five packaged receipts, including corrected Windows ARM64. |
| E13–E14 | Deployment/registry/live correlation, unhealthy and failed health source | PASS — native fixture-provider receipts. |
| E15–E16 | Offline/recovery, rate limits, invalidation and no late publication | PASS — native and packaged receipts. |
| E17 | Actual packaged renderer and offline assets on required platform matrix | PASS — 135/135 checks across five platforms, aggregate successful. |
| E18 | Pinned source replay, conflict/tamper/rollback and coherent packed consumer | PASS — qualified producer cohort, native isolated current → previous → recovered receipt and main no-op verifier. |

Protected merges and resulting-main verification are complete for the product chain. Historical failures and checkpoints above remain retained for diagnosis. No production account grant or live deployment is implied by fixture-provider evidence.

## PR #1330 requalification — 2026-12-10

The historical product-chain receipts above do not qualify the current PR head. On
`ac1bbd96de58ca7192e95b25bbbf7d024cbc79df`, [native OpenCode run
48579061901](https://github.com/777genius/agent-teams-ai/actions/runs/48579061901)
finished **FAILED: 28/29 tests passed**, including two of three actual native cases.
The exact source receipt identifies SDK `275251d2b4d0d3258149040a3f5936ff50e1f686`,
candidate runtime `0.0.162`, Bun `1.4.4`, OpenCode `2.1.4`, Node `26.12.1`, and
`darwin-x64`; no packaged delivery or external-provider inference is inferred.

The offline restart preflight refused in 55 ms and preserved the original active
lane. After restoring the local provider, the new run
`dafecdc3-fdfa-4a75-831e-6dc78ba96f2b` failed with
`runtime_not_ready: run_readiness_unknown`; the final app snapshot had no active
lane and neither member was alive. The subsequent 30-second recovery assertion
therefore correctly failed. Increasing that waiter or suppressing its warnings
would not establish a recovered runtime.

Artifact `16430396405` (SHA-256
`86f8ece924aeccf76d65e02a4fbe1d779ea1f71ba7e1fda33f3178bf2aad01fc`)
contains the exact failed `publicationRunId`, app launch state and bridge ledger.
Its two owner diagnostic receipts report `target_unavailable`: failed launch
retired the lane before fixture cleanup could capture its manifest. macOS stores
the SDK data outside the uploaded case directories, so the original SDK owner
failure cannot be recovered from this artifact. The closed SDK error can mean
owner failure or deadline exhaustion; the current evidence does not distinguish
those causes.

The bounded follow-up repairs diagnostic target capture only: when the original
primary lane is absent, read this TEST team's exact failed OpenCode publication
and feed its run ID to the existing owner receipt projection. Existing manifests,
unsafe paths, foreign teams, malformed or nonfailed publications cannot select a
replacement owner. Launch behavior, SDK/native pins, readiness predicates,
timeouts, Stop assertions and the three-native-case gate stay unchanged. This
repair is not a native E2E pass or a claim that the underlying cause is fixed.

The current real Electron [PR Monitor run
48579061372](https://github.com/777genius/agent-teams-ai/actions/runs/48579061372)
and [Notification Channels run
48579061436](https://github.com/777genius/agent-teams-ai/actions/runs/48579061436)
are successful; Notification executes on the pinned Ubuntu 24.04 runner. Full CI
and the complete packaged matrix still require successful completion. PR #1330
remains unmerged until all current mandatory gates pass; exact-main artifact and
Pages verification follow the normal merge.


### Packaged macOS Intel restart persistence — current c793 qualification

On `c793e709dd3672f19c94cfd3f822c4635c0ceddb`, packaged run
[48619131654, job149438274521](https://github.com/777genius/agent-teams-ai/actions/runs/48619131654/job/149438274521)
completed **FAILED** on macOS Intel. The other four packaged platforms passed.
Artifact `16457335058`, SHA-256
`6271895143040ab34efd1f0d98fb9d53254fc86706edec88b02325108a4a8528`,
retains 15 successful PR Monitor checks. E09 then rejected a missing scoped
view-preference value after a real app restart. The value was a valid string
before shutdown; native history and scored accuracy files survived the restart.
The original app retired naturally with exit code 0, no signal and a quiet
owned-process census. The same launch specification and disposable userData
were reused. This establishes a persistence defect, but the existing artifact
does not identify the Chromium session path or origin before and after it.

The bounded correction uses the existing, already-approved native quit path:
flush pending DOMStorage only for its original live persistent window sessions
before the existing hide/service-drain/quit sequence. A declined close does not
flush or hide anything. No new shutdown owner, IPC, storage format, polling,
retry or deadline is introduced. The existing hide loop may be moved
mechanically into a small owner-local helper to preserve the source-size cap.
The native E09 fixture gains read-only, scoped preference/origin and TEST-session
file metadata diagnostics before its existing assertion; it never flushes,
repairs or rewrites preferences. Estimated scope: 25–40 production lines,
60–100 control-test lines and 40–60 diagnostic lines. The engine's precise
failure mechanism is not yet proven. Current native E09 and all mandatory
checks must pass before this PR can merge.

### Node 26 configured-dispatcher native consumer prerequisite

The read-only Stage 1 / `ab60f57bc0cfb1ca3252ca98f3282e5e541fec63`
integration qualification exposed a dependency prerequisite before archive
processing: Node 26.12.1's built-in fetch used its bundled Undici 8 handler with
the installed node-gyp 12.3.0 / Undici 6.29.1 `EnvHttpProxyAgent`, which rejected
the call with `InvalidArgumentError: invalid onError method`. The existing
downloader selects that dispatcher when a proxy or CA option, or a proxy
environment variable, is present. Its default path can still pass: the original
[40ec native consumer job149471416023](https://github.com/777genius/agent-teams-ai/actions/runs/48635716147/job/149471416023)
completed 6/6 controls on Node 26.12.1. The same downloader is present in main
`314f7affc9eb0c9feaac419c3896e103b11969c3`; this is a shared dependency
prerequisite, not evidence of a provider-migration regression.

The bounded correction imports `fetch` and `EnvHttpProxyAgent` from the same
already-pinned Undici dependency in the existing node-gyp patch. The existing
catch comment is updated to describe that implementation. No package versions,
workspace dependency declarations, proxy/CA handling, archive/checksum/EOF
logic or gates change; the lockfile's three patch-hash references follow the
new patch bytes. The original cold HTTP consumer adds a valid public CA in its
own TEST directory and passes node-gyp's existing `--cafile` option, forcing
the actual dispatcher path independently of ambient proxy settings while
retaining every corruption, rollback and filtering assertion. Validation uses
an isolated node-gyp copy and a byte-identical package-resolution anchor with
read-only dependency links; shared installed packages remain unchanged.
Required evidence is original-consumer RED before the patch and GREEN after,
independent source review, then the ordinary current-head native and packaged
qualification. The existing E09 persistence qualification remains required.

Scoped validation reproduced the configured-dispatcher failure with the original
cold HTTP consumer on Node 26.12.1 (RED, 0.591 s), then passed that same test and
all its original archive/filter/checksum/rollback assertions after the paired
fetch correction (GREEN, 1/1, 1.529 s). The separately retained Stage 1
concatenated-gzip/HTTP-EOF control also passed against the same isolated patched
consumer (1/1, 1.015 s); its source bytes were unchanged. The canonical native-tar
TypeScript configuration passed in 0.693 s and the fixture's fast lint passed in
2.393 s. Reversing the old full patch and applying the new full patch changed
only `lib/download.js`; shared installed packages remained byte-identical.
The final patch SHA-256 is
`9e42a232e34e558088958eb03b0349123bc1f7cb891892f7bb579535738cfcef`.
This does not replace the required fresh native compilation, full CI, packaged
matrix or Electron E09 qualification on the subsequently published commit.


### Restart storage diagnostic accepts a preference key

On `db8ace5903e933158e0dde3f383ec869c1a08652` against main `314f7aff`,
CodeQL alert 703 identifies the arbitrary JavaScript-expression parameter of
`restartStorageDiagnostic` at `accuracy-scenario.ts:30`. The current caller
constructs a JSON-encoded preference lookup; an exploitable production input
is not established. The bounded correction accepts only the original scoped
preference key and constructs the fixed `localStorage.getItem(...)` expression
through the existing `desktopJsLiteral` serialization owner. Both original
before/after reads use that same key. It adds no storage writes, requests,
retries, timers or diagnostic data, and preserves all E09 assertions and quit
ordering. The Stage 1 integration must preserve its additional
nonzero-anchor/geometry checks while passing its already-captured
`expectedPrefsKey` to the same helper.

Before editing, the scope is one existing TEST source file and this ledger.
The source change is approximately ten added formatted lines; complexity
1/10, reliability 9/10, confidence 9/10 from the fixed-expression construction.
Exact old/new source-template execution in Cloud V8 passed eight key/Unicode
cases, proving the same key, one storage read and identical diagnostic shape;
this is not pinned-Node, Electron, or CodeQL qualification. Fresh source/type
checks, CodeQL and packaged E09 remain mandatory; the alert is not dismissed
or declared clean.
