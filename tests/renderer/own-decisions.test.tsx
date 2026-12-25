// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DecisionDrafts } from '../../src/renderer/components/DecisionDrafts';
import { decisionRowText } from '../../src/renderer/components/decision-row-language';
import { OwnDecisionForm, OwnDecisionList } from '../../src/renderer/components/OwnDecisions';
import type { DecideDecisionDraft, DecisionDraft, KeepDecision, ProjectDecision, ProjectDecisions } from '../../src/shared/decisions';
import { clearShown, leftInGerman, show } from './shown-language';

const at = '2026-12-25T12:00:00.000Z';
const kept = (id: string, what: string, more: Partial<ProjectDecision> = {}): ProjectDecision => ({ id, kind: 'note', what, why: '', at, cards: [], ...more });
const draft = (id: string, more: Partial<DecisionDraft> = {}): DecisionDraft => ({ id, projectId: 'garden', what: 'Im Shop zahlt man mit Coins.', why: 'Kinder sollen kein Geld ausgeben.', words: 'Nimm Coins, das ist fairer', replaces: [], cards: [], at, ...more });
let known: ProjectDecisions;
const api = {
  projectDecisions: vi.fn(async () => known),
  keepDecision: vi.fn(async (input: KeepDecision) => kept('new', input.what)),
  decideDecisionDraft: vi.fn(async (input: DecideDecisionDraft): Promise<ProjectDecision | null> => {
    const taken = known.drafts.find(item => item.id === input.id);
    if (!taken) throw new Error("Error invoking remote method 'studio': Error: Dieser Vorschlag ist nicht mehr offen.");
    known = { ...known, drafts: known.drafts.filter(item => item !== taken) };
    return input.keep ? kept('n-' + input.id, input.what ?? taken.what) : null;
  }),
  restoreDecision: vi.fn(async () => undefined),
};
beforeEach(() => { known = { current: [], replaced: [], drafts: [] }; for (const call of Object.values(api)) call.mockClear(); });
afterEach(clearShown);

