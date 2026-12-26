# Agent Navigation

For new or materially changed launch paths for finite external commands in maintained JS/TS code, follow the [shared node-or-bun rule](https://github.com/agent-teams-ai/.github/blob/main/docs/development-tools.md#node-or-bun-process-execution): use node-or-bun directly or an existing qualified runner that delegates the actual launch to it. A runner is qualified only if it preserves bounded stdout/stderr, timeout/cancellation and direct-child cleanup semantics, has real-process consumer tests on the target runtime, and does not reimplement those mechanisms. Select the Node/Bun adapter explicitly at the existing entrypoint; never autodetect. Exceptions are limited to capabilities outside the current contract (PTY, interactive stdin, live streaming, supervision, detached descendants/process-tree control, OS-specific or Electron/Host lifecycle); record the exact gap and existing owner. Develop reusable gaps upstream. Preserve Electron/terminal/agent Host custody, live streaming and accepted process lifecycle contracts; this rule does not authorize a legacy refactor or runtime migration. Do not migrate unrelated code.

**Runtime compatibility exception:** the root desktop application declares Node `>=24.22.1 <25 || >=26.15.1 <27`, while individual workspace packages retain `>=24.15.0 <25 || >=26 <27`. The `node-or-bun` 0.2.6 package supports Node `^24.18.0 || ^26.0.0` (and Bun `>=1.4.3`), so Node 24.15–24.17 remain outside its matrix for those packages even though they are outside the root application's range. Use the package only when the exact selected runtime is in its published support matrix. Do not add `node-or-bun` 0.2.6 to a launch path that must run across the full workspace range. When ordinary Node process semantics suffice, a direct native Node API is an allowed implementation across the full declared range, including Node 26; do not wrap it in another generic runner. If the bounded shared process contract is required, retain an existing runner only if it is qualified across the full range, or record the exact 24.15–24.17 gap and develop/qualify support upstream before adoption. Do not add the dependency, narrow `engines`, change runtime pins, or migrate existing runners solely to satisfy the standard. Re-check the package's current engines and the consumer's exact runtime on each task.

This file is a navigation layer for architecture and implementation guidance.

Start here:

- Repo overview and commands: [README.md](README.md)
- Working instructions and project conventions: [CLAUDE.md](CLAUDE.md)
- Hard guardrails: [AGENT_CRITICAL_GUARDRAILS.md](AGENT_CRITICAL_GUARDRAILS.md)
- Release process and runtime packaging: [docs/RELEASE.md](docs/RELEASE.md)
- Canonical feature architecture standard: [docs/FEATURE_ARCHITECTURE_STANDARD.md](docs/FEATURE_ARCHITECTURE_STANDARD.md)
- Team Provisioning target architecture and migration rules: [docs/team-management/team-provisioning-target-architecture.md](docs/team-management/team-provisioning-target-architecture.md)
- Agent team launch/runtime debugging runbook: [docs/team-management/debugging-agent-teams.md](docs/team-management/debugging-agent-teams.md)

GitHub repository disambiguation:

- For this workspace, the canonical GitHub repository is `777genius/agent-teams-ai`.
- When reviewing or discussing PR `#126`, inspect `777genius/agent-teams-ai#126` unless the user explicitly names another repository.
- Do not confuse this workspace with upstream or similarly named forks such as `matt1398/claude-devtools`.

Default local run target:

- Use the desktop Electron app: `pnpm dev`
- For automated interactive or visual UI verification, use `pnpm dev:mcp` instead of `pnpm dev`. It exposes the Electron renderer over local CDP, starting at port `9222` and choosing a free port if needed; attach to the actual port reported by the owned process.
- For agent-friendly Playwright, React inspection and Stagewright setup, see [tools/agent-debug/README.md](tools/agent-debug/README.md). `pnpm dev:mcp` installs the pinned optional tools on first use and enables the experimental React bridge for the development renderer; use the actual port reported by the owned process.
- Do not use Computer Use or open the native folder picker during automated dev UI checks. Stage only sandbox/test state through app test APIs or fixtures, then drive and inspect the Electron renderer exclusively through the `dev:mcp` CDP endpoint.
- Do not start the browser/web dev mode for normal development or smoke checks. The browser path is limited and lacks the full desktop runtime, IPC, terminal, provider auth, and team lifecycle behavior.
- When documenting or recommending startup commands, point contributors to the desktop app unless a task explicitly asks for browser-mode internals.

Critical real-project safety:

- Do not test agent teams, launch/provisioning, terminal runtime, task assignment, smoke-flow, or agent actions on real user projects.
- Use only new sandbox/test projects or explicitly test-only existing projects for verification.
- Real projects such as `~/dev/projects/ai/claude-runtime` must not be used even for opening a runtime/terminal without fresh direct user permission.

## PR #982 migration scope (while completing the cutover)

Read [the owner-approved Stage 1 §0 and Definition of Done](docs/plans/provider-migration/stage-1-legacy-host.md#0-финальная-граница-982--указание-владельца-от-10-декабря-2026) before changing the provider-migration branch or its dependent fixes. This is the controlling scope for #982: compare supported observable behavior against main, not its implementation; keep working new code; fix only reproduced migration regressions or demonstrated critical cutover defects; complete normal Host-default Desktop execution without the old fork fallback. No new product capabilities or Stage 2 work. Existing safety, security and CI requirements still apply.

The legacy orchestrator smoke instructions below apply only to explicit old-path baseline/reproduction or other tasks intentionally targeting the legacy backend. They are **not** the startup instructions for new-Host acceptance in #982; a forced old launcher is not proof of cutover. Use normal Desktop startup with the candidate's Host default and isolated TEST projects. After cutover, do not restore the old launcher as the default.

Live team smoke runtime (legacy baseline only in #982):

- Use the orchestrator source launcher by default for live/dev smoke loops: `/Users/belief/dev/projects/claude/agent_teams_orchestrator/cli-source`
- The source launcher runs `src/entrypoints/cli.tsx` through Bun, so it reflects local orchestrator source edits immediately and cannot accidentally test stale `dist` output.
- The source launcher normalizes inherited `NODE_ENV=production` to `NODE_ENV=development`. Release or production-like smoke must use the built wrapper instead of preserving production mode on source.
- Local live/prove scripts should use `scripts/lib/live-smoke-runtime.mjs`, which defaults to `cli-source` unless `CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH` is explicitly set.
- Source-mode teammate startup can be slower than bundled startup. Live smoke harnesses may raise `CLAUDE_TEAM_PROCESS_RUNTIME_READY_TIMEOUT_MS` and `CLAUDE_TEAM_PROCESS_INBOX_POLLER_READY_TIMEOUT_MS` when the test is validating source behavior instead of watchdog latency.
- Use the built wrapper only for release or production-like smoke checks. Build first in `/Users/belief/dev/projects/claude/agent_teams_orchestrator` with `bun run build`, then set `CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH=/Users/belief/dev/projects/claude/agent_teams_orchestrator/cli`.
- Do not use `cli-dev` or `bun run build:dev` as proof for the production wrapper. `cli` reads `dist/local-cli/cli.js`; `cli-dev` reads `dist/local-cli-dev/cli.js`.
  Fast local lint:

- Use `pnpm lint:fast:files -- <changed files>` for quick preflight on files you touched.
- Use `pnpm lint:fast` for a faster source-tree lint pass when full type-aware lint is too slow.
- `lint:fast` intentionally uses `eslint.fast.config.js` without TypeScript project-service rules. It is not a replacement for `pnpm typecheck` or the full `pnpm lint` gate.
- Keep using `pnpm typecheck` after TypeScript changes, and use full `pnpm lint` when validating a broad PR or changing lint-sensitive architecture boundaries.
- `pnpm typecheck` already runs the project's pinned native TypeScript 7 compiler. It is the only typecheck command needed for normal verification; do not also run global `tsc7 --noEmit`.

For new features:

- Default home for medium and large features: `src/features/<feature-name>/`
- Reference implementation: `src/features/recent-projects`
- Feature-local guidance for work inside `src/features`: [src/features/CLAUDE.md](src/features/CLAUDE.md)

## User-facing language

- Write notices and actions in plain language: what happened, what the user needs to do, and what happens next.
- Use technical details when they help a user make a decision or fix a problem. Keep internal terms (SDKs, binary overrides, manifests, runtime paths) out of normal setup messages; put those details in diagnostics or advanced settings.
- Put a clear action inside an actionable notice. Show progress while work is running and prevent duplicate submissions.
- Explain optional maintenance before starting it: what it checks or changes, when it is useful, and what stays unchanged.
- Do not claim a model, connection or version was tested without corresponding evidence. Distinguish supported integration routes from verification of the user's selected model.

## Git delivery

Follow [docs/GIT_DELIVERY_POLICY.md](docs/GIT_DELIVERY_POLICY.md) for PR/CI
delivery and the one-time exception for an explicit personal owner request
to push directly to main. Read that policy before committing or pushing.

## Review guidelines

- Treat regressions in agent team messaging, task lifecycle, session parsing, code review UI, and provider/runtime detection as high priority.
- For team launch hangs, OpenCode `registered`/`bootstrap unconfirmed`, missing teammate replies, or suspicious task logs, follow [docs/team-management/debugging-agent-teams.md](docs/team-management/debugging-agent-teams.md) before changing code.
- For launch failures, first inspect the newest artifact pack under `~/.claude/teams/<team>/launch-failure-artifacts/latest.json`, then open its `manifest.json`. The manifest includes `classification`, `bootstrapTransportBreadcrumb`, launch diagnostics, member spawn statuses, and redacted copies/tails of launch-state, bootstrap-state, bootstrap-journal, CLI logs, progress trace, and runtime adapter trace.
- When running live smoke tests, keep cleanup narrow: stop only the smoke-owned team/run and launch-owned process teammates. Do not kill shared OpenCode hosts, unrelated tmux panes, or user teams while trying to clean stale smoke artifacts.
- Verify new medium and large features follow `docs/FEATURE_ARCHITECTURE_STANDARD.md`, especially cross-process boundaries and public feature entrypoints.
- For Team Provisioning changes, enforce `docs/team-management/team-provisioning-target-architecture.md`: no new facade-inheritance layers, whole-service host casts, or implicit protected dependency slots.
- Check that Electron main, preload, renderer, and shared code keep their responsibilities separate and use the documented path aliases.
- Check that interactive UI controls use reusable Radix UI headless primitives from `src/renderer/components/ui` instead of one-off native or hand-rolled controls when a shared primitive exists.
- Flag user-facing native HTML `title` tooltips. Use the shared Radix Tooltip primitive so help text is themed, keyboard-aware, portaled, and collision-safe.
- Flag changes that manually concatenate agent block markers instead of using `wrapAgentBlock(text)`.
- Flag changes that can break `isMeta` semantics, chunk generation, teammate message parsing, task/subagent filtering, or structured task references.
- Ensure IPC and main-process handlers validate inputs, fail gracefully, and do not expose unsafe filesystem or process access.
- Confirm user-visible workflows have focused tests or a clear verification path when they touch parsing, persistence, IPC, Git, provider auth, or review flows.
- Prefer `pnpm` commands for verification and avoid recommending `pnpm lint:fix` unless the PR explicitly intends broad formatting changes.

Do not treat this file as a second source of truth. Keep general architecture
rules centralized in
[docs/FEATURE_ARCHITECTURE_STANDARD.md](docs/FEATURE_ARCHITECTURE_STANDARD.md),
with provisioning-specific rules in
[docs/team-management/team-provisioning-target-architecture.md](docs/team-management/team-provisioning-target-architecture.md).
