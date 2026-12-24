import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { markCardReferences } from '../../src/main/card-reference';
import { StudioStore } from '../../src/main/store';
import { listTeamManagerReplies, requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { mayOpenDescriptions } from '../../src/main/team-manager-descriptions';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamProjectAccess } from '../../src/main/team-workspace';

type Answer = { answer?: string; basis?: string; organizeGoal?: string; citedMessageIds?: string[]; cite?: string[]; quote?: string } | string;

function fixture(cards: Array<{ title: string; description?: string; column?: number }> = shop) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-orders-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic vending game', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(store, { credential: owner.credential, expectedRevision: 0, agentId: agent.id, model: null, effort: null, initiative: 'attentive', memberQuestionsEnabled: true });
  const columns = store.snapshot(project.id).columns;
  const saved = store.db.transaction(() => cards.map(({ column = 0, ...card }) =>
    store.createCard({ projectId: project.id, columnId: columns[column]!.id, ...card })))();
  /** Runs the real request path. Answers are used in turn, `cite` names titles or raw IDs. */
  async function ask(question: string, answers: Array<Answer | (() => Answer)>, { credential = owner.credential, describes = false, language }: { credential?: string; describes?: boolean; language?: 'fr' } = {}) {
    const prompts: string[] = [];
    const source = postTeamProjectMessage(store, { credential, projectId: project.id, mutationId: randomUUID(), body: question }).message;
    const { reply } = await requestTeamManagerReply(store, { credential, projectId: project.id, sourceMessageId: source.id, question,
      mutationId: randomUUID(), language, ...(describes && { includeDescriptions: true }) }, async call => {
      const prompt = call.stdin!;
      const given = answers[prompts.push(prompt) - 1];
      if (given === undefined) throw Error('Unexpected model call');
      const next = typeof given === 'function' ? given() : given;
      if (typeof next === 'string') { writeFileSync(call.outputPath, next); return; }
      const ids = (next.cite ?? []).map(title => supplied(prompt).find(card => card.title === title)?.id ?? title);
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'Gern.', basis: next.basis ?? 'talk',
        organizeGoal: next.organizeGoal ?? '', citedMessageIds: next.citedMessageIds ?? [source.id],
        ...(describes ? { citedCards: ids.map(id => ({ id, quote: next.quote ?? '' })) } : { citedCardIds: ids }) }));
    });
    return { reply, prompts, source };
  }
  const list = (credential = owner.credential) => listTeamManagerReplies(store, { credential, projectId: project.id, topicCardId: null });
  const member = (role: 'developer' | 'viewer' = 'developer') => {
    const joined = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role).secret, 'Colleague');
    if (role !== 'viewer') setTeamProjectAccess(store.db, owner.credential, project.id, joined.member.id, 'edit');
    return joined;
  };
  return { store, project, owner, columns, cards: saved, ask, list, member };
}

type Row = { id: string; title: string; column: string; text?: string; note?: string; info?: true; description?: string | null };
const boardOf = (prompt: string) => JSON.parse(/^Board: (.*)$/mu.exec(prompt)?.[1] ?? 'null') as { cards: Row[]; notSupplied?: number } | null;
const columnsOf = (prompt: string) => JSON.parse(/^Columns: (.*)$/mu.exec(prompt)?.[1] ?? 'null') as Array<{ name: string; cards?: number; purpose?: string; startsAgent?: true }> | null;
const detailsOf = (prompt: string) => JSON.parse(/^Project cards \([^\n]*?\): (\[.*\])$/mu.exec(prompt)![1]!) as Row[];
const supplied = (prompt: string) => [...boardOf(prompt)?.cards ?? [], ...detailsOf(prompt)];

const shop = [{ title: 'Cola-Maschine aufstellen', description: 'Der Automat steht am Bahnhof.' },
  { title: 'Lager bauen', description: 'Zwei Regale und eine Rampe.' },
  { title: 'Spielerklärung', description: 'So funktioniert das Spiel. Keine Aufgabe.' }];
