import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const defaultBaselinePath = join(websiteRoot, '.indexnow-baseline.json');
const SHA256_RE = /^[0-9a-f]{64}$/;

export function parseIndexNowArgs(argv) {
  let distDir = join(websiteRoot, 'dist');
  let baselinePath = defaultBaselinePath;
  let seenDryRun = false;
  let seenSubmit = false;
  let seenDist = false;
  let seenBaseline = false;
  let resetBaseline = false;

  for (const arg of argv) {
    if (typeof arg !== 'string' || arg.trim() === '') {
      throw new Error('IndexNow blocked: empty CLI argument is not allowed.');
    }
    if (arg === '--dry-run') {
      if (seenDryRun) throw new Error('IndexNow blocked: duplicate --dry-run flag.');
      seenDryRun = true;
    } else if (arg === '--submit') {
      if (seenSubmit) throw new Error('IndexNow blocked: duplicate --submit flag.');
      seenSubmit = true;
    } else if (arg === '--reset-baseline') {
      if (resetBaseline) throw new Error('IndexNow blocked: duplicate --reset-baseline flag.');
      resetBaseline = true;
    } else if (arg.startsWith('--dist=')) {
      if (seenDist) throw new Error('IndexNow blocked: duplicate --dist parameter.');
      const val = arg.slice('--dist='.length).trim();
      if (!val) throw new Error('IndexNow blocked: --dist parameter must not be empty.');
      distDir = resolve(websiteRoot, val);
      seenDist = true;
    } else if (arg.startsWith('--baseline=')) {
      if (seenBaseline) throw new Error('IndexNow blocked: duplicate --baseline parameter.');
      const val = arg.slice('--baseline='.length).trim();
      if (!val) throw new Error('IndexNow blocked: --baseline parameter must not be empty.');
      baselinePath = resolve(websiteRoot, val);
      seenBaseline = true;
    } else {
      throw new Error(
        `IndexNow blocked: unknown CLI argument "${arg}". Allowed flags: --dry-run, --submit, --dist=<dir>, --baseline=<file>, --reset-baseline.`,
      );
    }
  }

  if (seenDryRun && seenSubmit) {
    throw new Error(
      'IndexNow blocked: conflicting flags --dry-run and --submit cannot be used together. Choose exactly one mode.',
    );
  }

  return {
    distDir,
    baselinePath,
    submit: seenSubmit,
    dryRun: !seenSubmit,
    resetBaseline,
  };
}

