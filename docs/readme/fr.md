<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>Orchestration d’agents de programmation IA et planification collaborative de projets pour Windows.</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Télécharger pour Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/fr/">Site web</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/fr/demo/">Démo interactive</a> &nbsp;·&nbsp;
  <a href="#votre-première-tâche">Démarrage rapide</a> &nbsp;·&nbsp;
  <a href="#autres-fonctionnalités">Fonctionnalités</a> &nbsp;·&nbsp;
  <a href="#lancer-depuis-les-sources">Compiler à partir des sources</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <a href="de.md">Deutsch</a> · <strong>Français</strong> · <a href="zh-CN.md">简体中文</a> · <a href="ru.md">Русский</a> · <a href="es.md">Español</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="ja.md">日本語</a>
</p>

Planifiez ensemble et développez avec vos propres agents — Codex CLI, Claude Code, Gemini CLI, Antigravity CLI ou commandes personnalisées. Chaque tâche réunit son plan, son tableau blanc visuel, la session de l’agent, un worktree Git isolé et sa revue. Travaillez en solo dans un dossier local ou invitez un collègue à partager votre tableau. Vous pouvez planifier le travail sans compte auprès d’un fournisseur d’IA.

[![Déplacement d’une tâche liée à un sentier vers la colonne de planification, passage à la vue en tableau et recherche de la tâche par son nom](../assets/atlas-tasks.gif)](https://gitbranchloom.com/fr/demo/)

*Atlas est un exemple de guide de randonnée. Ces captures montrent l’application de bureau avec des tâches et des profils d’agents fictifs. [Voir le tableau Kanban](../assets/atlas-board.png) · [Voir la table](../assets/atlas-table.png)*

[Essayer Atlas dans le navigateur](https://gitbranchloom.com/fr/demo/) · [Rechercher dans la documentation](https://gitbranchloom.com/fr/docs/)<br>
La simulation utilise des données fictives et ne lance aucun agent.

## Votre première tâche

1. **Ouvrez un projet.** Téléchargez le programme d’installation `Branchloom-Setup-<version>.exe` depuis la page de la [dernière version pour Windows](https://github.com/mschr703/branchloom/releases/latest). Ouvrez le dossier contenant votre code. Pour travailler en parallèle dans des copies distinctes, choisissez un dépôt Git qui contient déjà un premier commit.
2. **Essayez le tableau.** Cliquez sur **Nouvelle tâche**, saisissez « Documenter la procédure de lancement des tests » et appuyez sur Entrée. Passez à la vue **Tableau** pour ajouter à cette même carte une prochaine étape, une date ou une priorité.
3. **Configurez un agent.** Installez séparément un outil en ligne de commande (CLI) et connectez-vous à votre compte — Branchloom n’est pas un fournisseur de modèles, les comptes, frais et limites restent donc liés à votre CLI. Dans **Agents**, vérifiez votre configuration avec les [diagnostics des agents](../AGENT_DIAGNOSTICS.md) et choisissez un profil pour cette tâche. Branchloom prend en charge Codex CLI, Claude Code, Gemini CLI et Antigravity CLI (préversion), ainsi que les commandes personnalisées.
4. **Choisissez où l’agent travaille.** Par défaut, il utilise le dossier du projet. Si vous préférez une copie de travail isolée, activez un [worktree Git](../WORKTREES.md) distinct avant le lancement. Examinez les [modifications](../DIFF_REVIEW.md) et les résultats des tests avant l’intégration.

Le programme d’installation n’est pas encore signé. L’application installée vous demande confirmation avant d’appliquer une mise à jour. Vous devez mettre à jour manuellement la version portable et les copies du code source. Les captures montrent la version issue du code source actuel, qui peut comporter des changements absents de la dernière version publiée.

**Langues de l’application (code source actuel, en avance sur le dernier programme d’installation)** · Allemand, anglais, français, chinois simplifié et russe. Choisissez votre langue dans **Paramètres**. La traduction varie selon les vues et certaines commandes s’affichent encore en allemand. Les trois autres langues proposées en haut de page concernent uniquement ce README.

## Esquisser une fonctionnalité avant de se lancer

Imaginons qu’Atlas ait besoin d’un mode hors ligne. Décrivez le parcours d’une personne qui enregistre un itinéraire, perd le réseau puis rouvre la carte. Reliez les étapes, ajoutez des notes et comparez le plan au code. L’esquisse reste un brouillon jusqu’à ce que vous décidiez quels éléments transférer sur le tableau de tâches.

![Découverte des outils du tableau blanc, zoom sur l’itinéraire et changement de thème](../assets/atlas-canvas.gif)

[Voir l’image fixe](../assets/atlas-whiteboard.png) · [Guide du tableau blanc](../WHITEBOARD.md) · [Planifier les flux de travail](../WORKFLOW_PLANNING.md)

## Coordonner le travail en équipe (préversion)

Un agent peut préparer les données cartographiques pendant qu’un autre développe la vue hors ligne. Convenez des éléments à transmettre, laissez le second agent poser des questions sur le format des données, puis examinez ensemble les contributions.

- **Partagez un projet.** Rejoignez un projet hébergé avec un code d’invitation (code source actuel, en avance sur le dernier programme d’installation) ou [lancez un espace de travail local en équipe](../TEAM_LOCAL_PREVIEW.md) (le PC hôte doit rester en ligne ; validation physique sur deux appareils en attente). Chaque membre voit les projets auxquels il a accès.
- **Planifiez ensemble.** Consultez la liste des membres actifs, discutez d’une carte et soumettez une modification à l’approbation du propriétaire ou d’un administrateur du projet. Les tableaux partagés, les conversations et les brouillons restent associés au projet.
- **Choisissez l’appareil d’exécution.** Chaque membre peut utiliser sa propre copie de travail et sa propre CLI. L’autorisation de lancer un agent et celle de partager ses résultats sont distinctes.
- **Vérifiez le résultat.** Comparez les fichiers, les révisions et, si possible, un aperçu partagé. La correspondance des champs de données ne suffit pas à prouver que l’application finale fonctionne.

[Espace de travail d’équipe](../TEAM_SYNC.md) · [Passage de relais entre agents](../TEAM_MEMBER_HANDOFF.md) · [Revue en équipe](../TEAM_REVIEW.md)

## Retrouver les raisons d’une décision

Reliez une note de terrain à la carte hors ligne et au commit Git correspondant. Suivez ces liens lorsque vous aurez besoin de contexte pour la tâche suivante. Le graphe montre les liens entre les notes que vous avez enregistrées.

![Navigation entre les notes liées en thème sombre et recentrage du graphe sur les notes voisines](../assets/atlas-notes.gif)

[Voir l’image fixe](../assets/atlas-memory.png) · [Guide de la mémoire](../MEMORY.md) · [Conversations du projet](../PROJECT_CHAT.md)

## Autres fonctionnalités

| Pour… | Essayez |
| --- | --- |
| Recueillir les demandes | Les [idées](../IDEAS.md), l’[importation sélective depuis Trello](../IMPORT.md), les pièces jointes et la [saisie vocale](../VOICE.md) facultative. |
| Préparer une version | Le [calendrier](../CALENDAR.md), les jalons, les étiquettes, les priorités, le découpage des tâches, les dépendances et les [modifications groupées](../BULK_BOARD.md). |
| Travailler sur des changements indépendants | Les [exécutions parallèles](../PARALLEL_RUNS.md), un environnement de développement par carte, le terminal du projet et la [détection des conflits](../CONFLICT_RADAR.md). |
| Automatiser une série d’actions répétitives | Les [étapes d’un flux de travail](../WORKFLOW_STEPS.md), des [files d’attente](../QUEUE.md) facultatives à durée limitée et des points de validation explicite. |
| Répondre à un agent bloqué | La [boîte de réception des décisions](../DECISION_INBOX.md), les questions associées, les [révisions de tâches](../TASK_REVISIONS.md) et la reprise de session lorsqu’elle est disponible. |
| Évaluer une interface | Les [maquettes](../CARD_WIREFRAME.md), l’[aperçu web local](../BROWSER.md), les captures d’écran et une courte [reproduction du bug](../BUG_REPLAY.md). |
| Retracer une modification | L’[activité](../ACTIVITY.md), les [traces de session](../SESSION_EVIDENCE.md) enregistrées, l’historique Git et la [file d’intégration](../INTEGRATION_QUEUE.md). |
| Consulter le projet depuis un téléphone | Une [application compagnon pour iPhone en préversion](../MOBILE_IOS.md) en lecture seule (préversion TestFlight interne ; ne lance pas d’agents et ne modifie pas les cartes) qui donne accès aux informations d’équipe autorisées. |

## Où vont vos données ?

Branchloom enregistre les métadonnées des projets locaux dans SQLite. L’agent utilise les autorisations de sa CLI et le compte du fournisseur configuré sur l’appareil qui l’exécute. Le coordinateur reçoit les données des projets partagés. L’accès des agents au navigateur est désactivé par défaut et nécessite une adresse locale approuvée. La [mise en pause sécurisée](../PROJECT_PAUSE.md) empêche de nouveaux lancements dès le prochain point de contrôle. Pour arrêter un processus en cours, ouvrez la session correspondante.

## Lancer depuis les sources

Utilisez Windows 11, Node.js 24.15+ et Git. Si aucun binaire précompilé compatible n’est disponible, certaines dépendances natives peuvent nécessiter les outils de compilation Visual Studio C++ Build Tools.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

La commande de développement lance Vite sur `127.0.0.1:5181` et ouvre Electron. Appuyez sur **Ctrl+C** pour l’arrêter. Pour une version de production, exécutez `npm run build` puis `npm start`. Les [diagnostics des agents](../AGENT_DIAGNOSTICS.md) permettent de repérer les outils installés. La connexion à votre compte et les crédits du fournisseur se gèrent séparément.

[Architecture](../ARCHITECTURE.md) · [Structure du dépôt](../REPO_MAP.md) · [Contribuer](../../CONTRIBUTING.md) · [Guide des versions](../RELEASE.md)

Vous suivez Branchloom ou l’essayez sous Windows ? Ajoutez une étoile au dépôt pour suivre les versions, ou ouvrez une [issue](https://github.com/mschr703/branchloom/issues) pour partager des retours ou signaler un bug.

## Licence

Le code source actuel est disponible sous licence [PolyForm Noncommercial 1.0.0](../../LICENSE). Toute utilisation commerciale nécessite une licence écrite distincte. Les versions antérieures publiées sous licence MIT conservent leurs conditions d’origine. [Détails de la licence](../COMMERCIAL_LICENSING.md)
