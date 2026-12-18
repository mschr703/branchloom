import { PAGES } from '../content/pages.mjs';
import { SITE_FACTS, SUPPORTED_AGENTS } from '../content/site-config.mjs';
import { escapeHtml } from './layout.mjs';

function renderMediaFigure(media, { eager = false, darkStage = false } = {}) {
  const stageClass = darkStage ? 'media-stage media-stage--dark' : 'media-stage';
  const loadingAttr = eager ? 'fetchpriority="high"' : 'loading="lazy"';
  const dataAttrs = media.animated
    ? ` data-animated="${escapeHtml(media.animated)}" data-still="${escapeHtml(media.still)}"${media.stillWebp ? ` data-still-webp="${escapeHtml(media.stillWebp)}"` : ''}`
    : '';

  const imgHtml = media.stillWebp
    ? `<picture>
        <source type="image/webp" srcset="${escapeHtml(media.stillWebp)}">
        <img src="${escapeHtml(media.still)}"${dataAttrs} width="${media.width}" height="${media.height}" alt="${escapeHtml(media.alt)}" decoding="async" ${loadingAttr}>
      </picture>`
    : `<img src="${escapeHtml(media.still)}"${dataAttrs} width="${media.width}" height="${media.height}" alt="${escapeHtml(media.alt)}" decoding="async" ${loadingAttr}>`;

  const toggleHtml = media.animated
    ? `<button class="media-toggle" type="button" data-media-toggle aria-pressed="false">Play recording</button>`
    : '';

  const captionLinksHtml = media.animated
    ? `<span class="media-caption-links">
        <a href="${escapeHtml(media.still)}" target="_blank" rel="noopener noreferrer">Open still PNG</a>
        <a href="${escapeHtml(media.animated)}" target="_blank" rel="noopener noreferrer">Open animated GIF</a>
      </span>`
    : `<span class="media-caption-links">
        <a href="${escapeHtml(media.still)}" target="_blank" rel="noopener noreferrer">Open full PNG</a>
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

function renderAgentTable({ compact = false } = {}) {
  const rows = SUPPORTED_AGENTS.map((agent) => {
    const guideLink = agent.guideHref
      ? `<div class="agent-guide-link"><a href="${escapeHtml(agent.guideHref)}">${escapeHtml(agent.guideLabel)}</a></div>`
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
  }).join('');

  const headCells = compact
    ? `<th scope="col">Agent CLI</th>
        <th scope="col">How it runs</th>
        <th scope="col">Verified notes</th>`
    : `<th scope="col">Agent CLI</th>
        <th scope="col">Supported modes</th>
        <th scope="col">Setup &amp; account ownership</th>
        <th scope="col">Verified notes &amp; limits</th>`;

  return `<p class="table-scroll-hint" aria-hidden="true">Swipe horizontally to inspect all columns</p>
<div class="table-wrap" tabindex="0" role="region" aria-label="Supported coding agent CLIs">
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

export function renderHomeBody() {
  const { hero, pillars, demos, workflowExample } = PAGES.home;

  const pillarsHtml = pillars
    .map(
      (pillar) => `<article class="pillar">
  <h3>${escapeHtml(pillar.heading)}</h3>
  <p>${escapeHtml(pillar.summary)}</p>
  <ul class="clean-list">
    ${pillar.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
  </ul>
  <div class="pillar-footer">
    <a class="text-link" href="${escapeHtml(pillar.link.href)}">${escapeHtml(pillar.link.label)}</a>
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
          return `<a class="text-link" href="${escapeHtml(link.href)}"${ext}>${escapeHtml(link.label)}</a>`;
        })
        .join('');
      return `<div class="demo-row${reversed}" id="${escapeHtml(demo.id)}">
  <div class="demo-copy">
    <h3>${escapeHtml(demo.heading)}</h3>
    <p>${escapeHtml(demo.body)}</p>
    <div class="demo-links">${links}</div>
  </div>
  <div class="demo-visual">
    ${renderMediaFigure(demo.media, { darkStage: Boolean(demo.darkStage) })}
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
        <a class="btn btn--primary" href="${escapeHtml(hero.primaryCta.href)}" data-track="${escapeHtml(hero.primaryCta.track)}">${escapeHtml(hero.primaryCta.label)}</a>
        <a class="btn btn--secondary" href="${escapeHtml(hero.secondaryCta.href)}" target="_blank" rel="noopener noreferrer" data-track="${escapeHtml(hero.secondaryCta.track)}">${escapeHtml(hero.secondaryCta.label)}</a>
        ${hero.demoLink ? `<a class="hero-demo-link" href="${escapeHtml(hero.demoLink.href)}">${escapeHtml(hero.demoLink.label)}</a>` : ''}
      </div>
      <p class="hero-meta">${escapeHtml(hero.metaNote)}</p>
    </div>
    <div class="hero-media">
      ${renderMediaFigure(hero.media, { eager: true })}
    </div>
  </div>
</section>

<section class="section section--muted" id="two-pillars">
  <div class="container">
    <div class="section-header">
      <h2>Two equal halves of one development workspace</h2>
      <p>Branchloom is neither a model provider nor another code editor. It keeps project planning, visual design, coding-agent execution, and human review connected on your own codebase.</p>
    </div>
    <div class="pillar-grid">
      ${pillarsHtml}
    </div>
  </div>
</section>

<section class="section" id="workspace-in-action">
  <div class="container">
    <div class="section-header">
      <h2>See the actual desktop workspace</h2>
      <p>Every recording below comes from the Branchloom desktop app running the Atlas sample project, with static fallback images when motion is reduced or paused.</p>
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
      <h2>Bring your own coding agents</h2>
      <p>Install and sign in to your CLIs directly on Windows; provider accounts and limits stay with each provider. See <a href="/multi-agent-orchestration/">Multi-Agent Orchestration</a> for setup and adapter details.</p>
    </div>
    ${renderAgentTable({ compact: true })}
  </div>
</section>

${renderCtaBand({
  heading: `Try Branchloom ${SITE_FACTS.releaseTag} on Windows`,
  body: `Download the Windows installer (${SITE_FACTS.footerSigningLabel}), verify its SHA-256 checksum, or run from source with Node.js 24 and Git. Free for noncommercial use under PolyForm Noncommercial 1.0.0.`,
  primaryHref: '/download/',
  primaryLabel: `Download ${SITE_FACTS.releaseTag}`,
  primaryTrack: 'download_page_click',
  secondaryHref: SITE_FACTS.repoUrl,
  secondaryLabel: 'Inspect source on GitHub',
  secondaryTrack: 'github_repository_click',
})}`;
}

export function renderOrchestrationBody() {
  const page = PAGES.orchestration;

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
      <h2>Supported coding agent CLIs</h2>
      <p>Branchloom launches installed CLIs directly without shell string injection. Authentication, model access, and usage caps remain managed by each provider.</p>
    </div>
    ${renderAgentTable()}
  </div>
</section>

<section class="section" id="orchestration-faq">
  <div class="container">
    <div class="section-header">
      <h2>${escapeHtml(page.qaHeading)}</h2>
      <p>Direct answers grounded in the current Branchloom documentation and implementation.</p>
    </div>
    <div class="qa-list">
      ${qaHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: 'Ready to isolate parallel agent runs?',
  body: 'Install Branchloom on Windows 11, open any Git repository with an initial commit, and test isolated card worktrees with your own CLI.',
  primaryHref: '/download/',
  primaryLabel: `Download ${SITE_FACTS.releaseTag}`,
  secondaryHref: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`,
  secondaryLabel: 'Read Git Worktrees guide',
})}`;
}

export function renderCollaborationBody() {
  const page = PAGES.collaboration;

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
    ${renderMediaFigure(PAGES.home.demos[0].media, { eager: true })}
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
      <p>How responsibilities, local agent execution, and quarantined owner review fit together in practice. Local coordination requires the owner PC online, recent unified team access updates are in the current source checkout (${escapeHtml(SITE_FACTS.sourceAheadNote)}), and physical two-device acceptance remains pending.</p>
    </div>
    <ol class="sequence-list">
      ${stepsHtml}
    </ol>
  </div>
</section>

${renderCtaBand({
  heading: 'Start planning locally — no AI account required',
  body: 'Open a folder on Windows to try Kanban, Table, Whiteboard, Ideas, and Project Memory right away, or review the local team preview documentation.',
  primaryHref: '/download/',
  primaryLabel: `Download ${SITE_FACTS.releaseTag}`,
  secondaryHref: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`,
  secondaryLabel: 'Read Team Preview guide',
})}`;
}

export function renderDownloadBody() {
  const page = PAGES.download;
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
        <h2>Verified Windows release snapshot: ${escapeHtml(r.version)}</h2>
        <p>${escapeHtml(r.signingNote)}</p>
        <div class="hero-actions">
          <a class="btn btn--primary" href="${escapeHtml(r.downloadUrl)}" data-track="installer_download_click">Download ${escapeHtml(r.fileName)}</a>
          <a class="btn btn--secondary" href="${escapeHtml(r.latestReleaseUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">Latest release on GitHub</a>
        </div>
        <div class="demo-links">
          <a class="text-link" href="${escapeHtml(r.releaseNotesUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">Release notes for ${escapeHtml(r.version)}</a>
        </div>
        <p class="hero-meta">${escapeHtml(r.updateNote)}</p>
      </div>
      <dl class="release-specs tabular">
        <dt>Snapshot</dt>
        <dd>${escapeHtml(r.version)} (${escapeHtml(r.date)} &middot; verified&nbsp;${escapeHtml(r.verifiedDate)})</dd>
        <dt>Platform</dt>
        <dd>${escapeHtml(r.os)}</dd>
        <dt>File</dt>
        <dd><code>${escapeHtml(r.fileName)}</code></dd>
        <dt>Size</dt>
        <dd>${escapeHtml(r.size)}</dd>
        <dt>SHA-256</dt>
        <dd><code>${escapeHtml(r.sha256)}</code></dd>
        <dt>Signing</dt>
        <dd>${escapeHtml(r.signingStatus)}</dd>
      </dl>
    </div>
  </div>
</section>

<section class="section section--muted" id="quickstart">
  <div class="container">
    <div class="section-header">
      <h2>First-run quickstart</h2>
      <p>Get from download to your first planned task and isolated agent run in four steps.</p>
    </div>
    <ol class="sequence-list">
      ${quickstartHtml}
    </ol>
  </div>
</section>

<section class="section" id="build-from-source">
  <div class="container content-stack">
    <article class="content-block">
      <h2>Run from source</h2>
      <p>${escapeHtml(page.sourceBuild.requirements)}</p>
      <pre><code>${escapeHtml(page.sourceBuild.commands)}</code></pre>
      <p>${escapeHtml(page.sourceBuild.note)}</p>
    </article>
    <article class="callout" id="licensing">
      <h2>${escapeHtml(page.licensing.heading)}</h2>
      ${page.licensing.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
      <div class="demo-links">
        <a class="text-link" href="${escapeHtml(SITE_FACTS.licenseUrl)}" target="_blank" rel="noopener noreferrer">Read LICENSE</a>
        <a class="text-link" href="${escapeHtml(SITE_FACTS.commercialLicenseDocUrl)}" target="_blank" rel="noopener noreferrer">Commercial licensing details</a>
      </div>
    </article>
  </div>
</section>`;
}

