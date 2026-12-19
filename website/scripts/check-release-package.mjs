import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { computeContentHash, toHashedLogicalPath } from './asset-hash.mjs';
import {
  BASE_PAGE_DEFS,
  getAllOfflineDocsEntries,
  getHreflangAlternates,
  getPublishedLanguages,
  getPublishedRouteEntries,
  localizeRoute,
} from '../src/content/routes-registry.mjs';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'github.com',
  'raw.githubusercontent.com',
  'schema.org',
  'polyformproject.org',
]);

export function parseReleaseCheckArgs(argv) {
  let distDir = join(websiteRoot, 'dist');
  let expectedOrigin = null;
  let seenDist = false;
  let seenOrigin = false;

  for (const arg of argv) {
    if (arg === '') {
      throw new Error('Empty CLI argument is not allowed.');
    }
    if (arg.startsWith('--dist=')) {
      if (seenDist) throw new Error('Duplicate --dist parameter.');
      const val = arg.slice('--dist='.length).trim();
      if (!val) throw new Error('--dist parameter must not be empty.');
      distDir = resolve(websiteRoot, val);
      seenDist = true;
    } else if (arg.startsWith('--expected-origin=')) {
      if (seenOrigin) throw new Error('Duplicate --expected-origin parameter.');
      const val = arg.slice('--expected-origin='.length).trim();
      if (!val) throw new Error('--expected-origin parameter must not be empty.');
      expectedOrigin = val;
      seenOrigin = true;
    } else {
      throw new Error(`Unknown CLI argument "${arg}". Supported flags: --dist=<dir>, --expected-origin=<https://origin>.`);
    }
  }

  return { distDir, expectedOrigin };
}

function walkFiles(dir, prefix = '', out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, rel, out);
    else out.push({ rel, full });
  }
  return out;
}

function collectHttpUrlsFromJson(node, out = []) {
  if (typeof node === 'string') {
    if (/^https?:\/\//i.test(node)) out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectHttpUrlsFromJson(item, out);
    return out;
  }
  if (node && typeof node === 'object') {
    for (const value of Object.values(node)) collectHttpUrlsFromJson(value, out);
  }
  return out;
}

function collectAssetPathsFromJson(node, out = []) {
  if (typeof node === 'string') {
    if (node.startsWith('/assets/')) out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectAssetPathsFromJson(item, out);
    return out;
  }
  if (node && typeof node === 'object') {
    for (const value of Object.values(node)) collectAssetPathsFromJson(value, out);
  }
  return out;
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function resolveExpectedOrigin({ expectedOrigin = null, envSiteUrl = null } = {}) {
  const hasCli = typeof expectedOrigin === 'string' && expectedOrigin.trim() !== '';
  const hasEnv = typeof envSiteUrl === 'string' && envSiteUrl.trim() !== '';

  if (expectedOrigin !== null && !hasCli) {
    throw new Error('Expected origin (--expected-origin) must not be empty.');
  }

  let cliNormalized = null;
  let envNormalized = null;

  if (hasCli) {
    cliNormalized = validateCanonicalSiteUrl(expectedOrigin, 'Release package --expected-origin');
  }
  if (hasEnv) {
    envNormalized = validateCanonicalSiteUrl(envSiteUrl, 'Release package SITE_URL');
  }

  if (cliNormalized && envNormalized && cliNormalized !== envNormalized) {
    throw new Error(
      `Conflicting production origin configuration: --expected-origin="${cliNormalized}" does not match SITE_URL="${envNormalized}".`,
    );
  }

  return cliNormalized || envNormalized || null;
}

function extractCanonicalHrefs(html) {
  const out = [];
  for (const match of html.matchAll(/<link\b([^>]*\brel="canonical"[^>]*)>/gi)) {
    const hrefMatch = match[1].match(/\bhref="([^"]*)"/i);
    if (hrefMatch) out.push(hrefMatch[1]);
  }
  return out;
}

function extractHreflangMap(html) {
  const map = new Map();
  const duplicates = [];
  for (const match of html.matchAll(/<link\b([^>]*\brel="alternate"[^>]*)>/gi)) {
    const attrs = match[1];
    const langMatch = attrs.match(/\bhreflang="([^"]*)"/i);
    const hrefMatch = attrs.match(/\bhref="([^"]*)"/i);
    if (!langMatch || !hrefMatch) continue;
    const key = langMatch[1];
    if (map.has(key)) duplicates.push(key);
    map.set(key, hrefMatch[1]);
  }
  return { map, duplicates };
}

