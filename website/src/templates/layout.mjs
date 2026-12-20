import { escapeHtml } from './escape.mjs';
import octicons from '@primer/octicons';
import { FOOTER_COLUMNS, NAV_LINKS, SITE_FACTS } from '../content/site-config.mjs';

const noticeLabels = {
  en: 'Legal notice and privacy',
  de: 'Impressum und Datenschutz',
  fr: 'Mentions légales et confidentialité',
  'zh-Hans': '法律声明和隐私政策',
  es: 'Aviso legal y privacidad',
  ja: '法的情報とプライバシー',
  'pt-BR': 'Aviso legal e privacidade',
  ru: 'Правовая информация и конфиденциальность',
};

export { escapeHtml } from './escape.mjs';

const DEFAULT_CHROME = {
  skipToMain: 'Skip to main content',
  brandHomeAria: 'Branchloom home',
  menuLabel: 'Menu',
  primaryNavAria: 'Primary',
  noscriptNavAria: 'Primary navigation (no JavaScript)',
  breadcrumbAria: 'Breadcrumb',
  homeLabel: 'Home',
  downloadLabel: 'Download',
  githubLabel: 'GitHub',
  languageAria: 'Choose language',
  footerSummary:
    'Windows desktop workspace for AI coding agent orchestration and collaborative visual project planning.',
  footerReleasePrefix: 'Verified Windows release snapshot:',
  footerSigningLabel: SITE_FACTS.footerSigningLabel,
  footerLatestLink: 'Check latest on GitHub',
  footerLicenseNote: `Source license: ${SITE_FACTS.licenseName} · Not OSI open source`,
  ogImageAlt: 'Branchloom desktop workspace showing Kanban columns and planning sidebar',
  previewNotice:
    'Local preview build (noindex). Set SITE_URL=https://your-domain and run npm run build for production canonicals and sitemap.',
};

export function renderPage({
  route,
  title,
  description,
  bodyHtml,
  breadcrumbLabel = null,
  jsonLd = [],
  noIndex = false,
  lang = 'en',
  homeHref = '/',
  downloadHref = '/download/',
  navLinks = NAV_LINKS,
  footerColumns = FOOTER_COLUMNS,
  chrome = {},
  extraStyles = [],
  extraScripts = [],
  hreflangLinks = [],
  languageSwitcher = null,
  buildContext,
}) {
  const { mode, siteUrl, assetUrl = (p) => p } = buildContext;
  const isProd = mode === 'production';
  const c = { ...DEFAULT_CHROME, ...chrome };
  const canonicalUrl = isProd && !noIndex && siteUrl ? `${siteUrl}${route}` : null;
  const ogImageUrl = isProd && siteUrl ? `${siteUrl}${SITE_FACTS.ogImagePath}` : null;
  const robotsContent = !isProd || noIndex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large';

  const navHtml = navLinks
    .map((item) => {
      const current = item.href === route ? ' aria-current="page"' : '';
      return `<li><a class="nav-link" href="${escapeHtml(item.href)}"${current}>${escapeHtml(item.label)}</a></li>`;
    })
    .join('');

  const breadcrumbHtml = breadcrumbLabel
    ? `<nav class="breadcrumb" aria-label="${escapeHtml(c.breadcrumbAria)}">
  <div class="container">
    <ol>
      <li><a href="${escapeHtml(homeHref)}">${escapeHtml(c.homeLabel)}</a></li>
      <li aria-current="page">${escapeHtml(breadcrumbLabel)}</li>
    </ol>
  </div>
</nav>`
    : '';

  const previewBannerHtml = !isProd
    ? `<div class="preview-banner" role="status">
  <div class="container">
    <p>${escapeHtml(c.previewNotice)}</p>
  </div>
</div>`
    : '';

  const langSwitcherHtml =
    languageSwitcher && languageSwitcher.items && languageSwitcher.items.length > 1
      ? `<details class="lang-switcher">
  <summary aria-label="${escapeHtml(c.languageAria)}">${octicons.globe.toSVG()}${escapeHtml(languageSwitcher.currentCode)}${octicons['chevron-down'].toSVG()}</summary>
  <ul class="lang-switcher-menu">
    ${languageSwitcher.items
      .map((item) => {
        const currentAttr = item.current ? ' aria-current="true"' : '';
        return `<li><a href="${escapeHtml(item.href)}" hreflang="${escapeHtml(item.hreflang)}" lang="${escapeHtml(item.hreflang)}"${currentAttr}><span>${escapeHtml(item.label)}</span><span class="lang-switcher-code">${item.current ? octicons.check.toSVG() : escapeHtml(item.code)}</span></a></li>`;
      })
      .join('')}
  </ul>
</details>`
      : '';

  const footerColumnsHtml = footerColumns
    .map((col) => {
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
    })
    .join('');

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

  if (isProd && !noIndex && siteUrl && hreflangLinks.length > 0) {
    for (const alt of hreflangLinks) {
      metaTags.push(
        `<link rel="alternate" hreflang="${escapeHtml(alt.hreflang)}" href="${escapeHtml(`${siteUrl}${alt.route}`)}">`,
      );
    }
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
      '<meta property="og:image:type" content="image/png">',
      `<meta property="og:image:width" content="${SITE_FACTS.ogImageWidth}">`,
      `<meta property="og:image:height" content="${SITE_FACTS.ogImageHeight}">`,
      `<meta property="og:image:alt" content="${escapeHtml(c.ogImageAlt)}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtml(title)}">`,
      `<meta name="twitter:description" content="${escapeHtml(description)}">`,
      `<meta name="twitter:image" content="${escapeHtml(ogImageUrl)}">`,
      `<meta name="twitter:image:alt" content="${escapeHtml(c.ogImageAlt)}">`,
    );
  }

  const ldScripts =
    isProd && !noIndex && jsonLd.length > 0
      ? jsonLd
          .map((schema) => {
            const safeJson = JSON.stringify(schema).replaceAll('</', '<\\/');
            return `<script type="application/ld+json">${safeJson}</script>`;
          })
          .join('\n  ')
      : '';

  const extraStyleLinks = extraStyles
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(assetUrl(href))}">`)
    .join('\n  ');

  const extraScriptTags = extraScripts
    .map((src) => `<script src="${escapeHtml(assetUrl(src))}" defer></script>`)
    .join('\n  ');

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  ${metaTags.join('\n  ')}
  <link rel="icon" href="/assets/branchloom-mark.svg" type="image/svg+xml">
  <link rel="alternate icon" href="/assets/favicon.ico" sizes="any">
  <link rel="preload" href="${escapeHtml(assetUrl('/assets/fonts/ibm-plex-sans-latin-wght-normal.woff2'))}" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${escapeHtml(assetUrl('/assets/styles.css'))}">
  ${extraStyleLinks}
  ${ldScripts}
  <script src="${escapeHtml(assetUrl('/assets/site.js'))}" defer></script>
  ${extraScriptTags}
