import { resolveReleaseLocalization } from '../content/changelog-translations.mjs';
import { factAnchor, faqAnchor } from '../content/docs-hub.mjs';
import { PAGES } from '../content/pages.mjs';
import { SITE_FACTS, SUPPORTED_AGENTS } from '../content/site-config.mjs';
import { escapeHtml } from './layout.mjs';

const DEFAULT_UI = {
  playRecording: 'Play recording',
  showStillImage: 'Show still image',
  openStillPng: 'Open still PNG',
  openAnimatedGif: 'Open animated GIF',
  openFullPng: 'Open full PNG',
  swipeColumns: 'Swipe horizontally to inspect all columns',
  swipeCompare: 'Swipe horizontally to compare all tools',
  supportedAgentsAria: 'Supported coding agent CLIs',
  agentCol: 'Agent CLI',
  howItRunsCol: 'How it runs',
  verifiedNotesCol: 'Verified notes',
  supportedModesCol: 'Supported modes',
  setupAuthCol: 'Setup & account ownership',
  notesLimitsCol: 'Verified notes & limits',
  twoPillarsHeading: 'Two equal halves of one development workspace',
  twoPillarsLead:
    'Branchloom is neither a model provider nor another code editor. It keeps project planning, visual design, coding-agent execution, and human review connected on your own codebase.',
  workspaceActionHeading: 'See the actual desktop workspace',
  workspaceActionLead:
    'Every recording below comes from the Branchloom desktop app running the Atlas sample project, with static fallback images when motion is reduced or paused.',
  byoAgentsHeading: 'Bring your own coding agents',
  byoAgentsLead:
    'Install and sign in to your CLIs directly on Windows; provider accounts and limits stay with each provider.',
  byoAgentsLinkLabel: 'See Multi-Agent Orchestration for setup and adapter details',
  homeCtaHeading: `Try Branchloom ${SITE_FACTS.releaseTag} on Windows`,
  homeCtaBody: `Download the Windows installer (${SITE_FACTS.footerSigningLabel}), verify its SHA-256 checksum, or run from source with Node.js 24 and Git. Free for noncommercial use under PolyForm Noncommercial 1.0.0.`,
  downloadReleaseCta: `Download ${SITE_FACTS.releaseTag}`,
  inspectSourceCta: 'Inspect source on GitHub',
  supportedClisHeading: 'Supported coding agent CLIs',
  supportedClisLead:
    'Branchloom launches installed CLIs directly without shell string injection. Authentication, model access, and usage caps remain managed by each provider.',
  orchFaqSub: 'Direct answers grounded in the current Branchloom documentation and implementation.',
  orchCtaHeading: 'Ready to isolate parallel agent runs?',
  orchCtaBody:
    'Install Branchloom on Windows 11, open any Git repository with an initial commit, and test isolated card worktrees with your own CLI.',
  orchSecondaryCta: 'Read Git Worktrees guide',
  collabWalkthroughSub: `How responsibilities, local agent execution, and quarantined owner review fit together in practice. Local coordination requires the owner PC online, recent unified team access updates are in the current source checkout (${SITE_FACTS.sourceAheadNote}), and physical two-device acceptance remains pending.`,
  collabCtaHeading: 'Start planning locally — no AI account required',
  collabCtaBody:
    'Open a folder on Windows to try Kanban, Table, Whiteboard, Ideas, and Project Memory right away, or review the local team preview documentation.',
  collabSecondaryCta: 'Read Team Preview guide',
  dlSnapshotHeading: `Verified Windows release snapshot: ${SITE_FACTS.releaseTag}`,
  dlPrimaryBtnPrefix: 'Download',
  dlLatestGithubBtn: 'Latest release on GitHub',
  dlNotesLinkPrefix: 'Release notes for',
  dlSpecSnapshot: 'Snapshot',
  dlSpecVerified: 'verified',
  dlSpecPlatform: 'Platform',
  dlSpecFile: 'File',
  dlSpecSize: 'Size',
  dlSpecSha: 'SHA-256',
  dlSpecSigning: 'Signing',
  dlQuickstartHeading: 'First-run quickstart',
  dlQuickstartLead: 'Get from download to your first planned task and isolated agent run in four steps.',
  dlSourceHeading: 'Run from source',
  dlReadLicense: 'Read LICENSE',
  dlCommercialDetails: 'Commercial licensing details',
  docsTopicsHeading: 'Core documentation topics',
  docsTopicsLead:
    'Direct pathways to canonical guides for coding-agent CLIs, visual planning, and isolated Git worktrees.',
  symptom: 'Symptom',
  cause: 'Cause',
  fix: 'Fix',
  verification: 'Verification',
  sourcePrefix: 'Source:',
  canonicalFactsHeading: 'Canonical product facts',
  canonicalFactsSub:
    'Stable reference summary verified against the public repository and latest Windows release.',
  attrCol: 'Attribute',
  statusCol: 'Verified status',
  repoGuidesHeading: 'Repository documentation guides',
  repoGuidesSub:
    'Detailed engineering guides maintained alongside the Branchloom codebase on GitHub. Several technical feature guides in the repository are written in German while core README and licensing guides are in English.',
  faqHeading: 'Frequently asked questions',
  faqSub:
    'Clear, verifiable answers about platform support, multi-agent workflows, team collaboration, and licensing.',
  compareMatrixHeading: 'Side-by-side criteria matrix',
  compareMatrixAria: 'Comparison matrix of coding-agent workspaces',
  criterionCol: 'Criterion',
  choosingFitHeading: 'Choosing the right fit',
  choosingFitLead: 'No single workspace wins for every operating system, license requirement, or team setup.',
  compareCtaHeading: 'Evaluate Branchloom on your own repository',
  compareCtaBody:
    'Review the verified product facts or download the Windows installer to test how visual planning and isolated agent worktrees feel on a real codebase.',
  compareSecondaryCta: 'Read verified product facts',
  integrationDownloadBtn: `Download for Windows (${SITE_FACTS.releaseTag})`,
  integrationFaqSub: 'Verified answers based on the current Windows codebase and CLI adapter implementation.',
  integrationCtaHeading: 'Run with your own CLI on Windows',
  integrationCtaBody:
    'Download the Windows installer or inspect the official Branchloom agent diagnostics guide to check your local CLI setup.',
  changelogLatestBadge: 'Latest verified snapshot',
  changelogReleasedLabel: 'Published',
  changelogInstallerLabel: 'Installer',
  changelogShaLabel: 'SHA-256',
  changelogViewGithub: 'View release on GitHub',
  changelogCompareOnlyNote:
    'Published on GitHub Releases as a tag/commit comparison without separate bullet notes.',
  changelogGithubReleasesCta: 'All GitHub Releases',
  changelogSnapshotMeta: 'Verified snapshot synced from official GitHub Releases',
  changelogCtaHeading: `Install verified ${SITE_FACTS.releaseTag} or check GitHub Releases`,
  changelogCtaBody:
    'Inspect the exact SHA-256 checksum and signing notes on the Download page, or check GitHub Releases for newer Windows packages.',
  notFoundHome: 'Go to homepage',
  notFoundDownload: 'Download for Windows',
  notFoundDocs: 'Documentation & Facts',
  notFoundDemo: 'Try interactive demo',
};

