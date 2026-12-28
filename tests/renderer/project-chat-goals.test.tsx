// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { UiLanguageContext, type UiLanguage } from '../../src/renderer/ui-language';
import type { GoalAnswer, GoalCall, GoalPart, GoalProposal, ProjectGoal } from '../../src/shared/project-goal';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const part = (key: string, title: string, more: Partial<GoalPart> = {}): GoalPart => ({ key, title, description: '', points: [], after: [], signs: [], ...more });
const booking: GoalProposal = { title: 'Kunden können Termine buchen', text: 'Die Zeit steht im Kalender.', signs: ['Man sieht eine freie Zeit.', 'Der Termin bleibt stehen.'],
  parts: [part('calendar', 'Kalender', { cardId: 'calendar' }), part('p2', 'Zeiten zeigen', { after: ['calendar'], signs: [0], points: ['Eine Liste zeigt sie.'] }), part('p3', 'Zeiten sperren', { after: ['p2'], signs: [1] })] };
const card = (id: string, title: string, more: Partial<Card> = {}) => ({ id, projectId: 'p1', columnId: 'todo', title, description: '', position: 0, ...more }) as Card;
const goalOf = (more: Partial<ProjectGoal>): ProjectGoal => ({ id: 'g1', title: booking.title, text: booking.text, signs: booking.signs, cards: [], createdAt: '', ...more });
const index = { projectId: 'p1', state: 'ready', indexedAt: null, gitRef: null, counts: { task: 0, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null };

interface Setup { goals?: ProjectGoal[]; cards?: Card[]; board?: Partial<ProjectSnapshot>; goal?: { goalId?: string; proposal: GoalProposal }; language?: UiLanguage; fails?: (call: GoalCall) => string | undefined }
/** The goals live in this test the way the main process keeps them: every call answers with all of them. */
async function setup({ goals = [], cards = [], board = {}, goal = { proposal: booking }, language = 'de', fails }: Setup = {}) {
  let kept = goals;
  const calls: GoalCall[] = [];
  const projectGoals = vi.fn(async (call: GoalCall): Promise<GoalAnswer> => {
    const reason = fails?.(call);
    if (reason) throw Error(`Error invoking remote method 'studio:projectGoals': Error: ${reason}`);
    calls.push(call);
    if (call.action === 'propose') {
      const goalId = call.goalId ?? 'g1', old = kept.find(item => item.id === goalId);
      kept = [...kept.filter(item => item !== old), { ...old ?? goalOf({ id: goalId, title: call.proposal.title }), draft: call.proposal }];
      return { goals: kept, goalId };
    }
    const id = call.goalId;
    if (call.action === 'create') {
      const { draft: _done, ...old } = kept.find(item => item.id === id)!, chosen = call.proposal.parts.filter(item => !item.out);
      kept = [{ ...old, title: call.proposal.title, cards: chosen.map(item => ({ cardId: item.cardId ?? item.key, signs: item.signs })) }];
      return { goals: kept, goalId: id, created: chosen.filter(item => !item.cardId).length };
    }
    if (call.action === 'discard' || call.action === 'remove') kept = kept.filter(item => item.id !== id || call.action === 'discard' && item.cards.length > 0).map(({ draft: _gone, ...item }) => item);
    if (call.action === 'reach' || call.action === 'reopen') kept = kept.map(({ reachedAt: _before, ...item }) => call.action === 'reach' ? { ...item, reachedAt: '2027-01-01' } : item);
    if (call.action === 'leave') kept = kept.map(item => ({ ...item, cards: item.cards.filter(own => own.cardId !== call.cardId) }));
    return { goals: kept };
  });
  const api = { projectGoals, listProjectChatThreads: async () => [], saveProjectChatThread: async (input: object) => ({ id: 't1', ...input }), workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    discussProject: vi.fn(async (_input: { goalId?: string; turns: { text: string }[] }) => ({ answer: 'So würde ich es bauen.', basis: 'general', sources: [], index, suggestion: goal && { kind: 'goal', title: goal.proposal.title, body: goal.proposal.text, steps: [], goal } })),
    releaseCardWaits: vi.fn(async (_input: unknown) => ({ projectId: 'p1', free: [] })) };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  const snapshot = () => ({ project: { id: 'p1', name: 'Terminseite', path: '/synthetic', createdAt: '' }, columns: [{ id: 'todo', name: 'To Do' }, { id: 'done', name: 'Done' }], cards: [card('calendar', 'Kalender', { columnId: 'done' }), ...cards],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' }, agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }], goals: kept, ...board }) as unknown as ProjectSnapshot;
  const openCard = vi.fn(), host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  function Board() { const [shown, setShown] = useState(snapshot); return <ProjectChat snapshot={shown} onOpenCard={openCard} onPlanApplied={() => setShown(snapshot())} />; }
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><Board /></UiLanguageContext.Provider>));
  const type = (field: HTMLTextAreaElement, text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent === name || item.getAttribute('aria-label') === name);
  const click = (name: string) => act(async () => button(name)!.click());
  const send = async (text: string) => { await type(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, text); await act(async () => host.querySelector<HTMLButtonElement>('.chat-send')!.click()); };
  const rows = (list: string) => [...host.querySelectorAll(list + ' > li')].map(row => row.textContent);
  return { api, calls, host, openCard, type, button, click, send, rows, panel: () => host.querySelector('.goals-panel'), draft: () => host.querySelector('.goal-draft') };
}

it('turns a goal into cards only after the click, with everything the person changed', async () => {
  const { api, calls, host, type, click, send, draft, button } = await setup();
  await send('Mein Ziel: Kunden sollen Termine buchen können.');
  // The draft is there again after a restart, so it was saved right away.
  expect(calls).toEqual([{ projectId: 'p1', action: 'propose', proposal: booking }]);
  expect(button('Ziel: Entwurf offen')).toBeTruthy();
  expect([...draft()!.querySelectorAll('.goal-draft-cards small')].map(row => row.textContent)).toEqual(['Schon am Board, bleibt wie sie ist', 'Wartet auf 1', 'Wartet auf 2']);
  await type(draft()!.querySelector<HTMLTextAreaElement>('[aria-label="Titel der Karte 2"]')!, 'Zeiten\nlesen und zeigen');
  await act(async () => draft()!.querySelector<HTMLInputElement>('[aria-label="„Zeiten sperren“ mitnehmen"]')!.click());
  expect(draft()!.querySelector('.goal-draft-signs [role=status]')!.textContent).toBe('Keine der gewählten Karten sorgt dafür.');
  await click('Punkt 2 entfernen');
  await click('1 Karte anlegen');
  expect(calls.at(-1)).toMatchObject({ action: 'create', goalId: 'g1', proposal: { signs: ['Man sieht eine freie Zeit.'], parts: [{ key: 'calendar' }, { title: 'Zeiten lesen und zeigen', signs: [0] }, { out: true, signs: [] }] } });
  expect(calls.at(-1)).not.toHaveProperty('hold');
  expect(draft()).toBeNull();
  expect(host.textContent).toContain('1 Karte angelegt. Kein Agent ist gestartet.');
  expect(api.discussProject).toHaveBeenCalledOnce();
});

it('asks right in the draft and takes a tap as the answer', async () => {
  const asked = { ...booking, parts: booking.parts.map(item => item.key === 'p2' ? { ...item, questions: [{ text: 'Wie zeigt man Zeiten?', options: ['Als Liste', 'Als Woche'] }] } : item) };
  const { calls, host, click, send, draft, button } = await setup({ goal: { proposal: asked } });
  await send('Mein Ziel: Kunden sollen Termine buchen können.');
  expect(draft()!.querySelector('.card-question')!.textContent).toContain('Wie zeigt man Zeiten?');
  const review = host.querySelector<HTMLDetailsElement>('.project-chat-follow-up details')!;
  expect(review.open).toBe(false);
  await act(async () => review.querySelector('summary')!.click());
  await click('Als Woche');
  expect(button('Als Woche')).toBeUndefined();
  expect(draft()!.querySelector('.card-question[data-answered] strong')!.textContent).toBe('Als Woche');
  await click('2 Karten anlegen');
  expect(calls.at(-1)).toMatchObject({ action: 'create', proposal: { parts: [{}, { questions: [{ answer: 'Als Woche' }] }, {}] } });
  expect(host.textContent).toContain('2 Karten angelegt.');
});

it('sends what the person changed along with the next message', async () => {
  const { api, calls, type, send, draft } = await setup();
  await send('Mein Ziel');
  await type(draft()!.querySelector<HTMLTextAreaElement>('.goal-draft-title')!, 'Termine buchen');
  await send('Bitte ohne Geld');
  expect(calls[1]).toMatchObject({ action: 'propose', goalId: 'g1', proposal: { title: 'Termine buchen' } });
  expect(api.discussProject.mock.calls[1]![0]).toMatchObject({ goalId: 'g1' });
});

it('saves new cards for a goal that exists already as a draft too', async () => {
  const { calls, click, draft } = await setup({ goals: [goalOf({ cards: [{ cardId: 'calendar', signs: [0] }] })], goal: { goalId: 'g1', proposal: { ...booking, parts: [part('p1', 'Zeiten sperren', { after: ['calendar'], signs: [1] })] } } });
  await click('Ziel: 1 von 1 fertig');
  await click('Was fehlt noch?');
  expect(calls).toMatchObject([{ action: 'propose', goalId: 'g1' }]);
  expect(draft()!.querySelector('h3')!.textContent).toBe('Neue Karten für dieses Ziel');
  expect(draft()!.querySelector('.goal-draft-cards small')!.textContent).toBe('Wartet auf „Kalender“');
  // The cards of the goal point to its signs, so those stay as they are.
  expect(draft()!.querySelectorAll('.goal-draft-signs p')).toHaveLength(2);
});

it('shows a draft that was left open and drops it after a click', async () => {
  const { calls, host, click, draft } = await setup({ goals: [goalOf({ draft: booking })] });
  expect(host.textContent).toContain('Der Entwurf für „Kunden können Termine buchen“ ist noch offen.');
  await click('Ansehen');
  expect(draft()).not.toBeNull();
  await click('Verwerfen');
  expect(calls).toEqual([{ projectId: 'p1', action: 'discard', goalId: 'g1' }]);
  expect(host.textContent).not.toContain('noch offen');
});

it('keeps the draft and says why when the cards cannot be created', async () => {
  const { host, click, type, draft } = await setup({ goals: [goalOf({ draft: booking })], fails: call => call.action === 'create' ? '„Kalender“ liegt nicht mehr am Board. Nimm die Karte aus dem Vorschlag.' : undefined });
  await click('Ansehen');
  await click('2 Karten anlegen');
  expect(host.querySelector('.project-chat-error, [role=alert]')!.textContent).toContain('„Kalender“ liegt nicht mehr am Board.');
  expect(draft()).not.toBeNull();
  await type(draft()!.querySelector<HTMLTextAreaElement>('.goal-draft-title')!, 'Buchen');
  expect(host.textContent).not.toContain('nicht mehr am Board');
});

it('holds new cards back from the running queue unless the person says otherwise', async () => {
  const { calls, host, click } = await setup({ goals: [goalOf({ draft: booking })], board: { queue: { state: 'running' } as ProjectSnapshot['queue'] } });
  await click('Ansehen');
  const hold = host.querySelector<HTMLInputElement>('.goal-draft-hold input')!;
  expect(hold.checked).toBe(true);
  expect(host.textContent).toContain('Es startet kein Agent.');
  await act(async () => hold.click());
  expect(host.textContent).not.toContain('Es startet kein Agent.');
  await act(async () => hold.click());
  await click('2 Karten anlegen');
  expect(calls.at(-1)).toMatchObject({ action: 'create', hold: true });
});

it('shows the order, what is next and what is still missing, counted from the cards', async () => {
  const cards = [card('times', 'Zeiten zeigen', { completedAt: '2027-01-01' }), card('store', 'Zeiten sperren'), card('money', 'Geld'), card('look', 'Anzeige')];
  const wait = (cardId: string, title: string, state: string) => ({ cardId, title, source: 'manual', state, revision: 3 });
  const { api, calls, rows, panel, click, openCard } = await setup({ cards, goals: [goalOf({ signs: [...booking.signs, 'Man sieht den Stand.'], cards: [{ cardId: 'calendar', signs: [] }, { cardId: 'times', signs: [0] }, { cardId: 'store', signs: [1] }, { cardId: 'money', signs: [1] }, { cardId: 'look', signs: [] }] })],
    board: { cardWaits: { store: [wait('times', 'Zeiten zeigen', 'confirm')], money: [wait('store', 'Zeiten sperren', 'open')] }, managerCards: { look: { because: null, at: '', held: true } }, proofCounts: { times: { shown: 1, of: 2 } } } as unknown as Partial<ProjectSnapshot> });
  await click('Ziel: 2 von 5 fertig');
  expect(rows('.goal-cards')).toEqual(['KalenderFertig', 'Zeiten zeigenFertig · Fundstellen für 1 von 2', 'Zeiten sperren„Zeiten zeigen“ ist erledigt, Freigabe fehlt noch', 'GeldWartet auf „Zeiten sperren“', 'AnzeigeWartet auf deine Freigabe']);
  expect(rows('.goal-signs')).toEqual(['Man sieht eine freie Zeit.Karten dazu fertig', 'Der Termin bleibt stehen.Noch offen', 'Man sieht den Stand.Noch keine Karte dafür']);
  expect(panel()!.textContent).not.toContain('%');
  await click('Zeiten sperren');
  expect(openCard).toHaveBeenCalledExactlyOnceWith('store');
  await click('Alle freigeben');
  expect(api.releaseCardWaits).toHaveBeenCalledExactlyOnceWith({ prerequisiteCardId: 'times', revision: 3, cardIds: ['store'], released: true });
  expect(calls).toEqual([{ projectId: 'p1', action: 'release', goalId: 'g1' }]);
});

it('leaves it to the person whether the goal is reached, and asks before it is removed', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm); window.confirm = confirm;
  const { calls, panel, click } = await setup({ goals: [goalOf({ signs: [], cards: [{ cardId: 'calendar', signs: [] }] })] });
  await click('Ziel: 1 von 1 fertig');
  expect(panel()!.querySelector('[role=status]')!.textContent).toBe('Alle Karten sind fertig. Probier es aus. Ob das Ziel erreicht ist, sagst du.');
  await click('Ziel entfernen');
  expect(confirm).toHaveBeenCalledExactlyOnceWith('Ziel „Kunden können Termine buchen“ entfernen? Die Karten bleiben am Board.');
  expect(calls).toEqual([]);
  await click('Ziel erreicht');
  expect(panel()!.querySelector('details summary')!.textContent).toBe('Erreicht (1)');
  await click('Wieder öffnen');
  expect(calls.map(call => call.action)).toEqual(['reach', 'reopen']);
});

