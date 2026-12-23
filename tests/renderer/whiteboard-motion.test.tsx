// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setReduceMotion } from '../../src/renderer/motion';
import { motionTime, useCanvasGlide, useSoftSwap } from '../../src/renderer/whiteboard-motion';

let root: Root;
let host: HTMLElement;
let reduced = false;
const animate = vi.fn();

type Spot = { id: string; x: number; y: number };
function Canvas({ spots, picked = '' }: { spots: Spot[]; picked?: string }) {
  const canvas = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLElement>(null);
  useCanvasGlide(canvas, spots);
  useSoftSwap(details, picked);
  return <><div ref={canvas} data-canvas><button type="button">Box</button></div><aside ref={details}>{picked}</aside></>;
}
const spots = (x: number): Spot[] => [{ id: 'a', x, y: 0 }, { id: 'b', x: 300, y: 0 }];
const render = (node: React.ReactNode) => act(() => root.render(node));
const gliding = () => host.querySelector('[data-canvas]')!.hasAttribute('data-gliding');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  reduced = false;
  animate.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setReduceMotion(false);
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('skips transitions for the system preference and for the switch in the app', () => {
  expect(motionTime(180)).toBe(180);
  reduced = true;
  expect(motionTime(180)).toBe(0);
  reduced = false;
  setReduceMotion(true);
  expect(motionTime(180)).toBe(0);
});

it('lets boxes glide to a new saved place and then stops', () => {
  render(<Canvas spots={spots(0)} />);
  expect(gliding()).toBe(false);
  render(<Canvas spots={spots(120)} />);
  expect(gliding()).toBe(true);
  act(() => vi.advanceTimersByTime(400));
  expect(gliding()).toBe(false);
});

it('stays still when a refresh brings the same places or only new boxes', () => {
  render(<Canvas spots={spots(0)} />);
  render(<Canvas spots={spots(0)} />);
  render(<Canvas spots={[...spots(0), { id: 'c', x: 600, y: 0 }]} />);
  render(<Canvas spots={spots(0).slice(1)} />);
  expect(gliding()).toBe(false);
});

it('ends the glide at once when the next input starts', () => {
  for (const type of ['keydown', 'wheel', 'pointerdown']) {
    render(<Canvas spots={spots(0)} />);
    render(<Canvas spots={spots(120)} />);
    expect(gliding()).toBe(true);
    act(() => { host.querySelector('button')!.dispatchEvent(new Event(type, { bubbles: true })); });
    expect(gliding(), type).toBe(false);
  }
});

it('does not glide under a pointer that is still pressed', () => {
  render(<Canvas spots={spots(0)} />);
  act(() => { host.querySelector('button')!.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  render(<Canvas spots={spots(120)} />);
  expect(gliding()).toBe(false);
  act(() => { window.dispatchEvent(new Event('pointerup')); });
  render(<Canvas spots={spots(240)} />);
  expect(gliding()).toBe(true);
});

it('moves without a glide when motion is reduced', () => {
  render(<Canvas spots={spots(0)} picked="a" />);
  setReduceMotion(true);
  render(<Canvas spots={spots(120)} picked="b" />);
  expect(gliding()).toBe(false);
  expect(animate).not.toHaveBeenCalled();
});

it('softens the details once per selection, not on every refresh', () => {
  render(<Canvas spots={spots(0)} picked="a" />);
  expect(animate).not.toHaveBeenCalled();
  render(<Canvas spots={spots(0)} picked="b" />);
  render(<Canvas spots={spots(0)} picked="b" />);
  expect(animate).toHaveBeenCalledOnce();
});

it('keeps every transition in the style sheet behind both switches', () => {
  const sheet = new CSSStyleSheet();
  // jsdom does not know nested @starting-style. It only holds a starting value.
  sheet.replaceSync(readFileSync('src/renderer/whiteboard-motion.css', 'utf8').replaceAll('\r\n', '\n').replace(/@starting-style .*\n/, ''));
  const [media, ...rest] = [...sheet.cssRules] as [CSSMediaRule, ...CSSStyleRule[]];
  expect(media.conditionText).toBe('(prefers-reduced-motion: no-preference)');
  const moving = [...media.cssRules].filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
  expect(moving.length).toBeGreaterThan(3);
  for (const rule of moving) expect(rule.selectorText).toMatch(/^:root:not\(\[data-motion=['"]reduced['"]\]\) /);
  // The shared switch in motion.css stops everything else, so nothing outside the media query may move.
  expect(rest.filter(rule => /transition|animation/.test(rule.cssText))).toEqual([]);
});
