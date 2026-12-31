import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { PrivateAnswer, runPrivateChat } from '../../src/main/cloud-private-chat';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from '../../src/main/team-remote-client';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';
import type { TeamCardBriefRequest } from '../../src/shared/team-card-brief';

const reply = (answer: string, more: Partial<PrivateAnswer> = {}): PrivateAnswer =>
  ({ answer, basis: 'project', citedCards: [], organizeGoal: '', openCards: [], ...more });
const listed = (prompt: string) => (JSON.parse(/^Board: (.*)$/mu.exec(prompt)![1]!) as { cards: { id: string; title: string; column: string }[] }).cards;
const number = (prompt: string, title: string, column?: string) =>
  listed(prompt).find(card => card.title === title && (!column || card.column === column))!.id;
/** What the agent can read, by the title of the card. */
const opened = (prompt: string) => {
  const rows = JSON.parse(/^Opened: (.*)$/mu.exec(prompt)?.[1] ?? '[]') as { card: string; state: string; description?: string }[];
  const titles = new Map(listed(prompt).map(card => [card.id, card.title]));
  return rows.map(({ card, ...row }) => ({ title: titles.get(card), ...row }));
};

const cards: [title: string, column: number, description: string][] = [
  ['Inventar', 0, 'Das Inventar hat 24 Plätze. Gleiche Dinge stapeln sich bis 10.'],
  ['Inventar', 1, 'Plätze lassen sich per Ziehen tauschen.'],
  ['Getränkeautomat', 1, 'Eine Limo kostet 3 Münzen.'],
  ['Türen klemmen', 2, 'Die hintere Tür öffnet erst nach zwei Sekunden.'],
  ['Musik', 0, ''],
];

function fixture({ reads = true, extra = [] as typeof cards } = {}) {
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() };
  const { workspaceId, memberId, projectId } = scope;
  const agentId = store.agents().find(agent => agent.kind === 'codex')!.id;
  const origin = 'https://synthetic.example';
  const secret: TeamConnectionSecret = { workspaceId, memberId, role: 'developer', displayName: 'Synthetic member',
    coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
  const project = { id: projectId, name: 'Synthetic work', archived: false, canEditDraft: true, canManageTask: false,
    canStartAgent: reads, canShareResult: false, canAcceptPlan: false, canProposePlan: true };
  const workspace = { member: { workspaceId, id: memberId, role: 'developer', revokedAt: null, displayName: secret.displayName }, projects: [project] };
  const columns = ['Ideen', 'To Do', 'Fertig'].map(name => ({ id: randomUUID(), name }));
  const texts = new Map<string, string>();
  const board = { projectPauseState: 'active', truncated: false, columns, cards: [...cards, ...extra].map(([title, column, description]) => {
    const id = randomUUID();
    texts.set(id, description);
    return { id, title, columnId: columns[column]!.id, revision: 4, priority: 'none', planningArea: null, plannedDueDate: null, nextStep: 'Confidential draft' };
  }) };
  /** Stands in for the team service. It checks the right and the version like the real one. */
  const cardBrief = vi.fn(async (input: TeamCardBriefRequest): Promise<{ description: string | null } | null> => {
    if (!workspace.projects[0]?.canStartAgent) throw new TeamRemoteAccessDeniedError(403);
    if (board.cards.find(card => card.id === input.cardId)?.revision !== input.expectedRevision) throw Error('Team data changed. Reload before retrying.');
    return { description: texts.get(input.cardId)! };
  });
  const remote = { workspace: vi.fn(async () => structuredClone(workspace)), board: vi.fn(async () => structuredClone(board)), cardBrief };
  const run = vi.fn<typeof runPrivateChat>();
  const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient,
    origin, undefined, 'win32', undefined, run);
  onTestFinished(() => { service.dispose(); store.close(); });
  let ticket = '';
  const open = async () => {
    ticket = (await service.cloudPrivateChat({ ...scope, action: 'open' }))!.ticket;
    const view = (await service.cloudPrivateChat({ ...scope, action: 'select', agentId, ticket }))!;
    ticket = view.ticket;
    return view;
  };
  const ask = async (question: string, answers: (PrivateAnswer | ((prompt: string) => PrivateAnswer | Promise<PrivateAnswer>))[], cardId?: string) => {
    if (!ticket) await open();
    const from = run.mock.calls.length;
    for (const answer of answers) run.mockImplementationOnce(async (_agent, _signal, prompt) => typeof answer === 'function' ? answer(prompt) : answer);
    const view = (await service.cloudPrivateChat({ ...scope, action: 'ask', ticket, agentId, question, confirmed: true, ...(cardId && { cardId }) }))!;
    ticket = view.ticket;
    return { view, prompts: run.mock.calls.slice(from).map(call => call[2]) };
  };
  const card = (title: string, nth = 0) => board.cards.filter(item => item.title === title)[nth]!;
  const read = () => cardBrief.mock.calls.map(([input]) => board.cards.find(item => item.id === input.cardId)!.title);
  const check = () => service.cloudPrivateChat({ ...scope, action: 'check', ticket });
  const stop = () => service.cloudPrivateChat({ ...scope, action: 'stop', ticket });
  const switchOff = () => { store.saveAgent({ ...store.agent(agentId), enabled: false }); };
  return { stop, switchOff, scope, workspace, project, board, texts, remote, run, open, ask, card, read, check };
}

