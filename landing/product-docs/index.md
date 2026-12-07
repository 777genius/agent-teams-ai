---
title: "Lead AI agent teams toward a shared goal"
description: "Set the goal, define roles and communication, and let AI agents coordinate tasks and handoffs. Lead teams from a free local desktop app."
layout: home
hero:
  name: Agent Teams Docs
  text: "Lead AI agent teams toward a shared goal"
  tagline: "Set the goal, roles, and communication rules. Let agents coordinate the work, coordinate handoffs between teams, and ask the lead to report milestones, blockers, and decisions."
  actions:
    - theme: brand
      text: Beginner workflow
      link: /guide/beginner-workflow
    - theme: alt
      text: Install
      link: /guide/installation
    - theme: alt
      text: Concepts
      link: /reference/concepts
features:
  - icon: '01'
    title: "Define the outcome and roles"
    details: "Give the lead a goal, constraints, and clear responsibilities for each teammate."
    link: /guide/create-team
    linkText: "Create a team"
  - icon: '02'
    title: "Set how agents communicate"
    details: "Let teammates coordinate through messages, task comments, and explicit handoffs."
    link: /guide/agent-workflow
    linkText: "Understand coordination"
  - icon: '03'
    title: "Coordinate across teams"
    details: "Ask the API team for the export format before building, then share the implementation and test results."
    link: /guide/agent-workflow#cross-team-communication
    linkText: "Cross-team communication"
  - icon: '04'
    title: "Ask for meaningful updates"
    details: "Instruct the lead to report milestones, blockers, and decisions that need your input."
    link: /guide/team-brief-examples
    linkText: "Write a team brief"
  - icon: '05'
    title: "Keep task progress visible"
    details: "Follow owners, dependencies, and task states. Completion and approval remain separate decisions."
    link: /guide/agent-workflow
    linkText: "Follow the work"
  - icon: '06'
    title: "Choose your runtimes"
    details: "Configure Claude, Codex, OpenCode, or multimodel workflows for your team."
    link: /guide/runtime-setup
    linkText: "Configure runtimes"
---

<InstallBlock />

## Start here

Choose a project, create a team, and give the lead a goal, role boundaries, and communication rules. The guides below take you from your first launch to coordinated work across teams.

<DocsCardGrid />

## Give the team a clear brief

Example for a lead, UI builder, and tester working with the team named orders-api:

```text
Goal: Export filtered orders as CSV. Keep existing filters working.
Roles: Lead coordinates. UI builder adds the export action. Tester checks empty results and download errors.
Communication: Ask the team named orders-api for the export endpoint, CSV format, and error cases. Share the agreed contract before implementation. Hand off test results when ready.
Reporting: Tell me only about milestones, blockers, or decisions I need to make. Finish with the result, checks run, and remaining limits.
```

Use the board to see ownership, dependencies, and task state. Decide whether results meet the goal before approving work. Inspect code changes when you need that level of detail.

## Next steps after launch

After creating your first team, explore these guides to go further:

- **Team brief examples** - learn prompt patterns from real-world briefs: [See examples](/guide/team-brief-examples)
- **Agent workflow** - understand how agents coordinate through the task board: [Understand workflow](/guide/agent-workflow)
- **Create your first team** - set up lead, builder, reviewer, roles, models, and Worktree: [Create the team](/guide/create-first-team)
- **Run and monitor work** - read the board, comments, task detail, and logs: [Run the team](/guide/run-and-monitor-work)
- **Runtime setup** - configure Claude, Codex, OpenCode, or multimodel providers: [Configure runtimes](/guide/runtime-setup)
- **Beginner workflow** - follow the complete first-run path from project to approval: [Start the walkthrough](/guide/beginner-workflow)
- **External AI-agent connection** - connect local Claude Code or Codex to the running app through MCP: [Connect an external agent](/guide/connect-external-agent)
- **Review and approve** - assess results and verification before approval. Inspect code when needed: [Review work](/guide/review-and-approve)
- **Code review** - optionally inspect diffs, keep or undo changes, and leave feedback: [Review changes](/guide/code-review)
- **Troubleshooting** - diagnose stuck launches, missing teammates, and task failures: [Troubleshoot](/guide/troubleshooting)
- **Git worktree strategy** - use worktree isolation when multiple teammates edit the same repo in parallel: [Learn about worktrees](/guide/git-worktree-strategy)
- **Release notes** - see what's new in each version: [View releases](/reference/release-notes)

## Reference

Use the reference pages when you need exact terminology, provider behavior, contributor architecture, or privacy boundaries.

<DocsCardGrid type="reference" />

## Product preview

<ZoomImage src="/screenshots/product-preview.png" alt="Agent Teams kanban board" caption="Task ownership, progress, and team coordination stay visible in one workspace." />
