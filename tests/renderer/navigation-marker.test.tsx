// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceNavigation } from '../../src/renderer/components/WorkspaceNavigation';

let host: HTMLElement, root: Root;
let frames: Map<number, FrameRequestCallback>;
const show = (activeView: 'board' | 'ideas', nowhere = false) => act(async () => root.render(
  <WorkspaceNavigation activeView={activeView} decisionCount={0} onView={() => undefined} resultsActive={nowhere} />));
const frame = () => { const now = [...frames.values()]; frames.clear(); now.forEach(run => run(0)); };
const glides = () => host.querySelector('.side-nav')!.hasAttribute('data-marked');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  frames = new Map(); let last = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { frames.set(++last, run); return last; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('shows the marker at once when the navigation appears, and lets it glide from then on', async () => {
  await show('board');
  // The place of the marker is only known after the first picture.
  expect(glides()).toBe(false);
  frame();
  expect(glides()).toBe(false);
  frame();
  expect(glides()).toBe(true);
  await show('ideas');
  expect(glides()).toBe(true);
});

it('starts over once no page of the navigation is open', async () => {
  await show('board'); frame(); frame();
  await show('board', true);
  expect(glides()).toBe(false);
  frame(); frame();
  expect(glides()).toBe(false);
  await show('ideas');
  expect(glides()).toBe(false);
  frame(); frame();
  expect(glides()).toBe(true);
});

it('waits for the last page when it changes right after the start', async () => {
  await show('board'); frame();
  await show('ideas'); frame();
  expect(glides()).toBe(false);
  frame();
  expect(glides()).toBe(true);
});

it('moves nothing before the marker has its place', () => {
  const css = readFileSync('src/renderer/navigation.css', 'utf8');
  expect(css).toMatch(/\.side-nav\[data-marked\]::before \{ transition: inset /);
  expect(css).not.toMatch(/\.side-nav::before \{[^}]*transition/);
});
