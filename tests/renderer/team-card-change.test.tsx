// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamCardChange } from '../../src/renderer/components/TeamCardChange';
import { cardChangeText } from '../../src/renderer/components/chat-card-change-language';
import { teamCardChangeText } from '../../src/renderer/components/team-card-change-language';
import { useTeamCardChanges } from '../../src/renderer/components/use-team-card-changes';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import type { ManagerCardChange, TeamCardChangeRequest, TeamCardChanges } from '../../src/shared/team-card-change';
import { leftInGerman } from './shown-language';

const scope = { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'kim' };
const cards = [
  { id: 'cola-0001', title: 'Cola-Maschine', columnId: 'open', revision: 7, priority: 'none', plannedDueDate: null },
  { id: 'cola-0002', title: 'Cola-Maschine', columnId: 'check', revision: 3, priority: 'high', plannedDueDate: '2026-12-01' }];
const columns = [{ id: 'open', name: 'Offen' }, { id: 'check', name: 'Prüfen' }, { id: 'work', name: 'In Arbeit', startsAgent: true }];
const wish = 'Bei der Cola-Maschine soll der Preis sichtbar sein.';
const answer = (change?: ManagerCardChange, id = 'reply-1', extra: Partial<TeamManagerReply> = {}) =>
  ({ id, question: wish, body: 'Ich würde den Preis ergänzen.', createdAt: '2026-12-23T08:00:00.000Z', ...(change && { change }), ...extra }) as TeamManagerReply;
const price: ManagerCardChange = { cardIds: ['cola-0001'], old: 'Eine Dose kostet 3 Münzen.', body: 'Ein Schild zeigt den Preis.' };
const request = (over: Partial<TeamCardChangeRequest> = {}): TeamCardChangeRequest => ({ id: 'request-1', cardId: 'cola-0001', cardTitle: 'Cola-Maschine', authorId: 'alex',
  authorName: 'Alex', replyId: 'reply-1', change: { cardId: 'cola-0001', text: 'Ein Schild zeigt den Preis.', old: 'Eine Dose kostet 3 Münzen.' }, reason: 'Kinder fragen ständig.',
  status: 'pending', createdAt: '2026-12-23T08:01:00.000Z', decidedAt: null, decidedByName: null, decisionReason: null, ...over });
const listed = (over: Partial<TeamCardChanges> = {}): TeamCardChanges =>
  ({ ...scope, items: [], truncated: false, mayPropose: true, mayDecide: false, mayRead: true, ...over });
const admin = { mayDecide: true };

let mount: HTMLDivElement, root: Root;
const list = vi.fn(), change = vi.fn(), board = vi.fn(), openCard = vi.fn(), changed = vi.fn();
function Chat({ replies, newest }: { replies: TeamManagerReply[]; newest?: string }) {
  const changes = useTeamCardChanges(scope, replies.some(reply => reply.change));
  return <>{replies.map(reply => <div key={reply.id} data-reply={reply.id}>
    <TeamCardChange reply={reply} changes={changes} newest={reply.id === (newest ?? replies.at(-1)!.id)} onOpenCard={openCard} onChanged={changed} /></div>)}</>;
}
const view = (replies: TeamManagerReply[], newest?: string, language: LanguagePreference = 'de') => act(async () =>
  root.render(<UiLanguageContext.Provider value={language}><Chat replies={replies} newest={newest} /></UiLanguageContext.Provider>));
const button = (text: string) => [...mount.querySelectorAll('button')].find(item => item.textContent!.trim() === text);
const click = (text: string) => act(async () => button(text)!.click());
const field = <T extends HTMLElement = HTMLTextAreaElement>(label: string) =>
  [...mount.querySelectorAll('label')].find(item => item.textContent!.startsWith(label))!.querySelector<T>('textarea,input,select')!;
async function type(target: HTMLElement, text: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, text);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
}
const alert = () => mount.querySelector('[role=alert]')?.textContent;
const refused = (message: string) => Error(`Error invoking remote method 'changeTeamCard': Error: ${message}`);

