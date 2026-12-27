import type { GuideContent } from '../../guidePages';

export const claudeCodeCodexOpencodeTeam: GuideContent = {
  title: 'Claude Code、Codex 和 OpenCode 多智能体协作指南 | Agent Teams',
  description:
    '让 Claude Code、Codex 和 OpenCode 智能体在同一团队中协作。为每名成员选择运行环境和模型，通过共享看板、消息和代码审查跟进工作。',
  heading: '让 Claude Code、Codex 和 OpenCode 在同一个团队中协作',
  intro: [
    '如果你用过多个编程智能体，可能也曾手动传递上下文。从一个终端复制计划，粘贴到另一个终端，再请第三个智能体检查结果。',
    '用 Agent Teams 可以把它们编入同一个团队。每名成员都有自己的运行环境和模型，所有成员都能在同一个地方处理任务、查看评论和审查结果。',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: '为每名团队成员选择 AI 服务商和模型的设置界面',
  sections: [
    {
      heading: '各运行环境支持哪些模型，如何接入',
      table: {
        head: ['运行环境', '模型', '接入方式'],
        rows: [
          ['Claude Code', 'Claude 系列模型', '登录 Claude Code 或使用 API 密钥'],
          ['Codex', 'OpenAI 模型', '登录 Codex 或使用 API 密钥'],
          [
            'OpenCode',
            '多家服务商的模型以及本地模型服务',
            '使用免登录的免费模型，或接入受支持的服务商',
          ],
        ],
      },
      paragraphs: [
        '一开始不用同时配置三种环境。先配置你熟悉的那一种，确认小团队能正常启动后，再添加另一种。',
      ],
      link: { label: '服务商与运行环境', doc: 'reference/providers-runtimes' },
    },
    {
      heading: '第一次尝试混合团队，怎么搭配比较合适',
      list: {
        items: [
          '组长用 Claude Code 或 Codex。把协调工作交给你最信赖的服务商。',
          '开发者用 OpenCode。这样在编写代码时有更多模型可选。',
          '审查员选用与开发者不同的模型。换一个模型检查，有机会发现第一个模型容易忽略的错误。',
        ],
      },
      paragraphs: [
        '全员使用同一家服务商更容易排查问题，但如果大家共用的请求额度耗尽，整个团队都可能停工。混合团队能分散这一风险，只是需要多做一些配置。可以从以下组合开始。',
      ],
    },
    {
      heading: '配置混合团队的步骤',
      list: {
        ordered: true,
        items: [
          '安装应用。它会检测电脑上已有的 Claude Code、Codex 和 OpenCode，并引导你配置尚未安装的运行环境。',
          '检查各服务商的登录状态，并确认所需模型出现在对应的列表中。',
          '创建团队，为每名成员选择服务商和模型。',
          '先给每种运行环境分配一个小任务。这样更容易区分配置问题和任务本身的问题。',
          '启动整个团队，向组长说明任务要求。',
        ],
      },
      link: { label: '逐步配置运行环境', doc: 'guide/runtime-setup' },
    },
    {
      heading: '不同智能体如何配合',
      paragraphs: [
        '即使运行环境不同，智能体也能协作。使用 Claude Code 的组长可以给使用 OpenCode 的开发者分配任务，再由使用 Codex 的审查员对结果发表评论。他们共用一块看板，还能互发消息。',
        '你可以在同一个团队中跟进三种工具的工作。打开任务就能查看负责人、评论、日志和代码变更，然后决定通过审查还是要求修改。',
        '可以这样向混合团队布置任务。',
      ],
      example:
        '请组长把设置页面重写工作拆成小任务。开发者逐项实现，并在每项任务中贴出测试结果。审查员对照任务说明检查每份代码差异，退回超出范围的修改。',
      link: { label: '智能体工作流程', doc: 'guide/agent-workflow' },
    },
    {
      heading: '混合使用时需要注意哪些差异',
      list: {
        items: [
          '各运行环境的功能有所不同，日志和会话记录的详细程度也可能不同。',
          '请求频率限制、模型访问权限和计费方式仍由各服务商决定。',
          '模型名称会原样传给运行环境。如果名称被拒绝，请先在对应环境中核对。',
          '多个智能体共用同一份工作目录时可能发生冲突。使用 OpenCode 的成员可以通过独立的 Git 工作树避免相互干扰。',
        ],
      },
      link: { label: 'Git 与工作树使用策略', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: '需要购买三份订阅吗？',
      answer:
        '不用。可以先使用 OpenCode 提供的免费模型，无需注册或 API 密钥，也可以沿用你已有的服务商访问权限。',
    },
    {
      question: '以后能更换某个成员的模型吗？',
      answer:
        '可以。每名成员都能单独设置服务商和模型。更换后建议先试一个小任务，再交给它更大的工作。',
    },
    {
      question: '可以同时使用本地模型吗？',
      answer:
        '可以。通过 OpenCode 能连接 Ollama、LM Studio、llama.cpp 等兼容 OpenAI 接口的服务。模型必须支持工具调用，应用会在启动前测试这项能力。',
    },
  ],
  docs: [
    { label: '快速入门', doc: 'guide/quickstart' },
    { label: '创建团队', doc: 'guide/create-team' },
    { label: '代码审查', doc: 'guide/code-review' },
    { label: '常见问题', doc: 'reference/faq' },
  ],
};
