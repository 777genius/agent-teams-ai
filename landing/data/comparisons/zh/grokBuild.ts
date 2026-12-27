import type { GuideContent } from '../../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams 与 Grok Build（原 Cursor）对比',
  description:
    '比较 Agent Teams 和 Grok Build 如何组织自主编程团队、共享项目、选择模型、在云端执行任务和审查代码。',
  heading: 'Agent Teams 与 Grok Build（原 Cursor）对比',
  intro: [
    'Grok Build 将原来的 Cursor 编程应用和 Grok Build 终端界面整合到同一款产品中。借助 Projects，人们可以共享计划、任务和上下文，由协调者把编程工作分配给云端智能体。',
    'Agent Teams 把智能体编入团队，每个团队都有组长、明确的角色和共享任务看板。你可以为每名成员选择运行环境和模型，跨团队分派工作，直接在产生改动的任务中审查代码。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Agent Teams 看板上显示的任务及其状态',
  sections: [
    {
      heading: '两款产品如何组织智能体自主工作',
      table: {
        head: ['工作步骤', 'Grok Build', 'Agent Teams'],
        rows: [
          ['向负责人交代任务', '向 Project 协调者描述功能需求或迁移任务。它会制订计划并把工作委派给智能体。', '告诉组长期望的结果，明确成员角色，再由团队把工作拆成任务。'],
          ['在协作者之间分工', '共享同一 Project 的每个人都有自己的协调者。协调者之间可以互发消息，成员共享项目上下文和计划。', '把工作分给指定的智能体团队。成员可以在看板上查看任务归属和依赖关系，也能向其他团队发出请求。'],
          ['选择模型和运行环境', '从 Grok Build 智能体框架支持的模型中选择，包括第三方模型。', '为每名成员分别选择运行环境和模型。例如，开发者和审查员可以使用不同的运行环境。'],
          ['选择执行位置', 'Projects 使用云端智能体（Cloud Agents）运行。如果需要在你的电脑上测试，协调者可以启动本地智能体。', '在应用里打开一个项目，为各成员配置运行环境。模型请求发往哪里取决于你接入的服务商。'],
          ['审查成果', '使用 Agent Review 检查修改，获取针对代码差异的反馈。', '打开产生修改的任务，检查代码差异，在批准前逐块接受或拒绝修改。'],
        ],
      },
      sources: [
        { label: 'Grok Build 的 Projects 和协调者', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Grok Build 的 Agent Review 代码审查功能', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Cursor 更名公告', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Agent Teams 运行环境与模型配置', doc: 'reference/providers-runtimes' },
    },
    {
      heading: '用两种流程完成同一次改造',
      example:
        '给问题列表添加分页功能。把 API 和界面修改拆开，由 API 负责人确定响应格式，请审查员检查列表为空的情况并确认测试通过。请列出改动的文件和需要我决定的事项。',
      paragraphs: [
        '在 Grok Build 中，为代码仓库打开一个 Project，把需求交给协调者。跟踪它启动的智能体，然后检查代码差异和测试结果。如果邀请另一名工程师加入，对方可以通过自己的协调者在同一个 Project 中工作。',
        '在 Agent Teams 中，配置组长、API 开发者、界面开发者和审查员。请组长把需求拆成任务卡片，让界面任务等待 API 响应格式确定后再开始。通过卡片跟踪进度，批准前检查各任务的代码差异。',
        '建议在临时测试仓库中比较这两种流程。观察每种流程如何记录负责人、成员在哪里求助，以及能否轻松找到证明任务已完成的记录。',
      ],
      link: { label: '团队任务说明示例', doc: 'guide/team-brief-examples' },
    },
    {
      heading: '哪种流程适合你的项目？',
      paragraphs: [
        '如果团队希望沿用熟悉的编程环境，在共享的 Project 中使用云端执行能力和项目上下文，可以考虑 Grok Build。请先确认你的套餐包含 Projects，并且代码仓库能在 Cloud Agents 上运行。',
        '如果你需要跨多个运行环境协作，并明确团队、负责人和任务依赖关系，可以考虑 Agent Teams。任务涉及多个领域时，也可以在同一处跟踪跨团队的审查与协调进度。',
      ],
    },
  ],
  faq: [
    {
      question: 'Cursor 现在叫 Grok Build 吗？',
      answer:
        '是的。根据官方公告，Cursor 已成为 Grok Build 桌面应用。原有的 IDE、智能体会话和第三方模型都得以保留。Grok Build 还提供网页版和终端工作流程。',
    },
    {
      question: 'Grok Build 支持多个智能体在同一个项目上协作吗？',
      answer:
        '支持。Project 协调者可以并行运行多个智能体，受邀的协作者在共享 Project 中也有各自的协调者。官方文档将 Projects 列为 Cloud Agents 的一项功能。',
    },
    {
      question: 'Grok 和 Grok Build 有什么区别？',
      answer:
        'Grok 也是一个模型系列的名称。Grok Build 则是一款编程产品，有自己的智能体框架、工作区和支持的模型。在其他工具里选择 Grok 模型，并不会同时获得 Grok Build 的 Projects 或 Cloud Agents 功能。',
    },
  ],
  docs: [
    { label: '在 Agent Teams 中创建团队', doc: 'guide/create-team' },
    { label: '执行任务并跟踪进度', doc: 'guide/run-and-monitor-work' },
    { label: '审查并批准修改', doc: 'guide/review-and-approve' },
  ],
};
