import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { privateChatAnswer, type PrivateAnswer, type runPrivateChat } from '../../src/main/cloud-private-chat';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';
import { gameCards } from './synthetic-game-board';

const reply = (answer: string, more: Partial<PrivateAnswer> = {}): PrivateAnswer => ({ answer, basis: 'project', citedCards: [], organizeGoal: '', openCards: [], ...more });
/** The numbers of the board list as the agent sees them. */
const listed = (prompt: string) => JSON.parse(/^Board: (.*)$/mu.exec(prompt)![1]!) as
  { cards: { id: string; title: string; column: string }[]; notSupplied?: number | 'unknown' };
const columnsOf = (prompt: string) => JSON.parse(/^Columns: (.*)$/mu.exec(prompt)?.[1] ?? 'null') as Array<{ name: string; cards?: number; purpose?: string; startsAgent?: true }> | null;
const number = (prompt: string, title: string, column?: string) =>
  listed(prompt).cards.find(card => card.title === title && (!column || card.column === column))!.id;

function fixture(titles: readonly string[] = ['Inventar', 'Münzen', 'Türen klemmen'], admin = false, live = false) {
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() };
  const { workspaceId, memberId, projectId } = scope;
  const agentId = store.agents().find(agent => agent.kind === 'codex')!.id;
  const origin = 'https://synthetic.example';
  const secret: TeamConnectionSecret = { workspaceId, memberId, role: admin ? 'admin' : 'viewer', displayName: 'Synthetic reader',
    coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
  const workspace = { workspaceName: 'Other workspace', member: { workspaceId, id: memberId, role: secret.role, revokedAt: null as string | null,
    displayName: secret.displayName }, projects: [{ id: projectId, name: 'Synthetic work', archived: false, canEditDraft: false,
    canManageTask: admin, canStartAgent: admin, canShareResult: false, canAcceptPlan: admin, canProposePlan: admin }] };
  const columns: { id: string; name: string; purpose?: string; startsAgent?: boolean }[] = ['Ideen', 'To Do', 'Fertig'].map(name => ({ id: randomUUID(), name }));
  const board: { projectPauseState: string; truncated: boolean; totalCards?: number; columns: typeof columns; cards: Record<string, unknown>[] } = {
    projectPauseState: 'active', truncated: false, columns, cards: titles.map((title, index) => ({ id: randomUUID(), title, columnId: columns[index % 3]!.id,
      revision: 1, priority: index ? 'none' : 'high', planningArea: index ? null : 'Spielregeln', plannedDueDate: index ? null : '2027-01-04', nextStep: 'Confidential draft' })) };
  const remote = { workspace: vi.fn(async () => structuredClone(workspace)), board: vi.fn(async () => structuredClone(board)) };
  const run = vi.fn<typeof runPrivateChat>();
  const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient,
    origin, undefined, 'win32', undefined, live ? undefined : run);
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
    try {
      const view = (await service.cloudPrivateChat({ ...scope, action: 'ask', ticket, agentId, question, confirmed: true, ...(cardId && { cardId }) }))!;
      ticket = view.ticket;
      return { view, prompts: run.mock.calls.slice(from).map(call => call[2]) };
    } finally { expect(run.mock.calls.length - from).toBeLessThanOrEqual(answers.length); }
  };
  return { scope, service, store, workspace, board, remote, run, open, ask, agentId };
}

