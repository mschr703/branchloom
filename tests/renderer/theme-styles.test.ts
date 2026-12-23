// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { themeColorScheme, themes } from '../../src/renderer/theme';

/** Same order as in the app: the views load first, then the old base style. */
const files = ['theme.css', 'brand.css', 'components/theme-settings.css', 'styles.css'];
const root = document.documentElement;
afterEach(() => { delete root.dataset.theme; delete root.dataset.palette; });

/** The value that wins on the page itself. Only simple :root selectors with attributes set it. */
function winner(property: string, moreContrast = false) {
  let best = { weight: -1, value: '' };
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if ('conditionText' in rule) {
        if (moreContrast && (rule as CSSMediaRule).conditionText === '(prefers-contrast: more)') visit((rule as CSSMediaRule).cssRules);
        continue;
      }
      if (!('selectorText' in rule)) continue;
      const { selectorText, style } = rule as CSSStyleRule;
      const value = style.getPropertyValue(property).trim();
      if (!value) continue;
      for (const selector of selectorText.split(',').map(part => part.trim())) {
        if (!/^:root(\[[^\]]+\])*$/.test(selector) || !root.matches(selector)) continue;
        const weight = 1 + selector.split('[').length;
        if (weight >= best.weight) best = { weight, value };
      }
    }
  };
  for (const file of files) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(`src/renderer/${file}`, 'utf8'));
    visit(sheet.cssRules);
  }
  return best.value;
}
function apply(theme: typeof themes[number]) {
  root.dataset.theme = themeColorScheme(theme);
  root.dataset.palette = theme;
}
function luminance(hex: string) {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map(part => part + part).join('')}` : hex;
  expect(full).toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map(at => parseInt(full.slice(at, at + 2), 16) / 255)
    .map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first: string, second: string) {
  const [dark, light] = [luminance(first), luminance(second)].sort((a, b) => a - b) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

it.each(themes)('uses the same typeface in the design %s', theme => {
  apply(theme);
  expect(winner('font-family')).toMatch(/^["']IBM Plex Sans Variable["']/);
});

it.each(themes)('keeps text and secondary text readable on every surface in the design %s', theme => {
  apply(theme);
  for (const surface of ['--bg', '--sidebar', '--surface', '--surface-2'])
    for (const text of ['--text', '--muted', '--soft'])
      expect(contrast(winner(text), winner(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
});

it.each(themes)('strengthens lines and secondary text in the design %s when the system asks for more contrast', theme => {
  apply(theme);
  for (const name of ['--border', '--muted'])
    expect(contrast(winner(name, true), winner('--surface', true)), name).toBeGreaterThan(contrast(winner(name), winner('--surface')));
});
