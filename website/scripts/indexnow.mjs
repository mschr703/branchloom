import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const defaultBaselinePath = join(websiteRoot, '.indexnow-baseline.json');

function parseArgs(argv) {
  let distDir = join(websiteRoot, 'dist');
  let baselinePath = defaultBaselinePath;
  let submit = false;
  for (const arg of argv) {
    if (arg === '--submit') submit = true;
    else if (arg.startsWith('--dist=')) distDir = resolve(websiteRoot, arg.slice('--dist='.length));
    else if (arg.startsWith('--baseline=')) baselinePath = resolve(websiteRoot, arg.slice('--baseline='.length));
  }
  return { distDir, baselinePath, submit };
}

function validatePublicUrl(raw) {
  const parsed = new URL(raw);
  validateCanonicalSiteUrl(parsed.origin, 'IndexNow');
  return parsed;
}

/**
 * Computes a stable SHA-256 content hash for a published URL by reading its rendered HTML
 * from distDir and stripping volatile metadata (like build/verification date stamps) while
 * retaining real prose, structure, canonical/hreflang tags, and hashed asset links.
 */
export function computeStablePageHash(distDir, urlString) {
  const parsed = new URL(urlString);
  const rel = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  const htmlPath = rel ? join(distDir, rel, 'index.html') : join(distDir, 'index.html');
  if (!existsSync(htmlPath)) {
    throw new Error(`IndexNow blocked: sitemap URL "${urlString}" missing rendered file "${htmlPath}".`);
  }
  const rawHtml = readFileSync(htmlPath, 'utf8');
  // Strip any explicit volatile data-build-time attribute if ever added; normalize line endings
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
  const hosts = new Set();
  const currentHashes = {};
  for (const u of urls) {
    hosts.add(validatePublicUrl(u).hostname);
    currentHashes[u] = computeStablePageHash(distDir, u);
  }
  if (hosts.size !== 1) {
    throw new Error(`IndexNow blocked: sitemap URLs must share a single host (got ${[...hosts].join(', ')})`);
  }
  return { host: [...hosts][0], urlList: urls, currentHashes };
}

function readBaseline(baselinePath) {
  if (!existsSync(baselinePath)) return null;
  const parsed = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || typeof parsed.hashes !== 'object' || !parsed.hashes) {
    throw new Error(`Invalid IndexNow baseline format at ${baselinePath}`);
  }
  return parsed;
}

export function diffContentHashes(currentHashes, baseline) {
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
      removed.push(prevUrl);
    }
  }

  const submitUrls = [...added, ...changed, ...removed];
  return { firstRun, added, changed, removed, unchanged, submitUrls };
}

async function main() {
  const { distDir, baselinePath, submit } = parseArgs(process.argv.slice(2));
  const { host, urlList, currentHashes } = readSitemapEntries(distDir);
  const baseline = readBaseline(baselinePath);
  const diff = diffContentHashes(currentHashes, baseline);
  const key = (process.env.INDEXNOW_KEY || '').trim();
  const keyConfigured = /^[a-zA-Z0-9-]{8,128}$/.test(key);

  if (!submit) {
    // Dry-run NEVER sends network requests, NEVER writes baseline, and NEVER prints secret key values!
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          endpoint: 'https://api.indexnow.org/IndexNow',
          host,
          keyConfigured,
          keyLocation: `https://${host}/<INDEXNOW_KEY>.txt`,
          firstRun: diff.firstRun,
          totalSitemapUrls: urlList.length,
          urlCount: diff.submitUrls.length,
          added: diff.added,
          changed: diff.changed,
          removed: diff.removed,
          unchangedCount: diff.unchanged.length,
          urlList: diff.submitUrls,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!keyConfigured) {
    throw new Error(
      'IndexNow submit blocked: set a valid INDEXNOW_KEY environment variable (8-128 alphanumeric/hyphen chars) and publish https://<host>/<INDEXNOW_KEY>.txt first.',
    );
  }

  if (diff.submitUrls.length === 0) {
    console.log(`IndexNow: 0 added/changed/removed URLs for ${host}; nothing to submit.`);
    return;
  }

  const payload = {
    host,
    key,
    keyLocation: `https://${host}/${key}.txt`,
    urlList: diff.submitUrls,
  };

  const res = await fetch('https://api.indexnow.org/IndexNow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    // Redact key if echoed in upstream error
    const safeText = key ? text.replaceAll(key, '<REDACTED>') : text;
    throw new Error(`IndexNow submission failed with HTTP ${res.status}: ${safeText.slice(0, 300)}`);
  }

  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ host, updatedAt: new Date().toISOString(), hashes: currentHashes }, null, 2)}\n`,
    'utf8',
  );
  console.log(`IndexNow submitted ${diff.submitUrls.length} URLs for ${host} (HTTP ${res.status}) and updated baseline.`);
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
