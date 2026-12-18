import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const defaultOutputPath = join(websiteRoot, 'src', 'content', 'release.json');
const DEFAULT_REPO = 'mschr703/branchloom';

const DEFAULT_SIGNING_LABELS = {
  unsigned: 'Unsigned community NSIS installer',
  signed: 'Code-signed Windows NSIS installer',
  unverified: 'Signing status not yet verified — check GitHub release notes and SHA-256',
};

function parseArgs(argv) {
  let dryRun = false;
  let fixture = null;
  let repo = DEFAULT_REPO;
  let outPath = defaultOutputPath;
  let signingState = null;
  let signingStatus = null;

  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--fixture=')) fixture = resolve(process.cwd(), arg.slice('--fixture='.length));
    else if (arg.startsWith('--repo=')) repo = arg.slice('--repo='.length).trim();
    else if (arg.startsWith('--out=')) outPath = resolve(process.cwd(), arg.slice('--out='.length));
    else if (arg.startsWith('--signing-state=')) signingState = arg.slice('--signing-state='.length).trim().toLowerCase();
    else if (arg.startsWith('--signing-status=')) signingStatus = arg.slice('--signing-status='.length).trim();
  }

  if (signingState !== null && !Object.hasOwn(DEFAULT_SIGNING_LABELS, signingState)) {
    throw new Error(`Invalid --signing-state "${signingState}". Expected unsigned, signed, or unverified.`);
  }
  return { dryRun, fixture, repo, outPath, signingState, signingStatus };
}

function formatByteSize(bytes) {
  const mib = (bytes / (1024 * 1024)).toFixed(1);
  const formattedBytes = new Intl.NumberFormat('en-US').format(bytes);
  return `${mib} MiB (${formattedBytes} bytes)`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts a verified SHA-256 digest bound STRICTLY to the exact installer asset.
 *
 * Allowed sources ONLY:
 *  1) Valid asset.digest ("sha256:<64-hex>") on the exact installer asset object.
 *  2) A release-body line that explicitly binds a 64-hex SHA-256 to the EXACT installer filename
 *     (no generic SHA-256 fallback that could match Portable.zip or another asset).
 *
 * Fails loudly on missing, conflicting, or ambiguous checksums.
 */
function resolveStrictSha256(installerAsset, releaseBody) {
  const expectedName = installerAsset.name;
  let assetDigest = null;

  if (installerAsset.digest != null && String(installerAsset.digest).trim() !== '') {
    const raw = String(installerAsset.digest).trim();
    const match = raw.match(/^sha256:([0-9a-f]{64})$/i);
    if (!match) {
      throw new Error(`Malformed asset.digest on ${expectedName}: "${raw}". Expected sha256:<64-hex>.`);
    }
    assetDigest = match[1].toLowerCase();
  }

  const bodyMatches = new Set();
  if (typeof releaseBody === 'string' && releaseBody.trim() !== '') {
    const escaped = escapeRegExp(expectedName);
    const hashBeforeName = new RegExp(
      `(?:^|[\\s\`|(\\[;,:])([0-9a-f]{64})[\`\\s|:*\\-–—]+\\*?[\`]?${escaped}(?=$|[\\s\`|)\\],;:])`,
      'gi',
    );
    const nameBeforeHash = new RegExp(
      `(?:^|[\\s\`|(\\[*;,:])${escaped}[\`\\s|:()\\-–—]*(?:sha-?256[\\s:=\\-–—]*)?[\`]?([0-9a-f]{64})(?=$|[\\s\`|)\\],;:])`,
      'gi',
    );
    const anySha256OnLine = /(?:^|[^0-9a-f])([0-9a-f]{64})(?=$|[^0-9a-f])/gi;
    const otherAssetPattern = /\b[A-Za-z0-9._-]+\.(?:zip|exe|msi|7z|tar\.gz|dmg|AppImage|deb|rpm)\b/gi;

    for (const line of releaseBody.split(/\r?\n/)) {
      if (!line.includes(expectedName)) continue;

      // Reject ambiguous lines mentioning multiple distinct release archive/binary filenames
      const mentionedFiles = new Set(
        (line.match(otherAssetPattern) || []).map((f) => f.toLowerCase()),
      );
      if (mentionedFiles.size > 1) {
        throw new Error(
          `Ambiguous release checksum line mentions multiple assets (${[...mentionedFiles].join(', ')}). Refusing to guess SHA-256 for ${expectedName}.`,
        );
      }

      const lineBoundMatches = new Set();
      for (const m of line.matchAll(hashBeforeName)) lineBoundMatches.add(m[1].toLowerCase());
      for (const m of line.matchAll(nameBeforeHash)) lineBoundMatches.add(m[1].toLowerCase());

      // Capture EVERY 64-hex digest on any line referencing expectedName so same-line duplicates
      // with conflicting hashes (e.g. "Setup.exe: <hashA> | Setup.exe: <hashB>" or "<hashA> Setup.exe <hashB>")
      // are always detected and rejected as ambiguous.
      const allLineHashes = new Set();
      for (const m of line.matchAll(anySha256OnLine)) allLineHashes.add(m[1].toLowerCase());

      if (allLineHashes.size > 1) {
        throw new Error(
          `Ambiguous release checksum line contains ${allLineHashes.size} distinct SHA-256 digests alongside ${expectedName}. Aborting without modifying release.json.`,
        );
      }

      for (const h of lineBoundMatches) bodyMatches.add(h);
    }
  }

  if (bodyMatches.size > 1) {
    throw new Error(
      `Ambiguous SHA-256 digests found in release notes for ${expectedName} (${bodyMatches.size} distinct values). Aborting without modifying release.json.`,
    );
  }

  const bodyDigest = bodyMatches.size === 1 ? [...bodyMatches][0] : null;

  if (assetDigest && bodyDigest && assetDigest !== bodyDigest) {
    throw new Error(
      `Conflicting SHA-256 digests for ${expectedName}: asset.digest (${assetDigest}) disagrees with release notes (${bodyDigest}).`,
    );
  }

  const resolved = assetDigest || bodyDigest;
  if (!resolved) {
    throw new Error(
      `No verified SHA-256 digest specifically bound to ${expectedName} (neither asset.digest nor an exact-filename checksum line in release notes). Aborting without modifying release.json.`,
    );
  }

  return resolved;
}

