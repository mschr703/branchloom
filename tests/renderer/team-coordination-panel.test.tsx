// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamCoordinationGroup, TeamCoordinationSnapshot } from '../../src/shared/team-coordination';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT } from '../../src/shared/team-coordination';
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
const notes = (count: number): TeamCoordinationGroup['messages'] => Array.from({ length: count }, (_, index) => ({
  id: 'm' + index, kind: 'note', cardId: 'api', runId: 'run-api', text: 'Eintrag ' + (index + 1),
  replyTo: null, createdAt: new Date(Date.parse(stamp) + (index + 1) * 1000).toISOString(),
}));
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
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3, expectedMessages: 1,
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
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3, expectedMessages: 1,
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

it('keeps older unanswered questions visible alongside the last six messages and identifies the answering card', async () => {
  const many = { ...group, messages: [...group.messages, ...notes(8)] };
  const view = await setup({ ...connected, group: many, canManage: false });
  const history = view.host.querySelector('.team-coordination-history')!;
  expect(history.querySelectorAll('li')).toHaveLength(7);
  expect(history.querySelector('[data-open]')?.textContent).toContain('Welches Feld?');
  expect(history.textContent).toContain('„Vertrag definieren“');
  expect(history.textContent).toContain('beim nächsten Start');
  expect(history.textContent).not.toContain('Eintrag 1');
  await view.click(view.button('Alle 9 anzeigen'));
  expect(history.querySelectorAll('li')).toHaveLength(9);
  await view.click(view.button('Weniger anzeigen'));
  await view.render({ cards: cards.map(card => card.id === 'api' ? { ...card, runningSince: stamp } : card) });
  expect(history.textContent).toContain('im laufenden Auftrag');
  await view.render({ offline: true });
  expect(history.textContent).not.toContain('im laufenden Auftrag');
  expect(view.post).not.toHaveBeenCalled();
});

it('distinguishes an unknown answer receipt from an uncollected or fetched answer without implying acceptance', async () => {
  const answered = { ...connected, group: { ...group, messages: [...group.messages, {
    id: 'a', cardId: 'api', runId: 'r', kind: 'answer' as const, replyTo: 'q', text: 'Code', createdAt: stamp,
  }] } };
  const view = await setup(answered);
  const answer = () => view.host.querySelector('[data-kind="answer"]')!;
  expect(answer().textContent).not.toContain('abgerufen');
  for (const fetchedAt of [null, stamp]) {
    view.read.mockResolvedValue({ ...answered, group: { ...group, messages: [
      ...group.messages, { ...answered.group.messages[1], fetchedAt },
    ] } });
    await tick();
    expect(answer().textContent).toContain(fetchedAt ? 'Vom fragenden Lauf abgerufen' : 'Noch kein Abruf durch den fragenden Lauf belegt');
    expect(answer().querySelector('small time')?.getAttribute('datetime') ?? null).toBe(fetchedAt);
    expect(answer().textContent).not.toMatch(/umgesetzt|bestätigt/);
  }
  view.read.mockResolvedValue({ ...answered, group: { ...group, messages: [
    { ...group.messages[0], askingRunEnded: true }, { ...answered.group.messages[1], fetchedAt: null },
  ] } });
  await tick();
  expect(answer().textContent).toContain('Der fragende Lauf ist beendet');
  expect(answer().textContent).toContain('Ein Abruf der Antwort ist nicht belegt');
  expect(answer().textContent).not.toContain('hat die Antwort nicht abgerufen');
  expect(answer().textContent).toContain('Prüfe das Ergebnis vor der Freigabe');
});

it('retains the warning and quoted question for an older uncollected reply until fetched', async () => {
  const reply = { id: 'a', cardId: 'api', runId: 'r', kind: 'answer' as const, replyTo: 'q', text: 'Code', createdAt: stamp };
  const history = (fetchedAt: string | null) => ({ ...connected, group: { ...group, messages: [
    { ...group.messages[0]!, askingRunEnded: true }, { ...reply, fetchedAt }, ...notes(8),
  ] } });
  const view = await setup(history(null));
  const answer = () => view.host.querySelector('[data-kind="answer"]');
  expect(answer()?.querySelector('blockquote')?.textContent).toContain('Welches Feld?');
  expect(answer()?.textContent).toContain('Prüfe das Ergebnis vor der Freigabe');
  view.read.mockResolvedValue(history(stamp));
  await tick();
  expect(answer()).toBeNull();
  await view.click(view.button('Alle 10 anzeigen'));
  expect(answer()?.textContent).toContain('Vom fragenden Lauf abgerufen');
});

