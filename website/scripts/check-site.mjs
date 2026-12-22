import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseLocalization } from '../src/content/changelog-translations.mjs';
import { getLocaleBundle } from '../src/content/i18n/index.mjs';
import { escapeHtml } from '../src/templates/escape.mjs';
import {
  BASE_PAGE_DEFS,
  getAllOfflineDocsEntries,
  getAllPublicRoutes,
  getHreflangAlternates,
  getOfflineDocsRoute,
  getPublishedLanguages,
  getPublishedRouteEntries,
  localizeRoute,
} from '../src/content/routes-registry.mjs';
import { computeContentHash, rewriteCssAssetUrls } from './asset-hash.mjs';
import { inspectHtml } from './html-inspection.mjs';
import { parseReleaseCheckArgs, verifyReleasePackage } from './check-release-package.mjs';
import { computeStablePageHash, parseIndexNowArgs, runIndexNow } from './indexnow.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const buildScript = join(__dirname, 'build.mjs');
const previewScript = join(__dirname, 'preview.mjs');
const syncReleaseScript = join(__dirname, 'sync-release.mjs');
const syncChangelogScript = join(__dirname, 'sync-changelog.mjs');
const releaseJsonPath = join(websiteRoot, 'src', 'content', 'release.json');
const releasesSnapshotPath = join(websiteRoot, 'src', 'content', 'releases-snapshot.json');
const prodDistDir = join(websiteRoot, 'dist');
const previewDistDir = join(websiteRoot, 'dist-preview');

const EXPECTED_ROUTES = getAllPublicRoutes();
const EN_BASE_ROUTES = BASE_PAGE_DEFS.map((d) => d.path);

const ALLOWED_TRACK_EVENTS = new Set([
  'download_page_click',
  'installer_download_click',
  'github_release_click',
  'github_repository_click',
]);

function runBuild(args, env = {}) {
  return execFileSync(process.execPath, [buildScript, ...args], {
    cwd: websiteRoot,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertBuildFails(args, env, label) {
  let failed = false;
  try {
    runBuild(args, env);
  } catch {
    failed = true;
  }
  assert.equal(failed, true, `Expected build to fail for: ${label}`);
}

function snapshotDirectory(dirPath) {
  if (!existsSync(dirPath)) return null;
  const result = {};
  const walk = (curr, relPrefix) => {
    for (const entry of readdirSync(curr).sort()) {
      const full = join(curr, entry);
      const rel = relPrefix ? `${relPrefix}/${entry}` : entry;
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full, rel);
      } else {
        result[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
      }
    }
  };
  walk(dirPath, '');
  return result;
}

function readRouteHtml(dir, route) {
  if (route === '/404.html') return readFileSync(join(dir, '404.html'), 'utf8');
  const rel = route.replace(/^\/+/, '').replace(/\/+$/, '');
  const filePath = rel ? join(dir, rel, 'index.html') : join(dir, 'index.html');
  assert.equal(existsSync(filePath), true, `Missing generated HTML file for ${route}: ${filePath}`);
  return readFileSync(filePath, 'utf8');
}

function hasForbiddenSchemaKey(value, forbiddenKeys) {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = hasForbiddenSchemaKey(item, forbiddenKeys);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value)) {
    if (forbiddenKeys.has(k)) return k;
    const hit = hasForbiddenSchemaKey(v, forbiddenKeys);
    if (hit) return hit;
  }
  return null;
}


