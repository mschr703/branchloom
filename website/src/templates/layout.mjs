import { FOOTER_COLUMNS, NAV_LINKS, SITE_FACTS } from '../content/site-config.mjs';

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderPage({
  route,
  title,
  description,
  bodyHtml,
  breadcrumbLabel = null,
  jsonLd = [],
  noIndex = false,
  buildContext,
}) {
  const { mode, siteUrl } = buildContext;
  const isProd = mode === 'production';
  const canonicalUrl = isProd && !noIndex && siteUrl ? `${siteUrl}${route}` : null;
  const ogImageUrl = isProd && siteUrl ? `${siteUrl}${SITE_FACTS.ogImagePath}` : null;
  const robotsContent = !isProd || noIndex ? 'noindex, nofollow' : 'index, follow';

  const navHtml = NAV_LINKS.map((item) => {
    const current = item.href === route ? ' aria-current="page"' : '';
    return `<li><a class="nav-link" href="${escapeHtml(item.href)}"${current}>${escapeHtml(item.label)}</a></li>`;
  }).join('');

  const breadcrumbHtml = breadcrumbLabel
    ? `<nav class="breadcrumb" aria-label="Breadcrumb">
  <div class="container">
    <ol>
      <li><a href="/">Home</a></li>
      <li aria-current="page">${escapeHtml(breadcrumbLabel)}</li>
    </ol>
  </div>
</nav>`
    : '';

  const previewBannerHtml = !isProd
    ? `<div class="preview-banner" role="status">
  <div class="container">
    <p>Local preview build (noindex). Set <code>SITE_URL=https://your-domain</code> and run <code>npm run build</code> for production canonicals and sitemap.</p>
  </div>
</div>`
    : '';

  const footerColumnsHtml = FOOTER_COLUMNS.map((col) => {
    const items = col.links
      .map((link) => {
        const externalAttrs = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
        const trackAttr = link.track ? ` data-track="${escapeHtml(link.track)}"` : '';
        return `<li><a href="${escapeHtml(link.href)}"${externalAttrs}${trackAttr}>${escapeHtml(link.label)}</a></li>`;
      })
      .join('');
    return `<div class="footer-col">
  <h2>${escapeHtml(col.heading)}</h2>
  <ul>${items}</ul>
</div>`;
  }).join('');

  const metaTags = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta name="robots" content="${robotsContent}">`,
    `<meta name="theme-color" content="#f6f5f2">`,
  ];

  if (canonicalUrl) {
    metaTags.push(`<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`);
  }

  metaTags.push(
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_FACTS.name)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
  );

  if (canonicalUrl) {
    metaTags.push(`<meta property="og:url" content="${escapeHtml(canonicalUrl)}">`);
  }

  if (ogImageUrl) {
    metaTags.push(
      `<meta property="og:image" content="${escapeHtml(ogImageUrl)}">`,
      `<meta property="og:image:width" content="${SITE_FACTS.ogImageWidth}">`,
      `<meta property="og:image:height" content="${SITE_FACTS.ogImageHeight}">`,
      `<meta property="og:image:alt" content="Branchloom desktop workspace showing Kanban columns and planning sidebar">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtml(title)}">`,
      `<meta name="twitter:description" content="${escapeHtml(description)}">`,
      `<meta name="twitter:image" content="${escapeHtml(ogImageUrl)}">`,
    );
  }

  const ldScripts = isProd && !noIndex && jsonLd.length > 0
    ? jsonLd
        .map((schema) => {
          const safeJson = JSON.stringify(schema).replaceAll('</', '<\\/');
          return `<script type="application/ld+json">${safeJson}</script>`;
        })
        .join('\n  ')
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  ${metaTags.join('\n  ')}
  <link rel="icon" href="/assets/branchloom-mark.svg" type="image/svg+xml">
  <link rel="alternate icon" href="/assets/favicon.ico" sizes="any">
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/styles.css">
  ${ldScripts}
  <script src="/assets/site.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to main content</a>
  ${previewBannerHtml}
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand-link" href="/" aria-label="Branchloom home">
        <img class="brand-mark" src="/assets/branchloom-mark.svg" width="28" height="28" alt="">
        <span>Branchloom</span>
      </a>
      <button class="menu-toggle" type="button" data-menu-toggle aria-expanded="false" aria-controls="site-nav">
        Menu
      </button>
      <nav class="nav-desktop" id="site-nav" data-nav-panel aria-label="Primary">
        <ul class="nav-list">
          ${navHtml}
        </ul>
        <div class="header-actions">
          <a class="btn btn--secondary btn--compact" href="${escapeHtml(SITE_FACTS.repoUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_repository_click">GitHub</a>
          <a class="btn btn--primary btn--compact" href="/download/" data-track="download_page_click">Download</a>
        </div>
      </nav>
    </div>
    <noscript>
      <nav class="noscript-nav" aria-label="Primary navigation (no JavaScript)">
        <div class="container">
          <ul class="noscript-nav-list">
            ${navHtml}
            <li><a class="nav-link" href="/download/">Download</a></li>
            <li><a class="nav-link" href="${escapeHtml(SITE_FACTS.repoUrl)}" target="_blank" rel="noopener noreferrer">GitHub</a></li>
          </ul>
        </div>
      </nav>
    </noscript>
  </header>
  ${breadcrumbHtml}
  <main id="main">
    ${bodyHtml}
  </main>
  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div class="footer-brand">
          <a class="brand-link" href="/">
            <img class="brand-mark" src="/assets/branchloom-mark.svg" width="24" height="24" alt="">
            <span>Branchloom</span>
          </a>
          <p>Windows desktop workspace for AI coding agent orchestration and collaborative visual project planning.</p>
        </div>
        ${footerColumnsHtml}
      </div>
      <div class="footer-bottom">
        <span>Verified Windows release snapshot: ${escapeHtml(SITE_FACTS.releaseTag)} (${escapeHtml(SITE_FACTS.releaseDate)}, ${escapeHtml(SITE_FACTS.footerSigningLabel)}) · <a href="${escapeHtml(SITE_FACTS.releasesUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">Check latest on GitHub</a></span>
        <span>Source license: ${escapeHtml(SITE_FACTS.licenseName)} · Not OSI open source</span>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}