it('knows all 300 cards of a cloud project and links the right one, even if a title repeats', async () => {
  const titles = [...Array.from({ length: 298 }, (_, index) => 'Karte ' + (index + 1)), 'Inventar', 'Inventar'];
  const f = fixture(titles);
  const [first, second] = f.board.cards.slice(-2);
  const { view, prompts } = await f.ask('Wie funktioniert unser Inventar?', [prompt => reply(`Zum Inventar gibt es zwei Karten, siehe ${number(prompt, 'Inventar', 'Fertig')}.`,
    { citedCards: [number(prompt, 'Inventar', 'Fertig'), number(prompt, 'Inventar', 'To Do')] })]);
  expect(f.remote.board.mock.calls.length).toBeGreaterThan(1);
  for (const [request] of f.remote.board.mock.calls as unknown as [{ cards?: string }][]) expect(request.cards).toBe('all');
  const board = listed(prompts[0]!);
  expect(board.cards).toHaveLength(300);
  expect(new Set(board.cards.map(card => card.title))).toEqual(new Set(titles));
  expect(board).not.toHaveProperty('notSupplied');
  expect(prompts[0]).not.toMatch(/Confidential draft|Synthetic reader|Other workspace/);
  expect(prompts[0]).not.toContain(first!.id as string);
  expect(view.finding).toMatchObject({ basis: 'project', cards: [{ id: second!.id, title: 'Inventar', column: 'Fertig' }, { id: first!.id, title: 'Inventar', column: 'To Do' }] });
  expect(view.finding).not.toHaveProperty('evaluated');
  expect(view.answer).not.toMatch(/\bC\d+\b/);
});

it.each([['a server that counts', 320, 320], ['an older server', undefined, undefined]])('says honestly that cards are missing with %s', async (_name, totalCards, total) => {
  const f = fixture(Array.from({ length: totalCards ? 310 : 200 }, (_, index) => 'Karte ' + (index + 1)));
  Object.assign(f.board, { truncated: true, ...(totalCards && { totalCards }) });
  const { view, prompts } = await f.ask('Welche Karten haben wir?', [reply('Das ist nur ein Teil.', { citedCards: ['board'] })]);
  const supplied = totalCards ? 300 : 200;
  expect(listed(prompts[0]!)).toMatchObject({ notSupplied: totalCards ? totalCards - supplied : 'unknown' });
  expect(listed(prompts[0]!).cards).toHaveLength(supplied);
  expect(prompts[0]).not.toContain('No other active card exists');
  // Nobody knows where the missing cards are.
  expect(columnsOf(prompts[0]!)).toEqual(['Ideen', 'To Do', 'Fertig'].map(name => ({ name })));
  expect(view.finding!.evaluated).toEqual({ cards: supplied, ...(total && { total }) });
});

it('knows what the columns of a cloud project are for', async () => {
  const f = fixture();
  Object.assign(f.board.columns[0]!, { purpose: 'Noch nicht entschieden' });
  Object.assign(f.board.columns[1]!, { startsAgent: true, purpose: 'Schlüssel sk-' + 'x'.repeat(28) });
  // A team server sends this in place of a protected text.
  f.board.columns.push({ id: randomUUID(), name: 'Archiv', startsAgent: false, purpose: '[Sensitive title hidden]' });
  const { view, prompts } = await f.ask('Wofür sind die Spalten?', [reply('Links liegt Offenes.', { citedCards: ['board'] })]);
  expect(columnsOf(prompts[0]!)).toEqual([{ name: 'Ideen', cards: 1, purpose: 'Noch nicht entschieden' }, { name: 'To Do', cards: 1, startsAgent: true }, { name: 'Fertig', cards: 1 }, { name: 'Archiv', cards: 0 }]);
  expect(view.answer).toBe('Links liegt Offenes.');
});

it('keeps the cards that fit the question when a board has more than 300', async () => {
  const f = fixture([...Array.from({ length: 330 }, (_, index) => 'Karte ' + (index + 1)), 'Wasserrad bauen']);
  const { prompts } = await f.ask('Was ist mit dem Wasserrad?', [prompt => reply('Es steht an.', { citedCards: [number(prompt, 'Wasserrad bauen')] })]);
  expect(listed(prompts[0]!).cards).toHaveLength(300);
  expect(listed(prompts[0]!).notSupplied).toBe(31);
});

