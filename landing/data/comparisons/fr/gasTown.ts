import type { GuideContent } from '../../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams ou Gas Town pour vos agents de développement IA ?',
  description: 'Comparez Agent Teams, Gas Town et le pack Gastown de Gas City pour la délégation, la reprise du travail, l’isolation avec Git et la revue de code.',
  heading: 'Agent Teams ou Gas Town ?',
  intro: [
    'Dans les deux outils, vous donnez un objectif à un coordinateur et suivez les tâches déléguées aux agents de développement. Gas Town appelle les dépôts « rigs », les tickets « beads » et les groupes de tickets « convoys ». Dans Agent Teams, un chef d’équipe et des agents identifiés par leur nom suivent les tâches en direct sur un tableau partagé.',
    'Vous démarrez avec Gas Town ? Les responsables du projet recommandent le pack Gastown pour Gas City. Il conserve les rôles habituels et ajoute des modes d’exécution. D’après leur README, Gas City reçoit en premier les nouveautés, les correctifs et les nouvelles versions.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tableau Kanban avec les messages de l’équipe et les tâches des agents',
  sections: [
    {
      heading: 'Délégation, suivi des tâches et revue',
      table: {
        head: ['Question', 'Gas Town', 'Agent Teams'],
        rows: [
          ['Qui répartit le travail ?', 'Le Mayor coordonne le travail entre les rigs. Un convoy regroupe les beads liés pour suivre leur progression ensemble.', 'Le chef d’équipe décompose l’objectif en tâches, les attribue aux agents et coordonne le travail grâce aux mises à jour des fiches et aux messages directs.'],
          ['Où les agents travaillent-ils en parallèle ?', 'Les Polecats utilisent des répertoires de travail Git distincts. Gas Town conserve le suivi des tâches pour faciliter la reprise après un redémarrage.', 'Les membres peuvent partager une copie de travail. Les agents OpenCode peuvent aussi utiliser des répertoires de travail Git séparés.'],
          ['Comment intégrer les modifications ?', 'Le rôle Refinery gère la file de fusion d’un rig.', 'Examinez les modifications d’une tâche dans l’application, bloc par bloc, et choisissez celles à retenir.'],
          ['Que faut-il configurer ?', 'La documentation de Gas Town en version autonome prévoit Git, Dolt et tmux pour un usage standard. Gas City propose d’autres modes d’exécution.', 'Créez une équipe dans l’application et connectez les environnements et modèles choisis pour chaque agent.'],
        ],
      },
      sources: [
        { label: 'Rôles, configuration et convoys dans Gas Town', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: 'Guide de migration vers Gas City pour les utilisateurs de Gas Town', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Gestion des répertoires de travail Git dans Agent Teams', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: 'Confier la même modification à chaque coordinateur',
      paragraphs: [
        'Utilisez un dépôt Git de test avec un analyseur syntaxique et quelques tests. Demandez à chaque coordinateur d’attribuer séparément la correction de l’analyseur et le test de non-régression. Vérifiez si le développeur peut transmettre l’entrée qui provoque l’échec à l’agent de revue sans que vous la copiiez entre les sessions.',
        'Dans Gas Town, consultez les beads du convoy et suivez l’intégration dans le rig. Dans Agent Teams, ouvrez le tableau, vérifiez les responsabilités de chacun et comparez les modifications aux consignes initiales. À la fin, voyez dans quel outil vous retrouvez le plus facilement le responsable, le test en échec et les modifications prêtes à fusionner.',
      ],
      example: 'Corrige l’analyseur pour conserver les virgules dans les champs entre guillemets. Confie la correction à un agent et le test de non-régression à un autre. Transmets l’entrée exacte qui provoque l’échec, consigne le résultat du test réussi et préserve les autres comportements de l’analyseur.',
      link: { label: 'Vérifier le code d’une tâche dans Agent Teams', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Gas Town et Gas City désignent-ils le même outil ?',
      answer: 'Gas Town est l’outil d’origine. Gas City est une plateforme distincte dont le pack Gastown reprend les rôles et méthodes de travail habituels. Les responsables de Gas Town recommandent ce pack pour les nouvelles installations.',
    },
    {
      question: 'Agent Teams permet-il d’attribuer un modèle ou un environnement différent à chaque agent ?',
      answer: 'Oui. Chaque membre peut utiliser sa propre combinaison d’environnement et de modèle. Les choix dépendent de l’environnement et des fournisseurs connectés.',
    },
  ],
  docs: [
    { label: 'Créer une équipe d’agents', doc: 'guide/create-team' },
    { label: 'Exemples de consignes pour une équipe', doc: 'guide/team-brief-examples' },
    { label: 'Fournisseurs et environnements d’exécution', doc: 'reference/providers-runtimes' },
  ],
};