const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } };
const named = (host: HTMLElement, name: string) => { const found = [...host.querySelectorAll('button')].find(button => button.textContent!.trim() === name); if (!found) throw new Error(`Kein Knopf „${name}“: ${host.textContent}`); return found; };
const press = (button: HTMLElement) => act(async () => { button.focus(); button.click(); });
const write = (host: HTMLElement, field: string, value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(field)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

it('shows a draft with the words it rests on, its reason, what it replaces and its card', async () => {
  known.drafts = [draft('d1', { replaces: [{ id: 'old', what: 'Im Shop zahlt man mit Robux.' }], cards: [{ id: 'c1', title: 'Shop bauen' }] })];
  const onOpenCard = vi.fn(), host = await show('de', api, <DecisionDrafts projectId="garden" onOpenCard={onOpenCard} />);
  expect(host.querySelector('h4')!.textContent).toBe('Als Entscheidung merken?');
  expect(host.querySelector('q')!.textContent).toBe('Nimm Coins, das ist fairer');
  expect(host.textContent).toContain('Kinder sollen kein Geld ausgeben.');
  expect(host.querySelector('s')!.textContent).toBe('Im Shop zahlt man mit Robux.');
  await press(named(host, 'Shop bauen'));
  expect(onOpenCard).toHaveBeenCalledWith('c1');
  expect(api.decideDecisionDraft).not.toHaveBeenCalled();
});

it('does not repeat a reason that stands in the words already', async () => {
  known.drafts = [draft('d1', { words: 'Nimm Coins, Kinder sollen kein Geld ausgeben!' })];
  const host = await show('de', api, <DecisionDrafts projectId="garden" />);
  expect(host.textContent!.match(/Kinder sollen kein Geld ausgeben/g)).toHaveLength(1);
});

it('keeps, changes or drops a draft and only shows those of one answer', async () => {
  known.drafts = [draft('d1'), draft('d2', { what: 'Der Shop liegt am Eingang.' }), draft('d3', { what: 'Es gibt nur ein Tor.' })];
  const host = await show('de', api, <DecisionDrafts projectId="garden" ids={['d1', 'd2']} />);
  expect(host.querySelectorAll('li')).toHaveLength(2);
  await press(named(host, 'Merken'));
  expect(api.decideDecisionDraft).toHaveBeenLastCalledWith({ projectId: 'garden', id: 'd1', keep: true, language: 'de' });
  expect(host.querySelector('[role=status]')!.textContent).toContain('Der Manager fragt das nicht noch einmal.');
  await press(named(host, 'Ändern'));
  await write(host, 'textarea', 'Der Shop liegt am Brunnen.');
  await press(named(host, 'Merken'));
  expect(api.decideDecisionDraft).toHaveBeenLastCalledWith({ projectId: 'garden', id: 'd2', keep: true, what: 'Der Shop liegt am Brunnen.', language: 'de' });
  await clearShown();
  const other = await show('de', api, <DecisionDrafts projectId="garden" />);
  await press(named(other, 'Nicht merken'));
  expect(api.decideDecisionDraft).toHaveBeenLastCalledWith({ projectId: 'garden', id: 'd3', keep: false });
  expect(other.textContent).toBe('');
});

it('offers earlier decisions on the same subject and replaces only what the person ticks', async () => {
  known.current = [kept('shop', 'Im Shop zahlt man mit Robux.'), kept('music', 'Die Musik ist leise.'), kept('ask', 'Mit Robux.', { kind: 'answer', question: 'Womit zahlt man im Shop?' })];
  const closed = vi.fn(), host = await show('de', api, <OwnDecisionForm projectId="garden" mutate={mutate} onClose={closed} />);
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  await write(host, 'input', 'Im Shop zahlt man mit Coins.');
  const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  expect(boxes().map(box => [box.closest('label')!.textContent, box.checked])).toEqual([['Im Shop zahlt man mit Robux.', false], ['Womit zahlt man im Shop? Mit Robux.', false]]);
  await press(boxes()[0]!);
  await press(host.querySelector<HTMLElement>('button[type=submit]')!);
  expect(api.keepDecision).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', what: 'Im Shop zahlt man mit Coins.', why: '', replaces: ['shop'], language: 'de' });
  expect(closed).toHaveBeenCalledWith('Im Shop zahlt man mit Coins.');
});

it('forgets a tick when the text turns to another subject', async () => {
  known.current = [kept('shop', 'Im Shop zahlt man mit Robux.')];
  const host = await show('de', api, <OwnDecisionForm projectId="other" mutate={mutate} onClose={() => {}} />);
  await write(host, 'input', 'Im Shop zahlt man mit Coins.');
  await press(host.querySelector<HTMLElement>('input[type=checkbox]')!);
  await write(host, 'input', 'Die Musik ist leise.');
  await press(host.querySelector<HTMLElement>('button[type=submit]')!);
  expect(api.keepDecision.mock.calls[0]![0].replaces).toEqual([]);
});

it('lists what holds with its reason, and what was replaced below with a way back', async () => {
  known = { drafts: [], current: [kept('new', 'Im Shop zahlt man mit Coins.', { why: 'Kinder sollen kein Geld ausgeben.\nZweite Zeile.' }), kept('chat', 'Der Shop liegt am Eingang.', { words: 'stell den Shop an den Eingang' }), kept('ask', 'Nein.', { kind: 'answer', question: 'Auch im Winter?' })],
    replaced: [kept('old', 'Im Shop zahlt man mit Robux.', { replaced: { at, by: { id: 'new', what: 'Im Shop zahlt man mit Coins.' } } }), kept('gone', 'Es gibt zwei Tore.', { replaced: { at: null, by: null } })] };
  const onOpen = vi.fn(), host = await show('de', api, <OwnDecisionList projectId="garden" notes={[]} mutate={mutate} onOpen={onOpen} />);
  const rows = [...host.querySelectorAll('.own-decisions > ul > li')];
  // An answer to an agent stands with its question further up.
  expect(rows.map(row => row.querySelector('strong')!.textContent)).toEqual(['Im Shop zahlt man mit Coins.', 'Der Shop liegt am Eingang.']);
  expect(rows[0]!.textContent).toContain('Kinder sollen kein Geld ausgeben.');
  expect(rows[1]!.querySelector('q')!.textContent).toBe('stell den Shop an den Eingang');
  await press(rows[0]!.querySelector('button')!);
  expect(onOpen).toHaveBeenCalledWith('new');
  const old = [...host.querySelectorAll('details li')];
  expect(host.querySelector('summary')!.textContent).toBe('2 ersetzt');
  expect(old[0]!.querySelector('s')!.textContent).toBe('Im Shop zahlt man mit Robux.');
  expect(old[0]!.textContent).toContain('Jetzt: Im Shop zahlt man mit Coins.');
  expect(old[1]!.textContent).not.toContain('Jetzt');
  await press(named(old[0] as HTMLElement, 'Gilt wieder'));
  expect(api.restoreDecision).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 'old' });
});

it('shows three and the rest on request, and nothing without any', async () => {
  const empty = await show('de', api, <OwnDecisionList projectId="garden" notes={[]} mutate={mutate} onOpen={() => {}} />);
  expect(empty.textContent).toBe('');
  await clearShown();
  known.current = ['A', 'B', 'C', 'D', 'E'].map(name => kept(name, name));
  const host = await show('de', api, <OwnDecisionList projectId="garden" notes={[]} mutate={mutate} onOpen={() => {}} />);
  expect(host.querySelectorAll('.own-decisions li')).toHaveLength(3);
  await press(named(host, '2 weitere zeigen'));
  expect(host.querySelectorAll('.own-decisions li')).toHaveLength(5);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
  known = { drafts: [draft('d', { what: 'X', why: 'Y', words: 'Z', replaces: [{ id: 'old', what: 'W' }], cards: [{ id: 'c', title: 'V' }] })], current: [kept('n', 'shop N', { words: 'Z' })], replaced: [kept('o', 'O', { replaced: { at, by: { id: 'n', what: 'N' } } })] };
  const host = await show(language, api, <><DecisionDrafts projectId="garden" onOpenCard={() => {}} /><OwnDecisionForm projectId="speak" mutate={mutate} onClose={() => {}} /><OwnDecisionList projectId="garden" notes={[]} mutate={mutate} onOpen={() => {}} /></>);
  await write(host, '.own-decision input', 'shop');
  expect(host.querySelector('input[type=checkbox]')).not.toBeNull();
  expect(leftInGerman(host, language, decisionRowText, [])).toEqual([]);
  known.drafts = [];
  await press(host.querySelector<HTMLElement>('.rule-suggestions .secondary-button')!);
  expect(leftInGerman(host.querySelector('.rule-suggestions')!, language, decisionRowText, [])).toEqual([]);
});
