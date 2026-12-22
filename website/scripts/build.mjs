import { browserBoard } from './browser-board.mjs';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDocsSearchIndex } from '../src/content/docs-hub.mjs';
import { getLocaleBundle } from '../src/content/i18n/index.mjs';
import { buildLlmsTxt } from '../src/content/llms-content.mjs';
import { PAGES } from '../src/content/pages.mjs';
import {
  getAllPublicRoutes,
  getHreflangAlternates,
  getLanguageSwitcher,
  getOfflineDocsFilename,
  getOfflineDocsRoute,
  getPublishedLanguages,
  localizeRoute,
} from '../src/content/routes-registry.mjs';
import { SITE_FACTS } from '../src/content/site-config.mjs';
import { renderPage } from '../src/templates/layout.mjs';
import {
  renderChangelogBody,
  renderCollaborationBody,
  renderCompareBody,
  renderDemoBody,
  renderDocsBody,
  renderDownloadBody,
  renderHomeBody,
  renderIntegrationBody,
  renderNotFoundBody,
  renderOrchestrationBody,
} from '../src/templates/renderers.mjs';
import { emitHashedAsset, rewriteCssAssetUrls } from './asset-hash.mjs';
import { buildOfflineDocsHtml } from './offline-docs.mjs';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const realWebsiteRoot = realpathSync(websiteRoot);
const realTmpRoot = realpathSync(tmpdir());
const IS_WIN = process.platform === 'win32';
const TEMP_BUILD_MARKER = '.branchloom-temp-build-marker';
const TEMP_BUILD_MARKER_CONTENT = 'branchloom-website-temp-build-v1\n';

function normForCompare(p) {
  const normalized = resolve(p);
  return IS_WIN ? normalized.toLowerCase() : normalized;
}

function isStrictSubpath(parentDir, targetPath) {
  const rel = relative(normForCompare(parentDir), normForCompare(targetPath));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Ensures NO existing segment from allowedBase down to targetPath is a symlink or Windows junction.
 * On Windows, lstatSync().isSymbolicLink() returns true for both symlinks and NTFS directory junctions.
 */
function assertNoSymlinkOrJunction(allowedBase, targetPath) {
  const rel = relative(normForCompare(allowedBase), normForCompare(targetPath));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Unsafe build output path "${targetPath}": escapes allowed root "${allowedBase}".`);
  }
  const parts = rel ? rel.split(sep).filter(Boolean) : [];
  let cursor = allowedBase;
  for (const part of parts) {
    cursor = join(cursor, part);
    if (!existsSync(cursor)) {
      // Check lstat too in case of a dangling symlink/junction where existsSync returns false
      try {
        const dangling = lstatSync(cursor);
        if (dangling.isSymbolicLink()) {
          throw new Error(`Unsafe build output path "${targetPath}": "${cursor}" is a symlink or junction.`);
        }
      } catch (err) {
        if (err && err.code === 'ENOENT') break;
        throw err;
      }
      break;
    }
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink()) {
      throw new Error(`Unsafe build output path "${targetPath}": "${cursor}" is a symlink or junction.`);
    }
    if (cursor !== targetPath && !stat.isDirectory()) {
      throw new Error(`Unsafe build output path "${targetPath}": ancestor "${cursor}" is not a directory.`);
    }
  }
}

/**
 * Verifies that an existing temp directory under os.tmpdir()/branchloom-* is provably safe to write/clean:
 * a name prefix alone is NEVER sufficient proof of ownership.
 *
 * Allowed states for a temp --out target:
 *  - Does not exist yet (created fresh, no recursive delete performed)
 *  - Exists and is completely empty (e.g. fresh mkdtempSync, no recursive delete needed)
 *  - Exists and contains our exact non-symlink ownership marker (.branchloom-temp-build-marker)
 */
function verifyTempOutDirOwnership(candidate) {
  if (!existsSync(candidate)) {
    return { needsClean: false };
  }
  const st = lstatSync(candidate);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Unsafe build output path "${candidate}": target is not a regular directory.`);
  }
  const entries = readdirSync(candidate);
  if (entries.length === 0) {
    return { needsClean: false };
  }
  const markerPath = join(candidate, TEMP_BUILD_MARKER);
  if (!existsSync(markerPath)) {
    throw new Error(
      `Unsafe build output path "${candidate}": existing non-empty temp directory lacks build ownership marker (${TEMP_BUILD_MARKER}). Refusing recursive delete.`,
    );
  }
  const markerStat = lstatSync(markerPath);
  if (markerStat.isSymbolicLink() || !markerStat.isFile()) {
    throw new Error(
      `Unsafe build output path "${candidate}": invalid ownership marker (${TEMP_BUILD_MARKER}). Refusing recursive delete.`,
    );
  }
  const markerContent = readFileSync(markerPath, 'utf8');
  if (markerContent !== TEMP_BUILD_MARKER_CONTENT) {
    throw new Error(
      `Unsafe build output path "${candidate}": ownership marker content mismatch. Refusing recursive delete.`,
    );
  }
  return { needsClean: true };
}

