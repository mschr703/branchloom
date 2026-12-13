// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamCoordinationGroup, TeamCoordinationSnapshot } from '../../src/shared/team-coordination';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT } from '../../src/shared/team-coordination';
import { TeamCoordinationPanel } from '../../src/renderer/components/TeamCoordinationPanel';

type Props = ComponentProps<typeof TeamCoordinationPanel>;
const target = { workspaceId: 'ws', projectId: 'project', cardId: 'api' };
const cards: Props['cards'] = [
  { id: 'api', title: 'Vertrag definieren', planningArea: 'Login' },
  { id: 'else', title: 'Ablage' },
  { id: 'ui', title: 'Maske bauen', planningArea: 'Login' },
  { id: 'private', title: 'Fremdes Projekt', projectId: 'foreign' },
  { id: 'archived', title: 'Archiv', archivedAt: '2026-01-01' },
];
const stamp = '2026-04-04T10:00:00Z';
const group: TeamCoordinationGroup = {
  id: 'group', revision: 3, updatedAt: stamp, stale: false, agreement: 'API liefert den Status. UI zeigt ihn an.',
  cards: [{ id: 'api', title: 'Vertrag definieren', active: true, changed: false },
    { id: 'ui', title: 'Maske bauen', active: true, changed: false }],
  messages: [{ id: 'q', cardId: 'ui', runId: 'run-ui', createdAt: stamp, text: 'Welches Feld?', replyTo: null, kind: 'question' }],
};
const empty: TeamCoordinationSnapshot = { ...target, canManage: true, group: null };
const connected: TeamCoordinationSnapshot = { ...empty, group };
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
function deferred() {
  let resolve!: (value: TeamCoordinationSnapshot) => void;
  const promise = new Promise<TeamCoordinationSnapshot>((done) => { resolve = done; });
  return { promise, resolve };
}
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.(); cleanup = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals();
});

async function setup(initial: TeamCoordinationSnapshot | Promise<TeamCoordinationSnapshot> | null, extra: Partial<Props> = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const read = vi.fn().mockResolvedValue(initial);
  const save = vi.fn().mockResolvedValue(connected);
  const post = vi.fn();
  vi.stubGlobal('studio', initial ? { teamCoordination: read, saveTeamCoordination: save, postTeamCoordination: post } : {});
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (overrides: Partial<Props> = {}) => act(async () => {
    root.render(<TeamCoordinationPanel {...target} cards={cards} {...extra} {...overrides} />);
  });
  await render();
  const button = (text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === text)!;
  const click = (node: HTMLElement) => act(async () => { node.click(); });
  const editor = () => host.querySelector('textarea')!;
  const input = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor(), value);
    editor().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const summary = () => host.querySelector('summary')!;
  const choices = () => [...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  if (summary() && !extra.initiallyOpen) await click(summary());
  return { host, read, save, post, render, click, button, editor, input, summary, choices };
}

it('suggests a related card and requires explicit confirmation of the agent exchange', async () => {
  const view = await setup(empty);
  expect(view.read).toHaveBeenCalledExactlyOnceWith(target);
  await view.click(view.button('Karten verbinden'));
  expect(view.editor().maxLength).toBe(TEAM_AGREEMENT_LIMIT);
  expect(view.host.textContent).toContain('Fragen, Antworten und Hinweise');
  expect(view.choices()).toHaveLength(2);
  expect(view.choices()[0]?.parentElement?.textContent).toContain('Maske bauen');
  expect(view.choices()[0]?.parentElement?.textContent).toContain('Gleicher Planungsbereich');
  expect(view.choices().some((item) => item.checked)).toBe(false);
  await view.input('  Vertrag testen  ');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.choices()[0]!);
  const search = view.host.querySelector<HTMLInputElement>('input[type=search]')!;
  const enter = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
  search.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  expect(view.save).not.toHaveBeenCalled();
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: null, expectedRevision: 0,
    cardIds: ['api', 'ui'], agreement: 'Vertrag testen' });
  expect(view.host.querySelector('.team-coordination-agreement')?.textContent).toBe(group.agreement);
  expect(view.post).not.toHaveBeenCalled();
});