function mergeUi(ui = {}) {
  return { ...DEFAULT_UI, ...ui };
}

function prefixPath(basePrefix, href) {
  if (!basePrefix || !href.startsWith('/') || href.startsWith('/assets/')) return href;
  return href === '/' ? `${basePrefix}/` : `${basePrefix}${href}`;
}

function renderMediaFigure(media, { eager = false, darkStage = false, ui = DEFAULT_UI } = {}) {
  const stageClass = darkStage ? 'media-stage media-stage--dark' : 'media-stage';
  const loadingAttr = eager ? 'fetchpriority="high"' : 'loading="lazy"';
  const dataAttrs = media.animated
    ? ` data-animated="${escapeHtml(media.animated)}" data-still="${escapeHtml(media.still)}"${media.stillWebp ? ` data-still-webp="${escapeHtml(media.stillWebp)}"` : ''}`
    : '';

  const imgHtml = media.stillWebp
    ? `<picture>
        <source type="image/webp" media="(max-width: 480px) and (max-resolution: 2dppx), (max-width: 760px) and (max-resolution: 1dppx)" srcset="${escapeHtml(media.stillWebp.replace(/\.webp$/, '-720.webp'))}">
        <source type="image/webp" srcset="${escapeHtml(media.stillWebp)}">
        <img src="${escapeHtml(media.still)}"${dataAttrs} width="${media.width}" height="${media.height}" alt="${escapeHtml(media.alt)}" decoding="async" ${loadingAttr}>
      </picture>`
    : `<img src="${escapeHtml(media.still)}"${dataAttrs} width="${media.width}" height="${media.height}" alt="${escapeHtml(media.alt)}" decoding="async" ${loadingAttr}>`;

  const toggleHtml = media.animated
    ? `<button class="media-toggle" type="button" data-media-toggle data-label-play="${escapeHtml(ui.playRecording)}" data-label-still="${escapeHtml(ui.showStillImage)}" aria-pressed="false">${escapeHtml(ui.playRecording)}</button>`
    : '';

  const captionLinksHtml = media.animated
    ? `<span class="media-caption-links">
        <a href="${escapeHtml(media.still)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.openStillPng)}</a>
        <a href="${escapeHtml(media.animated)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.openAnimatedGif)}</a>
      </span>`
    : `<span class="media-caption-links">
        <a href="${escapeHtml(media.still)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.openFullPng)}</a>
      </span>`;

  return `<figure class="${stageClass}" data-media-stage>
  <div class="media-bar">
    <span class="media-label">${escapeHtml(media.label)}</span>
    ${toggleHtml}
  </div>
  <div class="media-frame">
    ${imgHtml}
  </div>
  <figcaption class="media-caption">
    <span>${escapeHtml(media.caption)}</span>
    ${captionLinksHtml}
  </figcaption>
</figure>`;
}

function renderAgentTable({ compact = false, agents = SUPPORTED_AGENTS, basePrefix = '', ui = DEFAULT_UI } = {}) {
  const rows = agents
    .map((agent) => {
      const guideLink = agent.guideHref
        ? `<div class="agent-guide-link"><a href="${escapeHtml(prefixPath(basePrefix, agent.guideHref))}">${escapeHtml(agent.guideLabel)}</a></div>`
        : '';
      if (compact) {
        return `<tr>
  <th scope="row">${escapeHtml(agent.name)}<br><code>${escapeHtml(agent.command)}</code>${guideLink}</th>
  <td>${escapeHtml(agent.shortSummary)}</td>
  <td>${escapeHtml(agent.shortNote)}</td>
</tr>`;
      }
      return `<tr>
  <th scope="row">${escapeHtml(agent.name)}<br><code>${escapeHtml(agent.command)}</code>${guideLink}</th>
  <td>${escapeHtml(agent.modes)}</td>
  <td>${escapeHtml(agent.installAndAuth)}</td>
  <td>${escapeHtml(agent.limits)}</td>
</tr>`;
    })
    .join('');

  const headCells = compact
    ? `<th scope="col">${escapeHtml(ui.agentCol)}</th>
        <th scope="col">${escapeHtml(ui.howItRunsCol)}</th>
        <th scope="col">${escapeHtml(ui.verifiedNotesCol)}</th>`
    : `<th scope="col">${escapeHtml(ui.agentCol)}</th>
        <th scope="col">${escapeHtml(ui.supportedModesCol)}</th>
        <th scope="col">${escapeHtml(ui.setupAuthCol)}</th>
        <th scope="col">${escapeHtml(ui.notesLimitsCol)}</th>`;

  return `<p class="table-scroll-hint" aria-hidden="true">${escapeHtml(ui.swipeColumns)}</p>
<div class="table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(ui.supportedAgentsAria)}">
  <table class="data-table">
    <thead>
      <tr>
        ${headCells}
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
</div>`;
}

