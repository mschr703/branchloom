// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuleSuggestions } from '../../src/renderer/components/RuleSuggestions';
import { ReviewRulesPanel } from '../../src/renderer/components/ReviewRulesPanel';
import { TeamProjectRules } from '../../src/renderer/components/TeamProjectRules';
import { ruleSuggestionText } from '../../src/renderer/components/rule-suggestion-language';
import type { ReviewRule } from '../../src/shared/review-rules';
import type { DecideRuleSuggestion, RuleSuggestion } from '../../src/shared/rule-suggestions';
import { clearShown, leftInGerman, show } from './shown-language';

const suggestion = (id: string, more: Partial<RuleSuggestion> = {}): RuleSuggestion => ({ id, projectId: 'garden', body: 'Knöpfe haben immer runde Ecken.', words: 'mach die Ecken rund, wie überall',
  source: 'message', cardId: 'c1', cardTitle: 'Shop bauen', createdAt: '2026-12-25T12:00:00.000Z', ...more });
let open: RuleSuggestion[], rules: ReviewRule[], host: HTMLElement, root: Root;
const ruleSuggestions = vi.fn(async () => open);
const decide = vi.fn(async (input: DecideRuleSuggestion) => {
  const taken = open.find(({ id }) => id === input.id);
  if (!taken) throw new Error("Error invoking remote method 'studio': Error: Dieser Vorschlag ist nicht mehr offen.");
  open = open.filter(item => item !== taken);
  if (!input.accept) return null;
  const rule: ReviewRule = { id: 'r-' + input.id, projectId: 'garden', body: input.body ?? taken.body, enabled: true, sourceKind: 'correction', sourceId: input.id, sourceLabel: taken.words, createdAt: taken.createdAt, updatedAt: taken.createdAt };
  rules = [...rules, rule];
  return rule;
});

const draw = (node: React.ReactNode) => act(async () => root.render(node));
const named = (name: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(button => button.textContent?.trim() === name)!;
const press = (button: HTMLElement) => act(async () => { button.focus(); button.click(); });

beforeEach(() => {
  open = [suggestion('s1')]; rules = [];
  ruleSuggestions.mockClear(); decide.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { ruleSuggestions, decideRuleSuggestion: decide, reviewRules: vi.fn(async () => rules) });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); await clearShown(); });

it('shows the rule, the words it rests on and where they were written', async () => {
  const onOpenCard = vi.fn();
  await draw(<RuleSuggestions projectId="garden" onOpenCard={onOpenCard} />);
  expect(host.textContent).toContain('Knöpfe haben immer runde Ecken.');
  expect(host.querySelector('q')?.textContent).toBe('mach die Ecken rund, wie überall');
  await press(named('Shop bauen'));
  expect(onOpenCard).toHaveBeenCalledWith('c1');
  expect(decide).not.toHaveBeenCalled();
});

it('makes a rule only of what the person accepts, and says what it does now', async () => {
  await draw(<RuleSuggestions projectId="garden" />);
  await press(named('Übernehmen'));
  expect(decide).toHaveBeenCalledWith({ projectId: 'garden', id: 's1', accept: true, talkOnly: false });
  expect(host.querySelector('li')).toBeNull();
  expect(host.querySelector('[role=status]')?.textContent).toContain('Neue Agenten in diesem Projekt bekommen sie beim Start mit.');
  expect(document.activeElement).toBe(host.querySelector('[role=status]'));
});

it('takes over the changed wording, and Cancel leaves the suggestion as it was', async () => {
  await draw(<RuleSuggestions projectId="garden" />);
  await press(named('Ändern'));
  const field = () => host.querySelector('textarea')!;
  expect(document.activeElement).toBe(field());
  const write = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await write('  ');
  expect(named('Übernehmen').disabled).toBe(true);
  await press(named('Abbrechen'));
  expect(host.querySelector('textarea')).toBeNull();
  expect(host.textContent).toContain('Knöpfe haben immer runde Ecken.');
  expect(decide).not.toHaveBeenCalled();
  await press(named('Ändern'));
  await write('Knöpfe haben 8 Pixel Radius.');
  await press(named('Übernehmen'));
  expect(decide).toHaveBeenCalledWith({ projectId: 'garden', id: 's1', accept: true, body: 'Knöpfe haben 8 Pixel Radius.', talkOnly: false });
});

