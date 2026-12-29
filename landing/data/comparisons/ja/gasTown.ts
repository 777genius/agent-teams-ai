import type { GuideContent } from '../../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams と Gas Town を比較｜AIエージェントによるチーム開発',
  description: 'Agent Teams、Gas Town、Gas City 向け Gastown パックを比較。作業の割り振り、再起動後の作業の継続、Gitによる作業環境の分離、コードレビューの違いを紹介します。',
  heading: 'Agent Teams と Gas Town の違い',
  intro: [
    'どちらのツールでも、調整役に目標を伝え、コーディングエージェントに割り振られた作業を追えます。Gas Town ではリポジトリを rig、追跡対象の課題を bead、課題のまとまりを convoy と呼びます。Agent Teams ではリーダーと名前の付いたメンバーが共有ボード上のタスクを使って、進行中の作業を管理します。',
    'これから Gas Town を導入する場合、開発元は Gas City 向けの Gastown パックを推奨しています。従来の役割を引き継ぎながら、実行方法の選択肢が増えます。README によると、新機能や修正、新しいリリースは Gas City に先に提供されます。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'タスクと進捗状況を表示した Agent Teams のかんばんボード',
  sections: [
    {
      heading: '作業の割り振り、進捗管理、レビューの比較',
      table: {
        head: ['比較項目', 'Gas Town', 'Agent Teams'],
        rows: [
          ['誰が作業を分ける？', 'Mayor が複数の rig にまたがる作業を調整します。関連する bead を convoy にまとめると、一括で進捗を追えます。', 'チームリーダーが目標をタスクに分けて担当者を決め、タスクの更新とダイレクトメッセージを通じて作業を調整します。'],
          ['どこで並行作業を進める？', 'Polecat は Git ワークツリーで作業します。Gas Town が作業状況を記録し、再起動後にエージェントが作業を再開できるようにします。', 'メンバーは作業ディレクトリを共有できます。OpenCode のメンバーには個別の Git ワークツリーを割り当てられます。'],
          ['変更をどう統合する？', 'Refinery が rig のマージキューを管理します。', 'アプリでタスクの差分を開き、変更箇所ごとにレビューして採用する変更を決めます。'],
          ['導入に必要なものは？', '単体版 Gas Town の標準的な手順では Git、Dolt、tmux を使います。Gas City では他の実行方法も選べます。', 'アプリでチームを作成し、各メンバーが使う実行環境とモデルに接続します。'],
        ],
      },
      sources: [
        { label: 'Gas Town の役割、導入手順、convoy の解説', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: 'Gas Town ユーザー向けの Gas City 移行ガイド', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Agent Teams の Git ワークツリー設定', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: '両方の調整役に同じ修正を依頼してみる',
      paragraphs: [
        'パーサーと小規模なテスト一式を含む検証用Gitリポジトリを使います。パーサーの修正と回帰テストをそれぞれ担当者のいるタスクに分けるよう、両方の調整役に依頼します。自分でセッション間の入力データをコピーしなくても、実装担当が失敗した入力をレビュー担当に渡せるか確認しましょう。',
        'Gas Town では convoy 内の bead を確認し、rig で変更の統合を追います。Agent Teams ではタスクボードを開いて各メンバーの担当範囲を確認し、最初の依頼と変更内容を照らし合わせます。実行後に、担当者、失敗したテスト、マージできる状態の変更をそれぞれどれだけ簡単に特定できるか比べましょう。',
      ],
      example: '引用符で囲まれたフィールド内のカンマが保持されるようパーサーを修正してください。1人に実装を、もう1人に回帰テストを任せてください。失敗した入力をそのまま引き継ぎ、テストに合格した記録を残してください。他の解析処理の挙動は変えないでください。',
      link: { label: 'Agent Teams のタスクレビュー手順', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Gas Town と Gas City は同じものですか？',
      answer: 'Gas Town が元のツールです。Gas City は別のプラットフォームで、従来の役割や作業手順を使える Gastown パックを提供しています。Gas Town の開発元は新規導入にこのパックを推奨しています。',
    },
    {
      question: 'Agent Teams ではメンバーごとに異なるモデルや実行環境を割り当てられますか？',
      answer: 'はい。メンバーごとに異なる実行環境とモデルを設定できます。利用できるものは実行環境とプロバイダーへの接続状況によって異なります。',
    },
  ],
  docs: [
    { label: 'エージェントチームを作成する', doc: 'guide/create-team' },
    { label: 'チームへの指示例', doc: 'guide/team-brief-examples' },
    { label: 'プロバイダーと実行環境', doc: 'reference/providers-runtimes' },
  ],
};