function renderCtaBand({
  heading,
  body,
  primaryHref,
  primaryLabel,
  primaryTrack = 'download_page_click',
  secondaryHref,
  secondaryLabel,
  secondaryTrack = null,
}) {
  const isExternalSecondary = /^https?:\/\//i.test(secondaryHref);
  const extAttrs = isExternalSecondary ? ' target="_blank" rel="noopener noreferrer"' : '';
  const secTrackAttr = secondaryTrack ? ` data-track="${escapeHtml(secondaryTrack)}"` : '';
  return `<section class="section section--compact">
  <div class="container">
    <div class="cta-band">
      <div class="cta-band-copy">
        <h2>${escapeHtml(heading)}</h2>
        <p>${escapeHtml(body)}</p>
      </div>
      <div class="cta-band-actions">
        <a class="btn btn--primary" href="${escapeHtml(primaryHref)}" data-track="${escapeHtml(primaryTrack)}">${escapeHtml(primaryLabel)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(secondaryHref)}"${extAttrs}${secTrackAttr}>${escapeHtml(secondaryLabel)}</a>
      </div>
    </div>
  </div>
</section>`;
}

export function renderHomeBody({
  page = PAGES.home,
  agents = SUPPORTED_AGENTS,
  basePrefix = '',
  ui: rawUi = {},
} = {}) {
  const ui = mergeUi(rawUi);
  const { hero, pillars, demos, workflowExample } = page;

  const pillarsHtml = pillars
    .map(
      (pillar) => `<article class="pillar">
  <h3>${escapeHtml(pillar.heading)}</h3>
  <p>${escapeHtml(pillar.summary)}</p>
  <ul class="clean-list">
    ${pillar.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
  </ul>
  <div class="pillar-footer">
    <a class="text-link" href="${escapeHtml(prefixPath(basePrefix, pillar.link.href))}">${escapeHtml(pillar.link.label)}</a>
  </div>
</article>`,
    )
    .join('');

  const demosHtml = demos
    .map((demo, index) => {
      const reversed = index % 2 === 1 ? ' demo-row--reversed' : '';
      const links = demo.links
        .map((link) => {
          const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
          const href = link.external ? link.href : prefixPath(basePrefix, link.href);
          return `<a class="text-link" href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a>`;
        })
        .join('');
      return `<div class="demo-row${reversed}" id="${escapeHtml(demo.id)}">
  <div class="demo-copy">
    <h3>${escapeHtml(demo.heading)}</h3>
    <p>${escapeHtml(demo.body)}</p>
    <div class="demo-links">${links}</div>
  </div>
  <div class="demo-visual">
    ${renderMediaFigure(demo.media, { darkStage: Boolean(demo.darkStage), ui })}
  </div>
</div>`;
    })
    .join('');

  const workflowStepsHtml = workflowExample.steps
    .map(
      (step, idx) => `<li class="sequence-item">
  <span class="sequence-step-num" aria-hidden="true">${idx + 1}</span>
  <h3>${escapeHtml(step.title)}</h3>
  <p>${escapeHtml(step.detail)}</p>
</li>`,
    )
    .join('');

  return `<section class="hero">
  <div class="container">
    <div class="hero-copy">
      <h1>${escapeHtml(hero.heading)}</h1>
      <p class="hero-lead">${escapeHtml(hero.lead)}</p>
      <div class="hero-actions">
        <a class="btn btn--primary" href="${escapeHtml(prefixPath(basePrefix, hero.primaryCta.href))}" data-track="${escapeHtml(hero.primaryCta.track)}">${escapeHtml(hero.primaryCta.label)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(hero.secondaryCta.href)}" target="_blank" rel="noopener noreferrer" data-track="${escapeHtml(hero.secondaryCta.track)}">${escapeHtml(hero.secondaryCta.label)}</a>
        ${hero.demoLink ? `<a class="hero-demo-link" href="${escapeHtml(prefixPath(basePrefix, hero.demoLink.href))}">${escapeHtml(hero.demoLink.label)}</a>` : ''}
      </div>
      <p class="hero-meta">${escapeHtml(hero.metaNote)}</p>
    </div>
    <div class="hero-media">
      ${renderMediaFigure(hero.media, { eager: true, ui })}
    </div>
  </div>
</section>

<section class="section section--muted" id="two-pillars">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.twoPillarsHeading)}</h2>
      <p>${escapeHtml(ui.twoPillarsLead)}</p>
    </div>
    <div class="pillar-grid">
      ${pillarsHtml}
    </div>
  </div>
</section>

<section class="section" id="workspace-in-action">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.workspaceActionHeading)}</h2>
      <p>${escapeHtml(ui.workspaceActionLead)}</p>
    </div>
    <div class="demo-stack">
      ${demosHtml}
    </div>
  </div>
</section>

<section class="section section--muted" id="team-workflow-example">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(workflowExample.heading)}</h2>
      <p>${escapeHtml(workflowExample.intro)}</p>
    </div>
    <ol class="sequence-list">
      ${workflowStepsHtml}
    </ol>
    <p class="sequence-note">${escapeHtml(workflowExample.note)}</p>
  </div>
</section>

<section class="section" id="supported-agents">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.byoAgentsHeading)}</h2>
      <p>${escapeHtml(ui.byoAgentsLead)} <a href="${escapeHtml(prefixPath(basePrefix, '/multi-agent-orchestration/'))}">${escapeHtml(ui.byoAgentsLinkLabel)}</a>.</p>
    </div>
    ${renderAgentTable({ compact: true, agents, basePrefix, ui })}
  </div>
</section>

${renderCtaBand({
  heading: ui.homeCtaHeading,
  body: ui.homeCtaBody,
  primaryHref: prefixPath(basePrefix, '/download/'),
  primaryLabel: ui.downloadReleaseCta,
  primaryTrack: 'download_page_click',
  secondaryHref: SITE_FACTS.repoUrl,
  secondaryLabel: ui.inspectSourceCta,
  secondaryTrack: 'github_repository_click',
})}`;
}

