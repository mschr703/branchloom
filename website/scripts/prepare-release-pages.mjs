import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPublishedLanguages } from '../src/content/routes-registry.mjs';
import { getLocaleBundle } from '../src/content/i18n/index.mjs';
import { mergeUi } from '../src/templates/renderers.mjs';
import { updatedPages } from './refresh-release-pages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(root, path), 'utf8');
const verified = JSON.parse(read('src/content/releases-snapshot.json'));
const pages = {};
if (!process.argv[2]) throw new Error('Supply a new private directory outside the site');
const out = resolve(process.argv[2]);
const diff = relative(root, join(realpathSync(dirname(out)), out.split(sep).at(-1)));
if (!isAbsolute(diff) && !diff.startsWith('..' + sep)) throw new Error('Keep release tools outside website/');
for (const { code, prefix } of getPublishedLanguages()) {
  const html = read('dist' + prefix + '/changelog/index.html');
  if (!html.includes('<link rel="canonical" href="https://') || html.includes('noindex')) throw new Error('Production pages required');
  const ui = Object.fromEntries(Object.entries(mergeUi(getLocaleBundle(code).ui)).filter(([key]) => key.startsWith('changelog')));
  pages[code] = { html, ui };
}
const templates = { pages, verified };
for (const [code, html] of Object.entries(updatedPages(templates, verified))) {
  if (html !== pages[code].html) throw new Error('Template round trip failed for ' + code);
}
mkdirSync(out);
for (const file of ['scripts/refresh-release-pages.mjs', 'scripts/sync-changelog.mjs',
  'src/content/changelog-translations.mjs', 'src/templates/release-entries.mjs', 'src/templates/escape.mjs']) {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  copyFileSync(join(root, file), join(out, file));
}
writeFileSync(join(out, 'templates.json'), JSON.stringify(templates));
console.log('Prepared private release updater for ' + Object.keys(pages).length + ' production pages');
