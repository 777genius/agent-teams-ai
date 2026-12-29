import type { GuideContent } from '../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams vs Gas Town for AI Coding Teams',
  description: 'Compare Agent Teams with Gas Town and the Gastown pack for Gas City. See how each handles delegation, persistent work, Git isolation and code review.',
  heading: 'Agent Teams vs Gas Town',
  intro: [
    'Both tools let you give a coordinator a goal and follow work delegated to coding agents. Gas Town organizes work around repositories called rigs, tracked issues called beads, and groups of issues called convoys. Agent Teams organizes live work around a lead, named teammates, and tasks on a shared board.',
    'Starting a new Gas Town setup? The maintainers recommend the Gastown pack for Gas City. It preserves familiar roles and adds execution options. Their README says Gas City receives new features, fixes, and releases first.',
  ],
  screenshot: 'screenshots/1.png',
  sections: [
    {
      heading: 'Delegation, work tracking and review',
      table: {
        head: ['Decision', 'Gas Town', 'Agent Teams'],
        rows: [
          ['Who divides the work?', 'The Mayor coordinates work across rigs. A convoy groups related beads so you can track their progress together.', 'A team lead turns a goal into tasks, assigns teammates, and coordinates work through task updates and direct messages.'],
          ['Where does parallel work happen?', 'Polecats work in Git worktrees. Gas Town tracks work so agents can recover after restarts.', 'Members can work in a shared checkout. Git worktree isolation is available for OpenCode teammates.'],
          ['How do changes get integrated?', 'The Refinery role handles the merge queue for a rig.', 'Inspect a task diff in the app and review individual hunks. Decide which changes can move forward.'],
          ['What does setup involve?', 'Standalone Gas Town documents Git, Dolt, and tmux for its standard workflow. Gas City offers additional execution options.', 'Create a team in the app, then connect the runtimes and models you want each teammate to use.'],
        ],
      },
      sources: [
        { label: 'Gas Town roles, setup, and convoy documentation', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: 'Gas City migration guide for Gas Town users', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Agent Teams Git worktree options', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: 'Try the same change with each coordinator',
      paragraphs: [
        'Use a disposable Git repository with a parser and a small test suite. Ask each coordinator to split a parser fix and its regression coverage into owned tasks. Check whether the implementer can pass a failing input to the reviewer without you copying it between sessions.',
        'In Gas Town, inspect the beads in the convoy and follow integration through the rig. In Agent Teams, open the task board, check what each teammate owns, and review the changes against the original brief. After the run, compare how easily you can identify the owner, the failing test, and the work that is ready to merge.',
      ],
      example: 'Fix the parser so commas inside quoted fields are preserved. Give one teammate implementation ownership and a second teammate the regression check. Hand off the exact failing input, record the passing test, and leave unrelated parsing behavior alone.',
      link: { label: 'Agent Teams task review workflow', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Is Gas Town the same as Gas City?',
      answer: 'Gas Town is the original tool. Gas City is a separate platform that offers a Gastown pack with familiar roles and workflows. The Gas Town maintainers recommend that pack for new setups.',
    },
    {
      question: 'Can Agent Teams assign a different model or runtime to each teammate?',
      answer: 'Yes. Team members can have different configured runtimes and models. Availability depends on each runtime and provider connection.',
    },
  ],
  docs: [
    { label: 'Create an agent team', doc: 'guide/create-team' },
    { label: 'Examples of team briefs', doc: 'guide/team-brief-examples' },
    { label: 'Providers and runtimes', doc: 'reference/providers-runtimes' },
  ],
};
