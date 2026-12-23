// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { CardChange } from '../../src/shared/card-change';
import type { ProjectChatReply } from '../../src/shared/project-chat';
import type { Card, ProjectSnapshot, Session } from '../../src/shared/types';

const card = (id: string, title: string, description: string, columnId = 'todo') =>
  ({ id, projectId: 'project-1', columnId, title, description, priority: 'none', labels: [], position: 0, archivedAt: null, completedAt: null, updatedAt: 'one' }) as unknown as Card;
const cola = card('cola', 'Cola-Maschine', 'Der Automat steht am Bahnhof.\nEine Dose kostet 3 Münzen.');
const snack = card('snack', 'Snackautomat', 'Verkauft Chips.', 'review');
const base = { project: { id: 'project-1', name: 'Beispielprojekt', path: '/synthetic', createdAt: '' },
  columns: [{ id: 'todo', name: 'Offen' }, { id: 'review', name: 'Prüfen' }], cards: [cola, snack], sessions: [], workflows: [], notes: [], queue: { state: 'off' },
  agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }] } as unknown as ProjectSnapshot;
const running = { ...base, sessions: [{ id: 'run', projectId: 'project-1', cardId: 'cola', agentId: 'codex', state: 'running' } as Session] };
const wish = 'Bei der Cola-Maschine soll der Preis sichtbar sein.';
const reply = (body: string, change: CardChange, title = 'Cola-Maschine'): ProjectChatReply => ({ answer: 'Ich würde den Preis ergänzen.', basis: 'project', sources: [],
  index: { projectId: 'project-1', state: 'ready', indexedAt: null, gitRef: null, counts: { task: 0, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null },
  suggestion: { kind: 'change', title, body, steps: [], change } });

let mount: HTMLDivElement, root: Root;
const discuss = vi.fn(), history = vi.fn(), confirm = vi.fn(), submit = vi.fn(), references = vi.fn(), evidence = vi.fn(), refresh = vi.fn(), openCard = vi.fn(), move = vi.fn(), update = vi.fn();
const draft = () => mount.querySelector<HTMLElement>('.project-chat-draft');
const button = (text: string, inside: ParentNode = draft()!) => [...inside.querySelectorAll('button')].find(item => item.textContent?.includes(text));
const click = (text: string, inside?: ParentNode) => act(async () => button(text, inside)!.click());
const field = (label: string) => [...draft()!.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))!.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea,input')!;
async function type(target: HTMLTextAreaElement | HTMLInputElement, text: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, text); target.dispatchEvent(new Event('input', { bubbles: true })); });
}
const state = () => draft()!.querySelector('h3 + span')!.textContent;
const show = (snapshot: ProjectSnapshot) => root.render(<ProjectChat snapshot={snapshot} onOpenCard={openCard} onPlanApplied={refresh} />);
const view = (snapshot: ProjectSnapshot) => act(async () => show(snapshot));
async function ask(answer: ProjectChatReply, text = wish) {
  discuss.mockResolvedValueOnce(answer);
  await type(mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!, text);
  await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}
/** What the store answers after a confirmed change. */
const stored = (delivery = 'prepared', sourceSessionId: string | null = null) => ({ contentRevision: 8, total: 1, revisions: [{ id: 'revision-1', projectId: 'project-1', cardId: 'cola', number: 1,
  committedContentRevision: 8, baseContentRevision: 7, fromTitle: cola.title, fromDescription: cola.description, toTitle: '', toDescription: '', reason: '', createdAt: '', delivery, sourceSessionId, targetSessionId: null, deliveredAt: null }] });

