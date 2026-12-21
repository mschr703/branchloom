import assert from 'node:assert/strict';
import { parse } from 'parse5';

function textContent(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(textContent).join('');
}

// Inspect the generated document without executing it or loading external resources.
export function inspectHtml(html, route) {
  const visibleBreadcrumbs = [];
  const ldBlocks = [];

  function visit(node, inBreadcrumb = false) {
    if (node.tagName) {
      const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
      assert.notEqual(node.tagName, 'style', `${route}: inline <style> block forbidden`);
      assert.ok(!attrs.has('style'), `${route}: inline style attribute forbidden`);
      if (node.tagName === 'script') {
        const type = attrs.get('type')?.trim().toLowerCase();
        const content = textContent(node);
        if (type === 'application/json' || type === 'application/ld+json') {
          assert.ok(!attrs.has('src'), `${route}: JSON data must be inline`);
          let data;
          try {
            data = JSON.parse(content);
          } catch (cause) {
            throw new Error(`${route}: invalid JSON in ${type} data block`, { cause });
          }
          if (type === 'application/ld+json') ldBlocks.push(data);
        } else {
          assert.ok(attrs.get('src')?.trim() && !content.trim(), `${route}: inline executable <script> forbidden`);
        }
      }
      if (node.tagName === 'nav') inBreadcrumb = attrs.get('class')?.split(/\s+/).includes('breadcrumb');
      if (node.tagName === 'li' && inBreadcrumb) {
        visibleBreadcrumbs.push(textContent(node).replace(/\s+/g, ' ').trim());
      }
      if (node.content) visit(node.content);
    }
    for (const child of node.childNodes ?? []) visit(child, inBreadcrumb);
  }

  visit(parse(html));
  return { visibleBreadcrumbs, ldBlocks };
}