function runSyncRelease(args) {
  return execFileSync(process.execPath, [syncReleaseScript, ...args], {
    cwd: websiteRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertSyncFails(args, label) {
  let failed = false;
  try {
    runSyncRelease(args);
  } catch {
    failed = true;
  }
  assert.equal(failed, true, `Expected sync-release.mjs to fail for: ${label}`);
}

function checkReleaseSingleSourceOfTruth(tempWorkDir) {
  const release = JSON.parse(readFileSync(releaseJsonPath, 'utf8'));
  assert.match(release.tag, /^v\d+\.\d+\.\d+/, 'release.json tag must look like vX.Y.Z');
  assert.equal(release.version, release.tag.replace(/^v/, ''), 'release.json version must match tag');
  assert.match(release.publishedAt, /^\d{4}-\d{2}-\d{2}$/, 'release.json publishedAt must be YYYY-MM-DD');
  assert.match(release.verifiedAt, /^\d{4}-\d{2}-\d{2}$/, 'release.json verifiedAt must be YYYY-MM-DD');
  assert.match(release.installerSha256, /^[0-9a-f]{64}$/, 'release.json installerSha256 must be 64 hex chars');
  assert.ok(['unsigned', 'signed', 'unverified'].includes(release.signingState), 'Invalid signingState in release.json');
  assert.ok(Number.isInteger(release.installerSizeBytes) && release.installerSizeBytes > 0);
  assert.ok(release.latestReleaseUrl.endsWith('/releases/latest'));

  // Ensure version number is not hardcoded in content/template modules outside release.json
  const filesToCheck = [
    join(websiteRoot, 'src', 'content', 'site-config.mjs'),
    join(websiteRoot, 'src', 'content', 'pages.mjs'),
    join(websiteRoot, 'src', 'content', 'llms-content.mjs'),
    join(websiteRoot, 'src', 'templates', 'layout.mjs'),
    join(websiteRoot, 'src', 'templates', 'renderers.mjs'),
  ];
  for (const filePath of filesToCheck) {
    const content = readFileSync(filePath, 'utf8');
    assert.equal(
      content.includes(release.version),
      false,
      `Hardcoded release version "${release.version}" found in ${filePath}; read from SITE_FACTS / release.json instead`,
    );
  }

  const syncTempDir = join(tempWorkDir, 'sync-tests');
  mkdirSync(syncTempDir, { recursive: true });
  const writeFixture = (name, obj) => {
    const p = join(syncTempDir, name);
    writeFileSync(p, JSON.stringify(obj), 'utf8');
    return p;
  };

  const hashA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const hashB = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  const tempOutRelease = join(syncTempDir, 'release-out.json');
  const sentinelContent = readFileSync(releaseJsonPath, 'utf8');
  writeFileSync(tempOutRelease, sentinelContent, 'utf8');

  // Positive 1: valid asset.digest with multiple assets (Portable.zip + Setup.exe); future release defaults signingState -> "unverified" (never blindly "unsigned")
  const posDigest = writeFixture('pos-digest.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `SHA-256 for Branchloom-Portable-0.1.99.zip: ${hashB}`,
    assets: [
      {
        name: 'Branchloom-Portable-0.1.99.zip',
        size: 90000000,
        digest: `sha256:${hashB}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Portable-0.1.99.zip',
      },
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        digest: `sha256:${hashA}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  const synced1 = JSON.parse(runSyncRelease(['--dry-run', `--fixture=${posDigest}`, `--out=${tempOutRelease}`]));
  assert.equal(synced1.tag, 'v0.1.99');
  assert.equal(synced1.installerSha256, hashA);
  assert.equal(synced1.signingState, 'unverified', 'New release must not default blindly to unsigned');

  // Positive 2: no asset.digest, exact filename-bound SHA-256 alongside Portable.zip SHA-256
  const posBodyBound = writeFixture('pos-body-bound.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: [
      'Checksums (SHA-256):',
      `${hashB}  Branchloom-Portable-0.1.99.zip`,
      `${hashA}  Branchloom-Setup-0.1.99.exe`,
    ].join('\n'),
    assets: [
      {
        name: 'Branchloom-Portable-0.1.99.zip',
        size: 90000000,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Portable-0.1.99.zip',
      },
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  const synced2 = JSON.parse(runSyncRelease(['--dry-run', '--signing-state=signed', `--fixture=${posBodyBound}`, `--out=${tempOutRelease}`]));
  assert.equal(synced2.installerSha256, hashA);
  assert.equal(synced2.signingState, 'signed');

  // Negative 1 (CRITICAL REGRESSION): installer lacks asset.digest, body ONLY has Portable.zip SHA-256 -> MUST FAIL & preserve release.json
  const negForeignHash = writeFixture('neg-foreign-hash.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `SHA-256 (Branchloom-Portable-0.1.99.zip): ${hashB}\nGeneric note: sha256 ${hashB}`,
    assets: [
      {
        name: 'Branchloom-Portable-0.1.99.zip',
        size: 90000000,
        digest: `sha256:${hashB}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Portable-0.1.99.zip',
      },
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negForeignHash}`, `--out=${tempOutRelease}`], 'foreign Portable.zip SHA-256 must not bind to Setup.exe');
  assert.equal(readFileSync(tempOutRelease, 'utf8'), sentinelContent, 'Failed sync must leave existing release.json untouched');

  // Negative 2: ambiguous line mentioning two assets on the same line
  const negAmbigLine = writeFixture('neg-ambig-line.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `Branchloom-Portable-0.1.99.zip / Branchloom-Setup-0.1.99.exe: ${hashB}`,
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negAmbigLine}`, `--out=${tempOutRelease}`], 'ambiguous multi-asset checksum line');

  // Negative 3: conflicting asset.digest vs release body checksum
  const negConflict = writeFixture('neg-conflict.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `${hashB}  Branchloom-Setup-0.1.99.exe`,
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        digest: `sha256:${hashA}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negConflict}`, `--out=${tempOutRelease}`], 'conflicting asset.digest vs body hash');

  // Negative 4: release tag vs installer filename version mismatch
  const negVersionMismatch = writeFixture('neg-version-mismatch.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    assets: [
      {
        name: 'Branchloom-Setup-0.1.98.exe',
        size: 104857600,
        digest: `sha256:${hashA}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.98.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negVersionMismatch}`, `--out=${tempOutRelease}`], 'tag vs installer filename version mismatch');

  // Negative 5: download URL tag mismatch
  const negUrlMismatch = writeFixture('neg-url-mismatch.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        digest: `sha256:${hashA}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.98/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negUrlMismatch}`, `--out=${tempOutRelease}`], 'download URL tag mismatch');

  // Negative 6: multiple Setup.exe assets
  const negMultiExe = writeFixture('neg-multi-exe.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        digest: `sha256:${hashA}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
      {
        name: 'Branchloom-Setup-0.1.99-arm64.exe',
        size: 104857600,
        digest: `sha256:${hashB}`,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99-arm64.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negMultiExe}`, `--out=${tempOutRelease}`], 'multiple ambiguous Setup.exe assets');

  // Negative 7: two distinct hashes for the same installer filename across lines
  const negDupBodyHash = writeFixture('neg-dup-body-hash.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `${hashA}  Branchloom-Setup-0.1.99.exe\n${hashB}  Branchloom-Setup-0.1.99.exe`,
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negDupBodyHash}`, `--out=${tempOutRelease}`], 'two conflicting hashes for same installer across lines');

  // Negative 8 (CRITICAL REGRESSION): same installer listed TWICE on ONE line with two DIFFERENT SHA-256 hashes
  const negSameLineDup = writeFixture('neg-same-line-dup.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `Branchloom-Setup-0.1.99.exe: ${hashA} | Branchloom-Setup-0.1.99.exe: ${hashB}`,
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negSameLineDup}`, `--out=${tempOutRelease}`], 'same installer twice on one line with conflicting hashes');

  // Negative 9: single line with installer flanked by two distinct 64-hex digests
  const negSameLineFlanked = writeFixture('neg-same-line-flanked.json', {
    tag_name: 'v0.1.99',
    published_at: '2026-12-20T12:00:00Z',
    body: `${hashA}  Branchloom-Setup-0.1.99.exe  (${hashB})`,
    assets: [
      {
        name: 'Branchloom-Setup-0.1.99.exe',
        size: 104857600,
        browser_download_url: 'https://github.com/mschr703/branchloom/releases/download/v0.1.99/Branchloom-Setup-0.1.99.exe',
      },
    ],
  });
  assertSyncFails([`--fixture=${negSameLineFlanked}`, `--out=${tempOutRelease}`], 'single line with two distinct 64-hex hashes around installer');

  // Ensure Download meta description does not hardcode unsigned wording in pages.mjs
  const pagesSrc = readFileSync(join(websiteRoot, 'src', 'content', 'pages.mjs'), 'utf8');
  assert.equal(
    pagesSrc.includes('review unsigned installer notes'),
    false,
    'pages.mjs must derive download meta signing phrase from SITE_FACTS.downloadMetaSigningPhrase, not hardcode unsigned',
  );

  assert.equal(readFileSync(tempOutRelease, 'utf8'), sentinelContent, 'All failed syncs must leave release.json untouched');
  return release;
}

function checkChangelogSyncRegressions(tempWorkDir, release) {
  const snapshot = JSON.parse(readFileSync(releasesSnapshotPath, 'utf8'));
  assert.ok(Array.isArray(snapshot.releases) && snapshot.releases.length >= 5, 'releases-snapshot.json must list verified published releases');
  assert.equal(snapshot.latestTag, release.tag, 'releases-snapshot.json latestTag must match release.json tag (single source of truth)');
  assert.equal(snapshot.releases[0].tag, release.tag, 'First changelog entry must match release.json tag');
  assert.equal(snapshot.releases[0].installerSha256, release.installerSha256, 'First changelog entry SHA-256 must match release.json');

  const clDir = join(tempWorkDir, 'changelog-tests');
  mkdirSync(clDir, { recursive: true });
  const sentinelOut = join(clDir, 'snapshot-out.json');
  const sentinelText = readFileSync(releasesSnapshotPath, 'utf8');
  writeFileSync(sentinelOut, sentinelText, 'utf8');

  const posFixture = join(clDir, 'pos-releases.json');
  writeFileSync(
    posFixture,
    JSON.stringify([
      { tag_name: 'v0.2.0-rc1', published_at: '2026-12-20T00:00:00Z', draft: false, prerelease: true, body: '- Draft', assets: [] },
      { tag_name: 'v0.1.99', published_at: '2026-12-19T12:00:00Z', draft: false, prerelease: false, body: 'Summary line here.\n\n- Verified note one\n- Verified note two', assets: [] },
      { tag_name: 'v0.1.98', published_at: '2026-12-18T12:00:00Z', draft: false, prerelease: false, body: '**Full Changelog**: https://github.com/mschr703/branchloom/compare/v0.1.97...v0.1.98', assets: [] },
    ]),
    'utf8',
  );
  const posOut = JSON.parse(
    execFileSync(process.execPath, [syncChangelogScript, '--dry-run', `--fixture=${posFixture}`, `--out=${sentinelOut}`], {
      cwd: websiteRoot,
      encoding: 'utf8',
    }),
  );
  assert.equal(posOut.latestTag, 'v0.1.99', 'sync-changelog must skip prereleases');
  assert.equal(posOut.releases.length, 2);
  assert.deepEqual(posOut.releases[1].highlights, [], 'Compare-only release must not get fabricated bullets');

  // Negative cases: empty array, malformed tag, bad JSON, missing fixture -> must fail & preserve existing snapshot
  const badCases = [
    ['empty.json', '[]', 'empty releases array'],
    ['bad-tag.json', JSON.stringify([{ tag_name: 'not-a-tag', published_at: '2026-12-18T00:00:00Z', draft: false, prerelease: false }]), 'invalid release tag'],
    ['malformed.json', '{not valid json', 'malformed JSON payload'],
  ];
  for (const [name, raw, label] of badCases) {
    const p = join(clDir, name);
    writeFileSync(p, raw, 'utf8');
    let failed = false;
    try {
      execFileSync(process.execPath, [syncChangelogScript, `--fixture=${p}`, `--out=${sentinelOut}`], {
        cwd: websiteRoot,
        stdio: 'pipe',
      });
    } catch {
      failed = true;
    }
    assert.equal(failed, true, `Expected sync-changelog.mjs to fail for: ${label}`);
    assert.equal(readFileSync(sentinelOut, 'utf8'), sentinelText, `Failed changelog sync (${label}) must leave existing snapshot untouched`);
  }
}

function checkContentHashingRegressions(tempWorkDir, tempProdOut, testProdOrigin) {
  const assetsDir = join(tempProdOut, 'assets');
  const fontsDir = join(assetsDir, 'fonts');
  const assetFiles = readdirSync(assetsDir);
  const fontFiles = readdirSync(fontsDir);

  const expectedHashedAssetRegexes = [
    /^styles\.[0-9a-f]{8}\.css$/,
    /^demo\.[0-9a-f]{8}\.css$/,
    /^docs\.[0-9a-f]{8}\.css$/,
    /^site\.[0-9a-f]{8}\.js$/,
    /^demo\.[0-9a-f]{8}\.js$/,
    /^docs-search\.[0-9a-f]{8}\.js$/,
    /^search-index-en\.[0-9a-f]{8}\.json$/,
  ];
  for (const re of expectedHashedAssetRegexes) {
    const matches = assetFiles.filter((f) => re.test(f));
    assert.equal(matches.length, 1, `Expected exactly 1 content-hashed asset matching ${re}, found: ${matches.join(', ')}`);
  }

  // Ensure no unhashed duplicates exist for hashed assets
  for (const unhashed of ['styles.css', 'demo.css', 'docs.css', 'site.js', 'demo.js', 'docs-search.js', 'search-index-en.json']) {
    assert.equal(assetFiles.includes(unhashed), false, `Unhashed duplicate ${unhashed} must not remain in dist/assets/`);
  }

  const hashedLatinFont = fontFiles.find((f) => /^ibm-plex-sans-latin-wght-normal\.[0-9a-f]{8}\.woff2$/.test(f));
  const hashedLatinExtFont = fontFiles.find((f) => /^ibm-plex-sans-latin-ext-wght-normal\.[0-9a-f]{8}\.woff2$/.test(f));
  assert.ok(hashedLatinFont && hashedLatinExtFont, 'Expected content-hashed self-hosted woff2 fonts');

  // Verify styles.<hash>.css rewrites @font-face URLs to the hashed woff2 filenames
  const hashedStylesName = assetFiles.find((f) => /^styles\.[0-9a-f]{8}\.css$/.test(f));
  const builtStyles = readFileSync(join(assetsDir, hashedStylesName), 'utf8');
  assert.ok(builtStyles.includes(`/assets/fonts/${hashedLatinFont}`), 'Built styles.css must reference hashed latin woff2');
  assert.ok(builtStyles.includes(`/assets/fonts/${hashedLatinExtFont}`), 'Built styles.css must reference hashed latin-ext woff2');

  // Stability test: second clean build produces byte-identical hashed filenames
  const tempProdOut2 = join(tempWorkDir, 'prod-stability');
  runBuild(['--mode=production', `--out=${tempProdOut2}`], { SITE_URL: testProdOrigin });
  assert.deepEqual(
    readdirSync(join(tempProdOut2, 'assets')).sort(),
    assetFiles.sort(),
    'Content hashes must remain deterministic across unchanged rebuilds',
  );

  // Mutation sensitivity test: changing content bytes deterministically changes hash & CSS rewrite
  const h1 = computeContentHash('body { color: #25262a; }');
  const h2 = computeContentHash('body { color: #25262b; }');
  assert.notEqual(h1, h2, 'Mutating content must produce a different SHA-256 hash');
  const m = new Map([['/assets/fonts/a.woff2', `/assets/fonts/a.${h1}.woff2`]]);
  assert.ok(rewriteCssAssetUrls("src: url('/assets/fonts/a.woff2')", m).includes(`/assets/fonts/a.${h1}.woff2`));
}

function checkUnsafeOutputDirectoryGuards(tempWorkDir) {
  const victimDir = join(tempWorkDir, 'safe-victim-dir');
  mkdirSync(victimDir, { recursive: true });
  const victimFile = join(victimDir, 'keep.txt');
  writeFileSync(victimFile, 'do-not-delete', 'utf8');

  // Pre-existing temp dir with branchloom-* name prefix containing sentinel files (MUST NOT BE DELETED!)
  const preExistingBranchloomDir = mkdtempSync(join(tmpdir(), 'branchloom-preexisting-guard-'));
  const preExistingSentinel = join(preExistingBranchloomDir, 'keep-sentinel.txt');
  const preExistingNestedDir = join(preExistingBranchloomDir, 'nested');
  const preExistingNestedSentinel = join(preExistingNestedDir, 'nested-sentinel.txt');
  mkdirSync(preExistingNestedDir, { recursive: true });
  writeFileSync(preExistingSentinel, 'must-survive', 'utf8');
  writeFileSync(preExistingNestedSentinel, 'must-survive-nested', 'utf8');

  // Fresh empty temp dir (safe to build into once and re-clean via ownership marker)
  const ownedEmptyTempDir = mkdtempSync(join(tmpdir(), 'branchloom-owned-empty-'));

  // Create a safe symlink/junction inside tempWorkDir pointing to victimDir
  const linkPath = join(tempWorkDir, 'link-to-victim');
  symlinkSync(victimDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

  try {
    const unsafeOutCases = [
      ['--mode=preview', '--out=..', 'repository root'],
      ['--mode=preview', '--out=.', 'website root'],
      ['--mode=preview', '--out=src', 'website/src directory'],
      ['--mode=preview', '--out=scripts', 'website/scripts directory'],
      ['--mode=preview', `--out=${tmpdir()}`, 'os.tmpdir() root'],
      ['--mode=preview', `--out=${join(tmpdir(), 'arbitrary-other-app-dir')}`, 'non-branchloom temp dir'],
      ['--mode=preview', `--out=${preExistingBranchloomDir}`, 'pre-existing branchloom-* temp dir without ownership marker'],
      ['--mode=preview', `--out=${prodDistDir}`, 'preview build targeting production dist/'],
      ['--mode=production', `--out=${previewDistDir}`, 'production build targeting dist-preview/'],
      ['--mode=preview', `--out=${linkPath}`, 'symlink / Windows junction target'],
      ['--mode=preview', `--out=${join(linkPath, 'nested')}`, 'nested path through symlink / Windows junction'],
    ];

    for (const [modeArg, outArg, label] of unsafeOutCases) {
      assertBuildFails(
        [modeArg, outArg],
        modeArg === '--mode=production' ? { SITE_URL: 'https://verify-branchloom-prod.org' } : {},
        `unsafe --out (${label})`,
      );
    }

    // Confirm ALL sentinel files survived untouched
    assert.equal(existsSync(victimFile), true, 'Victim sentinel file must remain intact after junction guard rejection');
    assert.equal(readFileSync(victimFile, 'utf8'), 'do-not-delete');
    assert.equal(existsSync(preExistingSentinel), true, 'Pre-existing branchloom-* sentinel file must survive untouched');
    assert.equal(readFileSync(preExistingSentinel, 'utf8'), 'must-survive');
    assert.equal(existsSync(preExistingNestedSentinel), true, 'Pre-existing branchloom-* nested sentinel must survive untouched');
    assert.equal(readFileSync(preExistingNestedSentinel, 'utf8'), 'must-survive-nested');

    // Confirm empty owned temp dir builds cleanly, writes marker, and allows clean rebuild
    runBuild(['--mode=preview', `--out=${ownedEmptyTempDir}`]);
    assert.equal(existsSync(join(ownedEmptyTempDir, '.branchloom-temp-build-marker')), true, 'Temp build must write ownership marker');
    assert.equal(existsSync(join(ownedEmptyTempDir, 'index.html')), true);
    runBuild(['--mode=preview', `--out=${ownedEmptyTempDir}`]);
    assert.equal(existsSync(join(ownedEmptyTempDir, 'index.html')), true);
  } finally {
    rmSync(preExistingBranchloomDir, { recursive: true, force: true });
    rmSync(ownedEmptyTempDir, { recursive: true, force: true });
  }
}

function checkSiteUrlValidation(tempProdOut) {
  const invalidSiteUrls = [
    ['', 'missing SITE_URL'],
    ['   ', 'whitespace SITE_URL'],
    ['http://verify-branchloom-prod.org', 'non-HTTPS SITE_URL'],
    ['https://localhost', 'localhost'],
    ['https://localhost:4173', 'localhost with port'],
    ['https://sub.localhost', 'subdomain of localhost'],
    ['https://localhost.localdomain', 'localhost.localdomain'],
    ['https://127.0.0.1', 'IPv4 loopback'],
    ['https://0.0.0.0', 'IPv4 unspecified'],
    ['https://192.168.1.10', 'IPv4 private'],
    ['https://10.0.0.5', 'IPv4 RFC1918'],
    ['https://8.8.8.8', 'IPv4 public literal'],
    ['https://2130706433', 'numeric IPv4 loopback'],
    ['https://[::1]', 'IPv6 loopback'],
    ['https://[2001:db8::1]', 'IPv6 literal'],
    ['https://[::ffff:127.0.0.1]', 'IPv4-mapped IPv6 loopback'],
    ['https://example.com', 'placeholder example.com'],
    ['https://sub.example.org', 'subdomain of example.org'],
    ['https://example.net', 'placeholder example.net'],
    ['https://branchloom.local', '.local TLD'],
    ['https://branchloom.test', '.test TLD'],
    ['https://branchloom.invalid', '.invalid TLD'],
    ['https://branchloom.internal', '.internal TLD'],
    ['https://branchloom.home.arpa', '.home.arpa'],
    ['https://your-domain.com', 'your-domain placeholder'],
    ['https://placeholder.dev', 'placeholder substring'],
    ['https://intranet', 'single-label hostname'],
    ['https://user:pass@verify-branchloom-prod.org', 'embedded credentials'],
    ['https://verify-branchloom-prod.org:8443', 'non-standard port'],
    ['https://verify-branchloom-prod.org/subpath', 'non-root subpath'],
    ['https://verify-branchloom-prod.org?a=1', 'query string'],
    ['https://verify-branchloom-prod.org#hash', 'URL fragment'],
  ];

  for (const [candidate, label] of invalidSiteUrls) {
    assertBuildFails(['--mode=production', `--out=${tempProdOut}`], { SITE_URL: candidate }, `SITE_URL: ${label}`);
  }
}

function checkHtmlQuality(html, route, { dir, mode, siteUrl, seenTrackEvents }) {
  const { visibleBreadcrumbs, ldBlocks } = inspectHtml(html, route);

  // Demo & Docs page-specific CSS/JS must ONLY load on their respective routes
  const isDemoRoute = route === '/demo/' || route.endsWith('/demo/');
  assert.equal(
    /\/assets\/demo(?:\.[0-9a-f]{8})?\.js/.test(html),
    isDemoRoute,
    `${route}: demo.js must load ONLY on /demo/ routes`,
  );
  assert.equal(
    /\/assets\/demo(?:\.[0-9a-f]{8})?\.css/.test(html),
    isDemoRoute,
    `${route}: demo.css must load ONLY on /demo/ routes`,
  );

  const isDocsRoute = route === '/docs/' || route.endsWith('/docs/');
  assert.equal(
    /\/assets\/docs-search(?:\.[0-9a-f]{8})?\.js/.test(html),
    isDocsRoute,
    `${route}: docs-search.js must load ONLY on /docs/ routes`,
  );
  assert.equal(
    /\/assets\/docs(?:\.[0-9a-f]{8})?\.css/.test(html),
    isDocsRoute,
    `${route}: docs.css must load ONLY on /docs/ routes`,
  );

  // Validate distinct tracking events and target alignment
  for (const match of html.matchAll(/<a\b([^>]*data-track="([^"]+)"[^>]*)>/gi)) {
    const attrs = match[1];
    const track = match[2];
    const hrefMatch = attrs.match(/\bhref="([^"]+)"/i);
    const href = hrefMatch ? hrefMatch[1] : '';
    assert.equal(ALLOWED_TRACK_EVENTS.has(track), true, `${route}: unexpected data-track="${track}"`);
    seenTrackEvents.add(track);
    if (track === 'download_page_click') {
      assert.ok(
        href === '/download/' || /^\/[a-z-]+\/download\/$/.test(href),
        `${route}: download_page_click must point to a localized /download/ route (got ${href})`,
      );
    } else if (track === 'installer_download_click') {
      assert.ok(href.endsWith('.exe'), `${route}: installer_download_click must point to installer .exe (got ${href})`);
    } else if (track === 'github_release_click') {
      assert.ok(href.includes('/releases/'), `${route}: github_release_click must point to GitHub releases (got ${href})`);
    } else if (track === 'github_repository_click') {
      assert.ok(href.startsWith('https://github.com/mschr703/branchloom'), `${route}: github_repository_click must point to GitHub repo (got ${href})`);
    }
  }

  // Unique title & description (script-aware length bounds for CJK vs Latin/Cyrillic)
  const isCjkRoute = route.startsWith('/zh-cn/') || route.startsWith('/ja/');
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  assert.ok(titleMatch, `${route}: missing <title>`);
  const title = titleMatch[1].trim();
  assert.ok(
    title.length >= (isCjkRoute ? 10 : 20) && title.length <= 95,
    `${route}: title length out of bounds (${title.length}): ${title}`,
  );

  const descMatch = html.match(/<meta name="description" content="([^"]+)"/i);
  assert.ok(descMatch, `${route}: missing meta description`);
  const desc = descMatch[1].trim();
  assert.ok(
    desc.length >= (isCjkRoute ? 25 : 45) && Array.from(desc.replace(/&(?:amp|lt|gt|quot|#39);/g, 'x')).length <= 160,
    `${route}: description length out of bounds (${desc.length})`,
  );

  // Exactly one H1 & no skipped heading levels
  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>/gi)].map((m) => Number(m[1]));
  assert.equal(headings.filter((h) => h === 1).length, 1, `${route}: expected exactly one <h1>`);
  for (let i = 1; i < headings.length; i += 1) {
    assert.ok(
      headings[i] <= headings[i - 1] + 1,
      `${route}: skipped heading level h${headings[i - 1]} -> h${headings[i]}`,
    );
  }

  // Visible prose without JavaScript
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  assert.ok(mainMatch, `${route}: missing <main> landmark`);
  const plainText = mainMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(plainText.length >= 120, `${route}: insufficient static HTML text without JS (${plainText.length} chars)`);

  // Every <img> has width, height, and alt
  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = match[1];
    assert.ok(/\balt="/i.test(attrs), `${route}: <img> missing alt attribute`);
    assert.ok(/\bwidth="/i.test(attrs) && /\bheight="/i.test(attrs), `${route}: <img> missing explicit width/height`);
  }

  // Internal links & asset references resolve to existing files in dist
  const localRefs = [...html.matchAll(/(?:href|src|srcset)="(\/[^"#?]*)(?:[#?][^"]*)?"/gi)].map((m) => m[1]);
  for (const ref of localRefs) {
    if (ref === '/') {
      assert.ok(existsSync(join(dir, 'index.html')), `${route}: broken ref ${ref}`);
      continue;
    }
    const clean = ref.replace(/^\/+/, '');
    const direct = join(dir, clean);
    const asDir = join(dir, clean, 'index.html');
    assert.ok(existsSync(direct) || existsSync(asDir), `${route}: broken internal link or asset ${ref}`);
  }

  // Anti-slop & design no-go checks on visible content
  const bannedPatterns = [
    /\brevolutionary\b/i,
    /\bnext-gen\b/i,
    /\bunleash\b/i,
    /\bsupercharge\b/i,
    /\bgame-changer\b/i,
    /\bHTTP\s+200\b/,
    /\bPAGE_01\b/,
    /\bSYSTEM\s+ONLINE\b/,
    /\b0x[0-9a-f]{2,}\b/i,
  ];
  for (const pattern of bannedPatterns) {
    assert.equal(pattern.test(plainText), false, `${route}: banned copy or hacker-decor cliché matched ${pattern}`);
  }

  // Robots, canonical, OG, JSON-LD per mode
  const is404 = route === '/404.html';
  if (mode === 'preview' || is404) {
    assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'), `${route}: expected noindex, nofollow`);
    assert.equal(html.includes('rel="canonical"'), false, `${route}: unexpected canonical on preview/404 page`);
  } else {
    assert.ok(html.includes('<meta name="robots" content="index, follow, max-image-preview:large">'), `${route}: expected indexable page with large previews`);
    assert.ok(html.includes(`<link rel="canonical" href="${siteUrl}${route}">`), `${route}: missing/mismatched canonical`);
    assert.ok(html.includes(`<meta property="og:url" content="${siteUrl}${route}">`), `${route}: missing og:url`);
    assert.ok(html.includes(`<meta property="og:image" content="${siteUrl}/assets/og-image.png">`), `${route}: missing og:image`);

    // Validate 2026 Google & Schema.org compliance: no deprecated FAQPage rich results, no fabricated prices/ratings/reviews, exact BreadcrumbList parity
    const forbiddenKeys = new Set(['aggregateRating', 'offers', 'review']);
    assert.ok(ldBlocks.length >= 1, `${route}: expected at least 1 JSON-LD schema`);
    const ofType = type => ldBlocks.filter(block => block['@type'] === type);
    const pages = ofType('WebPage');
    assert.equal(pages.length, 1, `${route}: expected a single WebPage`);
    const [page] = pages;
    assert.equal(page.url, siteUrl + route);
    assert.equal(page['@id'], page.url + '#webpage');
    assert.equal(page.isPartOf['@id'], siteUrl + '/#website');
    assert.equal(page.about['@id'], siteUrl + '/#software');
    assert.equal(page.inLanguage, html.match(/<html lang="([^"]+)"/)?.[1]);
    assert.equal(escapeHtml(page.name), title);
    assert.equal(escapeHtml(page.description), desc);
    assert.equal(ofType('WebSite').length, route === '/' ? 1 : 0);
    if (route === '/') assert.equal(ofType('WebSite')[0]['@id'], page.isPartOf['@id']);
    const apps = ofType('SoftwareApplication');
    assert.equal(apps.length, route === '/' ? 1 : 0);
    if (route === '/') {
      const release = JSON.parse(readFileSync(releaseJsonPath, 'utf8'));
      assert.equal(apps[0]['@id'], page.about['@id']);
      assert.equal(apps[0].softwareVersion, release.version);
      assert.equal(apps[0].downloadUrl, release.installerUrl);
      assert.equal(apps[0].releaseNotes, release.releaseNotesUrl);
    }

    let sawBreadcrumbSchema = false;

    for (const parsed of ldBlocks) {
      assert.equal(parsed['@context'], 'https://schema.org', `${route}: invalid JSON-LD @context`);
      assert.notEqual(
        parsed['@type'],
        'FAQPage',
        `${route}: FAQPage JSON-LD retired by Google in May 2026; keep Q&A in visible HTML only`,
      );
      const forbiddenHit = hasForbiddenSchemaKey(parsed, forbiddenKeys);
      assert.equal(forbiddenHit, null, `${route}: forbidden unverified schema field "${forbiddenHit}"`);

      if (parsed['@type'] === 'BreadcrumbList') {
        sawBreadcrumbSchema = true;
        const schemaNames = parsed.itemListElement.map((item) => item.name);
        assert.deepEqual(
          schemaNames,
          visibleBreadcrumbs,
          `${route}: BreadcrumbList JSON-LD must match visible breadcrumb trail`,
        );
        parsed.itemListElement.forEach((item, idx) => {
          assert.equal(item.position, idx + 1, `${route}: BreadcrumbList positions must be sequential from 1`);
        });
      }
    }

    if (visibleBreadcrumbs.length >= 2) {
      assert.equal(sawBreadcrumbSchema, true, `${route}: subpage with visible breadcrumb missing BreadcrumbList JSON-LD`);
    }
  }

  return { title, desc };
}

async function checkHttpServer(distDir) {
  const port = 4189;
  const serverProc = spawn(process.execPath, [previewScript], {
    cwd: websiteRoot,
    env: { ...process.env, PORT: String(port), PREVIEW_DIST: distDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Preview server startup timeout')), 8000);
    serverProc.stdout.on('data', (chunk) => {
      if (chunk.toString('utf8').includes('listening at')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    serverProc.on('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`Preview server exited early with code ${code}`));
    });
  });

  try {
    for (const route of EXPECTED_ROUTES) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`);
      assert.equal(res.status, 200, `Expected HTTP 200 for ${route}, got ${res.status}`);
      const body = await res.text();
      assert.ok(body.includes('<main id="main">'), `Route ${route} missing main content over HTTP`);
    }
    const missing = await fetch(`http://127.0.0.1:${port}/non-existent-route-check/`);
    assert.equal(missing.status, 404, `Expected HTTP 404 for unknown route, got ${missing.status}`);
    const missingBody = await missing.text();
    assert.ok(missingBody.includes('Page not found'), '404 response should render custom 404 page');
    assert.ok(missingBody.includes('href="/demo/"'), '404 page must link to interactive demo');

    // Nested unknown path must also return real HTTP 404
    const nestedMissing = await fetch(`http://127.0.0.1:${port}/integrations/does-not-exist/nested/`);
    assert.equal(nestedMissing.status, 404, `Expected HTTP 404 for nested unknown route, got ${nestedMissing.status}`);

    // Canonical trailing-slash 301 redirect check
    const noSlash = await fetch(`http://127.0.0.1:${port}/download`, { redirect: 'manual' });
    assert.equal(noSlash.status, 301, `Expected HTTP 301 for /download without trailing slash, got ${noSlash.status}`);
    assert.equal(noSlash.headers.get('location'), '/download/', '301 redirect must point to canonical /download/');

    const nestedNoSlash = await fetch(`http://127.0.0.1:${port}/integrations/codex`, { redirect: 'manual' });
    assert.equal(nestedNoSlash.status, 301, 'Expected HTTP 301 for /integrations/codex without trailing slash');
    assert.equal(nestedNoSlash.headers.get('location'), '/integrations/codex/');

    const robotsRes = await fetch(`http://127.0.0.1:${port}/robots.txt`);
    assert.equal(robotsRes.status, 200, 'robots.txt must return 200');
    const llmsRes = await fetch(`http://127.0.0.1:${port}/llms.txt`);
    assert.equal(llmsRes.status, 200, 'llms.txt must return 200');
    const oflRes = await fetch(`http://127.0.0.1:${port}/assets/fonts/OFL-1.1.txt`);
    assert.equal(oflRes.status, 200, 'SIL OFL 1.1 font license must return 200');
  } finally {
    serverProc.kill();
  }
}

