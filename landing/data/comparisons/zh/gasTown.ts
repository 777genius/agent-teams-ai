import type { GuideContent } from '../../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams 与 Gas Town 对比：如何管理 AI 编程团队',
  description: '对比 Agent Teams、Gas Town 和 Gas City 的 Gastown 扩展包，了解任务委派、工作状态持久化、Git 隔离和代码审查的区别。',
  heading: 'Agent Teams 与 Gas Town 对比',
  intro: [
    '两款工具都能让你向协调者提出目标，跟进分派给编程智能体的工作。Gas Town 把代码仓库称为 rig，把跟踪的事项称为 bead，再用 convoy 将多个事项分组。Agent Teams 则通过组长、具名成员和共享看板上的任务来组织团队的实时协作。',
    '如果你准备从零搭建 Gas Town 环境，维护者建议使用 Gas City 的 Gastown 扩展包。它保留了熟悉的角色，并增加了执行方式。根据项目 README，新功能、修复和版本更新都会优先在 Gas City 上发布。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Agent Teams 共享看板上的任务分工和团队消息',
  sections: [
    {
      heading: '任务委派、进度跟踪和代码审查',
      table: {
        head: ['常见问题', 'Gas Town', 'Agent Teams'],
        rows: [
          ['谁来拆分工作？', 'Mayor 负责跨仓库协调工作。一个 convoy 可以把相关的 bead 归到一起，方便统一跟踪进度。', '组长把目标拆成任务，分配给团队成员，再通过任务更新和私信协调工作。'],
          ['并行开发在哪里进行？', 'Polecat 在各自的 Git 工作树中开发。Gas Town 会跟踪工作状态，方便智能体重启后恢复进度。', '成员可以共用一个检出目录。使用 OpenCode 的成员还可以通过独立的 Git 工作树隔离修改。'],
          ['如何集成代码变更？', 'Refinery 角色负责管理一个 rig 的合并队列。', '在应用中打开任务的代码差异，逐块检查并决定哪些修改可以进入下一步。'],
          ['需要做哪些配置？', '独立版 Gas Town 的文档列出了标准流程所用的 Git、Dolt 和 tmux。Gas City 还提供其他执行方式。', '在应用中创建团队，再为每名成员接入所需的运行环境和模型。'],
        ],
      },
      sources: [
        { label: 'Gas Town 角色、配置与 convoy 使用说明', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: '面向 Gas Town 用户的 Gas City 迁移指南', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Agent Teams 的 Git 工作树配置选项', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: '让两种工具的协调者安排同一项修改',
      paragraphs: [
        '准备一个用完即可删除的 Git 测试仓库，包含一个解析器和少量测试。请两边的协调者分别为解析器修复和回归测试创建任务，明确负责人。看看开发者能否直接把触发错误的输入传递给审查员，省去你在会话间手动复制的步骤。',
        '在 Gas Town 中，检查 convoy 里的 bead，并通过对应的 rig 跟踪集成进度。在 Agent Teams 中，打开任务看板，确认每名成员的分工，对照最初的要求审查修改。运行结束后，比较在哪款工具中更容易找到负责人、失败的测试以及可以合并的改动。',
      ],
      example: '请修复解析器，让它保留引号内字段中的逗号。由一名成员负责实现，另一名成员负责回归测试。交接时要提供触发错误的原始输入，记录通过测试的结果，其他解析行为保持不变。',
      link: { label: 'Agent Teams 任务审查流程', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Gas Town 和 Gas City 是同一款工具吗？',
      answer: 'Gas Town 是最初的工具。Gas City 是一个独立平台，通过 Gastown 扩展包提供熟悉的角色和工作流程。Gas Town 维护者建议新用户采用这个扩展包。',
    },
    {
      question: 'Agent Teams 能为每名成员分别指定模型或运行环境吗？',
      answer: '可以。你能为各成员配置不同的运行环境和模型。具体可用的选项取决于各运行环境和服务商的连接情况。',
    },
  ],
  docs: [
    { label: '创建智能体团队', doc: 'guide/create-team' },
    { label: '团队任务说明示例', doc: 'guide/team-brief-examples' },
    { label: '服务商与运行环境', doc: 'reference/providers-runtimes' },
  ],
};