/**
 * Resolves and validates --out so rmSync can NEVER delete repository roots, source directories,
 * parent directories, symlinks/junctions, or pre-existing arbitrary temp directories.
 *
 * Allowed output targets:
 *  - Production default: <website>/dist
 *  - Preview default:    <website>/dist-preview
 *  - Isolated temp dirs: <os.tmpdir()>/branchloom-* that are non-existent, empty, or carry our own build marker
 */
export function resolveSafeOutDir(rawOutArg, mode) {
  const defaultName = mode === 'production' ? 'dist' : 'dist-preview';
  const defaultDir = join(realWebsiteRoot, defaultName);

  if (!rawOutArg) {
    assertNoSymlinkOrJunction(realWebsiteRoot, defaultDir);
    return { outDir: defaultDir, isTempOut: false, needsClean: existsSync(defaultDir) };
  }

  const candidate = resolve(realWebsiteRoot, rawOutArg);

  // 1. Exact built-in mode output directory
  if (normForCompare(candidate) === normForCompare(defaultDir)) {
    assertNoSymlinkOrJunction(realWebsiteRoot, candidate);
    return { outDir: candidate, isTempOut: false, needsClean: existsSync(candidate) };
  }

  // 2. Hard deny-list BEFORE temp allow-rule (protects even when website itself is unpacked inside os.tmpdir()/branchloom-*):
  //    Block websiteRoot itself, ANY ancestor of websiteRoot (repo root, parent dirs, temp parent, drive root),
  //    and ANY path inside websiteRoot other than its own exact mode output directory (dist or dist-preview).
  if (
    normForCompare(candidate) === normForCompare(realWebsiteRoot) ||
    isStrictSubpath(candidate, realWebsiteRoot) ||
    isStrictSubpath(realWebsiteRoot, candidate)
  ) {
    throw new Error(
      `Unsafe build output path "${candidate}": refusing to delete or overwrite paths inside or above website root "${realWebsiteRoot}" (only "${defaultDir}" is permitted for ${mode} builds).`,
    );
  }

  // 3. Safe isolated temp directory strictly under os.tmpdir()/branchloom-* (outside websiteRoot)
  if (isStrictSubpath(realTmpRoot, candidate)) {
    const relFromTmp = relative(normForCompare(realTmpRoot), normForCompare(candidate));
    const firstSegment = relFromTmp.split(sep)[0];
    if (!/^branchloom-[a-z0-9._-]+$/i.test(firstSegment)) {
      throw new Error(
        `Unsafe build output path "${candidate}": temp output directories must live under "${join(realTmpRoot, 'branchloom-*')}".`,
      );
    }
    assertNoSymlinkOrJunction(realTmpRoot, candidate);
    const { needsClean } = verifyTempOutDirOwnership(candidate);
    return { outDir: candidate, isTempOut: true, needsClean };
  }

  throw new Error(
    `Unsafe build output path "${candidate}": allowed targets are "${defaultDir}" or a fresh/owned temp directory under "${join(realTmpRoot, 'branchloom-*')}".`,
  );
}

function parseArgs(argv) {
  let mode = 'production';
  let rawOut = null;
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) mode = arg.slice('--mode='.length);
    if (arg.startsWith('--out=')) rawOut = arg.slice('--out='.length);
  }
  if (mode !== 'production' && mode !== 'preview') {
    throw new Error(`Unsupported build mode "${mode}". Use --mode=production or --mode=preview.`);
  }
  const resolved = resolveSafeOutDir(rawOut, mode);
  return { mode, ...resolved };
}

