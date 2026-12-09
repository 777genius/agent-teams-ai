# PR Monitor feature

Project-scoped GitHub pull requests in a dedicated desktop tab. This feature is
the Agent Teams host adapter for the reusable `@pr-monitor/*` packages. Public
entrypoints are `contracts`, `main`, `preload`, `renderer`, and the browser-safe
root HTTP client factory.

- `contracts`: validated serializable operations; no token or provider payload.
- `core/application`: repository grants and device authorization through small ports.
- `main/composition`: Get Modular reader construction and native account lifecycle.
- `main/adapters`: existing project resolution, trusted IPC and read-only HTTP.
- `main/infrastructure`: bounded CLI/HTTP requests and private system-keychain vault.
- `preload`: named API bridge.
- `renderer`: context-aware polling and login hooks, reusable list/timeline UI.

Domain models and CI/review/merge logic belong to the library. Credentials remain
in main or GitHub CLI. Get Modular constructs fresh readers per grant; main owns
cancellation, identity and token refresh. Renderer hooks use the shared app API;
UI components use props and public contracts.

Optional production settings keep one selected environment per project grant.
The validated `registry.image` and tag mapping remain compatible with existing
settings; `registry.additionalImages` admits up to three more distinct public
GHCR images using the same mapping. The production adapter reads at most two
images concurrently within its shared deadline, preserving each unavailable
image separately from successful siblings and target health. All images use the
Core-selected proven shipping commit, with its exact merge-commit fallback.
The existing metadata transport owns URL, DNS, redirect, credential and body-size
checks; no image layers are downloaded.

An authenticated GitHub CLI account is preferred and needs no additional App.
The optional serverless Device Flow uses the shared Agent Teams Connect GitHub
App with read-only permissions. It talks directly to GitHub without a custom
backend. The shared App path intentionally omits private workflow-definition
reads and deployment reports; those views require an authenticated GitHub CLI
account. Device Flow must be enabled on that registration before this fallback
can be used. Hosts can supply another approved registration or disable the
fallback through the existing configuration.

Device-issued GitHub App tokens follow GitHub's documented
[client-secret exception for refresh](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens).
The OAuth adapter accepts bounded HTTP 400 error objects for the application's
pending, slower-polling and sign-in decisions; it never accepts successful
credentials from an error response. Protocol fixtures cover this boundary;
live registration initialization is a separate check and does not prove token refresh.

See [integration design and verification](../../../docs/plans/pr-monitor-desktop.md)
for setup, permission boundaries, native scenarios and delivery gates. The
repository's PR Monitor ESLint configuration enforces public import restrictions
and core/renderer/preload isolation.