const goal = 'Ordne die Karten nach Bereichen und trenne Erklärungen von Aufgaben.';

it.each(['Sortier mal bitte die Karten', 'sortir mal die kartn', 'Mach das mal ordentlich', 'Welche sind nur Infos?', 'Wie funktioniert unser Inventar?',
  'Was soll ich als Nächstes machen?', 'Kannst du mir helfen?', 'Was fällt dir auf?', 'Was ist zu tun?', 'Can you tidy this up?'])
('shows the manager every open card for "%s" and keeps descriptions out unless they were released', async message => {
  const f = fixture();
  const { reply, prompts } = await f.ask(message, [{ answer: 'Eigene Antwort des Managers.' }]);
  expect(reply.body).toBe('Eigene Antwort des Managers.');
  expect(new Set(supplied(prompts[0]!).map(card => card.title))).toEqual(new Set(shop.map(card => card.title)));
  for (const { description } of shop) expect(prompts[0]).not.toContain(description);
  const described = await f.ask(message, [{ answer: 'Mit Beschreibungen.' }], { describes: true });
  for (const { description } of shop) expect(described.prompts[0]).toContain(description);
});

it('turns a request to sort the cards into a wish for the ordering proposal that stays with the answer', async () => {
  const f = fixture();
  const { reply } = await f.ask('Sortier mal bitte die Karten', [{ answer: 'Zwei Aufgaben und eine Erklärung.', basis: 'project', cite: ['board'], organizeGoal: ` ${goal} ` }]);
  expect(reply).toMatchObject({ basis: 'project', organize: goal, citedCards: [] });
  expect(f.list().at(-1)).toMatchObject({ organize: goal });
  expect(f.store.snapshot(f.project.id).cards.map(card => card.title)).toEqual(shop.map(card => card.title));
  const empty = fixture([]);
  expect((await empty.ask('Sortier mal bitte die Karten', [{ answer: 'Hier ist noch nichts.', basis: 'missing', organizeGoal: goal }])).reply)
    .not.toHaveProperty('organize');
});

it('tells the manager which cards the team already keeps as information', async () => {
  const f = fixture();
  markCardReferences(f.store, [f.cards[2]!.id]);
  const { prompts } = await f.ask('Welche sind nur Infos?', [{ answer: 'Die Spielerklärung.', basis: 'project', cite: ['Spielerklärung'] }]);
  expect(boardOf(prompts[0]!)!.cards.filter(card => card.info).map(card => card.title)).toEqual(['Spielerklärung']);
});

it('knows every column of the team, also an empty one, and what people wrote about it', async () => {
  const f = fixture(), set = f.store.db.prepare('UPDATE columns SET purpose=? WHERE id=?'), columns = f.store.snapshot(f.project.id).columns;
  set.run('Karten, die jemand prüfen soll', columns.at(-2)!.id);
  set.run(`Schlüssel sk-${'S'.repeat(24)}`, columns.at(-1)!.id);
  const { reply, prompts } = await f.ask('Wofür ist die vorletzte Spalte da?', [{ answer: 'Dort prüft jemand die Karten.', basis: 'project', cite: ['board'] }]);
  const shown = columnsOf(prompts[0]!)!;
  expect(shown.map(column => column.name)).toEqual(columns.map(column => column.name));
  expect(shown.reduce((sum, column) => sum + column.cards!, 0)).toBe(shop.length);
  expect(shown.map(column => column.purpose)).toEqual(columns.map((_, index) => index === columns.length - 2 ? 'Karten, die jemand prüfen soll' : undefined));
  expect(reply.body).toBe('Dort prüft jemand die Karten.');
});

