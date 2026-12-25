import { describe, expect, it } from 'vitest';
import { decisionPost, readDecisionPost, teamDecisions, withdrawalPost, type DecisionMessage } from '../../src/shared/team-decision';

const card = { id: '1a2b3c4d-0000-4000-8000-000000000001', title: 'Laden bauen' };
const base = { what: 'Im Laden zahlt man nur mit Coins.', why: '', replaces: [], cards: [] };
let count = 0;
const message = (body: string, authorId = 'mara'): DecisionMessage => ({ id: `${String(++count).padStart(8, '0')}-0000-4000-8000-000000000000`, authorId, authorName: authorId === 'mara' ? 'Mara' : 'Nino', body, createdAt: `2026-12-25T10:00:${String(count).padStart(2, '0')}.000Z` });
const everyone = () => true;

describe('the message', () => {
  it('reads as plain text and says who had written it, why and instead of what', () => {
    const body = decisionPost({ ...base, why: 'Kinder sollen\nkein Geld ausgeben.', said: { by: 'Nino', words: 'nehmt nur Coins' }, replaces: [{ id: 'abcdef12-0000-4000-8000-000000000000', what: 'Robux.' }], cards: [card] });
    expect(body).toBe('Entschieden: Im Laden zahlt man nur mit Coins.\nGrund: Kinder sollen kein Geld ausgeben.\nIm Chat von Nino: „nehmt nur Coins“\nStatt (abcdef12): Robux.\n\n#1a2b3c4d Laden bauen');
    expect(readDecisionPost(body)).toEqual({ kind: 'decided', what: base.what, why: 'Kinder sollen kein Geld ausgeben.', said: { by: 'Nino', words: 'nehmt nur Coins' }, replaces: [{ id: 'abcdef12', what: 'Robux.' }], cards: [{ id: '1a2b3c4d', title: 'Laden bauen' }] });
  });

  it('stays readable at its longest', () => {
    const long = 'x'.repeat(3_000), body = decisionPost({ what: long, why: long, said: { by: long, words: long }, replaces: [1, 2, 3, 4].map(n => ({ id: `${n}`.repeat(8), what: long })), cards: Array.from({ length: 6 }, (_, n) => ({ id: `${n}`.repeat(8), title: long })) });
    expect(body.length).toBeLessThan(2_000);
    expect(readDecisionPost(body)).toMatchObject({ kind: 'decided', replaces: [{ id: '11111111' }, { id: '22222222' }, { id: '33333333' }], cards: { length: 6 } });
  });

  it('is nothing else that somebody writes', () => {
    for (const body of ['Entschieden: ', 'Entschieden ist noch nichts.', 'Wir haben entschieden: Coins.', 'Entschieden: Coins.\nAber lasst uns noch reden.', 'Gilt nicht mehr: Coins.', '']) expect(readDecisionPost(body)).toBeNull();
    expect(readDecisionPost(withdrawalPost({ id: 'abcdef12-0000-4000-8000-000000000000', what: 'Coins.' }))).toEqual({ kind: 'withdrawn', old: { id: 'abcdef12', what: 'Coins.' } });
  });
});

describe('what the team decided', () => {
  it('names the person and the time, the newest first', () => {
    const first = message(decisionPost(base)), second = message(decisionPost({ ...base, what: 'Der Teich ist rund.' }), 'nino');
    expect(teamDecisions([first, message('Hallo'), second], everyone)).toMatchObject({ replaced: [], current: [{ id: second.id, what: 'Der Teich ist rund.', by: 'Nino', byId: 'nino', at: second.createdAt }, { id: first.id, by: 'Mara' }] });
  });

  it('lets a newer one take the place and the cards of an old one', () => {
    const old = message(decisionPost({ ...base, what: 'Robux.', cards: [card] })), next = message(decisionPost({ ...base, replaces: [{ id: old.id, what: 'Robux.' }] }), 'nino');
    expect(teamDecisions([old, next], everyone)).toMatchObject({ current: [{ id: next.id, cards: [{ id: '1a2b3c4d' }] }], replaced: [{ id: old.id, replaced: { by: 'Nino', at: next.createdAt, now: { id: next.id, what: base.what } } }] });
    // A second one that still names the old one stands beside the first.
    const late = message(decisionPost({ ...base, what: 'Sterne.', replaces: [{ id: old.id, what: 'Robux.' }] }));
    expect(teamDecisions([old, next, late], everyone).current.map(item => item.what)).toEqual(['Sterne.', base.what]);
  });

  it('can be taken back and decided again', () => {
    const old = message(decisionPost(base)), gone = message(withdrawalPost({ id: old.id, what: base.what }), 'nino');
    expect(teamDecisions([old, gone], everyone)).toMatchObject({ current: [], replaced: [{ id: old.id, replaced: { by: 'Nino' } }] });
    expect(teamDecisions([old, gone], everyone).replaced[0]!.replaced).not.toHaveProperty('now');
    expect(teamDecisions([old, gone, message(decisionPost(base))], everyone)).toMatchObject({ current: [{ what: base.what }], replaced: [] });
  });

  it('comes only from people who may decide for the team', () => {
    const old = message(decisionPost(base)), counts = ({ authorId }: DecisionMessage) => authorId === 'mara';
    expect(teamDecisions([old, message(decisionPost({ ...base, what: 'Robux.', replaces: [{ id: old.id, what: base.what }] }), 'nino'), message(withdrawalPost({ id: old.id, what: base.what }), 'nino')], counts))
      .toMatchObject({ current: [{ id: old.id }], replaced: [] });
  });
});
