# PR Monitor desktop integration

Baseline: `589e3cf5cf59fd8d1e3224e8ed6df8ebeaf1e65c`.
Package provenance: [`vendor/pr-monitor/manifest.json`](../../vendor/pr-monitor/manifest.json).

## Scope and ownership

The project-scoped Pull Requests tab composes the reusable PR Monitor packages.
`@pr-monitor/core` owns models and CI, review and merge projections;
`@pr-monitor/github` owns bounded GitHub reads, provider mapping and its real Get
Modular group; `@pr-monitor/react` owns list and timeline presentation. Desktop
owns selected projects, explicit account consent, native credentials, transport
adapters, polling and process boundaries.

The feature follows `docs/FEATURE_ARCHITECTURE_STANDARD.md` under
`src/features/pr-monitor`. Pure application ports and authorization transitions
stay in `core/application`; technical mechanisms live in `main/infrastructure`;
composition wires those ports; IPC, HTTP and preload are thin input adapters;
renderer hooks own interactions and `renderer/ui` is presentational. The shell
imports public feature entrypoints. Existing ESLint configs include explicit
feature boundary rules, composing the preceding feature guards.

## Project and account authorization

Main resolves a project ID against the current context's existing
`projectScanner.scanWithWorktreeGrouping()` result, then lazily uses the existing
Git identity resolver for that known worktree. The renderer cannot submit a path,
provider URL, shell command, token or arbitrary repository. Non-local contexts
and non-GitHub remotes fail with a safe, actionable result.

Connect GitHub reads the active credential's authenticated identity with
`gh api --hostname github.com --method GET --include /user --jq '{id: .id}'`.
The adapter requires a successful HTTP 200 command and validates the bounded
JSON durable numeric user ID. A missing CLI, the documented authentication-required exit code 4,
or an included HTTP 401 confirms loss of that identity. Rate limits, transient
failures and malformed responses withhold the result while preserving the grant
for a later retry; subprocess diagnostics never reach the renderer. The API
command is already available in GitHub CLI 2.80, before `auth status --json` was
introduced in 2.81. A valid signed-in CLI account is preferred. The
adapter uses existing CLI discovery, PATH and bounded subprocess helpers.

Each repository GET first obtains the current credential through the official
`gh auth token --hostname github.com` command. Main holds it only for that request,
checks `/user` with the same credential and requires the granted durable user ID.
Both the identity check and repository GET receive the exact token through a
private child-process `GH_TOKEN` environment. The token never enters command-line
arguments, global environment, logs, renderer DTOs, the reader cache or persistent
storage. Inherited CLI tracing is disabled and raw subprocess errors are replaced
at the boundary because they can contain token output. The shared process helper
only owns discovery, environment construction and HTTP-output parsing.

This explicitly revises the initial token-free draft: separate identity probes
cannot detect an A→B→A account switch around a repository request. Binding that
request to its validated credential prevents B's private data from entering A's
reader even during such a switch. Identity is still checked before and after each
list/detail operation; an observed change or revocation retires the grant. The
change uses the already authorized account and does not add GitHub permissions.

CLI 2.80 supports this path without newer JSON auth-status options. Current
refreshable CLI credentials may rotate before their nominal expiry. Main therefore
reacquires the credential for each request and leaves refresh to GitHub CLI; it
does not cache token output for a grant's lifetime or refresh an environment token.

Grants are keyed by project ID and repository within the admitted context, so
another worktree or changed remote requires its own consent. Consent intent is
captured before asynchronous project resolution: a later disconnect retires a
pending connect, while independent projects can connect concurrently. Grants
last for the process and own an abort controller and a fresh reader. Disconnect,
context replacement, sign-out and a new login abort previous work. Readers and
ETags never move to a new grant/account. Get Modular owns
construction; the application owns active account, cancellation and refresh.
All provider operations are reads. The library's shared path validator owns the
endpoint grammar; the CLI adapter also binds it to the authorized repository and
a fixed github.com host.

## Backendless sign-in

