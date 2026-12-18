import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOCS_HUB_EN } from '../src/content/docs-hub.mjs';
import { PAGES } from '../src/content/pages.mjs';
import { SITE_FACTS } from '../src/content/site-config.mjs';
import { escapeHtml } from '../src/templates/layout.mjs';

function inlineImageDataUri(websiteRoot, relAssetPath) {
  const fullPath = join(websiteRoot, 'src', 'assets', relAssetPath);
  const b64 = readFileSync(fullPath).toString('base64');
  const mime = relAssetPath.endsWith('.webp') ? 'image/webp' : 'image/png';
  return `data:${mime};base64,${b64}`;
}

/**
 * Generates a self-contained, single-file offline readable HTML copy of the Branchloom
 * documentation hub. Designed strictly for local file:// viewing without internet or server.
 */
export function buildOfflineDocsHtml(websiteRoot) {
  const docsPage = PAGES.docs;
  const hub = DOCS_HUB_EN;

  // Strip @font-face external woff2 URLs so offline file:// never attempts missing relative font fetches
  const baseCss = readFileSync(join(websiteRoot, 'src', 'styles', 'styles.css'), 'utf8')
    .replace(/@font-face\s*\{[\s\S]*?\}\s*/g, '');
  const docsCss = readFileSync(join(websiteRoot, 'src', 'styles', 'docs.css'), 'utf8');
  const boardDataUri = inlineImageDataUri(websiteRoot, join('media', 'atlas-board.webp'));
  const whiteboardDataUri = inlineImageDataUri(websiteRoot, join('media', 'atlas-whiteboard.webp'));

  const gs = hub.topicGroups[0];
  const gettingStartedHtml = gs.steps
    .map(
      (st) => `<li class="sequence-item">
  <h3>${escapeHtml(st.title)}</h3>
  <p>${escapeHtml(st.body)}</p>
</li>`,
    )
    .join('');

  const tsHtml = hub.troubleshooting.items
    .map(
      (item) => `<article class="ts-card" id="${escapeHtml(item.id)}">
  <h3>${escapeHtml(item.title)}</h3>
  <span class="ts-source">Source: ${escapeHtml(item.sourceRef)}</span>
  <dl class="ts-dl">
    <div><dt>Symptom</dt><dd>${escapeHtml(item.symptom)}</dd></div>
    <div><dt>Cause</dt><dd>${escapeHtml(item.cause)}</dd></div>
    <div><dt>Fix</dt><dd>${escapeHtml(item.fix)}</dd></div>
    <div><dt>Verification</dt><dd>${escapeHtml(item.verification)}</dd></div>
  </dl>
</article>`,
    )
    .join('');

  const factsRows = docsPage.productFacts
    .map(
      (row) => `<tr>
  <th scope="row">${escapeHtml(row.label)}</th>
  <td class="tabular">${escapeHtml(row.value)}</td>
</tr>`,
    )
    .join('');

  const faqHtml = docsPage.faq
    .map(
      (item) => `<article class="qa-item">
  <h3>${escapeHtml(item.question)}</h3>
  <p>${escapeHtml(item.answer)}</p>
</article>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Branchloom Offline Documentation Snapshot (${escapeHtml(SITE_FACTS.releaseTag)})</title>
  <style>
${baseCss}
${docsCss}
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <strong class="brand-link">Branchloom — Offline Documentation Snapshot</strong>
      <nav aria-label="Offline sections">
        <ul class="nav-list">
          <li><a class="nav-link" href="#getting-started">Getting Started</a></li>
          <li><a class="nav-link" href="#troubleshooting">Troubleshooting</a></li>
          <li><a class="nav-link" href="#product-facts">Product Facts</a></li>
          <li><a class="nav-link" href="#faq">FAQ</a></li>
        </ul>
      </nav>
    </div>
  </header>
  <main id="main">
    <section class="page-hero">
      <div class="container">
        <h1>Branchloom Documentation (Offline Copy)</h1>
        <p>Self-contained reference snapshot generated from verified public Branchloom documentation (${escapeHtml(SITE_FACTS.releaseTag)}, verified ${escapeHtml(SITE_FACTS.verifiedDate)}). Readable locally via file:// without a web server or internet connection.</p>
      </div>
    </section>

    <section class="section" id="getting-started">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(gs.heading)}</h2>
          <p>${escapeHtml(gs.summary)}</p>
        </div>
        <ol class="sequence-list">
          ${gettingStartedHtml}
        </ol>
      </div>
    </section>

    <section class="section section--muted" id="visual-reference">
      <div class="container content-stack">
        <figure class="media-stage">
          <div class="media-bar"><span class="media-label">Atlas Sample — Kanban Board &amp; Table</span></div>
          <div class="media-frame"><img src="${boardDataUri}" width="1384" height="884" alt="Branchloom Kanban board for Atlas sample project"></div>
        </figure>
        <figure class="media-stage">
          <div class="media-bar"><span class="media-label">Atlas Sample — Visual Architecture Whiteboard</span></div>
          <div class="media-frame"><img src="${whiteboardDataUri}" width="1384" height="884" alt="Branchloom Whiteboard for Atlas sample project"></div>
        </figure>
      </div>
    </section>

    <section class="section" id="troubleshooting">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(hub.troubleshooting.heading)}</h2>
          <p>${escapeHtml(hub.troubleshooting.intro)}</p>
        </div>
        <div class="ts-list">
          ${tsHtml}
        </div>
      </div>
    </section>

    <section class="section section--muted" id="product-facts">
      <div class="container">
        <div class="section-header">
          <h2>Canonical product facts</h2>
          <p>Verified against the public Branchloom repository and release snapshot ${escapeHtml(SITE_FACTS.releaseTag)}.</p>
        </div>
        <div class="table-wrap table-wrap--facts">
          <table class="data-table">
            <thead><tr><th scope="col">Attribute</th><th scope="col">Verified status</th></tr></thead>
            <tbody>${factsRows}</tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="section" id="faq">
      <div class="container">
        <div class="section-header">
          <h2>Frequently asked questions</h2>
        </div>
        <div class="qa-list">
          ${faqHtml}
        </div>
      </div>
    </section>
  </main>
  <footer class="site-footer">
    <div class="container">
      <div class="footer-bottom">
        <span>Branchloom offline docs snapshot (${escapeHtml(SITE_FACTS.releaseTag)}, verified ${escapeHtml(SITE_FACTS.verifiedDate)})</span>
        <span>Source license: ${escapeHtml(SITE_FACTS.licenseName)} · Not OSI open source</span>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}
