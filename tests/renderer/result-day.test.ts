import { describe, expect, it } from 'vitest';
import { dayEntries, inPeriod, type DayGroup } from '../../src/renderer/result-day';
import type { ResultStage } from '../../src/renderer/result-review';
import type { ResultCard } from '../../src/renderer/use-result-cards';

const at = '2026-03-04T10:00:00.000Z', later = '2026-03-04T12:00:00.000Z', before = '2026-03-04T08:00:00.000Z';
const notes = { new: 'Hats are in the shop.', use: '', checked: '', open: 'Pictures' };
interface Given { session?: object; item?: object; card?: { completedAt: string }; integration?: object; question?: boolean }
const result = (stage: ResultStage, { item, card, integration, session }: Given = {}) => {
  const row = { item: { cardId: 'hats', source: 'local', state: 'finished', agentName: 'Mira', at, ...item } };
  return { row, stage, completedAt: card?.completedAt, facts: { row, card, session, integration, notes: { notes } } } as unknown as ResultCard;
};
const live = ({ item, question }: Given = {}) =>
  ({ item: { cardId: 'music', source: 'local', state: 'running', agentName: 'Mira', at, ...item }, question, live: true }) as unknown as ResultCard['row'];
const group = (card: ResultCard, me?: string) => dayEntries({ all: [card], live: [], byHand: [] }, me)[0]?.group;

describe('where a card belongs', () => {
  it.each<[ResultStage, DayGroup]>([['review', 'needs'], ['queued', 'needs'], ['ready', 'needs'], ['blocked', 'needs'], ['checkFailed', 'needs'], ['failed', 'needs'],
    ['stopped', 'needs'], ['unchanged', 'needs'], ['integrating', 'running'], ['adopted', 'done'], ['closed', 'done'], ['local', 'done'], ['game', 'done'], ['ended', 'done']])(
    '%s: %s', (stage, expected) => expect(group(result(stage))).toBe(expected));

  it('leaves nothing to do on a card that a person finished after the run', () => {
    expect(dayEntries({ all: [result('failed', { card: { completedAt: later } })], live: [], byHand: [] }, undefined)[0]).toMatchObject({ group: 'done', stage: 'closed', at: later });
    expect(group(result('failed', { card: { completedAt: before } }))).toBe('needs');
  });

  it('knows whether a run at its usage limit goes on by itself', () => {
    expect(group(result('stopped', { session: { limitWait: { ask: null } } }))).toBe('running');
    expect(group(result('failed', { session: { limitWait: { ask: 'weekly' } } }))).toBe('needs');
  });

  it('puts a run that does not get on where the person sees it', () => {
    const running = (item: object) => dayEntries({ all: [], live: [live({ item })], byHand: [] }, undefined)[0]?.group;
    expect(running({})).toBe('running');
    expect(running({ stuck: { since: at, text: 'Quiet.' } })).toBe('needs');
  });

  it('counts a card that a person finished without an agent', () => {
    const [entry] = dayEntries({ all: [], live: [], byHand: [{ id: 'sign', title: 'Order the sign', completedAt: later }] }, 'me');
    expect(entry).toEqual({ id: 'sign', title: 'Order the sign', group: 'done', stage: 'closed', at: later, outcome: { sentence: null, points: [], open: [] } });
  });

  it('tells the own agent apart from the one of another member', () => {
    const team = (personId?: string) => result('failed', { item: { source: 'team', personId } });
    expect(group(team('me'), 'me')).toBe('needs');
    expect(group(team('nino'), 'me')).toBe('others');
    // Without a name nobody is told that it is theirs.
    expect(group(team(), 'me')).toBe('others');
  });

  it('does not call a run finished that ended with a question to the team', () => {
    const asks = (stage: ResultStage, personId = 'me', given: Given = {}) => {
      const card = result(stage, { ...given, item: { source: 'team', personId } });
      return { ...card, facts: { ...card.facts, notes: { notes: { ...notes, open: 'Question: Which hats?' } } } } as ResultCard;
    };
    expect(group(asks('ended'), 'me')).toBe('needs');
    expect(group(asks('ended', 'nino'), 'me')).toBe('others');
    expect(dayEntries({ all: [asks('ended')], live: [], byHand: [] }, 'me')[0]).toMatchObject({ stage: 'ended', outcome: { open: [], question: 'Which hats?' } });
    // A person has decided about it since.
    expect(group(asks('adopted'), 'me')).toBe('done');
    expect(group(asks('ended', 'me', { card: { completedAt: later } }), 'me')).toBe('done');
  });

  it('shows no run that the owner cleared up, because its result is unknown', () => {
    expect(group(result('ended', { item: { source: 'team', state: 'update' } }))).toBeUndefined();
    const starting = result('ended', { item: { source: 'team', state: 'update', starting: true } });
    expect(dayEntries({ all: [starting], live: [starting.row], byHand: [] }, undefined).map(entry => entry.group)).toEqual(['running']);
  });

  it('puts a question first, then the newest', () => {
    const cards = [result('review'), result('failed', { item: { cardId: 'rain', at: later } })];
    expect(dayEntries({ all: cards, live: [live({ question: true, item: { at: before } }), live({ item: { cardId: 'night' } })], byHand: [] }, undefined).map(({ id, group }) => [id, group]))
      .toEqual([['music', 'needs'], ['rain', 'needs'], ['night', 'running'], ['hats', 'needs']]);
  });

  it('counts the moment of the adoption, not the end of the run', () => {
    const adopted = (updatedAt: string) => dayEntries({ all: [result('adopted', { integration: { state: 'integrated', updatedAt } })], live: [], byHand: [] }, undefined)[0]!.at;
    expect(adopted(later)).toBe(later);
    expect(adopted(before)).toBe(at);
    // In a team the record of the shared state knows when that was.
    const shared = (teamAdoptedAt?: number) => { const card = result('adopted', { item: { source: 'team' } });
      return dayEntries({ all: [{ ...card, facts: { ...card.facts, teamAdopted: true, teamAdoptedAt } }], live: [], byHand: [] }, undefined)[0]!.at; };
    expect(shared(Date.parse(later))).toBe(later);
    expect(shared(Date.parse(before))).toBe(at);
    expect(shared()).toBe(at);
  });

  it('repeats no success of a run that broke off, only what is missing', () => {
    const [entry] = dayEntries({ all: [result('stopped')], live: [], byHand: [] }, undefined);
    expect(entry!.outcome).toEqual({ sentence: null, points: [], open: ['Pictures'] });
    expect(dayEntries({ all: [result('review')], live: [], byHand: [] }, undefined)[0]!.outcome.sentence).toBe('Hats are in the shop');
  });
});

