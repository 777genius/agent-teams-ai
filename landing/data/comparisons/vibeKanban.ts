import type { GuideContent } from '../guidePages';

export const vibeKanban: GuideContent = {
  title: 'Agent Teams vs Vibe Kanban for parallel coding agents',
  description:
    'Looking for a Vibe Kanban alternative? Compare local task boards, Git worktrees, agent handoffs and code review in Vibe Kanban and Agent Teams.',
  heading: 'Agent Teams vs Vibe Kanban: how do you split parallel work?',
  intro: [
    'Choose Vibe Kanban if you want to start each independent change in its own Git workspace and take the branch through review. Choose Agent Teams if you want to give a lead one goal, let teammates divide the work and follow their decisions on a local board.',
    'Both tools support Claude Code, Codex and OpenCode. The choice gets clearer when you decide who will split the work, which edits need isolation and where you want to give feedback.',
  ],
  screenshot: 'screenshots/1.png',
  sections: [
    {
      heading: 'From the first task to the pull request',
      table: {
        head: ['Decision', 'Vibe Kanban', 'Agent Teams'],
        rows: [
          ['Local setup', 'Start a local workspace without an account. Connect a self-hosted server for shared planning with kanban issues.', 'Create a team and use its local task board without an Agent Teams account.'],
          ['Division of work', 'Create a workspace for a change and run coding sessions inside it.', 'Brief the lead, assign owners and let teammates coordinate through tasks and messages.'],
          ['Concurrent edits', 'A new Git workspace gets a worktree and branch. Sessions within that workspace share its files.', 'Members can share the checkout. Optional worktree isolation is available for OpenCode teammates in Git projects.'],
          ['Review', 'Inspect the workspace diff, send inline comments to the agent and open a pull request from the Git panel.', 'Open a task, compare its diff with the requested scope and accept or reject individual hunks.'],
        ],
      },
      sources: [
        { label: 'Vibe Kanban setup and supported agents', href: 'https://www.vibekanban.com/docs' },
        { label: 'Vibe Kanban workspaces', href: 'https://www.vibekanban.com/docs/workspaces' },
        { label: 'Vibe Kanban changes panel', href: 'https://www.vibekanban.com/docs/workspaces/changes' },
      ],
      link: { label: 'Agent Teams worktree options', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: 'Two independent fixes in the same repository',
      paragraphs: [
        'Imagine a broken CSV download and a missing keyboard shortcut. Each fix can ship on its own. In Vibe Kanban, create two workspaces from the same base branch. Review each diff separately and open two pull requests. A rejected shortcut design can wait while the CSV fix ships.',
        'In Agent Teams, give each fix its own card and owner. If both builders use OpenCode, enable worktree isolation before they edit. If they share a checkout, check for overlap in generated files and lockfiles. Schedule one writer at a time if both changes touch the same files.',
      ],
      sources: [
        { label: 'Vibe Kanban pull requests and Git operations', href: 'https://www.vibekanban.com/docs/workspaces/git-operations' },
      ],
    },
    {
      heading: 'One change that needs a handoff',
      paragraphs: [
        'Now suppose the export fails only when a customer name contains a comma. A reviewer needs the exact failing input before a builder changes the serializer. In Agent Teams, keep the input, proposed fix and verification on one task. Try this brief in a test repository.',
      ],
      example:
        'Reproduce the CSV failure with a fictional customer named “Lee, Alex”. Post the failing assertion on the task. Have one builder fix the serializer and a reviewer confirm that the file still opens with the right number of columns. Leave the download UI alone.',
      link: { label: 'How to inspect and approve a task', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Can I use Vibe Kanban locally without running a server for my team?',
      answer:
        'Yes. Its documentation distinguishes local coding workspaces from collaborative issue planning. For the latter, Vibe Kanban directs users to connect a self-hosted server.',
    },
    {
      question: 'Does every Agent Teams member get a separate Git worktree?',
      answer:
        'No. The app offers worktree isolation for OpenCode teammates on Git projects. Check the selected runtime and workspace before starting parallel edits.',
    },
    {
      question: 'How can I compare the two tools on my own project?',
      answer:
        'Use two clean copies of a small test repository with the same starting commit and model. Give both the same failing test. Record how often you have to relay context, whether the diff stays in scope and how easily you can run the test again.',
    },
  ],
  docs: [
    { label: 'Create a team', doc: 'guide/create-team' },
    { label: 'Run and monitor work', doc: 'guide/run-and-monitor-work' },
    { label: 'Providers and runtimes', doc: 'reference/providers-runtimes' },
  ],
};
