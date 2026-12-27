import type { GuideContent } from '../../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams と Grok Build（旧 Cursor）を比較｜AIチーム開発',
  description:
    'Agent Teams と Grok Build（旧 Cursor）を比較。自律型AIエージェントによるチーム開発でのプロジェクト共有、モデル選択、クラウド実行、コードレビューの違いを解説します。',
  heading: 'Agent Teams と Grok Build（旧 Cursor）の違い',
  intro: [
    'Grok Build は従来の Cursor のコーディングアプリと Grok Build のターミナルインターフェースを統合しています。Projects では、開発者が計画、タスク、作業の背景を共有し、コーディネーターがクラウド上のエージェントに開発作業を割り振ります。',
    'Agent Teams ではリーダーと役割を決め、タスクボードを共有するチームを編成します。メンバーごとに実行環境とモデルを選び、チームをまたいで作業を割り当て、変更が生じたタスク上でレビューできます。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'タスクと進捗状況を表示した Agent Teams のかんばんボード',
  sections: [
    {
      heading: '自律型エージェントに作業を任せる仕組みを比較',
      table: {
        head: ['比較項目', 'Grok Build', 'Agent Teams'],
        rows: [
          ['リーダーへの依頼', 'Project のコーディネーターに機能追加や移行の内容を伝えると、計画を立ててエージェントに作業を割り振ります。', 'チームリーダーに期待する成果を伝え、各メンバーの役割を決め、タスクへの分割をチームに任せます。'],
          ['共同作業の分担', '共有の Project 内で各開発者に専属のコーディネーターが付きます。コーディネーター同士で連絡を取り、メンバー間でプロジェクトの背景や計画を共有できます。', '名前を付けたエージェントチームに作業を割り当てます。メンバーはボードでタスクの担当者と依存関係を共有し、他のチームにも依頼を送れます。'],
          ['モデルと実行環境の選択', '他社製モデルを含め、Grok Build のエージェント実行基盤が対応するモデルから選べます。', 'メンバーごとに実行環境とモデルを選びます。例えば実装担当とレビュー担当に異なる実行環境を指定できます。'],
          ['作業の実行場所', 'Projects は Cloud Agents 上で動作します。手元のパソコンでテストが必要な場合は、コーディネーターがローカルエージェントを起動できます。', 'アプリでプロジェクトを開き、メンバーごとに実行環境を設定します。モデルへのリクエストの送信先は接続するプロバイダーによって決まります。'],
          ['成果のレビュー', 'Agent Review で変更を確認し、差分へのフィードバックを受け取ります。', '変更が生じたタスクを開いて差分を確認し、承認前に変更箇所ごとに採用・却下を選びます。'],
        ],
      },
      sources: [
        { label: 'Grok Build の Projects とコーディネーター', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Grok Build の Agent Review', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Cursor からの移行に関する発表', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Agent Teams の実行環境とモデルの設定', doc: 'reference/providers-runtimes' },
    },
    {
      heading: '両方のツールで同じ改修を試す',
      example:
        '課題一覧にページ送りを追加してください。APIとUIの変更を分け、レスポンス仕様はAPI担当に任せてください。レビュー担当には一覧が空の場合の挙動と、テストの合格を確認してもらってください。変更したファイルと私の判断が必要な点を報告してください。',
      paragraphs: [
        'Grok Build ではリポジトリの Project を開き、コーディネーターに依頼します。起動されたエージェントの作業を追い、差分とテスト結果を確認します。別のエンジニアを招待すると、その人も同じ Project 内で自分のコーディネーターを通じて作業できます。',
        'Agent Teams ではリーダー、API担当、UI担当、レビュー担当を設定します。依頼をタスクカードに分け、レスポンス仕様が確定してからUIのタスクを進めるよう、リーダーに依存関係の設定を頼みます。カードで進捗を追い、承認前にタスクの差分を確認します。',
        '検証用リポジトリで両方を試しましょう。担当者がどこに記録されるか、メンバーがどこで助けを求めるか、完了したタスクの根拠をどれだけ簡単に探せるかを比較します。',
      ],
      link: { label: 'チームへの指示例', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'プロジェクトに合うのはどちら？',
      paragraphs: [
        '普段の開発環境で Project を共有し、クラウドで作業を実行しながらプロジェクトの背景を共有したいチームには Grok Build が向いています。契約プランに Projects が含まれ、リポジトリを Cloud Agents で実行できることを確認しましょう。',
        '複数の実行環境にまたがるチーム、担当者、依存関係を明確にしたい場合は Agent Teams が向いています。タスクが複数の領域に及ぶ場合もチーム間の調整とレビューをまとめて追えます。',
      ],
    },
  ],
  faq: [
    {
      question: 'Cursor は Grok Build に変わったのですか？',
      answer:
        'はい。公式発表によると Cursor は Grok Build のデスクトップアプリになりました。IDE、既存のエージェントセッション、他社製モデルは引き継がれます。Grok Build はウェブやターミナルでも利用できます。',
    },
    {
      question: 'Grok Build では同じプロジェクトで複数のエージェントを使えますか？',
      answer:
        'はい。Project のコーディネーターは複数のエージェントを並行して動かせます。招待された共同作業者には共有の Project 内でそれぞれ専属のコーディネーターが付きます。公式ドキュメントでは Projects は Cloud Agents の機能として紹介されています。',
    },
    {
      question: 'Grok と Grok Build は同じものですか？',
      answer:
        'Grok はモデル群の名称としても使われています。Grok Build は独自のエージェント実行基盤とワークスペースを備え、対応モデルを選べる開発ツールです。別のツールで Grok モデルを選んでも、Grok Build の Projects や Cloud Agents は使えません。',
    },
  ],
  docs: [
    { label: 'Agent Teams でチームを作成する', doc: 'guide/create-team' },
    { label: '作業の実行と進捗の確認', doc: 'guide/run-and-monitor-work' },
    { label: '変更をレビューして承認する', doc: 'guide/review-and-approve' },
  ],
};
