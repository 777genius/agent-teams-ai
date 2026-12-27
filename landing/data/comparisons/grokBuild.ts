import type { GuideContent } from '../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams vs Grok Build (Formerly Cursor)',
  description:
    'Compare Agent Teams and Grok Build for autonomous coding teams, shared projects, model choice, cloud execution and code review.',
  heading: 'Agent Teams vs Grok Build (formerly Cursor)',
  intro: [
    'Grok Build brings the former Cursor coding app and the Grok Build terminal interface under one product. Its Projects let people share plans, tasks and context while coordinators delegate coding work to cloud agents.',
    'Agent Teams organizes agents into teams with a lead, named roles and a shared task board. You can choose a runtime and model per teammate, assign work across teams, and review changes on the task that produced them.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Agent Teams Kanban board showing tasks and their status',
  sections: [
    {
      heading: 'Compare how each product organizes autonomous work',
      table: {
        head: ['Decision', 'Grok Build', 'Agent Teams'],
        rows: [
          ['Brief the lead', 'Describe a feature or migration to a Project coordinator. It plans the work and delegates it to agents.', 'Give a team lead an outcome, define teammate roles and let the team split the work into tasks.'],
          ['Divide work among collaborators', 'Each person has their own coordinator in a shared Project. Coordinators can message each other, and members share project context and plans.', 'Assign work to named agent teams. Teammates share task ownership and dependencies on a board and can send requests to other teams.'],
          ['Choose models and runtimes', 'Choose from the models supported by the Grok Build harness, including third-party models.', 'Choose a runtime and model per teammate. For example, an implementation agent and reviewer can use different runtimes.'],
          ['Choose where work runs', 'Projects run on Cloud Agents. A coordinator can start a local agent when it needs to test on your machine.', 'Start from a project you open in the app and configure each teammate’s runtime. Where model requests go depends on the provider you connect.'],
          ['Review the work', 'Use Agent Review to inspect changes and get feedback on the diff.', 'Open the task that produced a change, inspect its diff and accept or reject individual hunks before approval.'],
        ],
      },
      sources: [
        { label: 'Grok Build Projects and coordinators', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Grok Build Agent Review', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Cursor transition announcement', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Agent Teams runtimes and model setup', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Run the same migration through both workflows',
      example:
        'Add pagination to the issue list. Split API and UI changes, give the API owner responsibility for the response contract, and ask a reviewer to check the empty-list case and confirm that the tests pass. Bring me the changed files and any decisions that need my input.',
      paragraphs: [
        'In Grok Build, open a Project for the repository and give the brief to the coordinator. Follow the agents it starts, then review the diff and test results. If you invite another engineer, they can work through their own coordinator in the same Project.',
        'In Agent Teams, configure a lead, API builder, UI builder and reviewer. Ask the lead to split the brief into task cards and make the UI task depend on the agreed response contract. Follow the cards and inspect the task diff before approval.',
        'Try the comparison on a disposable repository. Look at how each workflow records task ownership, where teammates ask for help, and how easily you can find the evidence behind a completed task.',
      ],
      link: { label: 'Examples of team briefs', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Which workflow fits your project?',
      paragraphs: [
        'Grok Build fits teams that want a shared coding Project with cloud execution and project context inside the coding environment they already use. Confirm that your plan includes Projects and that your repository can run on Cloud Agents.',
        'Agent Teams fits work that needs explicit teams, owners and dependencies across multiple runtimes. It also gives you a place to follow review and coordination across teams when a task spans several areas.',
      ],
    },
  ],
  faq: [
    {
      question: 'Is Cursor now Grok Build?',
      answer:
        'Yes. The official announcement says Cursor became the Grok Build desktop app. The IDE, existing agent sessions and third-party models carry over, and Grok Build also offers web and terminal workflows.',
    },
    {
      question: 'Does Grok Build support multiple agents on the same project?',
      answer:
        'Yes. A Project coordinator can run agents in parallel, and invited collaborators get their own coordinators within the shared Project. The official documentation lists Projects as a Cloud Agents feature.',
    },
    {
      question: 'Is Grok the same thing as Grok Build?',
      answer:
        'Grok is also the name used for a family of models. Grok Build is a coding product with its own agent harness, workspace and supported model choices. Choosing a Grok model in another tool does not give you its Projects or Cloud Agents.',
    },
  ],
  docs: [
    { label: 'Create an Agent Teams team', doc: 'guide/create-team' },
    { label: 'Run and monitor work', doc: 'guide/run-and-monitor-work' },
    { label: 'Review and approve changes', doc: 'guide/review-and-approve' },
  ],
};
