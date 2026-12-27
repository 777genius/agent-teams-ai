import type { GuideContent } from '../../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams 与 OpenRig 对比：自主 AI 编程团队怎么选',
  description:
    '比较 Agent Teams 和 OpenRig 如何管理自主编程团队，了解 YAML 角色配置、长期任务、共享看板、模型服务商选择和代码审查的区别。',
  heading: '自主编程团队如何选择 Agent Teams 和 OpenRig',
  intro: [
    '使用 Agent Teams 或 OpenRig，你都可以把预期结果告诉组长，让它分派工作给各领域的成员，再跟踪交付情况。实际选择时，主要看你想如何定义团队、跨会话恢复工作以及检查成果。',
    'OpenRig 使用 YAML 定义团队，并用 mission 跟踪持续推进的目标。当前版本除了终端仪表板，还提供在本地浏览器中使用的 Studio 工作区。Agent Teams 为每个团队提供共享任务看板，支持成员跨团队协调工作，还能在同一工作区按任务审查代码。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Agent Teams 看板上的团队消息与智能体任务',
  sections: [
    {
      heading: '团队配置、任务委派与审查流程对比',
      table: {
        head: ['工作步骤', 'OpenRig', 'Agent Teams'],
        rows: [
          ['定义团队', '在 YAML 格式的 rig 配置中描述角色。入门配置已包含开发者和审查员。', '在应用中创建团队，选择组长和成员，再配置各自的运行环境和模型。'],
          ['按角色选择模型', '入门配置使用 Claude Code 和 Codex。设置时可以只检查你打算使用的服务商。', '从已支持的集成中为每名成员选择运行环境和模型，包括 Claude Code、Codex 和 OpenCode。'],
          ['跟踪进度', 'Studio 的 Work 页面显示任务目标、计划、交付成果和负责人。Needs you 页面汇总待答复的问题和权限请求。', '在共享任务看板上查看负责人、阻碍进度的问题和审查状态。成员可以跨团队发送消息和分享任务链接。'],
          ['恢复工作', '根据文档，守护进程可以保存并恢复 rig 状态快照，并显示每名成员的恢复结果。', '打开团队，查看已保存的任务、消息和活动记录。分派新工作前，检查成员是否就绪。'],
          ['检查成果', '入门配置指定了一名审查员。Studio 会将交付成果关联到文件，并展示每个智能体的终端。', '打开任务的变更记录，检查代码差异，逐块接受、拒绝或评论修改。'],
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 项目说明和 Studio 使用指南', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'OpenRig 快照与恢复机制', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: '在 Agent Teams 中执行任务并跟踪进度', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: '在两款工具中尝试同一个小任务',
      paragraphs: [
        '准备一个临时 Git 测试仓库，向两款工具提出相同的需求。只需补一个缺失的回归测试，就能观察谁负责实现、审批请求出现在哪里，以及审查员如何提供验证结果。',
      ],
      example:
        '请为刷新页面后应保留的筛选条件补一个回归测试。由一名开发者负责测试文件，请审查员独立运行测试。列出修改的文件、测试结果和需要我决定的事项。',
      list: {
        ordered: true,
        items: [
          '在 OpenRig 中，采用文档中包含开发者和审查员的入门配置。在 Studio 中打开 mission，如果有成员在等待审批，就查看 Needs you 页面。',
          '在 Agent Teams 中，配置组长、开发者和审查员。把预期测试结果写在任务卡片上，指派给开发者，并在同一卡片上跟进审查进度。',
          '在两款工具中分别确认审查员是否真的运行了测试，以及你能否在验收任务前看到相应的记录。',
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 快速入门', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: '在 Agent Teams 中审查并批准任务', doc: 'guide/review-and-approve' },
    },
    {
      heading: '哪款工具适合你的团队？',
      paragraphs: [
        '如果你希望用 YAML 定义角色、运行本地守护进程，并通过 Studio 或终端跟踪长期目标，可以考虑 OpenRig。如果你需要共享看板、明确的任务依赖关系，以及逐项查看和批准代码变更的界面，可以考虑 Agent Teams。',
        '两款工具都支持开发者向审查员交接工作。把同一流程推广到多个团队之前，先比较各自提供的验证记录，看看哪些操作需要你亲自把关。',
      ],
    },
  ],
  faq: [
    {
      question: 'OpenRig 有图形界面吗？',
      answer: '有。OpenRig v0.8.4 自带 Studio，由本地守护进程提供浏览器界面。你可以查看长期任务、权限请求、文件和智能体终端，也可以继续使用终端仪表板。',
    },
    {
      question: 'OpenRig 可以让 Claude Code 和 Codex 在同一团队中工作吗？',
      answer: '可以。OpenRig 文档中的入门配置就同时使用了这两种运行环境。Agent Teams 也支持混用不同的运行环境，并允许为每名成员单独选择。',
    },
    {
      question: 'OpenRig 的 mission 和 Agent Teams 的任务有何区别？',
      answer: '在 OpenRig Studio 中，mission 记录持续推进的目标、计划、负责人和交付成果。Agent Teams 的任务是团队看板上的一个条目，有自己的负责人、状态、依赖关系和审查历史。',
    },
  ],
  docs: [
    { label: '创建团队', doc: 'guide/create-team' },
    { label: '选择智能体运行环境', doc: 'reference/providers-runtimes' },
    { label: '审查代码变更', doc: 'guide/code-review' },
  ],
};
