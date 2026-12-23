import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkedChangeCommand, checkedChangeList, checkedChangeResult, type TeamCardChangeCommand, type TeamCardChangeDecision } from '../../src/shared/team-card-change';

const scope = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
const cardId = randomUUID();
const proposal = (change: object, extra: object = {}) => ({ ...scope, action: 'submit', replyId: null, change: { cardId, ...change },
  reason: 'Der Preis fehlt noch', expectedRevision: 3, mutationId: randomUUID(), ...extra });

describe('a change to a shared card on its way to the team server', () => {
  it.each([
    { text: 'Der Preis steht am Automaten.' },
    { text: 'Der Preis steht am Automaten.', old: 'Preis offen' },
    { text: '', old: 'Preis offen' },
    { title: 'Cola-Maschine mit Preis' },
    { title: 'Cola-Maschine mit Preis', text: 'Zwei Zeilen\nmit Umbruch' },
    { mark: 'info' }, { mark: 'task' },
    { plan: { columnId: randomUUID(), due: '2026-12-30', priority: 'high' } },
    { plan: { due: null } },
  ])('takes %o', change => {
    const input = proposal(change);
    expect(checkedChangeCommand(input)).toEqual(input);
  });

  it.each([
    [{}, 'nothing to change'],
    [{ text: '' }, 'an empty addition'],
    [{ text: '   ' }, 'only spaces'],
    [{ old: 'Preis offen' }, 'a passage without its new wording'],
    [{ text: 'a', old: ' ' }, 'an empty passage'],
    [{ title: ' ' }, 'an empty title'],
    [{ title: 'a'.repeat(161) }, 'a title that is too long'],
    [{ title: 'zwei\nZeilen' }, 'a title of two lines'],
    [{ text: 'a'.repeat(8_001) }, 'a text that is too long'],
    [{ text: 'a\u0000b' }, 'control characters'],
    [{ mark: 'other' }, 'an unknown mark'],
    [{ mark: 'info', title: 'Neu' }, 'a mark together with a title'],
    [{ plan: {} }, 'an empty plan'],
    [{ plan: { due: '2026-02-31' } }, 'a day that does not exist'],
    [{ plan: { priority: 'sofort' } }, 'an unknown priority'],
    [{ plan: { columnId: 'Fertig' } }, 'a column by name'],
    [{ plan: { due: null }, text: 'Neu' }, 'a plan together with new wording'],
    [{ plan: { due: null, agentId: 'x' } }, 'an unknown field in the plan'],
    [{ text: 'Neu', columnId: 'x' }, 'an unknown field'],
  ])('refuses %o, %s', (change, _reason) => {
    expect(() => checkedChangeCommand(proposal(change))).toThrow('Invalid team card change.');
  });

  it('refuses commands with a wrong shape', () => {
    const good = proposal({ mark: 'info' });
    for (const bad of [null, [], {}, { ...good, action: 'delete' }, { ...good, extra: 1 }, { ...good, reason: '' }, { ...good, reason: 'x'.repeat(501) },
      { ...good, expectedRevision: -1 }, { ...good, mutationId: 'x' }, { ...good, replyId: 'x' }, { ...good, projectId: 'x' },
      // Applying names what the person saw about an automatic start.
      { ...good, action: 'apply' }, { ...scope, action: 'accept', requestId: randomUUID(), expectedRevision: 1, mutationId: randomUUID() },
      { ...scope, action: 'reject', requestId: randomUUID(), mutationId: randomUUID(), reason: ' ' }])
      expect(() => checkedChangeCommand(bad), JSON.stringify(bad)).toThrow('Invalid team card change.');
  });

  it('takes the other commands', () => {
    const requestId = randomUUID(), mutationId = randomUUID();
    const commands: TeamCardChangeCommand[] = [{ ...scope, action: 'list' },
      { ...(proposal({ mark: 'info' }) as Extract<TeamCardChangeCommand, { action: 'submit' }>), action: 'apply', expectedAutoStart: false },
      { ...scope, action: 'accept', requestId, mutationId, expectedRevision: 4, expectedAutoStart: true },
      { ...scope, action: 'reject', requestId, mutationId, reason: 'Der Preis steht schon da' }];
    for (const command of commands) expect(checkedChangeCommand(command)).toEqual(command);
  });
});

describe('the answer of a team server', () => {
  const item = { id: randomUUID(), cardId, cardTitle: 'Cola-Maschine', authorId: scope.expectedMemberId, authorName: 'Kim', replyId: null,
    change: { cardId, mark: 'info' }, reason: 'Nur zur Info', status: 'pending', createdAt: '2026-12-23T09:00:00.000Z',
    decidedAt: null, decidedByName: null, decisionReason: null };
  const list = { ...scope, items: [item], truncated: false, mayPropose: true, mayDecide: false, mayRead: false };

  it('keeps a list and hides nothing by itself', () => {
    expect(checkedChangeList(list, scope)).toEqual(list);
    const withheld = { ...item, change: null };
    expect(checkedChangeList({ ...list, items: [withheld] }, scope).items[0]!.change).toBeNull();
  });

  it('refuses a list of another project, member or shape', () => {
    for (const bad of [null, { ...list, projectId: randomUUID() }, { ...list, expectedMemberId: randomUUID() }, { ...list, items: [{ ...item, status: 'open' }] },
      { ...list, items: [{ ...item, change: { cardId: randomUUID(), mark: 'info' } }] }, { ...list, items: [{ ...item, change: { cardId, mark: 'x' } }] },
      { ...list, items: [{ ...item, extra: 1 }] }, { ...list, items: Array(201).fill(item) }, { ...list, mayDecide: 'yes' }])
      expect(() => checkedChangeList(bad, scope), JSON.stringify(bad)?.slice(0, 200)).toThrow('Invalid team card change.');
  });

  it('checks a result against the command it answers', () => {
    const command = checkedChangeCommand({ ...scope, action: 'accept', requestId: item.id, mutationId: randomUUID(), expectedRevision: 4, expectedAutoStart: false }) as TeamCardChangeDecision;
    const result = { item: { ...item, status: 'accepted', decidedAt: item.createdAt, decidedByName: 'Alex', decisionReason: null }, revision: 5, repeated: false, agentLaunch: null };
    expect(checkedChangeResult(result, command)).toEqual(result);
    for (const bad of [{ ...result, item: { ...result.item, id: randomUUID() } }, { ...result, item: { ...result.item, status: 'rejected' } },
      { ...result, revision: null }, { ...result, agentLaunch: { state: 'started' } }, { ...result, repeated: 'no' }])
      expect(() => checkedChangeResult(bad, command), JSON.stringify(bad)).toThrow('Invalid team card change.');
    const submit = checkedChangeCommand(proposal({ mark: 'info' })) as TeamCardChangeDecision;
    expect(checkedChangeResult({ item, revision: null, repeated: false, agentLaunch: null }, submit).item.status).toBe('pending');
    expect(() => checkedChangeResult({ item: { ...item, cardId: randomUUID(), change: null }, revision: null, repeated: false, agentLaunch: null }, submit)).toThrow();
  });
});
