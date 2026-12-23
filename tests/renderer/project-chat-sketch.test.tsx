// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectChatReply } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'project-1', name: 'Synthetic project', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const sketch = { boxes: [{ title: 'Einwurf', text: '', shape: 'step' as const }, { title: 'Reicht das Geld?', text: 'Preis am Schild', shape: 'decision' as const }, { title: 'Ausgabe', text: '', shape: 'step' as const }],
  lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: 'ja' }] };
const answer = (title: string): ProjectChatReply => ({ answer: 'Hier ist der Ablauf.', basis: 'general', sources: [],
  index: { projectId: 'project-1', state: 'ready', indexedAt: null, gitRef: null, counts: { task: 0, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null },
  suggestion: { kind: 'canvas', title, body: 'Vom Einwurf bis zur Dose.', steps: ['Einwurf', 'Reicht das Geld?: Preis am Schild', 'Ausgabe'], sketch } });

let mount: HTMLDivElement, root: Root;
const discuss = vi.fn(), onShowSketch = vi.fn(), onSaveCanvas = vi.fn();
const draft = () => mount.querySelector<HTMLElement>('.project-chat-draft')!;
const button = (text: string) => [...draft().querySelectorAll('button')].find(item => item.textContent?.includes(text));
const click = (text: string) => act(async () => button(text)!.click());
async function say(text: string) {
  const field = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}
beforeEach(async () => {
  for (const mock of [discuss, onShowSketch, onSaveCanvas]) mock.mockReset();
  discuss.mockResolvedValueOnce(answer('Ablauf')).mockResolvedValueOnce(answer('Kürzerer Ablauf'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject: discuss, workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }) } });
  mount = document.body.appendChild(document.createElement('div'));
  root = createRoot(mount);
  await act(async () => root.render(<ProjectChat snapshot={snapshot} onOpenCard={() => undefined} onSaveCanvas={onSaveCanvas} onShowSketch={onShowSketch} />));
  await say('Zeichne den Ablauf');
});
afterEach(() => { act(() => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });

it('lists the boxes with their connections and hands them to the whiteboard only after a click', async () => {
  expect([...draft().querySelectorAll('.project-chat-sketch > li')].map(item => item.textContent)).toEqual(['Einwurf→ Reicht das Geld?', 'Reicht das Geld?Preis am Schildja → Ausgabe', 'Ausgabe']);
  expect(draft().textContent).toContain('3 Boxen');
  expect(onShowSketch).not.toHaveBeenCalled();
  await click('Auf dem Whiteboard ansehen');
  expect(onShowSketch).toHaveBeenCalledExactlyOnceWith({ title: 'Ablauf', body: 'Vom Einwurf bis zur Dose.', sketch, onSaved: expect.any(Function) });
  expect(button('Auf dem Whiteboard ansehen')!.disabled).toBe(false);
  await act(async () => onShowSketch.mock.calls[0]![0].onSaved());
  expect(button('Im Whiteboard gespeichert')!.disabled).toBe(true);
  expect(onSaveCanvas).not.toHaveBeenCalled();
});

it('says which box is a card that exists', async () => {
  const [first, ...others] = sketch.boxes;
  discuss.mockReset().mockResolvedValueOnce({ ...answer('Plan'), suggestion: { ...answer('Plan').suggestion!, sketch: { ...sketch, boxes: [{ ...first!, shape: 'card', cardId: 'c1' }, ...others] } } });
  await say('Zeichne ihn mit unseren Karten');
  expect([...draft().querySelectorAll('.project-chat-sketch > li')].map(item => item.textContent)).toEqual(['EinwurfVorhandene Karte→ Reicht das Geld?', 'Reicht das Geld?Preis am Schildja → Ausgabe', 'Ausgabe']);
});

it('sends the open sketch along so that the manager can correct it, but not a saved one', async () => {
  expect(discuss.mock.calls[0]![0]).not.toHaveProperty('sketch');
  await say('Mach es kürzer');
  expect(discuss.mock.calls[1]![0].sketch).toEqual({ title: 'Ablauf', ...sketch });
  expect(draft().querySelector('input')!.value).toBe('Kürzerer Ablauf');
  await click('Auf dem Whiteboard ansehen');
  await act(async () => onShowSketch.mock.calls[0]![0].onSaved());
  discuss.mockResolvedValueOnce({ ...answer(''), suggestion: null });
  await say('Danke');
  expect(discuss.mock.calls[2]![0]).not.toHaveProperty('sketch');
});

it('names the sources of the draft the way the answer does', async () => {
  const source = { kind: 'task' as const, sourceId: '57580d5c-0000-4000-8000-000000000000', title: 'Münzschlitz bauen', cardId: 'slot' };
  discuss.mockReset().mockResolvedValueOnce({ ...answer('Mit Quelle'), sources: [source] as unknown as ProjectChatReply['sources'] });
  await say('Und mit meiner Karte?');
  expect(draft().querySelector('.project-chat-draft-origin')!.textContent).toBe('Aus der Antwort mit Aufgabe · Münzschlitz bauen');
});

it('can still become one note', async () => {
  await click('Als eine Notiz speichern');
  expect(draft().querySelector('.project-chat-sketch')).toBeNull();
  expect([...draft().querySelectorAll('textarea')].at(-1)!.value).toBe('Einwurf\nReicht das Geld?: Preis am Schild\nAusgabe');
  await click('Im Whiteboard speichern');
  expect(onSaveCanvas.mock.calls[0]![0]).toBe('Ablauf');
  expect(onShowSketch).not.toHaveBeenCalled();
});

it('shows why the whiteboard could not open and keeps the draft', async () => {
  onShowSketch.mockRejectedValue(new Error('Synthetic refusal'));
  await click('Auf dem Whiteboard ansehen');
  expect(mount.querySelector('[role=alert]')!.textContent).toContain('Synthetic refusal');
  expect(button('Auf dem Whiteboard ansehen')!.disabled).toBe(false);
});

it('compares the sketch of a shared project on the team whiteboard, or takes the one note that is checked first', async () => {
  await act(async () => root.unmount());
  root = createRoot(mount);
  discuss.mockReset().mockResolvedValue(answer('Ablauf'));
  const chat = (props: object) => act(async () => root.render(<ProjectChat snapshot={snapshot} workspaceId="cloud-1" onSharedDraft={vi.fn()} onOpenCard={() => undefined} onSaveCanvas={onSaveCanvas} onShowSketch={onShowSketch} {...props} />));
  await chat({});
  await say('Zeichne den Ablauf');
  expect(draft().textContent).toContain('Erst wenn du sie dort übernimmst, sehen alle im Projekt die Boxen.');
  expect(draft().textContent).toContain('Die Boxen können Text aus Kartenbeschreibungen enthalten.');
  expect(button('Fürs Team-Whiteboard prüfen')).toBeUndefined();
  await click('Auf dem Team-Whiteboard ansehen');
  expect(onShowSketch).toHaveBeenCalledExactlyOnceWith({ title: 'Ablauf', body: 'Vom Einwurf bis zur Dose.', sketch, describes: true, onSaved: expect.any(Function) });
  expect(onSaveCanvas).not.toHaveBeenCalled();
  await click('Als eine Notiz speichern');
  expect(draft().querySelector('.project-chat-sketch')).toBeNull();
  expect(button('Auf dem Team-Whiteboard ansehen')).toBeUndefined();
  expect(button('Fürs Team-Whiteboard prüfen')).toBeDefined();
});