it('goes away without a trace once it was dismissed', async () => {
  await draw(<RuleSuggestions projectId="garden" />);
  await press(named('Verwerfen'));
  expect(decide).toHaveBeenCalledWith({ projectId: 'garden', id: 's1', accept: false });
  expect(host.textContent).toBe('');
});

it('shows nothing without a suggestion, and nothing when this app part does not know them', async () => {
  open = [];
  await draw(<RuleSuggestions projectId="garden" />);
  expect(host.textContent).toBe('');
  vi.stubGlobal('studio', {});
  await draw(<RuleSuggestions key="old" projectId="garden" />);
  expect(host.textContent).toBe('');
});

it('keeps to one card or to one answer', async () => {
  open = [suggestion('s1'), suggestion('s2', { cardId: 'c2', cardTitle: 'Tor öffnen', body: 'Tore öffnen langsam.' }), suggestion('s3', { cardId: null, cardTitle: null, source: 'manager', body: 'Karten kurz halten.' })];
  await draw(<RuleSuggestions projectId="garden" cardId="c2" />);
  expect(host.querySelectorAll('li')).toHaveLength(1);
  expect(host.textContent).toContain('Tore öffnen langsam.');
  // The card itself needs no link to it.
  expect(host.textContent).not.toContain('Tor öffnen');
  await draw(<RuleSuggestions projectId="garden" ids={['s3']} />);
  expect(host.querySelectorAll('li')).toHaveLength(1);
  expect(host.textContent).toContain('Karten kurz halten.');
});

it('reads again when a run has ended', async () => {
  open = [];
  await draw(<RuleSuggestions projectId="garden" cardId="c1" stamp="run running" />);
  expect(host.textContent).toBe('');
  open = [suggestion('s1')];
  await draw(<RuleSuggestions projectId="garden" cardId="c1" stamp="run exited" />);
  expect(host.textContent).toContain('Knöpfe haben immer runde Ecken.');
});