export function renderOrchestrationBody({
  page = PAGES.orchestration,
  agents = SUPPORTED_AGENTS,
  basePrefix = '',
  ui: rawUi = {},
} = {}) {
  const ui = mergeUi(rawUi);

  const sectionsHtml = page.sections
    .map(
      (section) => `<article class="content-block" id="${escapeHtml(section.id)}">
  <h2>${escapeHtml(section.heading)}</h2>
  <p>${escapeHtml(section.body)}</p>
  <ul class="clean-list">
    ${section.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
  </ul>
</article>`,
    )
    .join('');

  const qaHtml = page.qa
    .map(
      (item) => `<article class="qa-item">
  <h3>${escapeHtml(item.question)}</h3>
  <p>${escapeHtml(item.answer)}</p>
</article>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
  </div>
</section>

<section class="section">
  <div class="container content-stack">
    ${sectionsHtml}
  </div>
</section>

<section class="section section--muted">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.supportedClisHeading)}</h2>
      <p>${escapeHtml(ui.supportedClisLead)}</p>
    </div>
    ${renderAgentTable({ agents, basePrefix, ui })}
  </div>
</section>

<section class="section" id="orchestration-faq">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(page.qaHeading)}</h2>
      <p>${escapeHtml(ui.orchFaqSub)}</p>
    </div>
    <div class="qa-list">
      ${qaHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: ui.orchCtaHeading,
  body: ui.orchCtaBody,
  primaryHref: prefixPath(basePrefix, '/download/'),
  primaryLabel: ui.downloadReleaseCta,
  secondaryHref: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`,
  secondaryLabel: ui.orchSecondaryCta,
})}`;
}

export function renderCollaborationBody({
  page = PAGES.collaboration,
  heroMedia = PAGES.home.demos[0].media,
  basePrefix = '',
  ui: rawUi = {},
} = {}) {
  const ui = mergeUi(rawUi);

  const sectionsHtml = page.sections
    .map(
      (section) => `<article class="content-block" id="${escapeHtml(section.id)}">
  <h2>${escapeHtml(section.heading)}</h2>
  <p>${escapeHtml(section.body)}</p>
  <ul class="clean-list">
    ${section.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
  </ul>
</article>`,
    )
    .join('');

  const stepsHtml = page.tutorialSteps
    .map(
      (item) => `<li class="sequence-item">
  <h3>${escapeHtml(item.step)}</h3>
  <p>${escapeHtml(item.text)}</p>
</li>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
  </div>
</section>

<section class="section">
  <div class="container">
    ${renderMediaFigure(heroMedia, { eager: true, ui })}
  </div>
</section>

<section class="section section--bordered-top">
  <div class="container content-stack">
    ${sectionsHtml}
  </div>
</section>

<section class="section section--muted" id="two-developer-walkthrough">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(page.tutorialHeading)}</h2>
      <p>${escapeHtml(ui.collabWalkthroughSub)}</p>
    </div>
    <ol class="sequence-list">
      ${stepsHtml}
    </ol>
  </div>
</section>