beforeEach(async () => {
  for (const mock of [discuss, history, confirm, submit, references, evidence, refresh, openCard, move, update]) mock.mockReset();
  history.mockResolvedValue({ contentRevision: 7, total: 0, revisions: [] });
  confirm.mockResolvedValue(stored());
  evidence.mockResolvedValue({ launch: { mode: 'interactive', agentKind: 'codex' } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); };
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject: discuss, workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    taskRevisionHistory: history, confirmTaskRevision: confirm, submitTaskRevision: submit, localCardReferences: references, sessionRunEvidence: evidence, moveCard: move, updateCard: update } });
  mount = document.body.appendChild(document.createElement('div'));
  root = createRoot(mount);
  await view(base);
});
afterEach(() => { act(() => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });

describe('a proposed change of an existing card', () => {
  it('shows the passage before and after and saves only after the click', async () => {
    await ask(reply('Eine Dose kostet 5 Münzen.', { cardIds: ['cola'], old: 'Eine Dose kostet 3 Münzen.' }));
    expect(draft()!.querySelector('h3')!.textContent).toBe('Änderung an einer Karte');
    expect(draft()!.querySelector('blockquote')!.textContent).toBe('Eine Dose kostet 3 Münzen.');
    expect(button('Cola-Maschine')!.parentElement!.textContent).toContain('Offen');
    expect(confirm).not.toHaveBeenCalled();
    expect(state()).toBe('Entwurf');
    await type(field('Neu'), 'Eine Dose kostet 4 Münzen.');
    await click('Änderung übernehmen');
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', cardId: 'cola', expectedContentRevision: 7, title: 'Cola-Maschine',
      description: 'Der Automat steht am Bahnhof.\nEine Dose kostet 4 Münzen.', reason: wish });
    expect(refresh).toHaveBeenCalledOnce();
    expect(state()).toBe('Gespeichert');
    expect(draft()!.textContent).toContain('Die Karte ist geändert. Der nächste Agent, der daran arbeitet, bekommt die Änderung mit.');
    expect(button('Änderung übernehmen')).toBeUndefined();
    await click('Cola-Maschine');
    expect(openCard).toHaveBeenCalledExactlyOnceWith('cola');
  });

  it('adds new text at the end and takes another reason and title', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'], title: 'Getränkeautomat' }));
    expect(draft()!.querySelector('blockquote')).toBeNull();
    await type(field('Neuer Titel'), 'Automat');
    await type(field('Warum'), 'Kinder verstehen den Preis nicht.');
    await type(field('Wird ergänzt'), 'Ein Schild zeigt den Preis.');
    await click('Änderung übernehmen');
    expect(confirm.mock.calls[0]![0]).toMatchObject({ title: 'Automat', reason: 'Kinder verstehen den Preis nicht.', description: cola.description + '\n\nEin Schild zeigt den Preis.' });
  });

  it('lets the person choose when several cards fit', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['snack', 'gone', 'cola'] }, 'Snackautomat'));
    const choices = [...draft()!.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(choices.map(choice => choice.closest('label')!.textContent)).toEqual(['SnackautomatPrüfen', 'Cola-MaschineOffen']);
    expect(choices.some(choice => choice.checked)).toBe(false);
    expect(button('Änderung übernehmen')).toBeUndefined();
    await act(async () => choices[1]!.click());
    await click('Änderung übernehmen');
    expect(confirm.mock.calls[0]![0]).toMatchObject({ cardId: 'cola', description: cola.description + '\n\nDer Preis ist sichtbar.' });
  });

  it('tells cards with the same title apart by their text', async () => {
    await view({ ...base, cards: [cola, snack, card('twin', 'Snackautomat', 'Verkauft Kekse.', 'review')] });
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['snack', 'twin', 'cola'] }, 'Snackautomat'));
    expect([...draft()!.querySelectorAll('fieldset label')].map(choice => choice.textContent)).toEqual(['SnackautomatPrüfenVerkauft Chips.', 'SnackautomatPrüfenVerkauft Kekse.', 'Cola-MaschineOffen']);
  });

  it('saves against the text the person has seen, not against a newer one', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    // Somebody changed the card, and this window has not heard of it yet.
    history.mockResolvedValue({ contentRevision: 9, total: 1, revisions: [] });
    await click('Änderung übernehmen');
    expect(confirm.mock.calls[0]![0]).toMatchObject({ expectedContentRevision: 7 });
  });

  it('can be taken back in one step as long as no agent has it', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    await click('Änderung übernehmen');
    await view({ ...base, cards: [{ ...cola, description: 'neu', updatedAt: 'two' }, snack] });
    confirm.mockResolvedValueOnce({ ...stored(), contentRevision: 9 });
    await click('Rückgängig');
    expect(confirm).toHaveBeenLastCalledWith({ projectId: 'project-1', cardId: 'cola', expectedContentRevision: 8, title: 'Cola-Maschine', description: cola.description, reason: 'Zurückgenommen' });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(button('Änderung übernehmen')).toBeDefined();
  });

  it('tells a changed card from the one the manager read', async () => {
    await ask(reply('Eine Dose kostet 5 Münzen.', { cardIds: ['cola'], old: 'Eine Dose kostet 3 Münzen.' }));
    await view({ ...base, cards: [{ ...cola, description: 'Ganz neu.', updatedAt: 'two' }, snack] });
    expect(draft()!.textContent).toContain('Die Karte wurde inzwischen geändert.');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
    for (const cards of [[snack], [{ ...cola, archivedAt: 'now' }, snack]]) {
      await view({ ...base, cards });
      expect(draft()!.textContent).toContain('Diese Karte ist nicht mehr auf dem Board.');
      expect(button('Änderung übernehmen')).toBeUndefined();
    }
  });

  it('keeps the draft and says why when saving fails', async () => {
    confirm.mockRejectedValueOnce(new Error("Error invoking remote method 'confirmTaskRevision': Error: Card changed since the revision draft. Reload the current scope."));
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    await click('Änderung übernehmen');
    expect(draft()!.querySelector('[role=alert]')!.textContent).not.toMatch(/Error|Reload/u);
    expect(field('Wird ergänzt').value).toBe('Der Preis ist sichtbar.');
    expect(refresh).not.toHaveBeenCalled();
    expect(button('Änderung übernehmen')!.disabled).toBe(false);
  });

  it('names a passage that could not be found and a text that is too long', async () => {
    await ask(reply('Eine Dose kostet 5 Münzen.', { cardIds: ['cola'], unplaced: true }));
    expect(draft()!.textContent).toContain('Die alte Stelle war auf der Karte nicht eindeutig zu finden.');
    await type(field('Wird ergänzt'), 'x'.repeat(6_000));
    expect(draft()!.textContent).toContain('Damit wird die Beschreibung länger als 6.000 Zeichen.');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
    await type(field('Wird ergänzt'), ' ');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
  });

  it('needs a reason, because the history of the card shows it', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    await type(field('Warum'), ' ');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
  });

  it('disappears when the person discards it', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    await click('Verwerfen');
    expect(draft()).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('hands the open draft to the next message, but not a saved one', async () => {
    await ask(reply('Eine Dose kostet 5 Münzen.', { cardIds: ['cola'], old: 'Eine Dose kostet 3 Münzen.' }));
    expect(discuss.mock.calls[0]![0]).not.toHaveProperty('change');
    await type(field('Neu'), '');
    expect(field('Neu').value).toBe('');
    await type(field('Neu'), 'Vier Münzen.');
    await ask({ ...reply('', { cardIds: [] }), suggestion: null }, 'Was meinst du?');
    expect(discuss.mock.calls[1]![0].change).toEqual({ cardIds: ['cola'], old: 'Eine Dose kostet 3 Münzen.', body: 'Vier Münzen.' });
    await click('Änderung übernehmen');
    await ask({ ...reply('', { cardIds: [] }), suggestion: null }, 'Danke');
    expect(discuss.mock.calls[2]![0]).not.toHaveProperty('change');
  });

  it('starts fresh for the next proposal and keeps an edited one until the person decides', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    await click('Änderung übernehmen');
    await ask(reply('Es gibt auch Kekse.', { cardIds: ['snack'] }, 'Snackautomat'), 'Kekse in den Snackautomaten');
    expect(field('Wird ergänzt').value).toBe('Es gibt auch Kekse.');
    expect(field('Warum').value).toBe('Kekse in den Snackautomaten');
    await type(field('Wird ergänzt'), 'Kekse und Äpfel.');
    await ask(reply('Der Preis blinkt.', { cardIds: ['cola'] }), 'Der Preis soll blinken');
    expect(field('Wird ergänzt').value).toBe('Kekse und Äpfel.');
    await click('Neue Fassung übernehmen');
    expect([field('Wird ergänzt').value, field('Warum').value]).toEqual(['Der Preis blinkt.', 'Der Preis soll blinken']);
  });
});

