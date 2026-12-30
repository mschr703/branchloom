// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PhaseMark, PhaseMoveHint, PhaseNotice, PhaseRulesSettings } from '../../src/renderer/components/PhaseRules';
import { phaseRulesCopy } from '../../src/renderer/components/phase-rules-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { PhasePreview, PhaseRules } from '../../src/shared/phase-rules';
import type { AgentPreset, Card, Column, ProjectSnapshot } from '../../src/shared/types';

const agent = { id: 'a1', name: 'Planer', kind: 'codex', enabled: true, model: null } as AgentPreset;
const column = (id: string, name: string, position: number, more: Partial<Column> = {}) => ({ id, projectId: 'p1', name, position, agentId: null, model: null, effort: null, autoStart: false, ...more }) as Column;
const card = (id: string, columnId: string, title: string, more: Partial<Card> = {}) => ({ id, projectId: 'p1', columnId, title, position: 0, archivedAt: null, completedAt: null, ...more }) as Card;
const snapshot = (more: Partial<ProjectSnapshot> = {}) => ({ project: { id: 'p1', name: 'Beispielprojekt' }, agents: [agent], sessions: [], workflows: [],
  columns: [column('todo', 'To Do', 0), column('plan', 'Planung', 1, { agentId: 'a1' }), column('build', 'Umsetzung', 2)],
  cards: [card('c1', 'todo', 'Startseite'), card('c2', 'plan', 'Suche'), card('old', 'todo', 'Archiv', { archivedAt: 'x' })], ...more }) as unknown as ProjectSnapshot;
const plain: PhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };
const seen = (entry: Partial<PhasePreview['entry']> = {}, more: Partial<PhasePreview> = {}): PhasePreview => ({ turnEnd: { outcome: 'stays' }, leave: { outcome: 'free' }, ...more,
  entry: { outcome: 'nothing', agent: { id: 'a1', name: 'Planer', model: 'gpt-6', effort: 'high' }, fixed: false, own: false, blockers: [], ...entry } });

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const preview = vi.fn<(input: { projectId: string; columnId: string; cardId: string | null }) => Promise<PhasePreview>>(), save = vi.fn(), approve = vi.fn(), move = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => action();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  preview.mockReset().mockResolvedValue(seen());
  save.mockReset().mockImplementation(async ({ rules }: { rules: PhaseRules }) => rules);
  approve.mockReset().mockResolvedValue({ id: 's1' });
  move.mockReset().mockResolvedValue({ id: 'c2' });
  vi.stubGlobal('studio', { phasePreview: preview, setPhaseRules: save, approvePhaseStart: approve, moveCard: move });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = (state = snapshot(), id = 'plan') => act(async () => root.render(<PhaseRulesSettings language="de" column={state.columns.find(item => item.id === id)!} snapshot={state} mutate={mutate} />));
const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const pick = (label: string, value: string) => act(async () => { const target = select(label); target.value = value; target.dispatchEvent(new Event('change', { bubbles: true })); });

it('shows the saved rules and what they do with a card of the column before', async () => {
  preview.mockResolvedValue(seen({ outcome: 'asks', own: true }));
  await show(snapshot({ phaseRules: { plan: { ...plain, start: 'ask', access: 'read-only' } } }));
  expect(select('Wenn eine Karte hier ankommt').value).toBe('ask');
  expect(select('Rechte des Agenten').value).toBe('read-only');
  expect(preview).toHaveBeenLastCalledWith({ projectId: 'p1', columnId: 'plan', cardId: 'c1' });
  expect(select('Beispielkarte').selectedOptions[0]!.textContent).toBe('Startseite');
  expect([...select('Beispielkarte').options].map(item => item.value)).toEqual(['c1', 'c2']);
  expect([...host.querySelectorAll('dt')].map(item => item.textContent)).toEqual(['Karte kommt an', 'Agent ist fertig', 'Karte geht weiter']);
  expect(host.querySelector('dd')!.textContent).toContain('Planer startet erst, wenn du es an der Karte freigibst');
  expect(host.querySelector('dd')!.textContent).toContain('gpt-6 · High · arbeitet im eigenen Ordner · Nur lesen');
});

it('says where the agent works and how hard it thinks in the language of the app', async () => {
  preview.mockResolvedValue(seen({ outcome: 'starts', own: false }));
  await act(async () => root.render(<PhaseRulesSettings language="fr" column={snapshot().columns.find(item => item.id === 'plan')!} snapshot={snapshot()} mutate={mutate} />));
  expect(host.querySelector('dd small')!.textContent).toBe('gpt-6 · Élevé · travaille dans le dossier du projet');
});

