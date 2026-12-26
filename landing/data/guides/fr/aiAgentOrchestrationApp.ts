import type { GuideContent } from '../../guidePages';

export const aiAgentOrchestrationApp: GuideContent = {
  title: 'Application d’orchestration d’agents IA | Agent Teams',
  description:
    'Orchestrez vos agents IA sur macOS, Windows et Linux. Répartissez les rôles, suivez les tâches et validez les résultats dans une application libre et gratuite.',
  heading: 'Orchestrez vos agents IA depuis votre ordinateur',
  intro: [
    'Pour coordonner des agents de développement, il faut décomposer un objectif, répartir les tâches, transmettre les résultats, repérer les blocages et décider quand le travail est terminé.',
    'Avec Agent Teams, vous pilotez ce travail dans une fenêtre sur votre ordinateur. Décrivez le résultat attendu au chef d’équipe. Il délègue les tâches, vous présente les résultats, signale les blocages et vous consulte pour les décisions que vous souhaitez prendre vous-même.',
  ],
  screenshot: 'screenshots/2.png',
  screenshotAlt: 'Organigramme des équipes avec les agents et les tâches en cours',
  sections: [
    {
      heading: 'De l’objectif au résultat',
      list: {
        ordered: true,
        items: [
          'Indiquez au chef d’équipe le résultat attendu, les limites à respecter et les vérifications à effectuer.',
          'Il crée les tâches et les attribue aux agents selon leur rôle.',
          'Les agents travaillent en parallèle, échangent des messages et mettent leurs tâches à jour.',
          'Un agent chargé de la revue vérifie le résultat et demande les corrections nécessaires.',
          'Le chef d’équipe résume le travail accompli et vous consulte si une décision dépasse le cadre fixé.',
        ],
      },
      link: { label: 'De l’installation à la première tâche déléguée', doc: 'guide/quickstart' },
    },
    {
      heading: 'Répartir les rôles et coordonner plusieurs équipes',
      paragraphs: [
        'Commencez avec trois agents pour diriger l’équipe, développer et relire le code. Vous verrez ainsi comment se passent la délégation et la revue. Une équipe peut compter jusqu’à 30 agents. Chaque agent supplémentaire génère davantage de journaux, consomme des ressources chez le fournisseur et augmente le risque de conflits.',
        'Sur un grand projet, un agent peut interroger une autre équipe sur une dépendance et transmettre la réponse à ses collègues. Regroupez les équipes par service ou par projet et consultez leur état ainsi que la progression des tâches sur une carte actualisée en direct.',
      ],
      link: { label: 'Créer une équipe', doc: 'guide/create-team' },
    },
    {
      heading: 'Régler le degré d’autonomie des agents',
      paragraphs: [
        'Laissez les agents traiter seuls les modifications courantes et renforcez le contrôle pour le code sensible, les opérations Git ou la publication de versions.',
      ],
      list: {
        items: [
          'Pour les outils compatibles, validez les actions une par une ou automatiquement. Vérifiez ce réglage avant le premier lancement, car la validation automatique est activée par défaut.',
          'Recevez une notification dès qu’une tâche se termine, qu’un agent attend une réponse ou qu’une erreur survient.',
          'Retrouvez sur la page Attention les tâches et les messages non lus qui nécessitent votre intervention, toutes équipes confondues.',
          'Fixez des budgets mensuels en jetons ou en coût estimé et configurez des alertes.',
        ],
      },
      link: { label: 'Canaux de notification', doc: 'guide/notification-channels' },
    },
    {
      heading: 'Planifier les tâches récurrentes',
      paragraphs: [
        'Programmez le lancement d’un agent ou d’une équipe entière, en précisant au besoin la fréquence et le fuseau horaire. Chaque calendrier affiche les prochaines exécutions et conserve l’historique. Les modèles d’équipe permettent de réutiliser les rôles et les consignes sans reprendre les anciennes tâches ou conversations.',
      ],
    },
    {
      heading: 'Pourquoi une application de bureau ?',
      paragraphs: [
        'Vos projets, outils et comptes sont déjà sur votre ordinateur. Agent Teams détecte les installations de Claude Code, Codex et OpenCode, lit le projet local et conserve les données des équipes sur le disque. Le terminal, l’éditeur de code et la vue des modifications partagent la même fenêtre.',
        'Un agent qui utilise un modèle hébergé envoie le contexte nécessaire au fournisseur. Si vous préférez exécuter les modèles sur votre propre matériel, connectez un serveur local comme Ollama ou LM Studio et choisissez un modèle capable d’appeler des outils.',
      ],
      link: { label: 'Quelles données restent sur votre ordinateur ?', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'L’application sert-elle uniquement à programmer ?',
      answer:
        'Non. Elle sert aussi à gérer des projets. Certains modèles d’équipe intégrés couvrent la vente, l’assistance, les opérations et la formation.',
    },
    {
      question: 'Combien coûte Agent Teams ?',
      answer:
        'L’application est libre et gratuite. Vous pouvez commencer avec un modèle gratuit sans inscription ni clé API. Pour un modèle payant, le fournisseur que vous connectez vous facture directement.',
    },
    {
      question: 'Que faire si un agent se bloque ?',
      answer:
        'Consultez son état pour accéder au diagnostic, envoyez-lui un message ou redémarrez-le. Si le travail semble à l’arrêt, l’application peut aussi envoyer un bref rappel en limitant la fréquence des relances.',
    },
  ],
  docs: [
    { label: 'Installation', doc: 'guide/installation' },
    { label: 'Déroulement du travail des agents', doc: 'guide/agent-workflow' },
    { label: 'Exemples de consignes pour une équipe', doc: 'guide/team-brief-examples' },
    { label: 'Intégration MCP', doc: 'guide/mcp-integration' },
  ],
};
