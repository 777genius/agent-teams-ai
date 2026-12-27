import type { GuideContent } from '../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams vs OpenRig for autonomous AI teams',
  description:
    'Compare Agent Teams and OpenRig for autonomous coding teams, from YAML roles and persistent missions to task boards, provider choice and code review.',
  heading: 'Agent Teams vs OpenRig for autonomous coding teams',
  intro: [
    'Both Agent Teams and OpenRig let you give a lead an outcome, delegate work to specialists and follow what gets delivered. The practical choice is how you want to define the team, resume work across sessions and inspect the result.',
    'OpenRig defines teams in YAML and gives an ongoing goal a mission. Its current release includes a local browser workspace called Studio as well as a terminal dashboard. Agent Teams gives each team a shared task board, lets members coordinate across teams and brings task-level code review into the same workspace.',
  ],
  screenshot: 'screenshots/1.png',
  sections: [
    {
      heading: 'Compare setup, delegation and review',
      table: {
        head: ['Workflow', 'OpenRig', 'Agent Teams'],
        rows: [
          ['Define the team', 'Use a YAML rig to describe roles. The starter rig ships with a builder and reviewer.', 'Create a team in the app and select a lead, teammates and their runtimes and models.'],
          ['Match models to roles', 'The starter rig uses Claude Code and Codex. Setup can check only the provider you plan to use.', 'Choose a runtime and model per member across supported integrations, including Claude Code, Codex and OpenCode.'],
          ['Follow the work', 'Studio Work shows mission intent, plans, deliveries and owners. Needs you collects questions and permission prompts.', 'A shared task board tracks owners, blockers and review state. Teammates can send messages and share task links across teams.'],
          ['Resume a workflow', 'The daemon documents snapshot and restore for rig state and exposes each member’s restore outcome.', 'Open the team to see its saved tasks, messages and activity. Check member readiness before handing out new work.'],
          ['Inspect the result', 'The starter rig assigns a reviewer. Studio links deliveries to files and shows each agent’s terminal.', 'Open a task’s changes, review the diff and accept, reject or comment on individual hunks.'],
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 README and Studio walkthrough', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'OpenRig snapshot and restore architecture', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: 'Run and monitor work in Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Try the same small task in both tools',
      paragraphs: [
        'Use a disposable Git repository and give both tools the same request. A missing regression test is enough to see who owns the work, where an approval appears and how the reviewer reports evidence.',
      ],
      example:
        'Add a regression test for a filter that should survive a page reload. Give one builder ownership of the test file and have a reviewer run it independently. Show me the changed files, the test result and any decision you need from me.',
      list: {
        ordered: true,
        items: [
          'In OpenRig, start with the documented builder-and-reviewer rig. Open the mission in Studio and check Needs you if a member is waiting for approval.',
          'In Agent Teams, create a lead, builder and reviewer. Put the expected test result on a task card, assign it to the builder and follow the review on the same card.',
          'In each tool, check whether the reviewer actually ran the test and whether you can see the evidence before accepting the task.',
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 quickstart', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: 'Review and approve a task in Agent Teams', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Which tool fits your team?',
      paragraphs: [
        'Choose OpenRig when you want YAML-defined roles, a local daemon and long-running missions you can follow from Studio or a terminal. Choose Agent Teams when you want a shared board, explicit task dependencies and a place to read and approve the code changes attached to each task.',
        'Both tools support a handoff from a builder to a reviewer. Compare the evidence each produces and the controls you need before scaling the same workflow across several teams.',
      ],
    },
  ],
  faq: [
    {
      question: 'Does OpenRig have a graphical interface?',
      answer: 'Yes. OpenRig v0.8.4 ships Studio, a browser interface served by its local daemon. Studio shows missions, permission prompts, files and agent terminals. The terminal dashboard remains available.',
    },
    {
      question: 'Can OpenRig put Claude Code and Codex on the same team?',
      answer: 'Yes. OpenRig’s documented starter rig uses both. Agent Teams also supports mixed runtimes and lets you select them per teammate.',
    },
    {
      question: 'How do OpenRig missions differ from Agent Teams tasks?',
      answer: 'A mission records an ongoing goal, its plan, owners and deliveries in OpenRig Studio. An Agent Teams task is an item on the team board with its own owner, status, dependencies and review history.',
    },
  ],
  docs: [
    { label: 'Create a team', doc: 'guide/create-team' },
    { label: 'Choose agent runtimes', doc: 'reference/providers-runtimes' },
    { label: 'Review code changes', doc: 'guide/code-review' },
  ],
};
