import { comparisonPages, isGuideLocale, guidePages, type GuideLocale, type GuidePagePath } from './guidePages';
import { getLocalizedPagePath } from './i18n';

type GuideUi = {
  guides: string;
  author: string;
  privacy: string;
  downloadFree: string;
  source: string;
  questions: string;
  tryTask: string;
  setup: string;
  download: string;
  docs: string;
  related: string;
};

const copy: Record<GuideLocale, GuideUi> = {
  en: {
    guides: 'Guides',
    author: 'Author',
    privacy: 'Privacy',
    downloadFree: 'Download for free',
    source: 'View the source on GitHub',
    questions: 'Common questions',
    tryTask: 'Try it on one small task',
    setup: 'Agent Teams runs on macOS, Windows and Linux. You do not need an Agent Teams account, and you can start with a free model that needs no signup, API key or credit card.',
    download: 'Download Agent Teams',
    docs: 'Read the docs',
    related: 'Related pages',
  },
  ja: {
    guides: 'ガイド', author: '作者', privacy: 'プライバシー',
    downloadFree: '無料でダウンロード', source: 'GitHubでソースコードを見る',
    questions: 'よくある質問', tryTask: '小さなタスクから試してみましょう',
    setup: 'Agent Teams は macOS、Windows、Linux に対応しています。Agent Teams のアカウントは不要です。登録も API キーもクレジットカードも必要ない無料モデルで始められます。',
    download: 'Agent Teams をダウンロード', docs: 'ドキュメントを読む', related: '関連ガイド',
  },
  zh: {
    guides: '使用指南', author: '作者', privacy: '隐私政策',
    downloadFree: '免费下载', source: '在 GitHub 上查看源代码',
    questions: '常见问题', tryTask: '从一个小任务开始',
    setup: 'Agent Teams 支持 macOS、Windows 和 Linux，无需创建 Agent Teams 账号。你可以先试用免费模型，无需注册、API 密钥或信用卡。',
    download: '下载 Agent Teams', docs: '阅读文档', related: '相关指南',
  },
  ru: {
    guides: 'Руководства',
    author: 'Автор',
    privacy: 'Конфиденциальность',
    downloadFree: 'Скачать бесплатно',
    source: 'Исходный код на GitHub',
    questions: 'Частые вопросы',
    tryTask: 'Начните с небольшой задачи',
    setup: 'Agent Teams работает на macOS, Windows и Linux. Аккаунт в Agent Teams не нужен. Для старта можно выбрать бесплатную модель без регистрации, ключа API и банковской карты.',
    download: 'Скачать Agent Teams',
    docs: 'Документация',
    related: 'По теме',
  },
  es: {
    guides: 'Guías',
    author: 'Autor',
    privacy: 'Privacidad',
    downloadFree: 'Descargar gratis',
    source: 'Ver el código fuente en GitHub',
    questions: 'Preguntas frecuentes',
    tryTask: 'Empieza con una tarea sencilla',
    setup: 'Agent Teams funciona en macOS, Windows y Linux. No necesitas una cuenta de Agent Teams. Puedes empezar con un modelo gratuito sin registrarte, sin clave de API y sin tarjeta de crédito.',
    download: 'Descargar Agent Teams',
    docs: 'Consultar la documentación',
    related: 'Guías relacionadas',
  },
  de: {
    guides: 'Anleitungen',
    author: 'Autor',
    privacy: 'Datenschutz',
    downloadFree: 'Kostenlos herunterladen',
    source: 'Quellcode auf GitHub ansehen',
    questions: 'Häufige Fragen',
    tryTask: 'Beginne mit einer kleinen Aufgabe',
    setup: 'Agent Teams läuft auf macOS, Windows und Linux. Du brauchst kein Konto bei Agent Teams. Für den Einstieg gibt es ein kostenloses Modell ohne Registrierung, API-Schlüssel oder Kreditkarte.',
    download: 'Agent Teams herunterladen',
    docs: 'Dokumentation lesen',
    related: 'Weitere Anleitungen',
  },
  fr: {
    guides: 'Guides',
    author: 'Auteur',
    privacy: 'Confidentialité',
    downloadFree: 'Télécharger gratuitement',
    source: 'Voir le code source sur GitHub',
    questions: 'Questions fréquentes',
    tryTask: 'Commencez par une petite tâche',
    setup: 'Agent Teams fonctionne sous macOS, Windows et Linux. Aucun compte Agent Teams n’est nécessaire. Vous pouvez commencer avec un modèle gratuit sans inscription, clé API ni carte bancaire.',
    download: 'Télécharger Agent Teams',
    docs: 'Consulter la documentation',
    related: 'Guides associés',
  },
};

