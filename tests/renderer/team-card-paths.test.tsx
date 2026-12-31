// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardPaths } from '../../src/renderer/components/TeamCardPaths';
import { AGENT_CONTEXT_WITHHELD } from '../../src/shared/team-agent-context';

const scope = { workspaceId: 'w1', projectId: 'p1', expectedMemberId: 'm1' }, base = 'a'.repeat(40);
const studio: Record<string, ReturnType<typeof vi.fn>> = {};
let host: HTMLElement, root: Root, saved: string[], revision: number;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  saved = ['docs/karte.md', 'src/']; revision = 4;
  studio.teamCardBrief = vi.fn(async (request) => ({ ...request, memberId: 'm1', revision: request.expectedRevision, description: '', base, task: { references: saved.length ? { entries: saved, total: saved.length } : undefined } }));
  studio.checkTeamProjectPath = vi.fn(async ({ path }) => ({ checked: true, path }));
  studio.setTeamCardPaths = vi.fn(async ({ paths }) => { saved = paths; revision += 1; return { cardId: 'c1', revision, paths, repeated: false }; });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

const render = (props: object) => root.render(<TeamCardPaths {...scope} card={{ id: 'c1', revision }} canManageTask onReload={async () => render(props)} {...props} />);
const show = (props: object = {}) => act(async () => render(props));
const button = (label: string) => [...host.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === label);
const press = (label: string) => act(async () => button(label)!.click());
const listed = () => [...host.querySelectorAll('li code')].map((item) => item.textContent);
async function add(path: string) {
  if (!host.querySelector('input')) await press('Datei oder Ordner hinzufügen');
  await act(async () => {
    const input = host.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, path);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

it('names the files and folders agents read first, also to people who may not change them', async () => {
  await show({ canManageTask: false });
  expect(studio.teamCardBrief).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: 'c1', expectedRevision: 4, withTask: true });
  expect(listed()).toEqual(['docs/karte.md', 'src/']);
  expect(host.textContent).toContain('Agenten bekommen nur die Pfade und sehen dort bei Bedarf zuerst nach.');
  expect(host.querySelectorAll('button, input')).toHaveLength(0);
  saved = []; revision = 5;
  await show({ canManageTask: false });
  expect(host.textContent).toBe('');
});

it('looks a new path up in the own project folder and saves the list for everybody only on request', async () => {
  studio.checkTeamProjectPath!.mockResolvedValue({ checked: true, path: 'tests/' });
  await show();
  await add(' .\\tests ');
  expect(studio.checkTeamProjectPath).toHaveBeenCalledExactlyOnceWith({ ...scope, path: 'tests', commit: base });
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'tests/']);
  await press('„docs/karte.md“ entfernen');
  expect(studio.setTeamCardPaths).not.toHaveBeenCalled();
  await press('Für alle speichern');
  expect(studio.setTeamCardPaths!.mock.calls).toEqual([[{ ...scope, cardId: 'c1', expectedRevision: 4, mutationId: expect.any(String), paths: ['src/', 'tests/'] }]]);
  expect(listed()).toEqual(['src/', 'tests/']);
  expect(button('Für alle speichern')).toBeUndefined();
});

it('does not add what the project does not have, and says when nobody could look', async () => {
  await show();
  studio.checkTeamProjectPath!.mockResolvedValue({ checked: true, path: null });
  await add('weg.md');
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('„weg.md“ gibt es in dem Stand nicht, mit dem Agenten hier starten.');
  expect(host.querySelector('input')!.value).toBe('weg.md');
  await add('../weg.md');
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('Bitte einen Pfad innerhalb des Projekts angeben, zum Beispiel docs/plan.md.');
  studio.checkTeamProjectPath!.mockResolvedValue({ checked: true, path: 'src/' });
  await add('src');
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('„src/“ steht schon in der Liste.');
  expect(listed()).toHaveLength(2);
  studio.checkTeamProjectPath!.mockResolvedValue({ checked: false, path: 'neu.md' });
  await add('neu.md');
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'neu.md']);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain('„neu.md“ konnte auf diesem Gerät nicht geprüft werden. Agenten bekommen es nur, wenn es in ihrem Stand liegt.');
});