function breadcrumbSchema(siteUrl, label, route, homeLabel = 'Home', homeRoute = '/') {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: homeLabel, item: `${siteUrl}${homeRoute}` },
      { '@type': 'ListItem', position: 2, name: label, item: `${siteUrl}${route}` },
    ],
  };
}

function softwareApplicationSchema(siteUrl, home) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${siteUrl}/#software`,
    name: SITE_FACTS.name,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Windows 11',
    softwareVersion: SITE_FACTS.releaseVersion,
    softwareRequirements: SITE_FACTS.osRequirement,
    description: home.description,
    featureList: home.pillars.map(pillar => pillar.heading),
    url: `${siteUrl}/`,
    downloadUrl: SITE_FACTS.installerUrl,
    releaseNotes: SITE_FACTS.releaseNotesUrl,
    license: SITE_FACTS.licenseUrl,
    image: `${siteUrl}${SITE_FACTS.ogImagePath}`,
    screenshot: `${siteUrl}/assets/media/atlas-board.png`,
    fileSize: SITE_FACTS.installerSizeLabel.split(' (')[0],
    sameAs: [SITE_FACTS.repoUrl],
  };
}

function webSiteSchema(siteUrl, description) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl}/#website`,
    name: SITE_FACTS.name,
    url: `${siteUrl}/`,
    description,
  };
}

function webPageSchema(siteUrl, page) {
  const url = `${siteUrl}${page.route}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${url}#webpage`,
    name: page.title,
    url,
    description: page.description,
    inLanguage: page.lang,
    isPartOf: { '@id': `${siteUrl}/#website` },
    about: { '@id': `${siteUrl}/#software`, name: SITE_FACTS.name },
  };
}

function buildRobotsTxt({ mode, siteUrl }) {
  if (mode !== 'production') {
    return `# Preview / local build - indexing disabled\nUser-agent: *\nDisallow: /\n`;
  }

  const allowGptBot = process.env.ALLOW_GPTBOT === 'true';
  const gptBotRule = allowGptBot
    ? `# GPTBot explicitly enabled via ALLOW_GPTBOT=true\nUser-agent: GPTBot\nAllow: /\n`
    : `# GPTBot (training crawler) blocked by default until policy is explicitly enabled via ALLOW_GPTBOT=true\nUser-agent: GPTBot\nDisallow: /\n`;

  return `# Branchloom public website robots policy
User-agent: Googlebot
Allow: /

User-agent: Bingbot
Allow: /

User-agent: OAI-SearchBot
Allow: /

${gptBotRule}
User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;
}

function buildSitemapXml({ siteUrl, routes }) {
  // An installer check date is not a page modification date.
  const entries = routes
    .map(
      (route) => `  <url>
    <loc>${siteUrl}${route}</loc>
  </url>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

async function copyStaticAssets(outDir, searchIndexes = {}) {
  const assetsOut = join(outDir, 'assets');
  const fontsOut = join(assetsOut, 'fonts');
  mkdirSync(fontsOut, { recursive: true });

  // Copy stable static media, icons, og-image
  cpSync(join(websiteRoot, 'src', 'assets'), assetsOut, { recursive: true });
  cpSync(join(assetsOut, 'favicon.ico'), join(outDir, 'favicon.ico'));

  const manifest = new Map();

  // 1. Emit content-hashed self-hosted fonts first so CSS can rewrite font URLs before hashing
  const fontPkgDir = join(
    websiteRoot,
    'node_modules',
    '@fontsource-variable',
    'ibm-plex-sans',
  );
  const fontFilesDir = join(fontPkgDir, 'files');
  for (const fontFile of [
    'ibm-plex-sans-latin-wght-normal.woff2',
    'ibm-plex-sans-latin-ext-wght-normal.woff2',
  ]) {
    const src = join(fontFilesDir, fontFile);
    if (!existsSync(src)) {
      throw new Error(`Missing self-hosted font asset: ${src}. Run "npm ci" inside website/.`);
    }
    emitHashedAsset(outDir, `/assets/fonts/${fontFile}`, readFileSync(src), manifest);
  }

  const fontLicenseSrc = join(fontPkgDir, 'LICENSE');
  if (!existsSync(fontLicenseSrc)) {
    throw new Error(`Missing SIL OFL 1.1 font license file: ${fontLicenseSrc}. Run "npm ci" inside website/.`);
  }
  cpSync(fontLicenseSrc, join(fontsOut, 'OFL-1.1.txt'));

  // 2. Emit content-hashed CSS (with hashed font URLs rewritten inside styles.css)
  const demo = await browserBoard(websiteRoot);
  for (const cssFile of ['styles.css', 'demo.css', 'docs.css']) {
    const rawCss = readFileSync(join(websiteRoot, 'src', 'styles', cssFile), 'utf8');
    const rewritten = rewriteCssAssetUrls((cssFile === 'demo.css' ? demo.css : '') + rawCss, manifest);
    emitHashedAsset(outDir, `/assets/${cssFile}`, rewritten, manifest);
  }

  // 3. Emit content-hashed JS
  for (const jsFile of ['site.js', 'demo.js', 'docs-search.js']) {
    const rawJs = jsFile === 'demo.js' ? demo.js : readFileSync(join(websiteRoot, 'src', 'scripts', jsFile), 'utf8');
    emitHashedAsset(outDir, `/assets/${jsFile}`, rawJs, manifest);
  }

  // 4. Emit content-hashed per-language docs search indexes
  for (const [langCode, indexItems] of Object.entries(searchIndexes)) {
    emitHashedAsset(
      outDir,
      `/assets/search-index-${langCode}.json`,
      JSON.stringify(indexItems),
      manifest,
    );
  }

  return manifest;
}

function writeRoute(outDir, route, html) {
  if (route === '/404.html') {
    writeFileSync(join(outDir, '404.html'), html, 'utf8');
    return;
  }
  const cleanRel = route.replace(/^\/+/, '').replace(/\/+$/, '');
  const targetDir = cleanRel ? join(outDir, cleanRel) : outDir;
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, 'index.html'), html, 'utf8');
}