function extractMetaContent(html, attrName, attrValue) {
  const re = new RegExp(`<meta\\b[^>]*\\b${attrName}="${attrValue}"[^>]*>`, 'gi');
  const results = [];
  for (const match of html.matchAll(re)) {
    const contentMatch = match[0].match(/\bcontent="([^"]*)"/i);
    if (contentMatch) results.push(contentMatch[1]);
  }
  return results;
}

function routeToHtmlFile(distDir, routePath) {
  const rel = routePath.replace(/^\/+/, '').replace(/\/+$/, '');
  return rel ? join(distDir, rel, 'index.html') : join(distDir, 'index.html');
}

function assetPathToDisk(distDir, webPath) {
  const clean = webPath.replace(/^\/+/, '').split(/[?#]/)[0];
  return join(distDir, ...clean.split('/'));
}

/**
 * Binary/format validation for static web assets.
 * Returns { ok, width?, height?, error? }.
 */
function inspectStaticAssetFile(diskPath) {
  if (!existsSync(diskPath) || !statSync(diskPath).isFile()) {
    return { ok: false, error: 'file does not exist' };
  }
  const buf = readFileSync(diskPath);
  if (buf.length === 0) {
    return { ok: false, error: 'file is empty (0 bytes)' };
  }
  const ext = extname(diskPath).toLowerCase();

  if (ext === '.png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig) || buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
      return { ok: false, error: 'invalid PNG signature or IHDR header' };
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (!width || !height || width * height > 16_777_216) {
      return { ok: false, error: `invalid PNG dimensions (${width}x${height})` };
    }
    try {
      const decoded = PNG.sync.read(buf, { checkCRC: true });
      if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) {
        return { ok: false, error: 'incomplete PNG pixel data' };
      }
    } catch (err) {
      return { ok: false, error: `PNG decode failed: ${err.message}` };
    }
    return { ok: true, width, height };
  }

  if (ext === '.webp') {
    if (
      buf.length < 16 ||
      buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buf.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return { ok: false, error: 'invalid WebP RIFF/WEBP header' };
    }
    return { ok: true };
  }

  if (ext === '.gif') {
    const hdr = buf.subarray(0, 6).toString('ascii');
    if (buf.length < 13 || (hdr !== 'GIF87a' && hdr !== 'GIF89a')) {
      return { ok: false, error: 'invalid GIF87a/GIF89a header' };
    }
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width <= 0 || height <= 0) {
      return { ok: false, error: `invalid GIF dimensions (${width}x${height})` };
    }
    return { ok: true, width, height };
  }

  if (ext === '.svg') {
    const text = buf.toString('utf8');
    if (!/<svg[\s>]/i.test(text) || !/<\/svg>/i.test(text)) {
      return { ok: false, error: 'invalid SVG markup' };
    }
    return { ok: true };
  }

  if (ext === '.ico') {
    if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1 || buf.readUInt16LE(4) < 1) {
      return { ok: false, error: 'invalid ICO header' };
    }
    return { ok: true };
  }

  if (ext === '.woff2') {
    if (buf.length < 12 || buf.subarray(0, 4).toString('ascii') !== 'wOF2') {
      return { ok: false, error: 'invalid WOFF2 header' };
    }
    return { ok: true };
  }

  if (ext === '.json') {
    try {
      JSON.parse(buf.toString('utf8'));
    } catch (err) {
      return { ok: false, error: `invalid JSON (${err.message})` };
    }
    return { ok: true };
  }

  return { ok: true };
}

