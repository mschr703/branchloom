import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');

function parseArgs(argv) {
  let distDir = join(websiteRoot, 'dist');
  let submit = false;
  for (const arg of argv) {
    if (arg === '--submit') submit = true;
    if (arg.startsWith('--dist=')) distDir = resolve(websiteRoot, arg.slice('--dist='.length));
  }
  return { distDir, submit };
}

function validatePublicUrl(raw) {
  const parsed = new URL(raw);
  validateCanonicalSiteUrl(parsed.origin, 'IndexNow');
  return parsed;
}

function readSitemapUrls(distDir) {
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
  for (const u of urls) {
    hosts.add(validatePublicUrl(u).hostname);
  }
  if (hosts.size !== 1) {
    throw new Error(`IndexNow blocked: sitemap URLs must share a single host (got ${[...hosts].join(', ')})`);
  }
  return { host: [...hosts][0], urlList: urls };
}

async function main() {
  const { distDir, submit } = parseArgs(process.argv.slice(2));
  const { host, urlList } = readSitemapUrls(distDir);
  const key = (process.env.INDEXNOW_KEY || '').trim();

  if (!submit) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          endpoint: 'https://api.indexnow.org/IndexNow',
          host,
          keyLocation: key ? `https://${host}/${key}.txt` : `https://${host}/<INDEXNOW_KEY>.txt`,
          urlCount: urlList.length,
          urlList,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    throw new Error(
      'IndexNow submit blocked: set a valid INDEXNOW_KEY environment variable (8-128 alphanumeric/hyphen chars) and publish https://<host>/<INDEXNOW_KEY>.txt first.',
    );
  }

  const payload = {
    host,
    key,
    keyLocation: `https://${host}/${key}.txt`,
    urlList,
  };

  const res = await fetch('https://api.indexnow.org/IndexNow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`IndexNow submission failed with HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  console.log(`IndexNow submitted ${urlList.length} URLs for ${host} (HTTP ${res.status}).`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