describe('periods in the time of this device', () => {
  const local = (day: number, hour = 12, minute = 0) => new Date(2026, 2, day, hour, minute);
  const during = (when: Date, now: Date) => (['today', 'yesterday', 'week', 'all'] as const).filter(period => inPeriod(when.toISOString(), period, now));
  // 2 March 2026 is a Monday.
  it.each([
    ['just after midnight', local(4, 0, 0), local(4, 0, 5), ['today', 'week', 'all']],
    ['just before midnight', local(3, 23, 59), local(4, 0, 5), ['yesterday', 'week', 'all']],
    ['on Monday', local(2, 0, 0), local(4), ['week', 'all']],
    ['on Sunday, seen on Monday', local(1), local(2), ['yesterday', 'all']],
    ['on Monday, seen on Sunday', local(2), local(8), ['week', 'all']],
    ['a week ago', local(2), local(9), ['all']],
  ])('%s', (_, when, now, expected) => expect(during(when, now)).toEqual(expected));

  it('begins with the last visit when there is one', () => {
    const since = local(3, 22, 10).getTime();
    expect([local(3, 22, 9), local(3, 23), local(4, 7)].map(when => inPeriod(when.toISOString(), 'away', local(4, 8), since))).toEqual([false, true, true]);
    expect(inPeriod(local(4, 7).toISOString(), 'away', local(4, 8))).toBe(false);
  });
});