it('keeps the unsent list when the team server refuses it, and can take it back', async () => {
  studio.setTeamCardPaths!.mockRejectedValue(new Error(AGENT_CONTEXT_WITHHELD));
  await show();
  await add('.env.test');
  await press('Für alle speichern');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('könnte Zugangsdaten oder private Pfade nennen');
  expect(listed()).toContain('.env.test');
  await press('Verwerfen');
  expect(listed()).toEqual(['docs/karte.md', 'src/']);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('offers a card without paths only the way to add one, and stops at 20', async () => {
  saved = [];
  await show();
  expect(host.textContent).toBe('Datei oder Ordner hinzufügen');
  await show({ canManageTask: false });
  expect(host.innerHTML).toBe('');
  await show({ canManageTask: true });
  saved = Array.from({ length: 20 }, (_, at) => `f${at}.md`); revision = 5;
  await show();
  expect(listed()).toHaveLength(20);
  expect(button('Datei oder Ordner hinzufügen')).toBeUndefined();
});

it('repeats exactly the same request once the team server answers again', async () => {
  await show();
  await add('neu.md');
  studio.setTeamCardPaths!.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await press('Für alle speichern');
  await show({ offline: true });
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'neu.md']);
  expect(button('Dieselbe Änderung erneut senden')!.disabled).toBe(true);
  await show({ offline: false });
  await press('Dieselbe Änderung erneut senden');
  const sent = studio.setTeamCardPaths!.mock.calls.map(([request]) => request);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'neu.md']);
  expect(button('Für alle speichern')).toBeUndefined();
});

it('asks for the list only while the team server answers, and again after an outage', async () => {
  await show({ offline: true });
  expect(host.textContent).toBe('');
  expect(studio.teamCardBrief).not.toHaveBeenCalled();
  await show({ offline: false });
  expect(listed()).toEqual(['docs/karte.md', 'src/']);
  await show({ offline: true });
  expect(listed()).toEqual(['docs/karte.md', 'src/']);
  saved = ['docs/neu.md'];
  await show({ offline: false });
  expect(listed()).toEqual(['docs/neu.md']);
  expect(studio.teamCardBrief).toHaveBeenCalledTimes(2);
});

it('keeps a path somebody is typing while the team server is silent, and looks it up only afterwards', async () => {
  await show();
  await press('Datei oder Ordner hinzufügen');
  await show({ offline: true });
  await add('neu.md');
  expect(button('Hinzufügen')!.disabled).toBe(true);
  expect(studio.checkTeamProjectPath).not.toHaveBeenCalled();
  await show({ offline: false });
  expect(host.querySelector('input')!.value).toBe('neu.md');
  await add('neu.md');
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'neu.md']);
});

it('asks again by itself after an outage, and offers no button until then', async () => {
  studio.teamCardBrief!.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  await show({ offline: true });
  expect(button('Erneut laden')!.disabled).toBe(true);
  await show({ offline: false });
  expect(listed()).toEqual(['docs/karte.md', 'src/']);
});

it('says that somebody changed the card before an older list replaces the new one', async () => {
  await show();
  await add('neu.md');
  expect(host.querySelector('[role="status"]')).toBeNull();
  saved = ['docs/karte.md', 'src/', 'von-ada.md']; revision = 5;
  await show();
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'neu.md']);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Die Karte hat sich geändert. Prüfe deine Eingaben vor dem Speichern.');
  await press('Verwerfen');
  expect(listed()).toEqual(['docs/karte.md', 'src/', 'von-ada.md']);
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it('says when it could not be read and asks again', async () => {
  studio.teamCardBrief!.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Die Dateien und Ordner dieser Karte konnten nicht geladen werden.');
  await press('Erneut laden');
  expect(listed()).toHaveLength(2);
  // Whoever lost the right to see them sees nothing.
  studio.teamCardBrief!.mockResolvedValue({ workspaceId: 'w1', projectId: 'p1', memberId: 'm1', cardId: 'c1', revision: 5, description: null, task: null });
  revision = 5;
  await show();
  expect(host.textContent).toBe('');
});