it('keeps a wish that was made from descriptions inside their smaller audience', async () => {
  const f = fixture();
  const viewer = f.member('viewer');
  expect(mayOpenDescriptions(f.store.db, viewer.member.id, f.project.id)).toBe(false);
  const { reply } = await f.ask('Sortier mal bitte die Karten', [{ answer: 'Drei Karten.', basis: 'project', cite: ['board'], organizeGoal: goal }], { describes: true });
  expect(reply).toMatchObject({ organize: goal, usesDescriptions: true });
  const [hidden] = f.list(viewer.credential);
  expect(hidden).toMatchObject({ restricted: true });
  expect(JSON.stringify(hidden)).not.toContain('Bereichen');
  const raw = f.store.db.prepare('SELECT * FROM team_manager_replies').get() as Record<string, unknown>;
  expect(JSON.stringify({ ...raw, protected_json: null })).not.toContain('Bereichen');
});

it('gives a member who may not start agents nothing from a description, neither in the answer nor on a detour', async () => {
  const f = fixture([...shop, { title: 'Musik?', description: 'KENNWORT im Refrain.' }]);
  const member = f.member();
  expect(mayOpenDescriptions(f.store.db, member.member.id, f.project.id)).toBe(false);
  await f.ask('Sortier mal bitte die Karten', [{ answer: 'Bei „Musik?“ steht KENNWORT.', basis: 'project', cite: ['Musik?'], quote: 'KENNWORT', organizeGoal: `${goal} KENNWORT zuerst.` }], { describes: true });
  expect(JSON.stringify(f.list(member.credential))).not.toContain('KENNWORT');
  // The member's own question, and any answer that everybody can read, starts without the texts and without that earlier answer.
  for (const credential of [member.credential, f.owner.credential]) {
    const { prompts, reply } = await f.ask('Und was heißt das für die Musik?', [{ answer: 'Dazu fehlt mir die Beschreibung.', basis: 'missing' }], { credential });
    expect(prompts[0]).toContain('Musik?');
    expect(prompts[0]).not.toContain('KENNWORT');
    expect(prompts[0]).toContain('Descriptions are not supplied');
    expect(reply).not.toHaveProperty('usesDescriptions');
  }
  await expect(f.ask('Was steht bei der Musik?', [], { credential: member.credential, describes: true })).rejects.toThrow('not permitted');
  expect(JSON.stringify(f.list(member.credential))).not.toContain('KENNWORT');
});

it('links cards from the board list and writes their titles instead of the short numbers', async () => {
  const f = fixture();
  const { reply } = await f.ask('Was meinst du?', [() => ({ answer: 'Zuerst C2, dann der Rest.', basis: 'project', cite: ['Lager bauen'] })]);
  expect(reply.body).toBe('Zuerst „Lager bauen“, dann der Rest.');
  expect(reply.citedCards).toEqual([expect.objectContaining({ id: f.cards[1]!.id, title: 'Lager bauen', column: f.columns[0]!.name })]);
  const quoted = await f.ask('Was meinst du?', [{ answer: 'Es gibt eine Rampe.', basis: 'project', cite: ['Lager bauen'], quote: 'eine Rampe' }], { describes: true });
  expect(quoted.reply.citedCards).toEqual([expect.objectContaining({ id: f.cards[1]!.id, quote: 'eine Rampe' })]);
});

it('names the column when two cards share the title it writes', async () => {
  const f = fixture([...shop, { title: 'Lager bauen', column: 1 }]);
  const { reply } = await f.ask('Was meinst du?', [{ answer: 'C2 liegt offen, siehe auch (C4).', basis: 'project', cite: ['C2', 'C4'] }]);
  // The list follows the board, the columns from left to right.
  expect(reply.body).toBe(`„Lager bauen“ (${f.columns[0]!.name}) liegt offen, siehe auch („Lager bauen“, ${f.columns[1]!.name}).`);
  expect(reply.citedCards!.map(card => card.id)).toEqual([f.cards[1]!.id, f.cards[3]!.id]);
});