it('answers a greeting without any project data and fetches the board only when the answer needs it', async () => {
  const f = fixture();
  const hello = await f.ask('hey', [reply('Hey! Womit fangen wir an?', { basis: 'talk' })]);
  expect(hello.view).toMatchObject({ answer: 'Hey! Womit fangen wir an?', finding: { basis: 'talk', cards: [] } });
  expect(hello.prompts[0]).not.toMatch(/Inventar|Münzen|Board:/);
  const general = await f.ask('Wie funktioniert ein Inventar?', [reply('', { basis: 'missing', answer: 'Dafür brauche ich die Karten.' }),
    prompt => reply('Bei euch regelt das die Karte „Inventar“.', { citedCards: [number(prompt, 'Inventar')] })]);
  expect(general.prompts).toHaveLength(2);
  expect(general.prompts[0]).not.toContain('Münzen');
  expect(general.prompts[1]).toContain('Münzen');
  expect(general.view.finding!.cards).toHaveLength(1);
});

it('lets the agent repair one answer without a source and marks it if that fails', async () => {
  const f = fixture();
  const repaired = await f.ask('Was ist mit den Münzen?', [reply('Die Münzen sind geplant.', { citedCards: ['C99'] }),
    prompt => reply('Die Münzen stehen in To Do.', { citedCards: [number(prompt, 'Münzen')] })]);
  expect(repaired.prompts[1]).toContain('C99');
  expect(repaired.view.finding).toMatchObject({ basis: 'project', cards: [{ title: 'Münzen' }] });
  expect(repaired.view.finding).not.toHaveProperty('unproven');
  const weak = await f.ask('Sind die Münzen fertig?', [reply('Ja.'), reply('Ja, bestimmt.')]);
  expect(weak.view).toMatchObject({ answer: expect.stringContaining('nicht an deinen Karten belegen'), finding: { basis: 'missing', unproven: true, cards: [] } });
  // Two calls answered one question. The person sent one.
  expect(weak.view.attempts).toBe(2);
});

it('hands nothing over a second time after access is lost', async () => {
  const f = fixture();
  await expect(f.ask('Was ist mit den Münzen?', [() => { f.workspace.projects.length = 0; return reply('Unbelegt'); }, reply('Nie')]))
    .rejects.toThrow(errors.denied);
  expect(f.run).toHaveBeenCalledOnce();
  // The board was not part of the first question. It must not follow once access is gone.
  const later = fixture();
  await expect(later.ask('Wie funktioniert ein Inventar?', [() => { later.workspace.projects.length = 0; return reply('Dafür brauche ich die Karten.', { basis: 'missing' }); }, reply('Nie')]))
    .rejects.toThrow(errors.denied);
  expect(later.run).toHaveBeenCalledOnce();
});

it('drops an answer whose card changed meanwhile and keeps one that rests on other cards', async () => {
  const f = fixture();
  await expect(f.ask('Was ist mit den Münzen?', [prompt => { const id = number(prompt, 'Münzen'); f.board.cards[1]!.title = 'Scheine'; return reply('Geplant.', { citedCards: [id] }); }]))
    .rejects.toThrow(errors.changed);
  f.board.cards[1]!.title = 'Münzen';
  await expect(f.ask('Sind die Münzen fertig?', [prompt => { const id = number(prompt, 'Münzen'); f.board.cards[1]!.completedAt = new Date().toISOString(); return reply('Noch nicht.', { citedCards: [id] }); }]))
    .rejects.toThrow(errors.changed);
  const { view } = await f.ask('Was ist mit dem Inventar?', [prompt => { const id = number(prompt, 'Inventar'); f.board.cards[1]!.title = 'Münzen'; return reply('Hat Vorrang.', { citedCards: [id] }); }]);
  expect(view.finding!.cards).toHaveLength(1);
});