${renderCtaBand({
  heading: ui.collabCtaHeading,
  body: ui.collabCtaBody,
  primaryHref: prefixPath(basePrefix, '/download/'),
  primaryLabel: ui.downloadReleaseCta,
  secondaryHref: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`,
  secondaryLabel: ui.collabSecondaryCta,
})}`;
}

export function renderDownloadBody({ page = PAGES.download, ui: rawUi = {} } = {}) {
  const ui = mergeUi(rawUi);
  const r = page.releaseCard;

  const quickstartHtml = page.quickstart
    .map(
      (step, idx) => `<li class="sequence-item">
  <span class="sequence-step-num" aria-hidden="true">${idx + 1}</span>
  <h3>${escapeHtml(step.title)}</h3>
  <p>${escapeHtml(step.detail)}</p>
</li>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
  </div>
</section>

<section class="section">
  <div class="container">
    <div class="release-panel">
      <div class="content-block">
        <h2>${escapeHtml(ui.dlSnapshotHeading)}</h2>
        <p>${escapeHtml(r.signingNote)}</p>
        <div class="hero-actions">
          <a class="btn btn--primary" href="${escapeHtml(r.downloadUrl)}" data-track="installer_download_click">${escapeHtml(ui.dlPrimaryBtnPrefix)} ${escapeHtml(r.fileName)}</a>
          <a class="btn btn--secondary" href="${escapeHtml(r.latestReleaseUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">${escapeHtml(ui.dlLatestGithubBtn)}</a>
        </div>
        <div class="demo-links">
          <a class="text-link" href="${escapeHtml(r.releaseNotesUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">${escapeHtml(ui.dlNotesLinkPrefix)} ${escapeHtml(r.version)}</a>
        </div>
        <p class="hero-meta">${escapeHtml(r.updateNote)}</p>
      </div>
      <dl class="release-specs tabular">
        <dt>${escapeHtml(ui.dlSpecSnapshot)}</dt>
        <dd>${escapeHtml(r.version)} (${escapeHtml(r.date)} &middot; ${escapeHtml(ui.dlSpecVerified)}&nbsp;${escapeHtml(r.verifiedDate)})</dd>
        <dt>${escapeHtml(ui.dlSpecPlatform)}</dt>
        <dd>${escapeHtml(r.os)}</dd>
        <dt>${escapeHtml(ui.dlSpecFile)}</dt>
        <dd><code>${escapeHtml(r.fileName)}</code></dd>
        <dt>${escapeHtml(ui.dlSpecSize)}</dt>
        <dd>${escapeHtml(r.size)}</dd>
        <dt>${escapeHtml(ui.dlSpecSha)}</dt>
        <dd><code>${escapeHtml(r.sha256)}</code></dd>
        <dt>${escapeHtml(ui.dlSpecSigning)}</dt>
        <dd>${escapeHtml(r.signingStatus)}</dd>
      </dl>
    </div>
  </div>
</section>

<section class="section section--muted" id="quickstart">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.dlQuickstartHeading)}</h2>
      <p>${escapeHtml(ui.dlQuickstartLead)}</p>
    </div>
    <ol class="sequence-list">
      ${quickstartHtml}
    </ol>
  </div>
</section>

<section class="section" id="build-from-source">
  <div class="container content-stack">
    <article class="content-block">
      <h2>${escapeHtml(ui.dlSourceHeading)}</h2>
      <p>${escapeHtml(page.sourceBuild.requirements)}</p>
      <pre><code>${escapeHtml(page.sourceBuild.commands)}</code></pre>
      <p>${escapeHtml(page.sourceBuild.note)}</p>
    </article>
    <article class="callout" id="licensing">
      <h2>${escapeHtml(page.licensing.heading)}</h2>
      ${page.licensing.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
      <div class="demo-links">
        <a class="text-link" href="${escapeHtml(SITE_FACTS.licenseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.dlReadLicense)}</a>
        <a class="text-link" href="${escapeHtml(SITE_FACTS.commercialLicenseDocUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.dlCommercialDetails)}</a>
      </div>
    </article>
  </div>
</section>`;
}

export function renderDocsBody({
  docsPage = PAGES.docs,
  docsHub,
  searchIndexUrl = '/assets/search-index-en.json',
  offlineHref = '/docs/branchloom-docs-offline.html',
  offlineFilename = 'branchloom-docs-offline.html',
  basePrefix = '',
  ui: rawUi = {},
} = {}) {
  const page = docsPage;
  const ui = mergeUi(rawUi);

  const searchConfigJson = JSON.stringify({
    indexUrl: searchIndexUrl,
    ui: docsHub.searchUi,
  }).replaceAll('</', '<\\/');

  const tocItems = [
    ...docsHub.topicGroups.map((g) => ({ href: `#${g.id}`, label: g.category })),
    { href: `#${docsHub.troubleshooting.id}`, label: docsHub.troubleshooting.heading },
    { href: '#product-facts', label: ui.canonicalFactsHeading },
    { href: '#repository-guides', label: ui.repoGuidesHeading },
    { href: '#faq', label: ui.faqHeading },
  ];

  const gs = docsHub.topicGroups[0];
  const otherGroups = docsHub.topicGroups.slice(1);

  const gsStepsHtml = (gs.steps || [])
    .map(
      (step) => `<li class="sequence-item">
  <h3>${escapeHtml(step.title)}</h3>
  <p>${escapeHtml(step.body)}</p>
</li>`,
    )
    .join('');

  const topicCardsHtml = otherGroups
    .map(
      (group) => `<article class="docs-topic-card" id="${escapeHtml(group.id)}">
  <h3>${escapeHtml(group.heading)}</h3>
  <p>${escapeHtml(group.summary)}</p>
  <ul class="guide-list">
    ${(group.links || [])
      .map((link) => {
        const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
        const href = link.external ? link.href : prefixPath(basePrefix, link.href);
        return `<li>
      <a href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a>
      <span class="guide-note">${escapeHtml(link.note)}</span>
    </li>`;
      })
      .join('')}
  </ul>
</article>`,
    )
    .join('');

  const tsHtml = docsHub.troubleshooting.items
    .map(
      (item) => `<article class="ts-card" id="${escapeHtml(item.id)}">
  <h3>${escapeHtml(item.title)}</h3>
  <span class="ts-source">${escapeHtml(ui.sourcePrefix)} ${escapeHtml(item.sourceRef)}</span>
  <dl class="ts-dl">
    <div><dt>${escapeHtml(ui.symptom)}</dt><dd>${escapeHtml(item.symptom)}</dd></div>
    <div><dt>${escapeHtml(ui.cause)}</dt><dd>${escapeHtml(item.cause)}</dd></div>
    <div><dt>${escapeHtml(ui.fix)}</dt><dd>${escapeHtml(item.fix)}</dd></div>
    <div><dt>${escapeHtml(ui.verification)}</dt><dd>${escapeHtml(item.verification)}</dd></div>
  </dl>
</article>`,
    )
    .join('');

  const factsRows = page.productFacts
    .map(
      (row, i) => `<tr id="${factAnchor(i)}">
  <th scope="row">${escapeHtml(row.label)}</th>
  <td class="tabular">${escapeHtml(row.value)}</td>
</tr>`,
    )
    .join('');

  const guidesHtml = page.guideGroups
    .map(
      (group) => `<article class="guide-group">
  <h3>${escapeHtml(group.heading)}</h3>
  <ul class="guide-list">
    ${group.links
      .map(
        (link) => `<li>
      <a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>
      <span class="guide-note">${escapeHtml(link.note)}</span>
    </li>`,
      )
      .join('')}
  </ul>
</article>`,
    )
    .join('');

  const faqHtml = page.faq
    .map(
      (item, i) => `<article class="qa-item" id="${faqAnchor(i)}">
  <h3>${escapeHtml(item.question)}</h3>
  <p>${escapeHtml(item.answer)}</p>
</article>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
  </div>
</section>

<section class="section section--compact section--muted">
  <div class="container">
    <div class="docs-toolbar">
      <div class="docs-search-card js-only" data-docs-search-root>
        <h2>${escapeHtml(docsHub.searchUi.heading)}</h2>
        <div class="docs-search-row">
          <input class="docs-search-input" type="search" data-docs-search-input aria-label="${escapeHtml(docsHub.searchUi.heading)}" placeholder="${escapeHtml(docsHub.searchUi.placeholder)}" autocomplete="off">
          <button class="btn btn--secondary btn--compact" type="button" data-docs-search-clear>${escapeHtml(docsHub.searchUi.clearBtn)}</button>
        </div>
        <p class="docs-search-hint">${escapeHtml(docsHub.searchUi.shortcutHint)}</p>
        <div class="docs-search-status" role="status" aria-live="polite" data-docs-search-status></div>
        <ul class="docs-search-results" data-docs-search-results></ul>
        <div data-docs-search-empty></div>
      </div>
      <script type="application/json" id="docs-search-config">${searchConfigJson}</script>

      <nav class="docs-toc-card" aria-label="${escapeHtml(docsHub.searchUi.tocHeading)}">
        <p class="docs-toc-title">${escapeHtml(docsHub.searchUi.tocHeading)}</p>
        <ul class="docs-toc-list">
          ${tocItems.map((it) => `<li><a href="${escapeHtml(it.href)}">${escapeHtml(it.label)}</a></li>`).join('')}
        </ul>
        ${
          offlineHref
            ? `<div class="docs-offline-box">
          <a class="text-link" href="${escapeHtml(offlineHref)}" download="${escapeHtml(offlineFilename)}">${escapeHtml(docsHub.searchUi.offlineCtaLabel)}</a>
          <p>${escapeHtml(docsHub.searchUi.offlineCtaNote)}</p>
        </div>`
            : ''
        }
      </nav>
    </div>
  </div>
</section>

<section class="section" id="${escapeHtml(gs.id)}">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(gs.heading)}</h2>
      <p>${escapeHtml(gs.summary)}</p>
    </div>
    <ol class="sequence-list">
      ${gsStepsHtml}
    </ol>
  </div>
</section>

<section class="section section--muted" id="docs-topics">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.docsTopicsHeading)}</h2>
      <p>${escapeHtml(ui.docsTopicsLead)}</p>
    </div>
    <div class="docs-topic-grid">
      ${topicCardsHtml}
    </div>
  </div>
</section>

<section class="section" id="${escapeHtml(docsHub.troubleshooting.id)}">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(docsHub.troubleshooting.heading)}</h2>
      <p>${escapeHtml(docsHub.troubleshooting.intro)}</p>
    </div>
    <div class="ts-list">
      ${tsHtml}
    </div>
  </div>
</section>

<section class="section section--muted" id="product-facts">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.canonicalFactsHeading)}</h2>
      <p>${escapeHtml(ui.canonicalFactsSub)}</p>
    </div>
    <div class="table-wrap table-wrap--facts" tabindex="0" role="region" aria-label="${escapeHtml(ui.canonicalFactsHeading)}">
      <table class="data-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(ui.attrCol)}</th>
            <th scope="col">${escapeHtml(ui.statusCol)}</th>
          </tr>
        </thead>
        <tbody>
          ${factsRows}
        </tbody>
      </table>
    </div>
  </div>
</section>

<section class="section" id="repository-guides">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.repoGuidesHeading)}</h2>
      <p>${escapeHtml(ui.repoGuidesSub)}</p>
    </div>
    <div class="guide-grid">
      ${guidesHtml}
    </div>
  </div>
</section>

<section class="section section--muted" id="faq">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.faqHeading)}</h2>
      <p>${escapeHtml(ui.faqSub)}</p>
    </div>
    <div class="qa-list">
      ${faqHtml}
    </div>
  </div>
</section>`;
}

export function renderCompareBody({
  page = PAGES.compare,
  basePrefix = '',
  ui: rawUi = {},
} = {}) {
  const ui = mergeUi(rawUi);

  const rowsHtml = page.rows
    .map(
      (row) => `<tr>
  <th scope="row">${escapeHtml(row.criterion)}</th>
  <td class="compare-col-branchloom">${escapeHtml(row.branchloom)}</td>
  <td>${escapeHtml(row.kangentic)}</td>
  <td>${escapeHtml(row.vibeKanban)}</td>
  <td>${escapeHtml(row.conductor)}</td>
</tr>`,
    )
    .join('');

  const fairnessHtml = page.fairnessBlocks
    .map(
      (block) => `<article class="fairness-card">
  <h3>${escapeHtml(block.heading)}</h3>
  <p>${escapeHtml(block.text)}</p>
</article>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
  </div>
</section>

<section class="section" id="comparison-matrix">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.compareMatrixHeading)}</h2>
      <p>${escapeHtml(page.criteriaNote)}</p>
    </div>
    <p class="table-scroll-hint" aria-hidden="true">${escapeHtml(ui.swipeCompare)}</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(ui.compareMatrixAria)}">
      <table class="data-table compare-table">
        <thead>
          <tr>
            <th scope="col">${escapeHtml(ui.criterionCol)}</th>
            <th scope="col" class="compare-col-branchloom">Branchloom</th>
            <th scope="col">Kangentic</th>
            <th scope="col">Vibe Kanban</th>
            <th scope="col">Conductor</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  </div>
</section>

<section class="section section--muted" id="choosing-the-right-tool">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(ui.choosingFitHeading)}</h2>
      <p>${escapeHtml(ui.choosingFitLead)}</p>
    </div>
    <div class="fairness-grid">
      ${fairnessHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: ui.compareCtaHeading,
  body: ui.compareCtaBody,
  primaryHref: prefixPath(basePrefix, '/download/'),
  primaryLabel: ui.downloadReleaseCta,
  secondaryHref: `${prefixPath(basePrefix, '/docs/')}#product-facts`,
  secondaryLabel: ui.compareSecondaryCta,
})}`;
}

export function renderIntegrationBody(
  page,
  { relatedHref, relatedLabel, docHref, docLabel, basePrefix = '', ui: rawUi = {} },
) {
  const ui = mergeUi(rawUi);
  const sectionsHtml = page.sections
    .map(
      (section) => `<article class="content-block" id="${escapeHtml(section.id)}">
  <h2>${escapeHtml(section.heading)}</h2>
  <p>${escapeHtml(section.body)}</p>
  <ul class="clean-list">
    ${section.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
  </ul>
</article>`,
    )
    .join('');

  const qaHtml = page.qa
    .map(
      (item) => `<article class="qa-item">
  <h3>${escapeHtml(item.question)}</h3>
  <p>${escapeHtml(item.answer)}</p>
</article>`,
    )
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(page.heading)}</h1>
    <p>${escapeHtml(page.lead)}</p>
    <div class="hero-actions">
      <a class="btn btn--primary" href="${escapeHtml(prefixPath(basePrefix, '/download/'))}" data-track="download_page_click">${escapeHtml(ui.integrationDownloadBtn)}</a>
      <a class="btn btn--secondary" href="${escapeHtml(prefixPath(basePrefix, relatedHref))}">${escapeHtml(relatedLabel)}</a>
    </div>
  </div>
</section>

<section class="section">
  <div class="container content-stack">
    ${sectionsHtml}
  </div>
</section>

<section class="section section--muted" id="integration-faq">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(page.qaHeading)}</h2>
      <p>${escapeHtml(ui.integrationFaqSub)}</p>
    </div>
    <div class="qa-list">
      ${qaHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: ui.integrationCtaHeading,
  body: ui.integrationCtaBody,
  primaryHref: prefixPath(basePrefix, '/download/'),
  primaryLabel: ui.downloadReleaseCta,
  secondaryHref: docHref,
  secondaryLabel: docLabel,
})}`;
}

export function renderDemoBody(demoContent, { links = { download: '/download/', docs: '/docs/' } } = {}) {
  const safeConfigJson = JSON.stringify({
    ui: demoContent.ui,
    initialData: demoContent.initialData,
    links,
  }).replaceAll('</', '<\\/');

  const noscriptStepsHtml = demoContent.noscriptWalkthrough.steps
    .map(
      (step) => `<article class="content-block">
  <h3>${escapeHtml(step.title)}</h3>
  <p>${escapeHtml(step.body)}</p>
  <figure class="media-stage">
    <div class="media-frame">
      <picture>
        <source type="image/webp" srcset="${escapeHtml(step.imgWebp)}">
        <img src="${escapeHtml(step.imgStill)}" width="1384" height="884" alt="${escapeHtml(step.alt)}" loading="lazy" decoding="async">
      </picture>
    </div>
  </figure>
</article>`,
    )
    .join('');

  return `<section class="page-hero page-hero--demo">
  <div class="container">
    <h1>${escapeHtml(demoContent.heading)}</h1>
    <p>${escapeHtml(demoContent.lead)}</p>
  </div>
</section>

<section class="section section--demo">
  <div class="container">
    <div class="demo-sim-banner" role="note">
      <div class="demo-sim-badge">${escapeHtml(demoContent.simBanner)}</div>
      <p class="demo-sim-disclaimer">${escapeHtml(demoContent.simDisclaimer)}</p>
    </div>

    <h2 class="sr-demo-heading">${escapeHtml(demoContent.ui.projectTitle)} — ${escapeHtml(demoContent.ui.projectMilestone)}</h2>
    <div data-demo-root class="js-only"></div>
    <script type="application/json" id="demo-config">${safeConfigJson}</script>

    <noscript>
      <div class="demo-noscript-grid">
        <div class="content-block">
          <h3>${escapeHtml(demoContent.noscriptWalkthrough.heading)}</h3>
          <p>${escapeHtml(demoContent.noscriptWalkthrough.intro)}</p>
        </div>
        ${noscriptStepsHtml}
        <div class="hero-actions">
          <a class="btn btn--primary" href="${escapeHtml(links.download)}" data-track="download_page_click">${escapeHtml(demoContent.ui.review.downloadCta)}</a>
          <a class="btn btn--secondary" href="${escapeHtml(links.docs)}">${escapeHtml(demoContent.ui.review.docsCta)}</a>
        </div>
      </div>
    </noscript>
  </div>
</section>`;
}

export function renderChangelogBody({
  changelogPage = PAGES.changelog,
  snapshot,
  downloadHref = '/download/',
  langCode = 'en',
  ui: rawUi = {},
} = {}) {
  const ui = mergeUi(rawUi);

  const entriesHtml = snapshot.releases
    .map((rel, idx) => {
      const latestPill =
        idx === 0 ? `<span class="release-latest-pill">${escapeHtml(ui.changelogLatestBadge)}</span>` : '';
      const resolved = resolveReleaseLocalization(rel, langCode);

      let notesHtml = '';
      if (resolved.kind === 'empty') {
        notesHtml = `<p>${escapeHtml(ui.changelogCompareOnlyNote)}</p>`;
      } else if (resolved.kind === 'native') {
        const sHtml = resolved.summary ? `<p>${escapeHtml(resolved.summary)}</p>` : '';
        const hHtml =
          resolved.highlights.length > 0
            ? `<ul class="clean-list">${resolved.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.badge)}</p>
  <div lang="${escapeHtml(resolved.originalLang)}">${sHtml}${hHtml}</div>`;
      } else if (resolved.kind === 'translated') {
        const sHtml = resolved.summary ? `<p>${escapeHtml(resolved.summary)}</p>` : '';
        const hHtml =
          resolved.highlights.length > 0
            ? `<ul class="clean-list">${resolved.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        const origSHtml = resolved.originalSummary ? `<p>${escapeHtml(resolved.originalSummary)}</p>` : '';
        const origHHtml =
          resolved.originalHighlights.length > 0
            ? `<ul class="clean-list">${resolved.originalHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.badge)}</p>
  ${sHtml}
  ${hHtml}
  <details class="release-original">
    <summary>${escapeHtml(resolved.showOriginalLabel)}</summary>
    <div class="release-original-body" lang="${escapeHtml(resolved.originalLang)}">
      ${origSHtml}
      ${origHHtml}
    </div>
  </details>`;
      } else {
        const origSHtml = resolved.originalSummary ? `<p>${escapeHtml(resolved.originalSummary)}</p>` : '';
        const origHHtml =
          resolved.originalHighlights.length > 0
            ? `<ul class="clean-list">${resolved.originalHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.notice)}</p>
  <div class="release-original-body" lang="${escapeHtml(resolved.originalLang)}">
    ${origSHtml}
    ${origHHtml}
  </div>`;
      }

      return `<article class="release-entry" id="release-${escapeHtml(rel.tag)}">
  <div class="release-entry-head">
    <div class="release-entry-tag">
      <h2>${escapeHtml(rel.tag)}</h2>
      ${latestPill}
    </div>
    <span class="release-entry-date">${escapeHtml(ui.changelogReleasedLabel)}: ${escapeHtml(rel.publishedAt)}</span>
  </div>
  ${notesHtml}
  <div class="release-entry-meta tabular">
    ${rel.installerName ? `<span>${escapeHtml(ui.changelogInstallerLabel)}: <code>${escapeHtml(rel.installerName)}</code>${rel.installerSizeLabel ? ` (${escapeHtml(rel.installerSizeLabel)})` : ''}</span>` : ''}
    ${rel.installerSha256 ? `<span>${escapeHtml(ui.changelogShaLabel)}: <code>${escapeHtml(rel.installerSha256)}</code></span>` : ''}
  </div>
  <div class="demo-links">
    <a class="text-link" href="${escapeHtml(rel.releaseUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">${escapeHtml(ui.changelogViewGithub)}</a>
  </div>
</article>`;
    })
    .join('');

  return `<section class="page-hero">
  <div class="container">
    <h1>${escapeHtml(changelogPage.heading)}</h1>
    <p>${escapeHtml(changelogPage.lead)}</p>
    <p class="hero-meta">${escapeHtml(ui.changelogSnapshotMeta)} (${escapeHtml(snapshot.syncedAt)} · ${escapeHtml(SITE_FACTS.releaseTag)}).</p>
  </div>
</section>

<section class="section">
  <div class="container content-stack">
    <div class="callout callout--muted">
      <p>${escapeHtml(changelogPage.notesLanguageDisclaimer)}</p>
    </div>
    <div class="changelog-list">
      ${entriesHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: ui.changelogCtaHeading,
  body: ui.changelogCtaBody,
  primaryHref: downloadHref,
  primaryLabel: ui.downloadReleaseCta,
  primaryTrack: 'download_page_click',
  secondaryHref: SITE_FACTS.releasesUrl,
  secondaryLabel: ui.changelogGithubReleasesCta,
  secondaryTrack: 'github_release_click',
})}`;
}

export function renderNotFoundBody({ page = PAGES.notFound, basePrefix = '', ui: rawUi = {} } = {}) {
  const ui = mergeUi(rawUi);
  return `<section class="section">
  <div class="container content-stack">
    <article class="content-block">
      <h1>${escapeHtml(page.heading)}</h1>
      <p>${escapeHtml(page.lead)}</p>
      <div class="hero-actions">
        <a class="btn btn--primary" href="${escapeHtml(prefixPath(basePrefix, '/'))}">${escapeHtml(ui.notFoundHome)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(prefixPath(basePrefix, '/download/'))}" data-track="download_page_click">${escapeHtml(ui.notFoundDownload)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(prefixPath(basePrefix, '/docs/'))}">${escapeHtml(ui.notFoundDocs)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(prefixPath(basePrefix, '/demo/'))}">${escapeHtml(ui.notFoundDemo)}</a>
      </div>
    </article>
  </div>
</section>`;
}