function htmlContainsId(html, idValue) {
  const escaped = idValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\bid="${escaped}"`, 'i').test(html);
}

export function verifyReleasePackage(distDir, options = {}) {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  let confirmedExpectedOrigin = null;
  try {
    confirmedExpectedOrigin = resolveExpectedOrigin({
      expectedOrigin: options.expectedOrigin ?? null,
      envSiteUrl: options.envSiteUrl ?? null,
    });
  } catch (err) {
    return {
      ok: false,
      origin: null,
      expectedOrigin: null,
      originConfirmed: false,
      routeCount: 0,
      errors: [err.message],
    };
  }

  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new Error(`Release package directory does not exist: ${distDir}`);
  }

  // 1. Refuse leftover temporary build markers
  if (existsSync(join(distDir, '.branchloom-temp-build-marker'))) {
    fail('Temp build marker (.branchloom-temp-build-marker) must not exist in a release package.');
  }

  const publishedLangs = getPublishedLanguages();
  const nonEnPrefixes = publishedLangs.filter((l) => l.prefix).map((l) => `${l.prefix}/`);
  const routeEntries = getPublishedRouteEntries();
  const expectedRoutes = routeEntries.map((e) => e.route);
  const expectedRouteSet = new Set(expectedRoutes);

  // Cache inspected assets and parsed CSS files so large dists stay fast
  const assetCache = new Map();
  const cssAudited = new Set();
  const htmlCache = new Map();

  const readCachedHtml = (diskPath) => {
    if (!htmlCache.has(diskPath)) {
      htmlCache.set(diskPath, existsSync(diskPath) ? readFileSync(diskPath, 'utf8') : null);
    }
    return htmlCache.get(diskPath);
  };

  const verifyAsset = (webPath, context) => {
    const diskPath = assetPathToDisk(distDir, webPath);
    let result = assetCache.get(diskPath);
    if (!result) {
      result = inspectStaticAssetFile(diskPath);
      assetCache.set(diskPath, result);
    }
    if (!result.ok) {
      fail(`${context}: asset "${webPath}" failed verification (${result.error}).`);
      return result;
    }

    // Recursively audit url(...) references inside CSS files (fonts, background images, etc.)
    if (extname(diskPath).toLowerCase() === '.css' && !cssAudited.has(diskPath)) {
      cssAudited.add(diskPath);
      const cssText = readFileSync(diskPath, 'utf8');
      for (const m of cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
        const rawRef = m[2].trim();
        if (!rawRef || rawRef.startsWith('data:') || rawRef.startsWith('#')) continue;
        if (/^https?:\/\//i.test(rawRef)) {
          fail(`CSS "${webPath}" references external URL "${rawRef}" (expected self-hosted local asset).`);
          continue;
        }
        const resolvedWebPath = rawRef.startsWith('/')
          ? rawRef.split(/[?#]/)[0]
          : `/${join(dirname(webPath.replace(/^\/+/, '')), rawRef.split(/[?#]/)[0]).replace(/\\/g, '/')}`;
        verifyAsset(resolvedWebPath, `CSS url() in ${webPath}`);
      }
    }

    return result;
  };

  // 2. sitemap.xml — strict completeness, uniqueness, trailing slash, no query/hash, file & canonical match
  const sitemapPath = join(distDir, 'sitemap.xml');
  let discoveredOrigin = null;
  const seenSitemapLocs = new Set();

  if (!existsSync(sitemapPath)) {
    fail('Missing sitemap.xml (production build required).');
  } else {
    const sitemap = readFileSync(sitemapPath, 'utf8');
    const rawLocs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/gi)].map((m) => m[1].trim());
    if (rawLocs.length === 0) {
      fail('sitemap.xml contains no <loc> URLs.');
    }

    const sitemapOrigins = new Set();
    for (const loc of rawLocs) {
      if (loc.includes('404.html') || /branchloom-docs-offline/i.test(loc)) {
        fail(`sitemap.xml must exclude 404.html and offline docs exports ("${loc}").`);
      }
      if (loc.includes('?') || loc.includes('#')) {
        fail(`sitemap.xml URL must not contain query string or fragment: "${loc}".`);
      }
      if (seenSitemapLocs.has(loc)) {
        fail(`Duplicate URL in sitemap.xml: "${loc}".`);
      }
      seenSitemapLocs.add(loc);

      let parsed;
      try {
        parsed = new URL(loc);
        validateCanonicalSiteUrl(parsed.origin, 'Release package sitemap');
      } catch (err) {
        fail(`Invalid URL in sitemap.xml ("${loc}"): ${err.message}`);
        continue;
      }

      if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
        fail(`sitemap.xml URL must use clean HTTPS origin without credentials or port: "${loc}".`);
      }
      if (parsed.search !== '' || parsed.hash !== '') {
        fail(`sitemap.xml URL must not contain query or fragment: "${loc}".`);
      }
      if (!parsed.pathname.endsWith('/')) {
        fail(`sitemap.xml URL missing canonical trailing slash: "${loc}".`);
      }
      if (`${parsed.origin}${parsed.pathname}` !== loc) {
        fail(`sitemap.xml URL is not normalized cleanly: "${loc}".`);
      }

      sitemapOrigins.add(parsed.origin);

      if (confirmedExpectedOrigin && parsed.origin !== confirmedExpectedOrigin) {
        fail(
          `sitemap.xml URL origin mismatch: found "${parsed.origin}" in "${loc}", expected "${confirmedExpectedOrigin}".`,
        );
      }

      if (!expectedRouteSet.has(parsed.pathname)) {
        fail(`Unexpected or invalid route path in sitemap.xml: "${parsed.pathname}" ("${loc}").`);
      }

      const diskHtmlPath = routeToHtmlFile(distDir, parsed.pathname);
      const docHtml = readCachedHtml(diskHtmlPath);
      if (docHtml === null) {
        fail(`sitemap.xml URL "${loc}" does not map to an existing HTML document (${diskHtmlPath}).`);
      } else {
        const canonicals = extractCanonicalHrefs(docHtml);
        if (canonicals.length !== 1 || canonicals[0] !== loc) {
          fail(
            `sitemap.xml URL "${loc}" does not match HTML canonical (${canonicals.join(', ') || 'missing'}).`,
          );
        }
      }
    }

    if (sitemapOrigins.size !== 1) {
      fail(`sitemap.xml must use exactly one canonical HTTPS origin (got ${[...sitemapOrigins].join(', ') || 'none'}).`);
    } else {
      discoveredOrigin = [...sitemapOrigins][0];
    }

    const originForSetCheck = confirmedExpectedOrigin || discoveredOrigin;
    if (originForSetCheck) {
      const expectedUrlSet = new Set(expectedRoutes.map((r) => `${originForSetCheck}${r}`));
      for (const expectedUrl of expectedUrlSet) {
        if (!seenSitemapLocs.has(expectedUrl)) {
          fail(`Missing expected URL in sitemap.xml: "${expectedUrl}".`);
        }
      }
      for (const actualUrl of seenSitemapLocs) {
        if (!expectedUrlSet.has(actualUrl)) {
          fail(`Extra unexpected URL in sitemap.xml: "${actualUrl}".`);
        }
      }
    }
  }

  const targetOrigin = confirmedExpectedOrigin || discoveredOrigin;
  if (confirmedExpectedOrigin && discoveredOrigin && confirmedExpectedOrigin !== discoveredOrigin) {
    fail(
      `Release package origin mismatch: built sitemap origin is "${discoveredOrigin}", expected "${confirmedExpectedOrigin}".`,
    );
  }

  // 3. robots.txt checks (including exact Sitemap origin match)
  const robotsPath = join(distDir, 'robots.txt');
  if (!existsSync(robotsPath)) {
    fail('Missing robots.txt');
  } else {
    const robots = readFileSync(robotsPath, 'utf8');
    if (/User-agent:\s*\*\s*\r?\nDisallow:\s*\/\s*$/m.test(robots)) {
      fail('robots.txt globally disallows indexing (looks like a preview build).');
    }
    const groups = robots.replace(/#.*$/gm, '').split(/(?=^User-agent:)/im).map((group) => group.trim());
    for (const agent of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'GPTBot', '*']) {
      const expected = agent === 'GPTBot' && !options.allowGptBot ? 'Disallow: /' : 'Allow: /';
      const matching = groups.filter((group) => group.split('\n')[0].trim().toLowerCase() === `user-agent: ${agent.toLowerCase()}`);
      const rules = matching.flatMap((group) => group.split('\n').map((line) => line.trim()).filter((line) => /^(?:dis)?allow:/i.test(line)));
      if (matching.length !== 1 || rules.length !== 1 || rules[0] !== expected) {
        fail(`robots.txt must declare a single ${expected} rule for ${agent}.`);
      }
    }
    const sitemapLines = [...robots.matchAll(/^Sitemap:\s*(.+)$/gim)].map((m) => m[1].trim());
    if (sitemapLines.length !== 1) {
      fail(`robots.txt must contain exactly one Sitemap directive (found ${sitemapLines.length}).`);
    } else if (targetOrigin && sitemapLines[0] !== `${targetOrigin}/sitemap.xml`) {
      fail(`robots.txt Sitemap mismatch: found "${sitemapLines[0]}", expected "${targetOrigin}/sitemap.xml".`);
    } else if (!/^https:\/\//i.test(sitemapLines[0])) {
      fail(`robots.txt Sitemap must use https:// (found "${sitemapLines[0]}").`);
    }
  }

  // 4. Required non-HTML artifacts & llms.txt origin check
  const llmsPath = join(distDir, 'llms.txt');
  if (!existsSync(llmsPath)) {
    fail('Missing llms.txt');
  } else if (targetOrigin) {
    const llmsTxt = readFileSync(llmsPath, 'utf8');
    for (const def of BASE_PAGE_DEFS) {
      const expectedRouteUrl = `${targetOrigin}${def.path}`;
      if (!llmsTxt.includes(expectedRouteUrl)) {
        fail(`llms.txt missing expected canonical route URL "${expectedRouteUrl}".`);
      }
    }
    const llmsUrls = [...llmsTxt.matchAll(/https?:\/\/[^\s)>\]]+/gi)].map((m) => m[0].replace(/[.,;:]+$/, ''));
    for (const u of llmsUrls) {
      if (isAllowedExternalUrl(u)) continue;
      try {
        const parsed = new URL(u);
        if (parsed.origin !== targetOrigin) {
          fail(`llms.txt contains mismatched origin URL "${u}" (expected "${targetOrigin}").`);
        }
      } catch {
        fail(`llms.txt contains malformed URL "${u}".`);
      }
    }
  }

  if (!existsSync(join(distDir, 'assets', 'fonts', 'OFL-1.1.txt'))) {
    fail('Missing SIL OFL 1.1 font license (assets/fonts/OFL-1.1.txt)');
  }

  const fallbackIcon = join(distDir, 'favicon.ico');
  const siteIcon = join(distDir, 'assets', 'favicon.ico');
  if (!existsSync(fallbackIcon) || !existsSync(siteIcon) ||
      !readFileSync(fallbackIcon).equals(readFileSync(siteIcon))) {
    fail('The root favicon.ico must match the packaged site icon.');
  }

  // 5. Public route HTML, OG/Twitter images, JSON-LD assets, CSS/JS/media/favicon/JSON-config verification
  const referencedSearchIndexes = new Map();

  for (const entry of routeEntries) {
    const { route, basePath, lang } = entry;
    const htmlPath = routeToHtmlFile(distDir, route);
    const html = readCachedHtml(htmlPath);
    if (html === null) {
      fail(`Missing built HTML for route ${route}`);
      continue;
    }
    if (html.includes('content="noindex')) {
      fail(`Public route ${route} accidentally contains noindex.`);
    }
    if (html.includes('class="preview-banner"')) {
      fail(`Public route ${route} accidentally contains preview banner.`);
    }

    if (targetOrigin) {
      const expectedCanonical = `${targetOrigin}${route}`;
      const canonicals = extractCanonicalHrefs(html);
      if (canonicals.length !== 1 || canonicals[0] !== expectedCanonical) {
        fail(
          `Public route ${route} canonical mismatch: expected "${expectedCanonical}", got "${canonicals.join(', ') || 'missing'}".`,
        );
      }

      // Reciprocal hreflang + x-default check
      const expectedAlts = getHreflangAlternates(basePath);
      const { map: actualHreflangs, duplicates: dupHreflangs } = extractHreflangMap(html);
      if (dupHreflangs.length > 0) {
        fail(`Public route ${route} has duplicate hreflang entries: ${dupHreflangs.join(', ')}.`);
      }
      if (actualHreflangs.size !== expectedAlts.length) {
        fail(
          `Public route ${route} has ${actualHreflangs.size} hreflang links, expected ${expectedAlts.length}.`,
        );
      }
      for (const alt of expectedAlts) {
        const expectedHref = `${targetOrigin}${alt.route}`;
        const actualHref = actualHreflangs.get(alt.hreflang);
        if (actualHref !== expectedHref) {
          fail(
            `Public route ${route} hreflang="${alt.hreflang}" mismatch: expected "${expectedHref}", got "${actualHref || 'missing'}".`,
          );
        }
      }

      // Open Graph & Twitter social preview URLs + actual local image file & dimension verification
      const ogUrls = extractMetaContent(html, 'property', 'og:url');
      if (ogUrls.length !== 1 || ogUrls[0] !== expectedCanonical) {
        fail(`Public route ${route} og:url mismatch: expected "${expectedCanonical}", got "${ogUrls.join(', ') || 'missing'}".`);
      }
      const expectedOgImage = `${targetOrigin}/assets/og-image.png`;
      const ogImages = extractMetaContent(html, 'property', 'og:image');
      if (ogImages.length !== 1 || ogImages[0] !== expectedOgImage) {
        fail(`Public route ${route} og:image mismatch: expected "${expectedOgImage}", got "${ogImages.join(', ') || 'missing'}".`);
      } else {
        const ogPath = new URL(ogImages[0]).pathname;
        const imgCheck = verifyAsset(ogPath, `og:image on ${route}`);
        const metaW = Number(extractMetaContent(html, 'property', 'og:image:width')[0] || 0);
        const metaH = Number(extractMetaContent(html, 'property', 'og:image:height')[0] || 0);
        if (imgCheck.ok && metaW > 0 && metaH > 0 && imgCheck.width && imgCheck.height) {
          if (imgCheck.width !== metaW || imgCheck.height !== metaH) {
            fail(
              `og:image "${ogPath}" dimensions (${imgCheck.width}x${imgCheck.height}) do not match og:image:width/height (${metaW}x${metaH}) on ${route}.`,
            );
          }
        }
      }

      const twitterImages = extractMetaContent(html, 'name', 'twitter:image');
      if (twitterImages.length !== 1 || twitterImages[0] !== expectedOgImage) {
        fail(
          `Public route ${route} twitter:image mismatch: expected "${expectedOgImage}", got "${twitterImages.join(', ') || 'missing'}".`,
        );
      } else {
        const twPath = new URL(twitterImages[0]).pathname;
        verifyAsset(twPath, `twitter:image on ${route}`);
      }

      // JSON-LD internal absolute URL + own asset file verification
      const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
      if (ldMatches.length === 0) {
        fail(`Public route ${route} missing JSON-LD structured data.`);
      }
      for (const ldMatch of ldMatches) {
        let parsedLd;
        try {
          parsedLd = JSON.parse(ldMatch[1]);
        } catch (err) {
          fail(`Public route ${route} contains invalid JSON-LD: ${err.message}`);
          continue;
        }
        const ldUrls = collectHttpUrlsFromJson(parsedLd);
        for (const u of ldUrls) {
          if (isAllowedExternalUrl(u)) continue;
          try {
            const parsedUrl = new URL(u);
            if (parsedUrl.origin !== targetOrigin) {
              fail(`Public route ${route} JSON-LD contains mismatched origin URL "${u}" (expected "${targetOrigin}").`);
            } else if (parsedUrl.pathname.startsWith('/assets/')) {
              verifyAsset(parsedUrl.pathname, `JSON-LD asset URL on ${route}`);
            }
          } catch {
            fail(`Public route ${route} JSON-LD contains malformed URL "${u}".`);
          }
        }
      }
    }

    // Verify ALL direct & indirectly referenced local assets & links (including data-animated, data-still, data-still-webp, favicons, preloads, CSS/JS)
    const refAttrRe = /\b(?:href|src|srcset|data-animated|data-still|data-still-webp)="(\/[^"#?]*)(?:[#?][^"]*)?"/gi;
    for (const match of html.matchAll(refAttrRe)) {
      const ref = match[1];
      if (ref === '/') continue;
      if (ref.startsWith('/assets/')) {
        verifyAsset(ref, `Referenced asset on ${route}`);
      } else {
        const clean = ref.replace(/^\/+/, '');
        if (!existsSync(join(distDir, clean)) && !existsSync(join(distDir, clean, 'index.html'))) {
          fail(`Broken local reference on ${route}: ${ref}`);
        }
      }
    }

    // Verify embedded JSON configurations (<script type="application/json">) and any local assets/routes they reference
    for (const jsonBlock of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi)) {
      const idMatch = jsonBlock[0].match(/\bid="([^"]+)"/i);
      const blockId = idMatch ? idMatch[1] : 'inline-json';
      let parsedCfg;
      try {
        parsedCfg = JSON.parse(jsonBlock[1]);
      } catch (err) {
        fail(`Invalid embedded JSON config (#${blockId}) on ${route}: ${err.message}`);
        continue;
      }

      for (const assetRef of collectAssetPathsFromJson(parsedCfg)) {
        verifyAsset(assetRef, `JSON config #${blockId} on ${route}`);
      }

      if (blockId === 'docs-search-config') {
        if (typeof parsedCfg.indexUrl !== 'string' || !parsedCfg.indexUrl.startsWith('/assets/')) {
          fail(`Docs route ${route} missing valid indexUrl in #docs-search-config.`);
        } else {
          referencedSearchIndexes.set(lang, { docsRoute: route, indexUrl: parsedCfg.indexUrl });
        }
      }

      if (blockId === 'demo-config' && parsedCfg.links) {
        for (const [linkKey, href] of Object.entries(parsedCfg.links)) {
          if (typeof href === 'string' && href.startsWith('/')) {
            if (!existsSync(routeToHtmlFile(distDir, href))) {
              fail(`Demo config links.${linkKey} on ${route} points to missing route "${href}".`);
            }
          }
        }
      }
    }
  }

  // 5b. Complete verification of ALL 8 localized search indexes (hash match, valid JSON, non-empty, language & anchor integrity)
  const assetsDir = join(distDir, 'assets');
  const assetsListing = existsSync(assetsDir) ? readdirSync(assetsDir) : [];

  for (const langDef of publishedLangs) {
    const docsRoute = localizeRoute(langDef, '/docs/');
    const ref = referencedSearchIndexes.get(langDef.code);
    const expectedNameRe = new RegExp(`^search-index-${langDef.code}\\.[0-9a-f]{8}\\.json$`);
    const diskMatches = assetsListing.filter((f) => expectedNameRe.test(f));

    if (!ref) {
      fail(`Missing #docs-search-config indexUrl reference on ${docsRoute} for language "${langDef.code}".`);
      continue;
    }

    const expectedFilename = ref.indexUrl.replace(/^\/assets\//, '');
    if (!expectedNameRe.test(expectedFilename)) {
      fail(`Search index reference "${ref.indexUrl}" on ${docsRoute} does not match expected hashed pattern for "${langDef.code}".`);
      continue;
    }
    if (diskMatches.length !== 1 || diskMatches[0] !== expectedFilename) {
      fail(
        `Search index file mismatch for "${langDef.code}": HTML references "${expectedFilename}", disk has [${diskMatches.join(', ') || 'none'}].`,
      );
      continue;
    }

    const idxDiskPath = assetPathToDisk(distDir, ref.indexUrl);
    let parsedIdx;
    try {
      const bytes = readFileSync(idxDiskPath);
      const actualPath = toHashedLogicalPath(`/assets/search-index-${langDef.code}.json`, computeContentHash(bytes));
      if (actualPath !== ref.indexUrl) {
        fail(`Search index content hash mismatch for "${ref.indexUrl}": expected "${actualPath}".`);
      }
      parsedIdx = JSON.parse(bytes.toString('utf8'));
    } catch (err) {
      fail(`Corrupted search index JSON "${ref.indexUrl}": ${err.message}`);
      continue;
    }

    if (!Array.isArray(parsedIdx) || parsedIdx.length === 0) {
      fail(`Search index "${ref.indexUrl}" must be a non-empty JSON array.`);
      continue;
    }

    for (let i = 0; i < parsedIdx.length; i += 1) {
      const item = parsedIdx[i];
      if (!item || typeof item !== 'object' || typeof item.href !== 'string' || !item.href.trim() || !item.title) {
        fail(`Invalid search index entry #${i} in "${ref.indexUrl}".`);
        continue;
      }
      if (item.external) {
        try {
          const extUrl = new URL(item.href);
          if (extUrl.protocol !== 'https:') {
            fail(`Search index "${ref.indexUrl}" external entry #${i} must use https:// ("${item.href}").`);
          }
        } catch {
          fail(`Search index "${ref.indexUrl}" external entry #${i} has malformed URL "${item.href}".`);
        }
        continue;
      }

      // Internal target route + anchor verification + language-prefix consistency
      const [rawTargetPath, anchor] = item.href.split('#');
      const targetRoute = rawTargetPath || docsRoute;

      if (langDef.prefix) {
        if (!targetRoute.startsWith(`${langDef.prefix}/`)) {
          fail(
            `Search index "${ref.indexUrl}" entry #${i} ("${item.href}") does not match language prefix "${langDef.prefix}/".`,
          );
          continue;
        }
      } else {
        if (nonEnPrefixes.some((p) => targetRoute.startsWith(p))) {
          fail(
            `English search index "${ref.indexUrl}" entry #${i} ("${item.href}") unexpectedly points to non-English route.`,
          );
          continue;
        }
      }

      const targetHtmlPath = routeToHtmlFile(distDir, targetRoute);
      const targetHtml = readCachedHtml(targetHtmlPath);
      if (targetHtml === null) {
        fail(`Search index "${ref.indexUrl}" entry #${i} points to non-existent target page "${targetRoute}".`);
        continue;
      }

      if (anchor && !htmlContainsId(targetHtml, anchor)) {
        fail(
          `Search index "${ref.indexUrl}" entry #${i} points to missing anchor "#${anchor}" on target page "${targetRoute}".`,
        );
      }
    }
  }

  // 6. 404.html and ALL localized offline docs exports must exist and stay noindex
  const notFoundPath = join(distDir, '404.html');
  const notFoundHtml = readCachedHtml(notFoundPath);
  if (notFoundHtml === null) {
    fail('Missing 404.html');
  } else {
    if (!notFoundHtml.includes('content="noindex, nofollow"')) {
      fail('404.html must carry noindex, nofollow.');
    }
    for (const match of notFoundHtml.matchAll(/\b(?:href|src)="(\/assets\/[^"#?]*)(?:[#?][^"]*)?"/gi)) {
      verifyAsset(match[1], '404.html');
    }
  }

  for (const offlineEntry of getAllOfflineDocsEntries()) {
    const offlinePath = join(distDir, ...offlineEntry.route.replace(/^\/+/, '').split('/'));
    if (!existsSync(offlinePath)) {
      fail(`Missing localized offline docs export ${offlineEntry.route}`);
      continue;
    }
    const offlineHtml = readFileSync(offlinePath, 'utf8');
    if (!offlineHtml.includes('content="noindex, nofollow"')) {
      fail(`${offlineEntry.route} must carry noindex, nofollow.`);
    }
    if (!offlineHtml.includes(`<html lang="${offlineEntry.htmlLang}">`)) {
      fail(`${offlineEntry.route} missing expected <html lang="${offlineEntry.htmlLang}">.`);
    }
    if (/src="https?:\/\//i.test(offlineHtml) || /src="\/assets\//i.test(offlineHtml)) {
      fail(`${offlineEntry.route} must be fully self-contained without external or /assets/ src dependencies.`);
    }
  }

  const noticePath = join(distDir, 'legal.html');
  if (existsSync(noticePath) || options.noticeFile) {
    const notice = existsSync(noticePath) ? readFileSync(noticePath, 'utf8') : '';
    if (!notice.includes('<meta name="robots" content="noindex, follow">') || /<script\b|\{\{styles\}\}/i.test(notice)) {
      fail('Missing or invalid static noindex legal notice.');
    }
    if (options.noticeFile) {
      const style = assetsListing.find((f) => /^styles\.[a-f0-9]{8}\.css$/.test(f));
      const approved = readFileSync(options.noticeFile, 'utf8').replaceAll('{{styles}}', `/assets/${style}`);
      if (!style || approved !== notice) fail('Legal notice does not match the approved file and current stylesheet.');
    }
    for (const { route } of routeEntries) {
      const path = join(distDir, route, 'index.html');
      if (existsSync(path) && !readFileSync(path, 'utf8').includes('href="/legal.html"')) {
        fail(`Missing legal notice link on ${route}.`);
      }
    }
  }

  // 7. Privacy & leakage sweep across all text files in dist
  const textExt = /\.(?:html|css|js|xml|txt|json|svg)$/i;
  const leakPatterns = [
    [/[A-Z]:[\\/]Users[\\/][^\\/\s"']+/i, 'local Windows user path'],
    [/\/home\/[a-z0-9._-]+\//i, 'local Linux user path'],
    [/branchloom-private-planning/i, 'private planning repo name'],
    [/\bnetcup\b/i, 'internal hosting provider name'],
  ];
  for (const { rel, full } of walkFiles(distDir)) {
    if (!textExt.test(rel)) continue;
    const text = readFileSync(full, 'utf8');
    // Only the declared company name in a byte-verified disclosure is intentional.
    const content = full === noticePath && options.noticeFile
      ? text.replace(/<strong>[\p{L} .-]+ GmbH<\/strong>/u, '')
      : text;
    for (const [re, label] of leakPatterns) {
      if (re.test(content)) {
        fail(`Privacy/leakage match (${label}) in ${rel}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    origin: targetOrigin,
    expectedOrigin: confirmedExpectedOrigin,
    originConfirmed: Boolean(confirmedExpectedOrigin),
    routeCount: expectedRoutes.length,
    verifiedSearchIndexes: referencedSearchIndexes.size,
    verifiedAssets: assetCache.size,
    errors,
  };
}

function main() {
  let args;
  try {
    args = parseReleaseCheckArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Release package check argument error: ${err.message}`);
    process.exit(1);
  }

  const result = verifyReleasePackage(args.distDir, {
    allowGptBot: process.env.ALLOW_GPTBOT === 'true',
    noticeFile: process.env.SITE_NOTICE_FILE,
    expectedOrigin: args.expectedOrigin,
    envSiteUrl: process.env.SITE_URL ?? null,
  });

  if (!result.ok) {
    console.error(`Release package verification FAILED (${result.errors.length} issue(s)):`);
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  if (result.originConfirmed) {
    console.log(
      `Release package verification PASSED: ${args.distDir} (${result.routeCount} indexed routes, ${result.verifiedSearchIndexes} search indexes, ${result.verifiedAssets} verified assets, confirmed target origin ${result.origin}, 0 defects).`,
    );
  } else {
    console.log(
      `Release package structure verification PASSED (UNCONFIRMED TARGET DOMAIN): ${args.distDir} (${result.routeCount} indexed routes, ${result.verifiedSearchIndexes} search indexes, ${result.verifiedAssets} verified assets, built origin ${result.origin}, 0 structural defects).`,
    );
    console.log(
      'NOTE: No expected production domain was confirmed. Before final deployment, run with SITE_URL=https://<confirmed-domain> or --expected-origin=https://<confirmed-domain>.',
    );
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