async function main() {
  const { mode, outDir, isTempOut, needsClean } = parseArgs(process.argv.slice(2));
  const siteUrl = mode === 'production' ? validateCanonicalSiteUrl(process.env.SITE_URL, 'Production build') : null;

  if (needsClean) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });
  if (isTempOut) {
    writeFileSync(join(outDir, TEMP_BUILD_MARKER), TEMP_BUILD_MARKER_CONTENT, 'utf8');
  }

  const releasesSnapshot = JSON.parse(
    readFileSync(join(websiteRoot, 'src', 'content', 'releases-snapshot.json'), 'utf8'),
  );

  const publishedLangs = getPublishedLanguages();
  const searchIndexes = {};
  for (const langDef of publishedLangs) {
    const bundle = getLocaleBundle(langDef.code);
    searchIndexes[langDef.code] = buildDocsSearchIndex({
      docsHub: bundle.docsHub,
      docsPage: bundle.pages.docs,
      ui: bundle.ui,
      basePrefix: langDef.prefix,
    });
  }

  const assetManifest = await copyStaticAssets(outDir, searchIndexes);
  const assetUrl = (logicalPath) => assetManifest.get(logicalPath) || logicalPath;
  const noticePath = mode === 'production' && !isTempOut && process.env.SITE_NOTICE_FILE;
  const buildContext = { mode, siteUrl, assetUrl, hasNotice: Boolean(noticePath) };
  if (noticePath) {
    const notice = readFileSync(noticePath, 'utf8');
    if (!notice.includes('<meta name="robots" content="noindex, follow">') || /<script\b/i.test(notice)) {
      throw new Error('Provide a static noindex HTML document for the legal notice.');
    }
    writeFileSync(join(outDir, 'legal.html'), notice.replaceAll('{{styles}}', assetUrl('/assets/styles.css')));
  }

  const publicRoutes = [];
  for (const langDef of publishedLangs) {
    const bundle = getLocaleBundle(langDef.code);
    const p = bundle.pages;
    const basePrefix = langDef.prefix;
    const homeHref = localizeRoute(langDef, '/');
    const downloadHref = localizeRoute(langDef, '/download/');
    const docsHref = localizeRoute(langDef, '/docs/');
    const homeLabel = bundle.chrome?.homeLabel || 'Home';
    const common = {
      lang: langDef.htmlLang,
      langCode: langDef.code,
      homeHref,
      downloadHref,
      navLinks: bundle.navLinks,
      footerColumns: bundle.footerColumns,
      chrome: bundle.chrome,
    };

    const langPages = [
      {
        ...common,
        ...p.home,
        route: localizeRoute(langDef, '/'),
        basePath: '/',
        bodyHtml: renderHomeBody({ page: p.home, agents: bundle.agents, basePrefix, ui: bundle.ui }),
        // Define the site and software once. Localized WebPages reference the same IDs.
        jsonLd: siteUrl && langDef.code === 'en'
          ? [webSiteSchema(siteUrl, p.home.description), softwareApplicationSchema(siteUrl, p.home)]
          : [],
      },
      {
        ...common,
        ...bundle.demo,
        route: localizeRoute(langDef, '/demo/'),
        basePath: '/demo/',
        breadcrumbLabel: bundle.demo.breadcrumb,
        bodyHtml: renderDemoBody(bundle.demo, { guide: bundle.guide, basePrefix, langCode: langDef.code, links: { download: downloadHref, docs: docsHref } }),
        extraStyles: ['/assets/demo.css'],
        extraScripts: ['/assets/demo.js'],
        jsonLd: siteUrl
          ? [breadcrumbSchema(siteUrl, bundle.demo.breadcrumb, localizeRoute(langDef, '/demo/'), homeLabel, homeHref)]
          : [],
      },
      {
        ...common,
        ...p.orchestration,
        route: localizeRoute(langDef, '/multi-agent-orchestration/'),
        basePath: '/multi-agent-orchestration/',
        breadcrumbLabel: p.orchestration.breadcrumb,
        bodyHtml: renderOrchestrationBody({ page: p.orchestration, agents: bundle.agents, basePrefix, ui: bundle.ui, guide: bundle.guide }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.orchestration.breadcrumb,
                localizeRoute(langDef, '/multi-agent-orchestration/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
      {
        ...common,
        ...p.collaboration,
        route: localizeRoute(langDef, '/team-collaboration/'),
        basePath: '/team-collaboration/',
        breadcrumbLabel: p.collaboration.breadcrumb,
        bodyHtml: renderCollaborationBody({
          page: p.collaboration,
          heroMedia: p.home.demos[0].media,
          basePrefix,
          ui: bundle.ui,
        }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.collaboration.breadcrumb,
                localizeRoute(langDef, '/team-collaboration/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
      {
        ...common,
        ...p.codexIntegration,
        route: localizeRoute(langDef, '/integrations/codex/'),
        basePath: '/integrations/codex/',
        breadcrumbLabel: p.codexIntegration.breadcrumb,
        bodyHtml: renderIntegrationBody(p.codexIntegration, {
          relatedHref: '/integrations/claude-code/',
          relatedLabel: bundle.ui.relatedClaudeLabel || 'See Claude Code guide',
          docHref: `${SITE_FACTS.docsBaseUrl}/SESSION_RESUME.md`,
          docLabel: bundle.ui.docCodexResumeLabel || 'Read Codex session resume docs',
          basePrefix,
          ui: bundle.ui,
        }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.codexIntegration.breadcrumb,
                localizeRoute(langDef, '/integrations/codex/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
      {
        ...common,
        ...p.claudeCodeIntegration,
        route: localizeRoute(langDef, '/integrations/claude-code/'),
        basePath: '/integrations/claude-code/',
        breadcrumbLabel: p.claudeCodeIntegration.breadcrumb,
        bodyHtml: renderIntegrationBody(p.claudeCodeIntegration, {
          relatedHref: '/integrations/codex/',
          relatedLabel: bundle.ui.relatedCodexLabel || 'See Codex CLI guide',
          docHref: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`,
          docLabel: bundle.ui.docAgentDiagLabel || 'Read Agent diagnostics docs',
          basePrefix,
          ui: bundle.ui,
        }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.claudeCodeIntegration.breadcrumb,
                localizeRoute(langDef, '/integrations/claude-code/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
      {
        ...common,
        ...p.download,
        route: downloadHref,
        basePath: '/download/',
        breadcrumbLabel: p.download.breadcrumb,
        bodyHtml: renderDownloadBody({ page: p.download, ui: bundle.ui, guide: bundle.guide }),
        jsonLd: siteUrl
          ? [breadcrumbSchema(siteUrl, p.download.breadcrumb, downloadHref, homeLabel, homeHref)]
          : [],
      },
      {
        ...common,
        ...p.docs,
        route: docsHref,
        basePath: '/docs/',
        breadcrumbLabel: p.docs.breadcrumb,
        bodyHtml: renderDocsBody({
          docsPage: p.docs,
          docsHub: bundle.docsHub,
          searchIndexUrl: assetUrl(`/assets/search-index-${langDef.code}.json`),
          offlineHref: getOfflineDocsRoute(langDef),
          offlineFilename: getOfflineDocsFilename(langDef),
          basePrefix,
          ui: bundle.ui,
        }),
        extraStyles: ['/assets/docs.css'],
        extraScripts: ['/assets/docs-search.js'],
        jsonLd: siteUrl
          ? [breadcrumbSchema(siteUrl, p.docs.breadcrumb, docsHref, homeLabel, homeHref)]
          : [],
      },
      {
        ...common,
        ...p.compare,
        route: localizeRoute(langDef, '/compare/'),
        basePath: '/compare/',
        breadcrumbLabel: p.compare.breadcrumb,
        bodyHtml: renderCompareBody({ page: p.compare, basePrefix, ui: bundle.ui, guide: bundle.guide }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.compare.breadcrumb,
                localizeRoute(langDef, '/compare/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
      {
        ...common,
        ...p.changelog,
        route: localizeRoute(langDef, '/changelog/'),
        basePath: '/changelog/',
        breadcrumbLabel: p.changelog.breadcrumb,
        bodyHtml: renderChangelogBody({
          changelogPage: p.changelog,
          snapshot: releasesSnapshot,
          downloadHref,
          langCode: langDef.code,
          ui: bundle.ui,
        }),
        jsonLd: siteUrl
          ? [
              breadcrumbSchema(
                siteUrl,
                p.changelog.breadcrumb,
                localizeRoute(langDef, '/changelog/'),
                homeLabel,
                homeHref,
              ),
            ]
          : [],
      },
    ];
    publicRoutes.push(...langPages);
  }

  // Verify built route set matches dynamic route registry 1:1
  const registryRoutes = getAllPublicRoutes();
  const builtRoutes = publicRoutes.map((p) => p.route);
  if (builtRoutes.length !== registryRoutes.length || !registryRoutes.every((r) => builtRoutes.includes(r))) {
    throw new Error(
      `Route registry mismatch: registry has ${registryRoutes.length} routes, build produced ${builtRoutes.length}.`,
    );
  }

  for (const page of publicRoutes) {
    const html = renderPage({
      ...page,
      jsonLd: siteUrl ? [webPageSchema(siteUrl, page), ...page.jsonLd] : [],
      hreflangLinks: getHreflangAlternates(page.basePath),
      languageSwitcher: getLanguageSwitcher(page.langCode || 'en', page.basePath),
      buildContext,
    });
    writeRoute(outDir, page.route, html);
  }

  // Write standalone offline readable HTML copies for ALL published languages (excluded from sitemap.xml, noindex)
  for (const langDef of publishedLangs) {
    const bundle = getLocaleBundle(langDef.code);
    const offlineRoute = getOfflineDocsRoute(langDef);
    const offlineDiskPath = join(outDir, ...offlineRoute.replace(/^\/+/, '').split('/'));
    mkdirSync(dirname(offlineDiskPath), { recursive: true });
    writeFileSync(offlineDiskPath, buildOfflineDocsHtml(websiteRoot, langDef, bundle), 'utf8');
  }

  const notFoundHtml = renderPage({
    ...PAGES.notFound,
    bodyHtml: renderNotFoundBody(),
    noIndex: true,
    buildContext,
  });
  writeRoute(outDir, '/404.html', notFoundHtml);

  writeFileSync(join(outDir, 'robots.txt'), buildRobotsTxt({ mode, siteUrl }), 'utf8');
  writeFileSync(join(outDir, 'llms.txt'), buildLlmsTxt(siteUrl), 'utf8');

  if (mode === 'production') {
    writeFileSync(
      join(outDir, 'sitemap.xml'),
      buildSitemapXml({
        siteUrl,
        routes: registryRoutes,
      }),
      'utf8',
    );
  }

  console.log(
    `Built Branchloom website (${mode}) -> ${outDir} (${publicRoutes.length} public routes + 404.html${siteUrl ? `, origin ${siteUrl}` : ', noindex preview'})`,
  );
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  await main();
}
