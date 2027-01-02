# Release Guide

## Public release notes standard

Release notes are for product users, not maintainers. Explain what changed in the product and why it matters without describing the implementation.

Writing rules:

- Verify every claim against the commits and merged pull requests since the previous published tag.
- Describe changes relative to the previous publicly released version, not intermediate development states. Bug fixes made during the development of a new feature must not appear as separate release notes. Describe the final user-facing capability instead.
- Include only changes shipped from the release target. Do not include work from unrelated branches.
- Start with the main user-visible change in one or two sentences, using no more than 40 words.
- Keep each bullet to one user-visible change and no more than 20 words.
- Use concrete outcomes: what users can now do, or what problem no longer occurs.
- Prefer `What's New` and `Fixes`. Add another section only when it helps users find distinct changes.
- Keep three to six bullets per section. Combine related fixes and omit minor changes.
- Name products, providers, and models when that helps users understand the change.
- Omit refactors, tests, CI changes, architecture work, and routine dependency updates.
- Mention security updates in one short bullet when they are part of the release.
- Avoid internal terms such as runtime bindings, storage fallback, revision evidence, lifecycle fencing, or MCP discovery unless users must act on them.
- Do not write vague claims such as `improved reliability` or `better performance`. State the failure that was fixed.
- Do not repeat the same change in the introduction and multiple sections.
- Keep required download and installation notes factual and unchanged unless the release process changes.
- Always credit contributors whose work ships in the release. Verify their GitHub usernames and contributions against the merged pull requests and commit authorship, including work integrated through follow-up PRs. Mention them with `@username` and a short description of their contribution, either alongside the relevant change or in a dedicated `Contributors` section before `Downloads`. Group related contributions without dropping credit; do not attribute unshipped work.

Before publishing:

- Read the introduction and every bullet independently. Each must be clear without repository context.
- Remove any bullet that does not change what a user can do, see, or rely on.
- Check that no intermediate feature-development bug fixes are listed as standalone release changes.
- Confirm all contributors to the shipped changes are credited with their correct GitHub usernames.
- Confirm version numbers, runtime gates, asset names, and download links.
- Confirm the GitHub release title is exactly the tag (`v2.15.0`), not `Agent Teams v2.15.0`.
- Keep the body in this document identical to the GitHub release body.

## v2.19.0 (Published 2026-11-25)