function validateStrictPublicPageUrl(raw, contextLabel = 'IndexNow') {
  if (typeof raw !== 'string' || !raw.trim() || /[\s\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error(`${contextLabel} blocked: invalid URL "${raw}".`);
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${contextLabel} blocked: malformed URL "${raw}".`);
  }
  const canonicalOrigin = validateCanonicalSiteUrl(parsed.origin, contextLabel);
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
    throw new Error(`${contextLabel} blocked: URL "${raw}" must not contain credentials or non-standard port.`);
  }
  if (parsed.search !== '' || parsed.hash !== '' || raw.includes('?') || raw.includes('#')) {
    throw new Error(`${contextLabel} blocked: URL "${raw}" must not contain query strings or fragments.`);
  }
  if (`${canonicalOrigin}${parsed.pathname}` !== raw) {
    throw new Error(`${contextLabel} blocked: URL "${raw}" is not canonically normalized.`);
  }
  return { parsed, origin: canonicalOrigin, host: parsed.hostname.toLowerCase() };
}

/**
 * Computes a stable SHA-256 content hash for a published URL by reading its rendered HTML
 * from distDir and stripping volatile metadata while retaining prose, structure,
 * canonical/hreflang tags, and hashed asset links.
 */
export function computeStablePageHash(distDir, urlString) {
  const { parsed } = validateStrictPublicPageUrl(urlString, 'IndexNow');
  const rel = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  const htmlPath = rel ? join(distDir, rel, 'index.html') : join(distDir, 'index.html');
  if (!existsSync(htmlPath)) {
    throw new Error(`IndexNow blocked: sitemap URL "${urlString}" missing rendered file "${htmlPath}".`);
  }
  const rawHtml = readFileSync(htmlPath, 'utf8');
  const normalized = rawHtml
    .replace(/\r\n/g, '\n')
    .replace(/\sdata-build-timestamp="[^"]*"/gi, '');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function readSitemapEntries(distDir) {
  const sitemapPath = join(distDir, 'sitemap.xml');
  if (!existsSync(sitemapPath)) {
    throw new Error(
      `IndexNow blocked: missing ${sitemapPath}. Only production builds generate sitemap.xml.`,
    );
  }
  const xml = readFileSync(sitemapPath, 'utf8');
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
  if (!urls.length) {
    throw new Error('IndexNow blocked: sitemap.xml contains no URLs.');
  }
  const origins = new Set();
  const seen = new Set();
  const currentHashes = {};
  for (const u of urls) {
    if (seen.has(u)) {
      throw new Error(`IndexNow blocked: duplicate URL "${u}" in sitemap.xml.`);
    }
    seen.add(u);
    const { origin } = validateStrictPublicPageUrl(u, 'IndexNow sitemap');
    origins.add(origin);
    currentHashes[u] = computeStablePageHash(distDir, u);
  }
  if (origins.size !== 1) {
    throw new Error(
      `IndexNow blocked: sitemap URLs must share a single canonical origin (got ${[...origins].join(', ')}).`,
    );
  }
  const origin = [...origins][0];
  const host = new URL(origin).hostname.toLowerCase();
  return { origin, host, urlList: urls, currentHashes };
}

export function readAndValidateBaseline(baselinePath, expectedOrigin) {
  if (!existsSync(baselinePath)) return null;

  const expectedHost = new URL(expectedOrigin).hostname.toLowerCase();
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch (err) {
    throw new Error(`IndexNow blocked: corrupted baseline JSON at "${baselinePath}": ${err.message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`IndexNow blocked: invalid baseline root structure at "${baselinePath}".`);
  }

  if (typeof parsed.host !== 'string' || !parsed.host.trim()) {
    throw new Error(`IndexNow blocked: baseline at "${baselinePath}" is missing a valid "host" field.`);
  }
  const baselineHost = parsed.host.trim().toLowerCase();
  const derivedBaselineOrigin = validateCanonicalSiteUrl(`https://${baselineHost}`, 'IndexNow baseline host');

  if (parsed.origin !== undefined) {
    if (typeof parsed.origin !== 'string' || !parsed.origin.trim()) {
      throw new Error(`IndexNow blocked: baseline at "${baselinePath}" has an invalid "origin" field.`);
    }
    const validatedOrigin = validateCanonicalSiteUrl(parsed.origin, 'IndexNow baseline origin');
    if (validatedOrigin !== derivedBaselineOrigin) {
      throw new Error(
        `IndexNow blocked: baseline origin "${validatedOrigin}" contradicts baseline host "${baselineHost}".`,
      );
    }
    if (validatedOrigin !== expectedOrigin) {
      throw new Error(
        `IndexNow blocked: baseline origin "${validatedOrigin}" does not match current build origin "${expectedOrigin}". Use a separate --baseline=<file> per domain or pass --reset-baseline explicitly.`,
      );
    }
  }

  if (baselineHost !== expectedHost) {
    throw new Error(
      `IndexNow blocked: baseline host "${baselineHost}" does not match current build host "${expectedHost}". Use a separate --baseline=<file> per domain or pass --reset-baseline explicitly.`,
    );
  }

  if (!parsed.hashes || typeof parsed.hashes !== 'object' || Array.isArray(parsed.hashes)) {
    throw new Error(`IndexNow blocked: baseline at "${baselinePath}" is missing a valid "hashes" map.`);
  }

  for (const [urlKey, hashVal] of Object.entries(parsed.hashes)) {
    const { origin: entryOrigin } = validateStrictPublicPageUrl(urlKey, 'IndexNow baseline URL');
    if (entryOrigin !== expectedOrigin) {
      throw new Error(
        `IndexNow blocked: baseline contains foreign-domain URL "${urlKey}" (expected origin "${expectedOrigin}"). Refusing cross-domain submission.`,
      );
    }
    if (typeof hashVal !== 'string' || !SHA256_RE.test(hashVal)) {
      throw new Error(
        `IndexNow blocked: invalid stored SHA-256 hash for "${urlKey}" in baseline "${baselinePath}".`,
      );
    }
  }

  return parsed;
}

export function assertSubmitUrlsIsolated(submitUrls, expectedOrigin) {
  const expectedHost = new URL(expectedOrigin).hostname.toLowerCase();
  const seen = new Set();
  for (const url of submitUrls) {
    const { origin, host } = validateStrictPublicPageUrl(url, 'IndexNow submit-list guard');
    if (origin !== expectedOrigin || host !== expectedHost) {
      throw new Error(
        `IndexNow blocked: cross-domain URL "${url}" detected in final submit list (expected "${expectedOrigin}").`,
      );
    }
    if (seen.has(url)) {
      throw new Error(`IndexNow blocked: duplicate URL "${url}" detected in final submit list.`);
    }
    seen.add(url);
  }
}

export function diffContentHashes(currentHashes, baseline, expectedOrigin = null) {
  const firstRun = !baseline;
  const prev = baseline ? baseline.hashes : {};
  const added = [];
  const changed = [];
  const removed = [];
  const unchanged = [];

  for (const [url, hash] of Object.entries(currentHashes)) {
    if (!Object.hasOwn(prev, url)) {
      added.push(url);
    } else if (prev[url] !== hash) {
      changed.push(url);
    } else {
      unchanged.push(url);
    }
  }

  for (const prevUrl of Object.keys(prev)) {
    if (!Object.hasOwn(currentHashes, prevUrl)) {
      if (expectedOrigin) {
        const { origin } = validateStrictPublicPageUrl(prevUrl, 'IndexNow removed URL');
        if (origin !== expectedOrigin) {
          throw new Error(
            `IndexNow blocked: removed baseline URL "${prevUrl}" belongs to foreign origin "${origin}" (expected "${expectedOrigin}").`,
          );
        }
      }
      removed.push(prevUrl);
    }
  }

  const submitUrls = [...added, ...changed, ...removed];
  if (expectedOrigin) {
    assertSubmitUrlsIsolated(submitUrls, expectedOrigin);
  }
  return { firstRun, added, changed, removed, unchanged, submitUrls };
}

export async function runIndexNow(argv, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const { distDir, baselinePath, submit, resetBaseline } = parseIndexNowArgs(argv);
  const { origin, host, urlList, currentHashes } = readSitemapEntries(distDir);
  const baseline = resetBaseline ? null : readAndValidateBaseline(baselinePath, origin);
  const diff = diffContentHashes(currentHashes, baseline, origin);
  assertSubmitUrlsIsolated(diff.submitUrls, origin);

  const key = (env.INDEXNOW_KEY || '').trim();
  const keyConfigured = /^[a-zA-Z0-9-]{8,128}$/.test(key);

  if (!submit) {
    // Dry-run NEVER sends network requests, NEVER modifies the baseline file, and NEVER leaks INDEXNOW_KEY.
    return {
      mode: 'dry-run',
      endpoint: 'https://api.indexnow.org/IndexNow',
      origin,
      host,
      keyConfigured,
      keyLocation: `https://${host}/<INDEXNOW_KEY>.txt`,
      firstRun: diff.firstRun,
      resetBaselineRequested: resetBaseline,
      totalSitemapUrls: urlList.length,
      urlCount: diff.submitUrls.length,
      added: diff.added,
      changed: diff.changed,
      removed: diff.removed,
      unchangedCount: diff.unchanged.length,
      urlList: diff.submitUrls,
    };
  }

  if (!keyConfigured) {
    throw new Error(
      'IndexNow submit blocked: set a valid INDEXNOW_KEY environment variable (8-128 alphanumeric/hyphen chars) and publish https://<host>/<INDEXNOW_KEY>.txt first.',
    );
  }

  if (diff.submitUrls.length === 0) {
    return {
      mode: 'submit',
      submitted: false,
      origin,
      host,
      urlCount: 0,
      message: `IndexNow: 0 added/changed/removed URLs for ${host}; nothing to submit.`,
    };
  }

  // Final guard immediately before any network call
  assertSubmitUrlsIsolated(diff.submitUrls, origin);

  const payload = {
    host,
    key,
    keyLocation: `https://${host}/${key}.txt`,
    urlList: diff.submitUrls,
  };

  const res = await fetchImpl('https://api.indexnow.org/IndexNow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    const safeText = key ? text.replaceAll(key, '<REDACTED>') : text;
    throw new Error(`IndexNow submission failed with HTTP ${res.status}: ${safeText.slice(0, 300)}`);
  }

  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ origin, host, updatedAt: new Date().toISOString(), hashes: currentHashes }, null, 2)}\n`,
    'utf8',
  );

  return {
    mode: 'submit',
    submitted: true,
    status: res.status,
    origin,
    host,
    urlCount: diff.submitUrls.length,
    message: `IndexNow submitted ${diff.submitUrls.length} URLs for ${host} (HTTP ${res.status}) and updated baseline.`,
  };
}

async function main() {
  const result = await runIndexNow(process.argv.slice(2));
  if (result.mode === 'dry-run') {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.message);
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
