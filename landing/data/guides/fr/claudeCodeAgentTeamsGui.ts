import type { GuideContent } from '../../guidePages';

export const claudeCodeAgentTeamsGui: GuideContent = {
  title: 'Interface graphique pour équipes d’agents Claude Code',
  description:
    'Pilotez vos agents Claude Code dans une application gratuite pour macOS, Windows et Linux. Retrouvez tâches, messages, journaux et modifications dans une fenêtre.',
  heading: 'Une interface graphique pour vos équipes d’agents Claude Code',
  intro: [
    'Une session Claude Code se suit facilement dans un terminal. Quand plusieurs agents travaillent sur le même projet, comment savoir qui fait quoi, qui attend une réponse et ce qui a changé dans le code ?',
    'Agent Teams rassemble ces informations dans une application de bureau libre et gratuite, indépendante de Claude Code. Claude Code continue de fonctionner sur votre ordinateur et de communiquer avec le fournisseur du modèle. Agent Teams y ajoute un chef d’équipe, des agents aux rôles définis, un tableau de tâches, une messagerie, des journaux et des outils de revue de code.',
  ],
  screenshot: 'screenshots/8.png',
  screenshotAlt: 'Détails d’une tâche avec ses pièces jointes et ses journaux d’exécution',
  sections: [
    {
      heading: 'Que permet l’interface ?',
      list: {
        items: [
          'Suivez les tâches sur un tableau Kanban que les agents actualisent au fil du travail.',
          'Ouvrez une tâche pour consulter sa description, son responsable, les commentaires, les pièces jointes et les journaux d’exécution.',
          'Écrivez directement au chef d’équipe ou à un agent, ou lancez une discussion de groupe.',
          'Examinez les modifications liées à une tâche, puis acceptez ou refusez chaque bloc de code ou laissez un commentaire.',
          'Si un agent ne démarre pas, consultez son état et les diagnostics. Lorsque l’outil le permet, relancez cet agent seul sans redémarrer toute l’équipe.',
          'Repérez les services lancés en arrière-plan par les agents, ouvrez leurs URL et arrêtez-les si nécessaire.',
        ],
      },
      link: { label: 'Suivre le travail des agents dans l’application', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Configurer une équipe Claude Code',
      list: {
        ordered: true,
        items: [
          'Installez l’application et ouvrez le dossier du projet à confier aux agents. Privilégiez un dépôt Git, car la revue des modifications repose sur Git.',
          'Laissez l’application détecter Claude Code. Si nécessaire, connectez-vous depuis l’application ou exécutez « claude auth login » dans un terminal.',
          'Créez une équipe de trois agents pour diriger, développer et relire le code. Choisissez un modèle Claude pour chacun ou conservez celui défini par défaut dans Claude Code.',
          'Déterminez le degré d’autonomie des agents. Par défaut, les appels aux outils sont approuvés automatiquement. Désactivez cette option dans les paramètres de lancement pour valider chaque demande si l’environnement choisi le permet.',
          'Lancez l’équipe et indiquez au chef d’équipe le résultat attendu.',
        ],
      },
      link: { label: 'Configurer Claude Code', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Donner au chef d’équipe un objectif facile à découper',
      paragraphs: [
        'Le chef d’équipe transforme votre objectif en tâches. La précision des consignes compte donc plus que le nombre d’agents. Décrivez le résultat attendu, le code concerné, ce qui doit rester intact et les vérifications à effectuer.',
      ],
      example:
        'Ajoute un export CSV à la page des rapports. Limite les modifications au module des rapports et ne touche pas à l’authentification. Demande à l’agent chargé de la revue de tester l’export avec un gros fichier. Consulte-moi avant d’élargir le périmètre et envoie-moi le résultat du test dès qu’il est disponible.',
      link: { label: 'Autres exemples de consignes', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Quand faire appel à une équipe ?',
      paragraphs: [
        'Une équipe est utile pour mener plusieurs tâches indépendantes en parallèle ou pour faire vérifier le travail d’un agent par un autre. Elle consomme davantage de jetons qu’un seul agent et deux agents peuvent se gêner en modifiant le même fichier.',
        'Pour une petite correction, choisissez le mode solo. Cette équipe d’un seul agent conserve le tableau, les journaux et la revue de code. Vous pourrez ajouter des agents si la tâche prend de l’ampleur.',
      ],
    },
    {
      heading: 'Où va votre code ?',
      paragraphs: [
        'Les équipes, tâches et messages restent sur votre ordinateur. Aucun serveur distant d’Agent Teams ne conserve votre code. Claude Code envoie toutefois vos instructions et le contenu des fichiers nécessaires au fournisseur du modèle, selon les conditions de ce dernier.',
      ],
      link: { label: 'Confidentialité et données locales', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'S’agit-il de la fonctionnalité d’équipes intégrée à Claude Code ?',
      answer:
        'Non. Agent Teams est une application de bureau indépendante et open source. Claude Code fait partie des environnements qu’elle prend en charge. Elle dispose de son propre tableau, de sa messagerie et de ses outils de revue.',
    },
    {
      question: 'Puis-je utiliser mon accès Claude actuel ?',
      answer:
        'Oui. Utilisez votre compte Claude Code ou une clé API. L’application est gratuite. Le fournisseur fixe les limites et les tarifs d’utilisation de Claude.',
    },
    {
      question: 'Tous les agents doivent-ils utiliser Claude ?',
      answer:
        'Non. Toute l’équipe peut utiliser Claude Code, mais vous pouvez aussi attribuer à certains agents un modèle via Codex ou OpenCode.',
    },
  ],
  docs: [
    { label: 'Démarrage rapide', doc: 'guide/quickstart' },
    { label: 'Créer une équipe', doc: 'guide/create-team' },
    { label: 'Revue de code', doc: 'guide/code-review' },
    { label: 'Dépannage', doc: 'guide/troubleshooting' },
  ],
};