it('does not replace a message that is not sent yet', async () => {
  const { host, type, button, click } = await setup({ goals: [goalOf({ cards: [{ cardId: 'calendar', signs: [0] }] })] });
  await type(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Noch nicht fertig');
  await click('Ziel: 1 von 1 fertig');
  expect(button('Was fehlt noch?')).toMatchObject({ disabled: true, title: 'Sende oder leere zuerst, was im Feld steht.' });
  await click('Ziel schreiben');
  expect(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!.value).toBe('Noch nicht fertig');
});

it('offers goals only where the project belongs to this device', async () => {
  const { button } = await setup({ board: { goals: undefined } });
  expect(button('Ziele')).toBeUndefined();
  expect(button('Ein Ziel in Karten aufteilen')).toBeUndefined();
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s in the draft and in the panel', async language => {
  const { host, draft, panel } = await setup({ language, goals: [goalOf({ cards: [{ cardId: 'calendar', signs: [0] }], draft: { ...booking, parts: booking.parts.slice(1) } })] });
  await act(async () => host.querySelector<HTMLButtonElement>('.project-chat-goal-open button')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('.goals-open')!.click());
  const said = [draft()!, panel()!].map(area => { for (const own of area.querySelectorAll('textarea, .goal-card, .goal-signs span, .goal-draft-signs p, .goals-panel h3, .goal-muted')) own.remove(); return area.textContent; }).join(' ');
  expect(said).not.toMatch(/Karte|Ziel\b|Wartet|Fertig|Entwurf|anlegen/);
  expect(said.length).toBeGreaterThan(80);
});