Target branch: `main`; immutable release source `2a4e1c2938923826cb1555e8fb894a3fdbb4447e`. Includes Agent Teams runtime `0.0.161` and Terminal Platform `0.3.4`. The [five-platform build](https://github.com/777genius/agent-teams-ai/actions/runs/45464122669) and [draft promotion](https://github.com/777genius/agent-teams-ai/actions/runs/45606957151) passed. Published at 11:54 UTC on November 25, 2026; confirmed as GitHub's stable latest release. All five packaged-app smoke tests passed; macOS signatures and notarization passed on both architectures. Windows installers are unsigned (no code signing certificate configured). All 40 published assets have SHA-256 digests, and the official updater guard passed for all three feeds. The GitHub release body matches the public notes below. The [exact-head product CI](https://github.com/777genius/agent-teams-ai/actions/runs/45462291108) concluded `FAILURE`; previously identified noncritical issues were accepted for this release and tracked separately. Fresh installed-app launch, actual native OTA from 2.18.7, and live mixed Codex/OpenCode E2E remain unconfirmed; successful publication is not evidence of these scenarios. The feeds were generated before the final notes edit, so their embedded notes may still contain the generated changelog; this does not establish an updater installation failure.

<!-- RELEASE_BODY_START v2.19.0 -->

<img width="1312" height="820" alt="image" src="https://github.com/user-attachments/assets/5e3cdd84-4038-43ed-8132-76dbda36dd19" />

<img width="1312" height="824" alt="image" src="https://github.com/user-attachments/assets/6bece93e-a727-464b-adf3-e8ed66e3a5d0" />

<img width="1310" height="818" alt="image" src="https://github.com/user-attachments/assets/7d21abea-bfaf-45e7-bfe1-ebb2cf305e94" />

<img width="1312" height="821" alt="image" src="https://github.com/user-attachments/assets/569c0fa5-a771-4cfd-afee-a03afd4b7ce8" />

<img width="1312" height="823" alt="image" src="https://github.com/user-attachments/assets/81c0334a-d93f-45d7-8528-fbabd5dbb974" />

### What's New

- Find tasks and unread messages across all teams on the new Attention page, with a header indicator.
- Create, edit, import, and export your own team templates, or use built-in templates (big thanks to [@hassanbht](https://github.com/hassanbht?utm_source=chatgpt.com))
- Connect external AI agents to the running desktop app with guided setup.
- Route notifications by event to Telegram, Discord, Slack, Microsoft Teams, Google Chat, or custom HTTPS webhooks.
- Choose review flow settings
- New teams keep tasks and conversations separate for each project by default. Existing teams retain their shared history.
- Traditional Chinese (Taiwan) is now available (thanks [@keepinmind2054](https://github.com/keepinmind2054?utm_source=chatgpt.com) 🙏🏼)

### Fixes

- Prevent unwanted console windows when Windows teammates run commands.
- Fix startup failures when launching OpenCode teammates on Linux.
- Prevent Settings crashes while provider model statuses refresh.
- Reuse only the correct Git worktree when restarting a teammate.
- Recover interrupted project-team launches with clearer retry guidance.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/Agent.Teams.AI-2.19.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/Agent.Teams.AI-2.19.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/Agent.Teams.AI.Setup.2.19.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/Agent.Teams.AI.Setup.2.19.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/Agent.Teams.AI-2.19.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/agent-teams-ai_2.19.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/agent-teams-ai-2.19.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0/agent-teams-ai-2.19.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.19.0 -->

## v2.18.7 (Published 2026-11-11)

Target branch: `main`. Includes the verified published runtime `0.0.160`. Live team checks passed core scenarios on macOS and Linux with documented limitations; a complete successful live Windows team run remains unconfirmed. All release artifact, signing, notarization, and updater gates still apply.

<!-- RELEASE_BODY_START v2.18.7 -->

Simplified the Dashboard and improved team creation and launch. Added a tasks table, built-in Git, improved schedules, and fixed OpenCode teammates sometimes not replying. Customize local fonts, text size, app scaling, and portable JSON themes. Simplified the Team screen.

<img width="1312" height="823" alt="image" src="https://github.com/user-attachments/assets/443ec4eb-f2ca-4b31-890c-c1a97b78bdea" />

<img width="1312" height="823" alt="image" src="https://github.com/user-attachments/assets/e7f8ecdf-752e-44b7-b684-5dabed7f3ae1" />

<img width="981" height="422" alt="image" src="https://github.com/user-attachments/assets/06093eac-8903-4edb-99ec-50240a8608c3" />

<img width="1312" height="823" alt="image" src="https://github.com/user-attachments/assets/534b81e3-41e9-4af7-ace5-83091ca77e35" />

<img width="832" height="742" alt="image" src="https://github.com/user-attachments/assets/4cd91e21-2974-4dba-8c51-14db289b5880" />

### What's New

- Create teams from the Teams page; confirm templates before replacing an edited setup.
- Sort tasks in a live table with selectable, resizable columns.
- Schedule one agent or a whole team, with optional linked board tasks and avatar-based member selection.
- Built-in Git handles app diffs, worktrees, and cloning without a separate Git installation.
- Use OpenCode 2.x on Intel Macs.
- Choose local UI fonts, text size, whole-app scaling, and portable JSON themes.

### Improvements

- Manage providers in Settings and refresh their models directly from the model selector.
- Search time zones, preview scheduled runs, and open linked tasks from run history.
- Settings use a sidebar; teammate controls appear on hover beside status badges.
- Keep team creation and model selection usable at 200% zoom.

### Fixes

- Fix silent OpenCode teammates and missing plain-text replies to the lead, including delivery after app restarts.
- Keep OpenCode counts consistent across catalogs and show loaders until checks finish; refresh Codex after sign-in.
- Preserve descriptions, Advanced CLI arguments, and worktree settings when copying or renaming teams; show draft saves accurately.
- Validate cron schedules, avoid interrupting busy teammates or replaying old prompts, and distinguish dispatched, skipped, and completed runs.
- Handle OpenCode project-access errors and macOS cloud folders; prevent Windows inbox-write failures.
- Protect saved OpenCode credentials during simultaneous connection updates.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/Agent.Teams.AI-2.18.7-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/Agent.Teams.AI-2.18.7-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/Agent.Teams.AI.Setup.2.18.7.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/Agent.Teams.AI.Setup.2.18.7-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/Agent.Teams.AI-2.18.7.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/agent-teams-ai_2.18.7_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/agent-teams-ai-2.18.7.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.7/agent-teams-ai-2.18.7.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.7 -->

## v2.18.6 (Published 2026-11-05)

Target branch: `main`. Build a fresh `v2.18.6` draft after runtime `0.0.157` is verified and publicly available, then pin its exact manifest in `runtime.lock.json`. The earlier `v2.18.5` draft is superseded; preserve its immutable tag. Notes cover the shipped changes since public `v2.18.4`. Sign and qualify all platform artifacts before any publication. The original 2.18.4 user's CPU source remains unconfirmed (issue #1098).

<!-- RELEASE_BODY_START v2.18.6 -->

OpenCode provider lists update after connection changes, and silent group notifications no longer block later messages. Setup shows clearer progress, while large team histories avoid repeated scans when file watching reaches system limits.

### What's New

- See a cost warning before OpenRouter tests retry once on a paid model.
- Track OpenCode V2 download progress and reinstall when recovery is needed.
- Find free models with provider badges and clearer compatibility labels.
- See which group-chat recipient has an unconfirmed message delivery.
- See loading placeholders while team cards load.

### Fixes

- Prevent repeated history scans and oversized chat visualizations from overloading the app.
- Refresh OpenCode provider lists after connecting or removing credentials.
- Prevent silent OpenCode group notifications from blocking later messages.
- Give slow OpenCode startups more time and recover interrupted setup.
- Restore saved Codex conversations.
- Include Electron and bundled dependency security fixes.

OpenCode V2 is available on Apple Silicon Macs, Windows, and Linux x64. Intel Macs use OpenCode V1.

### macOS installation

macOS 2.18.6 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.6 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/Agent.Teams.AI-2.18.6-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/Agent.Teams.AI-2.18.6-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/Agent.Teams.AI.Setup.2.18.6.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/Agent.Teams.AI.Setup.2.18.6-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/Agent.Teams.AI-2.18.6.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/agent-teams-ai_2.18.6_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/agent-teams-ai-2.18.6.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.6/agent-teams-ai-2.18.6.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.6 -->

## v2.18.5 (Prepared draft)

Target branch: `main`. Build the application draft only after runtime `0.0.156` is verified and published, and `runtime.lock.json` matches its manifest.

<!-- RELEASE_BODY_START v2.18.5 -->

OpenCode setup now shows download progress and clearer recovery actions. Installed OpenCode 1.x stays available, while 2.x support downloads separately.

### What's New

- See a cost warning before OpenRouter tests retry once on a paid model.
- Use Provider Settings in a larger dialog, with OpenCode V2 download progress and an optional reinstall action.
- Find free models through provider badges and clearer model compatibility labels.
- See which group-chat recipient has an unconfirmed message delivery.

### Fixes

- Show Teams card placeholders and cached providers sooner; preserve project selection and clear stale models after switching.
- Fix stalled OpenCode V2 startup on macOS and setup retries after interrupted downloads.
- Bound slow catalog and message-delivery checks, and keep background cleanup within the current app profile.
- Notify the team lead when tasks stall and show progress while deleting teams.
- Preserve Codex conversations and detect Claude credentials from your login shell.
- Include Electron and bundled dependency security fixes.

### macOS installation

macOS 2.18.5 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.5 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/Agent.Teams.AI-2.18.5-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/Agent.Teams.AI-2.18.5-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/Agent.Teams.AI.Setup.2.18.5.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/Agent.Teams.AI.Setup.2.18.5-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/Agent.Teams.AI-2.18.5.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/agent-teams-ai_2.18.5_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/agent-teams-ai-2.18.5.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.5/agent-teams-ai-2.18.5.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.5 -->

## v2.18.4 (Prepared draft)

Target branch: `main`. Existing `v2.18.0`, `v2.18.1`, `v2.18.2`, and `v2.18.3` tags remain unchanged. This draft supersedes earlier unpublished drafts with recovery for OpenCode message delivery after temporary failures.

Runtime gate:

- Agent Teams runtime: `v0.0.145` with OpenCode V2 enabled, published from the reviewed immutable source tag.
- Before tagging, `runtime.lock.json` must match the verified published `0.0.145` manifest; all seven assets require checksum/source-identity and anonymous-download checks.
- Terminal Platform runtime: `v0.3.3`.
- Confirm the final release target, installer asset names, signing, and updater metadata before publication.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.18.4 -->

This release adds group chats, OpenUI in chats, better attachment support across agents (images/videos/files if supported), and support for OpenCode 2.x alongside 1.x.

### What's New

- Create named group chats with selected teammates, or ask an agent to create one.
- View OpenUI charts and tables, plus Mermaid diagrams, directly in chats.
- Link tasks to group chats and open their tasks on the board.
- Open tasks in separate tabs, with edits and drafts shared across views.
- Organize tasks in folders with drag-and-drop.
- Create and edit team drafts through installed Claude Code or Codex.

### Improvements

- Use OpenCode 2.x or keep using 1.x; install V2 from the app when OpenCode is missing.
- Choose from eight team templates, including sales, support, operations, and learning.
- Queue messages with Cmd or Ctrl+Enter, then edit, send, or remove them.
- Choose an Anthropic subscription, API key, or compatible endpoint, and use your configured default model.
- Choose gateway providers for individual teammates and see their usage.
- Give slow OpenCode connections more time to finish setup.

### Fixes

- Fix attachment handling in chats with different agents, including supported images and videos.
- Restore OpenCode task delivery and replies after relaunches or temporary connection failures.
- Reduce background CPU usage and stop leftover OpenCode processes when quitting.
- Restore saved team drafts after canceling a launch; prevent incorrect errors when stopping teams.
- Prevent repeated group replies, show new messages at the bottom, and place reactions in message corners.
- Include security updates for Electron and dependencies.

### macOS installation

macOS 2.18.4 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.4 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/Agent.Teams.AI-2.18.4-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/Agent.Teams.AI-2.18.4-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/Agent.Teams.AI.Setup.2.18.4.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/Agent.Teams.AI.Setup.2.18.4-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/Agent.Teams.AI-2.18.4.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/agent-teams-ai_2.18.4_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/agent-teams-ai-2.18.4.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.4/agent-teams-ai-2.18.4.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.4 -->

## v2.18.3 (Prepared draft)

Target branch: `main`. Existing `v2.18.0`, `v2.18.1`, and `v2.18.2` tags remain unchanged. This draft supersedes earlier unpublished drafts and includes the group delivery, background-load, and chat fixes verified on macOS.

Runtime gate:

- Agent Teams runtime: `v0.0.140` with OpenCode V2 enabled, published from the reviewed immutable source tag.
- Before tagging, `runtime.lock.json` must match the verified published `0.0.140` manifest; all seven assets require checksum/source-identity and anonymous-download checks.
- Terminal Platform runtime: `v0.3.3`.
- Confirm the final release target, installer asset names, signing, and updater metadata before publication.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.18.3 -->

OpenCode setup now includes a separate V2 installer, while group chats and task folders make larger teams easier to organize.

### What's New

- Install OpenCode V2 from the app while keeping your existing V1 installation available.
- Create named group chats where agents share tasks and route messages.
- Organize tasks in nested folders with drag-and-drop.
- Send files and view charts, tables, and Mermaid diagrams directly in teammate chats.
- Choose your active Anthropic connection: subscription, API key, or compatible endpoint.
- Assign gateway providers per teammate and track their usage.

### Improvements

- Use installed stable OpenCode 2.x versions with the bundled compatible engine.
- Queue messages with Cmd or Ctrl+Enter, then edit, send, or remove them manually.
- Send images and videos to OpenCode teammates when their models support them.
- Team launch defaults Fast mode to Off unless you saved another preference.

- Allow slow OpenCode provider connections to finish during first-time setup.
- Use your configured Anthropic models with compatible endpoints.

### Bug Fixes

- Deliver queued tasks and replies after OpenCode teammates relaunch.
- Stop no longer reports failure after the team's agents have exited.
- Stop repeated background checks of inactive teammates and unnecessary team-history reads.
- Prevent group reply loops and background OpenCode processes after quitting.
- Show new group messages at the bottom and reactions over message corners.
- Update Electron and other dependencies with security fixes.

### macOS installation

macOS 2.18.3 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.3 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/Agent.Teams.AI-2.18.3-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/Agent.Teams.AI-2.18.3-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/Agent.Teams.AI.Setup.2.18.3.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/Agent.Teams.AI.Setup.2.18.3-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/Agent.Teams.AI-2.18.3.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/agent-teams-ai_2.18.3_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/agent-teams-ai-2.18.3.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.3/agent-teams-ai-2.18.3.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.3 -->

## v2.18.2 (Prepared draft)

Target branch: `main`. The existing `v2.18.0` and `v2.18.1` tags are reserved and must remain unchanged. The unpublished `v2.18.1` draft is superseded after a macOS manual check found overlapping OpenCode group-chat probes; `v2.18.2` includes the fix.

Runtime gate:

- Agent Teams runtime: `v0.0.139` with OpenCode V2 enabled, published from the reviewed immutable source tag.
- `runtime.lock.json` matches the verified published manifest. All seven assets passed checksum/source-identity and anonymous-download checks.
- Terminal Platform runtime: `v0.3.3`.
- Confirm the final release target, installer asset names, signing, and updater metadata before publication.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.18.2 -->

OpenCode setup now includes a separate V2 installer, while group chats and task folders make larger teams easier to organize.

### What's New

- Install OpenCode V2 from the app while keeping your existing V1 installation available.
- Create named group chats where agents share tasks and route messages.
- Organize tasks in nested folders with drag-and-drop.
- Send files and view charts, tables, and Mermaid diagrams directly in teammate chats.
- Choose your active Anthropic connection: subscription, API key, or compatible endpoint.
- Assign gateway providers per teammate and track their usage.

### Improvements

- Use installed stable OpenCode 2.x versions with the bundled compatible engine.
- Queue messages with Cmd or Ctrl+Enter, then edit, send, or remove them manually.
- Send images and videos to OpenCode teammates when their models support them.
- Team launch defaults Fast mode to Off unless you saved another preference.

### Bug Fixes

- Allow slow OpenCode provider connections to finish during first-time setup.
- Deliver queued tasks and replies after OpenCode teammates relaunch.
- Stop no longer reports failure after the team's agents have exited.
- Use your configured Anthropic models with compatible endpoints.
- Prevent excessive CPU and memory use while viewing teams with OpenCode participants.
- Update Electron and other dependencies with security fixes.

### macOS installation

macOS 2.18.2 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.2 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/Agent.Teams.AI-2.18.2-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/Agent.Teams.AI-2.18.2-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/Agent.Teams.AI.Setup.2.18.2.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/Agent.Teams.AI.Setup.2.18.2-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/Agent.Teams.AI-2.18.2.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/agent-teams-ai_2.18.2_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/agent-teams-ai-2.18.2.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.2/agent-teams-ai-2.18.2.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.2 -->

## v2.18.0 (Prepared draft)

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.136`, including the OpenCode stop, relaunch, and message delivery fixes.
- Terminal Platform runtime: `v0.3.3`.
- Published runtime archives and manifest verified before dispatch; the actual CLI reports `2.777.777`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.18.0 -->

Agent Teams 2.18.0 adds named group chats and task folders for organizing team work, and fixes OpenCode tasks and messages getting stuck during relaunch.

### What's New

- Create named group chats where agents route messages, link tasks, and create new chats when you ask.
- Organize tasks in nested folders with drag-and-drop.
- Send images, documents, and other files to your teammates.
- See charts, tables, and Mermaid diagrams from teammates rendered directly in chat.
- Pick one Anthropic connection method and always see which is active: Auto, Subscription, API key, or compatible endpoint.
- Assign gateway providers per teammate and see usage attributed to each one.

### Improvements

- Queue chat messages with Cmd or Ctrl+Enter, then edit, send, or remove them manually.
- OpenCode teammates accept images and videos when their model supports them.
- Team create and launch forms default Fast mode to Off when no earlier choice is saved.

### Fixes

- Deliver tasks and messages to OpenCode teammates, including during relaunch, instead of leaving them stuck unread.
- Relaunching an OpenCode teammate no longer shows the whole mixed team as disconnected.
- Stop no longer reports a failure after the team's agents have already exited.
- Use your configured Anthropic model and team default with compatible endpoints instead of a hard-coded model.
- After canceling a team launch, show its saved draft and Launch button instead of loading forever.
- Update Electron and other dependencies with security fixes.

### macOS installation

macOS 2.18.0 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.18.0 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/Agent.Teams.AI-2.18.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/Agent.Teams.AI-2.18.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/Agent.Teams.AI.Setup.2.18.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/Agent.Teams.AI.Setup.2.18.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/Agent.Teams.AI-2.18.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/agent-teams-ai_2.18.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/agent-teams-ai-2.18.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.18.0/agent-teams-ai-2.18.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>

<!-- RELEASE_BODY_END v2.18.0 -->

## v2.17.10 (Prepared draft)

Source base: `main` at `f934272fd7ef6ab27bbfc83ff47d7d8da6cea542`.
The unpublished `v2.17.7`, `v2.17.8` and `v2.17.9` tags remain unchanged. All five platforms use freshly built `2.17.10` apps.
Agent Teams runtime `v0.0.106` includes the historical OpenCode session compatibility fix. Published archive hashes, versions and source commit were verified; the actual CLI reports `2.777.777`. Verify the final reviewed source and native installer evidence before publication.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.10 -->

Agent Teams 2.17.10 brings the current desktop release to macOS, Windows and Linux, including new signed Mac builds.

### What's New

- Preview PDF, Word, Excel and PowerPoint documents directly in the project editor.
- Restore open project editor tabs when returning to a project.
- Start from ready-made team templates and save drafts before choosing a provider for launch.
- Copy a team prompt with its roster and connect external agents to the desktop app.
- On macOS, set monthly token and estimated API cost budgets for teams and projects.
- On macOS, explore model breakdowns and activity calendars in the Usage dashboard.

Cost figures are estimates, not provider invoices.

### Fixes

- Fix OpenCode launch failures after upgrading with existing session history.

### Downloads

| Platform            | Version | Download                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64         | 2.17.10 | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/Agent.Teams.AI.Setup.2.17.10.exe)                                                                                                                                                                                                                                                                                                                                                    |
| Windows ARM64       | 2.17.10 | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/Agent.Teams.AI.Setup.2.17.10-arm64.exe)                                                                                                                                                                                                                                                                                                                                              |
| Linux x64           | 2.17.10 | [AppImage](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/Agent.Teams.AI-2.17.10.AppImage), [DEB](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/agent-teams-ai_2.17.10_amd64.deb), [RPM](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/agent-teams-ai-2.17.10.x86_64.rpm), [Arch Linux](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/agent-teams-ai-2.17.10.pacman) |
| macOS Apple Silicon | 2.17.10 | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/Agent.Teams.AI-2.17.10-arm64.dmg)                                                                                                                                                                                                                                                                                                                                                          |
| macOS Intel         | 2.17.10 | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.10/Agent.Teams.AI-2.17.10-x64.dmg)                                                                                                                                                                                                                                                                                                                                                            |

### macOS installation

macOS 2.17.10 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.17.10 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

Windows installers may trigger SmartScreen - click "More info" then "Run anyway".

Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.

<!-- RELEASE_BODY_END v2.17.10 -->

## v2.17.9 (Unpublished archive)

Source base: `main` at `3781d144dbf013a2f6d0ef73ea64e472548286c7`.
The unpublished failed `v2.17.7` and `v2.17.8` tags remain unchanged. All five platforms use freshly built `2.17.9` apps. Publish `2.17.6` before preparing this release's GitHub draft.
Publication is blocked by an existing OpenCode session compatibility regression. Preserve this tag and its build assets; use the corrected successor release.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.9 -->

Agent Teams 2.17.9 brings the current desktop release to macOS, Windows and Linux, including new signed Mac builds.

### What's New

- Preview PDF, Word, Excel and PowerPoint documents directly in the project editor.
- Restore open project editor tabs when returning to a project.
- Start from ready-made team templates and save drafts before choosing a provider for launch.
- Copy a team prompt with its roster and connect external agents to the desktop app.
- On macOS, set monthly token and estimated API cost budgets for teams and projects.
- On macOS, explore model breakdowns and activity calendars in the Usage dashboard.

Cost figures are estimates, not provider invoices.

### Downloads

| Platform            | Version | Download                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64         | 2.17.9  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/Agent.Teams.AI.Setup.2.17.9.exe)                                                                                                                                                                                                                                                                                                                                              |
| Windows ARM64       | 2.17.9  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/Agent.Teams.AI.Setup.2.17.9-arm64.exe)                                                                                                                                                                                                                                                                                                                                        |
| Linux x64           | 2.17.9  | [AppImage](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/Agent.Teams.AI-2.17.9.AppImage), [DEB](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/agent-teams-ai_2.17.9_amd64.deb), [RPM](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/agent-teams-ai-2.17.9.x86_64.rpm), [Arch Linux](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/agent-teams-ai-2.17.9.pacman) |
| macOS Apple Silicon | 2.17.9  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/Agent.Teams.AI-2.17.9-arm64.dmg)                                                                                                                                                                                                                                                                                                                                                    |
| macOS Intel         | 2.17.9  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.9/Agent.Teams.AI-2.17.9-x64.dmg)                                                                                                                                                                                                                                                                                                                                                      |

### macOS installation

macOS 2.17.9 requires macOS 13 or later. macOS 12 users can keep using the existing signed 2.17.1 builds.

If you have signed macOS 2.17.1 installed, quit the app and install the appropriate 2.17.9 DMG over your existing app once. Your local settings, teams and projects stay in place. Automatic updates cannot perform this one-time migration.

Windows installers may trigger SmartScreen - click "More info" then "Run anyway".

Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.

<!-- RELEASE_BODY_END v2.17.9 -->

## v2.17.5 (Draft)

Target branch: `main`.

Runtime gate for the new Windows/Linux builds:

- Agent Teams runtime: `v0.0.105`, including the OpenCode provider catalog fix.
- Terminal Platform runtime: `v0.3.3`.
- Published runtime archives and manifest must be verified before app build dispatch.

Platform versions:

- Windows x64/ARM64 and Linux x64: `2.17.5`.
- macOS Apple Silicon/Intel: existing signed `2.17.1` builds, requiring macOS 12 or later.

macOS source: `v2.17.1`, application commit `395572f9ff2a261cb28224754883a39d2c3c8827`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.5 -->

Windows and Linux 2.17.5 introduce monthly usage budgets for teams and projects. macOS downloads remain the existing signed 2.17.1 builds.

### What's New

- Set monthly token and estimated API cost budgets for all teams, individual teams, or projects.
- Choose custom budget thresholds for notifications.
- Explore model breakdowns and activity calendars in the updated Usage dashboard.

Cost figures are estimates, not provider invoices.

### Fixes

- Keep task Changes available after app restarts, including renamed files and interrupted recovery.
- Retry failed update downloads or use manual download guidance when an update cannot finish.
- Stop provider cards getting stuck loading and ignore stale Claude CLI settings that blocked sign-in.
- Find Zen and OpenRouter models and recover selection after temporary OpenCode failures, keeping launches blocked during continuing failures.
- Install and update the Arch Linux package with working Chromium sandbox permissions and no obsolete http-parser dependency.
- Include security updates for bundled dependencies.

### Downloads

| Platform            | Version | Download                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64         | 2.17.5  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/Agent.Teams.AI.Setup.2.17.5.exe)                                                                                                                                                                                                                                                                                                                                              |
| Windows ARM64       | 2.17.5  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/Agent.Teams.AI.Setup.2.17.5-arm64.exe)                                                                                                                                                                                                                                                                                                                                        |
| Linux x64           | 2.17.5  | [AppImage](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/Agent.Teams.AI-2.17.5.AppImage), [DEB](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/agent-teams-ai_2.17.5_amd64.deb), [RPM](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/agent-teams-ai-2.17.5.x86_64.rpm), [Arch Linux](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.5/agent-teams-ai-2.17.5.pacman) |
| macOS Apple Silicon | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-arm64.dmg)                                                                                                                                                                                                                                                                                                                                                    |
| macOS Intel         | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-x64.dmg)                                                                                                                                                                                                                                                                                                                                                      |

macOS downloads require macOS 12 or later. The What's New and Fixes sections apply to Windows and Linux 2.17.5.

Windows installers may trigger SmartScreen - click "More info" then "Run anyway".

Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.

<!-- RELEASE_BODY_END v2.17.5 -->

## v2.17.4 (Superseded draft)

Not published. Native Arch OTA revealed missing upgrade permissions for the Chromium sandbox helper. Use the 2.17.5 candidate.

### Archived v2.17.4 release body (never published)

Target branch: `main`.

Runtime gate for the new Windows/Linux builds:

- Agent Teams runtime: `v0.0.105`, including the OpenCode provider catalog fix.
- Terminal Platform runtime: `v0.3.3`.
- Published runtime archives and manifest must be verified before app build dispatch.

Platform versions:

- Windows x64/ARM64 and Linux x64: `2.17.4`.
- macOS Apple Silicon/Intel: existing signed `2.17.1` builds, requiring macOS 12 or later.

macOS source: `v2.17.1`, application commit `395572f9ff2a261cb28224754883a39d2c3c8827`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.4 -->

Windows and Linux 2.17.4 introduce monthly usage budgets for teams and projects. macOS downloads remain the existing signed 2.17.1 builds.

### What's New

- Set monthly token and estimated API cost budgets for all teams, individual teams, or projects.
- Choose custom budget thresholds for notifications.
- Explore model breakdowns and activity calendars in the updated Usage dashboard.

Cost figures are estimates, not provider invoices.

### Fixes

- Keep task Changes available after app restarts, including renamed files and interrupted recovery.
- Retry failed update downloads or use manual download guidance when an update cannot finish.
- Stop provider cards getting stuck loading and ignore stale Claude CLI settings that blocked sign-in.
- Find Zen and OpenRouter models in the OpenCode provider catalog.
- Restore OpenCode model selection after temporary runtime failures while keeping launch blocked if the failure continues.
- Install the Arch Linux package without requiring the obsolete http-parser dependency.
- Include security updates for bundled dependencies.

### Downloads

| Platform            | Version | Download                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64         | 2.17.4  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/Agent.Teams.AI.Setup.2.17.4.exe)                                                                                                                                                                                                                                                                                                                                              |
| Windows ARM64       | 2.17.4  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/Agent.Teams.AI.Setup.2.17.4-arm64.exe)                                                                                                                                                                                                                                                                                                                                        |
| Linux x64           | 2.17.4  | [AppImage](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/Agent.Teams.AI-2.17.4.AppImage), [DEB](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/agent-teams-ai_2.17.4_amd64.deb), [RPM](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/agent-teams-ai-2.17.4.x86_64.rpm), [Arch Linux](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.4/agent-teams-ai-2.17.4.pacman) |
| macOS Apple Silicon | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-arm64.dmg)                                                                                                                                                                                                                                                                                                                                                    |
| macOS Intel         | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-x64.dmg)                                                                                                                                                                                                                                                                                                                                                      |

macOS downloads require macOS 12 or later. The What's New and Fixes sections apply to Windows and Linux 2.17.4.

Windows installers may trigger SmartScreen - click "More info" then "Run anyway".

Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.

<!-- RELEASE_BODY_END v2.17.4 -->

## v2.17.3 (Draft)

Application target (frozen): `acda6e3a0990aec3cd37b9bd696f36e78aaa4322`.

Platform versions:

- Windows x64/ARM64 and Linux x64: `2.17.3`.
- macOS Apple Silicon/Intel: existing signed `2.17.1` builds, requiring macOS 12 or later.

macOS source: `v2.17.1`, application commit `395572f9ff2a261cb28224754883a39d2c3c8827`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.3 -->

Windows and Linux 2.17.3 introduce monthly usage budgets for teams and projects. macOS downloads remain the existing signed 2.17.1 builds.

### What's New

- Set monthly token and estimated API cost budgets for all teams, individual teams, or projects.
- Choose custom budget thresholds for notifications.
- Explore model breakdowns and activity calendars in the updated Usage dashboard.

Cost figures are estimates, not provider invoices.

### Fixes

- Keep task Changes available after app restarts, including renamed files and interrupted recovery.
- Retry failed update downloads or use manual download guidance when an update cannot finish.
- Stop provider cards getting stuck loading and ignore stale Claude CLI settings that blocked sign-in.
- Keep Linux maximize and restore controls aligned with the actual window state.
- Install the Arch Linux package without requiring the obsolete http-parser dependency.
- Include security updates for bundled dependencies.

### Downloads

| Platform            | Version | Download                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64         | 2.17.3  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/Agent.Teams.AI.Setup.2.17.3.exe)                                                                                                                                                                                                                                                                                                                                              |
| Windows ARM64       | 2.17.3  | [Installer](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/Agent.Teams.AI.Setup.2.17.3-arm64.exe)                                                                                                                                                                                                                                                                                                                                        |
| Linux x64           | 2.17.3  | [AppImage](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/Agent.Teams.AI-2.17.3.AppImage), [DEB](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/agent-teams-ai_2.17.3_amd64.deb), [RPM](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/agent-teams-ai-2.17.3.x86_64.rpm), [Arch Linux](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.3/agent-teams-ai-2.17.3.pacman) |
| macOS Apple Silicon | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-arm64.dmg)                                                                                                                                                                                                                                                                                                                                                    |
| macOS Intel         | 2.17.1  | [DMG](https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-x64.dmg)                                                                                                                                                                                                                                                                                                                                                      |

macOS downloads require macOS 12 or later. The What's New and Fixes sections apply to Windows and Linux 2.17.3.

Windows installers may trigger SmartScreen - click "More info" then "Run anyway".

Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.

<!-- RELEASE_BODY_END v2.17.3 -->

## v2.17.2 (2026-10-01)

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.104`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.2 -->

Claude models can start without outdated client-version errors, and provider checks finish instead of leaving the dashboard loading indefinitely.

### Fixes

- Ignore stale Claude CLI settings that broke sign-in and team creation.
- Keep task Changes available after relaunch, including Codex edits, renamed files, and interrupted recovery.
- Stop provider cards from returning to loading after checks finish.
- Keep maximize controls in sync with the actual window state.
- Include security updates for bundled dependencies.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/Agent.Teams.AI-2.17.2-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/Agent.Teams.AI-2.17.2-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
  <br />
  <sub>Requires macOS 13 or later.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/Agent.Teams.AI.Setup.2.17.2.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/Agent.Teams.AI.Setup.2.17.2-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/Agent.Teams.AI-2.17.2.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/agent-teams-ai_2.17.2_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/agent-teams-ai-2.17.2.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.2/agent-teams-ai-2.17.2.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.17.2 -->

## v2.17.1 (2026-09-28)

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.103`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.1 -->

OpenCode users can keep choosing models when optional Cursor tools are unavailable.

### Improvements

- Find Cursor sixth among dashboard provider options, after GitHub Copilot, SuperGrok, Z.AI, Kimi, and Kiro.
- See new task times relative in the sidebar, with exact dates on hover.

### Bug Fixes

- Open Provider Settings and select non-Cursor models without installing Cursor CLI.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI.Setup.2.17.1.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI.Setup.2.17.1-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/Agent.Teams.AI-2.17.1.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/agent-teams-ai_2.17.1_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/agent-teams-ai-2.17.1.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.1/agent-teams-ai-2.17.1.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.17.1 -->

## Published: v2.17.0 (2026-09-28)

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.102`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.17.0 -->

OpenCode setup errors now explain what to do next. Messages keeps drafts when switching chats and sender avatars visible while scrolling.

### What's New

- See which model OpenCode will use when Default is selected.
- Keep unavailable OpenCode models selected and see why they cannot launch.
- See who receives your messages and open teammate chats full screen.
- Create missing project folders from the Create Team dialog.
- Update OpenCode from the dashboard, with installed and available versions shown together.

### Fixes

- Show when an OpenCode model needs sign-in, a paid plan, or a newer OpenCode version.
- Load OpenCode models even when local model checks are slow or interrupted.
- Keep OpenCode teammates connected after relaunch and recover stalled work.
- Preserve chat drafts and pending sends; sending no longer shifts the message input.
- Keep one sender avatar visible while scrolling consecutive messages.
- Keep passwords and API keys out of launch diagnostics.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/Agent.Teams.AI-2.17.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/Agent.Teams.AI-2.17.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/Agent.Teams.AI.Setup.2.17.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/Agent.Teams.AI.Setup.2.17.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/Agent.Teams.AI-2.17.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/agent-teams-ai_2.17.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/agent-teams-ai-2.17.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.17.0/agent-teams-ai-2.17.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.17.0 -->

## Draft: v2.15.0 (2026-09-19)

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.99`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.15.0 -->

Recover stalled teammate work from the team page, chat 1:1 in Messages, use extra local catalog models, and keep Cursor CLI detection honest.

### What's New

- Continue stalled agent work from the team page instead of leaving it hanging.
- Chat with teammates in WhatsApp-style Messages, including 1:1 threads.
- Use extra local catalog models from Provider Settings and when launching a team.
- Test local Ollama models from Provider Settings without picking a project.
- See full model names in teammate tooltips.

### Fixes

- Keep Ollama, LM Studio, llama.cpp, and experimental local models visible after refresh and mixed relaunch.
- Show why SuperGrok or other OpenCode models failed to load, and keep Test results after search.
- Stop Provider Settings from saying Cursor CLI is missing when cursor-agent is installed.
- Block local OpenCode teammates that cannot actually call tools.
- Stop leftover remaining work from resuming after you stop a mixed Claude, Codex, or OpenCode team.
- Start without restoring backups for healthy teams, and stop recovered comments from replaying as toasts.
- Show lead thoughts as lead, even when a teammate has a Team Lead role.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/Agent.Teams.AI-2.15.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/Agent.Teams.AI-2.15.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/Agent.Teams.AI.Setup.2.15.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/Agent.Teams.AI.Setup.2.15.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/Agent.Teams.AI-2.15.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/agent-teams-ai_2.15.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/agent-teams-ai-2.15.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.15.0/agent-teams-ai-2.15.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.15.0 -->

## Unpublished draft: v2.14.4 (2026-09-11)

Superseded by v2.15.0. Do not publish this catalog-only draft.

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.95`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.14.4 -->

Keeps local OpenCode models such as Ollama visible after a catalog refresh, and lets you test them from Provider Settings.

### Fixes

- Keep Ollama, LM Studio, and llama.cpp models visible after refresh.
- Show configured local providers as ready instead of asking to connect.
- Keep available local OpenCode sources in the dashboard catalog.
- Select a project in Provider Settings, then test local Ollama models.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/Agent.Teams.AI-2.14.4-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/Agent.Teams.AI-2.14.4-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/Agent.Teams.AI.Setup.2.14.4.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/Agent.Teams.AI.Setup.2.14.4-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/Agent.Teams.AI-2.14.4.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/agent-teams-ai_2.14.4_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/agent-teams-ai-2.14.4.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.4/agent-teams-ai-2.14.4.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.14.4 -->

## Unpublished draft: v2.14.3 (2026-09-11)

Superseded by v2.14.4. Do not publish this catalog-only draft.

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.95`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.14.3 -->

Keeps local OpenCode models such as Ollama visible after a catalog refresh, and shows them as ready instead of missing.

### Fixes

- Keep Ollama, LM Studio, and llama.cpp models visible after refresh.
- Show configured local providers as ready instead of asking to connect.
- Keep available local OpenCode sources in the dashboard catalog.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/Agent.Teams.AI-2.14.3-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/Agent.Teams.AI-2.14.3-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/Agent.Teams.AI.Setup.2.14.3.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/Agent.Teams.AI.Setup.2.14.3-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/Agent.Teams.AI-2.14.3.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/agent-teams-ai_2.14.3_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/agent-teams-ai-2.14.3.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.3/agent-teams-ai-2.14.3.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.14.3 -->

## Published: v2.14.2 (2026-09-11)

GitHub release: [v2.14.2](https://github.com/777genius/agent-teams-ai/releases/tag/v2.14.2).

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.95`.
- Terminal Platform runtime: `v0.3.3`.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.14.2 -->

Fixes OpenCode startup, stop, and catalog errors, and keeps teammate models after relaunch.

### What's New

- Copy OpenCode version and catalog failure details from the dashboard.
- Open a project from an empty dashboard instead of being stuck on that screen.

### Fixes

- Restart stopped OpenCode teams without losing the selected models.
- Clean up failed OpenCode Windows startups without a manual reset.
- Keep teammate models after relaunch.
- Stop old task comments from replaying when the app starts.
- Keep Claude auth modes available in settings.
- Patch high-severity editor and document dependencies.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/Agent.Teams.AI-2.14.2-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/Agent.Teams.AI-2.14.2-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/Agent.Teams.AI.Setup.2.14.2.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/Agent.Teams.AI.Setup.2.14.2-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/Agent.Teams.AI-2.14.2.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/agent-teams-ai_2.14.2_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/agent-teams-ai-2.14.2.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.2/agent-teams-ai-2.14.2.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.14.2 -->

## Published: v2.14.1 (2026-09-08)

GitHub release: [v2.14.1](https://github.com/777genius/agent-teams-ai/releases/tag/v2.14.1).

Target branch: `main`, including Cursor integration and the merged team Stop and recovery fixes.

Runtime gate:

- Agent Teams runtime: `v0.0.87`, all five platform builds and exact-commit CI passed; pinned archive digests verified.
- Terminal Platform runtime: `v0.3.3`.

Owner approved publication of v2.14.1 after the fresh draft passes the required release checks. Supersedes the v2.14.0 draft with the latest frontend fixes; historical tags are retained.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.14.1 -->

Fixes startup and recovery for existing Cursor, GLM (Z.AI), and SuperGrok integrations, with safer team stopping and individual teammate retries.

### Improvements

- Retry a failed OpenCode teammate individually without restarting the whole team.

### Fixes

- Fix startup and recovery failures in mixed teams using Cursor, GLM (Z.AI), and SuperGrok.
- Keep Cursor profiles connected to the correct account.
- Stop active Cursor shell commands when stopping their team.
- Prevent repeat message delivery after Stop and avoid interrupting other teams sharing an OpenCode server.
- Keep GPT-6 Astra visible in model selection after a temporary Codex catalog refresh failure.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/Agent.Teams.AI-2.14.1-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/Agent.Teams.AI-2.14.1-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/Agent.Teams.AI.Setup.2.14.1.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/Agent.Teams.AI.Setup.2.14.1-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/Agent.Teams.AI-2.14.1.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/agent-teams-ai_2.14.1_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/agent-teams-ai-2.14.1.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.14.1/agent-teams-ai-2.14.1.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.14.1 -->

## Released: v2.13.2 (2026-09-07)

GitHub release: [v2.13.2](https://github.com/777genius/agent-teams-ai/releases/tag/v2.13.2).

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.84`.
- Terminal Platform runtime: `v0.3.3`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.13.2 -->

This update fixes OpenCode startup checks and makes provider sign-in failures easier to identify.

### Fixes

- Stop valid OpenCode settings managed by the app from incorrectly blocking model checks.
- Show the provider's sign-in error when it rejects access with a 401 or 403 response.
- Reuse newly started OpenCode servers without incorrectly reporting that their settings have changed.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/Agent.Teams.AI-2.13.2-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/Agent.Teams.AI-2.13.2-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/Agent.Teams.AI.Setup.2.13.2.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/Agent.Teams.AI.Setup.2.13.2-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/Agent.Teams.AI-2.13.2.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/agent-teams-ai_2.13.2_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/agent-teams-ai-2.13.2.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.2/agent-teams-ai-2.13.2.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.13.2 -->

## Published: v2.13.1 (2026-09-07)

GitHub release: [v2.13.1](https://github.com/777genius/agent-teams-ai/releases/tag/v2.13.1).

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.83`.
- Terminal Platform runtime: `v0.3.3`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.13.1 -->

Fixes team launches for Z.AI Coding Plan models. On 2.13.0 their model check always failed, which blocked every team that included an OpenCode member.

### Fixes

- Start teams that use Z.AI Coding Plan models such as GLM again.
- Start mixed teams that combine a Z.AI member with Anthropic or Codex members.
- Report the provider's own sign-in errors instead of a generic startup failure.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/Agent.Teams.AI-2.13.1-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/Agent.Teams.AI-2.13.1-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/Agent.Teams.AI.Setup.2.13.1.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/Agent.Teams.AI.Setup.2.13.1-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/Agent.Teams.AI-2.13.1.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/agent-teams-ai_2.13.1_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/agent-teams-ai-2.13.1.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.1/agent-teams-ai-2.13.1.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.13.1 -->

## Published: v2.13.0 (2026-09-07)

GitHub release: [v2.13.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.13.0).

Target branch: `main`.

Runtime gate:

- Agent Teams runtime: `v0.0.82`.
- Terminal Platform runtime: `v0.3.3`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.13.0 -->

This update makes mixed-provider teams easier to set up and manage, with clearer model checks and fixes for startup, task delivery, and duplicate messages.

### What's New

- Change teammate settings and supported lead models without restarting the whole team.
- Read product news in the app and dismiss announcements you have already seen.
- Preview task attachments directly on the board.
- Stop teams from either the team list or the team details page.

### Improvements

- Find newly available models, including GPT-6 Astra, listed first and marked NEW.
- Browse models from all connected OpenCode providers, not just its built-in free models.
- See checks for each selected model before launch, with the option to skip optional checks.
- Reuse existing Git worktrees without losing local changes or resetting branches.

### Bug Fixes

- Fix Codex sign-in and mixed-team startup failures, and keep Codex updates downloading on slow connections.
- Fix OpenCode teams getting stuck after a failed stop and needing manual data cleanup to launch again.
- Deliver assignments during team startup and run new instructions when teams restart.
- Prevent duplicate tasks and messages, and stop leads from repeating work they delegated.
- Avoid repeating first-launch trust warnings for projects already trusted by Anthropic or Codex.
- Stop OpenCode from flashing console windows on Windows.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/Agent.Teams.AI-2.13.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/Agent.Teams.AI-2.13.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/Agent.Teams.AI.Setup.2.13.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/Agent.Teams.AI.Setup.2.13.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/Agent.Teams.AI-2.13.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/agent-teams-ai_2.13.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/agent-teams-ai-2.13.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.13.0/agent-teams-ai-2.13.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.13.0 -->

## Published: v2.12.0 (2026-08-01)

GitHub release: [v2.12.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.12.0).

Target branch: `dev`.

Runtime gate:

- Agent Teams runtime: `v0.0.74`.
- Terminal Platform runtime: `v0.3.3`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.12.0 -->

Use self-hosted OpenAI-compatible models with team members.

### What's New

- Added guided setup for models on this computer, your network, or a remote HTTPS server.
- Remote endpoints can use API keys.
- Configured models can be available in one project or all projects.
- Added a project trust notice before the first team launch.
- Added video attachments for MiniMax-M3 models through OpenCode.
- Added a native Windows ARM64 installer.

### Fixes

- Ollama models discovered by the app can now be selected for team members.
- Local model choices no longer disappear during refresh or team launch.
- Messages sent during team startup now wait until teammates finish joining.
- Interrupted team launches, restarts, and deletions no longer restore stale state.
- Fixed packaged builds failing to find the bundled agent runtime, including on Windows.
- Updated dependencies with disclosed security vulnerabilities.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/Agent.Teams.AI-2.12.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/Agent.Teams.AI-2.12.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/Agent.Teams.AI.Setup.2.12.0.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/Agent.Teams.AI.Setup.2.12.0-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/Agent.Teams.AI-2.12.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/agent-teams-ai_2.12.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/agent-teams-ai-2.12.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.12.0/agent-teams-ai-2.12.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.12.0 -->

## Published: v2.11.0 (2026-07-21)

GitHub release: [v2.11.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.11.0).

Target branch: `dev`.

Runtime gate:

- Agent Teams runtime: `v0.0.71`.
- Terminal Platform runtime: `v0.3.2`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.11.0 -->

This release focuses on fixes and stability.

### Fixes and Stability

- Fixed image attachments for Kimi, MiniMax, GLM, Grok, GitHub Copilot, and MiMo models.
- Fixed team launches continuing after provider checks fail.
- Fixed Anthropic models being blocked when live model discovery temporarily falls back.
- Fixed slow Codex startup affecting account status, model lists, and recent projects.
- Fixed malformed tool output and provider errors breaking or obscuring chat messages.
- Kept the current model list visible while providers refresh.
- Made large pull request reviews less likely to time out.
- Prevented delayed or duplicate follow-up messages during teammate recovery.
- Fixed runtime setup on fresh installations.

### Other Changes

- Added reasoning effort selection for supported OpenCode models.
- Added configurable reviews for draft pull requests, including conflicted drafts.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/Agent.Teams.AI-2.11.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/Agent.Teams.AI-2.11.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/Agent.Teams.AI.Setup.2.11.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/Agent.Teams.AI-2.11.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/agent-teams-ai_2.11.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/agent-teams-ai-2.11.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.11.0/agent-teams-ai-2.11.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.11.0 -->

## Published: v2.10.0 (2026-07-20)

GitHub release: [v2.10.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.10.0).

Target branch: `dev`.

Runtime gate:

- Agent Teams runtime: `v0.0.70`.
- Terminal Platform runtime: `v0.3.2`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.10.0 -->

Improved local model setup, team launches, Changes recovery, and provider error messages.

### What's New

- Added project-specific local model lists with independent refresh.
- Added model compatibility checks before team launch.
- Added quick setup for OpenRouter and Vercel AI Gateway.
- Added GPT-5.6 Sol, Terra, and Luna support, plus Kiro setup and usage tracking.

### Improvements

- Improved Ollama detection and OpenCode model refresh.
- Kept healthy teammates running when another teammate fails.
- Preserved Changes decisions and undo/redo after crashes or reloads.
- Improved the team graph, recent project navigation, and working directory selection.
- Added safer local diagnostics and clearer Cursor and provider errors.

### Bug Fixes

- Fixed outdated OpenCode and Codex model choices reaching team launch.
- Fixed false "team name already taken" errors.
- Fixed failed Codex turns ending without an explanation.
- Fixed Changes recovery when actions are interrupted or run at the same time.
- Fixed terminal completion status and Windows project paths with non-ASCII characters.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/Agent.Teams.AI-2.10.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/Agent.Teams.AI-2.10.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/Agent.Teams.AI.Setup.2.10.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/Agent.Teams.AI-2.10.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/agent-teams-ai_2.10.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/agent-teams-ai-2.10.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.10.0/agent-teams-ai-2.10.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.10.0 -->

## Published: v2.9.0 (2026-07-19)

GitHub release: [v2.9.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.9.0).

Target branch: `dev`.

Runtime gate:

- Agent Teams runtime: `v0.0.68`.
- Terminal Platform runtime: `v0.3.2`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.9.0 -->

Redesigned the team page and related workflows, added simple setup for local models, improved Cursor-style control over code changes, and fixed issues in agent setup, launch, and recovery.

<img width="2624" height="1652" alt="image" src="https://github.com/user-attachments/assets/b23a09f3-0f08-446f-824d-5623ff111574" />

<img width="853" height="684" alt="image" src="https://github.com/user-attachments/assets/f8aff8c8-88bd-4490-a856-03f6d380adda" />

<img width="1592" height="1110" alt="image" src="https://github.com/user-attachments/assets/00ad2f7b-5f42-4dbc-a0e0-d01401791dee" />

### What's New

- Review code changes hunk by hunk with Cursor-style accept/reject controls, undo and redo that survives app restarts, and checkpoint previews.
- Connect local OpenAI-compatible models through guided setup and make them available to one project or all projects.
- Navigate large teams through a new organization overview with hierarchy controls, zoom, and a minimap.
- Run teams with up to 30 teammates.

### Improvements

- Made the team page, Kanban board, roster, task changes, loading screens, and message composer cleaner and more consistent.
- Made provider and model setup clearer, including connection status and model availability.
- Improved agent startup and recovery so healthy OpenCode teammates stay available during updates and failed sessions recover more reliably.
- Separated message delivery progress from messages waiting for a reply.
- Made new messages and live task updates easier to notice, and added notifications when users assign new work to a team.

### Bug Fixes

- Fixed cases where deleted agents could rejoin or single-team projects were grouped incorrectly.
- Fixed interrupted or retried review actions damaging undo history, including changes involving renamed and deleted files.
- Fixed Anthropic connection selection after a teammate restart and Bedrock region detection from the active AWS profile.
- Fixed OpenCode startup on Windows and improved Kiro CLI installation and sign-in checks.
- Fixed updater state, rate-limit refresh feedback, graph fitting, and terminal sheet dragging.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/Agent.Teams.AI-2.9.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/Agent.Teams.AI-2.9.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/Agent.Teams.AI.Setup.2.9.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Use Administrator mode only if the app reports a Windows permission problem during OpenCode setup.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/Agent.Teams.AI-2.9.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/agent-teams-ai_2.9.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/agent-teams-ai-2.9.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.9.0/agent-teams-ai-2.9.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.9.0 -->

## Published: v2.8.0 (2026-07-13)

GitHub release: [v2.8.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.8.0).

Target branch: `dev`.

Runtime gate:

- Agent Teams runtime: `v0.0.65`.
- Terminal Platform runtime: `v0.3.2`.

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.8.0 -->

Use more of the AI subscriptions you already pay for in the same Agent Team. Guided setup connects supported plans, lets you choose a provider and model for each teammate, and keeps the whole flow in one place. This release also adds safe team-folder import, newer Codex models, and fuller usage and cost reporting.

### What's New

- Connect SuperGrok, GitHub Copilot, Cursor, Amazon Q Developer / Kiro, Z.AI Coding Plan, MiniMax Token Plan, Kimi Code Membership, and Xiaomi MiMo Token Plan through guided setup in the dashboard and Provider Settings.
- Browse models by connected provider and assign them to individual teammates, including models from the larger OpenCode catalog.
- Import an existing team folder, preview the detected members, skills, and project path, and create a draft team before launching it.
- Discover GPT-5.6 Sol, Terra, and Luna in Codex, with Max and Ultra reasoning effort where supported.
- Include OpenCode token usage and refreshed model pricing in the shared Usage dashboard and budget breakdowns.
- Configure and validate context and output limits for local OpenCode models without changing the user's OpenCode project settings.

### Improvements

- Make Provider Settings easier to understand with clearer Claude, Codex, and OpenCode tabs, immediate setup progress, guided browser and device-code sign-in, key validation, and clearer verification results.
- Load provider cards and connection counts sooner, then cache, paginate, and virtualize large model catalogs for faster search and stable scrolling.
- Guide installation or updates for the OpenCode runtime and the Cursor Agent or Kiro CLI components required by their provider flows.
- Let connected providers renew or replace managed credentials without deleting the working credential first, and detect Xiaomi MiMo regions automatically from the plan's dedicated Base URL.
- Keep mixed OpenCode teammates isolated by model, improve readiness checks, and apply model context limits consistently.
- Update the terminal runtime and make command history render more reliably.
- Preserve task references, attachment paths, and work-sync timeouts in MCP actions, plus advanced team settings sent through HTTP.

### Bug Fixes

- Fix SuperGrok device authorization getting stuck after browser approval, and refresh its managed session before team launch when needed.
- Fix stale provider cards and connection counts after connecting or reconnecting, stop plans from appearing connected without usable credentials, and close setup races around OAuth, cancellation, credential writes, and model verification.
- Prevent simultaneous team messages from overwriting one another, keep other inboxes readable when one history is damaged, and reject unsafe member paths.
- Fix project matching when path casing differs while keeping distinct case-sensitive paths separate on macOS and Linux.
- Reject malformed or unsafe team-folder imports and prevent competing imports or storage writes from overwriting each other.
- Fix unavailable Codex models and stale teammate effort values in team configuration, show a clear fallback notice when the live catalog is unavailable, and offer an in-app runtime update when one is available.
- Stop cancelled setup and CLI operations from leaving child processes running in the background.
- Prevent the startup configuration request from running before its desktop handler is ready.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/Agent.Teams.AI-2.8.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/Agent.Teams.AI-2.8.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/Agent.Teams.AI.Setup.2.8.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/Agent.Teams.AI-2.8.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/agent-teams-ai_2.8.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/agent-teams-ai-2.8.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.8.0/agent-teams-ai-2.8.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.8.0 -->

## Published: v2.5.1 (2026-06-21)

GitHub release: [v2.5.1](https://github.com/777genius/agent-teams-ai/releases/tag/v2.5.1).

Target branch: `dev`.

Draft build commit: `9cddb727de5470074ffe07dd3f528f31c4b8edf2`.

User-facing code range: `v2.5.0..9e1edc66944ef69d148ec9b3f55b377deac2e68a`, plus release metadata in `9cddb727de5470074ffe07dd3f528f31c4b8edf2`.

Runtime gate:

- Agent Teams runtime: `v0.0.54`; `777genius/agent_teams_orchestrator@main` currently matches `v0.0.54`.
- Terminal Platform runtime: `v0.2.0`; this is the latest published `777genius/terminal-platform` release. The newer `terminal-platform@main` commit is unreleased and is not bundled in this patch release.

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.5.1 -->

Reduces memory growth in long-running teams and large projects. Fixes OOM risks in transcript/project matching, duplicate runtime probes, and unbounded runtime/provisioning diagnostic buffers.

### What's New

- Lower memory overhead for long-running teams and large project scans.

### Improvements

- Keep transcript/project matching metadata compact after large scans finish.
- Keep runtime health checks single-flight during rapid refreshes and timeouts.
- Cap retained runtime, provisioning, provider, MCP probe, and timeout output.
- Improve launch reliability on low-memory machines.
- Reduce repeated work-sync nudges that do not add new information.

### Bug Fixes

- Fix OOM risk from transcript affinity metadata retaining full normalized JSONL message text.
- Fix duplicate runtime snapshot probes during cache invalidation and timeout storms.
- Fix low-heap team launch crashes and unbounded stdout/stderr carry buffers.
- Fix Enter submitting text during IME composition.
- Fix draft launch roster updates before launch.
- Update vulnerable dependencies from the post-v2.5.0 security audit.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/Agent.Teams.AI-2.5.1-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/Agent.Teams.AI-2.5.1-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/Agent.Teams.AI.Setup.2.5.1.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub><strong>Windows required:</strong> launch Agent Teams AI as Administrator, especially when using OpenCode runtimes.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/Agent.Teams.AI-2.5.1.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/agent-teams-ai_2.5.1_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/agent-teams-ai-2.5.1.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.1/agent-teams-ai-2.5.1.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.5.1 -->

## Published: v2.5.0 (2026-06-15)

GitHub release: [v2.5.0](https://github.com/777genius/agent-teams-ai/releases/tag/v2.5.0).

Release body source for GitHub release:

<!-- RELEASE_BODY_START v2.5.0 -->

Built-in terminal for command and graph screens.

<img width="762" height="338" alt="image" src="https://github.com/user-attachments/assets/c8aa4e93-1223-4caa-b3be-cf22852f1c10" />

### What's New

- Bottom-sheet terminal in command and graph views.
- Multi-tab shells: rename, reorder, close, switch, restore history, and prewarmed new tabs.
- Command history blocks show cwd, git branch, duration, stdout/stderr, and error state.
- Settings tab controls theme, font size, opacity, background color/image, image fit, blur, and line wrapping.
- Right-click command block actions copy the whole block, command, or output.

### Improvements

- Fresh clones auto-download the Terminal Platform runtime; `CLAUDE_TERMINAL_PLATFORM_ROOT` remains available for local runtime development.
- Run is shown only with non-empty input; Ctrl+C is shown only after terminal history exists.

### Bug Fixes

- Prevented shell-startup input from becoming stray text or duplicate pending command entries.
- Restored visible command input in blank/initial terminal states and fixed history context menus.
- Fixed tab click, close, reorder, hover close, and left-tab fallback after close.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/Agent.Teams.AI-2.5.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/Agent.Teams.AI-2.5.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/Agent.Teams.AI.Setup.2.5.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub><strong>Windows required:</strong> launch Agent Teams AI as Administrator, especially when using OpenCode runtimes.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/Agent.Teams.AI-2.5.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/agent-teams-ai_2.5.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/agent-teams-ai-2.5.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.5.0/agent-teams-ai-2.5.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.5.0 -->

## Draft: v2.4.0 (2026-06-09)

Target commit: `ad5a2dc5808eeddde30ab17eecf3afbb32b24214` (`origin/dev`).

Draft body source for GitHub release:

<!-- RELEASE_BODY_START v2.4.0 -->

Minor release focused on more capable team runtime workflows, better Agent Graph controls, faster team screens, and stronger recovery for OpenCode, Codex, and member work sync. It also refreshes onboarding docs, screenshots, and Simplified Chinese localization.

### What's New

- feat: Copy a reusable team configuration from an existing team setup.
- feat: Add Agent Graph space effects controls and owner column backdrops for clearer team visualization.
- feat: Add Codex custom provider profiles and keep live OpenCode model choices authoritative.
- feat: Add Opus 4.8 to the model catalog and runtime profile.
- feat: Support OpenCode worktree root lanes and runtime-backed OpenCode lead sessions.

### Improvements

- improve: Show a team loading skeleton while team details are still loading.
- improve: Reduce team page telemetry, message rendering, transcript scanning, task presence, and runtime watcher overhead.
- improve: Surface runtime launch stages and overlay runtime liveness in team status responses.
- improve: Clean stale direct-process runtime metadata and add targeted runtime PID liveness checks.
- improve: Refresh landing page screenshots, beginner workflow guides, mobile landing layout, and Simplified Chinese localization.

### Bug Fixes

- fix: Preserve team project filter selection and scope workspace trust preflight checks by provider.
- fix: Harden member work-sync nudges, stale report token recovery, provider metadata merging, and recovery delivery.
- fix: Improve OpenCode runtime recovery, message delivery, managed profile diagnostics, and Windows junction fallback handling.
- fix: Repair runtime snapshot caching, RSS sampling, bootstrap timestamp handling, and Codex bootstrap reconciliation.
- fix: Allow quoted Windows shell metacharacters and harden command/path handling.
- fix: Deduplicate runtime watcher/model badges and guard Radix ref cleanup loops.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/Agent.Teams.AI-2.4.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/Agent.Teams.AI-2.4.0-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/Agent.Teams.AI.Setup.2.4.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub><strong>Windows required:</strong> launch Agent Teams AI as Administrator, especially when using OpenCode runtimes.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/Agent.Teams.AI-2.4.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/agent-teams-ai_2.4.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/agent-teams-ai-2.4.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v2.4.0/agent-teams-ai-2.4.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
<!-- RELEASE_BODY_END v2.4.0 -->

## Published: v2.3.1 (2026-06-01)

Patch release focused on more reliable team recovery, cleaner provider/model loading, and task dependency handling. GitHub release: [v2.3.1](https://github.com/777genius/agent-teams-ai/releases/tag/v2.3.1).

## Published: v2.1.2 (2026-05-23)

Performance and reliability release: faster startup, deferred provider/runtime hydration, resilient file watching under watcher limits, safer context switching, better team launch diagnostics, and packaged app entry/runtime fixes. GitHub release: [v2.1.2](https://github.com/777genius/agent-teams-ai/releases/tag/v2.1.2).

## Published: v1.2.0 (2026-03-31)

Agent Graph, per-team tool approval, interactive AskUserQuestion, task comment notifications, cross-team ghost nodes. Major graph improvements: force-directed visualization with kanban task layout, fullscreen/tab mode, animated particles, member hexagons with avatars, popover actions. Permission system overhaul with proper Write/Edit/NotebookEdit seeding and MCP tool catalog integration. Full list: [CHANGELOG.md](./CHANGELOG.md).

## Published: v1.1.0 (2026-03-26)

Minor release: React 19 + Electron 40 migration, start-task-by-user, auth troubleshooting guide, syntax highlighting for R/Ruby/PHP/SQL, search performance improvements, cost tracking accuracy, WSL/Windows path fixes. Full list: [CHANGELOG.md](./CHANGELOG.md).

## Published: v1.0.0 (2026-03-23)

Initial release: Agent Teams with reliable CLI detection in packaged builds (shell PATH/HOME, `CLAUDE_CONFIG_DIR`, auth output parsing), IPC status cache handling, concurrent binary resolution, capped NDJSON diagnostics. Full list: [CHANGELOG.md](./CHANGELOG.md).

After CI uploads artifacts, optional notes update:

```bash
gh release edit v1.0.0 --repo 777genius/agent-teams-ai --notes "$(cat <<'EOF'
## Agent Teams v1.0.0

First stable build: CLI/auth reliability in packaged apps, IPC hardening, and platform packaging.

### What's New
- Setting to auto-expand AI response groups in transcripts (`general.autoExpandAIGroups`).

### Improvements
- CLI status uses interactive shell environment and merged PATH so packaged builds match terminal behavior.
- Stricter IPC validation and clearer notification/update contracts.

### Bug Fixes
- Fix false "not logged in" when the CLI is authenticated in the shell.
- Clear stale CLI status cache when status refresh fails.
- Windows path edge cases in tooling and tests.

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/Agent.Teams.AI-1.0.0-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/Agent.Teams.AI-1.0.0.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/Agent.Teams.AI.Setup.1.0.0.exe">
    <img src="https://img.shields.io/badge/Windows-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/Agent.Teams.AI-1.0.0.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/claude-agent-teams-ui_1.0.0_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/claude-agent-teams-ui-1.0.0.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v1.0.0/claude-agent-teams-ui-1.0.0.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
EOF
)"
```

## Versioning (SemVer)

Format: `MAJOR.MINOR.PATCH`

| Bump  | When                                                                  | Example        |
| ----- | --------------------------------------------------------------------- | -------------- |
| MAJOR | Breaking changes, major UI overhaul, incompatible data format changes | 1.0.0 -> 2.0.0 |
| MINOR | New features, new panels/views, new integrations                      | 1.0.0 -> 1.1.0 |
| PATCH | Bug fixes, performance improvements, small UI tweaks                  | 1.0.0 -> 1.0.1 |

## Release Process

### Critical stable-release invariant

> [!CAUTION]
> A draft becoming public is not enough to complete a stable release. The supported full publication path is a successful `release.yml` run for the exact
> release tag with `publish_release=true`. A carried Mac release instead requires
> `publish-carried-release.yml` at the immutable reviewed tooling commit with
> `publish_release=true` and all native readiness evidence verified. Publishing through GitHub's
> **Publish release** button or `gh release edit --draft=false` skips the updater
> feed job. Existing installations then receive no update event, dialog, or
> banner.

A stable release is complete only when all of these are true:

- The final supported publication run used `publish_release=true`: `release.yml` for full releases or `publish-carried-release.yml` for a reviewed carried Mac release.
- Its publication job succeeded: `promote-existing-draft` for full draft reuse, `upload-stable-links` for a full rebuild, or `publish-reviewed-carry` for a carried Mac release.
- The release is public, non-prerelease, and selected as GitHub's latest release.
- The release assets contain `latest.yml`, `latest-linux.yml`, and `latest-mac.yml`.
- All three `/releases/latest/download/latest*.yml` URLs return successfully.

If any condition is false, treat the release as incomplete: do not announce it,
do not report it as shipped, and use the recovery procedure in step 5.

Two automated guards enforce this invariant:

- The final `release.yml` job runs `scripts/ci/verify-published-updater-release.sh`
  after publication and returns an incomplete release to draft.
- `.github/workflows/release-publication-guard.yml` listens for manual
  `release.published` events and returns a directly published incomplete stable
  release to draft. This closes the GitHub UI and direct `gh release edit` path.

### Test Releases And Auto-Update Safety

Packaged apps check GitHub releases through `electron-updater` shortly after startup and then periodically. A normal public release with a higher SemVer and uploaded `latest.yml`, `latest-linux.yml`, or `latest-mac.yml` can be shown to users as an available update.

For smoke/testing releases, do not publish a normal stable release. Use at least one of these guards:

- Mark the GitHub release as `prerelease`.
- Keep the GitHub release as `draft`.
- Add one of these exact markers to the release title or notes: `[skip-updater]`, `[test-release]`, `[internal-release]`, `[no-autoupdate]`.

The app suppresses update notifications for releases with those flags or markers. A stable production release must not use those markers.

### Beta Releases For Existing Clients

Use a SemVer prerelease tag such as `v2.20.0-beta.1` for a user-facing beta.
By default a prerelease tag is published as a GitHub prerelease. When existing
stable clients must receive the beta, pass
`-f publish_prerelease_as_latest=true` to the normal `release.yml` workflow
(`publish_release=true`). That mode publishes the release as a normal
non-prerelease GitHub latest release, because existing stable clients ignore
GitHub prerelease releases. The app detects the beta from the version tag and
shows its beta badge and rollback control.

Rollback explicitly pins the updater feed to the newest stable release, so it
works whether the beta is a GitHub prerelease or GitHub latest. Before shipping
a beta on top of large storage migrations, verify that the previous stable
release can still open its data when the beta's new records are discarded. If
that compatibility is uncertain, ship the beta as a separate pre-release test
channel instead of publishing it as latest.

### 1. Prepare

Follow [Git delivery policy](GIT_DELIVERY_POLICY.md). For a release explicitly
covered by the owner's scoped exception, complete focused review and checks,
then proceed without waiting for duplicate full PR CI. This exception is not a
permanent bypass and does not change branch protection. Release builds, artifact
verification, signing/notarization, and updater validation still run normally.

```bash
# Make sure branch is clean and pushed
git status
git push origin <branch>
```

### 2. Runtime release gate

Owner policy: merge runtime-only bump PRs without waiting for CI/CD after reviewing
that the diff changes only the runtime package version or the verified frontend
`runtime.lock.json` pin, plus optional accompanying release documentation. No
runtime or frontend implementation changes may use this fast path. Use the
existing owner/admin merge permission when checks
are pending; do not change branch protection. Runtime artifact builds,
qualification, exact-draft promotion, and anonymous-download verification below
remain mandatory. This fast path does not authorize a frontend release.

Every app release must prove whether the packaged `claude-multimodel` runtime is
current. The app release workflow stages runtime assets from `runtime.lock.json`,
so an app draft can be built from fresh UI code while still bundling an old
runtime if this gate is skipped.

Check the runtime delta from this repo:

```bash
APP_VERSION=2.4.0
RUNTIME_REPO=/Users/belief/dev/projects/claude/agent_teams_orchestrator
CURRENT_RUNTIME_REF="$(node scripts/runtime-lock.mjs source-ref)"

git -C "$RUNTIME_REPO" fetch origin --tags
git -C "$RUNTIME_REPO" status --short
git -C "$RUNTIME_REPO" log --oneline "$CURRENT_RUNTIME_REF"..origin/main
```

If `git status --short` in the runtime repo is non-empty, stop and resolve that
repo first. Do not tag a runtime from a dirty worktree.

If the log is empty, keep the existing `runtime.lock.json` and continue to the
app tag step.

If the log is not empty and any commit affects packaged runtime behavior, ship a
new runtime before building the app release:

```bash
RUNTIME_VERSION=0.0.52
RUNTIME_REPO=/Users/belief/dev/projects/claude/agent_teams_orchestrator

cd "$RUNTIME_REPO"
git checkout dev
git pull --ff-only origin dev

# Bump the runtime package version to RUNTIME_VERSION.
RUNTIME_VERSION="$RUNTIME_VERSION" node -e "const fs=require('fs'); const p='package.json'; const j=JSON.parse(fs.readFileSync(p,'utf8')); j.version=process.env.RUNTIME_VERSION; fs.writeFileSync(p, JSON.stringify(j, null, 2)+'\n');"

bun test src/utils/renderOptions.test.ts src/utils/headlessInputPrompt.test.ts
git add package.json
git commit -m "chore(release): bump runtime to $RUNTIME_VERSION"
git push origin dev

# Keep the release source branches identical without rewriting history.
git checkout main
git pull --ff-only origin main
git merge --ff-only dev
git push origin main
git checkout dev

git tag "v$RUNTIME_VERSION"
git push origin "v$RUNTIME_VERSION"

gh api --paginate \
  'repos/777genius/agent_teams_orchestrator/actions/workflows/release-runtime.yml/runs?per_page=100' \
  --jq ".workflow_runs[] |
    select(.head_branch == \"v${RUNTIME_VERSION}\" or
      (.display_title | startswith(\"runtime ${RUNTIME_VERSION} -> \")) or
      (.display_title | startswith(\"runtime v${RUNTIME_VERSION} -> \"))) |
    {id, event, status, conclusion, html_url}"
```

Pushing the runtime tag automatically starts the draft build in
`release-runtime.yml`. Do not dispatch another build while that run is active:
the runs can race and replace target assets. A manual draft build is recovery
only when no tag-triggered run exists; first confirm there is no active or
successful draft build for the same tag. Inspect the complete paginated run
list above, including tag-triggered and manual runs; the latest run alone is
not enough to establish this. If a tag-triggered run already exists, retry its
failed jobs instead of creating a competing draft build.

Watch the returned run until it succeeds:

```bash
gh run watch <RUN_ID> --repo 777genius/agent_teams_orchestrator
```

After the draft build succeeds, follow the runtime repository's
`docs/release-flow.md`: verify the complete draft asset roster derived from the
generated manifest (base archives, optional V2 support archives, manifest and checksums), source,
archive checksums, and payload `VERSION`/`COMMIT_SHA`. Retain the verified draft
release ID and asset identities. With owner authorization covering this release,
promote that exact draft without rebuilding:

```bash
# Use only the exact draft ID retained by artifact verification.
gh api --method PATCH \
  "repos/777genius/agent_teams_orchestrator_binaries/releases/$VERIFIED_DRAFT_ID" \
  -F draft=false -F prerelease=false -f make_latest=false

gh workflow run release-runtime.yml \
  --repo 777genius/agent_teams_orchestrator \
  --ref "v$RUNTIME_VERSION" \
  -f source_ref="v$RUNTIME_VERSION" \
  -f runtime_version="$RUNTIME_VERSION" \
  -f publish_release=false \
  -f target_release_repo=777genius/agent_teams_orchestrator_binaries \
  -f target_release_tag="runtime-v$RUNTIME_VERSION"
```

The second workflow detects the public release, skips rebuilding, and verifies
anonymous downloads. Wait for that gate before pinning the published manifest.
Do not redispatch with `publish_release=true` to promote a verified draft: that
path rebuilds archives and replaces the draft, invalidating retained evidence.
This exact-ID promotion applies only to runtime assets; publish the app through
its updater-aware workflow in step 5.

After the binary verification run succeeds, the orchestrator's
`Promote Verified Source Releases` workflow publishes the matching source draft.
It checks the public stable binary delivery, exact source commit, checksum metadata,
and anonymous asset URLs. Source drafts whose binaries are still drafts or
prereleases stay drafts. Source publication does not rebuild binaries or update
`runtime.lock.json`; it can be retried with:

```bash
gh workflow run promote-source-releases.yml \
  --repo 777genius/agent_teams_orchestrator --ref main
```

After publication succeeds, update this repo's `runtime.lock.json`:

- `version`: the new runtime version, for example `0.0.52`
- `cliVersion`: the exact first token of the released binary's `--version` output,
  for example `2.1.251`. This can differ from the runtime release version for
  Claude compatibility; when omitted, bootstrap expects `version`.
- `sourceRef`: the matching runtime tag, for example `v0.0.52`
- `releaseRepository`: the public repository that hosts runtime assets,
  `777genius/agent_teams_orchestrator_binaries`
- `releaseTag`: the namespaced public runtime release tag, for example `runtime-v0.0.52`
- each `assets.*.file`: replace the old runtime version suffix with the new one
- `opencodeV2`: copy verbatim from the published manifest's `opencodeV2` (the runtime's
  supported OpenCode V2 range and qualified versions). The app derives V2 recognition
  and eligibility only from it.
- `opencodeV2Delivery`, when present: copy the published platform descriptors verbatim,
  including archive and manifest hashes. Do not invent descriptors for unqualified platforms.

Then verify the lock points at public stable assets. An authenticated `gh`
listing can see drafts and does not prove anonymous availability:

```bash
RUNTIME_TAG="$(node scripts/runtime-lock.mjs release-tag)"
RUNTIME_REPO="$(node scripts/runtime-lock.mjs release-repository)"

# No Authorization header: this must work for a fresh user without GitHub login.
curl --fail --silent --show-error \
  "https://api.github.com/repos/$RUNTIME_REPO/releases/tags/$RUNTIME_TAG" \
  | jq -e '.draft == false and .prerelease == false'

gh release view "$RUNTIME_TAG" \
  --repo "$RUNTIME_REPO" \
  --json assets \
  -q '.assets[].name' > /tmp/agent-teams-release-assets.txt

node scripts/runtime-lock.mjs asset-list | while read -r asset; do
  rg -qx "$asset" /tmp/agent-teams-release-assets.txt
done

node scripts/stage-runtime.mjs
```

Do not create standalone runtime releases in the frontend repository. The source tag is in the
`777genius/agent_teams_orchestrator` repository, while the downloadable release is in
public `777genius/agent_teams_orchestrator_binaries`. The frontend release workflow stages those
base archives into packaged app installers. Separately pinned V2 support archives
are downloaded by the installer when needed; they are not embedded in the app.

Local `pnpm dev` downloads the pinned runtime anonymously from the public binary repository. GitHub
CLI authentication is not required. A local runtime override remains available through
`CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH`.

### 3. Create tag and build the draft

```bash
git tag v<VERSION>
git push origin v<VERSION>
git fetch origin main
RELEASE_SOURCE_SHA="$(git rev-parse 'v<VERSION>^{commit}')"
git merge-base --is-ancestor "$RELEASE_SOURCE_SHA" origin/main
git push origin "$RELEASE_SOURCE_SHA:refs/heads/release/macos-signing"
test "$(gh api repos/777genius/agent-teams-ai/git/ref/heads/release/macos-signing --jq '.object.sha')" = "$RELEASE_SOURCE_SHA"

gh workflow run release.yml \
  --repo 777genius/agent-teams-ai \
  --ref release/macos-signing \
  -f release_tag=v<VERSION> \
  -f publish_release=false
```

Pushing the tag does not start the release workflow. `release.yml` is
`workflow_dispatch`-only, so the explicit `gh workflow run` command is required.
Fresh builds require the owner to dispatch from `release/macos-signing`, whose
SHA must match the reviewed tagged commit. Reusing already validated draft
assets runs from the release tag with `reuse_existing_draft_assets=true`, without
moving the signing branch. A historical tag cannot be reached by fast-forward
when the signing branch has already advanced.

For a necessary historical rebuild, only the owner may temporarily move the
same trusted branch. First wait for every signing run to finish and prevent new
dispatches during recovery. Confirm the old tag was independently reviewed and
is on `main`. The tag itself must also contain the current signing contract:
`macos-signing` environment, owner checks for both actor and triggering actor,
exact trusted-ref custody gate, API-only notarization pinned to team `86399583GS`,
fail-closed packaging, and signature/notarization checks for transported artifacts.
Review the files at that exact tag; ancestry or an earlier review is insufficient.

Tags predating this contract cannot be rebuilt merely by rewinding the branch.
Use already-qualified existing assets or a separately reviewed recovery contract;
never restore old secrets or allow unsigned output. Use existing owner permissions
only, without weakening branch rules. If they do not permit the operation, use
accepted assets or prepare a new reviewed patch release. For an eligible tag,
save the exact observed branch head:

```bash
set -euo pipefail
git fetch origin main
RECOVERY_SOURCE_SHA="$(git rev-parse 'v<VERSION>^{commit}')"
git merge-base --is-ancestor "$RECOVERY_SOURCE_SHA" origin/main
SAVED_SIGNING_SHA="$(gh api repos/777genius/agent-teams-ai/git/ref/heads/release/macos-signing --jq '.object.sha')"
git fetch origin refs/heads/release/macos-signing
test "$(git rev-parse FETCH_HEAD^{commit})" = "$SAVED_SIGNING_SHA"
git cat-file -e "$SAVED_SIGNING_SHA^{commit}"
git push --force-with-lease="refs/heads/release/macos-signing:$SAVED_SIGNING_SHA" origin "$RECOVERY_SOURCE_SHA:refs/heads/release/macos-signing"
test "$(gh api repos/777genius/agent-teams-ai/git/ref/heads/release/macos-signing --jq '.object.sha')" = "$RECOVERY_SOURCE_SHA"
gh workflow run release.yml --repo 777genius/agent-teams-ai --ref release/macos-signing -f release_tag=v<VERSION> -f publish_release=false
```

Set `RECOVERY_RUN_ID` to that dispatched run, verify its `headSha` equals
`RECOVERY_SOURCE_SHA`, and wait for its full completion before restoring the
saved branch head. Restore even after a failed build; failure does not qualify
its artifacts. The exact lease refuses to overwrite a concurrent branch change:

```bash
test "$(gh run view "$RECOVERY_RUN_ID" --repo 777genius/agent-teams-ai --json headSha --jq '.headSha')" = "$RECOVERY_SOURCE_SHA"
gh run watch "$RECOVERY_RUN_ID" --repo 777genius/agent-teams-ai
test "$(gh run view "$RECOVERY_RUN_ID" --repo 777genius/agent-teams-ai --json status --jq '.status')" = completed
git push --force-with-lease="refs/heads/release/macos-signing:$RECOVERY_SOURCE_SHA" origin "$SAVED_SIGNING_SHA:refs/heads/release/macos-signing"
test "$(gh api repos/777genius/agent-teams-ai/git/ref/heads/release/macos-signing --jq '.object.sha')" = "$SAVED_SIGNING_SHA"
```

The draft workflow:

- Builds the app (ubuntu)
- Packages macOS arm64 + x64 (with code signing & notarization)
- Packages Windows (NSIS installer)
- Packages Linux (AppImage, deb, rpm, pacman)
- Creates a GitHub Release with all artifacts

### 4. Update release notes

After the workflow completes, edit the release notes:

```bash
gh release edit v<VERSION> --repo 777genius/agent-teams-ai --title "v<VERSION>" --notes "$(cat <<'EOF'
<paste release notes here>
EOF
)"
```

The GitHub release title must be exactly the tag, for example `v2.15.0`. Do not use `Agent Teams v<VERSION>`, `Agent Teams AI v<VERSION>`, or any other prefix. `release.yml` already creates the draft with `--title "$TAG"`. When editing notes, pass `--title "v<VERSION>"` or omit `--title`; never replace it with a longer name.

Public release notes must follow this standard every time:

- Start with a short user-facing summary. Explain what changed and why users should care.
- Keep the GitHub release title equal to the tag (`v<VERSION>`). Do not add a duplicate `## Agent Teams v<VERSION>` heading inside the release body.
- Do not start with a template sentence like `Agent Teams AI <VERSION> is...`; start with the concrete user impact.
- Use the sections `What's New`, `Improvements`, and `Bug Fixes`; omit a section only if it would be empty.
- Keep internal-only CI, lint, dependency, and refactor work out of public notes unless it directly explains a user-visible fix.
- Do not include raw build SHA, target commit, workflow IDs, or other internal release plumbing in public notes.
- Do not mention the Agent Teams/orchestrator runtime version in public notes. Describe the user-visible runtime change instead, for example "Update bundled runtime" or "Improve native startup validation".
- For Terminal Platform updates, prefer user-facing wording such as "Update terminal runtime" unless the exact version is specifically relevant.
- Put `Downloads` as the final section, after all text notes.
- Use badge/button links in `Downloads`, not bare asset links.
- Verify actual asset names with `gh release view v<VERSION> --repo 777genius/agent-teams-ai --json assets` before writing links.
- Prefer versioned installer links for release-specific notes: `Agent.Teams.AI-<VERSION>-arm64.dmg`, `Agent.Teams.AI-<VERSION>-x64.dmg`, `Agent.Teams.AI.Setup.<VERSION>.exe`, `Agent.Teams.AI.Setup.<VERSION>-arm64.exe`, `Agent.Teams.AI-<VERSION>.AppImage`, `agent-teams-ai_<VERSION>_amd64.deb`, `agent-teams-ai-<VERSION>.x86_64.rpm`, and `agent-teams-ai-<VERSION>.pacman`.

Draft releases must be treated as review artifacts:

- There must be at most one draft release in `777genius/agent-teams-ai` at any time. Before creating a new draft, check existing drafts with `gh release list --repo 777genius/agent-teams-ai --limit 20`. If any draft already exists, stop and resolve it first by publishing it or by explicitly deleting it after a direct user command.
- Do not hand off a draft release for review while it still has generated notes, stale notes from an earlier run, or a `Full Changelog`-only body.
- Before telling the user a draft is ready, always edit the draft body with the current release notes template and then re-check it with `gh release view v<VERSION> --repo 777genius/agent-teams-ai --json name,body,assets,isDraft,isPrerelease,targetCommitish`. Confirm `name` equals `v<VERSION>`.
- Confirm the draft targets the intended commit with `targetCommitish`; do not put the raw commit SHA in the release body.
- If a draft already exists when starting or retrying a release, do not delete it automatically. Ask for explicit permission to delete, replace, or reuse it.
- Never delete a draft release just because the user said to "make a release" or "redo the release". Deleting a draft requires a separate explicit command such as "delete the draft release".

### 5. Publish a reviewed draft

The only supported draft-to-stable transition is rerunning the release workflow
for the exact same tag with `publish_release=true`:

```bash
gh workflow run release.yml \
  --repo 777genius/agent-teams-ai \
  --ref v<VERSION> \
  -f release_tag=v<VERSION> \
  -f publish_release=true \
  -f reuse_existing_draft_assets=true

gh run list \
  --repo 777genius/agent-teams-ai \
  --workflow release.yml \
  --limit 3

gh run watch <RUN_ID> --repo 777genius/agent-teams-ai
```

`reuse_existing_draft_assets=true` is the normal reviewed-draft promotion path.
It skips the repeated app build and platform packaging, but still verifies that
the draft targets the exact tag commit, checks the SHA-256 digest of every
source installer, uploads stable and compatibility aliases, generates all three
canonical updater feeds, publishes the same release, and runs the updater guard.
See [Existing Draft Promotion](release-promotion.md) for the full script
contract, dry-run procedure, safety checks, and recovery guidance.

Use `reuse_existing_draft_assets=false` only when the platform installers must
be rebuilt before publication. The full build path runs the same promotion
script after packaging succeeds.

Do not use GitHub's **Publish release** button, `gh release edit --draft=false`,
or any other direct draft-to-public action. Those paths bypass the publication job (`promote-existing-draft` or
`upload-stable-links`), which uploads the stable aliases and canonical updater
feeds before making the release public.

After the publish workflow finishes, run this required fail-fast gate. Replace
`v<VERSION>` with the exact tag that was published:

```bash
RELEASE_REPOSITORY=777genius/agent-teams-ai \
RELEASE_TAG=v<VERSION> \
  bash scripts/ci/verify-published-updater-release.sh
```

Do not rely only on the overall workflow conclusion. A draft build can succeed
with `publish_release=false` while `upload-stable-links` is skipped. The gate
must exit successfully before announcing or closing the release. It verifies
the public/latest state, updater skip markers, platform installers, feed
versions and references, and all latest download URLs.

#### Recovery: a draft was published directly or updater feeds are missing

Do not delete the public release and do not create a replacement version only
to repair its updater metadata. Rerun the workflow for the same tag with the
publication flag enabled:

```bash
gh workflow run release.yml \
  --repo 777genius/agent-teams-ai \
  --ref v<VERSION> \
  -f release_tag=v<VERSION> \
  -f publish_release=true \
  -f reuse_existing_draft_assets=true

gh run list \
  --repo 777genius/agent-teams-ai \
  --workflow release.yml \
  --limit 3

gh run watch <RUN_ID> --repo 777genius/agent-teams-ai
```

The publication guard may already have returned the incomplete release to draft.
After the publish workflow succeeds, run the full fail-fast gate above. The
incident is not fixed until that gate passes.

### 6. Required release closeout gate

Do not publish or call a release finished until this is true:

- `runtime.lock.json` points at the runtime tag intended for this app release.
- `gh release view "$(node scripts/runtime-lock.mjs release-tag)" --repo "$(node scripts/runtime-lock.mjs release-repository)" --json assets -q '.assets[].name'` includes every file from `node scripts/runtime-lock.mjs asset-list`.
- `git -C /Users/belief/dev/projects/claude/agent_teams_orchestrator log --oneline "$(node scripts/runtime-lock.mjs source-ref)"..origin/main` has been reviewed. If it is non-empty, the skipped runtime commits are explicitly known to be irrelevant to the packaged app.
- The GitHub release title (`name`) is exactly the tag, for example `v2.15.0`, not `Agent Teams v2.15.0`.
- The GitHub release body is not just auto-generated `Full Changelog`.
- The release body starts with short user-facing notes: what changed, why users care, and the most important fixes.
- The `Downloads` table from the template is present and every link points to the current `v<VERSION>` assets.
- The asset names in the notes match the assets uploaded by `release.yml`.
- For a draft handoff, `gh release view v<VERSION> --json name,body,assets,isDraft,isPrerelease,targetCommitish` confirms the title equals the tag, the release is still a draft, targets the intended commit, has current notes, and has the expected installer assets.
- For final publication, `gh release view v<VERSION> --json name,body,assets,isDraft,isPrerelease,targetCommitish` confirms the title equals the tag, the release is public, has current notes, targets the intended commit, and has the expected installer assets.
- The successful final `release.yml` run used `publish_release=true`, including a successful `promote-existing-draft` job for draft reuse or `upload-stable-links` job for a full rebuild.
- The public release assets include `latest.yml`, `latest-linux.yml`, and `latest-mac.yml`.

If a draft was published before notes were written, immediately edit the public release body with `gh release edit`; do not leave a release with only generated notes.

### 7. Download and launch a requested build

When the user explicitly asks to download or launch a release build, use the
exact versioned asset for the requested release. Do not use a stable alias or an
older file already present in `Downloads`.

For an Apple Silicon build, the required filename is:

```text
Agent.Teams.AI-<VERSION>-arm64.dmg
```

Before opening the app:

- Read the asset name and SHA-256 digest from the exact GitHub release.
- Download the versioned asset, even if another version is already mounted or
  running.
- If a file with the same name already exists locally, verify its digest. Move
  a stale or mismatched file to the Trash before downloading the replacement.
- Verify the downloaded SHA-256 digest against GitHub.
- Mount the DMG read-only and confirm the app bundle version equals the exact
  requested version.
- Verify the macOS signature and notarization before launching the app.
- Unless the user explicitly asks to run directly from the DMG, reproduce the
  normal installed-user flow: quit the currently running app, keep any existing
  `/Applications/Agent Teams AI.app` copy recoverable, install the verified app
  bundle into `/Applications`, and launch it with `open` without `-n`.
- Do not set an alternate `--user-data-dir`, temporary profile, sandbox profile,
  or release-test environment overrides, except the remote debugging port in the
  CDP check below. Confirm the launched process runs from
  `/Applications/Agent Teams AI.app` and uses the standard
  `~/Library/Application Support/agent-teams-ai` profile.
- Eject the DMG after the installed app starts successfully.

Never report that the requested build was launched based only on its filename.
The GitHub digest and bundle version must both match.

#### CDP check of a requested build

Use this only when the user asks to test the downloaded build through the Chrome
DevTools Protocol (CDP). Otherwise the standard launch above applies.

- Complete the download, digest, bundle version, signature, and notarization
  checks above first.
- Quit the app fully (Cmd+Q). `open` ignores `--args` for an app that is already
  running, so confirm that this command prints nothing:

  ```bash
  pgrep -fl "Agent Teams AI"
  ```

- Confirm the debugging port is free before launch. This command must print
  nothing:

  ```bash
  lsof -nP -iTCP:9222 -sTCP:LISTEN
  ```

- Launch the installed app with the remote debugging port and no other override:

  ```bash
  open -a "/Applications/Agent Teams AI.app" --args --remote-debugging-port=9222
  ```

- Do not add `--user-data-dir`, a temporary profile, or any other override. The
  app must use the standard `~/Library/Application Support/agent-teams-ai` profile.
- Confirm the port listens only on loopback. Electron binds the debugging port to
  `127.0.0.1` by default. Run `lsof -nP -iTCP:9222 -sTCP:LISTEN` after launch. If it
  prints nothing, quit the app and stop the check. Do not retry with `open -n` or
  the executable. If it shows any other address, quit the app and stop the check.
- Confirm the process runs from `/Applications/Agent Teams AI.app`, then connect
  over CDP to `http://127.0.0.1:9222`.
- Record each test item you create, such as a test team or message. Do not change
  existing teams or settings.
- When the check ends, remove the test data it created, quit the app, run the
  `lsof` command above again and confirm it prints nothing, then relaunch the app
  without the debugging port.
- A CDP check does not replace the digest, signature, or notarization checks, and
  it does not authorize publication.

## Release Notes Template

```markdown
<1-2 sentence summary of the release>

### What's New

- feat: <feature description>
- feat: <feature description>

### Improvements

- improve: <improvement description>

### Bug Fixes

- fix: <bug fix description>

### Downloads

<table>
<tr>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/Agent.Teams.AI-<VERSION>-arm64.dmg">
    <img src="https://img.shields.io/badge/macOS_Apple_Silicon-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Apple Silicon" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/Agent.Teams.AI-<VERSION>-x64.dmg">
    <img src="https://img.shields.io/badge/macOS_Intel-.dmg-434343?style=for-the-badge&logo=apple&logoColor=white" alt="macOS Intel" />
  </a>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/Agent.Teams.AI.Setup.<VERSION>.exe">
    <img src="https://img.shields.io/badge/Windows_x64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/Agent.Teams.AI.Setup.<VERSION>-arm64.exe">
    <img src="https://img.shields.io/badge/Windows_ARM64-Download_.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Windows ARM64" />
  </a>
  <br />
  <sub>May trigger SmartScreen - click "More info" then "Run anyway"</sub>
  <br />
  <sub>Run normally. Administrator mode may be needed only if the app reports a specific OpenCode symlink or permission error.</sub>
</td>
<td align="center">
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/Agent.Teams.AI-<VERSION>.AppImage">
    <img src="https://img.shields.io/badge/Linux-Download_.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux AppImage" />
  </a>
  <br />
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/agent-teams-ai_<VERSION>_amd64.deb">
    <img src="https://img.shields.io/badge/.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white" alt=".deb" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/agent-teams-ai-<VERSION>.x86_64.rpm">
    <img src="https://img.shields.io/badge/.rpm-294172?style=flat-square&logo=redhat&logoColor=white" alt=".rpm" />
  </a>&nbsp;
  <a href="https://github.com/777genius/agent-teams-ai/releases/download/v<VERSION>/agent-teams-ai-<VERSION>.pacman">
    <img src="https://img.shields.io/badge/.pacman-1793D1?style=flat-square&logo=archlinux&logoColor=white" alt=".pacman" />
  </a>
</td>
</tr>
</table>
```

## Changelog Guidelines

Write changelog entries from the **user's perspective**, not the developer's.

Release notes must stay short, concrete, and user-facing. Do not include internal
maintenance details unless they directly change what users can do or clearly fix
a user-visible problem.

Avoid entries about:

- CI/lint/test gates, smoke tests, or validation infrastructure.
- README/docs cleanup, roadmap checkbox changes, or release-process polish.
- Runtime artifact internals, bundled runtime version numbers, stable aliases,
  compatibility aliases, or updater plumbing.
- Refactors, dependency bumps, or workflow changes without a user-visible effect.

If a change only made future releases, tests, packaging, or developer validation
more reliable, keep it out of the public notes or fold it into one concise
user-facing line only when it explains a real fix.

**Good:**

- "Add team member activity timeline with live status tracking"
- "Fix crash when opening sessions with corrupted JSONL data"
- "Improve session list loading speed by 3x with streaming parser"

**Bad:**

- "Refactor ChunkBuilder to use new pipeline"
- "Update dependencies"
- "Fix bug in useEffect cleanup"
- "Fix CI lint gate"
- "Stabilize provider smoke tests"
- "Update README install guidance"
- "Bundled runtime remains vX.Y.Z"
- "Compatibility aliases are still included"

Group entries by type: `What's New` > `Improvements` > `Bug Fixes` > `Breaking Changes` (if any).

## File Naming Convention

electron-builder generates these artifacts per platform:

| Platform        | Versioned Name                         | Stable Name (for /latest/download) | Compatibility Alias                |
| --------------- | -------------------------------------- | ---------------------------------- | ---------------------------------- |
| macOS arm64 DMG | `Agent.Teams.AI-<VER>-arm64.dmg`       | `Agent.Teams.AI-arm64.dmg`         | `Claude-Agent-Teams-UI-arm64.dmg`  |
| macOS x64 DMG   | `Agent.Teams.AI-<VER>-x64.dmg`         | `Agent.Teams.AI-x64.dmg`           | `Claude-Agent-Teams-UI-x64.dmg`    |
| macOS arm64 ZIP | `Agent.Teams.AI-<VER>-arm64-mac.zip`   | -                                  | -                                  |
| macOS x64 ZIP   | `Agent.Teams.AI-<VER>-x64-mac.zip`     | -                                  | -                                  |
| Windows x64     | `Agent.Teams.AI.Setup.<VER>.exe`       | `Agent.Teams.AI.Setup.exe`         | `Claude-Agent-Teams-UI-Setup.exe`  |
| Windows ARM64   | `Agent.Teams.AI.Setup.<VER>-arm64.exe` | `Agent.Teams.AI.Setup-arm64.exe`   | -                                  |
| Linux AppImage  | `Agent.Teams.AI-<VER>.AppImage`        | `Agent.Teams.AI.AppImage`          | `Claude-Agent-Teams-UI.AppImage`   |
| Linux deb       | `agent-teams-ai_<VER>_amd64.deb`       | `agent-teams-ai-amd64.deb`         | `Claude-Agent-Teams-UI-amd64.deb`  |
| Linux rpm       | `agent-teams-ai-<VER>.x86_64.rpm`      | `agent-teams-ai-x86_64.rpm`        | `Claude-Agent-Teams-UI-x86_64.rpm` |
| Linux pacman    | `agent-teams-ai-<VER>.pacman`          | `agent-teams-ai.pacman`            | `Claude-Agent-Teams-UI.pacman`     |

## Stable Download Links

The `upload-stable-links` job in `release.yml` re-uploads key assets with version-agnostic names.
It starts only after **release-mac** and **release-win** (two matrix jobs each), plus **release-linux**, all succeed, so it often stays in **Queued** until the slowest job finishes. Delays of several minutes are common when hosted runners are backed up.

This enables permanent links in README that always point to the latest release:

```
https://github.com/777genius/agent-teams-ai/releases/latest/download/Agent.Teams.AI-arm64.dmg
```

GitHub automatically redirects `/releases/latest/download/FILENAME` to the asset from the most recent release. No README updates needed when releasing a new version.
The `Claude-Agent-Teams-UI-*` aliases are kept only for backward compatibility with older links and clients.

## macOS Code Signing

macOS builds are signed and notarized via the `macos-signing` environment secrets:

| Secret                 | Description                                              |
| ---------------------- | -------------------------------------------------------- |
| `CSC_LINK`             | Base64-encoded Developer ID Application .p12 certificate |
| `CSC_KEY_PASSWORD`     | Certificate password                                     |
| `APPLE_TEAM_ID`        | Must equal `86399583GS`                                  |
| `APPLE_API_KEY_BASE64` | Base64-encoded team App Store Connect API .p8 key        |
| `APPLE_API_KEY_ID`     | API key ID                                               |
| `APPLE_API_ISSUER`     | Team API issuer UUID                                     |

macOS packaging fails when required credentials are missing or the publisher
is wrong. It does not produce an unsigned release fallback. Apple ID/password
credentials are not used. CI writes the API key to a mode-600 temporary file;
the packaged app and transported ZIP/DMG app must pass signature and notarization
checks before upload.

Notarization, stapling and the final ticket and Gatekeeper checks retry only
Apple transport errors: timed out, host not found, cannot connect, connection
lost and offline. A rejected submission, a missing ticket or a Gatekeeper
rejection still fails at once. A packaging retry signs the app again and sends
a fresh submission. The Intel macOS job has a 180-minute budget: on the
4-vCPU `macos-15-intel` runner the per-file phases of the ~95k-file bundle run
about six times slower, and packaging as a whole about 2.5 times slower. The
Release workflow keeps 90 minutes for the configured ARM runner. The
qualification workflow uses 180 minutes for ARM when `use_github_runner=true`
and 90 minutes otherwise.

Signing secrets are available only on `release/macos-signing`, whose updates
are restricted to the repository administrator. There are no required environment
reviewers and no per-build approval. Repository-level copies of these signing
secrets must be absent. Pull request builds remain unsigned.

Before signing, the owner fast-forwards `release/macos-signing` to the reviewed
and CI-qualified source SHA, then confirms the remote branch SHA matches it.
The same protected ref is required for the Release workflow's macOS jobs.

For artifact-only qualification on that reviewed source:

```bash
gh workflow run macos-signing-qualification.yml --ref release/macos-signing -f use_github_runner=true
```

For artifact-only pre-merge qualification, the owner may instead fast-forward
the signing branch to an independently reviewed candidate SHA and verify that
remote SHA before dispatch. Full current-head CI must pass before merging.
Use a merge commit to preserve the qualified candidate in ancestry, then compare
its complete Git tree with the merged tree. Reuse artifact evidence when the
tree hashes match. The accepted exception is an unbundled-documentation-only
diff: exhaustively inspect the complete `git diff` and prove every build input
and workflow is identical; fresh current-head CI must still pass. In either
case, original receipts retain the actual candidate SHA. This path does not
authorize release publication.

This manual workflow verifies both architectures and uploads Actions artifacts;
it does not publish a release or change updater channels.

## Auto-Update

The `publish_release=true` workflow publishes canonical updater metadata after
all platform assets are uploaded:

- `latest.yml` for Windows
- `latest-linux.yml` for Linux
- `latest-mac.yml` for macOS

`latest-mac.yml` includes both Apple Silicon and Intel assets. Draft workflows
do not upload updater metadata because draft releases are intentionally hidden
from the stable update channel.
Electron 44 requires macOS 13+. The published `latest-mac.yml` must include
`minimumSystemVersion: 22.0.0` (Darwin kernel version) so existing macOS 12
installations reject the update before downloading it. The app bundle separately
declares `LSMinimumSystemVersion: 13.0`.
Promotion reads `build.mac.minimumSystemVersion` from `package.json` at the
verified release target SHA, not the workflow checkout. Recovering an Electron 41
release therefore retains macOS 12 / Darwin 21 eligibility. Unknown minimums
stop promotion before assets are changed; add a reviewed mapping when support
changes. The shipped updater's eligibility pipeline is tested with generated
feeds for Darwin 21 and 22.

Both the publish workflow and the independent `release.published` workflow run
the shared updater release guard. A stable release that is missing required
installers or feeds, contains an updater skip marker, declares the wrong feed
version, or has broken latest URLs is automatically returned to draft.

## Quick Reference

```bash
# Create a draft release
git tag v1.0.0
git push origin v1.0.0
# After review, fast-forward the owner-controlled signing branch to the tagged commit.
RELEASE_SOURCE_SHA="$(git rev-parse 'v1.0.0^{commit}')"
git push origin "$RELEASE_SOURCE_SHA:refs/heads/release/macos-signing"
test "$(gh api repos/777genius/agent-teams-ai/git/ref/heads/release/macos-signing --jq '.object.sha')" = "$RELEASE_SOURCE_SHA"
gh workflow run release.yml --repo 777genius/agent-teams-ai --ref release/macos-signing \
  -f release_tag=v1.0.0 -f publish_release=false
# Wait for CI, review the assets, and update the draft notes

# Publish the reviewed draft and generate updater metadata
# Never publish the draft directly through GitHub UI or gh release edit.
gh workflow run release.yml --repo 777genius/agent-teams-ai --ref v1.0.0 \
  -f release_tag=v1.0.0 -f publish_release=true \
  -f reuse_existing_draft_assets=true

# Watch the publish run, then run the required fail-fast gate from step 5.
# Do not announce or close the release until that gate passes.
RELEASE_REPOSITORY=777genius/agent-teams-ai RELEASE_TAG=v1.0.0 \
  bash scripts/ci/verify-published-updater-release.sh

# Delete a release (if needed)
gh release delete v1.0.0 --repo 777genius/agent-teams-ai --yes
git tag -d v1.0.0
git push origin :refs/tags/v1.0.0

# Check workflow status
gh run list --repo 777genius/agent-teams-ai --workflow release.yml --limit 3
```

### Managed GitHub Actions runners

Linux jobs use GitHub-hosted Ubuntu (`CI_LINUX_RUNNER`, default `ubuntu-latest`).
The Ubuntu 22.04 package test uses `CI_LINUX_2204_RUNNER` (default
`ubuntu-22.04`) to preserve its host OS baseline.
ARM macOS jobs use Namespace (`CI_MACOS_ARM_RUNNER`, default
`namespace-profile-macos-15`, macOS 15 / Apple Silicon). Windows and Intel macOS
jobs keep their GitHub-hosted runners to preserve platform and architecture coverage.
The Namespace GitHub App must include this repository in its allowed repositories.
The runner variables can select a different provisioned label without editing every
workflow. They are scalar labels, not JSON arrays. To use explicit GitHub-hosted
platform labels, set
`CI_LINUX_RUNNER=ubuntu-24.04`, `CI_LINUX_2204_RUNNER=ubuntu-22.04`,
and `CI_MACOS_ARM_RUNNER=macos-15`.
Runner routing does not change release publication approval or signing requirements.