it('says what an answer rests on, so nobody mistakes an idea for a fact about the project', async () => {
  const f = fixture();
  const finding = async (answer: Answer, question = 'Was meinst du?') => {
    const { reply: { basis, unproven, organize } } = await f.ask(question, [answer, answer]);
    return { basis, unproven, organize };
  };
  expect(await finding({ basis: 'talk' }, 'Danke!')).toEqual({ basis: 'talk' });
  expect(await finding({ basis: 'general', answer: 'Ein Inventar hält Gegenstände.' })).toEqual({ basis: 'general' });
  expect(await finding({ basis: 'project', cite: ['board'], answer: 'Drei Karten.' })).toEqual({ basis: 'project' });
  expect(await finding({ basis: 'project', answer: 'Alles fertig.' })).toEqual({ basis: 'project', unproven: true });
  // An overview has the cards in hand. Without naming one it is only a claim.
  await expect(finding({ basis: 'project', answer: 'Alles fertig.' }, 'Was ist bisher im Projekt geplant?')).rejects.toThrow('did not cite');
  expect(await finding({ basis: 'project', cite: ['board'], answer: 'Drei Karten.' }, 'Was ist bisher im Projekt geplant?')).toEqual({ basis: 'project' });
});

it('asks once more after an invented source and keeps only real links', async () => {
  const f = fixture();
  const invented = randomUUID();
  const { reply, prompts } = await f.ask('Was ist zu tun?', [{ answer: 'Falsch.', basis: 'project', cite: [invented] },
    { answer: 'Das Lager bauen.', basis: 'project', cite: ['Lager bauen', invented] }]);
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain('Your previous reply could not be used');
  expect(reply.body).toBe('Das Lager bauen.');
  expect(reply.citedCards!.map(card => card.title)).toEqual(['Lager bauen']);
});

it('repairs an unreadable or overlong answer once and always names the asked message as source', async () => {
  const f = fixture();
  const repaired = await f.ask('Was ist zu tun?', ['no json', { answer: 'Zwei Aufgaben.', basis: 'project', cite: ['board'], citedMessageIds: [] }]);
  expect(repaired.reply).toMatchObject({ body: 'Zwei Aufgaben.', citedMessageIds: [repaired.source.id] });
  const long = 'Ein ganzer Satz über das Lager. '.repeat(80);
  const cut = await f.ask('Was ist zu tun?', [{ answer: long }, { answer: long }]);
  expect(cut.reply.body.length).toBeLessThanOrEqual(2_000);
  expect(cut.reply.body).toMatch(/Lager\. …$/);
  await expect(f.ask('Was ist zu tun?', ['no json', '{"answer": 5}'])).rejects.toThrow('invalid');
});

it('answers although a colleague moves another card meanwhile', async () => {
  const f = fixture();
  const { reply, prompts } = await f.ask('Was ist bisher im Projekt geplant?', [() => {
    f.store.moveCard({ id: f.cards[0]!.id, columnId: f.columns[1]!.id });
    return { answer: 'Das Lager.', basis: 'project', cite: ['Lager bauen'] };
  }]);
  expect(prompts).toHaveLength(1);
  expect(reply.body).toBe('Das Lager.');
});

it('looks again by itself when a card behind the answer changed, and stops after the second change', async () => {
  const f = fixture();
  const move = (column: number) => { f.store.moveCard({ id: f.cards[1]!.id, columnId: f.columns[column]!.id }); };
  const answer: Answer = { answer: 'Das Lager liegt dort.', basis: 'project', cite: ['Lager bauen'] };
  const { reply, prompts } = await f.ask('Was ist zu tun?', [() => { move(1); return answer; }, answer]);
  expect(prompts).toHaveLength(2);
  expect(reply.citedCards![0]!.column).toBe(f.columns[1]!.name);
  await expect(f.ask('Was ist zu tun?', [() => { move(0); return answer; }, () => { move(1); return answer; }])).rejects.toThrow('Team cards changed');
  expect(f.list()).toHaveLength(1);
});

it.each([['Spielerklärung', 'usable'], [randomUUID(), 'unusable']])('never saves or repeats a description that somebody removed meanwhile (%#, %s)', async cite => {
  const f = fixture();
  const { prompts } = await f.ask('Was fällt dir auf?', [() => {
    f.store.updateCard({ id: f.cards[1]!.id, description: 'Neu.' });
    return { answer: 'Es gibt eine Rampe.', basis: 'project', cite: [cite] };
  }, { answer: 'Eine Erklärung.', basis: 'project', cite: ['Spielerklärung'] }], { describes: true });
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).not.toContain('Rampe');
});

