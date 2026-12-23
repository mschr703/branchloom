// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

function entryRules() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync('src/renderer/entry-motion.css', 'utf8'));
  const rules = Array.from(sheet.cssRules);
  expect(rules).toHaveLength(1);
  const media = rules[0] as CSSMediaRule;
  expect(media.conditionText).toBe('(prefers-reduced-motion: no-preference)');
  return Array.from(media.cssRules);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('entry motion', () => {
  it('only targets mounted views and overlays, leaving graph, canvas, drag and list updates alone', () => {
    const rules = entryRules().filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
    document.body.innerHTML = `
      <main class="view-area">
        <div class="activity-page standard-page"><section class="activity-browser"><article class="activity-item"></article></section></div>
        <div class="standard-page team-project-activity"><button class="tpa-point"></button></div>
        <div class="memory-page standard-page"><div class="knowledge-map-canvas"></div></div>
        <div class="standard-page"><section class="team-memory"></section></div>
        <div class="wb-view"><div class="react-flow__node dragging"></div></div>
        <section class="team-shared-whiteboard"></section>
        <div class="board-page"><div class="task-card"></div></div>
      </main>
      <div class="drawer-backdrop wb-preview-backdrop"><section class="wb-preview-panel"></section></div>
      <div class="modal-backdrop"><section class="dialog memory-vault-dialog"></section></div>
      <div class="drawer-backdrop"><aside class="card-drawer"></aside></div>
      <div class="remote-team-card-backdrop"><aside class="remote-team-card-detail"></aside></div>
      <dialog class="team-access-dialog" open></dialog>
      <div class="project-chat-host dock" hidden></div>`;
    const targets = [...document.body.querySelectorAll('*')].filter(node =>
      rules.some(rule => node.matches(rule.selectorText)));
    expect(targets.map(node => node.className)).toEqual([
      'activity-browser', 'standard-page team-project-activity', 'board-page',
      'drawer-backdrop', 'card-drawer', 'remote-team-card-backdrop', 'remote-team-card-detail', 'team-access-dialog',
    ]);
  });

  it('lets every dialog enter, also the ones added later', () => {
    const rules = entryRules().filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
    const sources = readdirSync('src/renderer/components').filter(name => name.endsWith('.tsx')).map(name => readFileSync('src/renderer/components/' + name, 'utf8'));
    const dialogs = [...new Set(sources.flatMap(text => [...text.matchAll(/<dialog\b[^>]*?className="([^"]+)"/g)].map(match => match[1]!)))];
    expect(dialogs).toContain('task-composer');
    const still = dialogs.filter(name => {
      document.body.innerHTML = `<dialog open class="${name}"></dialog>`;
      return !rules.some(rule => document.body.firstElementChild!.matches(rule.selectorText));
    });
    // A 3D canvas is drawn anew for every frame.
    expect(still).toEqual(['result-model-viewer']);
    document.body.innerHTML = '<dialog class="task-composer"></dialog><dialog open class="project-chat-layer side"></dialog>';
    expect([...document.body.children].filter(node => rules.some(rule => node.matches(rule.selectorText)))).toEqual([]);
  });

  it('lets menus enter each time they open', () => {
    const rules = entryRules().filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
    const moving = (html: string) => {
      document.body.innerHTML = html;
      return [...document.body.querySelectorAll('*')].filter(node => rules.some(rule => node.matches(rule.selectorText))).map(node => node.className);
    };
    const menu = (open: string) => `<details class="board-more-tools" ${open}><div class="board-more-tools-content"></div></details>
      <details class="board-filter-options" ${open}><div class="board-filter-fields"></div></details>`;
    expect(moving(menu('open'))).toEqual(['board-more-tools-content', 'board-filter-fields']);
    // Without this the motion would run while the menu is still closed.
    expect(moving(menu(''))).toEqual([]);
    expect(moving('<div class="card-quick-actions card-quick-popover"></div><form class="card-move-form card-move-popover"></form><div class="card-tabs-menu"></div><section class="work-picker"></section>'))
      .toHaveLength(4);
  });

  it('never moves page content or changes scroll geometry, visibility, blur or hit testing', () => {
    const frames = entryRules().filter((rule): rule is CSSKeyframesRule => 'name' in rule);
    expect(frames.length).toBeGreaterThan(0);
    for (const animation of frames) {
      for (const block of animation.cssRules) {
        const frame = block as CSSKeyframeRule;
        expect(Array.from(frame.style).every(name => name === 'opacity' || name === 'translate')).toBe(true);
        if (animation.name === 'page-enter') expect(frame.style.getPropertyValue('translate')).toBe('');
        expect(Number(frame.style.getPropertyValue('opacity'))).toBeGreaterThan(0);
      }
    }
  });
});