function readExistingRelease(outPath) {
  if (!existsSync(outPath)) return null;
  try {
    return JSON.parse(readFileSync(outPath, 'utf8'));
  } catch {
    return null;
  }
}

export function buildReleaseRecord(payload, { repo, signingState, signingStatus, existing = null }) {
  const tag = String(payload.tag_name || '').trim();
  const tagMatch = tag.match(/^v(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/);
  if (!tagMatch) {
    throw new Error(`Unexpected release tag_name "${tag}". Expected v<semver> (e.g. v0.1.25).`);
  }
  const version = tagMatch[1];

  const publishedAt = String(payload.published_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publishedAt)) {
    throw new Error(`Invalid published_at timestamp "${payload.published_at}".`);
  }

  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  const expectedInstallerName = `Branchloom-Setup-${version}.exe`;
  const setupExeAssets = assets.filter((a) => /^Branchloom-Setup-.*\.exe$/i.test(String(a?.name || '')));
  if (setupExeAssets.length === 0) {
    throw new Error(`No Branchloom-Setup-*.exe asset found in release ${tag}.`);
  }

  const exactMatches = setupExeAssets.filter((a) => a.name === expectedInstallerName);
  if (exactMatches.length !== 1) {
    throw new Error(
      `Release ${tag} must contain exactly one installer matching "${expectedInstallerName}" (found: ${setupExeAssets.map((a) => a.name).join(', ')}).`,
    );
  }
  if (setupExeAssets.length > 1) {
    throw new Error(
      `Ambiguous multiple Branchloom-Setup-*.exe assets found in release ${tag}: ${setupExeAssets.map((a) => a.name).join(', ')}.`,
    );
  }

  const installer = exactMatches[0];
  const sizeBytes = Number(installer.size);
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error(`Invalid installer asset byte size: ${installer.size}`);
  }

  const expectedDownloadUrl = `https://github.com/${repo}/releases/download/${tag}/${expectedInstallerName}`;
  const downloadUrl = String(installer.browser_download_url || '').trim();
  if (downloadUrl !== expectedDownloadUrl) {
    throw new Error(
      `Installer download URL mismatch for ${tag}: expected "${expectedDownloadUrl}", got "${downloadUrl}".`,
    );
  }

  const sha256 = resolveStrictSha256(installer, payload.body || '');

  // Never assume future releases are unsigned when actual signing status is unknown
  const sameReleaseAsset =
    existing &&
    existing.tag === tag &&
    existing.installerName === expectedInstallerName &&
    existing.installerSha256 === sha256;

  let finalSigningState;
  let finalSigningStatus;

  if (signingState) {
    finalSigningState = signingState;
    finalSigningStatus = signingStatus || DEFAULT_SIGNING_LABELS[signingState];
  } else if (sameReleaseAsset && existing.signingState && existing.signingStatus) {
    finalSigningState = existing.signingState;
    finalSigningStatus = signingStatus || existing.signingStatus;
  } else {
    finalSigningState = 'unverified';
    finalSigningStatus = signingStatus || DEFAULT_SIGNING_LABELS.unverified;
  }

  return {
    tag,
    version,
    publishedAt,
    installerName: expectedInstallerName,
    installerUrl: downloadUrl,
    installerSizeBytes: sizeBytes,
    installerSizeLabel: formatByteSize(sizeBytes),
    installerSha256: sha256,
    latestReleaseUrl: `https://github.com/${repo}/releases/latest`,
    releaseNotesUrl: `https://github.com/${repo}/releases/tag/${tag}`,
    signingState: finalSigningState,
    signingStatus: finalSigningStatus,
    sourceAuditCommit: existing?.sourceAuditCommit || 'a7d8c37',
    sourceAheadBaselineTag: existing?.sourceAheadBaselineTag || 'v0.1.25',
    verifiedAt: new Date().toISOString().slice(0, 10),
  };
}

async function fetchLatestRelease(repo) {
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'branchloom-website-release-sync',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`GitHub Releases API returned HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const existing = readExistingRelease(options.outPath);
  const payload = options.fixture
    ? JSON.parse(readFileSync(options.fixture, 'utf8'))
    : await fetchLatestRelease(options.repo);

  const record = buildReleaseRecord(payload, { ...options, existing });
  const serialized = `${JSON.stringify(record, null, 2)}\n`;

  if (options.dryRun) {
    process.stdout.write(serialized);
    return;
  }

  writeFileSync(options.outPath, serialized, 'utf8');
  console.log(`Updated ${options.outPath} to ${record.tag} (${record.installerName}, ${record.installerSizeLabel}).`);
  if (record.signingState === 'unverified' || (existing && existing.tag !== record.tag)) {
    console.warn(
      'Manual post-release verification required:\n' +
        '  1. Verify Authenticode code-signing status and re-run with --signing-state=signed or --signing-state=unsigned.\n' +
        '  2. Check whether features previously ahead of the old installer have now shipped in this release, then update sourceAheadBaselineTag/sourceAuditCommit and inline labels.\n' +
        '  3. Confirm whether Preview flags (Team workspaces, iPhone companion, Antigravity CLI) changed.',
    );
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