it('distinguishes reserved answer slots from a full history and restarts only after explicit approval', async () => {
  const reserved = { ...group, messages: [...group.messages, ...notes(TEAM_HISTORY_LIMIT - 2)] };
  const view = await setup({ ...connected, group: reserved });
  expect(view.host.textContent).toContain('nur noch Platz für Antworten');
  expect(view.summary().textContent).toContain('offene Frage');
  await view.click(view.button('Absprache bearbeiten'));
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.button('Abbrechen'));
  const full = { ...group, messages: [...reserved.messages, { id: 'reply', cardId: 'api', runId: 'r', kind: 'answer',
    text: 'Code', replyTo: 'q', createdAt: '2026-04-04T10:01:00Z' }] };
  view.read.mockResolvedValue({ ...connected, group: full });
  await tick();
  expect(view.summary().textContent).toContain('Verlauf voll');
  await view.click(view.button('Absprache bearbeiten'));
  expect(view.host.textContent).toContain('werden nicht übernommen');
  expect(view.save).not.toHaveBeenCalled();
  view.save.mockResolvedValue({ ...connected, group: { ...group, revision: 4, messages: [] } });
  await view.click(view.button('Neuen Verlauf beginnen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3,
    cardIds: ['api', 'ui'], expectedMessages: TEAM_HISTORY_LIMIT, agreement: group.agreement });
  expect(view.host.textContent).not.toContain('Verlauf voll');
  expect(view.host.querySelector('.team-coordination-history li')).toBeNull();
});

it('tracks versions at selection time, prevents a double link and requires review when a chosen card changes', async () => {
  const board = cards.map(card => ({ ...card, revision: 0, coordination: card.id === 'else' ? { id: 'another' } : undefined }));
  const view = await setup(empty, { cards: board });
  await view.click(view.button('Karten verbinden'));
  expect(view.choices()[1]?.disabled).toBe(true);
  expect(view.choices()[1]?.parentElement?.textContent).toContain('Andere Absprache');
  await view.click(view.choices()[0]!);
  await view.input('Zuständigkeiten');
  await view.render({ cards: board.map(card => card.id === 'ui' ? { ...card, revision: 1 } : card) });
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  expect(view.host.textContent).toContain('„Maske bauen“ wurde geändert');
  await view.click(view.button('Entwurf fortsetzen'));
  expect(view.save).not.toHaveBeenCalled();
  expect(view.editor().value).toBe('Zuständigkeiten');
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: null, expectedRevision: 0,
    expectedCards: { api: 0, ui: 1 }, cardIds: ['api', 'ui'], agreement: 'Zuständigkeiten' });
});

it('checks new messages even during removal and binds an explicitly continued draft to the reviewed card versions', async () => {
  const current = { ...group, cards: group.cards.map(card => ({ ...card, revision: 1 })) };
  const view = await setup({ ...connected, group: current });
  await view.click(view.button('Gruppe trennen'));
  const more = { ...current, messages: [...group.messages, ...notes(1)] };
  view.read.mockResolvedValue({ ...connected, group: more });
  await tick();
  expect(view.button('Trennung bestätigen').disabled).toBe(true);
  await view.click(view.button('Entwurf verwerfen'));
  await view.click(view.button('Absprache bearbeiten'));
  await view.input('Mein Text');
  const changed = { ...more, cards: more.cards.map(card => ({ ...card, revision: 2 })) };
  view.read.mockResolvedValue({ ...connected, group: changed });
  await tick();
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.button('Entwurf fortsetzen'));
  view.read.mockResolvedValue({ ...connected, group: { ...changed, messages: [...group.messages, ...notes(2)] } });
  await tick();
  expect(view.host.textContent).toContain('neue Meldungen');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.button('Entwurf fortsetzen'));
  expect(view.save).not.toHaveBeenCalled();
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 3,
    expectedMessages: 3, expectedCards: { api: 2, ui: 2 }, cardIds: ['api', 'ui'], agreement: 'Mein Text' });
});