</head>
<body>
  <a class="skip-link" href="#main">${escapeHtml(c.skipToMain)}</a>
  ${previewBannerHtml}
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand-link" href="${escapeHtml(homeHref)}" aria-label="${escapeHtml(c.brandHomeAria)}">
        <img class="brand-mark" src="/assets/branchloom-mark.svg" width="28" height="28" alt="">
        <span>Branchloom</span>
      </a>
      <button class="menu-toggle" type="button" data-menu-toggle aria-expanded="false" aria-controls="site-nav">
        ${escapeHtml(c.menuLabel)}
      </button>
      <nav class="nav-desktop" id="site-nav" data-nav-panel aria-label="${escapeHtml(c.primaryNavAria)}">
        <ul class="nav-list">
          ${navHtml}
        </ul>
        <div class="header-actions">
          ${langSwitcherHtml}
          <a class="header-github" href="${escapeHtml(SITE_FACTS.repoUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_repository_click">${octicons['mark-github'].toSVG()}${escapeHtml(c.githubLabel)}</a>
          <a class="btn btn--primary btn--compact" href="${escapeHtml(downloadHref)}" data-track="download_page_click">${escapeHtml(c.downloadLabel)}</a>
        </div>
      </nav>
    </div>
    <noscript>
      <nav class="noscript-nav" aria-label="${escapeHtml(c.noscriptNavAria)}">
        <div class="container">
          <ul class="noscript-nav-list">
            ${navHtml}
            <li><a class="nav-link" href="${escapeHtml(downloadHref)}">${escapeHtml(c.downloadLabel)}</a></li>
            <li><a class="nav-link" href="${escapeHtml(SITE_FACTS.repoUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.githubLabel)}</a></li>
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
          <a class="brand-link" href="${escapeHtml(homeHref)}">
            <img class="brand-mark" src="/assets/branchloom-mark.svg" width="24" height="24" alt="">
            <span>Branchloom</span>
          </a>
          <p>${escapeHtml(c.footerSummary)}</p>
        </div>
        ${footerColumnsHtml}
      </div>
      <div class="footer-bottom">
        <span>${escapeHtml(c.footerReleasePrefix)} ${escapeHtml(SITE_FACTS.releaseTag)} (${escapeHtml(SITE_FACTS.releaseDate)}, ${escapeHtml(c.footerSigningLabel)}) · <a href="${escapeHtml(SITE_FACTS.releasesUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">${escapeHtml(c.footerLatestLink)}</a></span>
        <span>${escapeHtml(c.footerLicenseNote)}</span>
        ${buildContext.hasNotice ? `<a href="/legal.html">${noticeLabels[lang] || noticeLabels.en}</a>` : ''}
      </div>
    </div>
  </footer>
</body>
</html>
`;
}
