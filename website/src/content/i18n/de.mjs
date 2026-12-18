import { DEMO_CONTENT_EN } from '../demo-content.mjs';
import { SITE_FACTS } from '../site-config.mjs';

const SIGNING_NOTE_DE = {
  unsigned: `Verifizierter Release-Stand (${SITE_FACTS.releaseTag}, geprüft ${SITE_FACTS.verifiedDate}). Unsignierter Community-Build: Windows SmartScreen kann beim ersten Start einen Hinweis auf einen unbekannten Herausgeber anzeigen. Prüfe die SHA-256-Prüfsumme unten oder prüfe GitHub Releases auf neuere Builds.`,
  signed: `Verifizierter Release-Stand (${SITE_FACTS.releaseTag}, geprüft ${SITE_FACTS.verifiedDate}). Digital signierter Windows-Build. Prüfe die SHA-256-Prüfsumme unten oder prüfe GitHub Releases auf neuere Builds.`,
  unverified: `Release-Stand (${SITE_FACTS.releaseTag}, geprüft ${SITE_FACTS.verifiedDate}). Der Authenticode-Signierungsstatus wurde für dieses Release noch nicht manuell bestätigt — prüfe die GitHub-Release-Hinweise und die SHA-256-Prüfsumme vor der Installation.`,
};

const SIGNING_META_DE = {
  unsigned: 'Hinweise zum unsignierten Installer prüfen',
  signed: 'Signierungsdetails prüfen',
  unverified: 'Signierungshinweise prüfen',
};

const FOOTER_SIGNING_DE =
  SITE_FACTS.signingState === 'unsigned'
    ? 'unsigniert'
    : SITE_FACTS.signingState === 'signed'
      ? 'signiert'
      : 'Signierung ungeprüft';

const SOURCE_AHEAD_DE = `aktueller Quellstand, dem Installer ${SITE_FACTS.sourceAheadBaselineTag} voraus`;