export function renderDocsBody() {
  const page = PAGES.docs;

  const factsRows = page.productFacts
    .map(
      (row) => `<tr>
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

<section class="section" id="product-facts">
  <div class="container">
    <div class="section-header">
      <h2>Canonical product facts</h2>
      <p>Stable reference summary verified against the public repository and latest Windows release.</p>
    </div>
    <div class="table-wrap table-wrap--facts" tabindex="0" role="region" aria-label="Canonical product facts">
      <table class="data-table">
        <thead>
          <tr>
            <th scope="col">Attribute</th>
            <th scope="col">Verified status</th>
          </tr>
        </thead>
        <tbody>
          ${factsRows}
        </tbody>
      </table>
    </div>
  </div>
</section>

<section class="section section--muted" id="repository-guides">
  <div class="container">
    <div class="section-header">
      <h2>Repository documentation guides</h2>
      <p>Detailed engineering guides maintained alongside the Branchloom codebase on GitHub. Note that several technical feature guides in the repository are written in German while core README and licensing guides are in English. Dedicated workflow pages are also available for <a href="/integrations/codex/">Codex CLI</a> and <a href="/integrations/claude-code/">Claude Code</a>.</p>
    </div>
    <div class="guide-grid">
      ${guidesHtml}
    </div>
  </div>
</section>

<section class="section" id="faq">
  <div class="container">
    <div class="section-header">
      <h2>Frequently asked questions</h2>
      <p>Clear, verifiable answers about platform support, multi-agent workflows, team collaboration, and licensing.</p>
    </div>
    <div class="qa-list">
      ${faqHtml}
    </div>
  </div>
</section>`;
}

export function renderCompareBody() {
  const page = PAGES.compare;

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
      <h2>Side-by-side criteria matrix</h2>
      <p>${escapeHtml(page.criteriaNote)}</p>
    </div>
    <p class="table-scroll-hint" aria-hidden="true">Swipe horizontally to compare all tools</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Comparison matrix of coding-agent workspaces">
      <table class="data-table compare-table">
        <thead>
          <tr>
            <th scope="col">Criterion</th>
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
      <h2>Choosing the right fit</h2>
      <p>No single workspace wins for every operating system, license requirement, or team setup.</p>
    </div>
    <div class="fairness-grid">
      ${fairnessHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: 'Evaluate Branchloom on your own repository',
  body: 'Review the verified product facts or download the Windows installer to test how visual planning and isolated agent worktrees feel on a real codebase.',
  primaryHref: '/download/',
  primaryLabel: `Download ${SITE_FACTS.releaseTag}`,
  secondaryHref: '/docs/#product-facts',
  secondaryLabel: 'Read verified product facts',
})}`;
}

export function renderIntegrationBody(page, { relatedHref, relatedLabel, docHref, docLabel }) {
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
      <a class="btn btn--primary" href="/download/" data-track="download_page_click">Download for Windows (${escapeHtml(SITE_FACTS.releaseTag)})</a>
      <a class="btn btn--secondary" href="${escapeHtml(relatedHref)}">${escapeHtml(relatedLabel)}</a>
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
      <p>Verified answers based on the current Windows codebase and CLI adapter implementation.</p>
    </div>
    <div class="qa-list">
      ${qaHtml}
    </div>
  </div>
</section>

${renderCtaBand({
  heading: `Run with your own CLI on Windows`,
  body: 'Download the Windows installer or inspect the official Branchloom agent diagnostics guide to check your local CLI setup.',
  primaryHref: '/download/',
  primaryLabel: `Download ${SITE_FACTS.releaseTag}`,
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

export function renderNotFoundBody() {
  const page = PAGES.notFound;
  return `<section class="section">
  <div class="container content-stack">
    <article class="content-block">
      <h1>${escapeHtml(page.heading)}</h1>
      <p>${escapeHtml(page.lead)}</p>
      <div class="hero-actions">
        <a class="btn btn--primary" href="/">Go to homepage</a>
        <a class="btn btn--secondary" href="/download/" data-track="download_page_click">Download for Windows</a>
        <a class="btn btn--secondary" href="/docs/">Documentation &amp; Facts</a>
        <a class="btn btn--secondary" href="/demo/">Try interactive demo</a>
      </div>
    </article>
  </div>
</section>`;
}