it('takes “sort the cards” as an order for a proposal that only an admin can open', async () => {
  const wish = { basis: 'project' as const, citedCards: ['board'], organizeGoal: 'Erklärungen von Aufgaben trennen, Fehler zuerst.' };
  for (const admin of [true, false]) {
    const f = fixture(undefined, admin);
    const { view, prompts } = await f.ask('Sortier mal die Karten. Einige erklären nur das Spiel.', [reply('Drei Karten, eine davon ist ein Fehler.', wish)]);
    expect(prompts[0]).toContain('organizeGoal');
    expect(view.finding!.organize).toBe(wish.organizeGoal);
    expect(view.mayOrder).toBe(admin);
  }
  // The role alone is not enough, and neither is a permission without the role.
  for (const change of [{ canAcceptPlan: false }, { canManageTask: false }, { canStartAgent: false }]) {
    const f = fixture(undefined, true);
    Object.assign(f.workspace.projects[0]!, change);
    expect((await f.open()).mayOrder).toBe(false);
  }
  const editor = fixture(undefined, true);
  editor.workspace.member.role = 'editor';
  expect((await editor.open()).mayOrder).toBe(false);
  const alone = fixture(['Eine Karte'], true);
  expect((await alone.ask('Sortier mal die Karten.', [reply('Es gibt nur eine Karte.', wish)])).view.finding).not.toHaveProperty('organize');
});

it('stays with the selected card and still knows the others', async () => {
  const f = fixture();
  const coins = f.board.cards[1]!;
  const { view, prompts } = await f.ask('Wovon hängt das ab?', [prompt => reply('Vom Inventar.', { citedCards: [number(prompt, 'Münzen'), number(prompt, 'Inventar')] })], coins.id as string);
  expect(prompts[0]).toContain(`Selected card: ${number(prompts[0]!, 'Münzen')}`);
  expect(view.finding!.cards.map(card => card.title)).toEqual(['Münzen', 'Inventar']);
});

it('remembers more than two exchanges and keeps project content out of a later general question', async () => {
  const f = fixture();
  for (const [index, question] of ['Was ist mit dem Inventar?', 'Und die Münzen?', 'Und die Türen?'].entries())
    await f.ask(question, [reply('Projektantwort ' + index, { citedCards: ['board'] })]);
  const { prompts } = await f.ask('Und wie war das am Anfang?', [reply('Inventar.', { citedCards: ['board'] })]);
  expect(prompts[0]).toContain('Projektantwort 0');
  const general = await f.ask('Was ist ein Kanban-Board?', [reply('Eine Tafel.', { basis: 'general' })]);
  expect(general.prompts[0]).not.toMatch(/Projektantwort|Münzen/);
});

it('withholds a title with a key or a personal path and keeps the rest of the board', async () => {
  const key = 'sk-proj-' + 'a1B2'.repeat(12), path = 'C:\\Users\\synthetic\\notes.txt';
  const f = fixture(['Inventar', `Zugang ${key}`, `Notizen in ${path}`]);
  const { view, prompts } = await f.ask('Wie funktioniert unser Inventar?', [prompt => reply('Dazu gibt es eine Karte.', { citedCards: [number(prompt, 'Inventar')] })]);
  expect(listed(prompts[0]!).cards.map(card => card.title).sort()).toEqual(['Inventar', '[Sensitive title hidden]', '[Sensitive title hidden]']);
  for (const secret of [key, 'synthetic\\\\notes']) expect(prompts[0]).not.toContain(secret);
  expect(view.finding!.cards.map(card => card.title)).toEqual(['Inventar']);
  // Choosing such a card adds nothing to what was withheld.
  const chosen = await f.ask('Worum geht es hier?', [prompt => reply('Der Titel ist verborgen.', { citedCards: [/^Selected card: (C\d+)/mu.exec(prompt)![1]!] })], f.board.cards[1]!.id as string);
  expect(chosen.prompts[0]).not.toContain(key);
});

it('counts private questions apart from requests to the project manager', async () => {
  const f = fixture();
  const { view } = await f.ask('hey', [reply('Hey!', { basis: 'talk' })]);
  expect(view.limit).toBeGreaterThanOrEqual(50);
  for (let index = 1; index < 7; index++) await f.ask('hey', [reply('Hey!', { basis: 'talk' })]);
  const row = f.store.db.prepare('SELECT count(*) FROM device_manager_attempts WHERE id LIKE ?').pluck();
  expect(row.get('chat:%')).toBe(7);
  expect(row.get('%')).toBe(7);
});