it('answers from the descriptions of the cards that fit and links the right one of two with the same title', async () => {
  const f = fixture();
  const { view, prompts } = await f.ask('Wie viele Plätze hat unser Inventar?', [prompt =>
    reply('Es hat 24 Plätze.', { citedCards: [number(prompt, 'Inventar', 'Ideen')] })]);
  expect(prompts).toHaveLength(1);
  expect(opened(prompts[0]!)).toEqual(expect.arrayContaining([
    { title: 'Inventar', state: 'complete', description: 'Das Inventar hat 24 Plätze. Gleiche Dinge stapeln sich bis 10.' },
    { title: 'Inventar', state: 'complete', description: 'Plätze lassen sich per Ziehen tauschen.' }]));
  expect(view.finding).toMatchObject({ basis: 'project', cards: [{ id: f.card('Inventar').id, column: 'Ideen' }], opened: 2 });
  expect(view.descriptions).toBe('included');
  // Only the version on the board, as this person. Nothing of the question leaves with the request.
  const { workspaceId, projectId, memberId } = f.scope;
  const requests = [0, 1].map(nth => ({ workspaceId, projectId, expectedMemberId: memberId, cardId: f.card('Inventar', nth).id, expectedRevision: 4 }));
  expect(f.remote.cardBrief).toHaveBeenCalledTimes(2);
  expect(f.remote.cardBrief.mock.calls.map(([input]) => input)).toEqual(expect.arrayContaining(requests));
  expect(prompts[0]).not.toMatch(/Limo|hintere Tür|Confidential draft|Synthetic member/);
  expect(prompts[0]).not.toContain(f.card('Inventar').id);
});

it('never asks for a description that this person may not open', async () => {
  const f = fixture({ reads: false });
  const { view, prompts } = await f.ask('Wie viele Plätze hat unser Inventar?', [prompt =>
    reply('Dazu steht im Board nichts.', { basis: 'missing', citedCards: [number(prompt, 'Inventar')], openCards: [number(prompt, 'Musik')] })]);
  expect(f.remote.cardBrief).not.toHaveBeenCalled();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('this person may not open descriptions in this project');
  expect(prompts[0]).not.toMatch(/^Opened:/mu);
  expect(view.descriptions).toBe('right');
  expect(view.finding).not.toHaveProperty('opened');
});

it('lets the agent open further cards once, only from the list and at most five', async () => {
  const f = fixture({ extra: Array.from({ length: 8 }, (_, index) => ['Notiz ' + index, 0, 'Inhalt der Notiz ' + index]) });
  const { view, prompts } = await f.ask('Was kostet in unserem Projekt eine Limo?', [
    prompt => reply('Dafür brauche ich mehr.', { basis: 'missing',
      openCards: ['C999', number(prompt, 'Getränkeautomat'), number(prompt, 'Getränkeautomat'), ...[0, 1, 2, 3, 4, 5].map(index => number(prompt, 'Notiz ' + index))] }),
    prompt => reply('3 Münzen.', { citedCards: [number(prompt, 'Getränkeautomat')], openCards: [number(prompt, 'Musik')] })]);
  expect(prompts).toHaveLength(2);
  expect(f.read()).toEqual(['Getränkeautomat', 'Notiz 0', 'Notiz 1', 'Notiz 2', 'Notiz 3']);
  expect(opened(prompts[1]!)).toContainEqual({ title: 'Getränkeautomat', state: 'complete', description: 'Eine Limo kostet 3 Münzen.' });
  expect(prompts[0]).toContain('into openCards');
  expect(prompts[1]).toContain('Leave openCards empty');
  expect(view).toMatchObject({ answer: '3 Münzen.', attempts: 1, finding: { basis: 'project', cards: [{ title: 'Getränkeautomat' }], opened: 5 } });
});

