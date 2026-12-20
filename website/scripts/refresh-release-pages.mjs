import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChangelogSnapshot } from './sync-changelog.mjs';
import { releaseEntries } from '../src/templates/release-entries.mjs';

const repo = 'mschr703/branchloom';
const locales = ['en', 'de', 'fr', 'zh-cn', 'es', 'ja', 'pt-br', 'ru'];
const hash = data => createHash('sha256').update(data).digest('hex');
const read = file => readFileSync(file, 'utf8');
const readJson = file => JSON.parse(read(file));
const limitBytes = 5 * 1024 * 1024;

export function stableSnapshot(payload, verified) {
  if (!Array.isArray(payload)) throw new Error('Bad release list');
  const stable = payload.filter(r => r?.draft === false && r.prerelease === false &&
    /^v\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(r.tag_name));
  if (stable.length < Math.min(verified.releases.length, 12)) throw new Error('Incomplete stable release list');
  for (const r of stable) {
    if (r.html_url !== 'https://github.com/' + repo + '/releases/tag/' + r.tag_name ||
        !Number.isFinite(Date.parse(r.published_at)) || typeof (r.body ?? '') !== 'string') {
      throw new Error('Unexpected public release metadata');
    }
  }
  stable.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  if (new Set(stable.map(r => r.tag_name)).size !== stable.length) throw new Error('Duplicate release');
  const snapshot = buildChangelogSnapshot(stable, { repo, limit: verified.releases.length });
  const first = verified.releases[0];
  const known = snapshot.releases.find(item => item.tag === first.tag);
  if (snapshot.releases[0].publishedAt < first.publishedAt ||
      (known && first.installerSha256 && known.installerSha256 !== first.installerSha256)) {
    throw new Error('Verified installer changed or feed regressed');
  }
  return snapshot;
}

export function updatedPages(templates, snapshot) {
  const pages = {};
  for (const code of locales) {
    const { html, ui } = templates.pages[code];
    const start = '<!-- releases:start -->';
    const end = '<!-- releases:end -->';
    const a = html.indexOf(start);
    const b = html.indexOf(end);
    if (a < 0 || b <= a || a !== html.lastIndexOf(start) || b !== html.lastIndexOf(end)) {
      throw new Error('Invalid release template for ' + code);
    }
    const entries = releaseEntries(snapshot, code, ui, templates.verified.latestTag);
    if (/<(?:script|iframe|style|object|embed|img)\b/i.test(entries) ||
        (entries.match(/<article class="release-entry"/g) || []).length !== snapshot.releases.length) {
      throw new Error('Invalid release entries');
    }
    pages[code] = html.slice(0, a + start.length) + entries + html.slice(b);
  }
  return pages;
}

// Linux publishes a complete generation through one rename. Only the eight HTML files are served.
export function publish(pages, dir) {
  mkdirSync(dir, { recursive: true });
  const current = join(dir, 'current');
  const unchanged = locales.every(code => {
    const file = join(current, code + '.html');
    return existsSync(file) && read(file) === pages[code];
  });
  if (unchanged) return false;
  const version = mkdtempSync(join(dir, 'edition-'));
  for (const code of locales) writeFileSync(join(version, code + '.html'), pages[code], { flag: 'wx' });
  chmodSync(version, 0o755);
  symlinkSync(version, version + '.next', 'dir');
  renameSync(version + '.next', current);
  return true;
}

export async function refresh(templates, dir, request = fetch) {
  const cache = join(dir, 'cache.json');
  const templateHash = hash(JSON.stringify(templates));
  const previous = existsSync(cache) ? readJson(cache) : {};
  const complete = locales.every(code => existsSync(join(dir, 'current', code + '.html')));
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Branchloom-Release-Pages' };
  if (complete && previous.templateHash === templateHash && previous.etag) headers['If-None-Match'] = previous.etag;
  const response = await request('https://api.github.com/repos/' + repo + '/releases?per_page=50',
    { headers, signal: AbortSignal.timeout(20000), redirect: 'error' });
  if (response.status === 304 && headers['If-None-Match']) return 'Unchanged (304)';
  if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Cannot read GitHub releases (' + response.status + ')');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limitBytes) throw new Error('Oversized release list');
    chunks.push(chunk);
  }
  const snapshot = stableSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8')), templates.verified);
  const published = snapshot.releases[0].publishedAt;
  if (previous.published && previous.published > published) throw new Error('Unexpected release rollback');
  const changed = publish(updatedPages(templates, snapshot), dir);
  writeFileSync(cache + '.next', JSON.stringify({
    templateHash, published, latest: snapshot.latestTag, etag: response.headers.get('etag'),
  }));
  renameSync(cache + '.next', cache);
  return (changed ? 'Published' : 'Unchanged') + ' ' + snapshot.latestTag + ' (8 pages)';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const templates = readJson(new URL('../templates.json', import.meta.url));
  if (!process.argv[2]) throw new Error('Expected private state directory');
  console.log(await refresh(templates, resolve(process.argv[2])));
}