it('rejects an answer of the wrong shape', () => {
  expect(privateChatAnswer(reply('Text', { basis: 'general' }))).toEqual(reply('Text', { basis: 'general' }));
  for (const value of [null, {}, { answer: 'Text', basis: 'general' }, { ...reply('Text'), post: true }, reply(''), reply('x'.repeat(1801)),
    { ...reply('Text'), basis: 'card' }, { ...reply('Text'), citedCards: [1] }, { ...reply('Text'), organizeGoal: null }, { ...reply('Text'), openCards: [1] }, { ...reply('Text'), openCards: undefined }, reply('-----BEGIN ' + 'PRIVATE KEY-----')])
    expect(() => privateChatAnswer(value)).toThrow(errors.invalidAnswer);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('talks privately about a cloud project with 275 cards using a real agent', async () => {
  const f = fixture(gameCards().map(card => card.title), true, true);
  const before = structuredClone(f.board);
  const ask = async (question: string) => {
    const { view } = await f.ask(question, []);
    // This opt-in run is read by a person. Everything in it is synthetic.
    console.info(`${question}\n→ ${view.answer}\n  ${view.finding!.cards.map(card => `${card.title} (${card.column})`).join(' | ') || 'no card'}\n  ${JSON.stringify({ ...view.finding, cards: undefined })}`);
    return view;
  };
  expect((await ask('hey')).finding).toMatchObject({ basis: 'talk', cards: [] });
  expect((await ask('Wie funktioniert eigentlich ein Kompass?')).finding!.cards).toEqual([]);
  const own = await ask('Wie funktioniert unsere Reuse?');
  expect(own.finding!.cards.some(card => card.title.startsWith('Reuse'))).toBe(true);
  expect(own.answer).not.toMatch(/index|\bC\d+\b/iu);
  expect((await ask('Sortier mal die Karten. Einige erklären nur das Spiel.')).finding!.organize).toBeTruthy();
  const count = await ask('Wie viele Karten haben wir insgesamt?');
  expect(count.answer).toContain('275');
  expect((await ask('was soll ich als nächstes machen')).finding!.cards.length).toBeGreaterThan(0);
  expect((await ask('Danke!')).finding!.basis).toBe('talk');
  expect(f.board).toEqual(before);
}, 900_000);

it('knows a missing setting of this device in the private chat, and never takes it into an answer for the team', async () => {
  const f = fixture(undefined, true);
  f.service.missingSettings = vi.fn(async () => [{ kind: 'commands' as const }]);
  const { view, prompts } = await f.ask('Warum testet der Agent an der Karte Inventar nichts selbst?', [reply('Befehle sind hier noch aus.', { citedCards: ['settings'] })]);
  expect(f.service.missingSettings).toHaveBeenCalledWith(f.scope);
  expect(JSON.parse(/^Missing settings: (.*)$/mu.exec(prompts[0]!)![1]!)).toEqual([{ setting: 'commands of Claude Code', means: expect.stringContaining('only changes files'), where: expect.any(String) }]);
  expect(view.finding).toMatchObject({ basis: 'project', cards: [] });
  expect(view.finding).not.toHaveProperty('unproven');
  // Without a proof there is nothing to cite.
  f.service.missingSettings = async () => [];
  const other = await f.ask('Warum testet der Agent an der Karte Inventar nichts selbst?', [reply('Befehle sind aus.', { citedCards: ['settings'] }), reply('Befehle sind aus.', { citedCards: ['settings'] })]);
  expect(other.prompts[0]).not.toContain('Missing settings');
  expect(other.view.finding).toMatchObject({ basis: 'missing', unproven: true });
  f.service.missingSettings = async () => { throw new Error('synthetic'); };
  expect((await f.ask('Welche Karte ist wichtig?', [reply('Keine Angabe.', { basis: 'missing' })])).prompts[0]).not.toContain('Missing settings');
});
