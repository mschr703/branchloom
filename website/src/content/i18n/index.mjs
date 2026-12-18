import { DEMO_CONTENT_EN } from '../demo-content.mjs';
import { DOCS_HUB_EN } from '../docs-hub.mjs';
import { PAGES } from '../pages.mjs';
import { FOOTER_COLUMNS, NAV_LINKS, SUPPORTED_AGENTS } from '../site-config.mjs';
import { LOCALE_DE } from './de.mjs';
import { LOCALE_FR } from './fr.mjs';

const LOCALE_EN = {
  code: 'en',
  htmlLang: 'en',
  prefix: '',
  chrome: {},
  navLinks: NAV_LINKS,
  footerColumns: FOOTER_COLUMNS,
  ui: {
    relatedCodexLabel: 'See Codex CLI guide',
    relatedClaudeLabel: 'See Claude Code guide',
    docCodexResumeLabel: 'Read Codex session resume docs',
    docAgentDiagLabel: 'Read Agent diagnostics docs',
  },
  agents: SUPPORTED_AGENTS,
  pages: PAGES,
  demo: DEMO_CONTENT_EN,
  docsHub: DOCS_HUB_EN,
};

export const LOCALE_BUNDLES = {
  en: LOCALE_EN,
  de: LOCALE_DE,
  fr: LOCALE_FR,
};

export function getLocaleBundle(code) {
  const bundle = LOCALE_BUNDLES[code];
  if (!bundle) {
    throw new Error(`Missing i18n locale bundle for language "${code}".`);
  }
  return bundle;
}
