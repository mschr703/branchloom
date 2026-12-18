import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_CONTENT_EN } from '../src/content/demo-content.mjs';
import { buildDocsSearchIndex, DOCS_HUB_EN } from '../src/content/docs-hub.mjs';
import { buildLlmsTxt } from '../src/content/llms-content.mjs';
import { PAGES } from '../src/content/pages.mjs';
import { SITE_FACTS } from '../src/content/site-config.mjs';
import { renderPage } from '../src/templates/layout.mjs';
import {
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

function breadcrumbSchema(siteUrl, label, route) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
      { '@type': 'ListItem', position: 2, name: label, item: `${siteUrl}${route}` },
    ],
  };
}

function softwareApplicationSchema(siteUrl) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_FACTS.name,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Windows 11',
    softwareVersion: SITE_FACTS.releaseVersion,
    softwareRequirements: SITE_FACTS.osRequirement,
    description: SITE_FACTS.shortDescription,
    url: `${siteUrl}/`,
    downloadUrl: SITE_FACTS.installerUrl,
    releaseNotes: SITE_FACTS.releaseNotesUrl,
    license: SITE_FACTS.licenseUrl,
    image: `${siteUrl}${SITE_FACTS.ogImagePath}`,
    screenshot: `${siteUrl}/assets/media/atlas-board.png`,
    featureList: [
      'AI coding agent orchestration for Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (preview), and custom commands',
      'Isolated per-card Git worktrees and parallel runs (1 to 4 concurrent agents)',
      'Read-only Conflict Radar across active and saved card worktrees',
      'Kanban board, Table view, visual architecture Whiteboard, Ideas, and Project Memory',
      'Team planning boards, roles, member-owned CLI runs, and quarantined review handoffs (preview)',
      'Bounded in-app Git diff review and checked local git merge --ff-only integration queue',
    ],
    sameAs: [SITE_FACTS.repoUrl],
  };
}

function webSiteSchema(siteUrl) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_FACTS.name,
    url: `${siteUrl}/`,
    description: SITE_FACTS.shortDescription,
    inLanguage: 'en',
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