beforeEach(() => {
  for (const mock of [list, change, board, openCard, changed]) mock.mockReset();
  list.mockResolvedValue(listed());
  board.mockResolvedValue({ cards, columns });
  change.mockImplementation(async ({ action, change: made, reason, requestId }) => ({ repeated: false, revision: action === 'submit' || action === 'reject' ? null : 8, agentLaunch: null,
    item: request({ ...(made && { id: 'request-2', change: made, cardId: made.cardId, reason, authorId: 'kim', authorName: 'Kim' }), ...(requestId && { id: requestId }),
      status: action === 'submit' ? 'pending' : action === 'reject' ? 'rejected' : 'accepted', ...(action !== 'submit' && { decidedByName: 'Kim', decidedAt: '2026-12-23T08:02:00.000Z' }),
      ...(action === 'reject' && { decisionReason: reason }) }) }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamCardChanges: list, changeTeamCard: change, teamBoard: board } });
  mount = document.body.appendChild(document.createElement('div'));
  root = createRoot(mount);
});
afterEach(() => { act(() => root.unmount()); mount.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); Reflect.deleteProperty(window, 'studio'); });

describe('a change that the team manager proposes', () => {
  it('lets a member check the wording and submit it with a reason', async () => {
    await view([answer(price)]);
    expect(mount.querySelector('blockquote')!.textContent).toBe('Eine Dose kostet 3 Münzen.');
    expect(mount.textContent).toContain('Cola-MaschineOffen');
    expect(mount.textContent).toContain('Ein Projekt-Admin entscheidet darüber.');
    expect(field('Warum').value).toBe(wish);
    await type(field('Neu'), 'Ein großes Schild zeigt den Preis. ');
    await click('Änderung einreichen');
    expect(change).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'submit', replyId: 'reply-1', reason: wish, expectedRevision: 7, mutationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      change: { cardId: 'cola-0001', old: 'Eine Dose kostet 3 Münzen.', text: 'Ein großes Schild zeigt den Preis.' } });
    expect(mount.textContent).toContain('Wartet auf einen Projekt-Admin.');
    expect(mount.textContent).toContain('Ein großes Schild zeigt den Preis.');
    expect(button('Änderung einreichen')).toBeUndefined();
    expect(button('Annehmen')).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
  });

  it('lets an admin apply the same preview at once', async () => {
    list.mockResolvedValue(listed(admin));
    await view([answer({ cardIds: ['cola-0001'], title: 'Getränkeautomat', body: 'Ein Schild zeigt den Preis.' })]);
    expect(button('Änderung einreichen')).toBeUndefined();
    expect(mount.textContent).not.toContain('Ein Projekt-Admin entscheidet darüber.');
    await click('Änderung übernehmen');
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'apply', expectedAutoStart: false, change: { cardId: 'cola-0001', title: 'Getränkeautomat', text: 'Ein Schild zeigt den Preis.' } });
    expect(mount.textContent).toContain('Angenommen von Kim.');
    expect(changed).toHaveBeenCalledOnce();
  });

  it('lets an admin without the right to read descriptions only submit new wording', async () => {
    list.mockResolvedValue(listed({ mayDecide: true, mayRead: false }));
    await view([answer({ cardIds: ['cola-0001'], body: 'Ein Schild zeigt den Preis.' })]);
    expect(button('Änderung übernehmen')).toBeUndefined();
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'submit' });
    expect(change.mock.calls[0]![0]).not.toHaveProperty('expectedAutoStart');
  });

  it('lets the same admin move a card, because that needs no description', async () => {
    list.mockResolvedValue(listed({ mayDecide: true, mayRead: false }));
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    await click('Änderung übernehmen');
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'apply', change: { cardId: 'cola-0001', plan: { columnId: 'work' } }, expectedAutoStart: true });
  });

  it('shows the change to a member without planning rights and says why it ends there', async () => {
    list.mockResolvedValue(listed({ mayPropose: false }));
    await view([answer(price)]);
    expect(mount.textContent).toContain('Ein Schild zeigt den Preis.');
    expect(mount.textContent).toContain('Zum Einreichen fehlt dir das Planungsrecht.');
    expect(mount.querySelectorAll('textarea, input, select').length).toBe(0);
    expect(button('Änderung einreichen')).toBeUndefined();
  });

  it('asks which card is meant and tells cards with the same title apart', async () => {
    await view([answer({ ...price, cardIds: ['cola-0001', 'cola-0002'] })]);
    const choices = [...mount.querySelectorAll('fieldset label')];
    expect(choices.map(item => item.textContent)).toEqual(['Cola-MaschineOffen · #cola-000', 'Cola-MaschinePrüfen · #cola-000']);
    expect(button('Änderung einreichen')).toBeUndefined();
    await act(async () => choices[1]!.querySelector('input')!.click());
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0]).toMatchObject({ expectedRevision: 3, change: { cardId: 'cola-0002' } });
  });

  it('warns before a column that starts its agent and sends what the person saw', async () => {
    list.mockResolvedValue(listed(admin));
    change.mockResolvedValue({ item: request({ status: 'accepted', decidedByName: 'Kim' }), revision: 8, repeated: false, agentLaunch: { state: 'dispatching', agentId: 'codex', sessionId: null } });
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'check', due: '2027-01-08', priority: 'none' } })]);
    expect(mount.textContent).not.toContain('startet ihr Agent');
    await type(field('Spalte'), 'work');
    expect(mount.textContent).toContain('Beim Verschieben in diese Spalte startet ihr Agent.');
    expect(mount.textContent).toContain('Bisher: Offen');
    await click('Änderung übernehmen');
    // The priority is the same already.
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'apply', expectedAutoStart: true, change: { cardId: 'cola-0001', plan: { columnId: 'work', due: '2027-01-08' } } });
    expect(change.mock.calls[0]![0].change.plan).not.toHaveProperty('priority');
    expect(mount.textContent).toContain('Der Agent dieser Spalte startet gerade.');
  });

  it('says when the agent of the column did not start', async () => {
    list.mockResolvedValue(listed(admin));
    change.mockResolvedValue({ item: request({ status: 'accepted', decidedByName: 'Kim' }), revision: 8, repeated: false, agentLaunch: { state: 'failed', agentId: 'codex', sessionId: null } });
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    await click('Änderung übernehmen');
    expect(mount.textContent).toContain('Der Agent dieser Spalte ist nicht gestartet.');
  });

  it('marks a card as information', async () => {
    await view([answer({ cardIds: ['cola-0001'], body: '', mark: 'info' })]);
    expect(mount.textContent).toContain('Die Karte wird eine Information.');
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0].change).toEqual({ cardId: 'cola-0001', mark: 'info' });
  });

  it('does not send what the card has already, nor anything without a reason', async () => {
    await view([answer({ cardIds: ['cola-0002'], body: '', plan: { columnId: 'open' } })]);
    await type(field('Spalte'), 'check');
    expect(mount.textContent).toContain('Das steht schon so auf der Karte.');
    expect(button('Änderung einreichen')!.disabled).toBe(true);
    await type(field('Spalte'), 'open');
    expect(button('Änderung einreichen')!.disabled).toBe(false);
    await type(field('Warum'), '  ');
    expect(button('Änderung einreichen')!.disabled).toBe(true);
  });

  it('names what it could not place and what stays out', async () => {
    await view([answer({ cardIds: ['cola-0001'], body: 'Ein Schild.', unplaced: true, later: true })]);
    expect(mount.textContent).toContain('Der neue Text kommt ans Ende.');
    expect(mount.textContent).toContain('Spalte, Termin und Priorität bleiben dabei, wie sie sind.');
  });

  it('removes a passage when the new wording is left empty', async () => {
    await view([answer(price)]);
    await type(field('Neu'), '');
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0].change).toEqual({ cardId: 'cola-0001', old: price.old, text: '' });
    expect(mount.textContent).toContain('Diese Stelle entfällt.');
  });

  it('keeps the change of an older answer behind a button and an open form open', async () => {
    await view([answer(price)]);
    await type(field('Neu'), 'Mein eigener Satz.');
    await view([answer(price), answer(undefined, 'reply-2')]);
    expect(field('Neu').value).toBe('Mein eigener Satz.');
    await act(async () => root.render(null));
    await view([answer(price), answer(undefined, 'reply-2')]);
    expect(mount.querySelector('textarea')).toBeNull();
    await click('Änderung ansehen');
    expect(field('Neu').value).toBe(price.body);
  });

  it('reads the board again after a refusal and only then takes a new ID', async () => {
    await view([answer(price)]);
    change.mockRejectedValueOnce(refused('Coordinator is unavailable.'));
    await click('Änderung einreichen');
    expect(alert()).toContain('Der Teamserver ist gerade nicht erreichbar.');
    change.mockRejectedValueOnce(refused('Card changed. Reload before applying this team action.'));
    board.mockResolvedValue({ cards: [{ ...cards[0], revision: 9 }], columns });
    await click('Änderung einreichen');
    // The current state is on the screen already, so nobody has to load it.
    expect(alert()).toBe('Die Änderung wurde nicht gespeichert. Sieh dir die Karte an und versuch es dann noch einmal.');
    await click('Änderung einreichen');
    const [first, again, fresh] = change.mock.calls.map(([input]) => input);
    expect(again.mutationId).toBe(first.mutationId);
    expect(fresh).toMatchObject({ expectedRevision: 9 });
    expect(fresh.mutationId).not.toBe(first.mutationId);
    expect(alert()).toBeUndefined();
  });

  it('compares a new proposal with the card as it is by then', async () => {
    list.mockResolvedValue(listed({ items: [request()] }));
    await view([answer(price)]);
    // The admin accepted the first change, which nobody told this window about the card.
    list.mockResolvedValue(listed({ items: [request({ status: 'accepted', decidedByName: 'Alex' })] }));
    board.mockResolvedValue({ cards: [{ ...cards[0], revision: 8 }], columns });
    await view([answer(price), answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'check' } }, 'reply-2')]);
    await click('Änderung einreichen');
    expect(change).toHaveBeenCalledOnce();
    expect(change.mock.calls[0]![0]).toMatchObject({ replyId: 'reply-2', expectedRevision: 8 });
  });

  it('keeps the card behind an open form up to date and what was typed', async () => {
    vi.useFakeTimers();
    await view([answer(price)]);
    await type(field('Neu'), 'Mein eigener Satz.');
    board.mockResolvedValue({ cards: [{ ...cards[0], columnId: 'check', revision: 9 }], columns });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mount.textContent).toContain('Cola-MaschinePrüfen');
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0]).toMatchObject({ expectedRevision: 9, change: { text: 'Mein eigener Satz.' } });
  });

  it('reads the board once for several changes and not at all while none is open', async () => {
    vi.useFakeTimers();
    list.mockResolvedValue(listed({ items: [request(), request({ id: 'request-3', replyId: 'reply-3' })] }));
    await view([answer(price), answer(price, 'reply-3')]);
    expect(board).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(board).toHaveBeenCalledTimes(2);
    list.mockResolvedValue(listed({ items: [request({ status: 'accepted' }), request({ id: 'request-3', replyId: 'reply-3', status: 'accepted' })] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    const read = board.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(board).toHaveBeenCalledTimes(read);
  });

  it('sends a change once, however often someone clicks', async () => {
    await view([answer(price)]);
    await act(async () => { const send = button('Änderung einreichen')!; send.click(); send.click(); });
    expect(change).toHaveBeenCalledOnce();
  });

  it('shortens a long question to a reason without half a character', async () => {
    await view([answer(price, 'reply-1', { question: `${'x'.repeat(499)}🍀 bitte` })]);
    expect(field('Warum').value).toBe('x'.repeat(499));
  });

  it('leaves out a title that stands there already', async () => {
    await view([answer({ cardIds: ['cola-0001'], title: 'Automat', body: 'Ein Schild.' })]);
    await type(field('Neuer Titel'), ' Cola-Maschine ');
    await click('Änderung einreichen');
    expect(change.mock.calls[0]![0].change).toEqual({ cardId: 'cola-0001', text: 'Ein Schild.' });
  });

  it('cannot send a card into a column that is gone', async () => {
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'gone', due: '2027-01-08' } })]);
    expect(mount.textContent).toContain('Diese Spalte gibt es nicht mehr.');
    expect(button('Änderung einreichen')!.disabled).toBe(true);
  });

  it('forgets the list when the conversation holds no proposal any more', async () => {
    await view([answer(price)]);
    await view([answer()]);
    list.mockReturnValue(new Promise(() => {}));
    await view([answer(price)]);
    expect(mount.textContent).toBe('');
  });

  it('says when the chosen card disappears', async () => {
    vi.useFakeTimers();
    await view([answer({ cardIds: ['cola-0001', 'cola-0002'], body: 'Ein Schild.' })]);
    await act(async () => mount.querySelector<HTMLInputElement>('input[type=radio]')!.click());
    expect(button('Änderung einreichen')).toBeDefined();
    board.mockResolvedValue({ cards: [cards[1]], columns });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mount.textContent).toContain('Diese Karte ist nicht mehr auf dem Board.');
  });

  it('says that a card is gone', async () => {
    board.mockResolvedValue({ cards: [], columns });
    await view([answer(price)]);
    expect(mount.textContent).toContain('Diese Karte ist nicht mehr auf dem Board.');
    expect(button('Änderung einreichen')).toBeUndefined();
  });

  it('asks the team server only when an answer proposes something', async () => {
    await view([answer()]);
    expect(list).not.toHaveBeenCalled();
    expect(mount.textContent).toBe('');
  });
});