it('limits the selected group including the current card and permits deselection', async () => {
  const view = await setup(empty, { cards: [cards[0]!, ...Array.from({ length: 10 }, (_, n) => ({
    id: 'card-' + n, title: 'Schritt ' + n,
  }))] });
  await view.click(view.button('Karten verbinden'));
  for (let i = 1; i < TEAM_CARD_LIMIT; i++) await view.click(view.choices().find((item) => !item.checked)!);
  expect(view.choices().filter((item) => item.checked)).toHaveLength(TEAM_CARD_LIMIT - 1);
  expect(view.choices().filter((item) => !item.checked).every((item) => item.disabled)).toBe(true);
  await view.click(view.choices()[0]!);
  expect(view.choices().some((item) => !item.checked && !item.disabled)).toBe(true);
});

it('renders confirmed questions and answers in order, attributed to the actual run, without manual posts', async () => {
  const view = await setup({ ...connected, canManage: false }, { cards: cards.map((card) =>
    card.id === 'ui' ? { ...card, memberRun: { runId: 'run-ui', actorName: 'Ada' } } : card) });
  expect(view.summary().textContent).toContain('1 offene Frage');
  expect(view.host.querySelector('.team-coordination-history')?.textContent).toContain('Ada');
  expect(view.host.querySelector('form,textarea,button')).toBeNull();
  view.read.mockResolvedValue({ ...connected, canManage: false, group: { ...group, messages: [...group.messages, {
    id: 'answer', kind: 'answer', text: 'statusCode', runId: 'run-api', cardId: 'api', replyTo: 'q', createdAt: '2026-04-04T10:01:00Z',
  }] } });
  await tick();
  const history = view.host.querySelectorAll('.team-coordination-history li');
  expect(history[0]?.getAttribute('data-kind')).toBe('question');
  expect(history[0]?.textContent).toContain('Welches Feld?');
  expect(history[1]?.querySelector('blockquote')).toBeNull();
  expect(history[1]?.textContent).toContain('statusCode');
  expect(view.summary().textContent).not.toContain('offene Frage');
  expect(view.post).not.toHaveBeenCalled();
  expect(view.save).not.toHaveBeenCalled();
});

it('preserves an edit across message updates and prevents overwriting a newer agreement', async () => {
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten'));
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.input('Mein Entwurf');
  await tick();
  expect(view.editor().value).toBe('Mein Entwurf');
  expect(view.button('Absprache bestätigen').disabled).toBe(false);
  view.read.mockResolvedValue({ ...connected, group: { ...group, revision: 4, agreement: 'Neuer Stand' } });
  await tick();
  expect(view.editor().value).toBe('Mein Entwurf');
  expect(view.host.textContent).toContain('Neuer Stand');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.button('Entwurf verwerfen'));
  await view.click(view.button('Absprache bearbeiten'));
  expect(view.editor().value).toBe('Neuer Stand');
  expect(view.save).not.toHaveBeenCalled();
});

it('allows reapproval of a changed plan, but never silently drops a removed group card', async () => {
  const view = await setup({ ...connected, group: { ...group, stale: true, cards: [
    group.cards[0]!, { ...group.cards[1]!, active: false, changed: true, title: 'Karte entfernt' },
  ] } }, { cards: cards.filter((card) => card.id !== 'ui') });
  expect(view.summary().textContent).toContain('Absprache prüfen');
  await view.click(view.button('Absprache bearbeiten'));
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.choices().find((item) => item.checked)!);
  await view.click(view.choices()[0]!);
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3,
    cardIds: ['api', 'else'], agreement: group.agreement });
});

it('blocks changes while a known run is active and only removes after a second, revision-bound confirmation', async () => {
  const view = await setup(connected, { cards: cards.map((card) => card.id === 'ui' ? { ...card, runningSince: stamp } : card) });
  expect(view.button('Absprache bearbeiten').disabled).toBe(true);
  expect(view.button('Gruppe trennen').disabled).toBe(true);
  await view.render({ cards });
  await view.click(view.button('Gruppe trennen'));
  expect(view.save).not.toHaveBeenCalled();
  view.save.mockResolvedValue(empty);
  await view.click(view.button('Trennung bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3,
    cardIds: [], agreement: '', remove: true });
  expect(view.host.textContent).not.toContain(group.agreement);
});