export const LOCALE_DE = {
  code: 'de',
  htmlLang: 'de',
  prefix: '/de',
  chrome: {
    skipToMain: 'Zum Hauptinhalt springen',
    brandHomeAria: 'Branchloom Startseite',
    menuLabel: 'Menü',
    primaryNavAria: 'Hauptnavigation',
    noscriptNavAria: 'Hauptnavigation (ohne JavaScript)',
    breadcrumbAria: 'Brotkrumennavigation',
    homeLabel: 'Startseite',
    downloadLabel: 'Download',
    githubLabel: 'GitHub',
    languageAria: 'Sprache wählen',
    footerSummary:
      'Windows-Desktop-Arbeitsbereich für KI-Coding-Agenten-Orchestrierung und gemeinsame visuelle Projektplanung.',
    footerReleasePrefix: 'Verifizierter Windows-Release-Stand:',
    footerLatestLink: 'Neueste Version auf GitHub prüfen',
    footerLicenseNote: `Quelllizenz: ${SITE_FACTS.licenseName} · Kein OSI-Open-Source (${FOOTER_SIGNING_DE})`,
    ogImageAlt: 'Branchloom Desktop-Arbeitsbereich mit Kanban-Spalten und Planungsleiste',
    previewNotice:
      'Lokale Vorschau (noindex). Setze SITE_URL=https://deine-domain und starte npm run build für Produktions-Canonicals und Sitemap.',
  },
  navLinks: [
    { href: '/de/demo/', label: 'Demo' },
    { href: '/de/multi-agent-orchestration/', label: 'Orchestrierung' },
    { href: '/de/team-collaboration/', label: 'Planung & Teams' },
    { href: '/de/docs/', label: 'Doku' },
    { href: '/de/compare/', label: 'Vergleich' },
  ],
  footerColumns: [
    {
      heading: 'Produkt',
      links: [
        { href: '/de/', label: 'Übersicht' },
        { href: '/de/demo/', label: 'Interaktive Demo' },
        { href: '/de/multi-agent-orchestration/', label: 'Multi-Agenten-Orchestrierung' },
        { href: '/de/team-collaboration/', label: 'Planung & Team-Workflows' },
        { href: '/de/download/', label: 'Für Windows herunterladen', track: 'download_page_click' },
        { href: '/de/compare/', label: 'Alternativen vergleichen' },
      ],
    },
    {
      heading: 'Dokumentation',
      links: [
        { href: '/de/docs/', label: 'Doku & Produktfakten' },
        { href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, label: 'Git-Worktrees-Leitfaden', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, label: 'Parallele Läufe', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Architektur-Whiteboard', external: true },
        { href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, label: 'Team-Vorschau', external: true },
        { href: '/de/integrations/codex/', label: 'Codex CLI Leitfaden' },
        { href: '/de/integrations/claude-code/', label: 'Claude Code Leitfaden' },
      ],
    },
    {
      heading: 'Projekt',
      links: [
        { href: '/de/changelog/', label: 'Release-Verlauf' },
        { href: SITE_FACTS.repoUrl, label: 'GitHub-Repository', external: true, track: 'github_repository_click' },
        { href: SITE_FACTS.releasesUrl, label: 'Aktuelle GitHub Releases', external: true, track: 'github_release_click' },
        { href: SITE_FACTS.licenseUrl, label: 'PolyForm Noncommercial 1.0.0', external: true },
        { href: SITE_FACTS.commercialLicenseDocUrl, label: 'Kommerzielle Lizenzierung', external: true },
        { href: SITE_FACTS.issuesUrl, label: 'Issues & Feedback', external: true },
      ],
    },
  ],
  ui: {
    playRecording: 'Aufnahme abspielen',
    showStillImage: 'Standbild zeigen',
    openStillPng: 'Standbild (PNG)',
    openAnimatedGif: 'Animation (GIF)',
    openFullPng: 'Vollbild (PNG)',
    swipeColumns: 'Horizontal wischen, um alle Spalten zu sehen',
    swipeCompare: 'Horizontal wischen, um alle Werkzeuge zu vergleichen',
    supportedAgentsAria: 'Unterstützte Coding-Agenten-CLIs',
    agentCol: 'Agenten-CLI',
    howItRunsCol: 'Ausführungsmodi',
    verifiedNotesCol: 'Verifizierte Hinweise',
    supportedModesCol: 'Unterstützte Modi',
    setupAuthCol: 'Einrichtung & Kontohoheit',
    notesLimitsCol: 'Verifizierte Hinweise & Grenzen',
    twoPillarsHeading: 'Zwei gleichwertige Hälften eines Arbeitsbereichs',
    twoPillarsLead:
      'Branchloom ist weder ein Modellanbieter noch ein weiterer Code-Editor. Es hält Projektplanung, visuelle Entwürfe, Coding-Agenten und menschliche Prüfung auf deinem eigenen Code zusammen.',
    workspaceActionHeading: 'Der echte Desktop-Arbeitsbereich in Aktion',
    workspaceActionLead:
      'Jede Aufnahme unten stammt direkt aus der Branchloom-Desktop-App mit dem Beispielprojekt Atlas — inklusive statischer Standbilder bei reduzierter Bewegung.',
    byoAgentsHeading: 'Eigene Coding-Agenten einbinden',
    byoAgentsLead:
      'Installiere und authentifiziere deine CLIs direkt unter Windows; Anbieterkonten, Kosten und Limits bleiben beim jeweiligen Anbieter.',
    byoAgentsLinkLabel: 'Details zu Einrichtung und Adaptern unter Multi-Agenten-Orchestrierung',
    homeCtaHeading: `Branchloom ${SITE_FACTS.releaseTag} unter Windows testen`,
    homeCtaBody: `Lade den Windows-Installer (${FOOTER_SIGNING_DE}), prüfe die SHA-256-Prüfsumme oder starte aus dem Quellcode mit Node.js 24 und Git. Kostenlos für nicht-kommerzielle Nutzung unter PolyForm Noncommercial 1.0.0.`,
    downloadReleaseCta: `${SITE_FACTS.releaseTag} herunterladen`,
    inspectSourceCta: 'Quellcode auf GitHub prüfen',
    supportedClisHeading: 'Unterstützte Coding-Agenten-CLIs',
    supportedClisLead:
      'Branchloom startet installierte CLIs direkt per Argumentliste ohne Shell-String-Injection. Authentifizierung, Modellzugriff und Nutzungslimits bleiben beim jeweiligen Anbieter.',
    orchFaqSub: 'Direkte Antworten auf Basis der aktuellen Branchloom-Dokumentation und Implementierung.',
    orchCtaHeading: 'Bereit für isolierte parallele Agentenläufe?',
    orchCtaBody:
      'Installiere Branchloom auf Windows 11, öffne ein Git-Repository mit erstem Commit und teste isolierte Karten-Worktrees mit deiner eigenen CLI.',
    orchSecondaryCta: 'Git-Worktrees-Leitfaden lesen',
    collabWalkthroughSub: `So greifen Rollen, lokale Agentenläufe und geprüfte Übergaben zusammen. Die lokale Koordination erfordert einen aktiven Owner-PC, jüngste Team-Zugangs-Updates liegen im Quellstand (${SOURCE_AHEAD_DE}), und die physische Zwei-Geräte-Abnahme steht noch aus.`,
    collabCtaHeading: 'Lokal planen — ganz ohne KI-Konto',
    collabCtaBody:
      'Öffne einen lokalen Ordner unter Windows, um Kanban, Tabelle, Whiteboard, Ideenraum und Project Memory direkt zu testen, oder lies die Team-Vorschau-Dokumentation.',
    collabSecondaryCta: 'Team-Vorschau-Leitfaden lesen',
    dlSnapshotHeading: `Verifizierter Windows-Release-Stand: ${SITE_FACTS.releaseTag}`,
    dlPrimaryBtnPrefix: 'Herunterladen:',
    dlLatestGithubBtn: 'Neuestes Release auf GitHub',
    dlNotesLinkPrefix: 'Release-Hinweise zu',
    dlSpecSnapshot: 'Stand',
    dlSpecVerified: 'geprüft',
    dlSpecPlatform: 'Plattform',
    dlSpecFile: 'Datei',
    dlSpecSize: 'Größe',
    dlSpecSha: 'SHA-256',
    dlSpecSigning: 'Signierung',
    dlQuickstartHeading: 'Schnellstart in vier Schritten',
    dlQuickstartLead: 'Vom Download zur ersten geplanten Aufgabe und dem ersten isolierten Agentenlauf.',
    dlSourceHeading: 'Aus dem Quellcode starten',
    dlReadLicense: 'LICENSE lesen',
    dlCommercialDetails: 'Kommerzielle Lizenzierung',
    docsTopicsHeading: 'Zentrale Themenbereiche',
    docsTopicsLead:
      'Direkte Wege zu den kanonischen Leitfäden für Coding-Agenten-CLIs, visuelle Planung und isolierte Git-Worktrees.',
    symptom: 'Symptom',
    cause: 'Ursache',
    fix: 'Behebung',
    verification: 'Prüfung',
    sourcePrefix: 'Quelle:',
    canonicalFactsHeading: 'Verifizierte Produktfakten',
    canonicalFactsSub:
      'Stabile Referenzübersicht, direkt gegen das öffentliche Repository und den aktuellen Windows-Release-Stand geprüft.',
    attrCol: 'Eigenschaft',
    statusCol: 'Verifizierter Stand',
    repoGuidesHeading: 'Dokumentationsleitfäden im Repository',
    repoGuidesSub:
      'Detaillierte Engineering-Leitfäden direkt neben dem Quellcode auf GitHub (mehrere technische Fachdokumente sind bereits auf Deutsch verfasst).',
    faqHeading: 'Häufige Fragen',
    faqSub: 'Klare, überprüfbare Antworten zu Plattform, Multi-Agenten-Workflows, Team-Zusammenarbeit und Lizenz.',
    compareMatrixHeading: 'Kriterienmatrix im Direktvergleich',
    compareMatrixAria: 'Vergleichsmatrix von Coding-Agenten-Arbeitsbereichen',
    criterionCol: 'Kriterium',
    choosingFitHeading: 'Das passende Werkzeug wählen',
    choosingFitLead: 'Kein einzelnes Werkzeug passt für jedes Betriebssystem, jede Lizenzanforderung und jedes Team.',
    compareCtaHeading: 'Branchloom am eigenen Repository prüfen',
    compareCtaBody:
      'Lies die verifizierten Produktfakten oder lade den Windows-Installer herunter, um visuelle Planung und isolierte Agenten-Worktrees selbst zu testen.',
    compareSecondaryCta: 'Produktfakten lesen',
    integrationDownloadBtn: `Für Windows laden (${SITE_FACTS.releaseTag})`,
    integrationFaqSub: 'Verifizierte Antworten auf Basis der aktuellen Windows-Codebasis und CLI-Adapter.',
    integrationCtaHeading: 'Mit deiner eigenen CLI unter Windows starten',
    integrationCtaBody:
      'Lade den Windows-Installer herunter oder prüfe die offizielle Agentendiagnose für dein lokales CLI-Setup.',
    changelogLatestBadge: 'Aktueller verifizierter Stand',
    changelogReleasedLabel: 'Veröffentlicht',
    changelogInstallerLabel: 'Installer',
    changelogShaLabel: 'SHA-256',
    changelogViewGithub: 'Release auf GitHub öffnen',
    changelogCompareOnlyNote:
      'Auf GitHub Releases als Tag-/Commit-Vergleich ohne eigene Stichpunktliste veröffentlicht.',
    changelogGithubReleasesCta: 'Alle GitHub Releases',
    changelogSnapshotMeta: 'Verifizierter Snapshot aus den offiziellen GitHub Releases',
    changelogCtaHeading: `Verifiziertes ${SITE_FACTS.releaseTag} laden oder GitHub Releases prüfen`,
    changelogCtaBody:
      'Prüfe die exakte SHA-256-Prüfsumme und Signierungshinweise auf der Download-Seite oder sieh auf GitHub nach neueren Paketen.',
    notFoundHome: 'Zur Startseite',
    notFoundDownload: 'Für Windows herunterladen',
    notFoundDocs: 'Dokumentation & Fakten',
    notFoundDemo: 'Interaktive Demo testen',
    relatedCodexLabel: 'Codex CLI Leitfaden öffnen',
    relatedClaudeLabel: 'Claude Code Leitfaden öffnen',
    docCodexResumeLabel: 'Codex-Session-Resume-Doku',
    docAgentDiagLabel: 'Agentendiagnose-Doku',
  },
  agents: [
    {
      name: 'Codex CLI',
      command: 'codex',
      guideHref: '/integrations/codex/',
      guideLabel: 'Codex-Leitfaden',
      shortSummary: 'Interaktives PTY, One-Shot-JSONL, Session-Resume, Nur-Lese-Planer & Prüfer',
      shortNote: 'Tiefste Integration (eigenes OpenAI-Konto; Team-Memory-Werkzeuge in Vorschau).',
      modes: 'Interaktives PTY, One-Shot-JSONL, Session-Resume, Nur-Lese-Planer und unabhängiger Prüfer',
      installAndAuth: 'Automatisch unter Windows erkannt; optionaler WinGet-Install (OpenAI.Codex) und Login-Prüfung. Eigenes OpenAI-Konto.',
      limits: 'Tiefste eingebaute Workflow-Integration inkl. team_read/team_post (Team Memory Vorschau).',
    },
    {
      name: 'Claude Code',
      command: 'claude',
      guideHref: '/integrations/claude-code/',
      guideLabel: 'Claude-Code-Leitfaden',
      shortSummary: 'Interaktives PTY und One-Shot (-p) mit Modellauswahl pro Spalte',
      shortNote: 'Eigenes Anthropic-Konto; Spalten-Effort und Session-Resume noch offen.',
      modes: 'Interaktives PTY und One-Shot (-p) mit Modellauswahl pro Spalte',
      installAndAuth: 'Automatisch unter Windows erkannt; optionaler WinGet-Install (Anthropic.ClaudeCode) und Auth-Prüfung. Eigenes Anthropic-Konto.',
      limits: 'Reasoning-Effort pro Spalte und automatisches Session-Resume sind für diesen Adapter noch nicht umgesetzt.',
    },
    {
      name: 'Gemini CLI',
      command: 'gemini',
      shortSummary: 'Interaktives PTY und One-Shot (-p) mit Modellauswahl (-m)',
      shortNote: 'Über PATH erkannt; noch kein Spalten-Effort oder Session-Resume.',
      modes: 'Interaktives PTY und One-Shot (-p) mit Modell-Override (-m)',
      installAndAuth: 'Automatisch über PATH erkannt; separate Installation und Anmeldung laut Google-Doku.',
      limits: 'Spalten-Effort und Session-Resume noch offen; Google überführt Gemini CLI schrittweise Richtung Antigravity.',
    },
    {
      name: 'Antigravity CLI',
      command: 'agy',
      shortSummary: 'Interaktive und Headless-Workflow-Schritte mit Modell- und Effort-Flags (Vorschau)',
      shortNote: 'Vorschau-Adapter: sichtbarer UI-Modelllauf nach PTY-Fix steht noch aus.',
      modes: 'Interaktiv (agy -i) und Headless-Workflow-Schritte (agy -p) mit Modell-, Effort- und Agenten-Flags (Vorschau)',
      installAndAuth: 'Automatisch über PATH oder %LOCALAPPDATA%\\agy\\bin\\agy.exe erkannt; Anmeldung separat im Terminal.',
      limits: 'Vorschau: sichtbarer UI-Modelllauf nach PTY-Fix steht noch aus (siehe docs/ANTIGRAVITY_CLI.md); kein Conversation-ID-Resume.',
    },
    {
      name: 'Eigene CLI-Befehle',
      command: 'custom',
      shortSummary: 'Interaktives PTY oder One-Shot über {prompt}-Platzhalter',
      shortNote: 'Du verwaltest CLI-Flags, Anmeldung und Ausgabe selbst.',
      modes: 'Interaktives PTY oder One-Shot mit {prompt}-Platzhalter',
      installAndAuth: 'Pfadauflösung ohne automatische Ausführung unbekannter Binärdateien bei der Diagnose.',
      limits: 'Keine vollständige eingebaute Adapter-Logik; Flags, Anmeldung und Ausgabe liegen bei dir.',
    },
  ],
  pages: {
    home: {
      route: '/de/',
      title: 'Branchloom — Coding-Agenten-Orchestrierung & Planung für Windows',
      description:
        'Plane Software visuell und orchestriere eigene KI-Coding-Agenten auf Windows. Nutze Codex CLI, Claude Code, Gemini CLI und Antigravity mit Kanban, Whiteboard, Git-Worktrees und Team-Review.',
      hero: {
        heading: 'Gemeinsam planen. Mit deinen Agenten bauen.',
        lead:
          'Ein Windows-Desktop-Arbeitsbereich, der KI-Coding-Agenten-Orchestrierung und visuelle Projektplanung vereint. Starte Codex CLI, Claude Code, Gemini CLI, Antigravity CLI oder eigene Befehle in isolierten Git-Worktrees — oder plane ganz ohne KI-Konto.',
        primaryCta: {
          href: '/download/',
          label: `Für Windows laden (${SITE_FACTS.releaseTag})`,
          track: 'download_page_click',
        },
        secondaryCta: {
          href: SITE_FACTS.repoUrl,
          label: 'Auf GitHub ansehen',
          external: true,
          track: 'github_repository_click',
        },
        demoLink: {
          href: '/demo/',
          label: 'Interaktive Demo testen',
        },
        metaNote:
          'Windows 11 Desktop-App · Eigene CLI & Anbieterkonten · PolyForm Noncommercial 1.0.0',
        media: {
          id: 'hero-tasks',
          animated: '/assets/media/atlas-tasks.gif',
          still: '/assets/media/atlas-board.png',
          stillWebp: '/assets/media/atlas-board.webp',
          width: 1384,
          height: 884,
          alt: 'Branchloom Desktop-Arbeitsbereich mit dem Beispielprojekt Atlas: Karte in Planung ziehen, zur Tabelle wechseln und filtern',
          label: 'Kanban-Board und Tabelle auf derselben Aufgaben-ID',
          caption: `Vorschau aus aktuellem Quellstand (${SOURCE_AHEAD_DE}): Atlas ist ein Beispielprojekt mit erfundenen Aufgaben und Agentenprofilen.`,
        },
      },
      pillars: [
        {
          heading: 'KI-Coding-Agenten-Orchestrierung',
          summary:
            'Koordiniere mehrere Coding-Agenten von einem Board statt aus unverbundenen Terminals. Isoliere parallele Aufgaben in Git-Worktrees, erkenne Dateiüberschneidungen früh und prüfe Diffs vor dem lokalen Merge.',
          points: [
            'Bis zu 4 parallele Agenten pro Projekt in isolierten Karten-Git-Worktrees.',
            'Wiederholbare Workflow-Schritte, zeitlich begrenzte Warteschlangen und eine Entscheidungs-Inbox für pausierte Läufe.',
            'Diff-Prüfung und Projekttests vor lokalem git merge --ff-only — niemals ein automatischer GitHub-Push.',
          ],
          link: {
            href: '/multi-agent-orchestration/',
            label: 'Agenten-Orchestrierung entdecken',
          },
        },
        {
          heading: 'Gemeinsame visuelle Projektplanung',
          summary:
            'Plane Ideen, Abläufe und Meilensteine direkt neben dem Code — allein im lokalen Ordner oder gemeinsam auf einem geteilten Team-Board (Team-Zusammenarbeit in Vorschau).',
          points: [
            'Wechsle zwischen Kanban und Tabelle auf exakt derselben Aufgaben-ID.',
            'Skizziere Abläufe auf dem Whiteboard und übernimm ausgewählte Entwürfe erst bewusst als Board-Karten.',
            'Funktioniert vollständig ohne KI-Konto; lokale Metadaten liegen in SQLite außerhalb deines Git-Repos.',
          ],
          link: {
            href: '/team-collaboration/',
            label: 'Planung & Team-Workflows entdecken',
          },
        },
      ],
      demos: [
        {
          id: 'demo-whiteboard',
          heading: 'Eine Funktion skizzieren, bevor du dich festlegst',
          body:
            'Zeichne Abläufe und Grenzen auf dem Whiteboard neben einer Nur-Lese-Vorschau deiner Git-Struktur. Alles bleibt Entwurf, bis du ausgewählte Boxen bewusst als Aufgaben auf das Board übernimmst.',
          links: [
            { href: '/team-collaboration/#whiteboard', label: 'Wie Whiteboard-Entwürfe zu Aufgaben werden' },
            { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Whiteboard-Dokumentation', external: true },
          ],
          media: {
            id: 'whiteboard-canvas',
            animated: '/assets/media/atlas-canvas.gif',
            still: '/assets/media/atlas-whiteboard.png',
            stillWebp: '/assets/media/atlas-whiteboard.webp',
            width: 1384,
            height: 884,
            alt: 'Visuelles Architektur-Whiteboard in Branchloom mit verbundenen Schritten für eine Offline-Kartenfunktion und Themenwechsel',
            label: 'Architektur-Whiteboard mit bewusster Entwurfsgrenze',
            caption: `Vorschau aus aktuellem Quellstand (${SOURCE_AHEAD_DE}): Atlas-Beispielaufnahme. Entwürfe starten niemals automatisch Agenten.`,
          },
        },
        {
          id: 'demo-memory',
          heading: 'Entscheidungen und Gründe wiederfinden',
          body:
            'Verknüpfe Projektnotizen über Wiki-Links und hänge Git-Commits als Quellen an, damit du siehst, wenn sich Dateien ändern. Ein lokaler Suchindex durchsucht Aufgaben, Protokolle und Notizen direkt auf deinem PC.',
          links: [
            { href: '/docs/#product-facts', label: 'Lokale Speicherung & Datenschutz' },
            { href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, label: 'Memory-Dokumentation', external: true },
          ],
          darkStage: true,
          media: {
            id: 'memory-notes',
            animated: '/assets/media/atlas-notes.gif',
            still: '/assets/media/atlas-memory.png',
            stillWebp: '/assets/media/atlas-memory.webp',
            width: 1384,
            height: 884,
            alt: 'Branchloom Memory-Ansicht im dunklen Design mit 12 verknüpften Notizen, Rückverweisen und Git-Commit-Quellen',
            label: 'Verknüpfte Projektnotizen & Git-Commit-Quellen (dunkles Design)',
            caption: `Vorschau aus aktuellem Quellstand (${SOURCE_AHEAD_DE}): Atlas im dunklen Design. Notizen bleiben in lokalem SQLite außerhalb des Repos.`,
          },
        },
        {
          id: 'demo-table',
          heading: 'Ein Aufgaben-Datensatz für Kanban, Tabelle und Review',
          body:
            'Verschiebe Karten visuell im Kanban und wechsle in die Tabelle, um Prioritäten, nächste Schritte und Termine über ein Release hinweg zu prüfen — immer auf derselben Karte mit denselben Sitzungen und Review-Ständen.',
          links: [
            { href: '/multi-agent-orchestration/#review-queue', label: 'Diff-Prüfung & Integrationswarteschlange' },
            { href: '/download/', label: 'Unter Windows installieren' },
          ],
          media: {
            id: 'table-still',
            still: '/assets/media/atlas-table.png',
            stillWebp: '/assets/media/atlas-table.webp',
            width: 1384,
            height: 884,
            alt: 'Branchloom Tabellenansicht gruppiert nach Planungsbereichen mit Aufgabe, Zuständigkeit, nächstem Schritt, Datum und Priorität',
            label: 'Tabellenansicht nach Planungsbereichen gruppiert',
            caption: `Aufnahme aus aktuellem Quellstand (${SOURCE_AHEAD_DE}): Atlas-Planungsbereiche, nächste Schritte und Prioritäten.`,
          },
        },
      ],
      workflowExample: {
        heading: 'Wie zwei Entwickler gemischte Coding-Agenten in einer App koordinieren',
        intro: `Team-Arbeitsbereich (Vorschau · ${SOURCE_AHEAD_DE}; Owner-PC bleibt für lokale Koordination online, physische Zwei-Geräte-Abnahme steht aus): Ein Entwickler nutzt Codex CLI, eine Kollegin Claude Code im selben Projekt.`,
        steps: [
          {
            title: 'Funktion gemeinsam zerlegen',
            detail: 'Teilt Aufgaben auf Whiteboard oder Board auf, legt Abhängigkeiten fest und haltet gemeinsame Datenformate in Team Memory fest.',
          },
          {
            title: 'Getrennte Agenten in eigenen Worktrees',
            detail: 'Jede Person startet ihre eigene CLI (z. B. Codex CLI oder Claude Code) im isolierten lokalen Worktree. Zugangsdaten und Logs bleiben lokal.',
          },
          {
            title: 'Überschneidungen und Rückfragen früh sehen',
            detail: 'Die Konfliktprüfung meldet überlappende Dateipfade über Worktrees hinweg, während die Entscheidungs-Inbox pausierte Läufe bündelt.',
          },
          {
            title: 'Diffs und Tests vor dem Merge prüfen',
            detail: 'Teammitglieder senden ein geprüftes Git-Bundle zur isolierten Owner-Diff-Prüfung, separaten Tests und manueller Fast-Forward-Übernahme.',
          },
        ],
        note: 'Allein unterwegs? Überspringe Team-Funktionen komplett: Öffne einen lokalen Ordner, plane visuell und nutze parallele lokale Worktrees.',
      },
    },

    orchestration: {
      route: '/de/multi-agent-orchestration/',
      title: 'Multi-Agenten-Orchestrierung unter Windows — Branchloom',
      description:
        'Starte mehrere KI-Coding-Agenten parallel auf Windows mit isolierten Git-Worktrees, Konfliktprüfung, zeitlich begrenzten Warteschlangen, Codex Session-Resume und Diff-geprüfter Integration.',
      breadcrumb: 'Multi-Agenten-Orchestrierung',
      heading: 'Multi-Agenten-Orchestrierung unter Windows',
      lead:
        'Starte Codex CLI, Claude Code, Gemini CLI, Antigravity CLI oder eigene Befehle nebeneinander statt in unübersichtlichen Terminal-Tabs. Jede Karte verbindet Aufgabenplan, isolierten Git-Worktree, Live-Terminal und Review.',
      sections: [
        {
          id: 'parallel-worktrees',
          heading: 'Parallele Läufe mit isolierten Git-Worktrees',
          body:
            'Standardmäßig arbeitet ein einzelner Agent im registrierten Projektordner. Für gleichzeitige unabhängige Aufgaben aktivierst du pro Karte oder Workflow-Schritt einen isolierten Git-Worktree außerhalb deiner Hauptkopie.',
          bullets: [
            'Konfigurierbare Parallelität von 1 bis 4 gleichzeitigen Agenten pro Projekt (Standard: 2) mit transaktionaler SQLite-Slot-Sperre.',
            'Bis zu 8 explizite Vorgänger-Abhängigkeiten pro Karte; abhängige Karten warten auf verifizierte Schritt-Ergebnisse oder bewusste Freigabe.',
            'Ehrliche Grenze: Git-Worktrees trennen Branches und Arbeitsverzeichnisse organisatorisch, sind aber keine OS-Sicherheits-Sandbox. Jede CLI nutzt deine lokalen Benutzerrechte.',
          ],
        },
        {
          id: 'conflict-radar',
          heading: 'Konfliktprüfung über aktive und gespeicherte Worktrees',
          body:
            'Sobald zwei oder mehr Karten-Agenten im selben Projekt arbeiten, prüft Branchloom periodisch echte Git-Dateipfade (tracked, untracked, committed) statt Modell-Prosa und markiert Überschneidungen frühzeitig.',
          bullets: [
            'Nur-Lese-Prüfung über bis zu 20 aktive Sitzungen oder gespeicherte Karten-Worktrees hinweg.',
            'Direkte Nachprüfung vor jedem bestätigten git merge --ff-only mit zusätzlicher Rückfrage bei Überschneidung.',
            'Als Frühwarnsignal konzipiert — kein automatischer Merge-Konfliktlöser.',
          ],
        },
        {
          id: 'queues-and-gates',
          heading: 'Workflow-Schritte, zeitlich begrenzte Warteschlangen & sichere Pausen',
          body:
            'Wandle wiederkehrende Abläufe in explizite mehrstufige Routen mit Agenten-, Modell- und Effort-Einstellungen pro Spalte um. Eine optionale serielle To-Do-Warteschlange ist standardmäßig aus.',
          bullets: [
            'Konkrete Laufzeit (1, 4 oder 8 Stunden) oder lokale Endzeit bis 24 Stunden; nach Ablauf werden keine neuen Karten automatisch gezogen.',
            'Sicher anhalten stoppt neue Starts am Prüfpunkt ohne harten Prozessabbruch; laufende Sitzungen stoppst du gezielt unter Erhalt aller Logs.',
            'Optionale Prüfschritte nach einer Karte: bestätigtes npm test im separaten Checkout, lokale Browser-QA oder ein unabhängiger Nur-Lese-Codex-Prüfer.',
            'Nach Neustart oder Offline-Signal werden unterbrochene Läufe niemals blind wiederholt.',
          ],
        },
        {
          id: 'review-queue',
          heading: 'Diff-Prüfung, Entscheidungs-Inbox & Integrationswarteschlange',
          body:
            'Die Kontrolle bleibt beim Menschen. Prüfe begrenzte lokale Diffs (bis 256 KiB, 60 Dateien, 1.200 Zeilen) mit persistenten Zeilenkommentaren außerhalb deines Repos und übernimm geprüfte Commits über die Integrationswarteschlange.',
          bullets: [
            'Manuelle Integration prüft saubere Checkouts, explizite Diff-Bestätigung und optionale npm-Tests vor lokalem git merge --ff-only.',
            'Bei auseinander gelaufenen Branches stoppt der Ablauf sicher und bietet einen separaten Integrations-Worktree an.',
            'Die Entscheidungs-Inbox sammelt pausierte Workflows, unterbrochene Sitzungen, QA-Berichte und offene Diff-Kommentare.',
            'Codex One-Shot-Läufe sichern ihre verifizierte Konversations-ID für gezieltes codex resume <ID>.',
          ],
        },
      ],
      qaHeading: 'Häufige Fragen zu parallelen Coding-Agenten',
      qa: [
        {
          question: 'Wie kann ich mehrere Codex-Agenten parallel unter Windows ausführen?',
          answer:
            'Öffne ein Git-Repository mit mindestens einem Commit in Branchloom, stelle das Projekt-Limit (bis zu 4 Agenten) ein und aktiviere auf unabhängigen Karten den isolierten Git-Worktree. Branchloom reserviert pro Karte einen Slot und startet jede Codex-CLI-Sitzung im eigenen PTY-Terminal.',
        },
        {
          question: 'Wie verhindere ich, dass zwei Agenten dieselben Dateien überschreiben?',
          answer:
            'Trenne parallele Aufgaben über separate Git-Worktrees, hinterlege Vorgänger-Abhängigkeiten bei zusammenhängenden Änderungen und achte auf die Nur-Lese-Konfliktprüfung, die gemeinsame Dateipfade vor dem Merge meldet.',
        },
        {
          question: 'Läuft Branchloom nativ auf Windows ohne WSL-Wrapper?',
          answer:
            'Ja. Branchloom ist eine native Windows-11-Electron-App, die installierte Windows-CLI-Binaries (inkl. WinGet-Installationen von OpenAI Codex und Anthropic Claude Code, Gemini CLI, Antigravity CLI und eigenen Befehlen) direkt startet.',
        },
        {
          question: 'Pusht Branchloom Änderungen automatisch nach GitHub?',
          answer:
            'Nein. Branchloom führt niemals automatische Remote-Pushes aus. Selbst die lokale Integrationswarteschlange endet bei einem geprüften lokalen git merge --ff-only.',
        },
      ],
    },

    collaboration: {
      route: '/de/team-collaboration/',
      title: 'Visuelle Projektplanung & Team-Zusammenarbeit — Branchloom',
      description:
        'Plane Software auf Kanban-Boards, Tabellen, visuellen Whiteboards und in Project Memory — allein ohne KI-Konto oder im Team (Vorschau) mit eigenen Coding-Agenten.',
      breadcrumb: 'Planung & Team-Workflows',
      heading: 'Visuelle Projektplanung und Team-Zusammenarbeit',
      lead:
        'Planung ist in Branchloom ein eigenständiger Arbeitsbereich, kein flüchtiger Chat-Prompt. Skizziere Ideen auf dem Whiteboard, steuere Prioritäten in Kanban und Tabelle und arbeite im Team mit eigenen Coding-Agenten zusammen.',
      sections: [
        {
          id: 'kanban-table',
          heading: 'Kanban, Tabelle, Ideenraum und Kalender auf einem Datenmodell',
          body:
            'Starte ein lokales Projekt ohne Konto und ohne KI-Modell. Sammle rohe Anforderungen im Ideenraum oder importiere ausgewählte Trello-Karten (Nur-Lese-Live-Verbindung oder Offline-JSON) und übernimm fertige Punkte aufs Board.',
          bullets: [
            'Kanban und Tabelle bearbeiten exakt dieselbe gespeicherte Karten-ID mit Planungsbereichen, nächsten Schritten, Prioritäten, Labels, Terminen, Meilensteinen und Abhängigkeiten.',
            'Optionale lokale Spracheingabe (separates Add-on mit einmaliger Python-3.13-Einrichtung über setup-voice.ps1) transkribiert kurze Clips lokal per CPU mit Faster-Whisper ohne Cloud-Upload.',
            'Lokale Webvorschau, responsive UI-Wireframes (Desktop, Tablet, Mobil) mit Freigabeschranken und kurze Fehlerwiedergaben bleiben direkt an der Karte.',
          ],
        },
        {
          id: 'whiteboard',
          heading: 'Visuelles Architektur-Whiteboard mit expliziter Entwurfsgrenze',
          body:
            'Ordne Notizen, Checklisten, Formen, Bereiche, lokale PNG-Referenzen, Weblinks und Verbinder frei an — oder lade eine Nur-Lese-Vorschau deiner Git-Repository-Struktur.',
          bullets: [
            'Visuelle Änderungen bleiben Entwürfe, bis du sie bewusst in den Plan übernimmst oder eine geeignete Box als Board-Karte anlegst.',
            'Wähle bis zu 12 gespeicherte Boxen für quellengestützte Codex-Erklärungen oder bearbeitbare Entwurfsvorschläge — das Modell speichert niemals direkt.',
            'Prüfe relative JS/TS-Importketten direkt aus einer Dateibox heraus und erstelle verknüpfte Aufgabenentwürfe.',
          ],
        },
        {
          id: 'team-workspaces',
          heading: 'Team-Boards, Rollen und mitgliedereigene Agentenläufe (Vorschau)',
          body: `Team-Zusammenarbeit befindet sich in der Vorschau: Tritt einem gehosteten Teamprojekt per Einladungscode bei (${SOURCE_AHEAD_DE}) oder betreibe einen lokalen Team-Koordinator auf dem Owner-Rechner (Owner-PC bleibt online; physische Zwei-Geräte-Abnahme steht noch aus).`,
          bullets: [
            'Klare Rollen (Owner, Admin, Member, Developer, Viewer) und getrennte Projektrechte; Planungsvorschläge erfordern Owner- oder Admin-Freigabe.',
            'Getrennte Ausführungs- und Teilerechte: Mit start_agent startet ein Mitglied die eigene lokale CLI auf dem eigenen Git-Checkout. Anbieter-Tokens und Rohlogs verlassen niemals das ausführende Gerät.',
            'Quarantäne-Übergabe per Git-Bundle: Mit share_result prüft das Mitglied Commits auf Secrets/Binärdateien und sendet ein begrenztes Bundle zur isolierten Owner-Diff-Prüfung und lokalem Fast-Forward.',
            'Team Memory (Vorschau) verknüpft 2 bis 8 zusammengehörige Karten über gemeinsame Datenformat-Vereinbarungen.',
          ],
        },
        {
          id: 'preview-honesty',
          heading: 'Aktuelle Vorschau-Grenzen und iPhone-Begleit-App',
          body: 'Branchloom dokumentiert aktuelle Grenzen offen für eine realistische Einschätzung:',
          bullets: [
            'Lokale Team-Koordination setzt voraus, dass der Owner-PC wach und die Desktop-App geöffnet bleibt.',
            'Automatisierte Zwei-Prozess-Electron-Smokes und synthetische HTTP-/Bundle-Tests laufen in CI; die physische Zwei-Geräte-Netzwerkabnahme bleibt offen.',
            'Eine separate native iPhone-App (mobile/, interne TestFlight-Vorschau) bietet reinen Lesezugriff auf freigegebene Teamprojekte über HTTPS/Tailscale Serve — ohne Agentenstart oder Bearbeitung.',
          ],
        },
      ],
      tutorialHeading: 'Durchlauf (Team-Vorschau): Zwei Entwickler mit Codex CLI und Claude Code',
      tutorialSteps: [
        {
          step: '1. Umfang und Karten festlegen',
          text: 'Legt das gemeinsame Projekt an, skizziert den Ablauf auf dem Whiteboard und übernehmt zwei unabhängige Karten samt Datenformat-Vereinbarung in Team Memory aufs Board.',
        },
        {
          step: '2. Explizite Projektrechte vergeben',
          text: 'Weise Rollen zu und aktiviere Aufgabensteuerung, start_agent und bei Bedarf share_result gezielt für das Teammitglied.',
        },
        {
          step: '3. Auf dem jeweils eigenen Gerät ausführen',
          text: 'Entwickler A startet Codex CLI im eigenen Karten-Worktree; Entwickler B startet Claude Code auf seinem eigenen lokalen Git-Checkout am bestätigten Basis-Commit. Zugangsdaten und Terminal-Logs bleiben lokal.',
        },
        {
          step: '4. Isoliert in Quarantäne prüfen vor dem Merge',
          text: 'Überlappende Dateipfade lösen eine Warnung aus. Nach Abschluss sendet Entwickler B das geprüfte Git-Bundle; der Owner prüft Diff und Projekttests isoliert und bestätigt das lokale git merge --ff-only.',
        },
      ],
    },

    download: {
      route: '/de/download/',
      title: `Branchloom ${SITE_FACTS.releaseTag} für Windows laden — Branchloom`,
      description: `Lade den verifizierten Branchloom-${SITE_FACTS.releaseTag}-Installer für Windows 11, prüfe die SHA-256-Prüfsumme, ${SIGNING_META_DE[SITE_FACTS.signingState] || SIGNING_META_DE.unverified}, oder baue aus dem Quellcode.`,
      breadcrumb: 'Download',
      heading: 'Branchloom für Windows herunterladen',
      lead:
        'Installiere das aktuelle veröffentlichte Windows-Release oder starte direkt aus dem Quellcode. Lokale Planung funktioniert sofort ohne Konto; eigene Coding-Agenten-CLIs bindest du nach Bedarf ein.',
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
            ? 'Unsignierter Community-NSIS-Installer'
            : SITE_FACTS.signingStatus,
        os: 'Windows 11 (64-Bit-Desktop-App)',
        signingNote: SIGNING_NOTE_DE[SITE_FACTS.signingState] || SIGNING_NOTE_DE.unverified,
        updateNote:
          'Installierte Builds prüfen GitHub Releases alle 6 Stunden und fragen vor einer Installation nach. Portable Ausgaben und Quellcode aktualisierst du manuell.',
      },
      quickstart: [
        {
          title: 'Installieren und Ordner öffnen',
          detail: `Starte ${SITE_FACTS.installerName} (Benutzerinstallation ohne Adminrechte) und öffne einen Code-Ordner. Für isolierte parallele Worktrees wähle ein Git-Repository mit mindestens einem Commit.`,
        },
        {
          title: 'Erste Aufgabe planen',
          detail: 'Erstelle eine Karte auf dem Board, wechsle zur Tabelle für Priorität und nächsten Schritt oder skizziere auf dem Whiteboard — ganz ohne KI-Konto.',
        },
        {
          title: 'Eigene Agenten-CLI verbinden',
          detail: 'Installiere und authentifiziere Codex CLI, Claude Code, Gemini CLI, Antigravity CLI oder einen eigenen Befehl separat und prüfe die Erkennung unter Agenten.',
        },
        {
          title: 'Im Worktree ausführen und prüfen',
          detail: 'Aktiviere vor parallelen Läufen den isolierten Git-Worktree und prüfe Diff sowie Testergebnisse im Karten-Drawer vor der lokalen Integration.',
        },
      ],
      sourceBuild: {
        requirements:
          'Windows 11, Node.js 24 und Git. Falls keine vorkompilierten Binärpakete für better-sqlite3 oder node-pty vorliegen, können Visual Studio C++ Build Tools erforderlich sein.',
        commands: `git clone https://github.com/mschr703/branchloom.git\nSet-Location branchloom\nnpm ci\nnpm run doctor\nnpm run dev`,
        note: 'npm run dev startet Vite auf 127.0.0.1:5181 und öffnet Electron. Für einen lokalen Produktionsbuild nutze npm run build gefolgt von npm start.',
      },
      licensing: {
        heading: 'Lizenzierung und Anbieterkosten',
        paragraphs: [
          'Der aktuelle Quellcode und Windows-Builds stehen unter der PolyForm Noncommercial License 1.0.0. Der Code ist öffentlich auf GitHub einsehbar, aber PolyForm Noncommercial ist keine OSI-Open-Source-Lizenz. Zulässige nicht-kommerzielle Nutzung, Änderungen, Forks und Weitergabe sind kostenlos.',
          'Kommerzielle Nutzung erfordert eine separate schriftliche Lizenz des Rechteinhabers. Über dieses Repository werden keine kommerziellen Preise oder Zahlungen abgewickelt; Kontakt über GitHub Issues ohne vertrauliche Geschäftsdaten. Frühere MIT-Stände behalten ihre MIT-Bedingungen.',
          'Branchloom enthält keine KI-Modell-Credits. Abos, API-Gebühren und Limits rechnet dein gewählter CLI-Anbieter (z. B. OpenAI, Anthropic, Google) direkt ab.',
        ],
      },
    },

    docs: {
      route: '/de/docs/',
      title: 'Dokumentation, Produktfakten & FAQ — Branchloom',
      description:
        'Durchsuchbare Branchloom-Dokumentation: Einstieg auf Windows 11, unterstützte Coding-Agenten-CLIs, verifizierte Fehlerbehebung, Produktfakten, Repository-Leitfäden und FAQ.',
      breadcrumb: 'Dokumentation & Fakten',
      heading: 'Dokumentation und verifizierte Produktfakten',
      lead:
        'Alle Angaben unten sind direkt gegen das öffentliche Branchloom-Repository, das aktuelle Windows-Release und die Lizenzdokumente geprüft.',
      productFacts: [
        { label: 'Prüfdatum', value: SITE_FACTS.verifiedDate },
        { label: 'Verifizierter Windows-Installer', value: `${SITE_FACTS.releaseTag} (${SITE_FACTS.releaseDate}, ${FOOTER_SIGNING_DE}) — GitHub Releases für neuere Builds prüfen` },
        { label: 'Geprüfter Quellstand', value: `main @ ${SITE_FACTS.sourceCommitShort} (enthält Desktop-Aufnahmen, 5-Sprachen-App-UI und Team-Updates; ${SOURCE_AHEAD_DE})` },
        { label: 'Betriebssystem', value: 'Windows 11 Desktop (Electron, TypeScript, React, SQLite). Keine native macOS- oder Linux-Desktop-Ausgabe.' },
        { label: 'Unterstützte Coding-Agenten', value: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (Vorschau: sichtbarer UI-Modelllauf nach PTY-Fix offen) sowie eigene CLI-Befehle.' },
        { label: 'KI-Konto erforderlich?', value: 'Optional. Board, Tabelle, Whiteboard, Ideenraum, Kalender und Memory funktionieren komplett ohne KI-Konto.' },
        { label: 'Lokale Daten & Datenschutz', value: 'Lokale Projektmetadaten, Whiteboards, Notizen und Logs liegen in lokalem SQLite außerhalb deines Git-Repos. Browserzugriff für Agenten ist standardmäßig deaktiviert.' },
        { label: 'Team & Mobil-Stand', value: `Vorschau: lokaler Team-Koordinator (Owner-PC online; optional Tailscale/LAN HTTPS) und Quarantäne-Übergabe; gehosteter Einladungsbeitritt im Quellstand (${SOURCE_AHEAD_DE}); physische Zwei-Geräte-Abnahme offen. Interne Nur-Lese-iPhone-TestFlight-Vorschau.` },
        { label: 'Lizenz', value: 'PolyForm Noncommercial License 1.0.0 (Source-Available, kein OSI-Open-Source). Kommerzielle Nutzung erfordert eine separate schriftliche Lizenz.' },
        { label: 'Sprachabdeckung', value: `Website: 8 Sprachen · App-UI im Quellstand (${SOURCE_AHEAD_DE}): 5 Sprachen (DE, EN, FR, ZH-CN, RU; Abdeckung variiert je Ansicht) · GitHub README: 8 Sprachen.` },
      ],
      guideGroups: [
        {
          heading: 'Agenten-Orchestrierung & Git-Sicherheit',
          links: [
            { label: 'Isolierte Git-Worktrees', href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, note: 'Karten-Worktrees, Wiederverwendungs-Checks, Aufräumprüfung und ff-only-Merges.' },
            { label: 'Parallele Läufe & Abhängigkeiten', href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, note: '1–4 gleichzeitige Agenten, SQLite-Slot-Sperren und Vorgänger.' },
            { label: 'Konfliktprüfung (Conflict Radar)', href: `${SITE_FACTS.docsBaseUrl}/CONFLICT_RADAR.md`, note: 'Nur-Lese-Erkennung überlappender Git-Pfade über Worktrees.' },
            { label: 'To-Do-Warteschlange & Zeitlimits', href: `${SITE_FACTS.docsBaseUrl}/QUEUE.md`, note: 'Startvorschau, Fristen, optionale npm-Tests, Browser-QA und Prüf-Gate.' },
            { label: 'Diff-Prüfung & Integrationswarteschlange', href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`, note: 'Begrenzte Diff-Kommentare, isolierter Test-Checkout und lokaler Merge.' },
            { label: 'Agentendiagnose & Antigravity CLI', href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`, note: 'CLI-Erkennung, WinGet-Setup, Login-Prüfung und Sitzungsbelege.' },
            { label: 'Codex Session-Resume', href: `${SITE_FACTS.docsBaseUrl}/SESSION_RESUME.md`, note: 'Wiederherstellungshinweise und gezieltes codex resume.' },
          ],
        },
        {
          heading: 'Visuelle Planung, Design & Memory',
          links: [
            { label: 'Architektur-Whiteboard', href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, note: 'Freie Planung, Git-Strukturvorschau, Importketten und bewusste Übernahme.' },
            { label: 'Workflow-Planung', href: `${SITE_FACTS.docsBaseUrl}/WORKFLOW_PLANNING.md`, note: 'Nur-Lese-Codex-Routenentwürfe mit begrenztem README-Kontext.' },
            { label: 'Project Memory & Team Memory', href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, note: 'Verknüpfte Notizen, Git-Commit-Quellen, lokaler FTS5-Index und Team-Absprachen.' },
            { label: 'Ideenraum & Trello-Import', href: `${SITE_FACTS.docsBaseUrl}/IDEAS.md`, note: 'Ideen/Backlog/Roadmap, Trello-Live-Verbindung und Offline-JSON.' },
            { label: 'UI-Wireframes & Fehlerwiedergabe', href: `${SITE_FACTS.docsBaseUrl}/CARD_WIREFRAME.md`, note: 'Desktop/Tablet/Mobil-Artboards, Freigabegrenzen und lokale Klickwiedergabe.' },
            { label: 'Lokale Spracheingabe', href: `${SITE_FACTS.docsBaseUrl}/VOICE.md`, note: 'Optionales Add-on: lokale CPU-Transkription mit Faster-Whisper und Python 3.13.' },
          ],
        },
        {
          heading: 'Team-Workflows, Mobil & Lizenzierung',
          links: [
            { label: 'Team-Synchronisation', href: `${SITE_FACTS.docsBaseUrl}/TEAM_SYNC.md`, note: 'Vorschau: Rollen, Yjs-Kartenentwürfe, revisionierte Whiteboard-Vorschläge.' },
            { label: 'Lokale Team-Vorschau', href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, note: 'Vorschau: zwei Profile, Einladungen, Mitgliederläufe und Recovery-Tests.' },
            { label: 'Ergebnisübergabe (Bundle Handoff)', href: `${SITE_FACTS.docsBaseUrl}/TEAM_MEMBER_HANDOFF.md`, note: 'Vorschau: geprüfte Git-Bundles, Quarantäne, isolierte Tests und Fast-Forward.' },
            { label: 'Screenshot-Review-Räume', href: `${SITE_FACTS.docsBaseUrl}/TEAM_REVIEW.md`, note: 'Vorschau: Gästelinks für Punktkommentare auf QA-Screenshots.' },
            { label: 'iPhone-Begleit-App (Vorschau)', href: `${SITE_FACTS.docsBaseUrl}/MOBILE_IOS.md`, note: 'Interne TestFlight-Vorschau (Nur-Lese) über Tailscale Serve HTTPS.' },
            { label: 'Kommerzielle Lizenzierung', href: SITE_FACTS.commercialLicenseDocUrl, note: 'Grenzen von PolyForm Noncommercial 1.0.0 und Anfragen.' },
          ],
        },
      ],
      faq: [
        {
          question: 'Gibt es ein Kanban-Board für Codex und Claude Code unter Windows?',
          answer:
            'Ja. Branchloom ist ein Windows-11-Desktop-Arbeitsbereich, der Kanban-Board, Tabelle und visuelles Whiteboard mit direkter Anbindung an Codex CLI, Claude Code, Gemini CLI, Antigravity CLI und eigene Befehle vereint.',
        },
        {
          question: 'Wie können zwei Entwickler gemeinsam mit KI-Coding-Agenten arbeiten?',
          answer: `Im Team-Arbeitsbereich (Vorschau) teilen Mitglieder ein Projektboard, bearbeiten Entwürfe gemeinsam und verknüpfen Karten in Team Memory. Jede berechtigte Person startet ihre eigene authentifizierte CLI lokal im eigenen Git-Worktree und sendet ein geprüftes Git-Bundle zur isolierten Owner-Prüfung. Lokale Koordination erfordert den Owner-PC online; physische Zwei-Geräte-Abnahme steht noch aus.`,
        },
        {
          question: 'Ist Branchloom Open Source und kostenlos kommerziell nutzbar?',
          answer:
            'Der Quellcode liegt öffentlich auf GitHub unter der PolyForm Noncommercial License 1.0.0, die keine OSI-Open-Source-Lizenz ist. Zulässige nicht-kommerzielle Nutzung ist kostenlos; kommerzielle Nutzung erfordert eine separate schriftliche Lizenz.',
        },
        {
          question: 'Enthält Branchloom eigene KI-Modelle oder läuft es offline?',
          answer:
            'Branchloom ist kein KI-Modellanbieter. Visuelle Planung, lokale Notizen, Git-Inspektion und optionale lokale Whisper-Transkription laufen lokal; Cloud-CLIs wie Codex CLI oder Claude Code benötigen weiterhin dein Anbieterkonto und Internetzugang.',
        },
        {
          question: 'Warum zeigt Windows beim Installer eine SmartScreen-Warnung?',
          answer: `Unsignierte Community-Installer (inkl. ${SITE_FACTS.sourceAheadBaselineTag}) besitzen kein Authenticode-Zertifikat. Prüfe immer die aktuellen Release-Hinweise und vergleiche die SHA-256-Prüfsumme mit GitHub Releases oder baue aus dem Quellcode.`,
        },
      ],
    },

    compare: {
      route: '/de/compare/',
      title: 'Branchloom im Vergleich zu Kangentic, Vibe Kanban & Conductor',
      description:
        'Kriterienbasierter, fairer Vergleich von Branchloom, Kangentic, Vibe Kanban und Conductor nach Plattform, Agenten-CLIs, Git-Worktrees, visueller Planung, Teams und Lizenz.',
      breadcrumb: 'Vergleich',
      heading: 'Wie Branchloom im Vergleich zu anderen Coding-Agenten-Workspaces abschneidet',
      lead:
        'Jeder Multi-Agenten-Arbeitsbereich trifft andere Abwägungen bei Betriebssystem, Lizenz, Adapter-Breite und Planungstiefe. Dieser Vergleich nutzt dieselben Kriterien (Stand Dezember 2026) und benennt klar, wo andere Werkzeuge heute stärker sind.',
      criteriaNote: `Quellen: Branchloom-Repository (${SITE_FACTS.sourceAheadBaselineTag} / main @ ${SITE_FACTS.sourceCommitShort}, Dez. 2026) sowie öffentliche Dokumentation von Kangentic, Vibe Kanban (BloopAI/vibe-kanban) und Conductor (Melty Labs), geprüft im Dezember 2026.`,
      rows: [
        {
          criterion: 'Desktop-Plattform',
          branchloom: 'Windows 11 Desktop (Electron). Noch keine native macOS- oder Linux-Ausgabe.',
          kangentic: 'macOS, Windows und Linux Desktop (Electron).',
          vibeKanban: 'Plattformübergreifende lokale Web-UI über npx vibe-kanban (Rust + React).',
          conductor: 'Native macOS-Desktop-App (Windows/Linux bisher nicht verfügbar bzw. Warteliste).',
        },
        {
          criterion: 'Lizenz & Kosten',
          branchloom: 'PolyForm Noncommercial 1.0.0 (nicht-kommerziell kostenlos; kommerziell schriftliche Lizenz). Eigene Agentenkonten.',
          kangentic: 'AGPL-3.0 Open Source (kostenlos für Einzelpersonen/OSS). Eigene Agentenkonten.',
          vibeKanban: 'Apache-2.0 Open Source (0 $ lokal; BloopAI-Cloud im April 2026 beendet). Eigene Agentenkonten.',
          conductor: 'Proprietär (kostenlose lokale Mac-Stufe; kostenpflichtiges Pro/Teams/Enterprise). Eigene Agentenkonten.',
        },
        {
          criterion: 'Unterstützte Agenten-CLIs',
          branchloom: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (Vorschau) sowie eigene CLI-Befehle.',
          kangentic: '15+ eingebaute Adapter (Claude Code, Codex, Gemini, Cursor, Copilot, Aider, Ollama u. a.).',
          vibeKanban: '10+ eingebaute Adapter (Claude Code, Codex, Gemini, OpenCode, Copilot, Cursor, Qwen u. a.).',
          conductor: 'Claude Code, Codex, Cursor und OpenCode.',
        },
        {
          criterion: 'Git-Worktree-Isolation',
          branchloom: 'Opt-in pro Karte/Schritt, 1–4 parallele Läufe, Konfliktprüfung, Diff-Kommentare und geprüfte ff-only-Integrationswarteschlange.',
          kangentic: 'Automatische Git-Worktrees pro Karte mit spaltengetriebener Automatisierung und Diff/PR-Ablauf.',
          vibeKanban: 'Eigener Git-Worktree, Branch und Dev-Server je Aufgabe mit Inline-Diff-Feedback und PR-Erstellung.',
          conductor: 'Eigener Git-Worktree, Terminal, Ports, Check-Monitoring und 1-Klick-GitHub-PR je Workspace.',
        },
        {
          criterion: 'Visuelle Planung & Memory',
          branchloom: 'Kanban + Tabelle auf einer Karten-ID, freies Whiteboard mit Entwurfsgrenze, Wireframes, Ideen/Trello-Import und verknüpfter Memory-Graph. Ohne KI-Konto nutzbar.',
          kangentic: 'Starkes Kanban-Board, Backlog-Importe (GitHub, Jira, Linear, Trello u. a.), MCP-Server und Wissensgraph.',
          vibeKanban: 'Kanban-Board gepaart mit Workspace-Runner und eingebetteter Vorschau; Schwerpunkt auf Ausführung.',
          conductor: 'Workspace-orientierter Agenten-Runner mit Fokus auf aktive Code-Threads statt visuellem Whiteboard.',
        },
        {
          criterion: 'Team & Mobil',
          branchloom: `Vorschau: geteilte Boards, Live-Yjs-Entwürfe, Rollen, mitgliedereigene CLI-Läufe und Quarantäne-Bundle-Übergabe (${SOURCE_AHEAD_DE}; physische Zwei-Geräte-Abnahme offen) plus interne Nur-Lese-iPhone-Vorschau.`,
          kangentic: 'Geteilte Board-/Review-Funktionen sowie iOS- und Android-Begleit-Apps.',
          vibeKanban: 'Lokal-first Solo-Workflow nach Abschaltung der Cloud.',
          conductor: 'Kostenpflichtige Cloud-microVMs, Multiplayer-Zusammenarbeit in Pro/Teams und iOS-App.',
        },
      ],
      fairnessBlocks: [
        {
          heading: 'Wann Kangentic besser passt',
          text: 'Wähle Kangentic, wenn du macOS- oder Linux-Desktop brauchst, sofort 15+ fertige CLI-Adapter (wie Aider, Cursor oder Copilot) möchtest, eine OSI-AGPL-3.0-Lizenz bevorzugst oder direkte Jira-/Linear-Importe und eine Android-App brauchst.',
        },
        {
          heading: 'Wann Vibe Kanban besser passt',
          text: 'Wähle Vibe Kanban, wenn du einen permissiven Apache-2.0-Runner suchst, der plattformübergreifend in Sekunden per npx vibe-kanban startet und direkte PR-Workflows bietet.',
        },
        {
          heading: 'Wann Conductor besser passt',
          text: 'Wähle Conductor, wenn du auf macOS entwickelst und eine native Mac-Worktree-Oberfläche mit 1-Klick-GitHub-PRs oder kostenpflichtigen Cloud-microVMs suchst.',
        },
        {
          heading: 'Wann Branchloom am besten passt',
          text: 'Wähle Branchloom, wenn du auf Windows 11 arbeitest und einen ruhigen Arbeitsbereich suchst, der visuelle Planung (Kanban, Tabelle, Whiteboard, Ideen, Memory) und Coding-Agenten-Orchestrierung gleichwertig vereint — auch ohne KI-Konto.',
        },
      ],
    },

    codexIntegration: {
      route: '/de/integrations/codex/',
      title: 'Codex CLI auf Windows mit Kanban & Git-Worktrees — Branchloom',
      description:
        'Starte OpenAI Codex CLI unter Windows in Branchloom mit isolierten Git-Worktrees, Reasoning-Effort pro Spalte, verifiziertem Session-Resume, Nur-Lese-Planung und Diff-Review.',
      breadcrumb: 'Codex CLI Integration',
      heading: 'Codex CLI unter Windows mit Kanban und isolierten Git-Worktrees',
      lead:
        'Branchloom integriert deine eigene installierte OpenAI Codex CLI tief unter Windows 11. Plane Karten visuell, starte bis zu vier unabhängige Codex-Sitzungen in getrennten Git-Worktrees, setze unterbrochene Threads fort und prüfe Diffs vor dem Merge.',
      sections: [
        {
          id: 'codex-setup',
          heading: 'Erkennung, WinGet-Installation und Login-Prüfung',
          body:
            'Branchloom ist kein Modellanbieter und speichert niemals deine OpenAI-Zugangsdaten. Du installierst und authentifizierst Codex CLI direkt auf Windows; Branchloom prüft den Status ohne Modellaufruf.',
          bullets: [
            'Erkennt codex automatisch via --version und löst offizielle WinGet-codex.cmd-Shims gezielt auf die native Binärdatei auf.',
            'Bietet eine explizite WinGet-Installationsbestätigung für OpenAI.Codex direkt in der Agenten-Ansicht.',
            'Prüft codex login status per Klick im temporären Ordner (12 s Timeout, nur Exit-Code); Abrechnung und Limits bleiben bei deinem OpenAI-Konto.',
          ],
        },
        {
          id: 'codex-execution',
          heading: 'Interaktives PTY, One-Shot-JSONL und Reasoning-Effort pro Spalte',
          body:
            'Lege globale Codex-Vorgaben fest und überschreibe Modell oder Reasoning-Effort je Kanban-Spalte oder Workflow-Schritt. Prozesse starten direkt per Argumentliste.',
          bullets: [
            'Interaktiver Modus läuft im eingebetteten xterm.js-PTY-Terminal mit Live-Eingabe und explizitem Stopp.',
            'Workflow-Schritte laufen als One-Shot via codex exec --json --ephemeral mit sauberer Ereignisanzeige und begrenztem lokalem Protokoll.',
            'Blockiert --dangerously-bypass-approvals-and-sandbox in unbeaufsichtigten gespeicherten Workflow-Profilen.',
          ],
        },
        {
          id: 'codex-resume',
          heading: 'Verifiziertes Session-Resume, Planungshelfer & Review-Gates',
          body:
            'Jeder Codex One-Shot-Lauf speichert seine verifizierte Konversations-ID für spätere Fortsetzung, und optionale Nur-Lese-Helfer unterstützen Planung und Qualitätsprüfung ohne selbst zu speichern.',
          bullets: [
            'Gezielte Fortsetzung unterbrochener Sitzungen per codex resume <ID> oder CLI-Auswahl ohne doppeltes Senden alter Prompts.',
            'Nur-Lese-Helfer für Workflow-Routenentwürfe, Ideen, Whiteboard-Erklärungen, Wireframes und unabhängige Review-Gates vor git merge --ff-only.',
            'In Team-Vorschau-Projekten greifen Codex-Sitzungen optional über team_read / team_post auf vereinbarte Team-Memory-Absprachen zu.',
          ],
        },
      ],
      qaHeading: 'Fragen zu Codex CLI',
      qa: [
        {
          question: 'Brauche ich ein separates OpenAI-Abo oder einen API-Key?',
          answer:
            'Ja. Branchloom bündelt keine Modell-Credits. Du meldest dich direkt bei Codex CLI an; Kosten und Limits bleiben bei OpenAI.',
        },
        {
          question: 'Wie setzt Branchloom eine unterbrochene Codex-Sitzung fort?',
          answer:
            'Branchloom protokolliert die verifizierte Codex-Thread-ID lokal und bietet in der Kartenansicht und Entscheidungs-Inbox einen bewussten Start über codex resume <ID> an — niemals automatisch nach einem Neustart.',
        },
        {
          question: 'Kann Codex CLI in isolierten Git-Worktrees laufen?',
          answer:
            'Ja. Aktiviere pro Karte einen isolierten Git-Worktree, um bis zu 4 unabhängige Codex-Läufe parallel laufen zu lassen, Überschneidungen per Konfliktprüfung zu sehen und Diffs vor dem lokalen Merge zu prüfen.',
        },
      ],
    },

    claudeCodeIntegration: {
      route: '/de/integrations/claude-code/',
      title: 'Claude Code auf Windows mit Kanban & Git-Worktrees — Branchloom',
      description:
        'Nutze Anthropic Claude Code unter Windows in Branchloom mit Kanban-Board, isolierten Git-Worktrees, Modellauswahl pro Spalte, Diff-Review und transparenten Adapter-Grenzen.',
      breadcrumb: 'Claude Code Integration',
      heading: 'Claude Code unter Windows mit Kanban und isolierten Git-Worktrees',
      lead:
        'Starte deine eigene installierte Anthropic Claude Code CLI unter Windows 11 direkt aus Branchloom-Karten — allein in isolierten Git-Worktrees oder gemischt mit Codex CLI auf einem geteilten Projekt.',
      sections: [
        {
          id: 'claude-setup',
          heading: 'Erkennung, WinGet-Installation und Auth-Prüfung',
          body:
            'Branchloom speichert niemals Anthropic-Zugangsdaten und leitet keine Modellaufrufe über eigene Server. Installiere und authentifiziere Claude Code lokal und binde es an Karten oder Spalten.',
          bullets: [
            'Automatische Erkennung von claude über --version in der Agenten-Einrichtung.',
            'Explizite WinGet-Installationsbestätigung für Anthropic.ClaudeCode ohne fremde Lizenzbedingungen automatisch zu akzeptieren.',
            'Prüft claude auth status im temporären Ordner (12 s Timeout, nur Exit-Code); Abrechnung und Limits bleiben bei Anthropic.',
          ],
        },
        {
          id: 'claude-execution',
          heading: 'Interaktive Sitzungen, One-Shot-Läufe und gemischte Teams',
          body:
            'Nutze Claude Code als Spaltenstandard oder wähle es beim Kartenstart aus — auch kombiniert mit Codex CLI, Gemini CLI oder Antigravity CLI auf verschiedenen Karten.',
          bullets: [
            'Unterstützt interaktive PTY-Terminals und One-Shot-Workflow-Läufe (-p) mit Modell-Override pro Spalte (--model).',
            'Volle Unterstützung für isolierte Karten-Git-Worktrees, 1–4 parallele Läufe, Konfliktprüfung, Diff-Kommentare, isolierte npm-Tests und lokales git merge --ff-only.',
            `In Team-Vorschau-Projekten (${SOURCE_AHEAD_DE}; Owner-PC lokal online, physische Zwei-Geräte-Abnahme offen) führt ein Mitglied Claude Code lokal aus und sendet ein geprüftes Git-Bundle zur Owner-Prüfung.`,
          ],
        },
        {
          id: 'claude-limits',
          heading: 'Aktuelle Adapter-Grenzen (im Code verifiziert)',
          body: 'Branchloom dokumentiert Adapter-Unterschiede offen:',
          bullets: [
            'Reasoning-Effort-Overrides pro Spalte sind aktuell für Codex CLI und Antigravity CLI umgesetzt, noch nicht für Claude Code.',
            'Automatisches Conversation-ID-Session-Resume ist derzeit nur für Codex CLI umgesetzt; unterbrochene Claude-Läufe bleiben in Aktivität und Entscheidungs-Inbox sichtbar.',
            'Eingebaute Nur-Lese-Planungs- und Review-Helfer nutzen derzeit ein konfiguriertes Codex-CLI-Profil.',
          ],
        },
      ],
      qaHeading: 'Fragen zu Claude Code',
      qa: [
        {
          question: 'Kann ein Teammitglied Claude Code nutzen, während jemand anderes Codex CLI verwendet?',
          answer:
            'Ja (Team-Vorschau). Branchloom koordiniert geteilte Karten, Whiteboard-Entwürfe, Team Memory und Worktree-Pfade unabhängig davon, welche CLI lokal auf dem jeweiligen Gerät läuft.',
        },
        {
          question: 'Funktioniert Claude Code in isolierten Git-Worktrees unter Windows?',
          answer:
            'Ja. Aktiviere den isolierten Git-Worktree pro Karte oder Workflow-Schritt, um Änderungen getrennt vom Haupt-Checkout auszuführen und vor dem Fast-Forward-Merge zu prüfen.',
        },
        {
          question: 'Muss Codex CLI installiert sein, um Claude Code in Branchloom zu nutzen?',
          answer:
            'Nein. Visuelle Planung und direkte Claude-Code-Läufe in Worktrees funktionieren vollständig ohne Codex CLI. Nur optionale eingebaute Nur-Lese-Planungshelfer benötigen derzeit Codex CLI.',
        },
      ],
    },

    changelog: {
      route: '/de/changelog/',
      title: 'Windows-Release-Verlauf & Changelog — Branchloom',
      description: `Veröffentlichte Windows-Installer-Releases von Branchloom aus GitHub Releases (aktueller Stand: ${SITE_FACTS.releaseTag}) mit Datum, Dateigröße und SHA-256-Prüfsumme.`,
      breadcrumb: 'Release-Verlauf',
      heading: 'Veröffentlichter Windows-Release-Verlauf',
      lead:
        'Verifizierter Snapshot der veröffentlichten GitHub Releases für Branchloom unter Windows 11. Es werden ausschließlich veröffentlichte Installer-Releases angezeigt — unveröffentlichte Commits auf main gelten niemals als ausgeliefert.',
      notesLanguageDisclaimer:
        'Die Release-Hinweise unten stammen unverändert aus den offiziellen GitHub Releases (teils auf Deutsch, teils auf Englisch veröffentlicht). Releases mit reinem GitHub-Vergleichslink verlinken direkt auf GitHub ohne erfundene Stichpunkte.',
    },

    notFound: {
      route: '/404.html',
      title: 'Seite nicht gefunden — Branchloom',
      description: 'Die angeforderte Branchloom-Seite wurde nicht gefunden.',
      heading: 'Seite nicht gefunden',
      lead: 'Diese URL passt zu keiner veröffentlichten Branchloom-Seite. Nutze einen der verifizierten Einstiege unten.',
    },
  },
  demo: {
    ...DEMO_CONTENT_EN,
    route: '/de/demo/',
    title: 'Interaktive Workspace-Demo (Atlas-Beispiel) — Branchloom',
    description:
      'Teste Branchloom direkt im Browser am Beispielprojekt Atlas: Kanban & Tabelle, Whiteboard-Übernahme, parallele Codex- und Claude-Code-Läufe, Konfliktprüfung und Diff-Review.',
    breadcrumb: 'Interaktive Demo',
    heading: 'Interaktive Arbeitsbereich-Simulation',
    lead:
      'Durchlaufe einen kompletten Branchloom-Aufgabenzyklus direkt im Browser mit dem fiktiven Projekt Atlas Trail Guide (Offline-Wanderkarte). Alles läuft lokal im Speicher mit Beispieldaten.',
    simBanner: 'Interaktive Simulation · Beispieldaten · Keine echten Agentenläufe',
    simDisclaimer:
      '„Offline-Wanderkarte“ ist hier das fiktive Feature der Beispiel-App. Branchloom liefert keine Offline-Cloud-Modelle mit, und diese Browser-Simulation startet weder Shell-Befehle noch echtes Git oder Live-Team-Sync.',
    ui: {
      projectTitle: 'Atlas Trail Guide',
      projectMilestone: 'Meilenstein Offline-Wanderkarte',
      resetBtn: 'Simulation zurücksetzen',
      resetDone: 'Simulation auf den Atlas-Ausgangszustand zurückgesetzt.',
      tabs: {
        board: '1. Board & Tabelle',
        whiteboard: '2. Whiteboard',
        runs: '3. Parallele Läufe & Inbox',
        review: '4. Diff-Prüfung',
      },
      checklistTitle: 'Fortschritt im Durchlauf',
      checklist: {
        taskCreatedOrMoved: 'Aufgabe anlegen, bearbeiten oder verschieben (Kanban / Tabelle)',
        viewSwitched: 'Zwischen Kanban und Tabelle auf derselben Karten-ID wechseln',
        whiteboardPromoted: 'Whiteboard-Entwurf bewusst aufs Board übernehmen',
        parallelStarted: '2 parallele simulierte Läufe starten (Codex & Claude Code)',
        conflictResolved: 'Überschneidungsfrage in der Entscheidungs-Inbox klären',
        reviewCompleted: 'Aufgabe in der Diff-Prüfung annehmen oder zurückgeben',
      },
      board: {
        kanbanBtn: 'Kanban-Ansicht',
        tableBtn: 'Tabellenansicht',
        addHeading: 'Beispielaufgabe anlegen',
        titleLabel: 'Aufgabentitel',
        titlePlaceholder: 'z. B. Höhenlinien offline cachen',
        ownerLabel: 'Zuständig',
        agentLabel: 'Agenten-CLI',
        priorityLabel: 'Priorität',
        stageLabel: 'Spalte',
        addBtn: 'Aufgabe anlegen',
        editBtn: 'Bearbeiten',
        saveBtn: 'Speichern',
        cancelBtn: 'Abbrechen',
        moveLeft: 'Nach links',
        moveRight: 'Nach rechts',
        nextStepLabel: 'Nächster Schritt',
        feedbackPrefix: 'Review-Feedback:',
        stages: {
          todo: 'To Do',
          planning: 'Planung',
          executing: 'Ausführung',
          review: 'Review',
          done: 'Fertig',
        },
        tableHeaders: {
          task: 'Aufgabe',
          stage: 'Status',
          owner: 'Zuständig',
          agent: 'Agent',
          priority: 'Priorität',
          actions: 'Aktionen',
        },
      },
      whiteboard: {
        intro:
          'Lege Notizen an, verschiebe sie im Planungsraster, verbinde Ideen und übernimm einen ausgewählten Entwurf bewusst als Board-Karte. Das Übernehmen startet niemals automatisch einen Agenten.',
        addTitleLabel: 'Titel der Notiz',
        addTitlePlaceholder: 'z. B. Energiespar-Kartenansicht',
        addDetailLabel: 'Detail',
        addDetailPlaceholder: 'Kurze Beschreibung für das Whiteboard',
        addBtn: 'Notiz anlegen',
        connectFromLabel: 'Verbinden von',
        connectToLabel: 'nach',
        connectBtn: 'Notizen verbinden',
        moveLeft: 'Links',
        moveRight: 'Rechts',
        moveUp: 'Hoch',
        moveDown: 'Runter',
        promoteBtn: 'Ausgewählte Notiz aufs Board übernehmen (To Do)',
        promotedBadge: 'Aufs Board übernommen',
        draftBadge: 'Entwurf',
        connectionsLabel: 'Verbindungen:',
        noSelection: 'Wähle eine Notiz zum Verschieben oder Übernehmen.',
        promotedStatus: '„{title}“ nach To Do auf dem Board übernommen (kein Agent automatisch gestartet).',
      },
      runs: {
        intro:
          'Weise zwei unabhängigen Karten unterschiedliche CLIs (Codex CLI und Claude Code) zu und starte beide parallel in simulierten getrennten Git-Worktrees (bis zu 4 Slots).',
        slotLabel: 'Simulierte Slots:',
        startBtn: '2 parallele Läufe starten',
        runningBtn: 'Simulation läuft…',
        restartBtn: 'Paar erneut starten',
        boundaryNote:
          'Ehrliche Grenze: Git-Worktrees trennen Arbeitsordner organisatorisch, nicht logische Dateiüberschneidungen. Die Konfliktprüfung warnt frühzeitig vor dem Merge.',
        conflictTitle: 'Konfliktprüfung: überlappender Dateipfad erkannt',
        conflictBody:
          'Beide simulierten Worktrees ändern src/offline/trail-store.ts. Vor dem Merge abstimmen.',
        inboxTitle: 'Entscheidungs-Inbox: Mira (Claude Code) wartet auf Rückmeldung',
        inboxQuestion:
          'Frage aus wt/atlas-offline-ui: Soll das Höhenprofil in src/offline/trail-store.ts als int16 oder float32 gespeichert werden, passend zu Alex’ Kachel-Cache?',
        resolveOptionA: 'Quantisiertes int16 nutzen & Alex’ Cache-Karte zuerst integrieren',
        resolveOptionB: 'TrailStoreSchema in eine eigene gemeinsame Interface-Datei auslagern',
        resolvedNote: 'Entscheidung gespeichert: „{choice}“. Beide simulierten Läufe sind fertig und stehen im Review.',
        goToReviewBtn: 'Diff-Prüfung öffnen',
        statusLabels: {
          idle: 'Bereit',
          running: 'Läuft im isolierten Worktree',
          paused: 'Pausiert — wartet in Entscheidungs-Inbox',
          completed: 'Fertig — bereit für Diff-Prüfung',
        },
      },
      review: {
        intro:
          'Prüfe den fiktiven Diff und den simulierten Testbeleg vor der Integration. Annehmen simuliert ein lokales git merge --ff-only (kein automatischer GitHub-Push). Zurückgeben sendet die Karte mit deinem Feedback zurück in die Planung.',
        selectCardLabel: 'Aufgabe im Review',
        noCardsInReview:
          'Aktuell steht keine Aufgabe im Review. Schließe zuerst die parallelen Läufe ab oder verschiebe eine Karte im Board nach Review.',
        diffHeading: 'Begrenzter Beispiel-Git-Diff (fiktiver Atlas-Code)',
        testReceiptHeading: 'Simulierter Testbeleg',
        testReceiptBody: 'npm test (isolierter Checkout): 14/14 Beispielprüfungen bestanden · 0 Fehler',
        feedbackLabel: 'Prüfnotiz (optional bei Annahme, wird bei Rückgabe an die Karte geheftet)',
        feedbackPlaceholder: 'z. B. Unit-Test für defekte Kachel-Prüfsumme ergänzen',
        acceptBtn: 'Annehmen & lokal integrieren (simuliertes ff-only)',
        returnBtn: 'Änderungen anfordern (zurück in Planung)',
        acceptedStatus: '„{title}“ per simuliertem lokalem Fast-Forward-Merge abgeschlossen. Kein Remote-Push ausgeführt.',
        returnedStatus: '„{title}“ mit Feedback zurück in Planung verschoben. Auf dem Board bearbeiten oder erneut ausführen.',
        completeHeading: 'Beispieldurchlauf abgeschlossen',
        completeBody:
          'Du hast Planung, Whiteboard-Übernahme, parallele Läufe, Konfliktklärung und menschliche Diff-Prüfung durchgespielt. Bereit für die echte Windows-Desktop-App?',
        downloadCta: 'Branchloom für Windows laden',
        docsCta: 'Einstiegs-Dokumentation lesen',
      },
    },
    noscriptWalkthrough: {
      heading: 'Interaktive Simulation benötigt JavaScript — statischer Durchlauf unten',
      intro:
        'JavaScript ist deaktiviert. Hier siehst du den vollständigen Atlas-Ablauf anhand echter Branchloom-Desktop-Aufnahmen:',
      steps: [
        {
          title: '1. Aufgaben in Kanban und Tabelle planen',
          body: 'Lege Karten auf dem Board an und wechsle zur Tabelle, um Prioritäten und nächste Schritte auf derselben Karten-ID zu pflegen.',
          imgWebp: '/assets/media/atlas-board.webp',
          imgStill: '/assets/media/atlas-board.png',
          alt: 'Branchloom Kanban-Board für das Beispielprojekt Atlas',
        },
        {
          title: '2. Auf dem Whiteboard skizzieren und bewusst übernehmen',
          body: 'Verbinde Ideen auf dem Whiteboard und übernimm ausgewählte Entwürfe als Board-Karten — ohne automatischen Agentenstart.',
          imgWebp: '/assets/media/atlas-whiteboard.webp',
          imgStill: '/assets/media/atlas-whiteboard.png',
          alt: 'Visuelles Architektur-Whiteboard für Atlas in Branchloom',
        },
        {
          title: '3. Parallele Agenten in Worktrees, Konfliktprüfung und Diff-Review',
          body: 'Zwei Teammitglieder nutzen Codex CLI und Claude Code in getrennten Git-Worktrees. Konfliktprüfung und Entscheidungs-Inbox klären Überschneidungen vor der menschlichen Diff-Prüfung und lokalem Fast-Forward.',
          imgWebp: '/assets/media/atlas-memory.webp',
          imgStill: '/assets/media/atlas-memory.png',
          alt: 'Branchloom Project Memory mit Commit-Verweisen',
        },
      ],
    },
  },
  docsHub: {
    searchUi: {
      heading: 'Dokumentation durchsuchen',
      placeholder: 'Suche nach Worktrees, Codex, SmartScreen, Fehlerbehebung…',
      shortcutHint: 'Taste / zum Suchen, ↑/↓ zum Wählen, Enter zum Öffnen, Esc zum Leeren',
      clearBtn: 'Leeren',
      resultsCount: '{count} passende Abschnitte',
      noResults: 'Keine Treffer für „{query}“. Probiere eines dieser verifizierten Themen:',
      suggestions: ['worktree', 'codex', 'smartscreen', 'divergent', 'voice', 'lizenz'],
      offlineCtaLabel: 'Offline-Dokumentation laden (einzelne HTML-Datei, EN)',
      offlineCtaNote: 'Eigenständige HTML-Kopie zum lokalen Lesen via file:// ohne Internet.',
      tocHeading: 'Auf dieser Seite',
    },
    topicGroups: [
      {
        id: 'getting-started',
        category: 'Einstieg',
        heading: 'Einstieg unter Windows 11',
        summary:
          'Installiere Branchloom oder starte aus dem Quellcode, plane Aufgaben ohne KI-Konto und verbinde deine eigene Coding-Agenten-CLI nach Bedarf.',
        steps: [
          {
            title: '1. Windows-Paket prüfen und installieren',
            body: `Lade ${SITE_FACTS.installerName} (oder das neueste Release auf GitHub), vergleiche die SHA-256-Prüfsumme auf der Download-Seite und starte den Benutzer-Installer ohne Adminrechte.`,
          },
          {
            title: '2. Lokalen Ordner oder Git-Repository öffnen',
            body: 'Öffne einen beliebigen lokalen Ordner für Kanban, Tabelle, Whiteboard, Ideen und Memory. Für isolierte parallele Git-Worktrees nutze ein Git-Repository mit mindestens einem Commit.',
          },
          {
            title: '3. Visuell planen oder die Atlas-Demo ausprobieren',
            body: 'Lege Karten an, wechsle auf derselben Karten-ID zur Tabelle oder skizziere auf dem Whiteboard. Entwürfe starten niemals automatisch Agenten.',
          },
          {
            title: '4. Eigene CLI einbinden und vor dem Merge prüfen',
            body: 'Installiere und melde Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (Vorschau) oder eigene Befehle separat an. Starte Läufe in isolierten Worktrees und prüfe Diffs vor dem lokalen Fast-Forward.',
          },
        ],
      },
      {
        id: 'coding-agent-clis',
        category: 'Coding-Agenten-CLIs',
        heading: 'Eigene Coding-Agenten-CLIs einbinden',
        summary:
          'Branchloom startet installierte Windows-CLIs direkt per Argumentliste. Zugangsdaten, Abos und Nutzungslimits bleiben beim jeweiligen Anbieter.',
        links: [
          {
            href: '/integrations/codex/',
            label: 'Codex CLI Leitfaden (kanonisch)',
            note: 'WinGet-Setup, codex login status, PTY, One-Shot-JSONL, Spalten-Effort und verifiziertes Session-Resume.',
          },
          {
            href: '/integrations/claude-code/',
            label: 'Claude Code Leitfaden (kanonisch)',
            note: 'WinGet-Setup, claude auth status, PTY, One-Shot (-p), Modellauswahl pro Spalte und Adapter-Grenzen.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`,
            label: 'Agentendiagnose, Gemini & Antigravity (GitHub)',
            external: true,
            note: 'Windows-PATH-/WinGet-Erkennung, Antigravity-Vorschau-Grenzen und eigene {prompt}-Befehle.',
          },
        ],
      },
      {
        id: 'visual-planning',
        category: 'Visuelle Planung & Teams',
        heading: 'Visuelle Planung, Project Memory & Team-Vorschau',
        summary:
          'Verbinde Projektplanung, Architektur-Skizzen und Team-Koordination direkt mit dem Code — solo ohne KI-Konto oder im Team-Vorschau-Modus.',
        links: [
          {
            href: '/team-collaboration/',
            label: 'Visuelle Planung & Team-Workflows (kanonisch)',
            note: 'Kanban + Tabelle auf einer Karten-ID, Whiteboard-Entwurfsgrenze, Rollen, lokale Mitgliederläufe und Bundle-Übergabe.',
          },
          {
            href: '/demo/',
            label: 'Interaktive Atlas-Browser-Simulation',
            note: 'Kanban/Tabelle, Whiteboard-Übernahme, parallele Läufe, Entscheidungs-Inbox und Beispiel-Diff direkt testen.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`,
            label: 'Project Memory & Team Memory (GitHub)',
            external: true,
            note: 'Wiki-verknüpfte lokale SQLite-Notizen, Git-Commit-Quellen und lokale FTS5-Suche.',
          },
        ],
      },
      {
        id: 'worktrees-review',
        category: 'Git-Worktrees & Review',
        heading: 'Isolierte Git-Worktrees, parallele Läufe & Diff-Review',
        summary:
          'Koordiniere 1 bis 4 parallele Agentenläufe pro Projekt ohne gleichzeitige Dateikonflikte im Hauptordner und prüfe Änderungen vor lokalem Fast-Forward.',
        links: [
          {
            href: '/multi-agent-orchestration/',
            label: 'Multi-Agenten-Orchestrierung (kanonisch)',
            note: 'Karten-Worktrees, Konfliktprüfung, zeitlich begrenzte Warteschlangen, Entscheidungs-Inbox und git merge --ff-only.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`,
            label: 'Git-Worktrees-Referenz (GitHub)',
            external: true,
            note: 'Worktree-Lebenszyklus, Wiederverwendungs-Checks und transparente OS-Rechtegrenzen.',
          },
          {
            href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`,
            label: 'Diff-Prüfung & Integrationswarteschlange (GitHub)',
            external: true,
            note: 'Isolierte npm-Tests, Umgang mit auseinander gelaufenen Branches und kein automatischer GitHub-Push.',
          },
        ],
      },
    ],
    troubleshooting: {
      id: 'troubleshooting',
      heading: 'Verifizierte Fehlerbehebung',
      intro:
        'Konkrete Lösungen direkt aus der Branchloom-Windows-Dokumentation — jeweils mit Symptom, Ursache, Behebung und Prüfung.',
      items: [
        {
          id: 'ts-cli-detection',
          title: 'Agenten-CLI nicht erkannt, WinGet-Shim oder Login-Timeout',
          sourceRef: 'docs/AGENT_DIAGNOSTICS.md',
          symptom:
            'Codex CLI, Claude Code, Gemini CLI oder Antigravity CLI wird unter Agenten als nicht gefunden oder nicht angemeldet angezeigt, oder die Login-Prüfung bricht nach 12 Sekunden ab.',
          cause:
            'Das CLI-Binary fehlt im aktuellen Windows-PATH, ein nicht unterstützter Wrapper wurde gewählt oder die Anmeldung im Terminal steht noch aus.',
          fix:
            'Installiere die CLI über den offiziellen Weg (oder den WinGet-Dialog in Branchloom für OpenAI.Codex / Anthropic.ClaudeCode), starte Branchloom neu für aktualisierten PATH und melde dich direkt in PowerShell an (codex login oder claude auth login).',
          verification:
            'Prüfe codex --version oder claude --version in einem neuen PowerShell-Fenster und bestätige per Login-Prüfung unter Agenten den erfolgreichen Status.',
        },
        {
          id: 'ts-divergent-branch',
          title: 'Lokale Integration stoppt wegen auseinander gelaufenem Ziel-Branch',
          sourceRef: 'docs/G02_DIVERGENT_INTEGRATION.md',
          symptom:
            'Die Integrationswarteschlange lehnt git merge --ff-only ab und meldet einen auseinander gelaufenen Ziel-Branch.',
          cause:
            'Auf dem Ziel-Branch (z. B. main) sind neue Commits gelandet, seit der Karten-Worktree abgezweigt wurde. Branchloom erzwingt niemals destruktive Resets.',
          fix:
            'Öffne über Branchloom den dedizierten Integrations-Worktree, führe Rebase oder Merge im isolierten Checkout sauber durch, löse eventuelle Git-Konflikte manuell und starte dein Projekttest-Skript neu.',
          verification:
            'Prüfe, dass git status sauber ist, die Tests auf dem neuen Commit bestehen und lokales git merge --ff-only den erwarteten Commit übernimmt.',
        },
        {
          id: 'ts-smartscreen-checksum',
          title: 'Windows-SmartScreen-Warnung oder SHA-256-Prüfung',
          sourceRef: 'docs/RELEASE.md',
          symptom:
            'Windows Defender SmartScreen zeigt beim Start des heruntergeladenen Branchloom-Setup-Installers eine Warnung wegen unbekanntem Herausgeber.',
          cause: `Unsignierte Community-Installer (inkl. ${SITE_FACTS.sourceAheadBaselineTag}) besitzen kein bezahltes Authenticode-Zertifikat.`,
          fix:
            'Vergleiche die SHA-256-Prüfsumme lokal in PowerShell mit Get-FileHash -Algorithm SHA256 <datei> gegen die veröffentlichte Prüfsumme auf GitHub Releases und der Download-Seite. Bei Abweichung Datei löschen und neu laden oder aus dem Quellcode bauen.',
          verification:
            'Die 64-stellige SHA-256-Zeichenkette stimmt Zeichen für Zeichen mit dem GitHub-Release-Asset überein.',
        },
        {
          id: 'ts-voice-python',
          title: 'Optionale lokale Spracheingabe nicht verfügbar oder setup-voice.ps1 schlägt fehl',
          sourceRef: 'docs/VOICE.md',
          symptom:
            'Die lokale Mikrofon-Diktierfunktion ist deaktiviert oder meldet fehlende Python-/Faster-Whisper-Laufzeit.',
          cause:
            'Lokale Spracheingabe ist ein optionales CPU-Add-on außerhalb des Basis-Installers und benötigt einmalig Python 3.13 (.venv) samt Modell-Download.',
          fix:
            'Installiere Python 3.13 auf Windows und führe einmalig scripts/setup-voice.ps1 aus dem Repository aus. Nach Einrichtung wird kein Audio an Cloud-Dienste gesendet.',
          verification:
            'Prüfe, dass .venv fehlerfrei erstellt wurde und eine kurze lokale Aufnahme direkt Text im Eingabefeld erzeugt.',
        },
      ],
    },
  },
};
