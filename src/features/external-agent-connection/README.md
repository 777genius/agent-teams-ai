# External agent connection

This cross-process feature exposes the running desktop app's existing MCP
supervisor and optional native renderer CDP. It follows the
[feature architecture standard](../../../docs/FEATURE_ARCHITECTURE_STANDARD.md).

- `contracts/index.ts`: live connection identity, DTO, API fragment and IPC channels.
- Root `index.ts`: browser-safe prompt policy, connection types and pure process-local
  MCP environment binding. Node bridge consumers use this entrypoint without
  loading Electron. Desktop composition binds the same core state through the
  compatible main entrypoint; renderer bundles have separate process-local state.
- `main/index.ts`: desktop composition, root admission fence, native CDP discovery
  and IPC registration. Electron-specific behavior stays here.
- `preload/index.ts`: typed bridge creation.
- `renderer/index.ts`: connection settings and the team-list prompt action;
  consumers inject the connection API, theme and settings navigation.

The feature does not own another MCP process manager, team writer or runtime
provider. Root/context switching closes HTTP admission, drains admitted work and
rebinds the existing supervisor. Child binding is immutable and controller
requests cannot fall back to another app or data root. Loopback identity is an
expectation contract, not authentication.

The dedicated Host-owned external MCP HTTP child requires a registration
bearer before session/tool handling. Copy obtains it through IPC restricted to
the original main renderer and shell-selected document; public discovery never
contains it. A dedicated strict OS-backed `ApiKeyService` record preserves this
credential through ordinary same-root app restarts. Changing root/context
revokes it permanently; replacing the child rotates only its separate private
bridge to Main. Secure storage failures hold the connection without a plaintext
fallback. Neither credential enters the shared provider environment or launch
identity. This does not authenticate the separate trusted-local HTTP API or
change the existing scope of optional CDP access.

The existing Main backend selection is captured before starting that child and
after any credential await. Host mode cannot use legacy file handlers. The
explicit old-backend baseline receives neither private grant and retains its
existing HTTP client behavior; missing owner metadata never selects that mode.
While MCP HTTP is enabled, every explicit root/context change requires strict
credential rotation, including in the old mode, and is held when secure storage
is unavailable. An explicitly disabled bridge does not acquire credentials for
ordinary context changes. Its existing owner retains the rotation requirement
and satisfies it before any later Host registration is admitted.

Desktop MCP HTTP is enabled by default. `AGENT_TEAMS_MCP_HTTP=0` disables it;
the older `CLAUDE_TEAM_OPENCODE_MCP_HTTP` name remains a fallback for existing
configurations. When both have values, the new name takes precedence.

CDP defaults to enabled. Existing unversioned preferences are migrated to enabled once, including previously saved off values because they do not distinguish defaults from user choices. Turning CDP off after migration is preserved. Local processes can control the renderer and exposed APIs while CDP is active.

CDP startup switches are set before Electron readiness. Discovery identifies the
main renderer through Electron's target ownership API, never window titles.
Saved toggles require restart; disabling a preference cannot revoke an already
open native listener.

The dashboard opens the AI agent settings, which distinguish server readiness
from client discovery and offer client-specific registration setup. The
settings and prompt use the same command builder. Copy reads a fresh snapshot
and rejects an app/root change; it does not register a client or establish an
MCP session. Authenticated Codex setup is a TOML `mcp_servers` section with
`http_headers`; Claude Code uses its supported `--header` option. Previews omit
the private credential; the Copy action includes it in the selected setup.
An explicitly disabled HTTP bridge has its own recovery state.
CDP remains optional and its endpoints and access controls are under Advanced.

Verification covers a real HTTP root fence, the existing supervisor lifecycle,
settings restart states, and controller/MCP HTTP contracts. Packaged CDP and a
native external client additionally need isolated desktop E2E proof. All test
state must use disposable sandbox projects and separate userData/data roots.

The prompt popup persists its task by stable profile/root and shows the final
read-only prompt immediately below the request, with its copy action alongside
the label. Four compact real-world team templates follow through the shared
roster presentation. Fresh connection info is read for each clipboard write;
management instructions expose only wired create/edit/trash capabilities.
Copy and opening the popup never mutate or launch a team.

The desktop prompt popup also offers native Codex and Claude Code one-shot runs.
Its optional `directRun` contract is absent in HTTP/browser mode: provider process
execution is deliberately desktop-only. Main reserves one active run before
awaiting readiness, validates current app/root/generation again before spawn,
and builds the final prompt from authoritative templates. Native processes use
a fresh temporary cwd and only this app's per-run MCP configuration. Management
tools permit drafts, stopped configuration edits and reversible Trash; launch,
stop, task execution, built-in shell and file edits are unavailable.

Snapshot polling recovers an existing run when reopening the popup. The snapshot
retains its original task, real elapsed time, bounded redacted output and truthful
process completion status. Provider authentication and custom endpoint policy
remain owned by the existing provider services. Root switches and app shutdown
cancel owned runs. Native CLI compatibility still requires sandbox protocol proof
for the installed binary version; unit lifecycle checks do not replace that proof.

The shared prompt action is available from both the Teams list and creation
header. Its optional `onManagementApplied` callback follows newly accepted
committed changes in the popup's live app/root context; merely opening, copying
or closing the popup does not invoke it. Creation navigation preserves its
autosaved form, description and prompt drafts.

The settings setup prompt is available after MCP and enabled CDP
are both ready. It asks an external client to register MCP, verify the live
app/root context and exact renderer marker over CDP, and then call
`app_show_connection_confirmation`. The tool also accepts MCP-only reports;
for a CDP report the app checks that renderer access is still available, while
the client's own CDP verification and name remain self-reported. The desktop
control route checks the expected context, validates the bounded name, and
retains one pending request until the renderer dismisses it. The tool is
excluded from the limited native management profile, so existing one-shot team
operations do not gain a new side effect.