it('opens the chosen card and, for a follow-up, the card behind the last answer', async () => {
  const f = fixture();
  await f.ask('Fass das zusammen', [prompt => reply('Die Tür öffnet spät.', { citedCards: [number(prompt, 'Türen klemmen')] })], f.card('Türen klemmen').id);
  expect(f.read()).toEqual(['Türen klemmen']);
  await f.ask('Wo bekommt man in unserem Projekt eine Limo?', [prompt => reply('Dort drüben.', { citedCards: [number(prompt, 'Getränkeautomat')] })]);
  f.remote.cardBrief.mockClear();
  const { prompts } = await f.ask('Und was kostet das?', [prompt => reply('3 Münzen.', { citedCards: [number(prompt, 'Getränkeautomat')] })]);
  expect(f.read()).toContain('Getränkeautomat');
  expect(opened(prompts[0]!)).toContainEqual({ title: 'Getränkeautomat', state: 'complete', description: 'Eine Limo kostet 3 Münzen.' });
});

it('opens nothing for a greeting or general knowledge', async () => {
  const f = fixture();
  await f.ask('Hallo!', [reply('Hallo!', { basis: 'talk' })]);
  const { prompts } = await f.ask('Was ist ein Inventar allgemein?', [reply('Eine Liste von Dingen.', { basis: 'general' })]);
  expect(f.remote.cardBrief).not.toHaveBeenCalled();
  expect(prompts[0]).not.toMatch(/24 Plätze|^Opened:/mu);
});

it.each(['does not know the request', 'refuses it although access is confirmed'])('works on with titles when the service %s', async reason => {
  const f = fixture();
  f.remote.cardBrief.mockImplementation(async () => {
    if (reason === 'does not know the request') return null;
    throw new TeamRemoteAccessDeniedError(403);
  });
  const { view, prompts } = await f.ask('Wie viele Plätze hat unser Inventar?', [prompt =>
    reply('Das steht nur in der Beschreibung.', { basis: 'missing', citedCards: [number(prompt, 'Inventar')], openCards: [number(prompt, 'Musik')] })]);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('this team service does not hand them over');
  expect(view.descriptions).toBe('service');
  expect(view.finding).not.toHaveProperty('opened');
  const calls = f.remote.cardBrief.mock.calls.length;
  await f.ask('Und bei der Musik im Projekt?', [reply('Dazu fehlt der Text.', { basis: 'missing' })]);
  expect(f.remote.cardBrief).toHaveBeenCalledTimes(calls);
});

it('claims no read description once the service stops handing them over during a question', async () => {
  const f = fixture();
  const { view, prompts } = await f.ask('Wie viele Plätze hat unser Inventar?', [prompt => {
    f.remote.cardBrief.mockResolvedValue(null);
    return reply('Moment.', { basis: 'missing', openCards: [number(prompt, 'Musik')] });
  }, reply('Das steht nur in der Beschreibung.', { basis: 'missing' })]);
  expect(prompts[1]).not.toMatch(/^Opened:/mu);
  expect(view).toMatchObject({ descriptions: 'service', attempts: 1 });
  expect(view.finding).not.toHaveProperty('opened');
});

it('sends nothing and ends the conversation when the right is withdrawn while a description is read', async () => {
  const f = fixture();
  await f.open();
  f.remote.cardBrief.mockImplementation(async () => { f.project.canStartAgent = false; throw new TeamRemoteAccessDeniedError(403); });
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [])).rejects.toThrow(/DEVICE_MANAGER_(DENIED|CHANGED)/);
  expect(f.run).not.toHaveBeenCalled();
  await expect(f.check()).rejects.toThrow(errors.changed);
});

