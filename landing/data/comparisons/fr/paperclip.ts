import type { GuideContent } from '../../guidePages';

export const paperclip: GuideContent = {
  title: 'Agent Teams ou Paperclip pour orchestrer vos agents IA ?',
  description: 'Comparez Paperclip et Agent Teams pour le suivi des objectifs, la planification, les budgets, la collaboration en direct et la revue du code par tâche.',
  heading: 'Agent Teams ou Paperclip ?',
  intro: [
    'Paperclip centralise la gestion des objectifs, des agents, des tickets attribués et des dépenses d’une organisation. Agent Teams offre au chef d’équipe et aux agents un espace commun pour répartir le travail, échanger des messages et vérifier les modifications en cours de projet.',
    'Les deux outils permettent de déléguer aux agents. La différence tient surtout à ce que vous supervisez au quotidien. Paperclip met l’accent sur le pilotage des activités dans toute l’organisation. Agent Teams facilite le suivi des échanges entre agents et la vérification des résultats pendant que l’équipe travaille.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tableau Kanban avec les messages de l’équipe et les tâches des agents',
  sections: [
    {
      heading: 'Comment le travail s’organise-t-il ?',
      table: {
        head: ['Question', 'Paperclip', 'Agent Teams'],
        rows: [
          ['Comment structurer le travail ?', 'Objectifs de l’entreprise, projets, rôles dans l’organigramme et tickets attribués.', 'Objectifs de l’équipe, responsables et agents nommés, tâches liées sur un tableau partagé.'],
          ['Quand un agent intervient-il ?', 'Les heartbeats peuvent réveiller un agent à heure fixe, après une attribution ou à la suite d’une relance.', 'Pendant la session, le chef d’équipe délègue les tâches et les agents mettent à jour leurs fiches et se transmettent des messages.'],
          ['Comment maîtriser les dépenses ?', 'Définissez des budgets par entreprise, agent ou projet. Les dépenses déclarées peuvent déclencher des alertes et des pauses au franchissement d’un seuil.', 'Consultez la consommation de jetons et le coût lorsque l’environnement les communique. Utilisez les réglages budgétaires disponibles pour votre configuration.'],
          ['Comment vérifier le travail ?', 'Consultez l’historique des discussions sur les tickets, les livrables et les étapes de validation configurées.', 'Examinez les modifications depuis la tâche et acceptez, refusez ou commentez chaque bloc de code concerné.'],
        ],
      },
      sources: [
        { label: 'Organisation, tâches et heartbeats de Paperclip', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Coûts et gestion des budgets dans Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Validations dans Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Revue de code dans Agent Teams', doc: 'guide/code-review' },
    },
    {
      heading: 'Choisir selon le travail à superviser',
      paragraphs: [
        'Pour des interventions de maintenance hebdomadaires, Paperclip permet d’attribuer des rôles durables, de réveiller les agents à l’arrivée d’une tâche, de suivre les dépenses déclarées et d’exiger une validation avant toute modification sensible.',
        'Pour une séance de débogage d’un après-midi, essayez Agent Teams dans un petit dépôt de test. Demandez à un agent de reproduire le bug, à un autre de le corriger et à un troisième de vérifier la correction indépendamment. Suivez le passage de relais sur le tableau et examinez les modifications dès qu’elles sont prêtes.',
        'Pour une comparaison équitable, partez du même code et utilisez le même modèle si possible. Notez les décisions qui ont exigé votre intervention et l’emplacement des justificatifs. Vérifiez si vous pouvez retracer le résultat après coup.',
      ],
      example: 'Empêche la création de doublons lorsqu’une requête arrive deux fois. Commence par un test qui échoue, confie la correction à un seul développeur et demande à un autre agent de vérifier à la fois le renvoi de la requête et le parcours normal. Réserve le déploiement à une personne.',
      link: { label: 'Lancer et suivre le travail dans Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: 'Qu’est-ce qu’un heartbeat dans Paperclip ?',
      answer: 'C’est une exécution d’agent déclenchée par un calendrier, l’attribution d’une tâche ou un autre événement pris en charge. Paperclip s’en sert pour transmettre à l’agent le travail à réaliser et le contexte nécessaire.',
    },
    {
      question: 'Les deux outils prennent-ils en charge plusieurs environnements d’exécution ?',
      answer: 'Oui. Paperclip utilise des adaptateurs. Agent Teams permet de choisir un environnement configuré et un modèle pour chaque agent. Vérifiez que chaque outil propose les intégrations et les modes d’authentification dont vous avez besoin.',
    },
  ],
  docs: [
    { label: 'Créer une équipe', doc: 'guide/create-team' },
    { label: 'Comparer les fournisseurs et les environnements', doc: 'reference/providers-runtimes' },
    { label: 'Vérifier et approuver le travail', doc: 'guide/review-and-approve' },
  ],
};