When CLI authentication is unavailable, the shared Agent Teams Connect GitHub App can
authorize Desktop through Device Flow. Desktop talks directly to GitHub; no
callback server, custom backend or client secret is required.
Main requests the code, bounds polling and handles
pending, slower polling, denial, expiration and cancellation. Only the public
verification code, URL and expiry cross IPC. Device, access and refresh tokens
stay in main. Every new/refreshed token is checked against GitHub user identity
before activation or persistence; an identity change fails closed. Because a
successful refresh invalidates the preceding token pair, the replacement stays
private in main while a transient identity/storage failure is retried. Terminal
refresh rejection retires the account and exposes the sign-in action again.

The default registration is
[Agent Teams Connect](https://github.com/apps/agent-teams-connect), owned by `777genius`:
App ID `5970965`, public Client ID `Iv23liJbw2OUhvsXiYjV`. Desktop reuses this
owner-approved registration without environment setup or a separate Desktop App.
The owner must enable Device Flow in its GitHub settings and verify live
device-code initialization before releasing this fallback. Expiring user tokens
and refresh are supported without a client secret.

Agent Teams Connect has read-only repository permissions for Actions, checks,
metadata, pull requests and commit statuses. Its Device Flow transport does not
request private workflow-definition files through the Contents API, and the
reader does not request deployment reports for this credential. Those two
surfaces therefore require an authenticated GitHub CLI account; they are not
silently treated as available through the shared App.
When connected through Device Flow, the renderer disables the deployment-reports
checkbox and labels the GitHub CLI sign-in requirement instead of presenting the
setting as available for that session. Its user token is limited
by both the user's and the App's access. The sign-in notice identifies the App
and these limits. An already authenticated GitHub CLI continues to use the full
supported read path independently of App installation or Device Flow configuration.

The disconnected desktop sign-in area offers **Choose repositories on GitHub**.
It opens the App's installation page through the existing external-link action;
the user chooses the repository access on GitHub, then starts sign-in in Desktop.
Opening this page does not install the App or start authentication automatically.
The renderer receives only the public installation URL and permission notice,
never the App's Client ID or any credential. Custom registrations omit this link.

A custom registration must set both `AGENT_TEAMS_GITHUB_CLIENT_ID` and
`AGENT_TEAMS_GITHUB_APP_KIND`. Partial, blank or invalid overrides disable the
fallback instead of mixing a custom kind with the built-in Client ID. Hosts and
fixtures can still inject `configuration: null` to disable Device Flow explicitly.

Registration alone does not authorize a user or grant access to a repository.
The App must be installed for the repositories to monitor, with any required
organization approval, and the user must authorize it. Existing installations can
be reused; no new installation is needed for repositories already covered. Desktop
uses no App private key or server credentials. Production authorization and native
end-to-end qualification remain separate.

An authorized OAuth App can instead use `AGENT_TEAMS_GITHUB_APP_KIND=oauth-app`.
Its `repo` scope permits more than read-only access, which the login UI discloses.
PR Monitor still issues only its restricted reads. A host that needs a distinct
permission boundary can supply its own approved read-only GitHub App registration;
that is optional, not a prerequisite for using the shared module.

The token vault reuses `ApiKeyService` through a dedicated main-only instance in
`pr-monitor-credentials`, separate from the generic service whose lookup API is
renderer-accessible. It opts into a strict secure-backend policy: missing/locked
system keychain, encryption failure or insecure persisted record is rejected.
The existing local fallback policy remains unchanged for unrelated callers.
One per-instance queue serializes vault mutations. Replacement and duplicate
cleanup commit as one atomic encrypted snapshot, synced before publication;
failed preparation preserves the preceding records and cache. Ambiguous legacy
records remain unreadable until replacement succeeds. Each publication attempt
checks cancellation immediately before a synchronous rename, without yielding
between the two. Cancellation observed before that check leaves the previous
snapshot intact. A successful rename commits the replacement; later cancellation
does not turn the fulfilled save into a failure or trigger another disk write.
Subsequent sign-out or replacement stays ordered in the same queue. Secure-vault
read and JSON errors are retryable failures; only an absent file means there is
no saved credential. Failed initial reads do not poison later retries. Sign out and Forget saved
sign-in retire device access before deletion; a failed deletion cannot reload
that credential in the same process. The user can retry deletion or complete an
explicit new sign-in, and independent CLI access remains available. Disconnect
revokes that project's process-local repository grant.

Official protocol references:

- [GitHub App device authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user)
- [OAuth App device authorization](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [GitHub CLI authenticated API](https://cli.github.com/manual/gh_api)
- [GitHub CLI token export](https://cli.github.com/manual/gh_auth_token)
- [GitHub CLI environment precedence](https://cli.github.com/manual/gh_help_environment)
- [GitHub CLI expiring credentials](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli#using-expiring-refreshable-tokens)
- [GitHub CLI 2.80 token command source](https://github.com/cli/cli/blob/v2.80.0/pkg/cmd/auth/token/token.go)
- [GitHub CLI 2.80 API command source](https://github.com/cli/cli/blob/v2.80.0/pkg/cmd/api/api.go)
- [GitHub CLI 2.80 exit-code handling](https://github.com/cli/cli/blob/v2.80.0/internal/ghcmd/cmd.go)
- [GitHub CLI 2.81 JSON status introduction](https://github.com/cli/cli/releases/tag/v2.81.0)

## Process and UI boundaries

IPC requires the primary WebContents, its top frame and exact shell renderer URL
(hash navigation is allowed). It compares protocol and host as well as pathname
and query, including production file URLs. A foreign page in that WebContents
cannot use the feature. HTTP has read-only parity with the same project service
and existing same-origin/loopback checks. Login and consent actions are native.

Polling runs every 30 seconds while visible, backs off after failure and honors
Retry-After for manual and automatic reads. Hidden/inactive views stop scheduling.
Context epochs and operation ownership discard stale results. Local account
transitions and authorization revocation clear old observations immediately,
including during a provider cooldown. Cached timelines remain visibly stale
after transient failures. CI, review and merge remain independent; previous-head
reviews do not imply approval after a new push.

## Dependency delivery

The three 0.1.0 archives are pinned to one source commit and SHA-256 manifest.
Their lockfile integrities are checked by frozen installation. The local core
override resolves unpublished transitive imports. React and React DOM are patched
together from 19.2.4 to exact 19.2.5 so the library and consuming hosts use one
qualified cohort without a second runtime.

## Verification and delivery gates

Focused tests cover project membership, contexts, explicit consent, credential
isolation, strict OS encryption, refresh/cancellation races, request bounds, IPC
origins, HTTP parity, outdated selections and rate limiting. Use pinned native TS7:

```sh
pnpm typecheck:pr-monitor
pnpm exec vitest run test/features/pr-monitor test/features/notification-channels/credentialIsolation.test.ts
```

The new native runners and fixture helpers are maintained as `.ts` under the
repository's `type: module` boundary. Both `typecheck:pr-monitor` and the existing
`tsconfig.desktop-e2e.json` project include them under strict native TypeScript 7.
Supported Node versions execute their erasable types directly; execution does not
replace that compiler gate. The disposable extensionless `gh` and denied-runtime
executables contain only a generated launch shim importing the corresponding
typed fixture through an escaped file URL. No maintained JavaScript exception is
needed. A narrow typed adapter validates the unchanged shared CDP client's public
interface without changing other desktop scenarios.

The Linux native scenarios create an owned display, disposable project/config
and isolated vault, then drive the real `dev:mcp` renderer through CDP. Only the
external GitHub CLI or issuer/REST boundary is a fixture. No agent runtime may
run. Device Flow exercises the actual OS keychain and rejects local AES fallback;
it does not claim a live authorization against the owner's GitHub App.

```sh
dbus-run-session -- node scripts/e2e/pr-monitor/linux-session.ts
dbus-run-session -- node scripts/e2e/pr-monitor/linux-session.ts --device-flow
```

Linux needs Xvfb, DBus, GNOME Keyring and libsecret. CI installs these and configures
Chromium's sandbox helper. Restricted local containers may opt into
`PR_MONITOR_E2E_NO_SANDBOX=1` for this disposable test. Explicit test binary paths
are supported with `PR_MONITOR_E2E_XVFB` and `PR_MONITOR_E2E_KEYRING`.
`PR_MONITOR_E2E_OUTPUT_DIR` retains screenshots and a structured receipt.

Native cases cover list/detail, independent lanes, stale-head review, attempt
history, a new head, 401, bounded 429 cooldown, revocation, token isolation and
renderer errors. The dedicated workflow requires both CLI and Device Flow cases.
Development Electron evidence is distinct from packaged qualification and live
account login. Source-size, inherited full checks, independent review and required
current-commit CI remain the integration PR's merge gates.