it('says so when somebody decided in the meantime, and shows what is open now', async () => {
  await draw(<RuleSuggestions projectId="garden" />);
  open = [suggestion('s2', { body: 'Tore öffnen langsam.' })];
  await press(named('Übernehmen'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe('Dieser Vorschlag ist nicht mehr offen.');
  expect(host.textContent).toContain('Tore öffnen langsam.');
  expect(host.textContent).not.toContain('runde Ecken');
});

it('is decided once although it can be seen in two places', async () => {
  await draw(<><section><RuleSuggestions projectId="garden" /></section><aside><RuleSuggestions projectId="garden" cardId="c1" /></aside></>);
  await press(named('Verwerfen', host.querySelector('section')!));
  expect(host.querySelector('aside')?.textContent).toBe('');
});

it('stands above the project rules, and an accepted one appears there with the words it rests on', async () => {
  await draw(<ReviewRulesPanel projectId="garden" />);
  await press(named('Übernehmen'));
  const list = host.querySelector('.review-rules-list')!;
  expect(list.textContent).toContain('Knöpfe haben immer runde Ecken.');
  expect(list.textContent).toContain('Aus deiner Korrektur · „mach die Ecken rund, wie überall“');
});

describe('in a team', () => {
  const team = { workspaceId: 'w1', projectId: 'garden', memberId: 'm1' };
  const teamRuleSuggestions = vi.fn(async (_scope: object) => open), decideTeam = vi.fn(async (input: { id: string; accept: boolean }): Promise<unknown> => { open = open.filter(({ id }) => id !== input.id); return null; });
  beforeEach(() => {
    open = [suggestion('s1', { source: 'manager', cardId: null, cardTitle: null, body: 'Karten sind immer auf Deutsch.', words: 'schreib Karten auf Deutsch', author: 'Nino', answer: 'a1' }),
      suggestion('s2', { source: 'manager', cardId: null, cardTitle: null, body: 'Bilder nur als PNG.', words: 'Bilder nur als PNG', answer: 'a2' })];
    teamRuleSuggestions.mockClear(); decideTeam.mockClear();
    vi.stubGlobal('studio', { ruleSuggestions, teamRuleSuggestions, decideTeamRuleSuggestion: decideTeam });
  });

  it('shows the owner whose words a rule rests on, and keeps to one answer in the chat', async () => {
    await draw(<RuleSuggestions projectId="garden" team={team} />);
    expect(teamRuleSuggestions).toHaveBeenCalledWith(team);
    expect(ruleSuggestions).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Das siehst nur du.');
    expect([...host.querySelectorAll('.rule-suggestion-from')].map(item => item.textContent)).toEqual(['Nino im Team-Chat: schreib Karten auf Deutsch', 'Du im Team-Chat: Bilder nur als PNG']);
    await draw(<RuleSuggestions projectId="garden" team={team} answer="a2" />);
    expect(host.querySelectorAll('li')).toHaveLength(1);
    await press(named('Übernehmen'));
    // The rules of a team are all for the result, so there is nothing to ask.
    expect(host.querySelector('fieldset')).toBeNull();
    expect(decideTeam).toHaveBeenCalledExactlyOnceWith({ ...team, id: 's2', accept: true });
    expect(decide).not.toHaveBeenCalled();
    expect(host.querySelector('[role=status]')?.textContent).toContain('Gemerkt.');
  });

  it('keeps the draft and says why when the team server did not take the rule', async () => {
    decideTeam.mockRejectedValueOnce(new Error("Error invoking remote method 'studio': Error: Project rules changed. Reload before saving them."));
    await draw(<RuleSuggestions projectId="garden" team={team} answer="a1" />);
    await press(named('Übernehmen'));
    const said = host.querySelector('[role=alert]')!.textContent!;
    expect(said).not.toMatch(/reload|error/i);
    expect(said.length).toBeGreaterThan(10);
    expect(host.querySelectorAll('li')).toHaveLength(1);
  });

  it('stands with the rules of the team, for the owner alone, and an accepted one appears there', async () => {
    let revision = 3;
    const teamAgentRules = vi.fn(async () => ({ revision, rules: revision > 3 ? [{ body: 'Karten sind immer auf Deutsch.', enabled: true }] : [{ body: 'Preise in Cent.', enabled: true }] }));
    vi.stubGlobal('studio', { teamRuleSuggestions, decideTeamRuleSuggestion: decideTeam, teamAgentRules });
    const rules = (canChange: boolean) => <TeamProjectRules workspaceId="w1" projectId="garden" expectedMemberId="m1" canChange={canChange} refresh={0} onEditing={() => undefined} />;
    await draw(rules(false));
    expect(host.textContent).toContain('Preise in Cent.');
    expect(host.querySelector('.rule-suggestions')).toBeNull();
    await draw(rules(true));
    revision = 4;
    await press(named('Übernehmen', host.querySelector('.rule-suggestions')!));
    expect(host.querySelector('.review-rules-list')!.textContent).toContain('Karten sind immer auf Deutsch.');
  });
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
  open = [suggestion('s1', { body: 'Rule', words: 'words', cardTitle: 'Card' }), suggestion('s2', { source: 'manager', cardId: null, cardTitle: null, body: 'Rule', words: 'words' }),
    suggestion('s3', { source: 'comment', body: 'Rule', words: 'words', cardTitle: 'Card' }), suggestion('s4', { source: 'change', body: 'Rule', words: 'words', cardTitle: 'Card' })];
  const shown = await show(language, { ruleSuggestions, decideRuleSuggestion: decide }, <RuleSuggestions projectId="garden" onOpenCard={() => undefined} />);
  expect(leftInGerman(shown, language, ruleSuggestionText, [])).toEqual([]);
  await press([...shown.querySelectorAll<HTMLElement>('.rule-suggestion-actions button')][1]!);
  expect(leftInGerman(shown, language, ruleSuggestionText, [])).toEqual([]);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s in a team', async language => {
  open = [suggestion('s1', { source: 'manager', cardId: null, cardTitle: null, body: 'Rule', words: 'words', author: 'Nino', answer: 'a1' }), suggestion('s2', { source: 'manager', cardId: null, cardTitle: null, body: 'Rule', words: 'words', answer: 'a1' })];
  const shown = await show(language, { teamRuleSuggestions: async () => open }, <RuleSuggestions projectId="garden" team={{ workspaceId: 'w1', projectId: 'garden', memberId: 'm1' }} />);
  expect(leftInGerman(shown, language, ruleSuggestionText, [])).toEqual([]);
});
