import type { GuideContent } from '../../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams ou OpenRig pour une équipe d’agents IA autonomes ?',
  description:
    'Comparez Agent Teams et OpenRig pour le développement autonome, des rôles YAML aux missions persistantes, en passant par les tableaux, les fournisseurs et la revue de code.',
  heading: 'Agent Teams ou OpenRig pour une équipe autonome de développement ?',
  intro: [
    'Avec Agent Teams comme avec OpenRig, vous donnez un objectif à un responsable, déléguez le travail à des spécialistes et suivez les livraisons. Le choix dépend de votre manière de constituer l’équipe, de reprendre le travail entre les sessions et de contrôler le résultat.',
    'OpenRig définit les équipes en YAML et associe une mission à chaque objectif de longue durée. La version actuelle comprend Studio, un espace local accessible par navigateur, ainsi qu’un tableau de bord dans le terminal. Agent Teams propose un tableau partagé par équipe, permet aux agents de se coordonner entre équipes et intègre la revue de code à chaque tâche.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tableau Kanban avec les messages de l’équipe et les tâches des agents',
  sections: [
    {
      heading: 'Configuration, délégation et revue',
      table: {
        head: ['Étape', 'OpenRig', 'Agent Teams'],
        rows: [
          ['Définir l’équipe', 'Décrivez les rôles dans une configuration YAML appelée rig. Le modèle de départ comprend un développeur et un agent de revue.', 'Créez une équipe dans l’application. Choisissez son responsable, ses membres ainsi que leurs environnements et modèles.'],
          ['Associer un modèle à chaque rôle', 'La configuration de départ utilise Claude Code et Codex. Vous pouvez limiter la vérification au fournisseur que vous comptez utiliser.', 'Choisissez pour chaque membre un environnement et un modèle parmi les intégrations disponibles, dont Claude Code, Codex et OpenCode.'],
          ['Suivre le travail', 'Dans Studio, Work affiche les objectifs des missions, les plans, les livraisons et les responsables. Needs you regroupe les questions et les demandes d’autorisation.', 'Un tableau partagé indique les responsables, les blocages et l’état des revues. Les agents peuvent échanger des messages et des liens vers les tâches entre équipes.'],
          ['Reprendre le travail', 'La documentation du service décrit la sauvegarde et la restauration de l’état du rig. Le service indique le résultat de la restauration pour chaque membre.', 'Ouvrez l’équipe pour retrouver ses tâches, messages et activités enregistrés. Vérifiez que les agents sont prêts avant de distribuer le travail.'],
          ['Contrôler le résultat', 'La configuration de départ prévoit un agent de revue. Studio relie les livraisons aux fichiers et affiche le terminal de chaque agent.', 'Ouvrez les modifications d’une tâche, examinez les différences et acceptez, refusez ou commentez chaque bloc de code.'],
        ],
      },
      sources: [
        { label: 'Présentation d’OpenRig v0.8.4 et visite guidée de Studio', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'Architecture de sauvegarde et de restauration d’OpenRig', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: 'Lancer et suivre le travail dans Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Essayer la même petite tâche dans les deux outils',
      paragraphs: [
        'Utilisez un dépôt Git de test et donnez la même consigne aux deux outils. L’ajout d’un test de non-régression suffit pour repérer le responsable, voir où apparaissent les demandes de validation et comprendre comment l’agent de revue justifie ses conclusions.',
      ],
      example:
        'Ajoute un test de non-régression pour un filtre qui doit rester actif après le rechargement de la page. Confie le fichier de test à un seul développeur et demande à un autre agent d’exécuter le test de son côté. Montre-moi les fichiers modifiés, le résultat et les décisions qui me reviennent.',
      list: {
        ordered: true,
        items: [
          'Dans OpenRig, reprenez la configuration de la documentation avec un développeur et un agent de revue. Ouvrez la mission dans Studio et consultez Needs you si un agent attend une autorisation.',
          'Dans Agent Teams, créez une équipe avec un responsable, un développeur et un agent de revue. Notez le résultat attendu sur une carte, attribuez-la au développeur et suivez la revue sur cette même carte.',
          'Dans chaque outil, vérifiez que l’agent de revue a bien exécuté le test et que vous pouvez en consulter la preuve avant de valider la tâche.',
        ],
      },
      sources: [
        { label: 'Démarrage rapide avec OpenRig v0.8.4', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: 'Vérifier et approuver une tâche dans Agent Teams', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Quel outil convient à votre équipe ?',
      paragraphs: [
        'Privilégiez OpenRig pour définir les rôles en YAML et suivre des missions de longue durée depuis Studio ou un terminal grâce à un service local. Choisissez Agent Teams pour disposer d’un tableau partagé, définir des dépendances entre tâches et consulter puis approuver les modifications du code associées à chacune.',
        'Les deux outils permettent au développeur de passer le relais à un agent de revue. Comparez les éléments fournis à l’appui des résultats et les contrôles dont vous avez besoin avant de généraliser la méthode à plusieurs équipes.',
      ],
    },
  ],
  faq: [
    {
      question: 'OpenRig possède-t-il une interface graphique ?',
      answer: 'Oui. OpenRig v0.8.4 inclut Studio, une interface web fournie par son service local. Elle affiche les missions, les demandes d’autorisation, les fichiers et les terminaux des agents. Le tableau de bord du terminal reste disponible.',
    },
    {
      question: 'Peut-on réunir Claude Code et Codex dans une équipe OpenRig ?',
      answer: 'Oui. La configuration de départ décrite dans la documentation d’OpenRig utilise les deux. Agent Teams accepte aussi plusieurs environnements et permet de les choisir pour chaque agent.',
    },
    {
      question: 'Quelle différence entre une mission OpenRig et une tâche Agent Teams ?',
      answer: 'Une mission OpenRig regroupe dans Studio un objectif durable, son plan, ses responsables et ses livraisons. Une tâche Agent Teams est une carte du tableau d’équipe avec son responsable, son statut, ses dépendances et son historique de revue.',
    },
  ],
  docs: [
    { label: 'Créer une équipe', doc: 'guide/create-team' },
    { label: 'Choisir les environnements des agents', doc: 'reference/providers-runtimes' },
    { label: 'Examiner les modifications du code', doc: 'guide/code-review' },
  ],
};
