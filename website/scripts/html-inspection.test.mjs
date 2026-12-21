import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectHtml } from './html-inspection.mjs';

test('reads nested breadcrumb text and decodes each character reference once', () => {
  const { visibleBreadcrumbs, ldBlocks } = inspectHtml(`
    <nav aria-label="Path" class="extra breadcrumb"><ol>
      <li><a title="A > B"><span>A &amp; B</span> &amp;quot;</a></li>
      <li>&#x27;Guide&#39; &lt;1&gt;</li>
    </ol></nav><ul><li>Other</li></ul>
    <script defer src="/site.js"></script>
    <script type='application/ld+json'>{"name":"A & B"}</script >`, '/');
  assert.deepEqual(visibleBreadcrumbs, ['A & B &quot;', "'Guide' <1>"]);
  assert.deepEqual(ldBlocks, [{ name: 'A & B' }]);
});

test('checks actual script tags and attributes even with noncanonical HTML syntax', () => {
  for (const html of [
    '<script>void 0</script >',
    '<SCRIPT data-type="application/json">{}</SCRIPT>',
    '<script data-src="/site.js"></script>',
    '<template><script src="/site.js">void 0</script></template>',
  ]) assert.throws(() => inspectHtml(html, '/'), /inline executable/);
  assert.throws(() => inspectHtml('<script type="application/json">{</script>', '/'), /invalid JSON/);
  assert.throws(() => inspectHtml("<p style='color: black'>Text</p>", '/'), /inline style/);
});
