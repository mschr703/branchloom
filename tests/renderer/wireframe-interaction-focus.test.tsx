// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WireframeInteractionEditor } from '../../src/renderer/components/WireframeInteractionEditor';
import type { WireframeElement, WireframeInteraction } from '../../src/shared/card-wireframe';

async function mount(trigger: WireframeInteraction['trigger'] = 'click') {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const next = document.createElement('button');
  document.body.append(host, next);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    next.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const button: WireframeElement = { id: 'open', kind: 'button', x: 20, y: 20, width: 120, height: 40, text: 'Details', tone: 'plain' };
  const region: WireframeElement = { ...button, id: 'side', kind: 'panel', text: 'Sidebar' };
  await act(async () => root.render(<WireframeInteractionEditor elements={[button, region]} interactions={[{
    triggerElementId: 'open', panelElementId: 'side', trigger, action: 'toggle-panel', durationMs: 240,
    enterOffsetPx: 24, closedOpacity: 0, reducedMotionDurationMs: 0, focusOnOpen: 'panel', focusOnClose: 'trigger',
  }]} disabled={false} onChange={() => {}} />));
  const launch = host.querySelector<HTMLButtonElement>('.wireframe-interaction-preview button')!;
  const panel = host.querySelector<HTMLDivElement>('.wireframe-interaction-panel')!;
  const escape = () => act(async () => { panel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  return { launch, panel, next, escape };
}

it('restores focus on the next layout when the newly revealed panel was not yet focusable', async () => {
  const { launch, panel, escape } = await mount();
  vi.spyOn(panel,'focus').mockImplementationOnce(() => {});
  launch.focus();
  await act(async () => launch.click());
  expect(document.activeElement).toBe(launch);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(document.activeElement).toBe(panel);
  await escape();
  expect(document.activeElement).toBe(launch);
  expect(launch.getAttribute('aria-expanded')).toBe('false');
});

it('does not pull focus back from a control the user already selected', async () => {
  const { launch, panel, next } = await mount();
  vi.spyOn(panel,'focus').mockImplementationOnce(() => {});
  launch.focus();
  await act(async () => launch.click());
  next.focus();
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(document.activeElement).toBe(next);
  expect(panel.focus).toHaveBeenCalledOnce();
});

it.each(['focus','hover'] as const)('closes a %s preview without reopening it on focus return', async trigger => {
  const { launch, panel, next, escape } = await mount(trigger);
  await act(async () => launch.focus());
  expect(document.activeElement).toBe(panel);
  await escape();
  expect(document.activeElement).toBe(launch);
  await act(async () => { launch.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: panel })); });
  expect(launch.getAttribute('aria-expanded')).toBe('false');
  await act(async () => next.focus());
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(document.activeElement).toBe(next);
  expect(launch.getAttribute('aria-expanded')).toBe('false');
  await act(async () => launch.focus());
  expect(document.activeElement).toBe(panel);
});