describe('a card that an agent is working on', () => {
  beforeEach(async () => {
    confirm.mockResolvedValue(stored('prepared', 'run'));
    await view(running);
  });
  const save = async () => { await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] })); await click('Änderung übernehmen'); };

  it('is announced before saving, and the hand-over stays a second step', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'] }));
    expect(draft()!.textContent).toContain('Ein Agent arbeitet gerade an dieser Karte.');
    await click('Änderung übernehmen');
    expect(draft()!.textContent).toContain('Der laufende Agent weiß noch nichts davon.');
    expect(submit).not.toHaveBeenCalled();
    submit.mockResolvedValueOnce(stored('submitted', 'run'));
    await click('An diesen laufenden Agenten senden');
    expect(submit).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', cardId: 'cola', revisionId: 'revision-1', sessionId: 'run' });
    expect(draft()!.textContent).toContain('Zugestellt. Ob der Agent die Änderung umsetzt, zeigt erst sein Ergebnis.');
    // A delivered change cannot be taken back quietly.
    expect(button('Rückgängig')).toBeUndefined();
    expect(button('An diesen laufenden Agenten senden')).toBeUndefined();
  });

  it('never offers to send into a run without input', async () => {
    evidence.mockResolvedValue({ launch: { mode: 'one-shot', agentKind: 'codex' } });
    await save();
    expect(button('An diesen laufenden Agenten senden')).toBeUndefined();
    expect(draft()!.textContent).toContain('Dieser Lauf nimmt keine Nachricht an. Der nächste Start bekommt die Änderung mit.');
  });

  it.each([['the store says so', () => history.mockResolvedValue(stored('uncertain', 'run'))], ['nobody answers', () => history.mockRejectedValue(new Error('closed'))]])(
    'does not invite a second attempt after an uncertain delivery when %s', async (_name, answer) => {
    await save();
    submit.mockRejectedValueOnce(new Error('write EPIPE'));
    answer();
    await click('An diesen laufenden Agenten senden');
    expect(draft()!.textContent).toContain('Es ist unklar, ob der Agent die Änderung bekommen hat.');
    expect(button('An diesen laufenden Agenten senden')).toBeUndefined();
    expect(button('Rückgängig')).toBeUndefined();
  });

  it('does not send into a run that started after the change', async () => {
    await save();
    await view({ ...running, sessions: [{ ...running.sessions[0]!, id: 'later' }] });
    expect(button('An diesen laufenden Agenten senden')).toBeUndefined();
  });

  it('no longer sends once the run has ended', async () => {
    await save();
    await view(base);
    expect(button('An diesen laufenden Agenten senden')).toBeUndefined();
    expect(draft()!.textContent).toContain('Der nächste Agent, der daran arbeitet, bekommt die Änderung mit.');
  });
});