describe('a submitted change', () => {
  it('shows an admin the same preview and accepts it as it stands', async () => {
    list.mockResolvedValue(listed({ ...admin, items: [request()] }));
    await view([answer(price)]);
    expect([...mount.querySelectorAll('blockquote')].map(item => item.textContent)).toEqual(['Eine Dose kostet 3 Münzen.', 'Ein Schild zeigt den Preis.']);
    expect(mount.textContent).toContain('Vorgeschlagen von Alex');
    expect(mount.textContent).toContain('Grund: Kinder fragen ständig.');
    await click('Annehmen');
    expect(change).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'accept', requestId: 'request-1', expectedRevision: 7, expectedAutoStart: false, mutationId: expect.any(String) });
    expect(mount.textContent).toContain('Angenommen von Kim.');
    expect(changed).toHaveBeenCalledOnce();
  });

  it('declines only with a reason', async () => {
    list.mockResolvedValue(listed({ ...admin, items: [request()] }));
    await view([answer(price)]);
    await click('Ablehnen');
    expect(change).not.toHaveBeenCalled();
    expect(button('Ablehnen')!.disabled).toBe(true);
    await type(field('Warum lehnst du ab?'), ' Der Preis steht schon am Automaten.\n');
    await click('Ablehnen');
    expect(change).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'reject', requestId: 'request-1', reason: 'Der Preis steht schon am Automaten.', mutationId: expect.any(String) });
    expect(mount.textContent).toContain('Abgelehnt von Kim: Der Preis steht schon am Automaten.');
    expect(changed).not.toHaveBeenCalled();
  });

  it('can be proposed again after it was declined', async () => {
    list.mockResolvedValue(listed({ items: [request({ status: 'rejected', decidedByName: 'Kim', decisionReason: 'Zu lang.' })] }));
    await view([answer(price)]);
    expect(mount.textContent).toContain('Abgelehnt von Kim: Zu lang.');
    expect(mount.querySelector('textarea')).toBeNull();
    await click('Änderung ansehen');
    expect(field('Neu').value).toBe(price.body);
  });

  it('keeps the wording from people who may not read it', async () => {
    list.mockResolvedValue(listed({ ...admin, mayRead: false, items: [request({ change: null })] }));
    await view([answer(price)]);
    expect(mount.textContent).toContain('Die Änderung stammt aus einer Kartenbeschreibung.');
    expect(button('Annehmen')).toBeUndefined();
    expect(button('Ablehnen')).toBeUndefined();
  });

  it('leaves new wording to an admin who may read descriptions, but not the refusal', async () => {
    list.mockResolvedValue(listed({ ...admin, mayRead: false, items: [request({ change: { cardId: 'cola-0001', text: 'Ein Schild.' } })] }));
    await view([answer({ cardIds: ['cola-0001'], body: 'Ein Schild.' })]);
    expect(mount.textContent).toContain('Annehmen kann das nur ein Projekt-Admin, der Kartenbeschreibungen lesen darf.');
    expect(button('Annehmen')).toBeUndefined();
    expect(button('Ablehnen')).toBeDefined();
  });

  it('shows place, day and priority before and after and warns about the agent', async () => {
    list.mockResolvedValue(listed({ ...admin, items: [request({ change: { cardId: 'cola-0001', plan: { columnId: 'work', due: '2027-01-08', priority: 'high' } } })] }));
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    expect([...mount.querySelectorAll('li')].map(item => item.textContent)).toEqual(['Spalte: In ArbeitBisher: Offen', 'Termin: 8. Januar 2027Bisher: kein Termin', 'Priorität: HochBisher: Keine']);
    expect(mount.textContent).toContain('Beim Verschieben in diese Spalte startet ihr Agent.');
    await click('Annehmen');
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'accept', expectedAutoStart: true });
  });

  it('names the fixed agent of a card that would start instead of the one of the column', async () => {
    const codex = { kind: 'codex', model: null, effort: null }, claude = { kind: 'claude', model: null, effort: null, by: 'alex', at: '2026-12-23T07:00:00.000Z' };
    const own = columns.map(column => column.id === 'work' ? { ...column, agent: codex } : column);
    list.mockResolvedValue(listed({ ...admin, items: [request({ change: { cardId: 'cola-0001', plan: { columnId: 'work' } } })] }));
    board.mockResolvedValue({ cards: [{ ...cards[0], agent: { ...claude, hostReady: true } }], columns: own });
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    expect(mount.textContent).toContain('Claude Code ist fest gewählt und ersetzt Codex aus „In Arbeit“.');
    expect(mount.textContent).toContain('Beim Verschieben in diese Spalte startet ein Agent.');
    // Not released on the owner's device: nothing would start, the server refuses the move.
    board.mockResolvedValue({ cards: [{ ...cards[0], agent: { ...claude, hostReady: false } }], columns: own });
    await act(async () => root.render(null));
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    expect(mount.textContent).toContain('Claude Code ist auf dem Gerät des Team-Owners noch nicht freigegeben.');
    expect(mount.textContent).not.toContain('Beim Verschieben in diese Spalte startet');
  });

  it('expects no new agent where the card lies by now', async () => {
    board.mockResolvedValue({ cards: [{ ...cards[0], columnId: 'work' }], columns });
    list.mockResolvedValue(listed({ ...admin, items: [request({ change: { cardId: 'cola-0001', plan: { columnId: 'work', due: '2027-01-08' } } })] }));
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'work' } })]);
    expect(mount.textContent).not.toContain('startet ihr Agent');
    await click('Annehmen');
    expect(change.mock.calls[0]![0]).toMatchObject({ action: 'accept', expectedAutoStart: false });
  });

  it('shows added wording as such and offers nothing new while it waits', async () => {
    list.mockResolvedValue(listed({ items: [request({ change: { cardId: 'cola-0001', text: 'Ein Schild.' } })] }));
    await view([answer(price)]);
    expect(mount.textContent).toContain('Wird ergänztEin Schild.');
    expect(button('Änderung ansehen')).toBeUndefined();
  });

  it('keeps a decision when an older reading arrives after it', async () => {
    vi.useFakeTimers();
    list.mockResolvedValue(listed({ ...admin, items: [request()] }));
    await view([answer(price)]);
    let late = (_: TeamCardChanges) => {};
    list.mockReturnValueOnce(new Promise(resolve => { late = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await click('Annehmen');
    await act(async () => late(listed({ ...admin, items: [request()] })));
    expect(mount.textContent).toContain('Angenommen von Kim.');
    expect(button('Annehmen')).toBeUndefined();
  });

  it('rests while the window is hidden', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await view([answer(price)]);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(list).toHaveBeenCalledOnce();
    expect(board).toHaveBeenCalledOnce();
    hidden.mockRestore();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('cannot move a card into a column that is gone', async () => {
    list.mockResolvedValue(listed({ ...admin, items: [request({ change: { cardId: 'cola-0001', plan: { columnId: 'gone' } } })] }));
    await view([answer({ cardIds: ['cola-0001'], body: '', plan: { columnId: 'gone' } })]);
    expect(mount.textContent).toContain('Diese Spalte gibt es nicht mehr.');
    expect(button('Annehmen')!.disabled).toBe(true);
    expect(button('Ablehnen')).toBeDefined();
  });

  it('follows decisions of others and forgets everything once access ends', async () => {
    vi.useFakeTimers();
    list.mockResolvedValueOnce(listed({ items: [request()] })).mockResolvedValueOnce(listed({ items: [request({ status: 'accepted', decidedByName: 'Robin' })] }));
    await view([answer(price)]);
    expect(mount.textContent).toContain('Wartet auf einen Projekt-Admin.');
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mount.textContent).toContain('Angenommen von Robin.');
    list.mockRejectedValue(refused('Coordinator is unavailable.'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mount.textContent).toContain('Angenommen von Robin.');
    list.mockRejectedValue(refused('Team access was revoked or is unavailable.'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mount.textContent).not.toContain('Robin');
    expect(alert()).toContain('Dein Teamzugang ist nicht mehr gültig.');
  });

  it('opens its card', async () => {
    list.mockResolvedValue(listed({ items: [request()] }));
    await view([answer(price)]);
    await click('Cola-Maschine');
    expect(openCard).toHaveBeenCalledExactlyOnceWith('cola-0001');
  });
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s in every state', async language => {
  const text = { book: { ...teamCardChangeText.book, ...cardChangeText.book }, message: (to: LanguagePreference, reason: unknown) => {
    const shown = teamCardChangeText.message(to, reason); return shown === reason ? cardChangeText.message(to, reason) : shown; } };
  const names = ['Cola-Maschine', 'Offen', 'Prüfen', 'In Arbeit', 'Alex', 'Kim', wish, 'Münzen', 'Schild', 'Kinder', 'Zu lang'];
  const plan = { columnId: 'work', due: '2027-01-08', priority: 'high' as const };
  for (const rights of [listed(), listed(admin), listed({ mayPropose: false }), listed({ mayDecide: true, mayRead: false })])
    for (const made of [price, { cardIds: ['cola-0001', 'cola-0002'], body: '', plan }, { cardIds: ['cola-0001'], body: '', plan }, { cardIds: ['cola-0001'], body: '', mark: 'task' as const }])
      for (const item of [undefined, request(), request({ change: { cardId: 'cola-0001', plan } }), request({ change: null }), request({ status: 'accepted', decidedByName: 'Kim' }),
        request({ status: 'rejected', decidedByName: 'Kim', decisionReason: 'Zu lang.' })]) {
        list.mockResolvedValue({ ...rights, items: item ? [item] : [] });
        await act(async () => root.render(null));
        await view([answer(made)], undefined, language);
        expect(leftInGerman(mount, language, text, names)).toEqual([]);
        expect(mount.textContent).not.toBe('');
      }
});