it('saves a choice against the state on screen and starts nothing', async () => {
  await show();
  await pick('Wenn eine Karte hier ankommt', 'auto');
  expect(save).toHaveBeenCalledWith({ projectId: 'p1', columnId: 'plan', rules: { ...plain, start: 'auto' }, expected: plain });
  expect(approve).not.toHaveBeenCalled();
  expect(select('Wenn eine Karte hier ankommt').disabled).toBe(false);
});

it('looks again when the rules or the example change', async () => {
  await show();
  await show(snapshot({ phaseRules: { plan: { ...plain, start: 'ask' } } }));
  expect(preview).toHaveBeenCalledTimes(2);
  await pick('Beispielkarte', 'c2');
  expect(preview).toHaveBeenLastCalledWith({ projectId: 'p1', columnId: 'plan', cardId: 'c2' });
});

it('names what would stop the start', async () => {
  preview.mockResolvedValue(seen({ outcome: 'starts', blockers: ['Karte wartet auf Startseite.'] }, { turnEnd: { outcome: 'moves', column: { id: 'r', name: 'Prüfung' } }, leave: { outcome: 'reviewed', open: 2 } }));
  await show();
  expect(host.querySelector('li')!.textContent).toBe('Karte wartet auf Startseite.');
  expect(host.textContent).toContain('„Prüfung“');
  expect(host.textContent).toContain('2');
});

it('says in the language of the app what would stop the start', async () => {
  preview.mockResolvedValue(seen({ outcome: 'starts', blockers: ['„Planer“ ist abgeschaltet. Schalte das Profil ein oder wähle ein anderes.',
    'Diese Spalte erlaubt nur Lesen. Bei „Gemini“ kann Branchloom das nicht durchsetzen. Wähle einen Codex- oder Claude-Agenten oder ändere die Rechte der Spalte.',
    'Vorgänger „Suche“ – Ein manueller Schritt im Ablauf ist noch offen.'] }));
  await act(async () => root.render(<PhaseRulesSettings language="en" column={snapshot().columns.find(item => item.id === 'plan')!} snapshot={snapshot()} mutate={mutate} />));
  expect([...host.querySelectorAll('li')].map(item => item.textContent)).toEqual(['“Planer” is switched off. Switch the profile on or choose another one.',
    'This column allows reading only. Branchloom cannot enforce that for “Gemini”. Choose a Codex or Claude agent or change the rights of the column.',
    'Prerequisite “Suche”: A manual step in the workflow is still open.']);
});

it('needs an agent for a start and a program that can be kept from writing', async () => {
  await show(snapshot(), 'build');
  const option = (label: string, value: string) => [...select(label).options].find(item => item.value === value)!;
  expect(option('Wenn eine Karte hier ankommt', 'auto').disabled).toBe(true);
  expect(option('Wenn eine Karte hier ankommt', 'ask').disabled).toBe(true);
  expect(host.textContent).toContain('Wähle oben zuerst einen Agenten');
  await show(snapshot({ agents: [{ ...agent, kind: 'gemini' }] }));
  expect(option('Rechte des Agenten', 'read-only').disabled).toBe(true);
  expect(host.textContent).toContain('nur bei Codex und Claude');
});

it('offers the same rules in a team project and says who set them and that they rest', async () => {
  const shared = (rules: object) => snapshot({ team: { workspaceId: 'w' }, phaseRules: { plan: { ...plain, ...rules } } } as never);
  await show(shared({ next: 'move', nextColumnId: 'build', by: 'Mira', resting: true }));
  expect([...select('Wenn eine Karte hier ankommt').options].map(item => item.textContent)).toEqual(['Nichts starten', 'Start anbieten, jemand gibt ihn frei', 'Agent sofort auf dem Gerät des Owners starten']);
  expect(select('Wie es danach weitergeht').value).toBe('move');
  expect(host.textContent).toContain('Festgelegt von Mira.');
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Regel weiter gelten lassen')!.click());
  // The same four fields again. What the board only tells is not part of a rule.
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', columnId: 'plan', rules: { ...plain, next: 'move', nextColumnId: 'build' }, expected: { ...plain, next: 'move', nextColumnId: 'build' } });
});

it('waits for the run of a member before the owner lets the card go on', async () => {
  const state = (more: object) => leaving({ team: { workspaceId: 'w' }, ...more } as never);
  await notice(state({}));
  expect(host.querySelector('button')!.textContent).toBe('Freigeben und nach „Umsetzung“ verschieben');
  await notice(state({ phaseBusy: ['c2'] }));
  expect(host.querySelector('button')).toBeNull();
});

