// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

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
