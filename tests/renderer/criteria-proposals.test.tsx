// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { CriteriaProposals } from '../../src/renderer/components/CriteriaProposals';
import { criteriaProposalText } from '../../src/renderer/components/criteria-proposals-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { CriteriaOverview, CriteriaProposal } from '../../src/shared/criteria-proposals';
import type { CardCriterion } from '../../src/shared/card-acceptance';
import type { AgentPreset, Card } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

const agents: AgentPreset[] = [{ id: 'agent', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }];
const recipient = { key: 'key-1', name: 'Nora', kind: 'codex', model: null, effort: null };
const proposal = (cardId: string, title: string, points: string[], more: Partial<CriteriaProposal> = {}): CriteriaProposal => ({ cardId, title, points, missing: '', outdated: false, createdAt: '2028-01-01T10:00:00.000Z', ...more });
const open = [{ id: 'bread', title: 'Brot backen' }, { id: 'oven', title: 'Ofen anzeigen' }];

async function shown(first: Partial<CriteriaOverview>, { answer = {}, language = 'de' as LanguagePreference, cardIds, askedAbove, more = {} }: { answer?: object; language?: LanguagePreference; cardIds?: string[]; askedAbove?: string[]; more?: object } = {}) {
  let current: CriteriaOverview = { open, proposals: [], asking: false, ...first };
  const api = {
    workflowAgentSettings: vi.fn(async () => ({ agentId: 'agent', model: null, effort: null, recipient, codexStatus: 'found', claudeStatus: 'found' })), codexModels: vi.fn(async () => []),
    criteriaOverview: vi.fn(async () => current),
    proposeCriteria: vi.fn(async () => { current = { ...current, ...answer }; return { withheld: [], ...current }; }),
    acceptCriteria: vi.fn(async () => { current = { open: [], proposals: [], asking: false }; }),
    dismissCriteria: vi.fn(async () => { current = { ...current, proposals: [] }; }), ...more,
  };
  const taken = vi.fn(), opened = vi.fn();
  const host = await show(language, api, <CriteriaProposals projectId="project" agents={agents} cardIds={cardIds} askedAbove={askedAbove} onTaken={taken} onOpenCard={opened} />);
  return { host, api, taken, opened, set: (next: Partial<CriteriaOverview>) => { current = { ...current, ...next }; } };
}
const fields = (host: HTMLElement) => [...host.querySelectorAll('textarea')];
const write = (field: HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

describe('criteria an agent proposes', () => {
  it('says how many cards leave it open and asks the agent it names', async () => {
    const { host, api } = await shown({}, { answer: { proposals: [proposal('bread', 'Brot backen', ['Brot ist da.', 'Kruste ist braun.']), proposal('oven', 'Ofen anzeigen', ['Anzeige geht.'])] } });
    expect(host.textContent).toContain('2 Karten sagen noch nicht, wann sie fertig sind.');
    expect(host.textContent).toContain('Nora');
    await press(host, '.criteria-proposals-ask');
    expect(api.proposeCriteria).toHaveBeenCalledWith({ projectId: 'project', recipientKey: 'key-1', language: 'de' });
    expect([...host.querySelectorAll('summary')].map(item => item.textContent)).toEqual(['Brot backen2 Kriterien', 'Ofen anzeigen1 Kriterium']);
  });

  it('takes what the person ticked and reworded', async () => {
    const { host, api, taken } = await shown({ proposals: [proposal('bread', 'Brot backen', ['Brot ist da.', 'Kruste ist braun.']), proposal('oven', 'Ofen anzeigen', ['Anzeige geht.'])] });
    await act(async () => { host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click(); });
    await write(fields(host)[0]!, 'Ein Brot liegt bereit.');
    await press(host, '.primary-button');
    expect(api.acceptCriteria).toHaveBeenCalledWith({ projectId: 'project', cards: [{ cardId: 'bread', points: ['Ein Brot liegt bereit.'] }, { cardId: 'oven', points: ['Anzeige geht.'] }] });
    expect(taken).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="status"]')!.textContent).toBe('2 Kriterien übernommen.');
  });

  it('leaves a card out whose points are all unticked, and offers nothing without a point', async () => {
    const { host, api } = await shown({ proposals: [proposal('bread', 'Brot backen', ['Brot ist da.']), proposal('oven', 'Ofen anzeigen', ['Anzeige geht.'])] });
    const [first, second] = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => { first!.click(); second!.click(); });
    expect(host.querySelector<HTMLButtonElement>('.primary-button')!.disabled).toBe(true);
    await act(async () => { second!.click(); });
    await press(host, '.primary-button');
    expect(api.acceptCriteria).toHaveBeenCalledWith({ projectId: 'project', cards: [{ cardId: 'oven', points: ['Anzeige geht.'] }] });
  });

  it('shows the open question of a card and leads there', async () => {
    const { host, opened } = await shown({ proposals: [proposal('bread', 'Brot backen', [], { missing: 'Welches Brot?' })] });
    expect(host.textContent).toContain('Welches Brot?');
    expect(host.querySelector('.primary-button')).toBeNull();
    await act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent === 'Karte öffnen')!.click(); });
    expect(opened).toHaveBeenCalledWith('bread');
  });

  it('takes the answer to its question right here', async () => {
    const question = { id: 'q1', text: 'Welches Brot?', options: ['Roggen', 'Weizen'] }, asked = [proposal('bread', 'Brot backen', [], { missing: 'Welches Brot?', question })];
    const cardQuestions = vi.fn(async (_call: object) => ({}));
    const { host, set, taken } = await shown({ proposals: asked }, { more: { cardQuestions } }), click = (name: string) => act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === name)!.click());
    expect([...host.querySelectorAll('button')].some(item => item.textContent === 'Karte öffnen')).toBe(false);
    cardQuestions.mockImplementationOnce(async () => { throw new Error('Diese Frage gibt es an der Karte nicht mehr.'); });
    await click('Roggen');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Diese Frage gibt es an der Karte nicht mehr.');
    set({ proposals: [{ ...asked[0]!, question: { ...question, answer: 'Roggen', answeredAt: '2028-01-01T10:00:00.000Z' } }] });
    await click('Roggen');
    expect(cardQuestions).toHaveBeenLastCalledWith({ action: 'answer', projectId: 'project', cardId: 'bread', id: 'q1', answer: 'Roggen' });
    expect(host.querySelector('summary')!.textContent).toBe('Brot backenBeantwortet');
    expect(taken).toHaveBeenCalledOnce();
  });

  it('leaves out a question that stands above it already', async () => {
    const asked = proposal('bread', 'Brot backen', [], { missing: 'Welches Brot?', question: { id: 'q1', text: 'Welches Brot?', options: ['Roggen', 'Weizen'] } });
    const { host } = await shown({ proposals: [asked, proposal('oven', 'Ofen anzeigen', ['Anzeige geht.'])] }, { askedAbove: ['bread'] });
    expect([...host.querySelectorAll('summary')].map(item => item.textContent)).toEqual(['Ofen anzeigen1 Kriterium']);
    await clearShown();
    expect((await shown({ proposals: [asked] }, { askedAbove: ['bread'] })).host.querySelector('h3')).toBeNull();
  });

  it('keeps the proposal when it cannot be saved, and says why', async () => {
    const { host, taken } = await shown({ proposals: [proposal('bread', 'Brot backen', ['Brot ist da.'])] }, { more: { acceptCriteria: vi.fn(async () => { throw new Error('This proposal is no longer open.'); }) } });
    await press(host, '.primary-button');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('Dieser Vorschlag ist nicht mehr offen. Lade ihn neu.');
    expect(fields(host)).toHaveLength(1);
    expect(taken).not.toHaveBeenCalled();
  });

  it('waits for a question that was asked before and shows its answer', async () => {
    const { host, set } = await shown({ asking: true });
    expect(host.querySelector('.criteria-proposals-ask')).toBeNull();
    expect(host.textContent).toContain('Die Karten werden gelesen');
    set({ asking: false, proposals: [proposal('bread', 'Brot backen', ['Brot ist da.'])] });
    await vi.waitFor(() => expect(fields(host).map(field => field.value)).toEqual(['Brot ist da.']));
  });

  it('names the cards whose text stayed on this computer and marks a changed card', async () => {
    const { host } = await shown({ proposals: [proposal('oven', 'Ofen anzeigen', ['Geht.'], { outdated: true })] }, { answer: { withheld: [{ id: 'bread', title: 'Brot backen' }] } });
    expect(host.textContent).toContain('Die Karte wurde seitdem geändert.');
    await press(host, '.criteria-proposals-ask');
    expect(host.textContent).toContain('„Brot backen“ wurde nicht gelesen, weil der Text nach Zugangsdaten aussieht.');
  });

  it('is not there when every card has criteria', async () => {
    const { host } = await shown({ open: [] });
    expect(host.textContent).toBe('');
  });

  it('never submits the form around it', async () => {
    const { host } = await shown({ proposals: [proposal('bread', 'Brot backen', ['Brot ist da.'])] });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    fields(host)[0]!.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect([...host.querySelectorAll('button')].every(item => item.type === 'button')).toBe(true);
  });

  it('shows taken criteria on the card at once, and no proposal beside existing ones or on an archived card', async () => {
    const card = { id: 'bread', projectId: 'project', title: 'Brot backen', archivedAt: null } as Card;
    let criteria: CardCriterion[] = [], overview: CriteriaOverview = { open: open.slice(0, 1), proposals: [proposal('bread', 'Brot backen', ['Brot ist da.'])], asking: false };
    const api = { workflowAgentSettings: async () => ({ agentId: null, model: null, effort: null, recipient: null }), codexModels: async () => [], cardQaReports: async () => [], listReviewComments: async () => [],
      cardCriteria: async () => criteria, criteriaOverview: vi.fn(async () => overview),
      acceptCriteria: async () => { overview = { open: [], proposals: [], asking: false }; criteria = [{ id: 'one', cardId: 'bread', text: 'Brot ist da.', position: 1, createdAt: '', updatedAt: '', evidence: [] }]; } };
    const host = await show('de', api, <CardAcceptancePanel card={card} agents={agents} onOpenEvidence={() => {}} />);
    expect(api.criteriaOverview).toHaveBeenCalledWith({ projectId: 'project', cardIds: ['bread'] });
    await press(host, '.primary-button');
    await vi.waitFor(() => expect(host.querySelector('.card-acceptance-list')!.textContent).toContain('Brot ist da.'));
    expect(host.querySelector('.criteria-proposals')).toBeNull();
    await clearShown();
    criteria = []; api.criteriaOverview.mockClear();
    await show('de', api, <CardAcceptancePanel card={{ ...card, archivedAt: '2028-01-01T10:00:00.000Z' }} agents={agents} onOpenEvidence={() => {}} />);
    expect(api.criteriaOverview).not.toHaveBeenCalled();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
    for (const cardIds of [undefined, ['bread']]) {
      const { host } = await shown({ open: cardIds ? open.slice(0, 1) : open, proposals: [proposal('bread', 'Brot backen', ['Brot ist da.'], { outdated: true })] }, { language, cardIds, answer: { withheld: open } });
      await press(host, '.criteria-proposals-ask');
      expect(leftInGerman(host, language, criteriaProposalText, ['Brot', 'Ofen'])).toEqual([]);
      await clearShown();
    }
  });
});