const wide = (more: Partial<ProjectSnapshot> = {}) => snapshot({ columns: [column('todo', 'To Do', 0), column('plan', 'Planung', 1, { agentId: 'a1' }),
  column('build', 'Umsetzung', 2, { agentId: 'a1', autoStart: true }), column('check', 'Prüfung', 3), column('end', 'Ablage', 4)], ...more });

it('takes the card on after a change only to a column where nothing starts', async () => {
  await show(wide());
  expect(select('Nächste Spalte')).toBeNull();
  await pick('Wie es danach weitergeht', 'move');
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ rules: { ...plain, next: 'move', nextColumnId: 'check' }, expected: plain }));
  const state = wide({ phaseRules: { plan: { ...plain, next: 'move', nextColumnId: 'check' } } });
  await show(state);
  expect(select('Nächste Spalte').value).toBe('check');
  expect([...select('Nächste Spalte').options].map(item => item.value)).toEqual(['check']);
  expect(host.textContent).toContain('Einzellauf mit Codex');
  await pick('Wie es danach weitergeht', 'approval');
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ rules: { ...plain, next: 'approval', nextColumnId: 'check' } }));
  await pick('Wie es danach weitergeht', 'stay');
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ rules: { ...plain, next: 'stay', nextColumnId: null } }));
  expect(move).not.toHaveBeenCalled();
});

it('lets the person approve the way to any later column', async () => {
  await show(wide());
  await pick('Wie es danach weitergeht', 'approval');
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ rules: { ...plain, next: 'approval', nextColumnId: 'build' } }));
  preview.mockResolvedValue(seen({}, { turnEnd: { outcome: 'waits' }, leave: { outcome: 'approval', column: { id: 'build', name: 'Umsetzung' } } }));
  await show(wide({ phaseRules: { plan: { ...plain, next: 'approval', nextColumnId: 'build' } } }));
  expect([...select('Nächste Spalte').options].map(item => item.value)).toEqual(['build', 'check', 'end']);
  const steps = [...host.querySelectorAll('dd')].map(item => item.textContent);
  expect(steps[1]).toContain('wartet auf deine Freigabe');
  expect(steps[2]).toContain('„Umsetzung“');
  expect(steps[2]).toContain('Planer startet in „Umsetzung“ sofort');
});

it('asks for another next column once the chosen one is gone, and offers none in the last column', async () => {
  await show(wide({ phaseRules: { plan: { ...plain, next: 'approval', nextColumnId: null } } }));
  expect(select('Nächste Spalte').value).toBe('');
  expect(host.textContent).toContain('Wähle eine andere nächste Spalte');
  await show(wide(), 'end');
  const option = (value: string) => [...select('Wie es danach weitergeht').options].find(item => item.value === value)!;
  expect([option('move').disabled, option('approval').disabled, option('stay').disabled]).toEqual([true, true, false]);
});