it('asks no second time once the chosen agent was switched off meanwhile', async () => {
  const f = fixture();
  await expect(f.ask('Was kostet in unserem Projekt eine Limo?', [prompt => {
    f.switchOff();
    return reply('Moment.', { basis: 'missing', openCards: [number(prompt, 'Getränkeautomat')] });
  }])).rejects.toThrow(errors.changed);
  expect(f.run).toHaveBeenCalledOnce();
});

it('pays for no second question once the person stops while a further card is opened', async () => {
  const f = fixture();
  await expect(f.ask('Was kostet in unserem Projekt eine Limo?', [prompt => {
    f.remote.cardBrief.mockImplementationOnce(async () => { await f.stop(); return { description: 'Eine Limo kostet 3 Münzen.' }; });
    return reply('Moment.', { basis: 'missing', openCards: [number(prompt, 'Getränkeautomat')] });
  }])).rejects.toThrow(errors.cancelled);
  await new Promise(resolve => { setTimeout(resolve, 50); });
  expect(f.read()).toEqual(['Getränkeautomat']);
  expect(f.run).toHaveBeenCalledOnce();
});

it('drops an answer made from descriptions when the right is withdrawn before it arrives', async () => {
  const f = fixture();
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [prompt => {
    f.project.canStartAgent = false;
    return reply('Es hat 24 Plätze.', { citedCards: [number(prompt, 'Inventar')] });
  }])).rejects.toThrow(/DEVICE_MANAGER_(DENIED|CHANGED)/);
  await expect(f.check()).rejects.toThrow(errors.changed);
});

it('drops an answer whose opened card was rewritten and keeps one that rests on another card', async () => {
  const f = fixture();
  const rewrite = (title: string, cited: string) => f.ask('Wie viele Plätze hat unser Inventar?', [prompt => {
    f.card(title).revision++;
    return reply('Es hat 24 Plätze.', { citedCards: [number(prompt, cited)] });
  }]);
  await expect(rewrite('Inventar', 'Inventar')).rejects.toThrow(errors.changed);
  expect((await rewrite('Musik', 'Inventar')).view.answer).toBe('Es hat 24 Plätze.');
});

it('does not open a requested card after the identity or profile changed', async () => {
  const f = fixture();
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [prompt => {
    f.switchOff();
    return reply('Moment.', { basis: 'missing', openCards: [number(prompt, 'Musik')] });
  }])).rejects.toThrow(errors.changed);
  expect(f.read()).not.toContain('Musik');
  expect(f.run).toHaveBeenCalledOnce();
});

it('does not send a description to a model if access was withdrawn during a successful read', async () => {
  const f = fixture();
  f.remote.cardBrief.mockImplementation(async () => {
    f.project.canStartAgent = false;
    return { description: 'Previously readable text' };
  });
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [reply('Stale')])).rejects.toThrow(/DEVICE_MANAGER_(DENIED|CHANGED)/);
  expect(f.run).not.toHaveBeenCalled();
});

it('discards a stale claim about the entire board even when it cites no individual card', async () => {
  const f = fixture();
  await expect(f.ask('Wie viele Karten haben wir im Projekt?', [() => {
    f.board.cards.pop();
    return reply('Vorheriger Stand', { citedCards: ['board'] });
  }])).rejects.toThrow(errors.changed);
  expect(f.run).toHaveBeenCalledOnce();
});

it('discards a cited run whose state changed without a change to the text', async () => {
  const f = fixture();
  await expect(f.ask('Was macht das Inventar?', [prompt => {
    Object.assign(f.card('Inventar'), { runningSince: '2026-03-01T10:00:00Z' });
    return reply('Nichts läuft.', { citedCards: [number(prompt, 'Inventar')] });
  }])).rejects.toThrow(errors.changed);
});

it('asks again after a colleague saved a card between the board and its description', async () => {
  const f = fixture();
  await f.open();
  f.remote.cardBrief.mockRejectedValueOnce(Error('Team data changed. Reload before retrying.'));
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [])).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
  await expect(f.check()).resolves.toBeNull();
  f.remote.cardBrief.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  await expect(f.ask('Wie viele Plätze hat unser Inventar?', [])).rejects.toThrow(errors.unavailable);
  await expect(f.check()).resolves.toBeNull();
});

