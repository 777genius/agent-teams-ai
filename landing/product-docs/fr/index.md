---
title: "Dirigez des équipes d’agents IA vers un objectif commun"
description: "Définissez l’objectif, les rôles et les règles de communication. Les agents coordonnent les tâches et les transmissions entre équipes dans une application locale gratuite."
lang: fr-FR
layout: home
hero:
  name: Documentation Agent Teams
  text: "Dirigez des équipes d’agents IA vers un objectif commun"
  tagline: "Fixez l’objectif, les rôles et les règles de communication. Laissez les agents coordonner le travail et les transmissions entre équipes, puis demandez au responsable de signaler les étapes clés, les blocages et les décisions."
  actions:
    - theme: brand
      text: Démarrage rapide
      link: /fr/guide/quickstart
    - theme: alt
      text: Installation
      link: /fr/guide/installation
    - theme: alt
      text: Concepts
      link: /fr/reference/concepts
features:
  - icon: '01'
    title: "Définissez l’objectif et les rôles"
    details: "Donnez au responsable un objectif, des limites et des responsabilités claires pour chaque membre."
    link: /fr/guide/create-team
    linkText: "Créer une équipe"
  - icon: '02'
    title: "Convenez des règles de communication"
    details: "Les agents se coordonnent par messages, commentaires de tâches et transmissions explicites."
    link: /fr/guide/agent-workflow
    linkText: "Comprendre la coordination"
  - icon: '03'
    title: "Coordonnez plusieurs équipes"
    details: "Demandez à l’équipe API le format d’export avant l’implémentation, puis partagez l’implémentation et les résultats des tests."
    link: /fr/guide/agent-workflow#communication-inter-équipes
    linkText: "Communication inter-équipes"
  - icon: '04'
    title: "Demandez des comptes rendus utiles"
    details: "Indiquez au responsable de signaler les étapes clés, les blocages et les décisions qui vous reviennent."
    link: /fr/guide/team-brief-examples
    linkText: "Rédiger une consigne"
  - icon: '05'
    title: "Suivez la progression"
    details: "Consultez les responsables, les dépendances et les états. Terminer une tâche et l’approuver sont deux étapes distinctes."
    link: /fr/guide/agent-workflow
    linkText: "Suivre le travail"
  - icon: '06'
    title: "Choisissez vos runtimes"
    details: "Configurez Claude, Codex, OpenCode ou des flux de travail avec plusieurs modèles."
    link: /fr/guide/runtime-setup
    linkText: "Configurer les runtimes"
---

<InstallBlock label="Copier" copied-label="Copié" />

## Commencer ici

Choisissez un projet, créez une équipe et donnez au responsable un objectif, des responsabilités et des règles de communication. Les guides ci-dessous vous accompagnent du premier lancement à la coordination entre équipes.

<DocsCardGrid />

## Donnez une consigne claire à l’équipe

Exemple pour un responsable, un développeur d’interface et un testeur qui collaborent avec l’équipe nommée orders-api :

```text
Objectif : exporter les commandes filtrées au format CSV en préservant les filtres existants.
Rôles : le responsable coordonne. Le développeur d’interface ajoute l’export. Le testeur vérifie les résultats vides et les erreurs de téléchargement.
Communication : demandez à l’équipe nommée orders-api le point d’accès, le format CSV et les cas d’erreur. Convenez du contrat avant l’implémentation, puis transmettez les résultats des tests.
Comptes rendus : signale-moi uniquement les étapes clés, les blocages et les décisions que je dois prendre. À la fin, indique le résultat, les vérifications effectuées et les limites restantes.
```

Le tableau affiche les responsables, les dépendances et l’état des tâches. Avant d’approuver le travail, vérifiez que le résultat répond à l’objectif. Consultez les modifications de code si vous avez besoin de ce niveau de détail.

## Étapes suivantes après le lancement

Après avoir créé votre première équipe, explorez ces guides pour aller plus loin :

- **Exemples de briefs d'équipe** - apprenez des modèles de prompt à partir de briefs concrets : [Voir les exemples](/fr/guide/team-brief-examples)
- **Flux de travail des agents** - comprenez comment les agents se coordonnent à travers le tableau de tâches : [Comprendre le flux de travail](/fr/guide/agent-workflow)
- **Configuration du runtime** - configurez Claude, Codex, OpenCode ou des fournisseurs multimodèles : [Configurer les runtimes](/fr/guide/runtime-setup)
- **Revue de code** - consultez les différences si nécessaire, conservez ou annulez des modifications et laissez des commentaires : [Examiner les modifications](/fr/guide/code-review)
- **Dépannage** - diagnostiquez les lancements bloqués, les coéquipiers manquants et les échecs de tâches : [Dépanner](/fr/guide/troubleshooting)
- **Stratégie Git et worktree** - utilisez l'isolation par worktree lorsque plusieurs coéquipiers modifient le même dépôt en parallèle : [En savoir plus sur les worktrees](/fr/guide/git-worktree-strategy)
- **Notes de version** - découvrez les nouveautés de chaque version : [Voir les versions](/fr/reference/release-notes)

## Référence

Utilisez les pages de référence lorsque vous avez besoin de la terminologie exacte, du comportement des fournisseurs, de l'architecture pour les contributeurs ou des frontières de confidentialité.

<DocsCardGrid type="reference" />

## Aperçu du produit

<ZoomImage src="/screenshots/product-preview.png" alt="Tableau kanban d'Agent Teams" caption="Les responsables des tâches, la progression et la coordination des équipes restent visibles dans un seul espace de travail." />
