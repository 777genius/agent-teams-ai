import type { GuideContent } from '../../guidePages';

export const paperclip: GuideContent = {
  title: 'Agent Teams 与 Paperclip 对比：AI 智能体编排工具怎么选',
  description: '比较 Paperclip 和 Agent Teams 在目标跟踪、智能体定时运行、预算控制、实时协作和按任务审查代码方面的区别。',
  heading: 'Agent Teams 与 Paperclip 对比',
  intro: [
    'Paperclip 为组织提供统一的管理平台，用来追踪目标、智能体、已分派的事项和费用。Agent Teams 为组长和成员提供共享工作区，方便他们在项目推进过程中分工、互发消息和审查修改。',
    '两款工具都支持把工作交给智能体。主要差别在于管理者平时关注什么。Paperclip 侧重在整个组织中管理持续进行的工作。Agent Teams 侧重在团队工作时跟进任务交接和审查成果。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Agent Teams 看板上显示的任务进度与团队消息',
  sections: [
    {
      heading: '两款工具如何组织工作',
      table: {
        head: ['常见问题', 'Paperclip', 'Agent Teams'],
        rows: [
          ['如何安排工作？', '围绕公司目标、项目、组织架构中的角色和分配给成员的事项来安排。', '围绕团队目标、指定的组长和成员，以及共享看板上相互关联的任务来安排。'],
          ['智能体何时运行？', '心跳机制可以按计划唤醒智能体，也可以在分派任务或收到后续消息时唤醒它。', '团队运行期间，组长委派工作，成员更新任务并通过消息交接。'],
          ['如何控制费用？', '为公司、智能体或项目设置预算。上报的支出达到阈值后可以触发提醒或暂停执行。', '如果运行环境提供用量和费用数据，就可以查看 Token 消耗和费用，并使用当前工作流程支持的预算设置。'],
          ['如何审查工作？', '查看事项讨论串、工作成果和已配置的审批环节，了解工作的全过程。', '打开任务查看修改，逐块接受、拒绝或评论相关的代码差异。'],
        ],
      },
      sources: [
        { label: 'Paperclip 的组织结构、任务与心跳机制', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Paperclip 费用与预算控制', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Paperclip 审批流程', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Agent Teams 代码审查', doc: 'guide/code-review' },
    },
    {
      heading: '根据需要跟进的工作选择工具',
      paragraphs: [
        '如果你负责每周的维护任务，可以用 Paperclip 设置长期角色，等有工作时唤醒智能体，查看上报的支出，并要求敏感变更通过审批后才能继续。',
        '如果你准备用一个下午排查问题，可以在小型测试仓库里试试 Agent Teams。请一名成员复现问题，一名成员修复，另一名成员独立验证。在看板上跟踪交接进度，修改完成后审查代码差异。',
        '为了公平比较，请从同一份代码开始，尽量使用相同的模型。记录哪些决策需要你介入、验证结果保存在哪里，以及事后能否追溯整个过程。',
      ],
      example: '同一请求即使到达两次，也只能生成一条记录。先写一个能复现问题的失败测试，指定一名开发者负责修复，再请审查员验证重试行为和原来的正常流程。部署交给人来操作。',
      link: { label: '在 Agent Teams 中执行任务并跟踪进度', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: 'Paperclip 中的心跳（heartbeat）是什么？',
      answer: '一次心跳就是一次由定时计划、任务分派或其他受支持事件触发的智能体运行。Paperclip 通过这个机制把要处理的工作和相关上下文交给智能体。',
    },
    {
      question: '两款工具都支持不同的智能体运行环境吗？',
      answer: '支持。Paperclip 通过适配器接入。Agent Teams 可以为每名成员选择已配置的运行环境和模型。使用前请分别确认两款工具是否支持你需要的集成和身份验证方式。',
    },
  ],
  docs: [
    { label: '创建团队', doc: 'guide/create-team' },
    { label: '比较服务商与运行环境', doc: 'reference/providers-runtimes' },
    { label: '审查并批准任务', doc: 'guide/review-and-approve' },
  ],
};
