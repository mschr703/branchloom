// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import { TeamReplySketch } from '../../src/renderer/components/TeamReplySketch';
import { SketchHandoff } from '../../src/renderer/sketch-handoff';

const sketch = { title: 'Ablauf am Automaten', boxes: [{ title: 'Münze', text: '', shape: 'step' as const }, { title: 'Dose', text: 'Mit Geräusch.', shape: 'step' as const }], lines: [{ from: 0, to: 1, label: 'reicht' }] };
const reply = { id: '11111111-2222-4333-8444-555555555555', projectId: 'p', sketch } as unknown as TeamManagerReply;
let host: HTMLDivElement, root: Root;
const show = vi.fn();
const render = (props: Partial<Parameters<typeof TeamReplySketch>[0]> = {}, connected = true) => act(async () => root.render(
  <SketchHandoff.Provider value={connected ? { sketch: null, show, close: () => undefined } : null}><TeamReplySketch reply={reply} newest mayEdit {...props} /></SketchHandoff.Provider>));
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.includes(text));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); show.mockReset();
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('lists the drawing and hands it to the whiteboard only after a click', async () => {
  await render();
  expect(host.querySelector('section')!.getAttribute('aria-label')).toBe('Skizze: Ablauf am Automaten');
  expect([...host.querySelectorAll('li')].map(item => item.textContent)).toEqual(['Münzereicht → Dose', 'DoseMit Geräusch.']);
  expect(host.textContent).toContain('Erst wenn du sie dort übernimmst, sehen alle im Projekt die Boxen.');
  expect(host.textContent).not.toContain('Kartenbeschreibungen');
  expect(show).not.toHaveBeenCalled();
  await act(async () => button('Auf dem Team-Whiteboard ansehen')!.click());
  const { title, ...drawing } = sketch;
  expect(show).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', replyId: reply.id, title, body: '', sketch: drawing, describes: undefined });
});

it('says that boxes made from descriptions become readable for everyone', async () => {
  await render({ reply: { ...reply, usesDescriptions: true } });
  expect(host.textContent).toContain('Die Boxen können Text aus Kartenbeschreibungen enthalten.');
  await act(async () => button('Auf dem Team-Whiteboard ansehen')!.click());
  expect(show.mock.calls[0]![0]).toMatchObject({ describes: true });
});

it('keeps an older drawing folded and one that just arrived open', async () => {
  await render({ newest: false });
  expect(host.querySelector('li')).toBeNull();
  await act(async () => button('Skizze ansehen')!.click());
  expect(host.querySelectorAll('li')).toHaveLength(2);
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  await render({ newest: false });
  expect(host.querySelectorAll('li')).toHaveLength(2);
});

it('shows the drawing without the way to the whiteboard when someone may not edit there', async () => {
  await render({ mayEdit: false });
  expect(host.querySelectorAll('li')).toHaveLength(2);
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).toContain('Zum Übernehmen fehlt dir das Recht, Entwürfe zu bearbeiten.');
  await render({}, false);
  expect(host.querySelector('button')).toBeNull();
});

it('shows nothing below an answer without a drawing', async () => {
  await render({ reply: { ...reply, sketch: undefined } });
  expect(host.innerHTML).toBe('');
});
