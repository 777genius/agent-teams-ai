# Agent desktop debugging

Use the Electron desktop renderer, not the browser-only development server.
These tools connect to an existing `pnpm dev:mcp` instance over CDP. They do
not provide main-process or native-dialog access through that connection.
Use a disposable test project and profile when testing team/terminal actions;
never open a real project for those actions.

## Setup

The app supports Node 24 and Node 26, but these optional tools require Node
26.15.1 or newer in the 26.x line. They have an independent lockfile so their
runtime requirements do not alter the app's Node 24 support. After the app's
usual `pnpm install`, start the desktop from the repository root:

```sh
pnpm dev:mcp
```

On first use, the launcher installs the pinned debug tools automatically. It
reinstalls them when their lockfile, Node version, platform or architecture
changes, or when an expected tool is missing. No separate install command is
needed. The experimental React bridge is enabled for this development process.
`pnpm dev:mcp:react` remains an alias; use `pnpm dev:mcp:plain` to start without
React inspection. If an installation was interrupted and the launcher reports
an existing `tools/agent-debug/.install-lock`, first ensure no debug-tools
installation is still running, then remove that lock file and retry.

On Windows, if the launcher reports that it could not stop the desktop process
tree, its fallback stops only the launcher; its child processes may still be
running. Stop only the desktop processes you started. The owned-process debug
smoke has been qualified on macOS and Linux, not Windows.

The launcher starts on port 9222 and reports a different port if it is busy.
The checked-in Claude Code `.mcp.json` automatically discovers the one active
`dev:mcp` started from this checkout and verifies its live CDP browser identity.
Start the desktop before starting the agent. If more than one desktop is active,
set `AGENT_TEAMS_DEBUG_PORT` to the intended, verified port before starting the
agent. Never guess which window a port controls. The port is printed in the
`DevTools listening` URL and is also needed by Stagewright's `electron_attach`.

For another MCP client, generate project-local configuration with discovery:

```sh
node tools/agent-debug/config.mts --auto
```

To select a particular window, use the actual port instead of `--auto`, or set
`AGENT_TEAMS_DEBUG_PORT` in the agent's environment (for example, `9223`).

For Codex, generate TOML instead and add the relevant sections to the client's
project-local `.codex/config.toml`:

```sh
node tools/agent-debug/config.mts --auto --codex
```

The generated entries use the current absolute Node executable and checkout
path. Regenerate after moving the checkout or changing Node. Automatic discovery
requires the agent and launcher to use the same home directory and checkout; a
remote or isolated agent may instead need the verified explicit port. A client
must have access to that executable, the local port and the tools installation;
host-only configuration does not grant access to isolated or remote agents.
Restart the client after changing its MCP configuration. Configure only the
servers needed for the task to avoid unnecessary tool context.

## Workflow

- Playwright: use `browser_snapshot`, then click/type using snapshot refs;
  use `browser_evaluate` to read a small set of Zustand fields. Check outcomes
  through the UI and take screenshots when relevant. A fresh snapshot is needed
  after a reload or major view change.
- Chrome: select the Electron renderer with `list_pages`. Use console, network,
  DOM and performance tools. With the React flag, call
  `list_3p_developer_tools` and `execute_3p_developer_tool` to inspect the
  React tree, props, hooks and profiling. The React bridge is experimental and
  is not loaded for production builds or ordinary `pnpm dev` launches.
- Stagewright: call `electron_attach` with the **same verified port**, then
  `electron_snapshot`; detach when done. Its CDP attach is renderer-only: main
  eval and the IPC plugin need a different supported transport and explicit
  permissions. Do not use injection against unrelated processes.

The dev store is already exposed as `window.__agentTeamsDevStore`. Read only
the fields needed for the task, for example `selectedTeamName`,
`selectedTeamLoading` and `selectedTeamError`; do not dump credentials, chat
contents or entire stores into logs. Direct `setState` is only for disposable
fixtures and does not prove that an end-user workflow works.

CDP permits executing JavaScript and interacting with app data: keep it local,
use isolated test profiles, and do not expose the port over a network. Closing
an attached client should disconnect, not stop an app it did not launch.

## Verification

`node tools/agent-debug/smoke.mts` launches a disposable dev profile and
checks all three MCP transports and the optional React bridge. It does not
start agent teams or use a native file picker. The app's separate internal MCP
HTTP server is disabled in this disposable smoke and is not tested here. It requires the app and debug
tool dependencies already installed (run `pnpm debug:tools:install` before the
smoke when starting from a fresh checkout). Run `node tools/agent-debug/smoke.mts --no-react`
separately to check the ordinary dev launcher without the bridge.
Run `node tools/agent-debug/smoke.mts --interrupt-launcher` to verify that a
signal sent only to the React launcher closes its owned desktop and CDP port.
Use `node tools/agent-debug/smoke.mts --hangup-launcher` to check terminal hangup.
After confirmed shutdown, the smoke removes its disposable Electron profile and
cache while retaining logs, snapshots and other test evidence.
If graceful shutdown stalls, the supervisor may force-stop its own process group
and verifies that the group is empty before the profile is removed.
See the script output for platform restrictions and retained test evidence.
After `pnpm build`, run `node tools/agent-debug/check-production.mts` to check
that the development React bridge is absent from production renderer assets.
Run `pnpm debug:tools:typecheck` and `node --test tools/agent-debug/*.test.mts`
to check the tooling itself.
The targeted `Agent debug desktop E2E` workflow runs all four modes on Linux with
Xvfb after a pull request is ready for review; it can also be dispatched manually.