it('respects a coordinator lock even without the run on this device and removes write controls after a downgrade', async () => {
  const view = await setup({ ...connected, locked: true }, { initiallyOpen: true });
  expect(view.host.querySelector('details')?.open).toBe(true);
  expect(view.button('Absprache bearbeiten').disabled).toBe(true);
  expect(view.button('Gruppe trennen').disabled).toBe(true);
  view.read.mockResolvedValue(connected);
  await tick();
  await view.click(view.button('Absprache bearbeiten'));
  await view.input('Ungespeicherte Änderung');
  view.read.mockResolvedValue({ ...connected, canManage: false });
  await tick();
  expect(view.host.querySelector('form')).toBeNull();
  expect(view.host.querySelector('.team-coordination-actions')).toBeNull();
  expect(view.host.textContent).toContain(group.agreement);
  expect(view.save).not.toHaveBeenCalled();
});

it('preserves a draft after a rejected write and requires a fresh explicit confirmation', async () => {
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten'));
  await view.input('Mein Entwurf');
  view.save.mockRejectedValueOnce(new Error('Entferne vertrauliche Angaben vor dem Teilen.'));
  await view.click(view.button('Absprache bestätigen'));
  await tick();
  expect(view.editor().value).toBe('Mein Entwurf');
  expect(view.host.querySelector('[role=alert]')?.textContent).toContain('vertrauliche Angaben');
  expect(view.save).toHaveBeenCalledOnce();
});

it('requires a newly selected card that disappears from the board to be deselected before saving', async () => {
  const view = await setup(empty);
  await view.click(view.button('Karten verbinden'));
  await view.click(view.choices()[0]!);
  await view.input('Schnittstelle');
  await view.render({ cards: cards.filter((card) => card.id !== 'ui') });
  expect(view.host.textContent).toContain('Karte nicht mehr im Board');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.choices().find((node) => node.checked)!);
  await view.click(view.choices()[0]!);
  expect(view.button('Absprache bestätigen').disabled).toBe(false);
  expect(view.save).not.toHaveBeenCalled();
});

it('locks offline actions, retains the draft on transport failure and clears revoked data', async () => {
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten'));
  await view.input('Noch nicht geteilt');
  view.read.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await tick();
  expect(view.summary().textContent).toContain('Offline');
  expect(view.editor().value).toBe('Noch nicht geteilt');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.render({ offline: true }); await tick();
  expect(view.read).toHaveBeenCalledTimes(2);
  await view.render({ offline: false });
  expect(view.editor().value).toBe('Noch nicht geteilt');
  view.read.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await tick();
  expect(view.host.querySelector('textarea')).toBeNull();
  expect(view.host.textContent).not.toContain(group.agreement);
  expect(view.save).not.toHaveBeenCalled();
});

it('ignores a late result for another card and stops polling an unsupported endpoint', async () => {
  const late = deferred();
  const view = await setup(late.promise);
  view.read.mockRejectedValueOnce(new Error('Dieser Teamserver unterstützt noch keine Agentenabsprachen.'));
  await view.render({ cardId: 'else' });
  await act(async () => { late.resolve(connected); });
  await tick();
  expect(view.read).toHaveBeenCalledTimes(2);
  expect(view.host.textContent).not.toContain(group.agreement);
  expect(view.host.querySelector('form')).toBeNull();
  expect(view.summary().textContent).toContain('Nicht verfügbar');
});

it('never replaces a confirmed write with an older in-flight read', async () => {
  const late = deferred();
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten')); await view.input('Neuer Stand');
  view.read.mockReturnValueOnce(late.promise);
  await tick();
  view.save.mockResolvedValue({ ...connected, group: { ...group, revision: 4, agreement: 'Neuer Stand', messages: [] } });
  await view.click(view.button('Absprache bestätigen'));
  await act(async () => { late.resolve(connected); });
  expect(view.host.querySelector('.team-coordination-agreement')?.textContent).toBe('Neuer Stand');
});

it('leaves card views usable with older clients', async () => {
  const view = await setup(null);
  expect(view.host.childElementCount).toBe(0);
});
