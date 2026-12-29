import type { GuideContent } from '../../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams ou Grok Build (anciennement Cursor) ?',
  description:
    'Comparez Agent Teams et Grok Build pour le développement autonome, les projets partagés, le choix des modèles, l’exécution dans le cloud et la revue de code.',
  heading: 'Agent Teams ou Grok Build (anciennement Cursor) ?',
  intro: [
    'Grok Build réunit l’ancienne application de développement Cursor et l’interface en terminal de Grok Build. La fonction Projects permet de partager plans, tâches et contexte tandis que les coordinateurs délèguent le développement à des agents dans le cloud.',
    'Agent Teams regroupe les agents en équipes avec un responsable, des rôles définis et un tableau partagé. Vous pouvez choisir un environnement et un modèle par membre, répartir le travail entre équipes et examiner les modifications depuis la tâche d’origine.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tableau Kanban d’Agent Teams avec les tâches et leur statut',
  sections: [
    {
      heading: 'Comment chaque outil organise-t-il le travail autonome ?',
      table: {
        head: ['Étape', 'Grok Build', 'Agent Teams'],
        rows: [
          ['Donner les consignes', 'Décrivez une fonctionnalité ou une migration au coordinateur du projet. Il planifie le travail et le délègue aux agents.', 'Fixez un objectif au chef d’équipe, définissez les rôles des agents et laissez l’équipe répartir le travail en tâches.'],
          ['Répartir le travail entre collaborateurs', 'Chaque personne dispose de son propre coordinateur dans le projet partagé. Les coordinateurs peuvent communiquer et les membres partagent le contexte et les plans du projet.', 'Confiez le travail à des équipes d’agents nommées. Les membres voient les responsables et les dépendances sur un tableau et peuvent solliciter d’autres équipes.'],
          ['Choisir les modèles et environnements', 'Sélectionnez un modèle compatible avec le moteur d’exécution de Grok Build, y compris parmi les modèles tiers.', 'Choisissez un environnement et un modèle par agent. Le développement et la revue peuvent ainsi se faire dans deux environnements différents.'],
          ['Choisir le lieu d’exécution', 'Les projets s’exécutent sur Cloud Agents. Un coordinateur peut lancer un agent local pour effectuer des tests sur votre ordinateur.', 'Ouvrez un projet dans l’application et configurez l’environnement de chaque membre. Le fournisseur connecté détermine où partent les requêtes au modèle.'],
          ['Vérifier le travail', 'Utilisez Agent Review pour examiner les modifications et obtenir des commentaires sur les différences.', 'Ouvrez la tâche à l’origine des modifications, examinez les différences et acceptez ou refusez chaque bloc avant validation.'],
        ],
      },
      sources: [
        { label: 'Projets et coordinateurs dans Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Revue de code avec Agent Review dans Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Annonce du passage de Cursor à Grok Build', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Configurer les environnements et les modèles dans Agent Teams', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Effectuer la même migration avec les deux outils',
      example:
        'Ajoute la pagination à la liste des tickets. Sépare les modifications de l’API de celles de l’interface. Confie le contrat de réponse au responsable de l’API et demande à un agent de revue de vérifier le cas d’une liste vide et de confirmer la réussite des tests. Présente-moi les fichiers modifiés et les décisions qui nécessitent mon avis.',
      paragraphs: [
        'Dans Grok Build, ouvrez un projet pour le dépôt et transmettez les consignes au coordinateur. Suivez les agents qu’il lance, puis examinez les modifications et les résultats des tests. Un autre développeur invité peut travailler avec son propre coordinateur dans le même projet.',
        'Dans Agent Teams, configurez un responsable, deux développeurs pour l’API et l’interface et un agent de revue. Demandez au responsable de créer les cartes et de faire dépendre la tâche d’interface de la validation du contrat de réponse. Suivez les cartes et vérifiez les modifications de chaque tâche avant de les approuver.',
        'Faites cet essai sur un dépôt temporaire. Observez comment chaque outil consigne les responsabilités, où les agents demandent de l’aide et avec quelle facilité vous retrouvez les éléments qui justifient la clôture d’une tâche.',
      ],
      link: { label: 'Exemples de consignes pour une équipe', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Quelle méthode convient à votre projet ?',
      paragraphs: [
        'Grok Build convient aux équipes qui souhaitent partager un projet de développement, exécuter le travail dans le cloud et garder le contexte du projet dans leur environnement habituel. Vérifiez que votre abonnement inclut Projects et que votre dépôt fonctionne sur Cloud Agents.',
        'Agent Teams convient aux projets qui exigent des équipes, des responsables et des dépendances clairement définis dans plusieurs environnements. Vous pouvez aussi y suivre la revue et la coordination entre équipes lorsqu’une tâche touche plusieurs domaines.',
      ],
    },
  ],
  faq: [
    {
      question: 'Cursor est-il devenu Grok Build ?',
      answer:
        'Oui. Selon l’annonce officielle, Cursor est devenu l’application de bureau Grok Build. L’environnement de développement, les sessions d’agents existantes et les modèles tiers sont conservés. Grok Build propose aussi des interfaces web et en terminal.',
    },
    {
      question: 'Plusieurs agents peuvent-ils travailler sur le même projet dans Grok Build ?',
      answer:
        'Oui. Un coordinateur peut lancer plusieurs agents en parallèle et chaque collaborateur invité dispose de son propre coordinateur dans le projet partagé. La documentation officielle présente Projects comme une fonctionnalité de Cloud Agents.',
    },
    {
      question: 'Grok et Grok Build désignent-ils la même chose ?',
      answer:
        'Grok désigne aussi une famille de modèles. Grok Build est un outil de développement avec son propre moteur d’exécution des agents, son espace de travail et ses modèles compatibles. Choisir un modèle Grok dans un autre outil ne donne pas accès à Projects ni à Cloud Agents.',
    },
  ],
  docs: [
    { label: 'Créer une équipe dans Agent Teams', doc: 'guide/create-team' },
    { label: 'Lancer et suivre le travail', doc: 'guide/run-and-monitor-work' },
    { label: 'Vérifier et approuver les modifications', doc: 'guide/review-and-approve' },
  ],
};
