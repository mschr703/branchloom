import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refresh, stableSnapshot, updatedPages } from './refresh-release-pages.mjs';

const release = (tag, day, extra = {}) => ({
  tag_name: tag, html_url: 'https://github.com/mschr703/branchloom/releases/tag/' + tag,
  published_at: '2025-01-0' + day + 'T09:00:00Z', prerelease: false, draft: false,
  body: 'Test release with a sample change. <img src=x onerror=alert(1)>', ...extra,
});
const payload = [release('v1.0.0', 1), release('v1.0.1', 2),
  release('v1.0.2', 3, { draft: true }), release('v1.0.3', 4, { prerelease: true })];
const verified = { latestTag: 'v1.0.0', releases: [{ tag: 'v1.0.0', publishedAt: '2025-01-01' }] };
const templates = { verified, pages: {} };
for (const code of ['en', 'de', 'fr', 'zh-cn', 'es', 'ja', 'pt-br', 'ru']) {
  templates.pages[code] = {
    html: code + '<!-- releases:start -->old<!-- releases:end -->footer',
    ui: { changelogReleasedLabel: 'Published', changelogViewGithub: 'GitHub' },
  };
}
const latest = stableSnapshot(payload, verified);
assert.equal(latest.latestTag, 'v1.0.1');
assert.throws(() => stableSnapshot([], verified));
assert.throws(() => stableSnapshot([release('v1.0.2', 3, { html_url: 'https://example.org/' })], verified));
assert.throws(() => stableSnapshot([payload[0], payload[0]], verified));
assert.throws(() => stableSnapshot([payload[0]], { releases: [{ ...verified.releases[0], installerSha256: 'a'.repeat(64) }] }));
const pages = updatedPages(templates, latest);
assert.equal(Object.keys(pages).length, 8);
for (const [code, html] of Object.entries(pages)) {
  assert.ok(html.startsWith(code) && html.endsWith('footer'));
  assert.ok(html.includes('release-v1.0.1') && html.includes('&lt;img'));
  assert.doesNotMatch(html, /<img|release-latest-pill|release-v1\.0\.[23]/);
}
if (process.platform !== 'win32') {
  const dir = mkdtempSync(join(tmpdir(), 'branchloom-pages-'));
  const current = join(dir, 'current');
  const response = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', etag: '"fixture"' } });
  try {
    await refresh(templates, dir, async () => response([payload[0]]));
    const prior = readlinkSync(current);
    await refresh(templates, dir, async () => response(payload));
    const updated = readlinkSync(current);
    assert.notEqual(prior, updated);
    await refresh(templates, dir, async () => response(payload));
    await refresh(templates, dir, async (_, { headers }) => {
      assert.equal(headers['If-None-Match'], '"fixture"');
      return new Response(null, { status: 304 });
    });
    await assert.rejects(refresh(templates, dir, async () => new Response('', { status: 403 })));
    await assert.rejects(refresh(templates, dir, async () => response([payload[0]])));
    assert.equal(readlinkSync(current), updated);
    assert.equal(readFileSync(join(current, 'de.html'), 'utf8'), pages.de);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log('Release filters, template boundaries, escaping and all eight locales passed.');