it('checks the rights again before it hands anything over a second time', async () => {
  const f = fixture();
  const member = f.member();
  const { store, owner, project } = f;
  await expect(f.ask('Was ist zu tun?', [() => {
    setTeamProjectAccess(store.db, owner.credential, project.id, member.member.id, 'read');
    return 'no json';
  }], { credential: member.credential })).rejects.toThrow('not permitted');
  expect(f.list()).toEqual([]);
});

it('counts one question of a member once, even if the manager had to look twice', async () => {
  const f = fixture();
  const member = f.member();
  await f.ask('Was ist zu tun?', ['no json', { answer: 'Zwei Aufgaben.' }], { credential: member.credential });
  expect(f.store.db.prepare('SELECT count(*) AS n FROM team_manager_reply_attempts').get()).toEqual({ n: 1 });
});

it('keeps 350 cards with long descriptions within a fixed size and says how many are missing', async () => {
  const f = fixture(Array.from({ length: 350 }, (_, index) => ({ title: `Karte ${index}`, description: `Beschreibung ${index}. ${'Lang. '.repeat(400)}` })));
  for (const describes of [false, true]) {
    const { prompts } = await f.ask('Sortier mal bitte die Karten', [{ answer: 'Viele Karten.' }], { describes });
    expect(boardOf(prompts[0]!)).toMatchObject({ notSupplied: 50, cards: expect.objectContaining({ length: 300 }) });
    expect(prompts[0]!.length).toBeLessThan(describes ? 90_000 : 60_000);
  }
});

it('leaves a description with a recognizable secret out and still answers', async () => {
  const secret = `sk-${'S'.repeat(24)}`;
  const f = fixture([...shop, { title: 'Zugang', description: `Schlüssel ${secret}` }, { title: 'Pfad', description: 'Die Datei C:\\Users\\synthetic\\steg.txt gehört dazu.' }]);
  const { reply, prompts } = await f.ask('Sortier mal bitte die Karten', [{ answer: 'Vier Karten.' }], { describes: true });
  expect(reply.body).toBe('Vier Karten.');
  expect(prompts[0]).not.toContain(secret);
  // The team keeps the whole text of such a card back, as the card itself does.
  expect(prompts[0]).not.toContain('gehört dazu');
  for (const title of ['Zugang', 'Pfad']) expect(boardOf(prompts[0]!)!.cards.find(card => card.title === title)).toMatchObject({ note: 'withheld' });
  await expect(f.ask('Sortier mal bitte die Karten', [{ answer: 'Vier Karten.', organizeGoal: `Nutze ${secret}` }], { describes: true })).rejects.toThrow('gesperrt');
  expect(f.list()).toHaveLength(1);
});

it('knows the language of the app for a team message that does not show one', async () => {
  const f = fixture();
  expect((await f.ask('hey', [{}], { language: 'fr' })).prompts[0]).toContain('use the language of the conversation before it, otherwise French.');
  expect((await f.ask('hey', [{}])).prompts[0]).toContain('use the language of the conversation before it.');
});

it('repeats the language and the question after all the cards, so that a German board does not decide it', async () => {
  const f = fixture();
  const last = (await f.ask('How big is the storage?', [{}])).prompts[0]!.split('\n\n').slice(-2);
  expect(last).toEqual(['The answer follows the language of the team question, not that of the material above. Do not add a translation.',
    'Team question again: "How big is the storage?"']);
});

it('lets a general answer begin with the answer and leaves the note about its origin to the app', async () => {
  const f = fixture(), prompt = (await f.ask('Wie testet man eine App am besten?', [{ basis: 'general' }])).prompts[0]!;
  expect(prompt).toContain('The app marks an answer with basis general as general knowledge, so begin with the answer itself');
  expect(prompt).not.toContain('and not a statement about this project');
});