describe('a card that only informs', () => {
  const preview = { id: 'cola', title: 'Cola-Maschine', columnName: 'Offen', reference: false, protection: null, runs: 0, waiting: [], stamp: 'stamp' };
  it('is marked through the known check of the board', async () => {
    references.mockResolvedValueOnce({ projectId: 'project-1', items: [], preview: [preview] }).mockResolvedValueOnce({ projectId: 'project-1', items: [] });
    await ask(reply('', { cardIds: ['cola'], mark: 'info' }), 'Die Cola-Maschine ist nur Info.');
    expect(draft()!.querySelector('textarea')).toBeNull();
    expect(references).not.toHaveBeenCalled();
    await click('Zur Referenz machen');
    await click('Zur Referenz machen', document.querySelector('dialog')!);
    expect(references).toHaveBeenLastCalledWith({ action: 'convert', projectId: 'project-1', confirmed: true, cards: [{ id: 'cola', stamp: 'stamp' }] });
    expect(refresh).toHaveBeenCalledOnce();
    await view({ ...base, references: ['cola'] });
    expect(draft()!.textContent).toContain('Kein Agent kann diese Karte starten.');
    expect(state()).toBe('Gespeichert');
    // Nothing is left that could be thrown away.
    expect(button('Verwerfen')).toBeUndefined();
    // The way back is the same check.
    expect(button('Wieder zur Aufgabe machen')).toBeDefined();
  });
});

