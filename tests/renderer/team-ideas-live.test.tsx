// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { TeamIdeaCollection } from '../../src/renderer/components/TeamIdeaCollection';
import type { TeamBoardWatchEvent } from '../../src/shared/team-board-watch';
import type { TeamIdeaRow } from '../../src/shared/team-trello';

const row = (id: string): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false });
let host: HTMLElement, root: Root, hidden: boolean, ideas: TeamIdeaRow[];
let listeners: Set<(event: TeamBoardWatchEvent) => void>;
const read = vi.fn(), start = vi.fn(), stop = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  hidden = false; ideas = []; listeners = new Set();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  read.mockReset().mockImplementation(async () => ({ projectId: 'p', texts: true, ideas }));
  start.mockReset().mockResolvedValue(undefined);
  stop.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('studio', { teamIdeas: read, startTeamBoardWatch: start, stopTeamBoardWatch: stop,
    onTeamBoardEvent: (listener: (event: TeamBoardWatchEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'reader', workspaceId: 'w', role: 'viewer', revokedAt: null }, projects: [{ id: 'p', canEditDraft: false }] }),
    agents: vi.fn().mockResolvedValue([]), teamBoard: vi.fn(), teamWhiteboard: vi.fn().mockResolvedValue({ projectId: 'p', nodes: [] }) });
  host = document.body.appendChild(document.createElement('main')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'hidden');
});

const render = (refreshed = 0) => act(async () => root.render(
  <SharedIdeasView workspaceId="w" projectId="p" expectedMemberId="reader" onOpenWhiteboard={vi.fn()} refreshed={refreshed} />));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tell = (type: TeamBoardWatchEvent['type'], watchId = start.mock.calls[0]![0].watchId as string) => act(async () => { for (const listener of listeners) listener({ watchId, type }); });
const titles = () => [...host.querySelectorAll('.team-ideas li strong')].map(item => item.textContent);
const section = () => host.querySelector('.team-ideas');

it('shows the first shared ideas to somebody who has the empty page open', async () => {
  await render();
  expect(section()!.textContent).toContain('Noch keine Trello-Ideen');
  expect(section()!.querySelector('header button[aria-label]')).not.toBeNull();
  await tell('connected');
  await wait(20_000);
  ideas = [row('a'), row('b')];
  await tell('changed');
  await wait(0);
  expect(titles()).toEqual(['Idea a', 'Idea b']);
  expect(section()!.textContent).not.toContain('Noch keine Trello-Ideen');
  expect(start).toHaveBeenCalledExactlyOnceWith({ watchId: expect.any(String), workspaceId: 'w', projectId: 'p' });
});

it('keeps a distance between two reads while the project is busy, and misses nothing', async () => {
  await render();
  expect(read).toHaveBeenCalledTimes(1);
  // Whatever happened between the first read and the connection is read as well.
  await tell('connected');
  await wait(4_900);
  expect(read).toHaveBeenCalledTimes(1);
  await wait(200);
  expect(read).toHaveBeenCalledTimes(2);
  for (let second = 0; second < 10; second++) { await tell('changed'); await wait(1_000); }
  expect(read).toHaveBeenCalledTimes(4);
  ideas = [row('a')];
  await tell('changed');
  await wait(5_000);
  expect(titles()).toEqual(['Idea a']);
  const now = read.mock.calls.length;
  await wait(60_000);
  expect(read).toHaveBeenCalledTimes(now);
});

it('looks once more when somebody comes back to the window after a while', async () => {
  await render(); await tell('connected'); await wait(6_000);
  const now = read.mock.calls.length;
  const focus = async () => { await act(async () => { window.dispatchEvent(new Event('focus')); }); await wait(0); };
  await focus();
  expect(read).toHaveBeenCalledTimes(now);
  await wait(61_000);
  await focus();
  expect(read).toHaveBeenCalledTimes(now + 1);
});

it('never replaces a newer answer with an older one', async () => {
  await render(); await tell('connected'); await wait(20_000);
  let late!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  await tell('changed'); await wait(0);
  ideas = [row('a'), row('b')];
  await act(async () => section()!.querySelector<HTMLButtonElement>('header button[aria-label]')!.click());
  expect(titles()).toEqual(['Idea a', 'Idea b']);
  await act(async () => late({ projectId: 'p', texts: true, ideas: [row('a')] }));
  expect(titles()).toEqual(['Idea a', 'Idea b']);
});

it('keeps what somebody is looking for when new ideas arrive', async () => {
  ideas = [row('a'), row('b')];
  await render(); await tell('connected'); await wait(20_000);
  const field = section()!.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'idea b');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  ideas = [row('a'), row('b'), row('b2'), row('c')];
  await tell('changed'); await wait(0);
  expect(section()!.querySelector('input[type="search"]')).toBe(field);
  expect(field.value).toBe('idea b');
  expect(titles()).toEqual(['Idea b', 'Idea b2']);
});

it('ignores the news of another view', async () => {
  await render(); await tell('connected'); await wait(6_000);
  const now = read.mock.calls.length;
  await tell('changed', 'somebody-else');
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(now);
});

it('waits with a hidden window and reads once it is back', async () => {
  await render(); await tell('connected'); await wait(6_000);
  hidden = true; ideas = [row('a')];
  const now = read.mock.calls.length;
  await tell('changed'); await wait(20_000);
  expect(read).toHaveBeenCalledTimes(now);
  hidden = false;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await wait(0);
  expect(titles()).toEqual(['Idea a']);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(now + 1);
});

