import { DEMO_CONTENT_EN } from '../demo-content.mjs';
import { DOCS_HUB_EN } from '../docs-hub.mjs';
import { PAGES } from '../pages.mjs';
import { WORKFLOW_GUIDES } from '../workflow-guides.mjs';
import { FOOTER_COLUMNS, NAV_LINKS, SUPPORTED_AGENTS } from '../site-config.mjs';
import { LOCALE_DE } from './de.mjs';
import { LOCALE_ES } from './es.mjs';
import { LOCALE_FR } from './fr.mjs';
import { LOCALE_JA } from './ja.mjs';
import { LOCALE_PT_BR } from './pt-br.mjs';
import { LOCALE_RU } from './ru.mjs';
import { LOCALE_ZH_CN } from './zh-cn.mjs';
import { applyLocaleSupplement } from './locale-supplements.mjs';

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
  'zh-cn': LOCALE_ZH_CN,
  es: LOCALE_ES,
  ja: LOCALE_JA,
  'pt-br': LOCALE_PT_BR,
  ru: LOCALE_RU,
};

export function getLocaleBundle(code) {
  const bundle = LOCALE_BUNDLES[code];
  if (!bundle) {
    throw new Error(`Missing i18n locale bundle for language "${code}".`);
  }
  const localized = applyLocaleSupplement(code, bundle);
  const guide = WORKFLOW_GUIDES[code];
  const { docs } = localized.pages;
  return {
    ...localized,
    guide,
    pages: {
      ...localized.pages,
      docs: {
        ...docs,
        faq: [...docs.faq, { question: guide.importQuestion, answer: guide.importAnswer }],
      },
    },
  };
}