it('says so when the preview cannot be read', async () => {
  preview.mockRejectedValueOnce(new Error('x'));
  await show();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('ließ sich nicht lesen');
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('starts one approved run from the card and only while it waits', async () => {
  const waiting = snapshot({ phaseWaits: { c2: { kind: 'start', columnId: 'plan', entry: 'e1', since: '2026-12-22T10:00:00.000Z', agentId: 'a1' } }, phaseRules: { plan: { ...plain, start: 'ask', access: 'read-only' } } });
  let done!: () => void;
  approve.mockReturnValueOnce(new Promise(resolve => { done = () => resolve({ id: 's1' }); }));
  await act(async () => root.render(<PhaseNotice language="de" snapshot={waiting} card={waiting.cards[1]!} blocked={false} mutate={mutate} />));
  expect(host.textContent).toContain('Diese Spalte erlaubt nur Lesen.');
  const button = host.querySelector('button')!;
  await act(async () => { button.click(); button.click(); });
  expect(approve).toHaveBeenCalledTimes(1);
  expect(approve).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c2', entry: 'e1' });
  await act(async () => done());
  await act(async () => root.render(<PhaseNotice language="de" snapshot={waiting} card={waiting.cards[1]!} blocked mutate={mutate} />));
  expect(host.querySelector('button')!.disabled).toBe(true);
  await act(async () => root.render(<PhaseNotice language="de" snapshot={snapshot()} card={waiting.cards[1]!} blocked={false} mutate={mutate} />));
  expect(host.textContent).toBe('');
});

const leaving = (more: Partial<ProjectSnapshot> = {}) => wide({ cards: [card('c2', 'plan', 'Suche', { updatedAt: 'u1' })],
  phaseRules: { plan: { ...plain, next: 'approval', nextColumnId: 'build' } }, ...more });
const notice = (state: ProjectSnapshot) => act(async () => root.render(<PhaseNotice language="de" snapshot={state} card={state.cards[0]!} blocked={false} mutate={mutate} />));

it('lets a card go on once, for exactly what the person saw', async () => {
  let done!: () => void;
  move.mockReturnValueOnce(new Promise(resolve => { done = () => resolve({ id: 'c2' }); }));
  await notice(leaving({ sessions: [{ id: 's9', cardId: 'c2', state: 'exited', startedAt: '2026-01-02' }, { id: 's8', cardId: 'c2', state: 'exited', startedAt: '2026-01-01' }] as never,
    phaseWaits: { c2: { kind: 'leave', columnId: 'plan', since: '2026-01-02', sessionId: 's9' } } }));
  expect(host.querySelector('[role="status"]')!.textContent).toContain('Der Lauf ist beendet');
  expect(host.textContent).toContain('Planer startet in „Umsetzung“ sofort');
  const button = host.querySelector('button')!;
  expect(button.textContent).toBe('Freigeben und nach „Umsetzung“ verschieben');
  await act(async () => { button.click(); button.click(); });
  expect(move.mock.calls).toEqual([[{ id: 'c2', columnId: 'build', approval: { cardUpdatedAt: 'u1', sessionId: 's9' } }]]);
  button.focus();
  await act(async () => done());
  // The button is gone in the next column. Without focus in the panel its keys would no longer work.
  await notice(leaving({ cards: [card('c2', 'build', 'Suche', { updatedAt: 'u2' })] }));
  expect(host.querySelector('button')).toBeNull();
  expect(host.contains(document.activeElement)).toBe(true);
});

it('offers the approval also without a run, but not while an agent or a workflow has the card', async () => {
  await notice(leaving());
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).toContain('nur mit deiner Freigabe weiter');
  await act(async () => host.querySelector('button')!.click());
  expect(move).toHaveBeenCalledWith({ id: 'c2', columnId: 'build', approval: { cardUpdatedAt: 'u1', sessionId: null } });
  await notice(leaving({ sessions: [{ id: 's9', cardId: 'c2', state: 'running', startedAt: '2026-01-02' }] as never }));
  expect(host.querySelector('button')).toBeNull();
  await notice(leaving({ workflows: [{ id: 'w', state: 'paused', cardIds: ['c2'] }] as never }));
  expect(host.querySelector('button')).toBeNull();
  // The chosen column was removed. The nearest one to the right takes its place.
  await notice(leaving({ phaseRules: { plan: { ...plain, next: 'approval', nextColumnId: null } }, columns: wide().columns.filter(item => item.id !== 'build') }));
  expect(host.querySelector('button')!.textContent).toContain('„Prüfung“');
});

it('says before a move what the target does', async () => {
  const state = snapshot({ phaseRules: { plan: { ...plain, start: 'ask', access: 'read-only' } } });
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={state} card={state.cards[0]!} column={state.columns[1]!} />));
  expect(host.textContent).toContain('wartet dort auf deine Freigabe');
  expect(host.textContent).toContain('nur lesen');
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={state} card={state.cards[0]!} column={state.columns[2]!} />));
  expect(host.textContent).toBe('');
  const strict = leaving();
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={strict} card={strict.cards[0]!} column={strict.columns[3]!} />));
  expect(host.textContent).toContain('nur mit deiner Freigabe weiter');
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={strict} card={strict.cards[0]!} column={strict.columns[0]!} />));
  expect(host.textContent).toBe('');
});

it('marks a column whose rules are not visible otherwise', async () => {
  const mark = async (rules?: PhaseRules) => { await act(async () => root.render(<PhaseMark language="de" rules={rules} />)); return host.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null; };
  expect(await mark()).toBeNull();
  expect(await mark({ ...plain, start: 'auto', next: 'stay' })).toBeNull();
  expect(await mark({ ...plain, start: 'ask', access: 'read-only', next: 'approval', nextColumnId: 'build' })).toBe('Start nur mit Freigabe · Nur lesen · Weiter nur mit Freigabe');
  expect(host.querySelector('[role="img"]')!.getAttribute('title')).toBe('Start nur mit Freigabe · Nur lesen · Weiter nur mit Freigabe');
  expect(await mark({ ...plain, next: 'move', nextColumnId: 'check' })).toBe('Nach belegter Änderung von selbst weiter');
});

it('has a text for every language', () => {
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = phaseRulesCopy(value);
    expect(t('entry')).toBeTruthy();
    expect(t('moves', { column: 'X' })).toContain('X');
  }
  expect(phaseRulesCopy('ru')('asks', { agent: 'A' })).not.toBe(phaseRulesCopy('en')('asks', { agent: 'A' }));
});