const translatedLinks: Record<Exclude<GuideLocale, 'en'>, Record<GuidePagePath, [label: string, summary: string]>> = {
  ja: {
    '/claude-code-agent-teams-gui': ['Claude Code チームの GUI', 'デスクトップから Claude Code のエージェントチームを指揮します。'],
    '/multi-agent-kanban': ['複数の AI エージェント向けカンバン', 'エージェントが作業に合わせてタスクを更新します。'],
    '/ai-agent-orchestration-app': ['AI エージェントのオーケストレーション', '作業を分担し、進捗を調整して結果を確認します。'],
    '/claude-code-codex-opencode-team': ['Claude Code・Codex・OpenCode', 'メンバーごとに実行環境とモデルを選びます。'],
  },
  zh: {
    '/claude-code-agent-teams-gui': ['Claude Code 智能体团队图形界面', '在桌面窗口中管理 Claude Code 智能体团队。'],
    '/multi-agent-kanban': ['多智能体任务看板', '编程智能体会随工作进度更新任务。'],
    '/ai-agent-orchestration-app': ['AI 智能体编排工具', '分配任务、协调多个智能体并检查工作成果。'],
    '/claude-code-codex-opencode-team': ['Claude Code、Codex 和 OpenCode', '为每位成员选择运行环境和模型。'],
  },
  ru: {
    '/claude-code-agent-teams-gui': ['Интерфейс для команд Claude Code', 'Управляйте командой агентов Claude Code в одном окне.'],
    '/multi-agent-kanban': ['Канбан-доска для ИИ-агентов', 'Агенты сами обновляют карточки задач по ходу работы.'],
    '/ai-agent-orchestration-app': ['Оркестрация ИИ-агентов', 'Распределяйте задачи между агентами, координируйте работу и проверяйте результат.'],
    '/claude-code-codex-opencode-team': ['Claude Code + Codex + OpenCode', 'Выберите для каждого участника свою среду выполнения и модель.'],
  },
  es: {
    '/claude-code-agent-teams-gui': ['Interfaz para equipos de Claude Code', 'Dirige un equipo de agentes de Claude Code desde una sola ventana.'],
    '/multi-agent-kanban': ['Tablero kanban para agentes', 'Los agentes de programación actualizan sus tareas a medida que avanzan.'],
    '/ai-agent-orchestration-app': ['Orquestación de agentes de IA', 'Reparte las tareas entre varios agentes, coordina el trabajo y revisa los resultados.'],
    '/claude-code-codex-opencode-team': ['Claude Code + Codex + OpenCode', 'Elige un entorno de ejecución y un modelo para cada agente.'],
  },
  de: {
    '/claude-code-agent-teams-gui': ['Oberfläche für Claude Code-Teams', 'Steuere ein Team von Claude Code-Agenten in einem einzigen Fenster.'],
    '/multi-agent-kanban': ['Kanban-Board für KI-Agenten', 'Programmieragenten aktualisieren ihre Aufgaben direkt auf dem Board.'],
    '/ai-agent-orchestration-app': ['Orchestrierung von KI-Agenten', 'Verteile Aufgaben auf mehrere Agenten, koordiniere ihre Arbeit und prüfe die Ergebnisse.'],
    '/claude-code-codex-opencode-team': ['Claude Code + Codex + OpenCode', 'Wähle für jedes Teammitglied eine eigene Laufzeitumgebung und ein Modell.'],
  },
  fr: {
    '/claude-code-agent-teams-gui': ['Interface pour les équipes Claude Code', 'Pilotez une équipe d’agents Claude Code depuis une seule fenêtre.'],
    '/multi-agent-kanban': ['Tableau kanban multi-agents', 'Les agents de programmation mettent à jour leurs tâches au fil du travail.'],
    '/ai-agent-orchestration-app': ['Orchestration d’agents IA', 'Répartissez les tâches entre plusieurs agents, coordonnez leur travail et vérifiez les résultats.'],
    '/claude-code-codex-opencode-team': ['Claude Code + Codex + OpenCode', 'Choisissez un environnement d’exécution et un modèle pour chaque agent.'],
  },
};

export function getGuideUi(language: string) {
  const locale = isGuideLocale(language) ? language : 'en';
  const pages = guidePages.map((page) => {
    if (locale === 'en') return page;
    const [label, summary] = translatedLinks[locale][page.path];
    return { path: getLocalizedPagePath(page.path, locale), label, summary };
  });
  return { locale, pages: locale === 'en' ? [...pages, ...comparisonPages] : pages, ...copy[locale] };
}
