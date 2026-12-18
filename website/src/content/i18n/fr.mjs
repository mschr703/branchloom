import { DEMO_CONTENT_EN } from '../demo-content.mjs';
import { SITE_FACTS } from '../site-config.mjs';

const SIGNING_NOTE_FR = {
  unsigned: `Instantané vérifié (${SITE_FACTS.releaseTag}, vérifié le ${SITE_FACTS.verifiedDate}). Programme d’installation communautaire non signé : Windows SmartScreen peut afficher un avertissement éditeur inconnu au premier lancement. Vérifiez l’empreinte SHA-256 ci-dessous ou consultez GitHub Releases.`,
  signed: `Instantané vérifié (${SITE_FACTS.releaseTag}, vérifié le ${SITE_FACTS.verifiedDate}). Programme d’installation Windows signé numériquement. Vérifiez l’empreinte SHA-256 ci-dessous ou consultez GitHub Releases.`,
  unverified: `Instantané (${SITE_FACTS.releaseTag}, vérifié le ${SITE_FACTS.verifiedDate}). Le statut de signature Authenticode n’a pas encore été vérifié manuellement — consultez les notes de version GitHub et vérifiez l’empreinte SHA-256.`,
};

const SIGNING_META_FR = {
  unsigned: 'consulter les notes du programme d’installation non signé',
  signed: 'vérifier les détails de signature numérique',
  unverified: 'vérifier les notes de signature',
};

const FOOTER_SIGNING_FR =
  SITE_FACTS.signingState === 'unsigned'
    ? 'non signé'
    : SITE_FACTS.signingState === 'signed'
      ? 'signé'
      : 'signature non vérifiée';

const SOURCE_AHEAD_FR = `code source actuel, en avance sur ${SITE_FACTS.sourceAheadBaselineTag}`;

