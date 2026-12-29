import type { GuideContent } from '../../guidePages';

export const multiAgentKanban: GuideContent = {
  title: 'Tableau Kanban pour agents IA de développement | Agent Teams',
  description:
    'Suivez les tâches que vos agents IA créent et mettent à jour sur un tableau Kanban. Commentez et vérifiez le code gratuitement sur macOS, Windows et Linux.',
  heading: 'Un tableau Kanban pour coordonner plusieurs agents de développement',
  intro: [
    'Difficile de suivre plusieurs agents à la fois en relisant leurs conversations. Un tableau indique en un coup d’œil qui travaille sur quoi, quelles tâches sont bloquées et lesquelles attendent votre avis.',
    'Dans Agent Teams, le chef d’équipe transforme votre objectif en tâches. Les agents les mettent à jour au fil du travail et vous pouvez intervenir sur chaque carte.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tableau Kanban avec les messages de l’équipe et les tâches des agents',
  sections: [
    {
      heading: 'Comment lire les colonnes du tableau',
      table: {
        head: ['Colonne', 'Signification', 'Action conseillée'],
        rows: [
          [
            'Todo (à faire)',
            'La tâche existe, mais personne ne l’a commencée.',
            'Vérifiez que les consignes sont assez précises.',
          ],
          [
            'In Progress (en cours)',
            'Un agent travaille sur la tâche.',
            'Suivez son avancée et évitez les doublons.',
          ],
          ['Review (à vérifier)', 'Le résultat attend une revue.', 'Ouvrez la tâche et examinez les modifications.'],
          [
            'Done (terminée)',
            'Le responsable déclare avoir fini.',
            'Vérifiez où en est la revue avant de vous fier au résultat.',
          ],
          ['Approved (approuvée)', 'La revue a validé le résultat.', 'Vous pouvez considérer la tâche comme terminée.'],
        ],
      },
      paragraphs: [
        'Les colonnes Done et Approved distinguent la fin du travail annoncée par l’agent de sa validation après vérification.',
      ],
      link: { label: 'Lancer et suivre le travail', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Que contient une carte ?',
      paragraphs: [
        'Chaque tâche conserve sa description, son responsable, les commentaires, les pièces jointes, les dépendances et l’historique des changements de statut. Ses journaux regroupent les appels aux outils et les messages correspondants. Vous pouvez ainsi comprendre pourquoi un fichier a changé sans parcourir toute la session.',
        'Lorsque l’application détecte des modifications liées à la tâche, ouvrez le comparatif depuis la carte. Acceptez les blocs de code qui conviennent, rejetez les autres et demandez une correction.',
      ],
      link: { label: 'Examiner le code d’une tâche', doc: 'guide/code-review' },
    },
    {
      heading: 'Piloter le travail depuis le tableau',
      list: {
        items: [
          'Utilisez les actions rapides d’une carte pour démarrer une tâche, la terminer ou demander une revue.',
          'Réattribuez une tâche si un agent est disponible et qu’un autre est surchargé.',
          'Reliez deux tâches pour que la seconde attende la fin de la première.',
          'Laissez un commentaire sur la carte pour que votre remarque reste associée au travail concerné.',
          'Créez une tâche vous-même ou décrivez-la au chef d’équipe en joignant une capture d’écran.',
          'Regroupez les tâches liées dans des dossiers par glisser-déposer.',
        ],
      },
    },
    {
      heading: 'Garder un tableau lisible',
      paragraphs: [
        'Une bonne tâche est assez courte pour être menée à terme, assez précise pour être évaluée et assortie d’un moyen de vérifier le résultat. Si les cartes restent vagues, demandez au chef d’équipe de les découper.',
      ],
      example:
        'Crée trois tâches distinctes pour la modification de l’API, le formulaire et les tests. Chacune doit pouvoir être vérifiée séparément. Publie la commande de test et son résultat sur chaque carte avant de marquer la tâche comme terminée.',
    },
    {
      heading: 'Éviter les conflits entre agents qui travaillent en parallèle',
      paragraphs: [
        'Les tâches indépendantes peuvent avancer en même temps. Si deux agents risquent de modifier les mêmes fichiers, précisez le périmètre de chacun, indiquez une dépendance si l’ordre compte ou donnez aux agents OpenCode des répertoires de travail Git distincts. Si les cartes à vérifier s’accumulent plus vite que vous ne pouvez les lire, mettez l’équipe en pause. Ajouter des agents ne fera qu’allonger la file d’attente.',
      ],
      link: { label: 'Git et gestion des répertoires de travail', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Dois-je déplacer les cartes moi-même ?',
      answer:
        'Non. Les agents actualisent le statut de leurs tâches avec les outils du tableau. Vous pouvez aussi y modifier le statut, le responsable et l’état de la revue.',
    },
    {
      question: 'Le tableau fonctionne-t-il avec un seul agent ?',
      answer:
        'Oui. En mode solo, l’équipe se compose d’un seul agent. Il crée ses tâches et affiche sa progression sur le même tableau.',
    },
    {
      question: 'Où sont conservées les données du tableau ?',
      answer:
        'Sur votre ordinateur. Les fichiers des tâches et les données de l’équipe restent dans des dossiers locaux. Agent Teams ne les stocke sur aucun serveur distant.',
    },
  ],
  docs: [
    { label: 'Déroulement du travail des agents', doc: 'guide/agent-workflow' },
    { label: 'Examiner et approuver', doc: 'guide/review-and-approve' },
    { label: 'Concepts et vocabulaire', doc: 'reference/concepts' },
    { label: 'Démarrage rapide', doc: 'guide/quickstart' },
  ],
};
