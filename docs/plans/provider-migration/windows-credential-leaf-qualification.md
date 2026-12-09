# Windows credential leaf qualification

Date: 9 December 2026. Status: implementation prepared; actual Windows execution
is still required. This does not claim that an overly broad production DACL was
observed, or that a Windows permission failure was reproduced.

## Existing gap and bounded acceptance

The existing Windows TEST directory protector observes its directory DACL.
POSIX mode arguments and that directory observation do not establish the access
rules of a file subsequently published through an actual product writer.

Qualify the two confidentiality-sensitive leaves already identified in review:

- `OpenCodeV2CredentialScope`: `<dataRoot>/opencode/auth.json`, including atomic
  replacement and a fresh credential scope reading each published key.
- Main `OpenCodeLocalProviderSupport`: the allocated `.key` referenced by the
  actual committed configuration, including rotation, a new file reader and
  removal of the old owned leaf.

Each case establishes the existing owner-and-SYSTEM private TEST parent before
creating descendants. It uses synthetic TEST keys and the existing production
writers. The read-only leaf oracle requires the current owner, a nonempty DACL,
and exactly the inherited or explicit full-control entries for that owner and
SYSTEM. It refuses additional principals, denial rules and missing access. It
also rechecks the exact physical leaf around the native observation. The oracle
never repairs a product-created file.

A separate noncredential TEST file first passes that same native oracle, then
receives an additional read grant and must fail in the native verification
phase. The file is deleted by its owning test. This is a check of the test oracle,
not a test against user credentials or another account.

The PowerShell runner retains the existing fixed executable, closed environment,
`-NoProfile`/`-NonInteractive`, 15-second subprocess bound, 4-KiB output bound and
sanitized errors. Evidence contains only SIDs, access rights, inherited flags and
the stage name; no key bytes enter the ACL receipt.

The shared TEST helper resides inside the existing Host test source root, and
the original script re-exports its existing directory protector. This keeps
both Host and Main/script type coverage without changing a `tsconfig` root or
introducing an untyped dynamic import. Inherit-only access cannot satisfy the
leaf check: each accepted rule must have `PropagationFlags.None`.

## Existing execution lanes

The two selected Host cases run in the existing Windows x64 and ARM64
`host-process-acceptance` job. Their log joins the existing process acceptance
artifact. The Main case joins the existing Windows smoke file list in `ci.yml`.
There is no new required check, runner, production ACL implementation or change
to an existing scenario deadline. These new native subprocess cases have their
own finite watchdogs.

Host strict test types and the existing Main/scripts type projects cover the
changed sources. Linux execution can check the original surrounding cases and
type/lint validity, but the Windows-only cases remain skipped there and supply
no Windows acceptance PASS.

## Limits and review

This qualifies publication and fresh reads below an independently verified
private parent. It does not establish the permissions of arbitrary pre-existing
Windows user homes, authenticate a new owner, qualify a native model request, or
close the whole CodeQL628 finding. Host Header and OAuth routing-only metadata
are outside this credential-confidentiality claim.

Scope: no production behavior changes; roughly 200 lines of TEST helpers and
actual-writer assertions plus existing workflow selection. Complexity 3/10;
reliability target 9/10; execution confidence remains unqualified until the
actual Windows results and exact diff receive independent review.