function buildSitemapXml({ siteUrl, routes, lastmod }) {
  const entries = routes
    .map(
      (route) => `  <url>
    <loc>${siteUrl}${route}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

function copyStaticAssets(outDir) {
  const assetsOut = join(outDir, 'assets');
  const fontsOut = join(assetsOut, 'fonts');
  mkdirSync(fontsOut, { recursive: true });

  cpSync(join(websiteRoot, 'src', 'assets'), assetsOut, { recursive: true });
  cpSync(join(websiteRoot, 'src', 'styles', 'styles.css'), join(assetsOut, 'styles.css'));
  cpSync(join(websiteRoot, 'src', 'styles', 'demo.css'), join(assetsOut, 'demo.css'));
  cpSync(join(websiteRoot, 'src', 'styles', 'docs.css'), join(assetsOut, 'docs.css'));
  cpSync(join(websiteRoot, 'src', 'scripts', 'site.js'), join(assetsOut, 'site.js'));
  cpSync(join(websiteRoot, 'src', 'scripts', 'demo.js'), join(assetsOut, 'demo.js'));
  cpSync(join(websiteRoot, 'src', 'scripts', 'docs-search.js'), join(assetsOut, 'docs-search.js'));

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
    cpSync(src, join(fontsOut, fontFile));
  }
  const fontLicenseSrc = join(fontPkgDir, 'LICENSE');
  if (!existsSync(fontLicenseSrc)) {
    throw new Error(`Missing SIL OFL 1.1 font license file: ${fontLicenseSrc}. Run "npm ci" inside website/.`);
  }
  cpSync(fontLicenseSrc, join(fontsOut, 'OFL-1.1.txt'));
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

function main() {
  const { mode, outDir, isTempOut, needsClean } = parseArgs(process.argv.slice(2));
  const siteUrl = mode === 'production' ? validateCanonicalSiteUrl(process.env.SITE_URL, 'Production build') : null;
  const buildContext = { mode, siteUrl };

  if (needsClean) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });
  if (isTempOut) {
    writeFileSync(join(outDir, TEMP_BUILD_MARKER), TEMP_BUILD_MARKER_CONTENT, 'utf8');
  }
  copyStaticAssets(outDir);

  const publicRoutes = [
    {
      ...PAGES.home,
      bodyHtml: renderHomeBody(),
      jsonLd: siteUrl ? [webSiteSchema(siteUrl), softwareApplicationSchema(siteUrl)] : [],
    },
    {
      ...DEMO_CONTENT_EN,
      breadcrumbLabel: DEMO_CONTENT_EN.breadcrumb,
      bodyHtml: renderDemoBody(DEMO_CONTENT_EN),
      extraStyles: ['/assets/demo.css'],
      extraScripts: ['/assets/demo.js'],
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, DEMO_CONTENT_EN.breadcrumb, DEMO_CONTENT_EN.route)]
        : [],
    },
    {
      ...PAGES.orchestration,
      breadcrumbLabel: PAGES.orchestration.breadcrumb,
      bodyHtml: renderOrchestrationBody(),
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, PAGES.orchestration.breadcrumb, PAGES.orchestration.route)]
        : [],
    },
    {
      ...PAGES.collaboration,
      breadcrumbLabel: PAGES.collaboration.breadcrumb,
      bodyHtml: renderCollaborationBody(),
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, PAGES.collaboration.breadcrumb, PAGES.collaboration.route)]
        : [],
    },
    {
      ...PAGES.codexIntegration,
      breadcrumbLabel: PAGES.codexIntegration.breadcrumb,
      bodyHtml: renderIntegrationBody(PAGES.codexIntegration, {
        relatedHref: '/integrations/claude-code/',
        relatedLabel: 'See Claude Code guide',
        docHref: `${SITE_FACTS.docsBaseUrl}/SESSION_RESUME.md`,
        docLabel: 'Read Codex session resume docs',
      }),
      jsonLd: siteUrl
        ? [
            breadcrumbSchema(siteUrl, PAGES.codexIntegration.breadcrumb, PAGES.codexIntegration.route),
          ]
        : [],
    },
    {
      ...PAGES.claudeCodeIntegration,
      breadcrumbLabel: PAGES.claudeCodeIntegration.breadcrumb,
      bodyHtml: renderIntegrationBody(PAGES.claudeCodeIntegration, {
        relatedHref: '/integrations/codex/',
        relatedLabel: 'See Codex CLI guide',
        docHref: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`,
        docLabel: 'Read Agent diagnostics docs',
      }),
      jsonLd: siteUrl
        ? [
            breadcrumbSchema(
              siteUrl,
              PAGES.claudeCodeIntegration.breadcrumb,
              PAGES.claudeCodeIntegration.route,
            ),
          ]
        : [],
    },
    {
      ...PAGES.download,
      breadcrumbLabel: PAGES.download.breadcrumb,
      bodyHtml: renderDownloadBody(),
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, PAGES.download.breadcrumb, PAGES.download.route)]
        : [],
    },
    {
      ...PAGES.docs,
      breadcrumbLabel: PAGES.docs.breadcrumb,
      bodyHtml: renderDocsBody({
        docsPage: PAGES.docs,
        docsHub: DOCS_HUB_EN,
        searchIndexUrl: '/assets/search-index-en.json',
        offlineHref: '/docs/branchloom-docs-offline.html',
      }),
      extraStyles: ['/assets/docs.css'],
      extraScripts: ['/assets/docs-search.js'],
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, PAGES.docs.breadcrumb, PAGES.docs.route)]
        : [],
    },
    {
      ...PAGES.compare,
      breadcrumbLabel: PAGES.compare.breadcrumb,
      bodyHtml: renderCompareBody(),
      jsonLd: siteUrl
        ? [breadcrumbSchema(siteUrl, PAGES.compare.breadcrumb, PAGES.compare.route)]
        : [],
    },
  ];

  // Write per-language local docs search index
  const enSearchIndex = buildDocsSearchIndex({
    docsHub: DOCS_HUB_EN,
    docsPage: PAGES.docs,
    basePrefix: '',
  });
  writeFileSync(
    join(outDir, 'assets', 'search-index-en.json'),
    JSON.stringify(enSearchIndex),
    'utf8',
  );

  for (const page of publicRoutes) {
    const html = renderPage({ ...page, buildContext });
    writeRoute(outDir, page.route, html);
  }

  // Write standalone offline readable HTML copy (excluded from sitemap.xml, noindex)
  mkdirSync(join(outDir, 'docs'), { recursive: true });
  writeFileSync(
    join(outDir, 'docs', 'branchloom-docs-offline.html'),
    buildOfflineDocsHtml(websiteRoot),
    'utf8',
  );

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
        routes: publicRoutes.map((p) => p.route),
        lastmod: SITE_FACTS.verifiedDate,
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
  main();
}