async function main() {
  // Capture pre-check snapshots of dist/ and dist-preview/ so we prove check-site NEVER modifies them
  const beforeProdDist = snapshotDirectory(prodDistDir);
  const beforePreviewDist = snapshotDirectory(previewDistDir);

  const tempWorkDir = mkdtempSync(join(tmpdir(), 'branchloom-site-check-'));
  const tempPreviewOut = join(tempWorkDir, 'preview');
  const tempProdOut = join(tempWorkDir, 'prod');

  try {
    console.log('1. Validating release.json & changelog snapshot single source of truth & strict SHA-256 sync regressions...');
    const release = checkReleaseSingleSourceOfTruth(tempWorkDir);
    checkChangelogSyncRegressions(tempWorkDir, release);

    console.log('2. Testing safe build output-directory & symlink/junction guards...');
    checkUnsafeOutputDirectoryGuards(tempWorkDir);

    console.log('3. Testing comprehensive production SITE_URL guards (IPv4, IPv6, loopback, placeholders, URL parts)...');
    checkSiteUrlValidation(tempProdOut);

    console.log('4. Testing CSS anti-slop discipline...');
    for (const cssFile of ['styles.css', 'demo.css', 'docs.css']) {
      const css = readFileSync(join(websiteRoot, 'src', 'styles', cssFile), 'utf8');
      assert.equal(/radial-gradient|linear-gradient/i.test(css), false, `${cssFile}: decorative gradients are disallowed`);
      assert.equal(/#7c3aed|#6366f1|#a855f7|indigo/i.test(css), false, `${cssFile}: generic purple/indigo AI palette forbidden`);
    }

    console.log('5. Building and auditing preview build in isolated temp dir (noindex)...');
    runBuild(['--mode=preview', `--out=${tempPreviewOut}`]);
    const previewRobots = readFileSync(join(tempPreviewOut, 'robots.txt'), 'utf8');
    assert.ok(previewRobots.includes('Disallow: /'), 'Preview robots.txt must disallow indexing');
    assert.equal(existsSync(join(tempPreviewOut, 'sitemap.xml')), false, 'Preview build must not emit public sitemap.xml');
    assert.equal(existsSync(join(tempPreviewOut, 'assets', 'fonts', 'OFL-1.1.txt')), true, 'Preview build must bundle SIL OFL 1.1 font license');

    const previewTrackEvents = new Set();
    for (const route of [...EXPECTED_ROUTES, '/404.html']) {
      const html = readRouteHtml(tempPreviewOut, route);
      checkHtmlQuality(html, route, { dir: tempPreviewOut, mode: 'preview', siteUrl: null, seenTrackEvents: previewTrackEvents });
    }
    for (const expectedEv of ALLOWED_TRACK_EVENTS) {
      assert.equal(previewTrackEvents.has(expectedEv), true, `Missing expected distinct tracking event "${expectedEv}"`);
    }

    console.log('6. Testing live localhost HTTP server (200 routes, 301 redirects, real 404)...');
    await checkHttpServer(tempPreviewOut);

    console.log('7. Building and auditing production SEO/GEO output in isolated temp dir...');
    const testProdOrigin = 'https://verify-branchloom-prod.org';
    // Also verify trailing-slash SITE_URL normalizes cleanly
    runBuild(['--mode=production', `--out=${tempProdOut}`], { SITE_URL: `${testProdOrigin}/` });
    const titles = new Set();
    const descriptions = new Set();
    const prodTrackEvents = new Set();

    for (const route of [...EXPECTED_ROUTES, '/404.html']) {
      const html = readRouteHtml(tempProdOut, route);
      const { title, desc } = checkHtmlQuality(html, route, {
        dir: tempProdOut,
        mode: 'production',
        siteUrl: testProdOrigin,
        seenTrackEvents: prodTrackEvents,
      });
      if (route !== '/404.html') {
        assert.equal(titles.has(title), false, `Duplicate <title> detected: ${title}`);
        assert.equal(descriptions.has(desc), false, `Duplicate meta description detected: ${desc}`);
        titles.add(title);
        descriptions.add(desc);
      }
    }

    const sitemap = readFileSync(join(tempProdOut, 'sitemap.xml'), 'utf8');
    for (const route of EXPECTED_ROUTES) {
      assert.ok(sitemap.includes(`<loc>${testProdOrigin}${route}</loc>`), `sitemap.xml missing ${route}`);
    }
    assert.equal(sitemap.includes('404.html'), false, 'sitemap.xml must exclude 404.html');
    assert.equal(sitemap.includes('branchloom-docs-offline.html'), false, 'sitemap.xml must exclude offline docs HTML export');

    // Verify ALL 8 localized offline docs HTML exports are standalone, noindex, UTF-8, embedded data-URIs, and excluded from sitemap
    for (const offEntry of getAllOfflineDocsEntries()) {
      assert.equal(sitemap.includes(offEntry.route), false, `sitemap.xml must exclude ${offEntry.route}`);
      const offDiskPath = join(tempProdOut, ...offEntry.route.replace(/^\/+/, '').split('/'));
      assert.equal(existsSync(offDiskPath), true, `Missing standalone offline docs HTML export ${offEntry.route}`);
      const offlineHtml = readFileSync(offDiskPath, 'utf8');
      assert.ok(offlineHtml.includes(`<html lang="${offEntry.htmlLang}">`), `${offEntry.route}: expected <html lang="${offEntry.htmlLang}">`);
      assert.ok(offlineHtml.includes('<meta charset="utf-8">'), `${offEntry.route}: expected UTF-8 meta charset`);
      assert.ok(offlineHtml.includes('<meta name="robots" content="noindex, nofollow">'), `${offEntry.route}: must be noindex`);
      assert.ok(offlineHtml.includes('data:image/webp;base64,'), `${offEntry.route}: must embed images as data URIs`);
      assert.equal(/src="https?:\/\//i.test(offlineHtml), false, `${offEntry.route}: must not reference remote image/script URLs`);
      assert.equal(/src="\/assets\//i.test(offlineHtml), false, `${offEntry.route}: must not depend on server /assets/ paths`);
    }

    // Verify local docs search indexes exist for EVERY published language, are valid JSON,
    // AND every localized suggestion chip matches >= 1 section in its own language index!
    const publishedLangs = getPublishedLanguages();
    for (const lang of publishedLangs) {
      const idxFiles = readdirSync(join(tempProdOut, 'assets')).filter((f) =>
        new RegExp(`^search-index-${lang.code}\\.[0-9a-f]{8}\\.json$`).test(f),
      );
      assert.equal(idxFiles.length, 1, `Expected exactly one hashed docs search index for ${lang.code}`);
      const parsedIndex = JSON.parse(readFileSync(join(tempProdOut, 'assets', idxFiles[0]), 'utf8'));
      assert.ok(Array.isArray(parsedIndex) && parsedIndex.length >= 15, `Docs search index (${lang.code}) must include >= 15 sections`);
      for (const field of ['id', 'href']) {
        assert.equal(new Set(parsedIndex.map(item => item[field])).size, parsedIndex.length,
          `Every ${lang.code} docs search result needs its own ${field}`);
      }
      for (const item of parsedIndex.filter(item => !item.external)) {
        assert.equal(item.href, `${lang.prefix}/docs/#${item.id}`, `Wrong search destination: ${item.id}`);
      }

      const bundle = getLocaleBundle(lang.code);
      for (const term of bundle.docsHub.searchUi.suggestions || []) {
        const tok = term.toLowerCase();
        const hit = parsedIndex.some(
          (item) =>
            (item.title || '').toLowerCase().includes(tok) ||
            (item.category || '').toLowerCase().includes(tok) ||
            (item.keywords || '').toLowerCase().includes(tok),
        );
        assert.equal(hit, true, `Localized docs suggestion "${term}" (${lang.code}) must match >= 1 entry in search-index-${lang.code}`);
      }
    }

    // Verify full i18n parity across ALL 80 routes: <html lang>, reciprocal hreflang + x-default,
    // exact sibling language-switcher targets, footer signing localization, changelog summaries & fallbacks,
    // localized offline docs links, localized demo runtime config, and product-fact parity
    const routeEntries = getPublishedRouteEntries();
    for (const entry of routeEntries) {
      const html = readRouteHtml(tempProdOut, entry.route);
      const langDef = publishedLangs.find((l) => l.code === entry.lang);
      assert.ok(html.includes(`<html lang="${entry.htmlLang}">`), `${entry.route}: expected <html lang="${entry.htmlLang}">`);
      assert.equal(/\b(?:TODO:|FIXME|TBD|LOREM IPSUM)\b/.test(html), false, `${entry.route}: placeholder marker detected`);

      if (entry.lang !== 'en') {
        // Guard against English footer signing status leaking into non-EN footers
        assert.equal(
          html.includes(`(${release.publishedAt}, unsigned)`),
          false,
          `${entry.route}: untranslated English footer signing status leaked`,
        );
      }

      if (publishedLangs.length > 1) {
        const expectedAlts = getHreflangAlternates(entry.basePath);
        for (const alt of expectedAlts) {
          const tag = `<link rel="alternate" hreflang="${alt.hreflang}" href="${testProdOrigin}${alt.route}">`;
          assert.ok(html.includes(tag), `${entry.route}: missing reciprocal hreflang tag ${tag}`);
        }
        assert.ok(html.includes('class="lang-switcher"'), `${entry.route}: missing language switcher`);

        // Verify language switcher links map to exact localized sibling route for EVERY published language
        for (const targetLang of publishedLangs) {
          const expectedHref = localizeRoute(targetLang, entry.basePath);
          const expectedCurrent = targetLang.code === entry.lang ? ' aria-current="true"' : '';
          const switcherLink = `<a href="${expectedHref}" hreflang="${targetLang.hreflang}" lang="${targetLang.hreflang}"${expectedCurrent}>`;
          assert.ok(html.includes(switcherLink), `${entry.route}: missing exact language-switcher sibling link ${switcherLink}`);
        }
      }

      if (entry.key === 'docs') {
        assert.ok(html.includes('Trello'), `${entry.route}: missing Trello import guidance`);
        const expectedOffHref = getOfflineDocsRoute(langDef);
        assert.ok(html.includes(`href="${expectedOffHref}"`), `${entry.route}: must link to localized offline docs ${expectedOffHref}`);
      }

      if (entry.key === 'demo') {
        const cfgMatch = html.match(/<script type="application\/json" id="demo-config">([\s\S]*?)<\/script>/);
        assert.ok(cfgMatch, `${entry.route}: missing demo-config JSON`);
        const demoCfg = JSON.parse(cfgMatch[1]);
        assert.ok(demoCfg.ui?.runtime?.boardModeAria, `${entry.route}: missing localized demo runtime strings`);
        if (entry.lang !== 'en') {
          assert.notEqual(demoCfg.ui.runtime.boardModeAria, 'Board display mode', `${entry.route}: untranslated demo runtime boardModeAria`);
          assert.notEqual(demoCfg.ui.runtime.noAiManual, 'No AI (manual)', `${entry.route}: untranslated demo runtime noAiManual`);
        }
      }

      if (entry.key === 'changelog') {
        assert.ok(html.includes(release.tag), `${entry.route}: changelog missing latest tag ${release.tag}`);
        assert.ok(html.includes(release.installerName), `${entry.route}: changelog missing exact installer filename`);
        assert.ok(html.includes(release.installerSha256), `${entry.route}: changelog missing exact SHA-256`);
        if (entry.lang !== 'de') {
          // v0.1.25 original notes are German; non-DE pages must include translated summary + accessible original in lang="de"
          assert.ok(html.includes('class="release-original"'), `${entry.route}: changelog missing collapsible original release notes`);
          assert.ok(html.includes('lang="de"'), `${entry.route}: changelog missing lang="de" marker on German original notes`);
        }
        if (entry.lang !== 'en') {
          assert.ok(html.includes('lang="en"'), `${entry.route}: changelog missing lang="en" marker on English v0.1.20 original notes`);
        }
      }

      if (entry.basePath === '/multi-agent-orchestration/') {
        assert.ok(html.includes('id="codex-claude-worktrees"'));
        for (const target of ['/integrations/codex/', '/integrations/claude-code/', '/demo/']) {
          assert.ok(html.includes(`href="${localizeRoute(langDef, target)}"`), `${entry.route}: missing ${target}`);
        }
      }
      if (entry.basePath === '/compare/') {
        const workflow = localizeRoute(langDef, '/multi-agent-orchestration/');
        assert.ok(html.includes(`href="${workflow}#codex-claude-worktrees"`));
      }
      // Product-fact parity on every language's /download/
      if (entry.key === 'download') {
        assert.ok(html.includes('id="verify-installer"'));
        assert.ok(html.includes(`Get-FileHash -LiteralPath '.\\${release.installerName}' -Algorithm SHA256`));
        assert.ok(html.includes(release.tag), `${entry.route}: missing release tag ${release.tag}`);
        assert.ok(html.includes(release.installerSha256), `${entry.route}: missing exact SHA-256 ${release.installerSha256}`);
        assert.ok(html.includes('PolyForm Noncommercial'), `${entry.route}: missing PolyForm Noncommercial license name`);
        assert.ok(html.includes('Windows 11'), `${entry.route}: missing Windows 11 platform fact`);
      }
    }

    // Changelog translation fallback safety: mutated or future releases NEVER inherit stale translations
    const staleFallback = resolveReleaseLocalization(
      { tag: 'v0.1.25', summary: 'Updated official release notes that differ from hash.', highlights: [] },
      'ja',
    );
    assert.equal(staleFallback.kind, 'fallback-original', 'Edited release text must fall back to original instead of reusing mismatched translation');
    assert.equal(staleFallback.originalLang, 'en');
    const futureFallback = resolveReleaseLocalization(
      { tag: 'v0.1.99', summary: 'Brand new future release notes.', highlights: ['Added verified feature X'] },
      'de',
    );
    assert.equal(futureFallback.kind, 'fallback-original', 'Future release without translation must fall back cleanly to marked original notes');
    const emptyRel = resolveReleaseLocalization({ tag: 'v0.1.22', summary: '', highlights: [] }, 'ja');
    assert.equal(emptyRel.kind, 'empty', 'Release without notes must stay empty without invented copy');

    const prodRobots = readFileSync(join(tempProdOut, 'robots.txt'), 'utf8');
    assert.ok(prodRobots.includes('User-agent: Googlebot'), 'robots.txt must mention Googlebot');
    assert.ok(prodRobots.includes('User-agent: Bingbot'), 'robots.txt must mention Bingbot');
    assert.ok(prodRobots.includes('User-agent: OAI-SearchBot'), 'robots.txt must mention OAI-SearchBot');
    assert.ok(prodRobots.includes('User-agent: GPTBot\nDisallow: /'), 'robots.txt must disallow GPTBot by default');
    assert.ok(prodRobots.includes(`Sitemap: ${testProdOrigin}/sitemap.xml`), 'robots.txt must point to sitemap.xml');

    const llmsTxt = readFileSync(join(tempProdOut, 'llms.txt'), 'utf8');
    for (const route of EN_BASE_ROUTES) {
      assert.ok(llmsTxt.includes(`${testProdOrigin}${route}`), `llms.txt missing canonical EN route ${route}`);
    }
    assert.ok(llmsTxt.includes(release.tag), `llms.txt must reference verified release tag ${release.tag}`);

    const prodHome = readRouteHtml(tempProdOut, '/');
    assert.ok(prodHome.includes('"@type":"WebSite"'), 'Homepage must include WebSite JSON-LD');
    assert.ok(prodHome.includes('"@type":"SoftwareApplication"'), 'Homepage must include SoftwareApplication JSON-LD');
    assert.ok(prodHome.includes('/assets/media/atlas-board.webp'), 'Homepage hero must serve WebP still first');
    assert.ok(/\/assets\/styles\.[0-9a-f]{8}\.css/.test(prodHome), 'Homepage must link content-hashed styles.css');
    assert.ok(/\/assets\/site\.[0-9a-f]{8}\.js/.test(prodHome), 'Homepage must link content-hashed site.js');
    assert.ok(existsSync(join(tempProdOut, 'assets', 'media', 'atlas-board.webp')), 'WebP asset must exist in dist');
    assert.ok(existsSync(join(tempProdOut, 'assets', 'fonts', 'OFL-1.1.txt')), 'Production build must bundle SIL OFL 1.1 font license');

    console.log('7b. Verifying deterministic SHA-256 asset hashing (stability + mutation sensitivity)...');
    checkContentHashingRegressions(tempWorkDir, tempProdOut, testProdOrigin);

    // Verify IndexNow domain isolation, CLI fail-safe, baseline validation, mocked submit & secret redaction (100% offline!)
    console.log('7c. Verifying IndexNow domain isolation, CLI fail-safe, baseline guards & mocked submit...');
    const indexNowScript = join(__dirname, 'indexnow.mjs');
    const baselineFile = join(tempWorkDir, 'indexnow-baseline.json');
    const fakeSecretKey = 'secret-indexnow-test-token-987654';

    // P1-4 CLI Fail-Safe negative tests
    assert.throws(() => parseIndexNowArgs(['--dry-run', '--submit']), /conflicting/i, '--dry-run and --submit together MUST fail');
    assert.throws(() => parseIndexNowArgs(['--submit', '--dry-run']), /conflicting/i, '--submit and --dry-run together MUST fail');
    assert.throws(() => parseIndexNowArgs(['--unknown-flag']), /unknown CLI argument/i, 'Unknown CLI flag MUST fail');
    assert.throws(() => parseIndexNowArgs(['']), /empty CLI argument/i, 'Empty CLI arg MUST fail');
    assert.throws(() => parseIndexNowArgs(['--dist=']), /must not be empty/i, 'Empty --dist= MUST fail');
    assert.throws(() => parseIndexNowArgs(['--baseline=']), /must not be empty/i, 'Empty --baseline= MUST fail');
    assert.throws(() => parseIndexNowArgs(['--dry-run', '--dry-run']), /duplicate/i, 'Duplicate --dry-run MUST fail');
    assert.throws(() => parseIndexNowArgs(['--submit', '--submit']), /duplicate/i, 'Duplicate --submit MUST fail');

    // Confirm CLI subprocess ALSO rejects --dry-run --submit immediately (even without INDEXNOW_KEY!)
    let conflictCliFailed = false;
    try {
      execFileSync(process.execPath, [indexNowScript, '--dry-run', '--submit', `--dist=${tempProdOut}`], {
        cwd: websiteRoot,
        stdio: 'pipe',
      });
    } catch {
      conflictCliFailed = true;
    }
    assert.equal(conflictCliFailed, true, 'CLI subprocess must fail immediately on --dry-run --submit');

    // Default (no --submit flag) MUST stay in dry-run, perform 0 network calls, and NOT create baseline
    let mockFetchCalls = 0;
    const blockingFetch = async () => {
      mockFetchCalls += 1;
      throw new Error('Network call forbidden during dry-run');
    };
    const defaultDryRes = await runIndexNow([`--dist=${tempProdOut}`, `--baseline=${baselineFile}`], {
      env: { INDEXNOW_KEY: fakeSecretKey },
      fetchImpl: blockingFetch,
    });
    assert.equal(defaultDryRes.mode, 'dry-run');
    assert.equal(defaultDryRes.firstRun, true);
    assert.equal(mockFetchCalls, 0, 'Dry-run must make 0 network requests');
    assert.equal(existsSync(baselineFile), false, 'Dry-run must NEVER create baseline file');

    // First run via CLI subprocess (secret redaction check)
    const dryRun1Raw = execFileSync(
      process.execPath,
      [indexNowScript, '--dry-run', `--dist=${tempProdOut}`, `--baseline=${baselineFile}`],
      { cwd: websiteRoot, env: { ...process.env, INDEXNOW_KEY: fakeSecretKey }, encoding: 'utf8' },
    );
    assert.equal(dryRun1Raw.includes(fakeSecretKey), false, 'IndexNow dry-run must NEVER leak INDEXNOW_KEY in output');
    assert.equal(existsSync(baselineFile), false, 'IndexNow dry-run must NEVER create or overwrite baseline file');
    const dryRun1 = JSON.parse(dryRun1Raw);
    assert.equal(dryRun1.mode, 'dry-run');
    assert.equal(dryRun1.firstRun, true, 'First run without baseline must set firstRun=true');
    assert.equal(dryRun1.added.length, EXPECTED_ROUTES.length);
    assert.equal(dryRun1.urlCount, EXPECTED_ROUTES.length);

    // Build valid baseline from current production output
    const baselineHashes = {};
    for (const r of EXPECTED_ROUTES) {
      const fullUrl = `${testProdOrigin}${r}`;
      baselineHashes[fullUrl] = computeStablePageHash(tempProdOut, fullUrl);
    }
    const baselinePayload = JSON.stringify(
      { origin: testProdOrigin, host: 'verify-branchloom-prod.org', updatedAt: '2026-12-18T00:00:00Z', hashes: baselineHashes },
      null,
      2,
    );
    writeFileSync(baselineFile, baselinePayload, 'utf8');

    // Second run without content changes -> 0 submit URLs
    const dryRunUnchanged = await runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${baselineFile}`], {
      fetchImpl: blockingFetch,
    });
    assert.equal(dryRunUnchanged.firstRun, false);
    assert.equal(dryRunUnchanged.urlCount, 0, 'Unchanged site must report 0 URLs to submit');
    assert.equal(dryRunUnchanged.unchangedCount, EXPECTED_ROUTES.length);

    // P0-3 Negative 1: Foreign baseline domain -> MUST refuse (and NEVER alter baseline!)
    const foreignBaselinePath = join(tempWorkDir, 'indexnow-foreign-baseline.json');
    const foreignBaselineText = JSON.stringify({
      origin: 'https://old-other-domain.org',
      host: 'old-other-domain.org',
      updatedAt: '2026-12-01T00:00:00Z',
      hashes: { 'https://old-other-domain.org/removed-old/': 'a'.repeat(64) },
    });
    writeFileSync(foreignBaselinePath, foreignBaselineText, 'utf8');
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${foreignBaselinePath}`], { fetchImpl: blockingFetch }),
      /does not match current build/i,
      'Foreign baseline domain must be rejected',
    );
    assert.equal(readFileSync(foreignBaselinePath, 'utf8'), foreignBaselineText, 'Failed run must leave foreign baseline untouched');

    // P0-3 Negative 2: Mixed domains inside same baseline (matching host field, 1 foreign URL key) -> MUST refuse
    const mixedBaselinePath = join(tempWorkDir, 'indexnow-mixed-baseline.json');
    writeFileSync(
      mixedBaselinePath,
      JSON.stringify({
        origin: testProdOrigin,
        host: 'verify-branchloom-prod.org',
        hashes: { ...baselineHashes, 'https://other-host.org/': 'b'.repeat(64) },
      }),
      'utf8',
    );
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${mixedBaselinePath}`], { fetchImpl: blockingFetch }),
      /foreign-domain URL/i,
      'Mixed-domain baseline must be rejected',
    );

    // P0-3 Negative 3: Removed URL belonging to a foreign domain -> MUST refuse
    const foreignRemovedBaselinePath = join(tempWorkDir, 'indexnow-foreign-removed.json');
    writeFileSync(
      foreignRemovedBaselinePath,
      JSON.stringify({
        host: 'verify-branchloom-prod.org',
        hashes: { ...baselineHashes, 'https://stale-foreign.org/deleted-page/': 'c'.repeat(64) },
      }),
      'utf8',
    );
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${foreignRemovedBaselinePath}`], { fetchImpl: blockingFetch }),
      /foreign-domain URL/i,
      'Foreign removed URL in baseline must be rejected',
    );

    // P0-3 Negative 4: Invalid stored SHA-256 hash -> MUST refuse
    const badHashBaselinePath = join(tempWorkDir, 'indexnow-bad-hash.json');
    writeFileSync(
      badHashBaselinePath,
      JSON.stringify({
        origin: testProdOrigin,
        host: 'verify-branchloom-prod.org',
        hashes: { ...baselineHashes, [`${testProdOrigin}/`]: 'not-a-valid-sha256-digest' },
      }),
      'utf8',
    );
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${badHashBaselinePath}`], { fetchImpl: blockingFetch }),
      /invalid stored SHA-256 hash/i,
      'Invalid SHA-256 in baseline must be rejected',
    );

    // P0-3 Negative 5: Corrupted JSON file -> MUST refuse
    const corruptBaselinePath = join(tempWorkDir, 'indexnow-corrupt.json');
    writeFileSync(corruptBaselinePath, '{ "host": "verify-branchloom-prod.org", broken', 'utf8');
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempProdOut}`, `--baseline=${corruptBaselinePath}`], { fetchImpl: blockingFetch }),
      /corrupted baseline JSON/i,
      'Corrupted JSON baseline must be rejected',
    );

    // Positive: One genuinely changed page -> submits ONLY that 1 URL
    const oneChangedDist = join(tempWorkDir, 'indexnow-one-changed');
    cpSync(tempProdOut, oneChangedDist, { recursive: true });
    writeFileSync(
      join(oneChangedDist, 'compare', 'index.html'),
      `${readFileSync(join(oneChangedDist, 'compare', 'index.html'), 'utf8')}\n<!-- one edit -->`,
      'utf8',
    );
    const dryOneChanged = await runIndexNow(['--dry-run', `--dist=${oneChangedDist}`, `--baseline=${baselineFile}`], {
      fetchImpl: blockingFetch,
    });
    assert.deepEqual(dryOneChanged.changed, [`${testProdOrigin}/compare/`]);
    assert.deepEqual(dryOneChanged.added, []);
    assert.deepEqual(dryOneChanged.removed, []);
    assert.equal(dryOneChanged.urlCount, 1);

    // Positive: One removed page of the SAME domain -> submits ONLY that removed URL
    const oneRemovedDist = join(tempWorkDir, 'indexnow-one-removed');
    cpSync(tempProdOut, oneRemovedDist, { recursive: true });
    writeFileSync(
      join(oneRemovedDist, 'sitemap.xml'),
      readFileSync(join(oneRemovedDist, 'sitemap.xml'), 'utf8').replace(
        new RegExp(`\\s*<url>\\s*<loc>${testProdOrigin}/changelog/</loc>[\\s\\S]*?</url>`),
        '',
      ),
      'utf8',
    );
    const dryOneRemoved = await runIndexNow(['--dry-run', `--dist=${oneRemovedDist}`, `--baseline=${baselineFile}`], {
      fetchImpl: blockingFetch,
    });
    assert.deepEqual(dryOneRemoved.removed, [`${testProdOrigin}/changelog/`]);
    assert.deepEqual(dryOneRemoved.added, []);
    assert.deepEqual(dryOneRemoved.changed, []);
    assert.equal(dryOneRemoved.urlCount, 1);
    assert.equal(readFileSync(baselineFile, 'utf8'), baselinePayload, 'Dry-run must leave baseline byte-for-byte unchanged');

    // Mocked authorized --submit (HTTP 500 failure must redact key AND leave baseline untouched; HTTP 200 updates baseline!)
    const submitBaselinePath = join(tempWorkDir, 'indexnow-submit-baseline.json');
    writeFileSync(submitBaselinePath, baselinePayload, 'utf8');
    await assert.rejects(
      () =>
        runIndexNow(['--submit', `--dist=${oneChangedDist}`, `--baseline=${submitBaselinePath}`], {
          env: { INDEXNOW_KEY: fakeSecretKey },
          fetchImpl: async () => ({
            ok: false,
            status: 500,
            text: async () => `Upstream error echoing ${fakeSecretKey}`,
          }),
        }),
      (err) => {
        assert.equal(err.message.includes(fakeSecretKey), false, 'Error message must redact INDEXNOW_KEY');
        assert.ok(err.message.includes('<REDACTED>'));
        return true;
      },
    );
    assert.equal(readFileSync(submitBaselinePath, 'utf8'), baselinePayload, 'Failed submit must NOT modify baseline');

    let capturedSubmitBody = null;
    const submitOk = await runIndexNow(['--submit', `--dist=${oneChangedDist}`, `--baseline=${submitBaselinePath}`], {
      env: { INDEXNOW_KEY: fakeSecretKey },
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://api.indexnow.org/IndexNow');
        capturedSubmitBody = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => '' };
      },
    });
    assert.equal(submitOk.submitted, true);
    assert.deepEqual(capturedSubmitBody.urlList, [`${testProdOrigin}/compare/`]);
    assert.equal(capturedSubmitBody.host, 'verify-branchloom-prod.org');
    assert.notEqual(readFileSync(submitBaselinePath, 'utf8'), baselinePayload, 'Successful authorized submit must update baseline');

    // Preview build without sitemap.xml must still fail
    await assert.rejects(
      () => runIndexNow(['--dry-run', `--dist=${tempPreviewOut}`], { fetchImpl: blockingFetch }),
      /missing .*sitemap\.xml/i,
      'IndexNow must refuse preview build without sitemap.xml',
    );

    assert.ok(getPublishedLanguages().length >= 1);

    console.log('7d. Verifying release-package origin confirmation & all 9 sitemap regression scenarios...');
    // Prepare a clean copy of tempProdOut WITHOUT .branchloom-temp-build-marker (simulating real dist/)
    const cleanReleaseCopy = join(tempWorkDir, 'clean-release-pkg');
    cpSync(tempProdOut, cleanReleaseCopy, { recursive: true });
    rmSync(join(cleanReleaseCopy, '.branchloom-temp-build-marker'), { force: true });

    // P0-1 CLI arg guards
    assert.throws(() => parseReleaseCheckArgs(['--unknown-flag']), /Unknown CLI argument/i);
    assert.throws(() => parseReleaseCheckArgs(['--expected-origin=']), /must not be empty/i);
    assert.throws(() => parseReleaseCheckArgs(['--expected-origin=https://a.org', '--expected-origin=https://b.org']), /Duplicate/i);

    // P0-1 Positive: structure-only check (no SITE_URL / no --expected-origin) passes with originConfirmed=false
    const unconfirmedRes = verifyReleasePackage(cleanReleaseCopy);
    assert.equal(unconfirmedRes.ok, true, `Clean package structure check failed: ${unconfirmedRes.errors.join('; ')}`);
    assert.equal(unconfirmedRes.originConfirmed, false, 'Without expected origin, originConfirmed must be false');

    // P0-1 Positive: confirmed via SITE_URL env and/or --expected-origin matching built origin
    const envConfirmedRes = verifyReleasePackage(cleanReleaseCopy, { envSiteUrl: testProdOrigin });
    assert.equal(envConfirmedRes.ok, true, `Matching SITE_URL failed: ${envConfirmedRes.errors.join('; ')}`);
    assert.equal(envConfirmedRes.originConfirmed, true);

    const cliConfirmedRes = verifyReleasePackage(cleanReleaseCopy, { expectedOrigin: `${testProdOrigin}/` });
    assert.equal(cliConfirmedRes.ok, true, `Matching --expected-origin failed: ${cliConfirmedRes.errors.join('; ')}`);
    assert.equal(cliConfirmedRes.originConfirmed, true);

    const bothMatchingRes = verifyReleasePackage(cleanReleaseCopy, {
      expectedOrigin: testProdOrigin,
      envSiteUrl: `${testProdOrigin}/`,
    });
    assert.equal(bothMatchingRes.ok, true);

    // P0-1 Negative: DIFFERENT valid SITE_URL or --expected-origin MUST FAIL!
    const otherValidOrigin = 'https://other-branchloom-prod.org';
    const mismatchEnvRes = verifyReleasePackage(cleanReleaseCopy, { envSiteUrl: otherValidOrigin });
    assert.equal(mismatchEnvRes.ok, false, 'Mismatched SITE_URL must fail release-package check');
    const mismatchCliRes = verifyReleasePackage(cleanReleaseCopy, { expectedOrigin: otherValidOrigin });
    assert.equal(mismatchCliRes.ok, false, 'Mismatched --expected-origin must fail release-package check');
    const conflictingOptsRes = verifyReleasePackage(cleanReleaseCopy, {
      expectedOrigin: testProdOrigin,
      envSiteUrl: otherValidOrigin,
    });
    assert.equal(conflictingOptsRes.ok, false, 'Conflicting --expected-origin and SITE_URL must fail');
    const invalidOriginRes = verifyReleasePackage(cleanReleaseCopy, { expectedOrigin: 'http://localhost' });
    assert.equal(invalidOriginRes.ok, false, 'Invalid --expected-origin must fail');

    // Helper for isolated release-package mutations (cleans up each temp copy immediately)
    const makeMutatedRelease = (name, mutator) => {
      const dir = join(tempWorkDir, `rel-${name}`);
      cpSync(cleanReleaseCopy, dir, { recursive: true });
      try {
        mutator(dir);
        return verifyReleasePackage(dir, { expectedOrigin: testProdOrigin });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    // P0-1 artifact-specific origin mismatch checks (robots, llms, og:image, hreflang, JSON-LD)
    for (const [agent, from, to] of [
      ['Googlebot', 'Allow', 'Disallow'],
      ['Bingbot', 'Allow', 'Disallow'],
      ['OAI-SearchBot', 'Allow', 'Disallow'],
      ['GPTBot', 'Disallow', 'Allow'],
    ]) {
      const badPolicy = makeMutatedRelease(`wrong-policy-${agent}`, (d) => {
        const path = join(d, 'robots.txt');
        const original = readFileSync(path, 'utf8');
        writeFileSync(path, original.replace(`User-agent: ${agent}\n${from}: /`, `User-agent: ${agent}\n${to}: /`));
      });
      assert.equal(badPolicy.ok, false);
      assert.ok(badPolicy.errors.some((msg) => msg.includes(`for ${agent}.`)));
    }
    const missingIcon = makeMutatedRelease('missing-root-icon', (d) => {
      rmSync(join(d, 'favicon.ico'));
    });
    assert.match(missingIcon.errors.join('\n'), /root favicon\.ico/);
    assert.equal(
      makeMutatedRelease('bad-robots-origin', (d) => {
        writeFileSync(join(d, 'robots.txt'), readFileSync(join(d, 'robots.txt'), 'utf8').replace(testProdOrigin, otherValidOrigin), 'utf8');
      }).ok,
      false,
      'robots.txt with wrong Sitemap origin must fail',
    );
    assert.equal(
      makeMutatedRelease('bad-llms-origin', (d) => {
        writeFileSync(join(d, 'llms.txt'), readFileSync(join(d, 'llms.txt'), 'utf8').replace(testProdOrigin, otherValidOrigin), 'utf8');
      }).ok,
      false,
      'llms.txt with wrong origin must fail',
    );
    assert.equal(
      makeMutatedRelease('bad-og-image-origin', (d) => {
        writeFileSync(
          join(d, 'index.html'),
          readFileSync(join(d, 'index.html'), 'utf8').replace(`property="og:image" content="${testProdOrigin}`, `property="og:image" content="${otherValidOrigin}`),
          'utf8',
        );
      }).ok,
      false,
      'og:image with wrong origin must fail',
    );
    assert.equal(
      makeMutatedRelease('bad-hreflang-origin', (d) => {
        writeFileSync(
          join(d, 'index.html'),
          readFileSync(join(d, 'index.html'), 'utf8').replace(`hreflang="x-default" href="${testProdOrigin}`, `hreflang="x-default" href="${otherValidOrigin}`),
          'utf8',
        );
      }).ok,
      false,
      'hreflang x-default with wrong origin must fail',
    );
    assert.equal(
      makeMutatedRelease('bad-jsonld-origin', (d) => {
        writeFileSync(
          join(d, 'index.html'),
          readFileSync(join(d, 'index.html'), 'utf8').replace(`"screenshot":"${testProdOrigin}`, `"screenshot":"${otherValidOrigin}`),
          'utf8',
        );
      }).ok,
      false,
      'JSON-LD internal URL with wrong origin must fail',
    );

    // P0-2 ALL 9 Sitemap Regression Scenarios (Scenario 1 already verified by envConfirmedRes.ok === true above!)
    // 2. Missing one URL (79 URLs)
    assert.equal(
      makeMutatedRelease('sm-missing', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(new RegExp(`\\s*<url>\\s*<loc>${testProdOrigin}/compare/</loc>[\\s\\S]*?</url>`), ''), 'utf8');
      }).ok,
      false,
      'Sitemap missing 1 URL must fail',
    );
    // 3. Duplicate URL added (81 URLs)
    assert.equal(
      makeMutatedRelease('sm-duplicate-extra', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(
          join(d, 'sitemap.xml'),
          sm.replace('</urlset>', `  <url>\n    <loc>${testProdOrigin}/</loc>\n    <lastmod>2026-12-18</lastmod>\n  </url>\n</urlset>`),
          'utf8',
        );
      }).ok,
      false,
      'Sitemap with duplicate URL added must fail',
    );
    // 4. One URL replaced by duplicate of another existing URL (SAME count = 80, only 79 unique!)
    assert.equal(
      makeMutatedRelease('sm-replaced-with-dup', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/compare/</loc>`, `<loc>${testProdOrigin}/docs/</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap with 80 entries where 1 URL was replaced by a duplicate (79 unique) MUST fail',
    );
    // 5. Foreign domain in sitemap
    assert.equal(
      makeMutatedRelease('sm-foreign-domain', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/compare/</loc>`, `<loc>${otherValidOrigin}/compare/</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap containing a foreign domain must fail',
    );
    // 6. Wrong language path in sitemap
    assert.equal(
      makeMutatedRelease('sm-wrong-lang', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/de/docs/</loc>`, `<loc>${testProdOrigin}/zz/docs/</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap with wrong language path must fail',
    );
    // 7. Sitemap URL pointing to non-existent HTML file on disk
    assert.equal(
      makeMutatedRelease('sm-missing-html', (d) => {
        rmSync(join(d, 'compare', 'index.html'), { force: true });
      }).ok,
      false,
      'Sitemap pointing to missing HTML document must fail',
    );
    // 8. HTML document with mismatched canonical vs sitemap <loc>
    assert.equal(
      makeMutatedRelease('sm-bad-canonical', (d) => {
        const htmlPath = join(d, 'compare', 'index.html');
        writeFileSync(
          htmlPath,
          readFileSync(htmlPath, 'utf8').replace(`rel="canonical" href="${testProdOrigin}/compare/"`, `rel="canonical" href="${testProdOrigin}/docs/"`),
          'utf8',
        );
      }).ok,
      false,
      'HTML with canonical mismatching sitemap <loc> must fail',
    );
    // 9a/9b/9c. Unexpected query string, fragment, or missing trailing slash in sitemap
    assert.equal(
      makeMutatedRelease('sm-query', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/compare/</loc>`, `<loc>${testProdOrigin}/compare/?utm=1</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap URL with query string must fail',
    );
    assert.equal(
      makeMutatedRelease('sm-fragment', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/compare/</loc>`, `<loc>${testProdOrigin}/compare/#top</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap URL with fragment must fail',
    );
    assert.equal(
      makeMutatedRelease('sm-no-slash', (d) => {
        const sm = readFileSync(join(d, 'sitemap.xml'), 'utf8');
        writeFileSync(join(d, 'sitemap.xml'), sm.replace(`<loc>${testProdOrigin}/compare/</loc>`, `<loc>${testProdOrigin}/compare</loc>`), 'utf8');
      }).ok,
      false,
      'Sitemap URL missing trailing slash must fail',
    );

    // Existing structural negatives (preview build, temp build marker, accidental noindex)
    const previewPkgRes = verifyReleasePackage(tempPreviewOut);
    assert.equal(previewPkgRes.ok, false, 'Preview build must fail check-release-package');
    const markedPkgRes = verifyReleasePackage(tempProdOut, { expectedOrigin: testProdOrigin });
    assert.equal(markedPkgRes.ok, false, 'Package containing .branchloom-temp-build-marker must fail check-release-package');
    assert.equal(
      makeMutatedRelease('bad-noindex', (d) => {
        writeFileSync(join(d, 'index.html'), readFileSync(join(d, 'index.html'), 'utf8').replace('index, follow', 'noindex, nofollow'), 'utf8');
      }).ok,
      false,
      'Public route with accidental noindex must fail check-release-package',
    );

    // 7e. Localized search-index, OG/Twitter image & indirectly referenced asset regression tests
    console.log('7e. Verifying search-index, OG image & indirect-asset release-package regressions...');
    assert.equal(envConfirmedRes.verifiedSearchIndexes, 8, 'Clean release package must verify all 8 localized search indexes');
    assert.ok(envConfirmedRes.verifiedAssets >= 25, 'Clean release package must verify all direct and indirect assets');

    const findAssetMatching = (dir, re) => {
      const assetsDir = join(dir, 'assets');
      const hit = readdirSync(assetsDir).find((f) => re.test(f));
      assert.ok(hit, `Expected asset matching ${re} in ${assetsDir}`);
      return join(assetsDir, hit);
    };

    // 1. Missing German search index -> MUST fail
    assert.equal(
      makeMutatedRelease('missing-search-de', (d) => {
        rmSync(findAssetMatching(d, /^search-index-de\.[0-9a-f]{8}\.json$/), { force: true });
      }).ok,
      false,
      'Missing German search index must fail check-release-package',
    );

    // 2. Missing Japanese search index -> MUST fail
    assert.equal(
      makeMutatedRelease('missing-search-ja', (d) => {
        rmSync(findAssetMatching(d, /^search-index-ja\.[0-9a-f]{8}\.json$/), { force: true });
      }).ok,
      false,
      'Missing Japanese search index must fail check-release-package',
    );

    // 3a/3b/3c. Corrupted search index JSON, empty search index, and broken internal anchor -> ALL MUST fail
    assert.equal(
      makeMutatedRelease('corrupt-search-fr', (d) => {
        writeFileSync(findAssetMatching(d, /^search-index-fr\.[0-9a-f]{8}\.json$/), '{ broken json', 'utf8');
      }).ok,
      false,
      'Corrupted search index JSON must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('empty-search-es', (d) => {
        writeFileSync(findAssetMatching(d, /^search-index-es\.[0-9a-f]{8}\.json$/), '[]', 'utf8');
      }).ok,
      false,
      'Empty search index JSON must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('bad-anchor-search-de', (d) => {
        const p = findAssetMatching(d, /^search-index-de\.[0-9a-f]{8}\.json$/);
        const arr = JSON.parse(readFileSync(p, 'utf8'));
        arr[0].href = '/de/docs/#does-not-exist-anchor';
        writeFileSync(p, JSON.stringify(arr), 'utf8');
      }).ok,
      false,
      'Search index referencing non-existent anchor must fail check-release-package',
    );

    const noticeFixture = join(tempWorkDir, 'approved-notice.html');
    writeFileSync(noticeFixture, '<meta name="robots" content="noindex, follow"><p>Contact</p>');
    const missingNotice = verifyReleasePackage(cleanReleaseCopy, {
      expectedOrigin: testProdOrigin,
      noticeFile: noticeFixture,
    });
    assert.equal(missingNotice.ok, false);
    assert.match(missingNotice.errors.join('\n'), /Missing or invalid static noindex legal notice/);

    const staleIndex = makeMutatedRelease('stale-search-index-hash', (d) => {
      const file = findAssetMatching(d, /^search-index-de\.[0-9a-f]{8}\.json$/);
      const items = JSON.parse(readFileSync(file, 'utf8'));
      items[0].title += ' (updated)';
      writeFileSync(file, JSON.stringify(items), 'utf8');
    });
    assert.equal(staleIndex.ok, false);
    assert.match(staleIndex.errors.join('\n'), /Search index content hash mismatch.*search-index-de/);

    const truncatedOg = makeMutatedRelease('truncated-og-header', (d) => {
      const file = join(d, 'assets', 'og-image.png');
      writeFileSync(file, readFileSync(file).subarray(0, 24));
    });
    assert.equal(truncatedOg.ok, false);
    assert.match(truncatedOg.errors.join('\n'), /og-image\.png.*PNG decode failed/);

    // 4. Missing OG image -> MUST fail
    assert.equal(
      makeMutatedRelease('missing-og-image', (d) => {
        rmSync(join(d, 'assets', 'og-image.png'), { force: true });
      }).ok,
      false,
      'Missing assets/og-image.png must fail check-release-package',
    );

    // 5a/5b. Empty OG image (0 bytes) & dimension mismatch -> MUST fail
    assert.equal(
      makeMutatedRelease('empty-og-image', (d) => {
        writeFileSync(join(d, 'assets', 'og-image.png'), Buffer.alloc(0));
      }).ok,
      false,
      'Empty 0-byte assets/og-image.png must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('wrong-dim-og-image', (d) => {
        // Replace og-image.png with valid PNG that has different dimensions (atlas-board.png is 1384x884 vs 1200x630)
        cpSync(join(d, 'assets', 'media', 'atlas-board.png'), join(d, 'assets', 'og-image.png'));
      }).ok,
      false,
      'OG image whose pixel dimensions disagree with og:image:width/height must fail check-release-package',
    );

    // 6a/6b/6c/6d. Missing assets (CSS url() font, picture GIF, favicon, JSON-LD screenshot) -> ALL MUST fail
    assert.equal(
      makeMutatedRelease('missing-css-font', (d) => {
        const fontsDir = join(d, 'assets', 'fonts');
        const woff = readdirSync(fontsDir).find((f) => f.endsWith('.woff2'));
        assert.ok(woff);
        rmSync(join(fontsDir, woff), { force: true });
      }).ok,
      false,
      'Missing CSS url() self-hosted font must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('missing-recording-gif', (d) => {
        rmSync(join(d, 'assets', 'media', 'atlas-tasks.gif'), { force: true });
      }).ok,
      false,
      'Missing recording GIF must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('missing-favicon', (d) => {
        rmSync(join(d, 'assets', 'favicon.ico'), { force: true });
      }).ok,
      false,
      'Missing favicon.ico must fail check-release-package',
    );
    assert.equal(
      makeMutatedRelease('missing-jsonld-screenshot', (d) => {
        rmSync(join(d, 'assets', 'media', 'atlas-board.png'), { force: true });
      }).ok,
      false,
      'Missing JSON-LD referenced screenshot PNG must fail check-release-package',
    );

    console.log('8. Verifying build-isolation guarantee (existing dist/ and dist-preview/ untouched)...');
    const afterProdDist = snapshotDirectory(prodDistDir);
    const afterPreviewDist = snapshotDirectory(previewDistDir);
    assert.deepEqual(afterProdDist, beforeProdDist, 'CRITICAL REGRESSION: npm run check modified or deleted production dist/!');
    assert.deepEqual(afterPreviewDist, beforePreviewDist, 'npm run check modified dist-preview/ unexpectedly!');
  } finally {
    rmSync(tempWorkDir, { recursive: true, force: true });
  }

  console.log(`All website checks passed (${EXPECTED_ROUTES.length} public routes + 404, build isolation, rmSync guards, strict SHA-256 sync, SITE_URL validation, distinct tracking, 2026 JSON-LD).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