export const LOCALE_FR = {
  code: 'fr',
  htmlLang: 'fr',
  prefix: '/fr',
  chrome: {
    skipToMain: 'Aller au contenu principal',
    brandHomeAria: 'Accueil Branchloom',
    menuLabel: 'Menu',
    primaryNavAria: 'Navigation principale',
    noscriptNavAria: 'Navigation principale (sans JavaScript)',
    breadcrumbAria: 'Fil d’Ariane',
    homeLabel: 'Accueil',
    downloadLabel: 'Télécharger',
    githubLabel: 'GitHub',
    languageAria: 'Choisir la langue',
    footerSummary:
      'Espace de travail Windows pour l’orchestration d’agents de programmation IA et la planification visuelle collaborative.',
    footerReleasePrefix: 'Version Windows vérifiée :',
    footerLatestLink: 'Voir la dernière version sur GitHub',
    footerLicenseNote: `Licence source : ${SITE_FACTS.licenseName} · Non open source OSI (${FOOTER_SIGNING_FR})`,
    ogImageAlt: 'Espace de travail Branchloom affichant les colonnes Kanban et le panneau de planification',
    previewNotice:
      'Aperçu local (noindex). Définissez SITE_URL=https://votre-domaine puis lancez npm run build pour les URLs canoniques et le sitemap.',
  },
  navLinks: [
    { href: '/fr/demo/', label: 'Démo' },
    { href: '/fr/multi-agent-orchestration/', label: 'Orchestration' },
    { href: '/fr/team-collaboration/', label: 'Planification & Équipe' },
    { href: '/fr/docs/', label: 'Docs' },
    { href: '/fr/compare/', label: 'Comparer' },
  ],
  footerColumns: [
    {
      heading: 'Produit',
      links: [
        { href: '/fr/', label: 'Présentation' },
        { href: '/fr/demo/', label: 'Démo interactive' },
        { href: '/fr/multi-agent-orchestration/', label: 'Orchestration multi-agents' },
        { href: '/fr/team-collaboration/', label: 'Planification & Équipes' },
        { href: '/fr/download/', label: 'Télécharger pour Windows', track: 'download_page_click' },
        { href: '/fr/compare/', label: 'Comparer les alternatives' },
      ],
    },
    {
      heading: 'Documentation',
      links: [
        { href: '/fr/docs/', label: 'Docs & Faits vérifiés' },
        { href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, label: 'Guide Git Worktrees', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, label: 'Exécutions parallèles', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Tableau blanc', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, label: 'Aperçu équipe local', external: true },
        { href: '/fr/integrations/codex/', label: 'Guide Codex CLI' },
        { href: '/fr/integrations/claude-code/', label: 'Guide Claude Code' },
      ],
    },
    {
      heading: 'Projet',
      links: [
        { href: '/fr/changelog/', label: 'Historique des versions' },
        { href: SITE_FACTS.repoUrl, label: 'Dépôt GitHub', external: true, track: 'github_repository_click' },
        { href: SITE_FACTS.releasesUrl, label: 'Dernières versions GitHub', external: true, track: 'github_release_click' },
        { href: SITE_FACTS.licenseUrl, label: 'PolyForm Noncommercial 1.0.0', external: true },
        { href: SITE_FACTS.commercialLicenseDocUrl, label: 'Licence commerciale', external: true },
        { href: SITE_FACTS.issuesUrl, label: 'Issues & Retours', external: true },
      ],
    },
  ],
  ui: {
    playRecording: 'Lire l’enregistrement',
    showStillImage: 'Afficher l’image fixe',
    openStillPng: 'Image fixe (PNG)',
    openAnimatedGif: 'GIF animé',
    openFullPng: 'Ouvrir PNG',
    swipeColumns: 'Faites glisser horizontalement pour voir toutes les colonnes',
    swipeCompare: 'Faites glisser horizontalement pour comparer tous les outils',
    supportedAgentsAria: 'CLI d’agents de programmation pris en charge',
    agentCol: 'CLI d’agent',
    howItRunsCol: 'Modes d’exécution',
    verifiedNotesCol: 'Notes vérifiées',
    supportedModesCol: 'Modes pris en charge',
    setupAuthCol: 'Configuration & compte',
    notesLimitsCol: 'Notes vérifiées & limites',
    twoPillarsHeading: 'Deux moitiés égales dans un même espace de travail',
    twoPillarsLead:
      'Branchloom n’est ni un fournisseur de modèles ni un nouvel éditeur de code. Il relie planification visuelle, conception, exécution d’agents et revue humaine sur votre propre dépôt.',
    workspaceActionHeading: 'Voir le véritable espace de travail desktop',
    workspaceActionLead:
      'Chaque capture ci-dessous provient de l’application desktop Branchloom avec le projet exemple Atlas, avec images fixes si l’animation est réduite ou en pause.',
    byoAgentsHeading: 'Apportez vos propres agents de programmation',
    byoAgentsLead:
      'Installez et connectez vos CLI directement sous Windows ; les comptes, coûts et limites restent auprès de chaque fournisseur.',
    byoAgentsLinkLabel: 'Voir Orchestration multi-agents pour les détails d’installation et d’adaptateurs',
    homeCtaHeading: `Essayer Branchloom ${SITE_FACTS.releaseTag} sur Windows`,
    homeCtaBody: `Téléchargez l’installeur Windows (${FOOTER_SIGNING_FR}), vérifiez son empreinte SHA-256 ou compilez depuis les sources avec Node.js 24 et Git. Gratuit pour un usage non commercial sous PolyForm Noncommercial 1.0.0.`,
    downloadReleaseCta: `Télécharger ${SITE_FACTS.releaseTag}`,
    inspectSourceCta: 'Voir les sources sur GitHub',
    supportedClisHeading: 'CLI d’agents de programmation pris en charge',
    supportedClisLead:
      'Branchloom lance les CLI installées directement par liste d’arguments sans injection shell. Comptes, modèles et quotas restent chez votre fournisseur.',
    orchFaqSub: 'Réponses directes fondées sur la documentation et l’implémentation actuelles de Branchloom.',
    orchCtaHeading: 'Prêt à isoler vos exécutions parallèles ?',
    orchCtaBody:
      'Installez Branchloom sur Windows 11, ouvrez un dépôt Git avec un premier commit et testez les worktrees isolés par carte avec votre CLI.',
    orchSecondaryCta: 'Lire le guide Git Worktrees',
    collabWalkthroughSub: `Comment rôles, exécution locale et revue en quarantaine fonctionnent ensemble. La coordination locale nécessite le PC propriétaire en ligne, les améliorations d’accès équipe sont dans le code source actuel (${SOURCE_AHEAD_FR}) et la validation sur deux appareils physiques reste en attente.`,
    collabCtaHeading: 'Planifiez localement — sans compte IA',
    collabCtaBody:
      'Ouvrez un dossier sous Windows pour essayer Kanban, Tableau, Tableau blanc, Idées et Mémoire dès maintenant, ou consultez le guide d’aperçu équipe.',
    collabSecondaryCta: 'Lire le guide Aperçu équipe',
    dlSnapshotHeading: `Instantané Windows vérifié : ${SITE_FACTS.releaseTag}`,
    dlPrimaryBtnPrefix: 'Télécharger',
    dlLatestGithubBtn: 'Dernière version sur GitHub',
    dlNotesLinkPrefix: 'Notes de version',
    dlSpecSnapshot: 'Version',
    dlSpecVerified: 'vérifié le',
    dlSpecPlatform: 'Plateforme',
    dlSpecFile: 'Fichier',
    dlSpecSize: 'Taille',
    dlSpecSha: 'SHA-256',
    dlSpecSigning: 'Signature',
    dlQuickstartHeading: 'Démarrage rapide en quatre étapes',
    dlQuickstartLead: 'Du téléchargement à votre première tâche planifiée et première exécution isolée.',
    dlSourceHeading: 'Lancer depuis les sources',
    dlReadLicense: 'Lire LICENSE',
    dlCommercialDetails: 'Licence commerciale',
    docsTopicsHeading: 'Thèmes principaux de la documentation',
    docsTopicsLead:
      'Accès directs aux guides canoniques sur les CLI d’agents, la planification visuelle et les worktrees Git isolés.',
    symptom: 'Symptôme',
    cause: 'Cause',
    fix: 'Correction',
    verification: 'Vérification',
    sourcePrefix: 'Source :',
    canonicalFactsHeading: 'Faits produit vérifiés',
    canonicalFactsSub:
      'Référence stable vérifiée directement par rapport au dépôt public et à la dernière version Windows.',
    attrCol: 'Attribut',
    statusCol: 'État vérifié',
    repoGuidesHeading: 'Guides techniques du dépôt',
    repoGuidesSub:
      'Guides détaillés maintenus dans le dépôt GitHub (plusieurs guides techniques sont rédigés en allemand, les guides principaux et licences en anglais).',
    faqHeading: 'Questions fréquentes',
    faqSub: 'Réponses claires et vérifiables sur Windows, l’orchestration multi-agents, les équipes et la licence.',
    compareMatrixHeading: 'Matrice comparative par critères',
    compareMatrixAria: 'Matrice comparative des espaces de travail multi-agents',
    criterionCol: 'Critère',
    choosingFitHeading: 'Choisir l’outil adapté',
    choosingFitLead: 'Aucun espace de travail ne convient à tous les systèmes, licences ou équipes.',
    compareCtaHeading: 'Évaluer Branchloom sur votre dépôt',
    compareCtaBody:
      'Consultez les faits vérifiés ou téléchargez l’installeur Windows pour tester la planification visuelle et les worktrees isolés.',
    compareSecondaryCta: 'Lire les faits produit',
    integrationDownloadBtn: `Télécharger pour Windows (${SITE_FACTS.releaseTag})`,
    integrationFaqSub: 'Réponses vérifiées basées sur le code Windows actuel et l’adaptateur CLI.',
    integrationCtaHeading: 'Exécuter avec votre propre CLI sous Windows',
    integrationCtaBody:
      'Téléchargez l’installeur Windows ou consultez le guide de diagnostic des agents pour vérifier votre installation locale.',
    changelogLatestBadge: 'Dernier instantané vérifié',
    changelogReleasedLabel: 'Publié le',
    changelogInstallerLabel: 'Installeur',
    changelogShaLabel: 'SHA-256',
    changelogViewGithub: 'Voir la version sur GitHub',
    changelogCompareOnlyNote:
      'Publiée sur GitHub Releases comme comparaison de commits sans liste de points dédiée.',
    changelogGithubReleasesCta: 'Toutes les versions GitHub',
    changelogSnapshotMeta: 'Instantané vérifié synchronisé depuis GitHub Releases',
    changelogCtaHeading: `Installer ${SITE_FACTS.releaseTag} vérifié ou consulter GitHub Releases`,
    changelogCtaBody:
      'Vérifiez l’empreinte SHA-256 et les notes de signature sur la page Télécharger, ou consultez GitHub pour des versions plus récentes.',
    notFoundHome: 'Retour à l’accueil',
    notFoundDownload: 'Télécharger pour Windows',
    notFoundDocs: 'Documentation & Faits',
    notFoundDemo: 'Essayer la démo interactive',
    relatedCodexLabel: 'Voir le guide Codex CLI',
    relatedClaudeLabel: 'Voir le guide Claude Code',
    docCodexResumeLabel: 'Docs reprise de session Codex',
    docAgentDiagLabel: 'Docs diagnostic des agents',
  },
  agents: [
    {
      name: 'Codex CLI',
      command: 'codex',
      guideHref: '/integrations/codex/',
      guideLabel: 'Guide Codex',
      shortSummary: 'PTY interactif, JSONL ponctuel, reprise de session, planificateur & relecteur en lecture seule',
      shortNote: 'Intégration la plus poussée (votre compte OpenAI ; outils Team Memory en préversion).',
      modes: 'PTY interactif, JSONL ponctuel, reprise de session, planificateur et relecteur indépendants',
      installAndAuth: 'Détection auto sous Windows ; installation WinGet facultative (OpenAI.Codex) et contrôle de connexion. Votre compte OpenAI.',
      limits: 'Intégration la plus complète incluant team_read/team_post (préversion Team Memory).',
    },
    {
      name: 'Claude Code',
      command: 'claude',
      guideHref: '/integrations/claude-code/',
      guideLabel: 'Guide Claude Code',
      shortSummary: 'PTY interactif et exécutions ponctuelles (-p) avec modèle par colonne',
      shortNote: 'Votre compte Anthropic ; effort par colonne et reprise auto non encore implémentés.',
      modes: 'PTY interactif et exécutions ponctuelles (-p) avec sélection de modèle par colonne',
      installAndAuth: 'Détection auto sous Windows ; installation WinGet facultative (Anthropic.ClaudeCode) et contrôle auth. Votre compte Anthropic.',
      limits: 'L’effort de raisonnement par colonne et la reprise automatique de session ne sont pas encore disponibles.',
    },
    {
      name: 'Gemini CLI',
      command: 'gemini',
      shortSummary: 'PTY interactif et ponctuel (-p) avec choix de modèle (-m)',
      shortNote: 'Détecté via PATH ; pas encore d’effort par colonne ni de reprise de session.',
      modes: 'PTY interactif et exécutions ponctuelles (-p) avec surcharge modèle (-m)',
      installAndAuth: 'Détection via PATH ; installation et connexion séparées selon la documentation Google.',
      limits: 'Effort par colonne et reprise de session non implémentés ; Google oriente progressivement Gemini CLI vers Antigravity.',
    },
    {
      name: 'Antigravity CLI',
      command: 'agy',
      shortSummary: 'Étapes interactives et headless avec options modèle et effort (Préversion)',
      shortNote: 'Adaptateur en préversion : validation d’un run modèle visible après correctif PTY en attente.',
      modes: 'Interactif (agy -i) et headless (agy -p) avec flags modèle, effort et agent nommé (Préversion)',
      installAndAuth: 'Détecté via PATH ou %LOCALAPPDATA%\\agy\\bin\\agy.exe ; connexion séparée dans votre terminal.',
      limits: 'Préversion : validation d’exécution modèle visible en attente (voir docs/ANTIGRAVITY_CLI.md) ; pas de reprise par ID.',
    },
    {
      name: 'Commandes CLI personnalisées',
      command: 'custom',
      shortSummary: 'PTY interactif ou exécution ponctuelle via le jeton {prompt}',
      shortNote: 'Vous gérez les options CLI, l’authentification et la sortie.',
      modes: 'PTY interactif ou exécution ponctuelle avec le paramètre {prompt}',
      installAndAuth: 'Résolution du chemin exécutable sans exécuter automatiquement des binaires inconnus.',
      limits: 'Pas d’adaptateur intégré complet ; les drapeaux et l’authentification restent sous votre responsabilité.',
    },
  ],
  pages: {
    home: {
      route: '/fr/',
      title: 'Branchloom — Orchestration d’agents IA & planification sur Windows',
      description:
        'Planifiez visuellement et orchestrez vos propres agents IA sur Windows. Utilisez Codex CLI, Claude Code, Gemini CLI et Antigravity avec Kanban, tableau blanc, worktrees Git et revue d’équipe.',
      hero: {
        heading: 'Planifiez ensemble. Développez avec vos agents.',
        lead:
          'Un espace de travail Windows qui réunit orchestration d’agents de programmation IA et planification visuelle. Lancez Codex CLI, Claude Code, Gemini CLI, Antigravity CLI ou vos commandes dans des worktrees Git isolés — ou planifiez sans compte IA.',
        primaryCta: {
          href: '/download/',
          label: `Télécharger pour Windows (${SITE_FACTS.releaseTag})`,
          track: 'download_page_click',
        },
        secondaryCta: {
          href: SITE_FACTS.repoUrl,
          label: 'Voir sur GitHub',
          external: true,
          track: 'github_repository_click',
        },
        demoLink: {
          href: '/demo/',
          label: 'Essayer la démo interactive',
        },
        metaNote:
          'Application Windows 11 · Apportez votre CLI & compte fournisseur · PolyForm Noncommercial 1.0.0',
        media: {
          id: 'hero-tasks',
          animated: '/assets/media/atlas-tasks.gif',
          still: '/assets/media/atlas-board.png',
          stillWebp: '/assets/media/atlas-board.webp',
          width: 1384,
          height: 884,
          alt: 'Espace de travail Branchloom montrant le tableau Kanban Atlas, le passage à la vue Tableau et le filtrage d’une tâche',
          label: 'Tableau Kanban et vue Tableau partageant la même carte',
          caption: `Aperçu du code source actuel (${SOURCE_AHEAD_FR}) : Atlas est un projet exemple avec des tâches et profils fictifs.`,
        },
      },
      pillars: [
        {
          heading: 'Orchestration d’agents de programmation IA',
          summary:
            'Coordonnez plusieurs agents depuis un seul tableau au lieu de terminaux isolés. Séparez les tâches parallèles dans des worktrees Git, repérez les chevauchements de fichiers tôt et relisez les diffs avant de fusionner localement.',
          points: [
            'Jusqu’à 4 agents simultanés par projet dans des worktrees Git isolés par carte.',
            'Étapes de workflow reproductibles, files à durée limitée et boîte de décisions pour les exécutions en pause.',
            'Revue de diff et tests du projet avant git merge --ff-only local — jamais de push GitHub automatique.',
          ],
          link: {
            href: '/multi-agent-orchestration/',
            label: 'Explorer l’orchestration d’agents',
          },
        },
        {
          heading: 'Planification visuelle collaborative de projets',
          summary:
            'Planifiez idées, parcours et jalons près du code — en solo dans un dossier local ou en équipe sur un tableau partagé (collaboration d’équipe en préversion).',
          points: [
            'Basculez entre Kanban et Tableau sur exactement le même identifiant de carte.',
            'Esquissez des flux sur le Tableau blanc et ne promouvez en tâches que les brouillons choisis.',
            'Fonctionne entièrement sans compte IA ; les métadonnées locales restent dans SQLite hors de votre dépôt Git.',
          ],
          link: {
            href: '/team-collaboration/',
            label: 'Explorer la planification & les équipes',
          },
        },
      ],
      demos: [
        {
          id: 'demo-whiteboard',
          heading: 'Esquissez une fonctionnalité avant de vous engager',
          body:
            'Cartographiez les flux utilisateur sur le Tableau blanc à côté d’un aperçu en lecture seule de la structure Git. Tout reste à l’état de brouillon tant que vous ne promouvez pas explicitement des éléments en tâches.',
          links: [
            { href: '/team-collaboration/#whiteboard', label: 'Comment les brouillons deviennent des tâches' },
            { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Documentation du tableau blanc', external: true },
          ],
          media: {
            id: 'whiteboard-canvas',
            animated: '/assets/media/atlas-canvas.gif',
            still: '/assets/media/atlas-whiteboard.png',
            stillWebp: '/assets/media/atlas-whiteboard.webp',
            width: 1384,
            height: 884,
            alt: 'Tableau blanc d’architecture Branchloom montrant les étapes reliées d’un parcours carte hors ligne et le changement de thème',
            label: 'Tableau blanc d’architecture avec frontière brouillon/plan',
            caption: `Aperçu du code source (${SOURCE_AHEAD_FR}) : capture Atlas. Les brouillons ne démarrent jamais d’agent automatiquement.`,
          },
        },
        {
          id: 'demo-memory',
          heading: 'Retrouvez les raisons d’une décision',
          body:
            'Reliez des notes de projet avec des liens wiki et associez des commits Git comme sources pour voir quand les fichiers changent. Un index local garde tâches, journaux et notes interrogeables sur votre PC.',
          links: [
            { href: '/docs/#product-facts', label: 'Stockage local & confidentialité' },
            { href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, label: 'Documentation Mémoire', external: true },
          ],
          darkStage: true,
          media: {
            id: 'memory-notes',
            animated: '/assets/media/atlas-notes.gif',
            still: '/assets/media/atlas-memory.png',
            stillWebp: '/assets/media/atlas-memory.webp',
            width: 1384,
            height: 884,
            alt: 'Vue Mémoire Branchloom en thème sombre affichant un graphe de 12 notes reliées et le panneau des commits Git sources',
            label: 'Notes de projet liées et provenance Git (thème sombre)',
            caption: `Aperçu du code source (${SOURCE_AHEAD_FR}) : thème sombre Atlas. Les notes restent dans SQLite hors du dépôt.`,
          },
        },
        {
          id: 'demo-table',
          heading: 'Un seul enregistrement de tâche entre Kanban, Tableau et revue',
          body:
            'Déplacez les cartes visuellement en Kanban, puis passez en Tableau pour parcourir priorités, prochaines étapes et échéances — toujours reliés à la même carte, aux mêmes sessions et au même état Git.',
          links: [
            { href: '/multi-agent-orchestration/#review-queue', label: 'Revue de diff & file d’intégration' },
            { href: '/download/', label: 'Installer sous Windows' },
          ],
          media: {
            id: 'table-still',
            still: '/assets/media/atlas-table.png',
            stillWebp: '/assets/media/atlas-table.webp',
            width: 1384,
            height: 884,
            alt: 'Vue Tableau Branchloom regroupant les tâches par domaine de planification avec responsable, prochaine étape, date et priorité',
            label: 'Vue Tableau groupée par domaine de planification',
            caption: `Capture du code source (${SOURCE_AHEAD_FR}) : domaines, prochaines étapes et priorités Atlas.`,
          },
        },
      ],
      workflowExample: {
        heading: 'Comment deux développeurs coordonnent des agents mixtes sur une même app',
        intro: `Aperçu espace équipe (${SOURCE_AHEAD_FR} ; le PC propriétaire reste en ligne pour la coordination locale, validation physique sur deux appareils en attente) : un développeur utilise Codex CLI et sa collègue Claude Code.`,
        steps: [
          {
            title: 'Découper la fonctionnalité ensemble',
            detail: 'Répartissez les tâches sur le Tableau blanc ou le Kanban, posez les dépendances et notez le format de données partagé dans Team Memory.',
          },
          {
            title: 'Lancer chaque agent dans son worktree',
            detail: 'Chaque développeur exécute sa propre CLI (Codex CLI ou Claude Code) dans un worktree local isolé. Identifiants et journaux restent locaux.',
          },
          {
            title: 'Repérer conflits et questions tôt',
            detail: 'La détection de conflits signale les fichiers touchés en commun tandis que la boîte de décisions rassemble les exécutions en pause.',
          },
          {
            title: 'Inspecter diffs et tests avant intégration',
            detail: 'Un bundle Git vérifié est envoyé en quarantaine propriétaire pour relecture du diff, tests isolés et fusion manuelle fast-forward.',
          },
        ],
        note: 'Vous travaillez seul ? Ignorez totalement les fonctions d’équipe : ouvrez un dossier local, planifiez visuellement et lancez des worktrees parallèles.',
      },
    },

    orchestration: {
      route: '/fr/multi-agent-orchestration/',
      title: 'Orchestration multi-agents sous Windows — Branchloom',
      description:
        'Exécutez plusieurs agents IA en parallèle sous Windows avec worktrees Git isolés, détection de conflits, files temporisées, reprise de session Codex et intégration fast-forward vérifiée.',
      breadcrumb: 'Orchestration multi-agents',
      heading: 'Orchestration multi-agents sous Windows',
      lead:
        'Exécutez Codex CLI, Claude Code, Gemini CLI, Antigravity CLI ou vos propres commandes côte à côte sans jongler entre des onglets de terminal aveugles. Chaque carte relie brief, worktree isolé, terminal et revue.',
      sections: [
        {
          id: 'parallel-worktrees',
          heading: 'Exécutions parallèles avec worktrees Git isolés',
          body:
            'Par défaut, un seul agent travaille dans votre dossier projet. Pour mener des tâches indépendantes en parallèle, activez un worktree Git isolé par carte ou étape de workflow.',
          bullets: [
            'Parallélisme configurable de 1 à 4 agents simultanés par projet (2 par défaut) avec verrouillage transactionnel SQLite.',
            'Jusqu’à 8 prédécesseurs explicites par carte ; les tâches dépendantes attendent des résultats vérifiés ou une validation explicite.',
            'Limite honnête : un worktree Git sépare branches et dossiers sur le plan organisationnel, sans former de bac à sable OS. Chaque CLI s’exécute avec vos droits utilisateur locaux.',
          ],
        },
        {
          id: 'conflict-radar',
          heading: 'Détection des conflits entre worktrees actifs et enregistrés',
          body:
            'Lorsque deux agents ou plus travaillent sur un même projet, Branchloom inspecte périodiquement les chemins réels issus de Git et signale les fichiers partagés.',
          bullets: [
            'Contrôle en lecture seule sur jusqu’à 20 sessions ou worktrees pairs.',
            'Revérifié juste avant chaque git merge --ff-only confirmé avec demande de confirmation supplémentaire en cas de chevauchement.',
            'Conçu comme alerte précoce, non comme résolveur automatique de conflits.',
          ],
        },
        {
          id: 'queues-and-gates',
          heading: 'Étapes de workflow, files à durée limitée et pauses sûres',
          body:
            'Transformez les tâches répétitives en parcours multi-étapes avec choix d’agent, modèle et effort par colonne (Codex et Antigravity). La file To-Do en série est désactivée par défaut.',
          bullets: [
            'Durée concrète (1, 4 ou 8 heures) ou heure limite locale jusqu’à 24 h ; à expiration, aucune nouvelle tâche n’est lancée.',
            'La mise en pause sécurisée bloque les nouveaux lancements sans tuer brutalement une session active.',
            'Vérifications post-carte facultatives : npm test dans un checkout séparé, QA navigateur local ou revue Codex indépendante en lecture seule.',
            'Après redémarrage ou perte réseau, aucune session interrompue n’est relancée silencieusement.',
          ],
        },
        {
          id: 'review-queue',
          heading: 'Revue de diff, Boîte de décisions et file d’intégration',
          body:
            'La validation reste humaine. Relisez un diff local borné (jusqu’à 256 Kio, 60 fichiers, 1 200 lignes) avec commentaires persistants hors du dépôt avant de mettre un commit en file d’intégration.',
          bullets: [
            'L’intégration manuelle vérifie la propreté du checkout, la confirmation du diff et les tests npm avant git merge --ff-only.',
            'Les branches divergentes s’arrêtent proprement et proposent un worktree d’intégration dédié.',
            'La Boîte de décisions réunit workflows en pause, sessions interrompues, rapports QA et commentaires ouverts.',
            'Les runs Codex enregistrent leur ID de conversation pour un codex resume <ID> délibéré.',
          ],
        },
      ],
      qaHeading: 'Questions courantes sur les agents parallèles',
      qa: [
        {
          question: 'Comment exécuter plusieurs agents Codex en parallèle sur Windows ?',
          answer:
            'Ouvrez un dépôt Git contenant au moins un commit dans Branchloom, réglez la limite parallèle (jusqu’à 4 agents) et activez un worktree Git isolé sur chaque carte indépendante.',
        },
        {
          question: 'Comment éviter que deux agents modifient les mêmes fichiers ?',
          answer:
            'Isolez les tâches parallèles dans des worktrees distincts, déclarez les dépendances entre cartes et surveillez la détection de conflits en lecture seule avant l’intégration.',
        },
        {
          question: 'Branchloom fonctionne-t-il nativement sous Windows sans WSL ?',
          answer:
            'Oui. Branchloom est une application desktop Windows 11 native qui détecte et lance directement vos binaires CLI Windows (dont WinGet pour Codex et Claude Code).',
        },
        {
          question: 'Branchloom pousse-t-il automatiquement vers GitHub ?',
          answer:
            'Non. Aucun push distant automatique n’est effectué. Même la file d’intégration locale se limite à un git merge --ff-only vérifié.',
        },
      ],
    },

    collaboration: {
      route: '/fr/team-collaboration/',
      title: 'Planification visuelle & collaboration d’équipe — Branchloom',
      description:
        'Planifiez vos projets avec Kanban, Tableau, Tableau blanc et Mémoire — seul sans compte IA, ou en équipe (préversion) avec vos propres agents de programmation.',
      breadcrumb: 'Planification & Équipes',
      heading: 'Planification visuelle et collaboration d’équipe',
      lead:
        'Dans Branchloom, la planification est un véritable espace de travail, pas un prompt éphémère. Esquissez sur le Tableau blanc, pilotez vos priorités en Kanban et Tableau et collaborez avec des coéquipiers utilisant leurs propres CLI.',
      sections: [
        {
          id: 'kanban-table',
          heading: 'Kanban, Tableau, Idées et Calendrier sur un seul modèle',
          body:
            'Démarrez un projet local sans créer de compte ni connecter de modèle IA. Recueillez des idées ou importez des cartes Trello choisies avant de les promouvoir sur le tableau.',
          bullets: [
            'Kanban et Tableau modifient exactement le même identifiant de carte avec domaines, prochaines étapes, priorités, étiquettes, dates et dépendances.',
            'La saisie vocale locale facultative (module séparé nécessitant Python 3.13 + setup-voice.ps1) transcrit sur CPU avec Faster-Whisper sans envoi cloud.',
            'Aperçu web intégré, maquettes UI (Desktop, Tablette, Mobile) avec validation explicite et courte reproduction de bugs.',
          ],
        },
        {
          id: 'whiteboard',
          heading: 'Tableau blanc d’architecture avec frontière brouillon explicite',
          body:
            'Disposez notes, listes, formes, zones, images PNG locales, liens et connecteurs — ou chargez un aperçu en lecture seule de la structure Git.',
          bullets: [
            'Les ajouts visuels restent des brouillons jusqu’à promotion explicite vers une colonne du Kanban.',
            'Sélectionnez jusqu’à 12 blocs enregistrés pour demander à Codex CLI des explications appuyées sur les sources sans modification directe.',
            'Inspectez les chaînes d’imports JS/TS relatifs et créez des brouillons de tâches liés.',
          ],
        },
        {
          id: 'team-workspaces',
          heading: 'Tableaux d’équipe, rôles et exécution locale par membre (Préversion)',
          body: `La collaboration d’équipe est en préversion : rejoignez un projet hébergé par code d’invitation (${SOURCE_AHEAD_FR}) ou lancez un coordinateur local sur le PC propriétaire (PC en ligne requis ; validation physique deux appareils en attente).`,
          bullets: [
            'Rôles explicites (Owner, Admin, Member, Developer, Viewer) et droits séparés par projet ; les propositions exigent une approbation.',
            'Avec start_agent, chaque membre exécute sa propre CLI locale sur son checkout Git. Jetons fournisseur et journaux bruts restent sur son appareil.',
            'Avec share_result, le membre vérifie ses commits et envoie un bundle Git borné vers la quarantaine propriétaire pour revue de diff, tests isolés et fast-forward manuel.',
            'Team Memory (Préversion) relie 2 à 8 cartes autour d’accords de formats de données partagés.',
          ],
        },
        {
          id: 'preview-honesty',
          heading: 'Limites actuelles de la préversion et compagnon iPhone',
          body: 'Branchloom documente ses limites actuelles en toute transparence :',
          bullets: [
            'La coordination locale exige que le PC propriétaire reste éveillé avec l’application ouverte.',
            'Les tests automatisés multi-processus passent en CI, tandis que la validation physique complète sur deux appareils réels reste ouverte.',
            'Un compagnon iPhone natif séparé (mobile/, préversion TestFlight interne) offre un accès lecture seule sur HTTPS/Tailscale Serve sans lancer d’agents ni modifier les cartes.',
          ],
        },
      ],
      tutorialHeading: 'Parcours (Préversion équipe) : Deux développeurs avec Codex CLI et Claude Code',
      tutorialSteps: [
        {
          step: '1. Définir le périmètre et les cartes',
          text: 'Créez le projet partagé, esquissez la fonctionnalité sur le Tableau blanc et promouvez deux cartes indépendantes accompagnées d’un accord Team Memory.',
        },
        {
          step: '2. Accorder des droits explicites',
          text: 'Attribuez les rôles et activez explicitement le contrôle des tâches, start_agent et, si besoin, share_result pour le coéquipier.',
        },
        {
          step: '3. Exécuter sur la machine de chaque membre',
          text: 'Le développeur A lance Codex CLI dans son worktree local ; le développeur B lance Claude Code sur sa copie locale au commit de base confirmé.',
        },
        {
          step: '4. Relire en quarantaine avant d’intégrer',
          text: 'Les fichiers communs déclenchent une alerte. Le bundle Git filtré est relu dans un checkout isolé avec tests npm avant git merge --ff-only local.',
        },
      ],
    },

    download: {
      route: '/fr/download/',
      title: `Télécharger Branchloom ${SITE_FACTS.releaseTag} pour Windows — Branchloom`,
      description: `Téléchargez l’installeur Windows 11 vérifié Branchloom ${SITE_FACTS.releaseTag}, vérifiez le SHA-256, ${SIGNING_META_FR[SITE_FACTS.signingState] || SIGNING_META_FR.unverified}, ou compilez depuis les sources.`,
      breadcrumb: 'Télécharger',
      heading: 'Télécharger Branchloom pour Windows',
      lead:
        'Installez la dernière version publiée pour Windows ou compilez depuis les sources. La planification locale fonctionne immédiatement sans compte ; connectez vos CLI d’agents quand vous le souhaitez.',
      releaseCard: {
        version: SITE_FACTS.releaseTag,
        date: SITE_FACTS.releaseDate,
        verifiedDate: SITE_FACTS.verifiedDate,
        fileName: SITE_FACTS.installerName,
        size: SITE_FACTS.installerSizeLabel,
        sha256: SITE_FACTS.installerSha256,
        downloadUrl: SITE_FACTS.installerUrl,
        latestReleaseUrl: SITE_FACTS.releasesUrl,
        releaseNotesUrl: SITE_FACTS.releaseNotesUrl,
        signingStatus:
          SITE_FACTS.signingState === 'unsigned'
            ? 'Installeur NSIS communautaire non signé'
            : SITE_FACTS.signingStatus,
        os: 'Windows 11 (application desktop 64 bits)',
        signingNote: SIGNING_NOTE_FR[SITE_FACTS.signingState] || SIGNING_NOTE_FR.unverified,
        updateNote:
          'Les versions installées vérifient GitHub Releases toutes les 6 heures et demandent confirmation avant mise à jour. Les versions portables et sources se mettent à jour manuellement.',
      },
      quickstart: [
        {
          title: 'Installer et ouvrir un dossier',
          detail: `Exécutez ${SITE_FACTS.installerName} (installation utilisateur sans droits admin) et ouvrez votre dossier de code. Pour les worktrees parallèles, utilisez un dépôt Git avec au moins un commit.`,
        },
        {
          title: 'Planifier votre première tâche',
          detail: 'Créez une carte sur le Kanban, passez au Tableau pour la priorité et la prochaine étape, ou esquissez sur le Tableau blanc sans compte IA.',
        },
        {
          title: 'Connecter une CLI d’agent',
          detail: 'Installez et connectez séparément Codex CLI, Claude Code, Gemini CLI, Antigravity CLI ou une commande personnalisée, puis vérifiez la détection dans Agents.',
        },
        {
          title: 'Exécuter en worktree et relire',
          detail: 'Activez un worktree Git isolé avant les tâches parallèles et inspectez diff et tests avant l’intégration locale.',
        },
      ],
      sourceBuild: {
        requirements:
          'Windows 11, Node.js 24 et Git. Visual Studio C++ Build Tools peut être nécessaire si aucun binaire natif précompilé n’est disponible pour better-sqlite3 ou node-pty.',
        commands: `git clone https://github.com/mschr703/branchloom.git\nSet-Location branchloom\nnpm ci\nnpm run doctor\nnpm run dev`,
        note: 'npm run dev lance Vite sur 127.0.0.1:5181 et ouvre Electron. Pour un build de production local, lancez npm run build puis npm start.',
      },
      licensing: {
        heading: 'Licence et coûts fournisseurs',
        paragraphs: [
          'Le code source actuel et les builds Windows sont publiés sous la licence PolyForm Noncommercial License 1.0.0. Le code est lisible publiquement sur GitHub, mais ce n’est pas une licence open source approuvée par l’OSI. L’usage non commercial autorisé est gratuit.',
          'Tout usage commercial requiert une licence écrite distincte du titulaire des droits. Aucun tarif ni paiement commercial n’est proposé ici ; contactez le mainteneur via GitHub Issues sans partager d’informations confidentielles.',
          'Branchloom n’inclut aucun crédit de modèle IA. Abonnements, frais API et limites restent facturés directement par votre fournisseur CLI (OpenAI, Anthropic, Google, etc.).',
        ],
      },
    },

    docs: {
      route: '/fr/docs/',
      title: 'Documentation, Faits produit & FAQ — Branchloom',
      description:
        'Centre d’aide Branchloom interrogeable : démarrage Windows 11, CLI d’agents, dépannage vérifié, faits produit, guides du dépôt et réponses aux questions fréquentes.',
      breadcrumb: 'Documentation & Faits',
      heading: 'Documentation et faits produit vérifiés',
      lead:
        'Chaque affirmation ci-dessous est vérifiée directement par rapport au dépôt public Branchloom, à la dernière version Windows et aux documents de licence.',
      productFacts: [
        { label: 'Date de vérification', value: SITE_FACTS.verifiedDate },
        { label: 'Installeur Windows vérifié', value: `${SITE_FACTS.releaseTag} (${SITE_FACTS.releaseDate}, ${FOOTER_SIGNING_FR}) — vérifier GitHub Releases pour des builds plus récents` },
        { label: 'Code source audité', value: `main @ ${SITE_FACTS.sourceCommitShort} (captures desktop, UI 5 langues et accès équipe ; ${SOURCE_AHEAD_FR})` },
        { label: 'Système d’exploitation', value: 'Windows 11 desktop (Electron, TypeScript, React, SQLite). Aucune version desktop macOS ou Linux.' },
        { label: 'Agents pris en charge', value: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (préversion) et commandes CLI personnalisées.' },
        { label: 'Compte IA requis ?', value: 'Facultatif. Kanban, Tableau, Tableau blanc, Idées, Calendrier et Mémoire fonctionnent sans compte IA.' },
        { label: 'Données locales & confidentialité', value: 'Métadonnées, tableaux blancs, notes et journaux locaux stockés dans SQLite hors du dépôt Git. Accès navigateur agent désactivé par défaut.' },
        { label: 'Équipe & mobile', value: `Préversion : coordinateur local (PC propriétaire en ligne) et bundle en quarantaine ; accès équipe hébergé dans les sources (${SOURCE_AHEAD_FR}) ; validation physique deux appareils en attente. Compagnon iPhone TestFlight interne lecture seule.` },
        { label: 'Licence', value: 'PolyForm Noncommercial License 1.0.0 (code source disponible, non open source OSI). Usage commercial soumis à licence écrite.' },
        { label: 'Langues disponibles', value: `Site web : 8 langues · UI de l’app (${SOURCE_AHEAD_FR}) : 5 langues (DE, EN, FR, ZH-CN, RU ; couverture partielle) · README GitHub : 8 langues.` },
      ],
      guideGroups: [
        {
          heading: 'Orchestration & sécurité Git',
          links: [
            { label: 'Worktrees Git isolés', href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, note: 'Worktrees par carte, réutilisation, nettoyage et fusions ff-only.' },
            { label: 'Exécutions parallèles & dépendances', href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, note: '1 à 4 agents simultanés, verrous SQLite et prédécesseurs.' },
            { label: 'Détection de conflits', href: `${SITE_FACTS.docsBaseUrl}/CONFLICT_RADAR.md`, note: 'Repérage en lecture seule des chemins Git partagés.' },
            { label: 'File To-Do & limites de temps', href: `${SITE_FACTS.docsBaseUrl}/QUEUE.md`, note: 'Aperçu de démarrage, délais, tests npm et revue indépendante.' },
            { label: 'Revue de diff & intégration', href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`, note: 'Commentaires sur diff, checkout de test isolé et fusion locale.' },
            { label: 'Diagnostic des agents & Antigravity', href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`, note: 'Détection CLI, WinGet, statut de connexion et traces.' },
            { label: 'Reprise de session Codex', href: `${SITE_FACTS.docsBaseUrl}/SESSION_RESUME.md`, note: 'Récupération après redémarrage et codex resume.' },
          ],
        },
        {
          heading: 'Planification visuelle, design & mémoire',
          links: [
            { label: 'Tableau blanc d’architecture', href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, note: 'Canevas libre, structure Git, chaînes d’imports et promotion explicite.' },
            { label: 'Planification des flux', href: `${SITE_FACTS.docsBaseUrl}/WORKFLOW_PLANNING.md`, note: 'Brouillons de parcours Codex en lecture seule.' },
            { label: 'Project Memory & Team Memory', href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, note: 'Notes liées, commits sources, index FTS5 local et coordination.' },
            { label: 'Idées & importation Trello', href: `${SITE_FACTS.docsBaseUrl}/IDEAS.md`, note: 'Backlog/Roadmap, connexion Trello lecture seule et JSON hors ligne.' },
            { label: 'Maquettes UI & reproduction de bugs', href: `${SITE_FACTS.docsBaseUrl}/CARD_WIREFRAME.md`, note: 'Écrans Desktop/Tablette/Mobile, validations et rejeu local.' },
            { label: 'Saisie vocale locale', href: `${SITE_FACTS.docsBaseUrl}/VOICE.md`, note: 'Module facultatif Faster-Whisper CPU via Python 3.13.' },
          ],
        },
        {
          heading: 'Équipe, mobile & gouvernance',
          links: [
            { label: 'Synchronisation d’équipe', href: `${SITE_FACTS.docsBaseUrl}/TEAM_SYNC.md`, note: 'Préversion : rôles, brouillons Yjs et propositions de tableau blanc.' },
            { label: 'Aperçu équipe local', href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, note: 'Préversion : deux profils, invitations et tests de reprise.' },
            { label: 'Remise de résultats (Bundle)', href: `${SITE_FACTS.docsBaseUrl}/TEAM_MEMBER_HANDOFF.md`, note: 'Préversion : bundles Git filtrés, quarantaine et fast-forward.' },
            { label: 'Salles de revue par captures', href: `${SITE_FACTS.docsBaseUrl}/TEAM_REVIEW.md`, note: 'Préversion : liens invités pour annotations ponctuelles.' },
            { label: 'Compagnon iPhone (Préversion)', href: `${SITE_FACTS.docsBaseUrl}/MOBILE_IOS.md`, note: 'Préversion TestFlight interne lecture seule via Tailscale Serve.' },
            { label: 'Licence commerciale', href: SITE_FACTS.commercialLicenseDocUrl, note: 'Limites PolyForm Noncommercial 1.0.0 et demandes.' },
          ],
        },
      ],
      faq: [
        {
          question: 'Existe-t-il un tableau Kanban pour Codex et Claude Code sous Windows ?',
          answer:
            'Oui. Branchloom est un espace Windows 11 réunissant Kanban, Tableau et Tableau blanc avec intégration directe de Codex CLI, Claude Code, Gemini CLI, Antigravity CLI et commandes personnalisées.',
        },
        {
          question: 'Comment deux développeurs collaborent-ils avec des agents IA ?',
          answer:
            'Dans l’espace équipe (préversion), les membres partagent un tableau et des accords Team Memory. Chacun lance sa propre CLI localement dans son worktree Git puis envoie un bundle Git filtré pour revue isolée et fusion manuelle par le propriétaire.',
        },
        {
          question: 'Branchloom est-il open source et gratuit pour un usage commercial ?',
          answer:
            'Le code source est public sur GitHub sous PolyForm Noncommercial License 1.0.0, qui n’est pas une licence open source OSI. L’usage non commercial est gratuit ; l’usage commercial exige une licence écrite.',
        },
        {
          question: 'Branchloom inclut-il des modèles IA ou fonctionne-t-il hors ligne ?',
          answer:
            'Branchloom n’est pas un fournisseur de modèles. Planification visuelle, notes locales, inspection Git et transcription Whisper locale fonctionnent localement ; les CLI cloud requièrent votre propre compte et internet.',
        },
        {
          question: 'Pourquoi Windows affiche-t-il un avertissement SmartScreen ?',
          answer: `Les installeurs communautaires non signés (y compris ${SITE_FACTS.sourceAheadBaselineTag}) ne disposent pas de certificat Authenticode. Vérifiez toujours l’empreinte SHA-256 par rapport à GitHub Releases ou compilez depuis les sources.`,
        },
      ],
    },

    compare: {
      route: '/fr/compare/',
      title: 'Comparer Branchloom vs Kangentic, Vibe Kanban & Conductor',
      description:
        'Comparaison équitable par critères entre Branchloom, Kangentic, Vibe Kanban et Conductor : OS, agents, worktrees Git, planification visuelle, équipe et licence.',
      breadcrumb: 'Comparer',
      heading: 'Comment Branchloom se compare aux autres espaces multi-agents',
      lead:
        'Chaque espace de travail fait des compromis différents entre système d’exploitation, licence, nombre d’adaptateurs et profondeur de planification. Cette comparaison utilise les mêmes critères (vérifiés en décembre 2026).',
      criteriaNote: `Sources : dépôt Branchloom (${SITE_FACTS.sourceAheadBaselineTag} / main @ ${SITE_FACTS.sourceCommitShort}, déc. 2026) et documentation publique de Kangentic, Vibe Kanban (BloopAI/vibe-kanban) et Conductor (Melty Labs), vérifiés en décembre 2026.`,
      rows: [
        {
          criterion: 'Plateforme desktop',
          branchloom: 'Windows 11 desktop (Electron). Pas encore de version native macOS ou Linux.',
          kangentic: 'macOS, Windows et Linux desktop (Electron).',
          vibeKanban: 'Interface web locale multiplateforme via npx vibe-kanban (Rust + React).',
          conductor: 'Desktop macOS natif (Windows/Linux absents ou sur liste d’attente).',
        },
        {
          criterion: 'Licence & tarifs',
          branchloom: 'PolyForm Noncommercial 1.0.0 (gratuit non commercial ; licence écrite pour usage commercial). Vos propres comptes agents.',
          kangentic: 'AGPL-3.0 open source (gratuit pour particuliers/OSS). Vos propres comptes.',
          vibeKanban: 'Apache-2.0 open source (0 $ local ; service cloud BloopAI arrêté en avr. 2026). Vos propres comptes.',
          conductor: 'Propriétaire (offre Mac locale gratuite ; Pro/Teams/Enterprise payants). Vos propres comptes.',
        },
        {
          criterion: 'CLI d’agents supportées',
          branchloom: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (préversion) et commandes personnalisées.',
          kangentic: '15+ adaptateurs intégrés (Claude Code, Codex, Gemini, Cursor, Copilot, Aider, Ollama, etc.).',
          vibeKanban: '10+ adaptateurs intégrés (Claude Code, Codex, Gemini, OpenCode, Copilot, Cursor, Qwen, etc.).',
          conductor: 'Claude Code, Codex, Cursor et OpenCode.',
        },
        {
          criterion: 'Isolation par worktrees Git',
          branchloom: 'Opt-in par carte/étape, 1–4 exécutions parallèles, détection de conflits, commentaires diff et file d’intégration ff-only.',
          kangentic: 'Worktrees Git automatiques par carte avec automatisation par colonne et PR.',
          vibeKanban: 'Worktree Git, branche et serveur dev dédiés par tâche avec diff inline et création de PR.',
          conductor: 'Worktree Git dédié, terminal, ports, suivi des checks et PR GitHub en un clic.',
        },
        {
          criterion: 'Planification visuelle & mémoire',
          branchloom: 'Kanban + Tableau sur un même ID, Tableau blanc libre avec frontière de promotion, maquettes UI, Idées/Trello et graphe Mémoire. Utilisable sans compte IA.',
          kangentic: 'Kanban complet, imports backlog (GitHub, Jira, Linear, Trello), serveur MCP et graphe de connaissances.',
          vibeKanban: 'Tableau Kanban associé au lanceur et aperçu intégré ; centré sur l’exécution.',
          conductor: 'Lanceur centré sur les fils de code actifs plutôt que sur la planification visuelle.',
        },
        {
          criterion: 'Équipe & mobile',
          branchloom: `Préversion : tableaux partagés, brouillons Yjs, rôles, runs CLI locaux par membre et remise en quarantaine (${SOURCE_AHEAD_FR} ; validation 2 appareils en attente) + compagnon iPhone TestFlight lecture seule.`,
          kangentic: 'Fonctions partagées de tableau/revue ainsi qu’applications iOS et Android.',
          vibeKanban: 'Flux solo local-first depuis la fin du cloud.',
          conductor: 'microVMs cloud payantes, collaboration temps réel Pro/Teams et app iOS.',
        },
      ],
      fairnessBlocks: [
        {
          heading: 'Quand Kangentic convient mieux',
          text: 'Choisissez Kangentic si vous avez besoin de macOS ou Linux, voulez 15+ adaptateurs CLI prêts à l’emploi, préférez une licence OSI AGPL-3.0 ou utilisez Jira/Linear et Android.',
        },
        {
          heading: 'Quand Vibe Kanban convient mieux',
          text: 'Choisissez Vibe Kanban si vous cherchez un outil open source Apache-2.0 multiplateforme démarrant en quelques secondes via npx vibe-kanban avec flux PR direct.',
        },
        {
          heading: 'Quand Conductor convient mieux',
          text: 'Choisissez Conductor si vous travaillez sur macOS et souhaitez une expérience Mac native avec PR en un clic ou microVMs cloud payantes.',
        },
        {
          heading: 'Quand Branchloom est le meilleur choix',
          text: 'Choisissez Branchloom si vous développez sous Windows 11 et voulez un espace calme donnant la même importance à la planification visuelle (Kanban, Tableau, Tableau blanc, Mémoire) et à l’orchestration d’agents — y compris sans compte IA.',
        },
      ],
    },

    codexIntegration: {
      route: '/fr/integrations/codex/',
      title: 'Codex CLI sur Windows avec Kanban & Git Worktrees — Branchloom',
      description:
        'Exécutez OpenAI Codex CLI sous Windows dans Branchloom avec worktrees Git isolés, effort de raisonnement par colonne, reprise de session vérifiée et revue de diff.',
      breadcrumb: 'Intégration Codex CLI',
      heading: 'Codex CLI sous Windows avec Kanban et worktrees Git isolés',
      lead:
        'Branchloom s’intègre en profondeur avec votre installation locale d’OpenAI Codex CLI sous Windows 11. Planifiez visuellement, lancez jusqu’à quatre sessions Codex parallèles, reprenez vos fils vérifiés et relisez les diffs avant fusion.',
      sections: [
        {
          id: 'codex-setup',
          heading: 'Détection, installation WinGet et contrôle de connexion',
          body:
            'Branchloom n’est pas un fournisseur de modèles et ne stocke jamais vos identifiants OpenAI. Vous authentifiez Codex CLI sur Windows et Branchloom vérifie son statut sans appel modèle.',
          bullets: [
            'Détecte codex via --version en résolvant proprement les shims WinGet officiels codex.cmd vers le binaire natif.',
            'Propose une confirmation explicite d’installation WinGet pour OpenAI.Codex depuis l’écran Agents.',
            'Exécute codex login status dans un dossier temporaire (délai 12 s, code de sortie uniquement) lors du clic sur Vérifier.',
          ],
        },
        {
          id: 'codex-execution',
          heading: 'PTY interactif, JSONL ponctuel et effort par colonne',
          body:
            'Définissez vos préréglages Codex globalement et adaptez modèle ou effort de raisonnement par colonne ou étape de workflow.',
          bullets: [
            'Mode interactif dans un terminal PTY xterm.js intégré avec saisie clavier directe et arrêt explicite.',
            'Étapes ponctuelles via codex exec --json --ephemeral avec journal JSONL local borné.',
            'Bloque --dangerously-bypass-approvals-and-sandbox dans les profils automatisés enregistrés.',
          ],
        },
        {
          id: 'codex-resume',
          heading: 'Reprise de session vérifiée, assistants et revues en lecture seule',
          body:
            'Chaque exécution Codex enregistre son identifiant de conversation vérifié pour une reprise maîtrisée, et des assistants lecture seule aident à planifier et relire sans modifier les fichiers.',
          bullets: [
            'Reprenez une session interrompue via codex resume <ID> sans renvoyer d’anciens prompts.',
            'Assistants lecture seule pour brouillons de workflow, Idées, explications du Tableau blanc et portes de revue avant git merge --ff-only.',
            'Outils team_read / team_post disponibles dans les projets en préversion Team Memory.',
          ],
        },
      ],
      qaHeading: 'Questions sur Codex CLI',
      qa: [
        {
          question: 'Ai-je besoin de mon propre compte ou clé API OpenAI ?',
          answer:
            'Oui. Branchloom n’inclut aucun crédit IA. Vous vous connectez directement dans Codex CLI et conservez votre facturation chez OpenAI.',
        },
        {
          question: 'Comment reprendre une session Codex interrompue ?',
          answer:
            'Branchloom enregistre l’ID de thread vérifié localement et propose une reprise explicite via codex resume <ID> depuis la carte ou la Boîte de décisions.',
        },
        {
          question: 'Codex CLI fonctionne-t-il dans des worktrees Git isolés ?',
          answer:
            'Oui. Activez un worktree isolé par carte pour exécuter jusqu’à 4 sessions Codex en parallèle avec détection de conflits et revue de diff.',
        },
      ],
    },

    claudeCodeIntegration: {
      route: '/fr/integrations/claude-code/',
      title: 'Claude Code sur Windows avec Kanban & Git Worktrees — Branchloom',
      description:
        'Utilisez Anthropic Claude Code sous Windows dans Branchloom avec Kanban, worktrees Git isolés, sélection de modèle par colonne, revue de diff et limites vérifiées.',
      breadcrumb: 'Intégration Claude Code',
      heading: 'Claude Code sous Windows avec Kanban et worktrees Git isolés',
      lead:
        'Exécutez votre installation locale d’Anthropic Claude Code sous Windows 11 directement depuis les cartes Branchloom — seul dans des worktrees isolés ou aux côtés de Codex CLI en équipe.',
      sections: [
        {
          id: 'claude-setup',
          heading: 'Détection, installation WinGet et vérification auth',
          body:
            'Branchloom ne stocke jamais vos identifiants Anthropic et ne relaye pas vos requêtes. Installez et connectez Claude Code sur Windows puis associez-le à vos colonnes ou cartes.',
          bullets: [
            'Détection automatique de claude via --version dans l’écran Agents.',
            'Confirmation explicite d’installation WinGet pour Anthropic.ClaudeCode sans accepter de licence tierce à votre place.',
            'Exécute claude auth status dans un dossier temporaire (délai 12 s) lors du contrôle de connexion.',
          ],
        },
        {
          id: 'claude-execution',
          heading: 'Sessions interactives, exécutions ponctuelles et équipes mixtes',
          body:
            'Assignez Claude Code à une colonne ou à une carte précise, y compris en combinaison avec Codex CLI, Gemini CLI ou Antigravity CLI sur le même projet.',
          bullets: [
            'Prend en charge les sessions PTY interactives et les runs ponctuels (-p) avec sélection de modèle par colonne (--model).',
            'Compatible avec worktrees isolés, 1–4 exécutions parallèles, détection de conflits, commentaires diff, tests npm isolés et git merge --ff-only.',
            `En espace équipe (Préversion · ${SOURCE_AHEAD_FR}), un membre exécute Claude Code localement et soumet un bundle Git filtré à la quarantaine propriétaire.`,
          ],
        },
        {
          id: 'claude-limits',
          heading: 'Limites actuelles de l’adaptateur (vérifiées dans le code)',
          body: 'Branchloom précise clairement les écarts actuels entre adaptateurs :',
          bullets: [
            'L’effort de raisonnement par colonne est actuellement pris en charge pour Codex CLI et Antigravity CLI, pas encore pour Claude Code.',
            'La reprise automatique de session par ID n’est actuellement disponible que pour Codex CLI.',
            'Les assistants intégrés de planification/revue en lecture seule reposent actuellement sur un profil Codex CLI.',
          ],
        },
      ],
      qaHeading: 'Questions sur Claude Code',
      qa: [
        {
          question: 'Un coéquipier peut-il utiliser Claude Code pendant qu’un autre utilise Codex CLI ?',
          answer:
            'Oui (préversion équipe). Chaque membre utilise sa propre CLI et son propre compte sur sa copie Git locale ; Branchloom coordonne le tableau, Team Memory et la revue en quarantaine.',
        },
        {
          question: 'Claude Code fonctionne-t-il dans des worktrees Git isolés sur Windows ?',
          answer:
            'Oui. Activez un worktree Git isolé sur n’importe quelle carte ou étape avant de démarrer Claude Code.',
        },
        {
          question: 'Dois-je installer Codex CLI pour utiliser Claude Code dans Branchloom ?',
          answer:
            'Non. La planification visuelle et les exécutions Claude Code fonctionnent sans Codex CLI ; seuls les assistants lecture seule facultatifs requièrent actuellement Codex CLI.',
        },
      ],
    },

    changelog: {
      route: '/fr/changelog/',
      title: 'Historique des versions Windows & Changelog — Branchloom',
      description: `Historique des versions Windows publiées sur GitHub Releases pour Branchloom (dernier instantané vérifié : ${SITE_FACTS.releaseTag}) avec dates, tailles et empreintes SHA-256.`,
      breadcrumb: 'Versions',
      heading: 'Historique des versions Windows publiées',
      lead:
        'Instantané vérifié des versions GitHub Releases publiées pour Branchloom sur Windows 11. Seuls les installeurs publiés figurent ici — les commits non publiés de main ne sont jamais présentés comme livrés.',
      notesLanguageDisclaimer:
        'Les notes ci-dessous proviennent textuellement des GitHub Releases officielles (certaines publiées en allemand, d’autres en anglais). Les versions contenant uniquement un lien de comparaison renvoient directement vers GitHub sans points inventés.',
    },

    notFound: {
      route: '/404.html',
      title: 'Page introuvable — Branchloom',
      description: 'La page Branchloom demandée est introuvable.',
      heading: 'Page introuvable',
      lead: 'Cette adresse ne correspond à aucune page Branchloom publiée. Choisissez une destination vérifiée ci-dessous.',
    },
  },
  demo: {
    ...DEMO_CONTENT_EN,
    route: '/fr/demo/',
    title: 'Démo interactive de l’espace de travail (Atlas) — Branchloom',
    description:
      'Essayez Branchloom dans votre navigateur avec le projet exemple Atlas : Kanban et Tableau, Tableau blanc, runs parallèles Codex et Claude Code, boîte de décisions et revue de diff.',
    breadcrumb: 'Démo interactive',
    heading: 'Simulation interactive de l’espace de travail',
    lead:
      'Parcourez un cycle complet dans votre navigateur avec le projet fictif Atlas Trail Guide (carte de randonnée hors ligne). Tout s’exécute localement en mémoire avec des données d’exemple.',
    simBanner: 'Simulation interactive · Données d’exemple · Aucun agent réel exécuté',
    simDisclaimer:
      'Ici, « carte hors ligne » désigne la fonctionnalité fictive planifiée pour l’app exemple. Branchloom n’embarque pas de modèles cloud hors ligne et cette simulation n’exécute aucune commande shell, opération Git réelle ni synchro d’équipe.',
    ui: {
      projectTitle: 'Atlas Trail Guide',
      projectMilestone: 'Jalon Carte de sentiers hors ligne',
      resetBtn: 'Réinitialiser la simulation',
      resetDone: 'Simulation rétablie à l’état initial Atlas.',
      tabs: {
        board: '1. Tableau & Table',
        whiteboard: '2. Tableau blanc',
        runs: '3. Runs parallèles & Boîte',
        review: '4. Revue de diff',
      },
      checklistTitle: 'Progression du parcours',
      checklist: {
        taskCreatedOrMoved: 'Créer, modifier ou déplacer une tâche (Kanban / Table)',
        viewSwitched: 'Basculer entre Kanban et Table sur la même ID de tâche',
        whiteboardPromoted: 'Promouvoir un brouillon du Tableau blanc vers le Kanban',
        parallelStarted: 'Lancer 2 runs parallèles simulés (Codex & Claude Code)',
        conflictResolved: 'Résoudre la question de chevauchement dans la Boîte de décisions',
        reviewCompleted: 'Accepter ou renvoyer une tâche dans la Revue de diff',
      },
      board: {
        kanbanBtn: 'Vue Kanban',
        tableBtn: 'Vue Tableau',
        addHeading: 'Ajouter une tâche exemple',
        titleLabel: 'Titre de la tâche',
        titlePlaceholder: 'ex. Mettre en cache les courbes d’altitude',
        ownerLabel: 'Responsable',
        agentLabel: 'CLI d’agent',
        priorityLabel: 'Priorité',
        stageLabel: 'Colonne',
        addBtn: 'Ajouter',
        editBtn: 'Modifier',
        saveBtn: 'Enregistrer',
        cancelBtn: 'Annuler',
        moveLeft: 'À gauche',
        moveRight: 'À droite',
        nextStepLabel: 'Prochaine étape',
        feedbackPrefix: 'Retour de revue :',
        stages: {
          todo: 'À faire',
          planning: 'Planification',
          executing: 'Exécution',
          review: 'Revue',
          done: 'Terminé',
        },
        tableHeaders: {
          task: 'Tâche',
          stage: 'Étape',
          owner: 'Responsable',
          agent: 'Agent',
          priority: 'Priorité',
          actions: 'Actions',
        },
      },
      whiteboard: {
        intro:
          'Ajoutez des notes, déplacez-les sur la grille, reliez les idées et promouvez explicitement un brouillon en carte Kanban. Promouvoir une note ne lance jamais d’agent automatiquement.',
        addTitleLabel: 'Titre de la note',
        addTitlePlaceholder: 'ex. Mode carte basse consommation',
        addDetailLabel: 'Détail',
        addDetailPlaceholder: 'Courte note de périmètre',
        addBtn: 'Ajouter une note',
        connectFromLabel: 'Relier de',
        connectToLabel: 'vers',
        connectBtn: 'Relier les notes',
        moveLeft: 'Gauche',
        moveRight: 'Droite',
        moveUp: 'Haut',
        moveDown: 'Bas',
        promoteBtn: 'Promouvoir la note vers le Kanban (À faire)',
        promotedBadge: 'Promue sur le Kanban',
        draftBadge: 'Brouillon',
        connectionsLabel: 'Connexions :',
        noSelection: 'Sélectionnez une note à déplacer ou promouvoir.',
        promotedStatus: '« {title} » promue dans À faire sur le Kanban (aucun agent lancé automatiquement).',
      },
      runs: {
        intro:
          'Affectez deux tâches indépendantes à deux CLI différentes (Codex CLI et Claude Code) et lancez deux runs parallèles simulés dans des worktrees Git séparés (jusqu’à 4 emplacements).',
        slotLabel: 'Emplacements simulés :',
        startBtn: 'Lancer 2 runs parallèles',
        runningBtn: 'Simulation en cours…',
        restartBtn: 'Relancer le duo',
        boundaryNote:
          'Limite honnête : les worktrees Git isolent les dossiers de travail, pas les chevauchements logiques de fichiers. La détection de conflits vous avertit avant la fusion.',
        conflictTitle: 'Détection de conflits : chemin de fichier partagé repéré',
        conflictBody:
          'Les deux worktrees simulés modifient src/offline/trail-store.ts. Coordonnez avant de fusionner.',
        inboxTitle: 'Boîte de décisions : Mira (Claude Code) attend votre réponse',
        inboxQuestion:
          'Question depuis wt/atlas-offline-ui : faut-il stocker les profils d’altitude en int16 ou float32 dans src/offline/trail-store.ts pour correspondre au cache d’Alex ?',
        resolveOptionA: 'Utiliser int16 quantifié et intégrer d’abord la carte d’Alex',
        resolveOptionB: 'Extraire TrailStoreSchema dans une interface partagée dédiée',
        resolvedNote: 'Décision enregistrée : « {choice} ». Les deux runs simulés sont passés en Revue.',
        goToReviewBtn: 'Ouvrir la Revue de diff',
        statusLabels: {
          idle: 'En attente',
          running: 'En cours dans un worktree isolé',
          paused: 'En pause — attend dans la Boîte de décisions',
          completed: 'Terminé — prêt pour la Revue de diff',
        },
      },
      review: {
        intro:
          'Examinez le diff fictif et le reçu de test simulé avant l’intégration. Accepter simule un git merge --ff-only local (jamais de push GitHub automatique). Renvoyer replace la carte en Planification avec votre commentaire.',
        selectCardLabel: 'Tâche en Revue',
        noCardsInReview:
          'Aucune tâche en Revue pour le moment. Terminez l’étape Runs parallèles ou déplacez une carte en Revue.',
        diffHeading: 'Extrait de diff Git borné (code Atlas fictif)',
        testReceiptHeading: 'Reçu de vérification simulé',
        testReceiptBody: 'npm test (checkout isolé) : 14/14 vérifications d’exemple réussies · 0 erreur',
        feedbackLabel: 'Note de revue (facultative pour accepter, jointe lors d’un renvoi)',
        feedbackPlaceholder: 'ex. Ajouter un test unitaire pour une empreinte de tuile corrompue',
        acceptBtn: 'Accepter & intégrer localement (ff-only simulé)',
        returnBtn: 'Demander des modifications (retour en Planification)',
        acceptedStatus: '« {title} » acceptée dans Terminé via fusion locale fast-forward simulée. Aucun push distant effectué.',
        returnedStatus: '« {title} » renvoyée en Planification avec votre retour. Modifiez-la sur le Kanban ou relancez-la.',
        completeHeading: 'Cycle exemple terminé',
        completeBody:
          'Vous avez parcouru planification, promotion Tableau blanc, runs parallèles, résolution de conflit et revue de diff humaine. Prêt à essayer l’application desktop Windows ?',
        downloadCta: 'Télécharger Branchloom pour Windows',
        docsCta: 'Lire la documentation de démarrage',
      },
    },
    noscriptWalkthrough: {
      heading: 'La simulation interactive requiert JavaScript — parcours statique ci-dessous',
      intro:
        'JavaScript est désactivé dans votre navigateur. Voici le parcours complet Atlas illustré par de vraies captures desktop :',
      steps: [
        {
          title: '1. Planifier entre Kanban et Tableau',
          body: 'Créez et éditez des cartes sur le Kanban puis basculez vers le Tableau sur la même ID de carte.',
          imgWebp: '/assets/media/atlas-board.webp',
          imgStill: '/assets/media/atlas-board.png',
          alt: 'Tableau Kanban Branchloom pour le projet exemple Atlas',
        },
        {
          title: '2. Esquisser sur le Tableau blanc et promouvoir consciemment',
          body: 'Reliez vos idées et promouvez uniquement les brouillons prêts vers le Kanban sans lancer d’agent automatiquement.',
          imgWebp: '/assets/media/atlas-whiteboard.webp',
          imgStill: '/assets/media/atlas-whiteboard.png',
          alt: 'Tableau blanc d’architecture Atlas dans Branchloom',
        },
        {
          title: '3. Runs parallèles isolés, conflits et revue de diff',
          body: 'Deux développeurs utilisent Codex CLI et Claude Code dans des worktrees séparés, résolvent les questions dans la Boîte de décisions et relisent les diffs avant fusion fast-forward locale.',
          imgWebp: '/assets/media/atlas-memory.webp',
          imgStill: '/assets/media/atlas-memory.png',
          alt: 'Vue Mémoire et provenance de commits Branchloom',
        },
      ],
    },
  },
  docsHub: {
    searchUi: {
      heading: 'Rechercher dans la documentation',
      placeholder: 'Rechercher worktree, codex, smartscreen, dépannage…',
      shortcutHint: 'Touche / pour chercher, ↑/↓ pour choisir, Entrée pour ouvrir, Échap pour effacer',
      clearBtn: 'Effacer',
      resultsCount: '{count} sections correspondantes',
      noResults: 'Aucun résultat pour « {query} ». Essayez l’un de ces thèmes vérifiés :',
      suggestions: ['worktree', 'codex', 'smartscreen', 'divergent', 'voice', 'licence'],
      offlineCtaLabel: 'Télécharger la doc hors ligne (fichier HTML unique, EN)',
      offlineCtaNote: 'Copie HTML autonome lisible localement via file:// sans internet.',
      tocHeading: 'Sur cette page',
    },
    topicGroups: [
      {
        id: 'getting-started',
        category: 'Démarrage',
        heading: 'Démarrer sur Windows 11',
        summary:
          'Installez Branchloom ou compilez depuis les sources, planifiez sans compte IA et connectez votre CLI d’agent dès que vous êtes prêt.',
        steps: [
          {
            title: '1. Vérifier et installer le paquet Windows',
            body: `Téléchargez ${SITE_FACTS.installerName} (ou la dernière version GitHub), vérifiez le SHA-256 sur la page Télécharger et lancez l’installeur utilisateur sans droits admin.`,
          },
          {
            title: '2. Ouvrir un dossier local ou un dépôt Git',
            body: 'Ouvrez n’importe quel dossier pour Kanban, Tableau, Tableau blanc, Idées et Mémoire. Pour les worktrees Git parallèles, choisissez un dépôt Git contenant au moins un commit.',
          },
          {
            title: '3. Planifier visuellement ou tester la démo Atlas',
            body: 'Créez des cartes, passez en Tableau sur le même identifiant ou esquissez sur le Tableau blanc. Les brouillons ne lancent jamais d’agent automatiquement.',
          },
          {
            title: '4. Connecter votre CLI et relire avant de fusionner',
            body: 'Installez et authentifiez séparément Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (préversion) ou une commande personnalisée, puis vérifiez les diffs avant git merge --ff-only.',
          },
        ],
      },
      {
        id: 'coding-agent-clis',
        category: 'CLI d’agents',
        heading: 'Apporter vos propres CLI d’agents',
        summary:
          'Branchloom lance directement vos CLI Windows par liste d’arguments. Identifiants, abonnements et quotas restent chez chaque fournisseur.',
        links: [
          {
            href: '/integrations/codex/',
            label: 'Guide Codex CLI (canonique)',
            note: 'WinGet, codex login status, PTY, JSONL ponctuel, effort par colonne et reprise de session.',
          },
          {
            href: '/integrations/claude-code/',
            label: 'Guide Claude Code (canonique)',
            note: 'WinGet, claude auth status, PTY, ponctuel (-p), modèle par colonne et limites actuelles.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`,
            label: 'Diagnostic des agents, Gemini & Antigravity (GitHub)',
            external: true,
            note: 'Détection PATH/WinGet, limites de préversion Antigravity et commandes {prompt}.',
          },
        ],
      },
      {
        id: 'visual-planning',
        category: 'Planification & Équipe',
        heading: 'Planification visuelle, Mémoire & Préversion équipe',
        summary:
          'Gardez planification, architecture visuelle et coordination d’équipe connectées au dépôt — seul sans compte IA ou en préversion équipe.',
        links: [
          {
            href: '/team-collaboration/',
            label: 'Planification visuelle & Équipes (canonique)',
            note: 'Kanban + Tableau, frontière Tableau blanc, rôles, exécutions membres et remise en quarantaine.',
          },
          {
            href: '/demo/',
            label: 'Simulation interactive Atlas dans le navigateur',
            note: 'Testez Kanban/Tableau, Tableau blanc, runs parallèles, Boîte de décisions et revue de diff.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`,
            label: 'Project Memory & Team Memory (GitHub)',
            external: true,
            note: 'Notes SQLite locales liées, provenance Git et recherche FTS5 hors du dépôt.',
          },
        ],
      },
      {
        id: 'worktrees-review',
        category: 'Worktrees & Revue',
        heading: 'Worktrees Git isolés, runs parallèles & revue de diff',
        summary:
          'Coordonnez 1 à 4 agents en parallèle sans écraser votre dossier principal, puis contrôlez les diffs avant fusion locale.',
        links: [
          {
            href: '/multi-agent-orchestration/',
            label: 'Orchestration multi-agents (canonique)',
            note: 'Worktrees par carte, détection de conflits, files temporisées, Boîte de décisions et ff-only.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`,
            label: 'Référence Git Worktrees (GitHub)',
            external: true,
            note: 'Cycle de vie des worktrees, réutilisation sûre et limites de droits OS.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`,
            label: 'Revue de diff & file d’intégration (GitHub)',
            external: true,
            note: 'Tests npm isolés, branches divergentes et absence de push GitHub automatique.',
          },
        ],
      },
    ],
    troubleshooting: {
      id: 'troubleshooting',
      heading: 'Dépannage de problèmes vérifiés',
      intro:
        'Correctifs concrets issus de la documentation Windows officielle de Branchloom — symptôme, cause, correction et vérification.',
      items: [
        {
          id: 'ts-cli-detection',
          title: 'CLI d’agent introuvable, shim WinGet ou délai de connexion dépassé',
          sourceRef: 'docs/AGENT_DIAGNOSTICS.md',
          symptom:
            'Codex CLI, Claude Code, Gemini CLI ou Antigravity CLI apparaît non détecté ou non connecté dans Agents, ou le contrôle expire après 12 secondes.',
          cause:
            'Le binaire manque dans le PATH Windows actuel, un script wrapper personnalisé non supporté est configuré ou la connexion fournisseur n’a pas encore été effectuée dans le terminal.',
          fix:
            'Installez la CLI via la méthode officielle (ou le bouton WinGet intégré pour OpenAI.Codex / Anthropic.ClaudeCode), redémarrez Branchloom pour recharger PATH et connectez-vous dans PowerShell (codex login ou claude auth login).',
          verification:
            'Exécutez codex --version ou claude --version dans une nouvelle fenêtre PowerShell puis vérifiez le statut dans Branchloom Agents.',
        },
        {
          id: 'ts-divergent-branch',
          title: 'L’intégration locale s’arrête car la branche cible a divergé',
          sourceRef: 'docs/G02_DIVERGENT_INTEGRATION.md',
          symptom:
            'La file d’intégration refuse git merge --ff-only et indique une divergence de la branche cible.',
          cause:
            'De nouveaux commits sont arrivés sur la branche cible (ex. main) après la création du worktree. Branchloom ne force jamais de fusion ni de reset destructif.',
          fix:
            'Ouvrez le worktree d’intégration dédié depuis Branchloom, effectuez le rebase ou le merge proprement dans ce checkout isolé, résolvez les conflits éventuels et relancez vos tests.',
          verification:
            'Confirmez que git status est propre, que les tests passent et que git merge --ff-only réussit localement.',
        },
        {
          id: 'ts-smartscreen-checksum',
          title: 'Avertissement Windows SmartScreen ou contrôle SHA-256',
          sourceRef: 'docs/RELEASE.md',
          symptom:
            'Windows Defender SmartScreen signale un éditeur inconnu au lancement de l’installeur Branchloom Setup.',
          cause: `Les installeurs communautaires non signés (dont ${SITE_FACTS.sourceAheadBaselineTag}) ne comportent pas de certificat Authenticode payant.`,
          fix:
            'Comparez l’empreinte locale via PowerShell Get-FileHash -Algorithm SHA256 <fichier> avec la valeur publiée sur GitHub Releases et la page Télécharger. En cas d’écart, supprimez le fichier et retéléchargez-le ou compilez depuis les sources.',
          verification:
            'Les 64 caractères hexadécimaux SHA-256 correspondent exactement au digest officiel du fichier sur GitHub Releases.',
        },
        {
          id: 'ts-voice-python',
          title: 'Saisie vocale locale indisponible ou échec de setup-voice.ps1',
          sourceRef: 'docs/VOICE.md',
          symptom:
            'La dictée locale est désactivée ou signale l’absence de l’environnement Python / Faster-Whisper.',
          cause:
            'La transcription vocale locale est un module CPU facultatif non inclus dans l’installeur de base ; elle nécessite une configuration unique Python 3.13 (.venv).',
          fix:
            'Installez Python 3.13 sous Windows puis lancez une fois scripts/setup-voice.ps1 depuis le dépôt. Aucun audio n’est envoyé vers des services cloud.',
          verification:
            'Vérifiez que .venv est créé sans erreur et qu’un court enregistrement local remplit le champ texte.',
        },
      ],
    },
  },
};