it('keeps the edited text but uses the reviewed current membership when explicitly continuing across a newer agreement', async () => {
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten'));
  await view.input('Mein Text');
  view.read.mockResolvedValue({ ...connected, group: { ...group, revision: 4, agreement: 'Neuer Stand',
    messages: [], cards: [group.cards[0], { id: 'else', title: 'Ablage', active: true, changed: false }] } });
  await tick();
  expect(view.host.textContent).toContain('aktuelle Kartenauswahl');
  await view.click(view.button('Entwurf fortsetzen'));
  expect(view.editor().value).toBe('Mein Text');
  expect(view.choices().find(node => node.checked)?.parentElement?.textContent).toContain('Ablage');
  expect(view.save).not.toHaveBeenCalled();
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 4,
    expectedMessages: 0, cardIds: ['api', 'else'], agreement: 'Mein Text' });
});

it('keeps text editable through a temporary outage and prevents a duplicate save after a lost response', async () => {
  const view = await setup(connected);
  await view.click(view.button('Absprache bearbeiten'));
  view.read.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 502).'));
  await tick();
  expect(view.summary().textContent).toContain('Offline');
  expect(view.editor().matches(':disabled')).toBe(false);
  await view.input('Auch offline');
  expect(view.button('Absprache bestätigen').disabled).toBe(true);
  await view.click(view.button('Erneut versuchen'));
  view.save.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await view.click(view.button('Absprache bestätigen'));
  expect(view.editor().value).toBe('Auch offline');
  view.read.mockResolvedValue({ ...connected, group: { ...group, revision: 4, agreement: 'Auch offline', messages: [] } });
  await tick();
  expect(view.host.textContent).toContain('entspricht bereits deiner Änderung');
  await view.click(view.button('Zum aktuellen Stand'));
  expect(view.save).toHaveBeenCalledOnce();
  expect(view.host.querySelector('textarea')).toBeNull();
});

it('retains a local card selection when only the shared text changes and omits partial version maps for older boards', async () => {
  const view = await setup(connected, { cards: cards.map(card => card.id === 'api' ? { ...card, revision: 1 } : card) });
  await view.click(view.button('Absprache bearbeiten'));
  await view.click(view.choices().find(node => !node.checked)!);
  view.read.mockResolvedValue({ ...connected, group: { ...group, revision: 4, agreement: 'Neue Absprache', messages: [] } });
  await tick();
  await view.click(view.button('Entwurf fortsetzen'));
  expect(view.editor().value).toBe('Neue Absprache');
  expect(view.choices().filter(node => node.checked)).toHaveLength(2);
  await view.click(view.button('Absprache bestätigen'));
  expect(view.save).toHaveBeenCalledExactlyOnceWith({ ...target, groupId: group.id, expectedRevision: 4,
    expectedMessages: 0, cardIds: ['api', 'ui', 'else'], agreement: 'Neue Absprache' });
});

it('links only to active peer cards while online and outside a draft, including for readers', async () => {
  const onOpenCard = vi.fn();
  const view = await setup({ ...connected, canManage: false }, { onOpenCard });
  const links = () => [...view.host.querySelectorAll<HTMLButtonElement>('.team-coordination-members button')];
  expect(links()).toHaveLength(1);
  expect(links()[0]!.getAttribute('aria-label')).toContain('Karte „Maske bauen“ öffnen');
  await view.click(links()[0]!);
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('ui');
  await view.render({ offline: true });
  expect(links()).toHaveLength(0);
  view.read.mockResolvedValue(connected);
  await view.render({ offline: false });
  await view.click(view.button('Absprache bearbeiten'));
  expect(links()).toHaveLength(0);
  await view.click(view.button('Abbrechen'));
  expect(links()).toHaveLength(1);
  view.read.mockResolvedValue({ ...connected, group: { ...group, stale: true,
    cards: [group.cards[0], { ...group.cards[1], active: false, changed: true }] } });
  await tick();
  expect(links()).toHaveLength(0);
});
