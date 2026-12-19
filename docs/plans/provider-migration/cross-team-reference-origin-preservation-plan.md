# Cross-Team reference origin preservation — finite plan R2

Integration note for #982: reuse the reviewed #1318 correction, also present in #1322, from `aad5a285674ea82e494139b26deb96f22995648a`. The historical plan below describes its original pre-implementation state. The donor reports finite RED/GREEN qualification; the integrated #982 tree still requires its own CI and E2E. No additional production scope is introduced.

Status: source candidates only, independently reviewed at the design/source level by frontend_parity and root. No code was applied, formatted or executed for this repair. Baseline is 1c34c79f7c54b2722a57980728686f026052c562; preserve its unique selected-owner and exact resource/optional-handle resolution.

## Confirmed residuals

The current remapper resolves original endpoint keys safely, but an unresolved endpoint then falls through qualifyHostTaskReferenceTeam. If that endpoint's display name equals the current canonical Team, the qualifier returns the current selection even when its original binding is missing or ambiguous. Existing fourteen cases cover references to source alpha while canonical beta is selected, so they do not exercise this fallback for references to beta.

For host-ref resource links, the qualifier uses bindings.find for the selected source owner. A duplicate selected binding can therefore supply an owner even though the remapper correctly rejects that same ambiguity.

The public message projection accepts equal endpoint names. With two differently bound original endpoints and the same label, the first successful name check chooses one endpoint. The ordinary same-Host producer rejects duplicate case-insensitive canonical Team names, so this is a defensive public DTO case, not a claim that a normal producer currently creates it or that it caused a historical CI failure.

## Exact manifest and behavior

Two existing production files: src/features/agent-backend/renderer/remapHostCrossTeamMessages.ts and src/features/agent-backend/renderer/translateHostTaskReferences.ts. One existing test: test/features/agent-backend/hostCrossTeamTransport.test.ts. One repository plan document. No new production module, persisted schema, command, native operation or permission path.

When an explicit task-reference name matches either original endpoint, bind it only to that endpoint's already resolved exact key. If both names match, require both resolved keys to exist and agree. Otherwise emit the existing selection-scoped unbound key for that exact name. Do not fall back to a current canonical name after an explicit original endpoint failed. Preserve absent/implicit references and ordinary no-origin canonical mapping.

Only in qualifyHostTaskReferenceTeam's host-ref branch, select the source owner if exactly one binding matches the current selection. Keep exact owner/resource target uniqueness and all archive/gap behavior. storeHostTaskReferenceTeam and submission permissions remain unchanged.

Preserve the original public message ID, conversation, sender/recipient, time and crossTeamOrigin. Only displayed navigation metadata and encoded/textual/structured task-reference destination keys are mapped; mutate no input object.

## Actual tests and qualification

Extend every existing fourteen-case endpoint scenario with a reference to target beta. Missing/ambiguous selection and missing selected owner must leave both navigation target and reference unbound; other scenarios retain the exact current destination. Exercise task:// links, the actual encoded task-reference codec and taskRefs, with input-preservation assertions.

Add four host-ref cases: current exact owner, missing selection, duplicate selection and missing selected owner. Use a valid resource UUID and actual codecs.

Add three equal-label cases through actual projectTeamSnapshot: distinct endpoint originals, one unavailable endpoint and both endpoints naming the same exact original. The first two cannot pick the first matching label; the last retains the shared exact destination. Keep actual navigation endpoints individually truthful.

The new assertions should fail on the original implementation for the identified canonical fallback, duplicate-selected host-ref and equal-label-first-match cases. Run the existing finite Vitest file with the pinned Main/Vitest Node and ordinary project configuration, then relevant lint and the physical source-line guard. Proposed unformatted source counts are 69/88LF and the existing test becomes 603LF; normal formatting and the actual integrated tree decide the final counts. No native/model invocation or timeout increase.

## Order and remaining gates

Publish the reviewed plan through normal hooks before implementation. Reconcile the exact incoming source and test changes without discarding 1c34's stronger endpoint guards. Run finite regression and normal verification, then publish only the exact verified tree with expected-head nonforced CAS. Historical Desktop results and source review alone do not qualify the combined tree; current CI and remaining native gates remain required.