it('withholds whole descriptions containing a secret or a personal path and counts neither as read', async () => {
  const f = fixture({ extra: [['Lager Süd', 0, 'Schlüssel: -----BEGIN ' + 'PRIVATE KEY-----'], ['Lager Nord', 0, 'Liegt unter C:\\Users\\erfunden\\lager.txt'], ['Lager West', 0, 'egal']] });
  f.texts.set(f.card('Lager West').id, '');
  const brief = f.remote.cardBrief.getMockImplementation()!;
  f.remote.cardBrief.mockImplementation(async input => input.cardId === f.card('Musik').id ? { description: null } : brief(input));
  const { view, prompts } = await f.ask('Was steht in unseren Karten zu Lager und Musik?', [reply('Wenig.', { basis: 'missing' })]);
  const rows = opened(prompts[0]!);
  expect(rows).toContainEqual({ title: 'Lager Süd', state: 'withheld' });
  expect(rows).toContainEqual({ title: 'Lager Nord', state: 'withheld' });
  expect(rows).toContainEqual({ title: 'Musik', state: 'withheld' });
  expect(rows).toContainEqual({ title: 'Lager West', state: 'empty' });
  expect(prompts[0]).not.toMatch(/PRIVATE KEY|Liegt unter|erfunden|lager\.txt/);
  expect(view.finding).not.toHaveProperty('opened');
});

it('checks for personal paths beyond the excerpt and still opens a safe description', async () => {
  const filler = 'Weitere Angaben folgen. '.repeat(600);
  const syntheticHome = (base: string) => posix.join('/', base, 'erfunden', 'privat.txt');
  const f = fixture({ extra: [
    ['Versand Nord', 0, 'Abholung am Nordtor. ' + filler + syntheticHome('home')],
    ['Versand Süd', 0, 'Abholung am Südtor. ' + syntheticHome('Users')],
    ['Versand West', 0, 'Siehe docs/versand.md.'],
  ] });
  const { view, prompts } = await f.ask('Was steht in unseren Karten zum Versand?', [prompt =>
    reply('Siehe die Anleitung in Versand West.', { citedCards: [number(prompt, 'Versand West')] })]);
  const rows = opened(prompts[0]!);
  expect(rows).toContainEqual({ title: 'Versand Nord', state: 'withheld' });
  expect(rows).toContainEqual({ title: 'Versand Süd', state: 'withheld' });
  expect(rows).toContainEqual({ title: 'Versand West', state: 'complete', description: 'Siehe docs/versand.md.' });
  expect(prompts[0]).not.toMatch(/Abholung|erfunden|privat\.txt/);
  expect(view.finding).toMatchObject({ opened: 1 });
});

it('supplies the asked passage of a long description within one limit', async () => {
  const filler = 'Dieser Satz beschreibt nur die Umgebung. '.repeat(500);
  const f = fixture({ extra: Array.from({ length: 5 }, (_, index) => ['Fischmarkt ' + index, 0, `${filler}Der Hering kostet ${index + 40} Münzen. ${filler}`]) });
  const { prompts } = await f.ask('Was kostet der Hering auf unserem Fischmarkt?', [reply('Es gibt mehrere Preise.', { basis: 'missing' })]);
  const rows = opened(prompts[0]!);
  expect(rows).toHaveLength(5);
  for (const [index, row] of rows.entries()) {
    expect(row.state).toBe('excerpt');
    expect(rows.map(item => item.description).join()).toContain(`Der Hering kostet ${index + 40} Münzen.`);
  }
  expect(rows.reduce((sum, row) => sum + row.description!.length, 0)).toBeLessThanOrEqual(12_100);
});

it('gives a question that needs several calls the time for them', async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const f = fixture();
  await f.open();
  const slowly = (answer: (prompt: string) => PrivateAnswer) => async (prompt: string) => {
    await new Promise(resolve => { setTimeout(resolve, 80_000); });
    return answer(prompt);
  };
  const result = f.ask('Was kostet in unserem Projekt eine Limo?', [
    slowly(prompt => reply('Moment.', { basis: 'missing', openCards: [number(prompt, 'Getränkeautomat')] })),
    slowly(prompt => reply('3 Münzen.', { citedCards: [number(prompt, 'Getränkeautomat')] }))]).then(({ view }) => view.answer, String);
  await vi.advanceTimersByTimeAsync(170_000);
  expect(await result).toBe('3 Münzen.');
});
