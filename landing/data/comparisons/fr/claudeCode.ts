import type { GuideContent } from '../../guidePages';

export const claudeCode: GuideContent = {
  title: 'Équipes d’agents Claude Code ou application Agent Teams ?',
  description:
    'Comparez les équipes intégrées à Claude Code et l’interface graphique d’Agent Teams pour le choix des modèles, les sessions, les tâches partagées et la revue de code.',
  heading: 'Équipes intégrées à Claude Code ou application de bureau Agent Teams ?',
  intro: [
    'Anthropic propose une fonction expérimentale pour créer des équipes dans Claude Code. Agent Teams est une application de bureau indépendante qui peut réunir Claude Code, Codex et OpenCode. Dans les deux cas, le chef d’équipe et les agents partagent une liste de tâches et peuvent échanger des messages.',
    'Vous utilisez déjà Claude Code dans un terminal et souhaitez confier l’analyse d’un bug à deux agents ? Essayez la fonction intégrée. Si vous voulez ensuite confier la correction à Codex et examiner les modifications sur une fiche, l’application de bureau se prête à ce travail.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Sélection du fournisseur d’IA et du modèle de chaque agent',
  sections: [
    {
      heading: 'Qu’apporte l’interface graphique ?',
      table: {
        head: ['Étape', 'Équipes intégrées à Claude Code', 'Application de bureau Agent Teams'],
        rows: [
          ['Lancer une équipe', 'Activez la fonction expérimentale et demandez à Claude de constituer une équipe dans une session interactive.', 'Ouvrez un projet, créez une équipe, choisissez son responsable et configurez les agents avant le lancement.'],
          ['Choisir les modèles', 'Précisez quel modèle Claude attribuer à un agent en décrivant l’équipe.', 'Choisissez un environnement et un modèle par membre. Un chef d’équipe sous Claude Code peut confier la revue à un agent sous Codex.'],
          ['Suivre une discussion', 'Sélectionnez un agent dans le panneau du terminal ou divisez la fenêtre en volets si le terminal le permet.', 'Consultez les commentaires d’une tâche, écrivez à un membre ou lancez une discussion de groupe.'],
          ['Vérifier le résultat', 'Demandez aux agents de confronter leurs conclusions et au responsable de les résumer. Des hooks peuvent imposer des contrôles en fin de tâche.', 'Consultez le journal d’exécution et les modifications associées à la tâche. Commentez le code ou choisissez les blocs à conserver.'],
        ],
      },
      sources: [
        { label: 'Documentation d’Anthropic sur les équipes d’agents Claude Code', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Environnements et modèles proposés par Agent Teams', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Analyser un bug en lecture seule avec Claude Code',
      paragraphs: [
        'Anthropic indique que le réglage CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 active les équipes. Ouvrez une session interactive Claude Code avec ce réglage et décrivez les rôles. Le mode d’affichage intégré fonctionne dans un seul terminal. Vous pouvez donc faire un essai avant de configurer les volets.',
        'Si deux causes semblent plausibles, demandez à chaque agent de remettre en question l’explication de l’autre. Pour chaque hypothèse, demandez une référence à un fichier et une observation qui permettrait de l’écarter.',
      ],
      example:
        'Crée une équipe pour comprendre pourquoi un filtre enregistré disparaît au rechargement. Un agent suivra l’enregistrement des paramètres dans l’application et l’autre leur restauration par la page. Ne modifiez rien, confrontez vos observations et proposez un test pour départager les deux hypothèses.',
      sources: [
        { label: 'Activer les équipes intégrées', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: 'Modes d’affichage du terminal', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: 'Tester le développement et la revue dans l’application de bureau',
      list: {
        ordered: true,
        items: [
          'Ouvrez un projet Git réservé aux essais. Connectez les environnements prévus et vérifiez que chaque membre a accès à son modèle.',
          'Choisissez un chef d’équipe sous Claude Code, un développeur et un agent chargé de la revue. Si vous souhaitez un second avis, configurez ce dernier avec un autre environnement et un autre modèle.',
          'Demandez au responsable de noter sur une carte le test du filtre qui échoue et le résultat attendu. Réservez la modification des fichiers au développeur.',
          'Demandez à l’agent chargé de la revue de relancer le test après la correction. Ouvrez la carte et comparez le résultat annoncé aux modifications réelles avant de valider.',
        ],
      },
      link: { label: 'Vérifier une tâche dans l’application de bureau', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Quand une seule session suffit-elle ?',
      paragraphs: [
        'Pour une coquille ou une correction évidente sur une ligne, donner des consignes à plusieurs agents peut prendre plus de temps que de vérifier la correction vous-même. Chaque agent actif consomme aussi une partie du quota du modèle. Commencez par une session Claude Code ou le mode solo de l’application, puis ajoutez un agent de revue dès que vous avez une question précise à lui poser.',
      ],
    },
  ],
  faq: [
    {
      question: 'Agent Teams est-elle l’interface graphique officielle de Claude Code proposée par Anthropic ?',
      answer:
        'Non. Cette application open source indépendante possède ses propres outils de configuration des équipes, son tableau de tâches et son interface de revue. Claude Code fait partie des environnements compatibles.',
    },
    {
      question: 'Les équipes intégrées à Claude Code exigent-elles tmux ?',
      answer:
        'Non. Vous pouvez sélectionner les agents depuis le terminal principal. Pour séparer les volets, Anthropic décrit les options offertes par tmux et iTerm2.',
    },
    {
      question: 'Puis-je conserver mon compte Claude Code dans l’application de bureau ?',
      answer:
        'Oui. L’application accepte une connexion Claude Code existante ou une clé API. Les limites et tarifs du fournisseur restent applicables. Un agent qui utilise un autre environnement doit disposer des accès correspondants.',
    },
  ],
  docs: [
    { label: 'Configurer Claude Code', doc: 'guide/runtime-setup' },
    { label: 'Créer votre première équipe', doc: 'guide/create-team' },
    { label: 'Examiner les modifications du code', doc: 'guide/code-review' },
  ],
};