describe('a proposed place, day or priority', () => {
  const columns = [{ id: 'todo', name: 'Offen', position: 0 }, { id: 'review', name: 'Prüfen', position: 1 }, { id: 'done', name: 'Fertig', position: 2 }];
  const start = { ...base, columns } as unknown as ProjectSnapshot;
  const later = (change: Partial<Card>, more: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({ ...start, cards: [{ ...cola, ...change }, snack], ...more });
  const now = (...change: Parameters<typeof later>) => view(later(...change));
  const plan = (value: NonNullable<CardChange['plan']>, cardIds = ['cola']) => ask(reply('', { cardIds, plan: value }), 'Schieb die Cola weiter.');
  const control = (label: string) => [...draft()!.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))?.querySelector<HTMLSelectElement | HTMLInputElement>('select,input');
  const pick = (target: HTMLSelectElement | HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  /** The store does what it is asked, and the board shows it afterwards. */
  beforeEach(async () => {
    let saved = cola;
    update.mockImplementation(async ({ id: _id, ...change }) => { saved = { ...saved, ...change, updatedAt: 'two' }; show(later(saved)); return saved; });
    move.mockImplementation(async ({ columnId }) => { saved = { ...saved, columnId, updatedAt: 'three' }; show(later(saved)); return saved; });
    await view(start);
  });

  it('shows where the card lies and moves it only after the click', async () => {
    await plan({ columnId: 'review' });
    expect(control('Spalte')!.value).toBe('review');
    expect(draft()!.textContent).toContain('Bisher: Offen');
    expect(control('Termin')).toBeUndefined();
    expect(draft()!.querySelector('textarea')).toBeNull();
    expect(move).not.toHaveBeenCalled();
    // Only new wording needs the history of the text.
    expect(history).not.toHaveBeenCalled();
    await click('Änderung übernehmen');
    expect(move).toHaveBeenCalledExactlyOnceWith({ id: 'cola', columnId: 'review' });
    expect(update).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
    expect(state()).toBe('Gespeichert');
    expect(draft()!.textContent).toContain('Die Karte liegt jetzt in „Prüfen“.');
    expect(button('Änderung übernehmen')).toBeUndefined();
  });

  it('lets the person choose otherwise and hands that to the next message', async () => {
    await plan({ columnId: 'review', due: '2026-12-25', priority: 'high' });
    await pick(control('Spalte')!, 'done');
    await pick(control('Termin')!, '');
    await pick(control('Priorität')!, 'low');
    await ask(reply('', { cardIds: ['cola'], plan: { columnId: 'done' } }), 'Und warum?');
    expect(discuss.mock.lastCall![0].change).toEqual({ cardIds: ['cola'], body: '', plan: { columnId: 'done', due: null, priority: 'low' } });
  });

  it('sets day and priority before the card moves, because an agent can start there', async () => {
    await plan({ columnId: 'review', due: '2026-12-25', priority: 'high' });
    await click('Änderung übernehmen');
    expect(update).toHaveBeenCalledExactlyOnceWith({ id: 'cola', plannedDueDate: '2026-12-25', priority: 'high' });
    expect(update.mock.invocationCallOrder[0]!).toBeLessThan(move.mock.invocationCallOrder[0]!);
  });

  it('saves only what differs and nothing when nothing does', async () => {
    await now({ plannedDueDate: '2026-12-25' });
    await plan({ columnId: 'review', due: '2026-12-25' });
    await pick(control('Spalte')!, 'todo');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
    await pick(control('Termin')!, '2026-12-28');
    await click('Änderung übernehmen');
    expect(update).toHaveBeenCalledExactlyOnceWith({ id: 'cola', plannedDueDate: '2026-12-28' });
    expect(move).not.toHaveBeenCalled();
    expect(draft()!.textContent).toContain('Die Karte ist geändert.');
  });

  it('cannot be saved twice while the first click still works', async () => {
    await plan({ columnId: 'review' });
    const saved = Promise.withResolvers<Card>();
    move.mockReturnValueOnce(saved.promise);
    await click('Änderung übernehmen');
    expect(button('Änderung übernehmen')!.disabled).toBe(true);
    expect(control('Spalte')!.disabled).toBe(true);
    await click('Änderung übernehmen');
    expect(move).toHaveBeenCalledOnce();
    await act(async () => saved.resolve(cola));
    expect(state()).toBe('Gespeichert');
  });

  it('can be taken back in one step', async () => {
    await plan({ columnId: 'review', due: '2026-12-25' });
    await click('Änderung übernehmen');
    move.mockClear(); update.mockClear();
    await click('Rückgängig');
    expect(update).toHaveBeenCalledExactlyOnceWith({ id: 'cola', plannedDueDate: null });
    expect(move).toHaveBeenCalledExactlyOnceWith({ id: 'cola', columnId: 'todo' });
    expect(state()).toBe('Entwurf');
    expect(button('Änderung übernehmen')!.disabled).toBe(false);
  });

  it('can finish a way back that stopped halfway', async () => {
    await plan({ columnId: 'review', due: '2026-12-25' });
    await click('Änderung übernehmen');
    update.mockClear();
    move.mockRejectedValueOnce(new Error('Der Agent arbeitet noch an dieser Karte.'));
    await click('Rückgängig');
    expect(draft()!.querySelector('[role=alert]')!.textContent).toContain('Nicht alles wurde gespeichert.');
    await click('Rückgängig');
    expect(update).toHaveBeenCalledExactlyOnceWith({ id: 'cola', plannedDueDate: null });
    expect(move).toHaveBeenLastCalledWith({ id: 'cola', columnId: 'todo' });
    expect(state()).toBe('Entwurf');
  });

  it('goes back to what the card said right before the last save', async () => {
    await plan({ columnId: 'review', due: '2026-12-25' });
    await click('Änderung übernehmen');
    await click('Rückgängig');
    await act(() => window.studio.updateCard({ id: 'cola', plannedDueDate: '2026-12-20' }));
    await click('Änderung übernehmen');
    await click('Rückgängig');
    expect(update).toHaveBeenLastCalledWith({ id: 'cola', plannedDueDate: '2026-12-20' });
  });

  it('offers no way back once somebody changed the card, an agent works on it or the old column starts one', async () => {
    await plan({ columnId: 'review' });
    await click('Änderung übernehmen');
    expect(button('Rückgängig')).toBeDefined();
    await now({ columnId: 'done' });
    expect(button('Rückgängig')).toBeUndefined();
    await now({ columnId: 'review' }, { sessions: running.sessions });
    expect(button('Rückgängig')).toBeUndefined();
    expect(draft()!.textContent).toContain('Ein Agent arbeitet jetzt daran.');
    await now({ columnId: 'review' }, { columns: columns.map(column => column.id === 'todo' ? { ...column, autoStart: true, agentId: 'codex' } : column) as never });
    expect(button('Rückgängig')).toBeUndefined();
  });

  it('says before the click that an agent starts in the new column, but not for information', async () => {
    const auto = { columns: columns.map(column => column.id === 'review' ? { ...column, autoStart: true, agentId: 'codex' } : column) as never };
    await now({}, auto);
    await plan({ columnId: 'review' });
    expect(draft()!.textContent).toMatch(/Beim Verschieben versucht Branchloom, .*Codex.* automatisch zu starten\./u);
    await now({}, { ...auto, references: ['cola'] });
    expect(draft()!.textContent).not.toContain('automatisch zu starten');
  });

  it('repeats what the move dialog says about an agent and a folder of the card itself', async () => {
    const agents = [...base.agents, { ...base.agents[0]!, id: 'mia', name: 'Mia' }];
    const own = { agents, cardAgents: { cola: { agentId: 'mia', model: null, effort: null } }, cardWorkspaces: { cola: { folder: 'own', baseRef: null } },
      columns: columns.map(column => column.id === 'review' ? { ...column, autoStart: true, agentId: 'codex' } : column) } as unknown as Partial<ProjectSnapshot>;
    await now({}, own);
    await plan({ columnId: 'review' });
    expect(draft()!.querySelector('.card-agent-move-hint')!.textContent).toMatch(/Mia.*Codex/u);
    expect(draft()!.textContent).toContain('im eigenen Ordner dieser Karte');
    await pick(control('Spalte')!, 'done');
    expect(draft()!.querySelector('.card-agent-move-hint')).toBeNull();
    expect(draft()!.textContent).not.toContain('im eigenen Ordner dieser Karte');
  });

  it('asks for the approval of the column first and moves before anything else changes the card', async () => {
    const rules = { phaseRules: { todo: { start: 'none', access: 'profile', next: 'approval', nextColumnId: 'review' } } } as unknown as Partial<ProjectSnapshot>;
    await now({}, rules);
    await plan({ columnId: 'review', priority: 'high' });
    expect(draft()!.textContent).toContain('Von hier geht die Karte nur mit deiner Freigabe weiter.');
    await click('Freigeben und verschieben');
    expect(move).toHaveBeenCalledExactlyOnceWith({ id: 'cola', columnId: 'review', approval: { cardUpdatedAt: 'one', sessionId: null } });
    expect(move.mock.invocationCallOrder[0]!).toBeLessThan(update.mock.invocationCallOrder[0]!);
  });

  it('keeps what is still open and says why when the card cannot move', async () => {
    await plan({ columnId: 'done', due: '2026-12-25' });
    move.mockRejectedValueOnce(new Error("Error invoking remote method 'moveCard': Error: Der Agent arbeitet noch an dieser Karte."));
    await click('Änderung übernehmen');
    expect(draft()!.querySelector('[role=alert]')!.textContent).toBe('Nicht alles wurde gespeichert. Der Agent arbeitet noch an dieser Karte.');
    expect(state()).toBe('Entwurf');
    expect(refresh).toHaveBeenCalledOnce();
    await click('Änderung übernehmen');
    expect(update).toHaveBeenCalledOnce();
    expect(move).toHaveBeenLastCalledWith({ id: 'cola', columnId: 'done' });
    expect(draft()!.querySelector('[role=alert]')).toBeNull();
    expect(draft()!.textContent).toContain('Die Karte liegt jetzt in „Fertig“.');
    // The way back covers what the first click already saved.
    await click('Rückgängig');
    expect(update).toHaveBeenLastCalledWith({ id: 'cola', plannedDueDate: null });
    expect(move).toHaveBeenLastCalledWith({ id: 'cola', columnId: 'todo' });
  });

  it('lets the person choose between several cards first', async () => {
    await plan({ columnId: 'done' }, ['snack', 'cola']);
    expect(button('Änderung übernehmen')).toBeUndefined();
    await act(async () => draft()!.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.click());
    await click('Änderung übernehmen');
    expect(move).toHaveBeenCalledExactlyOnceWith({ id: 'cola', columnId: 'done' });
    expect(draft()!.querySelectorAll('input[type=radio]')).toHaveLength(0);
  });

  it('says that place and day come later when a draft only holds the wording', async () => {
    await ask(reply('Der Preis ist sichtbar.', { cardIds: ['cola'], later: true }));
    expect(draft()!.textContent).toContain('Spalte, Termin und Priorität bleiben dabei, wie sie sind.');
    await ask(reply('', { cardIds: ['cola'], mark: 'info', later: true }));
    expect(draft()!.textContent).toContain('Spalte, Termin und Priorität bleiben dabei, wie sie sind.');
  });
});