it.each(['refused', 'older'])('looks by itself every half minute when the host sends no news (%s)', async (kind) => {
  if (kind === 'refused') start.mockRejectedValue(Error('refused'));
  else Object.assign(window.studio, { startTeamBoardWatch: undefined, onTeamBoardEvent: undefined });
  await render();
  ideas = [row('a')];
  await wait(29_000);
  expect(titles()).toEqual([]);
  await wait(2_000);
  expect(titles()).toEqual(['Idea a']);
});

it('looks by itself after the connection was lost', async () => {
  await render(); await tell('connected'); await wait(6_000);
  await tell('disconnected');
  await wait(10_000);
  ideas = [row('a')];
  await wait(31_000);
  expect(titles()).toEqual(['Idea a']);
});

it('never shows the late answer of another project', async () => {
  const show = (projectId: string) => act(async () => root.render(<TeamIdeaCollection workspaceId="w" projectId={projectId} expectedMemberId="reader" />));
  vi.mocked(window.studio.teamWorkspace).mockResolvedValue({ member: { id: 'reader', workspaceId: 'w', role: 'viewer', revokedAt: null }, projects: [{ id: 'p' }, { id: 'q' }] } as never);
  let late!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { late = resolve; })).mockImplementation(() => new Promise(() => undefined));
  await show('p');
  await show('q');
  await act(async () => late({ projectId: 'p', texts: true, ideas: [row('a')] }));
  expect(read).toHaveBeenCalledTimes(2);
  expect(section()).toBeNull();
});

it('lets new ideas come in softly and closes the gap of a taken one', async () => {
  let played: Record<string, unknown> = {};
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, [...this.parentElement!.children].indexOf(this) * 100, 200, 90);
  });
  Object.assign(Element.prototype, { getAnimations: () => [], animate(this: HTMLElement, frames: Keyframe[]) {
    played[this.dataset.idea ?? this.className] = frames[0]!.transform; return { cancel: () => {} };
  } });
  try {
    await render(); await tell('connected'); await wait(20_000);
    expect(played).toEqual({});
    ideas = [row('a'), row('b')];
    await tell('changed'); await wait(20_000);
    expect(played).toMatchObject({ a: 'translateY(6px)', b: 'translateY(6px)' });
    played = {};
    ideas = [{ ...row('a'), taken: true }, row('b')];
    await tell('changed'); await wait(20_000);
    expect(played).toMatchObject({ b: 'translate(0px, 100px)' });
    played = {};
    await tell('changed'); await wait(20_000);
    expect(played).toEqual({});
  } finally {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, 'animate'); Reflect.deleteProperty(Element.prototype, 'getAnimations');
  }
});

it('keeps the ideas when a look in the background fails, but says so after a click', async () => {
  ideas = [row('a')];
  await render(); await tell('connected'); await wait(6_000);
  read.mockRejectedValueOnce(Error('offline'));
  await tell('changed'); await wait(6_000);
  expect(titles()).toEqual(['Idea a']);
  read.mockRejectedValueOnce(Error('offline'));
  await act(async () => section()!.querySelector<HTMLButtonElement>('header button[aria-label]')!.click());
  expect(section()!.querySelector('[role="alert"]')).not.toBeNull();
  // The next news brings the list back without another click.
  await tell('changed'); await wait(6_000);
  expect(titles()).toEqual(['Idea a']);
});

it('reads the ideas again with every refresh on the page', async () => {
  await render();
  ideas = [row('a')];
  await act(async () => host.querySelector<HTMLButtonElement>('.shared-boxes header button')!.click());
  expect(titles()).toEqual(['Idea a']);
  ideas = [row('a'), row('b')];
  await act(async () => section()!.querySelector<HTMLButtonElement>('header button[aria-label]')!.click());
  expect(titles()).toEqual(['Idea a', 'Idea b']);
  ideas = [row('b')];
  await render(1);
  expect(titles()).toEqual(['Idea b']);
});

it('reads the shared whiteboard again with the refresh of the app and keeps the search there', async () => {
  const box = (id: string) => ({ projectId: 'p', id, title: 'Box ' + id, description: '', revision: 1, updatedAt: '2026-03-01T10:00:00Z', planState: 'draft', reference: null });
  const board = vi.mocked(window.studio.teamWhiteboard);
  board.mockResolvedValue({ projectId: 'p', nodes: [box('a')] } as never);
  await render();
  const field = host.querySelector<HTMLInputElement>('.shared-boxes input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'box');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  board.mockResolvedValue({ projectId: 'p', nodes: [box('a'), box('b')] } as never);
  await render();
  expect(host.querySelectorAll('.shared-boxes li')).toHaveLength(1);
  await render(1);
  expect(host.querySelectorAll('.shared-boxes li')).toHaveLength(2);
  expect(host.querySelector<HTMLInputElement>('.shared-boxes input[type="search"]')!.value).toBe('box');
});

it.each([['changed', 'disconnected'], ['disconnected']] as const)('ends the connection and every look with the page (%s)', async (...news) => {
  await render();
  for (const type of news) await tell(type);
  await act(async () => root.render(null));
  expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[0]![0].watchId);
  expect(listeners.size).toBe(0);
  const now = read.mock.calls.length;
  await wait(60_000);
  expect(read).toHaveBeenCalledTimes(now);
});
