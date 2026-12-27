import type { GuideContent } from '../../guidePages';

export const claudeCode: GuideContent = {
  title: 'Claude Code のエージェントチーム機能と Agent Teams のデスクトップアプリを比較',
  description:
    'Claude Code 標準のエージェントチーム機能と Agent Teams のGUIを比較。ターミナルの使い方、モデルの選択、タスクの共有、差分レビューの違いを具体例で紹介します。',
  heading: 'Claude Code のエージェントチーム機能と Agent Teams アプリの違い',
  intro: [
    'Anthropic は Claude Code に実験的なチーム機能を搭載しています。Agent Teams は Claude Code、Codex、OpenCode を併用できる独立したデスクトップアプリです。どちらでもリーダーとメンバーがタスク一覧を共有し、メッセージを交換できます。',
    '普段からターミナルで Claude Code を使っていて、2人のメンバーにバグの調査を頼みたいなら、まずは標準機能を試してみましょう。修正を Codex に任せてタスクカード上で変更内容を確認したい場合は、デスクトップアプリが向いています。',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'メンバーごとにAIプロバイダーとモデルを選ぶ画面',
  sections: [
    {
      heading: 'GUIを選ぶと作業の流れはどう変わる？',
      table: {
        head: ['作業', 'Claude Code の標準チーム機能', 'Agent Teams デスクトップアプリ'],
        rows: [
          ['チームの起動', '実験的な機能を有効にして、対話型セッションで Claude にチーム編成を依頼します。', 'プロジェクトを開いてチームを作成し、リーダーの選択とメンバーの設定を済ませてから起動します。'],
          ['モデルの選択', 'チーム構成を伝えるときに、メンバーが使う Claude のモデルを指定します。', 'メンバーごとに実行環境とモデルを選びます。Claude Code のリーダーと Codex のレビュー担当を組み合わせられます。'],
          ['議論の確認', 'ターミナルのエージェントパネルでメンバーを選ぶか、対応するターミナルで画面を分割します。', 'タスクのコメントを読んだり、メンバーに直接メッセージを送ったり、グループチャットを始めたりできます。'],
          ['結果の確認', 'レビュー担当同士で調査結果を照合し、リーダーに要約を依頼します。フックを使ってタスク完了時にチェックを必須にできます。', '実行ログを読み、タスクの差分をレビューします。コメントを残し、変更箇所ごとに採用するかどうかを決められます。'],
        ],
      },
      sources: [
        { label: 'Anthropic 公式ドキュメント：Claude Code のエージェントチーム', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Agent Teams で選べる実行環境とモデル', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Claude Code の標準機能でコードを変更せずに調査する',
      paragraphs: [
        'Anthropic のドキュメントによると、CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 を設定するとチーム機能が有効になります。この設定で Claude Code の対話型セッションを起動し、役割を伝えます。インプロセス表示なら1つのターミナルで動くので、画面分割を設定する前に試せます。',
        'バグの原因が2つ考えられる場合は、調査担当に互いの仮説を検証してもらいましょう。それぞれの仮説について、該当ファイルと、仮説を否定できる観察結果を1つ挙げるように頼みます。',
      ],
      example:
        '保存したフィルターが再読み込み後に消える原因を調べるチームを作ってください。1人はアプリが設定を書き込む処理を、もう1人はページが設定を復元する処理を追ってください。ファイルを変更せずに調査し、結果を共有して、2つの原因を切り分けられるテストを1つ提案してください。',
      sources: [
        { label: '標準のチーム機能を有効にする方法', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: 'ターミナルの表示モード', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: 'デスクトップアプリで実装とレビューを試す',
      list: {
        ordered: true,
        items: [
          '検証用のGitプロジェクトを開きます。使う予定の実行環境に接続し、各メンバーがモデルを利用できるか確認します。',
          'Claude Code のリーダー、実装担当1人、レビュー担当を選びます。別のモデルにも変更を評価してほしい場合は、レビュー担当に異なる実行環境を割り当てます。',
          '失敗するフィルターのテストと期待する結果をカードに書くようリーダーに依頼します。対象ファイルの編集は実装担当だけに任せます。',
          '修正後にレビュー担当にテストを実行してもらいます。承認前にカードを開き、報告された結果と実際の差分を照合します。',
        ],
      },
      link: { label: 'デスクトップアプリでタスクをレビューする', doc: 'guide/review-and-approve' },
    },
    {
      heading: '1つのセッションで十分な場合',
      paragraphs: [
        '誤字の修正や変更箇所が明らかな1行だけの修正では、複数のエージェントに説明するより自分で結果を確認するほうが早いこともあります。稼働中のメンバーごとにモデルの利用枠も消費します。まずは Claude Code の単独セッションかアプリのソロモードで始め、確認したい点が具体的になったらレビュー担当を追加しましょう。',
      ],
    },
  ],
  faq: [
    {
      question: 'Agent Teams は Anthropic 公式の Claude Code 用GUIですか？',
      answer:
        'いいえ。チーム設定、タスクボード、レビュー画面を独自に備えたオープンソースアプリです。Claude Code は接続できる実行環境の1つです。',
    },
    {
      question: 'Claude Code 標準のチーム機能には tmux が必要ですか？',
      answer:
        'いいえ。メインのターミナル内でメンバーを選択できます。画面を分割したい場合は、Anthropic が tmux と iTerm2 を使う方法を案内しています。',
    },
    {
      question: 'デスクトップアプリでも今の Claude Code のログイン情報を使えますか？',
      answer:
        'はい。既存のログイン情報かAPIキーで Claude Code を利用できます。プロバイダーの利用上限と料金は引き続き適用されます。別の実行環境を使うメンバーには、その環境でのアクセス権が必要です。',
    },
  ],
  docs: [
    { label: 'Claude Code の設定', doc: 'guide/runtime-setup' },
    { label: '最初のチームを作成する', doc: 'guide/create-team' },
    { label: 'コードの変更をレビューする', doc: 'guide/code-review' },
  ],
};
