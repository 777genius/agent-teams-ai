# Optional identities in captured extension roots

## Confirmed problem

The `b49eb4bf` change uses `managementValuesEqual` on two optional top-level values in `captureExtensionRoots`. The comparator intentionally rejects top-level `undefined`. A fresh protected Skill or Extension target has no original command, so its first root-current check throws instead of producing a locator. A retained markerless Skill or Extension command has no KDF descriptor, so comparing its absent descriptor with the target's absent descriptor also throws. Both are valid, existing admission paths.

The complete existing `protected-extension-roots.test.ts` suite already covers fresh capture, cold markerless lookup and replay, protected replay, full-row replacement, header loss and no fresh legacy grants. Root is recording its unchanged baseline before the source edit.

## Approved narrow change

Root independently reviewed and approved this plan on 2026-11-28.

- Change only `packages/legacy-agent-host/src/management/captureExtensionRoots.ts`, the existing `packages/legacy-agent-host/tests/protected-extension-roots.test.ts` and this plan.
- Compare the optional KDF descriptors inside objects with the same named property.
- Compare the optional original commands inside objects with the same named property.
- Preserve the global comparator, the distinction between absent and null values, full-row equality, exact descriptor matching and every owner, directory and descendant-containment check.
- Add only missing lifetime mutation controls around the actual captured roots. Do not change native process execution, selection digests, deadlines or legacy admission rules.

## Verification

Record the unchanged nine-case baseline first, then apply the two local comparisons and run the same complete suite with the focused mutation controls. Root owns canonical builds and test execution. No build, provider process or additional test runner is started by this subtask. Independent source review must inspect the final source and test hashes.

## Results and frozen candidate

- The unchanged nine-case suite produced two passes and seven targeted failures in 15.826 seconds, with zero skips or cancellations. The failures were `Unsupported management value`, not timeouts. Root retained unchanged input hashes in `extension-roots-original-red.json` and the original output in `extension-roots-original-red.log` under the session evidence directory.
- The candidate changes exactly the two optional comparisons. Production blob: `5da9bf00462b895ac88314a62b0537a05338759a`; test blob: `60b65fb460364365356e37cfd67a2c455b76c5dc`.
- Two additional tests use the actual captured Skill roots to refuse adding an original command, replacing absence with null, and removing a retained original. They assert refusal before descendant access, unchanged journal bytes and zero effects. The original nine cases remain unchanged.
- `git diff --check` passed. Root and the independent frontend reviewer approved the exact frozen source/test blobs, including null distinction and refusal before descendant access.
- Fresh scoped compilation passed in 2.614 seconds with Node 24.21.0 and native TypeScript 7.0.2. The temporary `tsconfig.pr982-extension.tmp.json` extends the original strict Host `tsconfig.json` and includes `src/management/captureExtensionRoots.ts` with its transitive imports; it changes no compiler options. `extension-root-scoped-build-provenance.json` records the exact temporary configuration and original configuration, source, emitted JavaScript and declaration hashes. This is a scoped production build, not the complete canonical Host build.
- GREEN: the complete eleven-case `protected-extension-roots.test.ts` suite passed, with zero failures, skips or cancellations, in 3.995 seconds wall time against that freshly compiled output. Peak RSS was 159,344 KiB, every tracked input hash remained unchanged, and the observed OOM counter stayed at 256. Evidence: `extension-roots-final-green.json` and `extension-roots-final-green.log` under the session evidence directory.
- The complete final canonical build remains unqualified. The first attempt ended with SIGKILL / exit 137. The supported `--singleThreaded` follow-up also exited 137 during the ledger prebuild, before Host compilation, after 4.233 seconds; peak child RSS was 127,932 KiB and the observed OOM counter increased from 251 to 252. `host-b49-final-single-thread-build.json` and its log retain that failure. Neither the earlier full-build success nor the scoped GREEN is presented as a successful complete final build.

## Scope assessment

- LOC: production +3 / -2, 192 total lines; tests +32 / -1, 344 total lines.
- Complexity: 1/10. Two local object comparisons, with no new state, API or asynchronous work.
- Reliability: 9/10 for the scoped optional-identity handling, supported by actual unchanged-source RED and the complete eleven-case GREEN, including lifetime mutation, legacy replay and no-effect controls. Complete final-build qualification remains separate.
- Source confidence: 9/10 for the scoped defect and preserved comparison semantics. This finite suite does not qualify physical native E2E or the entire upstream identity migration.

## Final focused test typing

Native TypeScript 7.0.2 checked both changed Host test entrypoints and their full transitive imports with the original `tsconfig.test.json` strict options, no emit, and single-threaded scheduling: PASS, exit 0, 2.513 seconds, peak child RSS 159584 KiB, unchanged captured source/test hashes. Evidence: `host-b49-changed-test-types.json` and `.log`; exact inherited temporary configuration is retained as `tsconfig.pr982-current-host-tests.json`. This is a focused check, not the complete Host test-type gate.
