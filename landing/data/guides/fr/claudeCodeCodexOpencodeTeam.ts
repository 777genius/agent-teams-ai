import type { GuideContent } from '../../guidePages';

export const claudeCodeCodexOpencodeTeam: GuideContent = {
  title: 'Claude Code, Codex et OpenCode dans une même équipe',
  description:
    'Faites collaborer Claude Code, Codex et OpenCode. Choisissez un modèle par agent et partagez le tableau des tâches, les messages et la revue de code.',
  heading: 'Réunissez Claude Code, Codex et OpenCode dans une seule équipe',
  intro: [
    'Si vous utilisez plusieurs agents de développement, vous avez sans doute déjà copié un plan depuis un terminal pour le coller dans un autre avant de demander à un troisième agent de vérifier le résultat.',
    'Avec Agent Teams, chaque agent garde son environnement d’exécution et son modèle. Tous partagent les mêmes tâches, les commentaires et les outils de revue.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Choix du fournisseur d’IA et du modèle pour chaque membre de l’équipe',
  sections: [
    {
      heading: 'Quels modèles et quels accès pour chaque environnement ?',
      table: {
        head: ['Environnement', 'Modèles', 'Accès'],
        rows: [
          ['Claude Code', 'Modèles Claude', 'Compte Claude Code ou clé API'],
          ['Codex', 'Modèles OpenAI', 'Compte Codex ou clé API'],
          [
            'OpenCode',
            'Nombreux fournisseurs et serveurs de modèles locaux',
            'Modèle gratuit sans connexion ou accès à un fournisseur compatible',
          ],
        ],
      },
      paragraphs: [
        'Commencez avec l’environnement que vous utilisez déjà. Vérifiez qu’une petite équipe démarre correctement avant d’ajouter un autre environnement.',
      ],
      link: { label: 'Fournisseurs et environnements d’exécution', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Une première répartition des rôles',
      list: {
        items: [
          'Confiez la coordination à un chef d’équipe sur Claude Code ou Codex, selon le fournisseur auquel vous faites le plus confiance.',
          'Utilisez OpenCode pour le développement afin de disposer d’un large choix de modèles.',
          'Pour la revue, choisissez un autre modèle que celui qui écrit le code. Il peut repérer des erreurs qui échappent souvent au premier.',
        ],
      },
      paragraphs: [
        'Un fournisseur unique facilite le diagnostic, mais une limite de requêtes commune peut bloquer toute l’équipe. Diversifier les fournisseurs réduit ce risque au prix de quelques réglages supplémentaires. Voici une configuration pour démarrer.',
      ],
    },
    {
      heading: 'Configurer les agents',
      list: {
        ordered: true,
        items: [
          'Installez l’application. Elle détecte Claude Code, Codex et OpenCode sur votre ordinateur et vous guide pour installer les outils manquants.',
          'Vérifiez votre connexion à chaque fournisseur prévu et la présence du modèle souhaité dans sa liste.',
          'Créez une équipe, puis choisissez le fournisseur et le modèle de chaque membre.',
          'Testez chaque environnement sur une petite tâche pour distinguer les problèmes de configuration des difficultés liées au travail demandé.',
          'Lancez l’équipe au complet et donnez vos consignes au chef d’équipe.',
        ],
      },
      link: { label: 'Configurer les environnements pas à pas', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Comment les agents collaborent-ils ?',
      paragraphs: [
        'Un chef d’équipe sous Claude Code peut confier une tâche à un développeur sous OpenCode et un agent sous Codex peut commenter le résultat. Ils utilisent le même tableau et peuvent échanger des messages.',
        'Vous suivez toute l’équipe au même endroit. Ouvrez une tâche pour trouver son responsable, les commentaires, les journaux et les modifications du code, puis validez le résultat ou demandez une correction.',
        'Voici un exemple de consignes pour une équipe mixte.',
      ],
      example:
        'Chef d’équipe, découpe la refonte de la page des paramètres en petites tâches. Développeur, traite-les une par une et publie les résultats des tests sur chaque fiche. Pour la revue, compare chaque modification à la tâche correspondante et renvoie au développeur tout ce qui dépasse le périmètre fixé.',
      link: { label: 'Déroulement du travail des agents', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Les différences à prévoir',
      list: {
        items: [
          'Les fonctionnalités varient selon l’environnement. Les journaux et les transcriptions sont parfois plus détaillés dans un outil que dans un autre.',
          'Chaque fournisseur conserve ses propres limites de requêtes, conditions d’accès aux modèles et tarifs.',
          'Les noms des modèles sont transmis tels quels. En cas de refus, vérifiez d’abord le nom directement dans l’environnement concerné.',
          'Plusieurs agents qui modifient la même copie de travail risquent de créer des conflits. Les agents OpenCode peuvent utiliser des répertoires de travail Git distincts pour les éviter.',
        ],
      },
      link: { label: 'Git et gestion des répertoires de travail', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Faut-il trois abonnements ?',
      answer:
        'Non. Commencez avec le modèle gratuit d’OpenCode sans inscription ni clé API, ou utilisez l’accès dont vous disposez déjà chez un fournisseur.',
    },
    {
      question: 'Puis-je changer le modèle d’un agent par la suite ?',
      answer:
        'Oui. Vous pouvez modifier le fournisseur et le modèle de chaque membre. Testez le changement sur une petite tâche avant de confier un travail plus important à l’agent.',
    },
    {
      question: 'Puis-je aussi utiliser des modèles locaux ?',
      answer:
        'Oui. OpenCode permet de connecter Ollama, LM Studio, llama.cpp et d’autres serveurs compatibles avec l’API OpenAI. L’application vérifie avant le lancement que le modèle sait appeler des outils.',
    },
  ],
  docs: [
    { label: 'Démarrage rapide', doc: 'guide/quickstart' },
    { label: 'Créer une équipe', doc: 'guide/create-team' },
    { label: 'Revue de code', doc: 'guide/code-review' },
    { label: 'Questions fréquentes', doc: 'reference/faq' },
  ],
};
