import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllPublicRoutes } from '../src/content/routes-registry.mjs';
import { validateCanonicalSiteUrl } from './url-validation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');

function parseArgs(argv) {
  let distDir = join(websiteRoot, 'dist');
  for (const arg of argv) {
    if (arg.startsWith('--dist=')) distDir = resolve(websiteRoot, arg.slice('--dist='.length));
  }
  return { distDir };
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

export function verifyReleasePackage(distDir) {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new Error(`Release package directory does not exist: ${distDir}`);
  }

  // 1. Refuse leftover temporary build markers or dot-junk
  if (existsSync(join(distDir, '.branchloom-temp-build-marker'))) {
    fail('Temp build marker (.branchloom-temp-build-marker) must not exist in a release package.');
  }

  // 2. robots.txt checks
  const robotsPath = join(distDir, 'robots.txt');
  if (!existsSync(robotsPath)) {
    fail('Missing robots.txt');
  } else {
    const robots = readFileSync(robotsPath, 'utf8');
    if (/User-agent:\s*\*\s*\r?\nDisallow:\s*\/\s*$/m.test(robots)) {
      fail('robots.txt globally disallows indexing (looks like a preview build).');
    }
    if (!/^Sitemap:\s*https:\/\//m.test(robots)) {
      fail('robots.txt missing HTTPS Sitemap directive.');
    }
    if (!robots.includes('User-agent: OAI-SearchBot')) {
      fail('robots.txt missing OAI-SearchBot rule.');
    }
  }

  // 3. sitemap.xml & origin validation
  const sitemapPath = join(distDir, 'sitemap.xml');
  let origin = null;
  const expectedRoutes = getAllPublicRoutes();
  if (!existsSync(sitemapPath)) {
    fail('Missing sitemap.xml (production build required).');
  } else {
    const sitemap = readFileSync(sitemapPath, 'utf8');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
    if (locs.length !== expectedRoutes.length) {
      fail(`sitemap.xml contains ${locs.length} URLs, expected ${expectedRoutes.length}.`);
    }
    const origins = new Set();
    for (const loc of locs) {
      try {
        const parsed = new URL(loc);
        validateCanonicalSiteUrl(parsed.origin, 'Release package sitemap');
        origins.add(parsed.origin);
      } catch (err) {
        fail(`Invalid URL in sitemap.xml ("${loc}"): ${err.message}`);
      }
    }
    if (origins.size !== 1) {
      fail(`sitemap.xml must use exactly one canonical HTTPS origin (got ${[...origins].join(', ')}).`);
    } else {
      origin = [...origins][0];
    }
    if (sitemap.includes('404.html') || sitemap.includes('branchloom-docs-offline.html')) {
      fail('sitemap.xml must exclude 404.html and offline docs export.');
    }
  }

  // 4. Required non-HTML artifacts
  if (!existsSync(join(distDir, 'llms.txt'))) fail('Missing llms.txt');
  if (!existsSync(join(distDir, 'assets', 'fonts', 'OFL-1.1.txt'))) fail('Missing SIL OFL 1.1 font license (assets/fonts/OFL-1.1.txt)');

  // 5. Public route HTML verification
  for (const route of expectedRoutes) {
    const rel = route.replace(/^\/+/, '').replace(/\/+$/, '');
    const htmlPath = rel ? join(distDir, rel, 'index.html') : join(distDir, 'index.html');
    if (!existsSync(htmlPath)) {
      fail(`Missing built HTML for route ${route}`);
      continue;
    }
    const html = readFileSync(htmlPath, 'utf8');
    if (html.includes('content="noindex')) {
      fail(`Public route ${route} accidentally contains noindex.`);
    }
    if (html.includes('class="preview-banner"')) {
      fail(`Public route ${route} accidentally contains preview banner.`);
    }
    if (origin && !html.includes(`<link rel="canonical" href="${origin}${route}">`)) {
      fail(`Public route ${route} missing expected canonical ${origin}${route}.`);
    }

    // Verify all local asset/link refs exist on disk
    for (const match of html.matchAll(/(?:href|src|srcset)="(\/[^"#?]*)(?:[#?][^"]*)?"/gi)) {
      const ref = match[1];
      if (ref === '/') continue;
      const clean = ref.replace(/^\/+/, '');
      if (!existsSync(join(distDir, clean)) && !existsSync(join(distDir, clean, 'index.html'))) {
        fail(`Broken local reference on ${route}: ${ref}`);
      }
    }
  }

  // 6. 404.html and offline docs export must stay noindex
  const notFoundPath = join(distDir, '404.html');
  if (!existsSync(notFoundPath)) {
    fail('Missing 404.html');
  } else if (!readFileSync(notFoundPath, 'utf8').includes('content="noindex, nofollow"')) {
    fail('404.html must carry noindex, nofollow.');
  }

  const offlinePath = join(distDir, 'docs', 'branchloom-docs-offline.html');
  if (!existsSync(offlinePath)) {
    fail('Missing docs/branchloom-docs-offline.html');
  } else if (!readFileSync(offlinePath, 'utf8').includes('content="noindex, nofollow"')) {
    fail('docs/branchloom-docs-offline.html must carry noindex, nofollow.');
  }

  // 7. Privacy & leakage sweep across all text files in dist
  const textExt = /\.(?:html|css|js|xml|txt|json|svg)$/i;
  const leakPatterns = [
    [/[A-Z]:\\Users\\[^\\\s"']+/i, 'local Windows user path'],
    [/\/home\/[a-z0-9._-]+\//i, 'local Linux user path'],
    [/branchloom-private-planning/i, 'private planning repo name'],
    [/\bnetcup\b/i, 'internal hosting provider name'],
  ];
  for (const { rel, full } of walkFiles(distDir)) {
    if (!textExt.test(rel)) continue;
    const text = readFileSync(full, 'utf8');
    for (const [re, label] of leakPatterns) {
      if (re.test(text)) {
        fail(`Privacy/leakage match (${label}) in ${rel}`);
      }
    }
  }

  return { ok: errors.length === 0, origin, routeCount: expectedRoutes.length, errors };
}

function main() {
  const { distDir } = parseArgs(process.argv.slice(2));
  const result = verifyReleasePackage(distDir);
  if (!result.ok) {
    console.error(`Release package verification FAILED (${result.errors.length} issue(s)):`);
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(
    `Release package verification PASSED: ${distDir} (${result.routeCount} indexed routes, origin ${result.origin}, 0 noindex/preview/privacy defects).`,
  );
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
