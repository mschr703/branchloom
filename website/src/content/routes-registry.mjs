/**
 * Dynamic shared route registry for Branchloom website.
 * Single source of truth consumed by build.mjs, sitemap.xml, llms.txt, hreflang,
 * check-site.mjs, check-release-package.mjs, and check-impeccable-dom.mjs.
 */

export const BASE_PAGE_DEFS = [
  { key: 'home', path: '/', label: 'Overview' },
  { key: 'demo', path: '/demo/', label: 'Interactive Demo' },
  { key: 'orchestration', path: '/multi-agent-orchestration/', label: 'Multi-Agent Orchestration' },
  { key: 'collaboration', path: '/team-collaboration/', label: 'Planning & Team Workflows' },
  { key: 'codexIntegration', path: '/integrations/codex/', label: 'Codex CLI Guide' },
  { key: 'claudeCodeIntegration', path: '/integrations/claude-code/', label: 'Claude Code Guide' },
  { key: 'download', path: '/download/', label: 'Download for Windows' },
  { key: 'docs', path: '/docs/', label: 'Documentation & Product Facts' },
  { key: 'compare', path: '/compare/', label: 'Compare Alternatives' },
  { key: 'changelog', path: '/changelog/', label: 'Changelog & Releases' },
];

export const LANGUAGES = [
  { code: 'en', hreflang: 'en', htmlLang: 'en', prefix: '', nativeLabel: 'English', shortCode: 'EN', published: true },
  { code: 'de', hreflang: 'de', htmlLang: 'de', prefix: '/de', nativeLabel: 'Deutsch', shortCode: 'DE', published: false },
  { code: 'fr', hreflang: 'fr', htmlLang: 'fr', prefix: '/fr', nativeLabel: 'Français', shortCode: 'FR', published: false },
  { code: 'zh-cn', hreflang: 'zh-Hans', htmlLang: 'zh-Hans', prefix: '/zh-cn', nativeLabel: '简体中文', shortCode: 'ZH', published: false },
  { code: 'es', hreflang: 'es', htmlLang: 'es', prefix: '/es', nativeLabel: 'Español', shortCode: 'ES', published: false },
  { code: 'ja', hreflang: 'ja', htmlLang: 'ja', prefix: '/ja', nativeLabel: '日本語', shortCode: 'JA', published: false },
  { code: 'pt-br', hreflang: 'pt-BR', htmlLang: 'pt-BR', prefix: '/pt-br', nativeLabel: 'Português (BR)', shortCode: 'PT', published: false },
  { code: 'ru', hreflang: 'ru', htmlLang: 'ru', prefix: '/ru', nativeLabel: 'Русский', shortCode: 'RU', published: false },
];

export function localizeRoute(langDef, basePath) {
  if (!langDef.prefix) return basePath;
  return basePath === '/' ? `${langDef.prefix}/` : `${langDef.prefix}${basePath}`;
}

export function getPublishedLanguages() {
  return LANGUAGES.filter((l) => l.published);
}

export function getPublishedRouteEntries() {
  const langs = getPublishedLanguages();
  const entries = [];
  for (const lang of langs) {
    for (const def of BASE_PAGE_DEFS) {
      entries.push({
        key: def.key,
        basePath: def.path,
        lang: lang.code,
        htmlLang: lang.htmlLang,
        hreflang: lang.hreflang,
        route: localizeRoute(lang, def.path),
      });
    }
  }
  return entries;
}

export function getAllPublicRoutes() {
  return getPublishedRouteEntries().map((e) => e.route);
}

export function getHreflangAlternates(basePath) {
  const langs = getPublishedLanguages();
  if (langs.length <= 1) return [];
  const list = langs.map((lang) => ({
    hreflang: lang.hreflang,
    route: localizeRoute(lang, basePath),
  }));
  list.push({ hreflang: 'x-default', route: basePath });
  return list;
}

export function getLanguageSwitcher(currentLangCode, basePath) {
  const langs = getPublishedLanguages();
  if (langs.length <= 1) return null;
  const current = langs.find((l) => l.code === currentLangCode) || langs[0];
  return {
    currentCode: current.shortCode,
    items: langs.map((lang) => ({
      code: lang.shortCode,
      label: lang.nativeLabel,
      hreflang: lang.hreflang,
      href: localizeRoute(lang, basePath),
      current: lang.code === current.code,
    })),
  };
}
