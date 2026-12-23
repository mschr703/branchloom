import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MAX_PLANNING_CONTEXT_CARDS } from '../../src/main/project-card-context';
import { teamCardReferences } from '../../src/main/team-card-references';
import { listTeamManagerReplies, requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { ReferencePreview } from '../../src/shared/card-reference';
import { changeForCard, type TeamCardChange } from '../../src/shared/team-card-change';
import { teamCardFixture } from './team-card-fixture';

type Actor = Awaited<ReturnType<typeof teamCardFixture>>['admin'];
type Reply = Record<string, unknown>;
const machine = 'Der Automat steht am Bahnhof.\nPreis offen.';

/** Runs the real request path. Only the external CLI process is replaced. */
async function fixture() {
  const f = await teamCardFixture();
  f.store.updateCard({ id: f.card.id, title: 'Cola-Maschine', description: machine });
  const agent = f.store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const { credential } = f.owner, host = { member: f.owner.owner, credential };
  saveTeamManagerSettings(f.store, { credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive',
    memberQuestionsEnabled: true, expectedRevision: 0 });
  const prompts: string[] = [], schemas: { properties: Record<string, unknown>; required: string[] }[] = [];
  /** Each answer in turn. A function sees the prompt before it answers. */
  const ask = async (question: string, answers: (Reply | ((prompt: string) => Reply))[], { actor = host, describes = true } = {}) => {
    const { id } = postTeamProjectMessage(f.store, { credential: actor.credential, projectId: f.projectId, mutationId: randomUUID(), body: question, topicCardId: null }).message;
    const { reply } = await requestTeamManagerReply(f.store, { credential: actor.credential, projectId: f.projectId, sourceMessageId: id, question,
      mutationId: randomUUID(), includeDescriptions: describes }, async call => {
      prompts.push(call.stdin!);
      schemas.push(JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8')));
      const next = answers.shift()!;
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Ich würde die Karte so ändern.', basis: 'project', organizeGoal: '', citedMessageIds: [id],
        ...(describes ? { citedCards: [] } : { citedCardIds: [] }), ...typeof next === 'function' ? next(call.stdin!) : next }));
    });
    return reply;
  };
  const list = (actor: Actor) => listTeamManagerReplies(f.store, { credential: actor.credential, projectId: f.projectId, topicCardId: null });
  const scope = (actor: Actor) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, expectedMemberId: actor.member.id });
  const revision = (id = f.card.id) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
  const submit = (actor: Actor, replyId: string | null, change: TeamCardChange) => f.client(actor).cardChange({ ...scope(actor), action: 'submit', replyId, change,
    reason: 'Aus dem Teamchat', expectedRevision: revision(change.cardId), mutationId: randomUUID() });
  return { ...f, get store() { return f.store; }, agent, host, ask, list, scope, revision, submit, prompts, schemas };
}

it('turns a plain wish into a change that a member submits and an admin accepts', async () => {
  const f = await fixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const reply = await f.ask('Bei der Cola-Maschine soll der Preis sichtbar sein.', [{ changeCards: ['C1'], changeOld: 'Preis offen.',
    changeBody: 'Der Preis steht sichtbar am Automaten.' }], { actor: f.editor });
  expect(reply.change).toEqual({ cardIds: [f.card.id], old: 'Preis offen.', body: 'Der Preis steht sichtbar am Automaten.' });
  expect(f.prompts[0]).toContain('changeOld is the passage of that card that it replaces, copied word for word');
  // The card that would change stands behind the answer, with the passage it is about.
  expect(reply.citedCards).toMatchObject([{ id: f.card.id, quote: 'Preis offen' }]);
  expect(reply).not.toHaveProperty('unproven');
  expect(f.store.card(f.card.id).description).toBe(machine);
  const [shown] = await f.client(f.admin).listTeamManagerReplies({ ...f.scope(f.admin), topicCardId: null });
  expect(shown!.change).toEqual(reply.change);
  const { item } = await f.submit(f.editor, reply.id, changeForCard(f.card.id, reply.change!));
  await f.client(f.admin).cardChange({ ...f.scope(f.admin), action: 'accept', requestId: item.id, expectedRevision: f.revision(), expectedAutoStart: false, mutationId: randomUUID() });
  expect(f.store.card(f.card.id).description).toBe('Der Automat steht am Bahnhof.\nDer Preis steht sichtbar am Automaten.');
});

it('hides a change made from descriptions like the answer above it', async () => {
  const f = await fixture();
  const reply = await f.ask('Preis sichtbar machen', [{ changeCards: ['C1'], changeOld: 'Preis offen.', changeBody: 'Preis am Automaten.' }]);
  const [hidden] = f.list(f.editor);
  expect(hidden).toMatchObject({ restricted: true, usesDescriptions: true });
  expect(hidden).not.toHaveProperty('change');
  expect(JSON.stringify(hidden)).not.toContain('Preis offen');
  // Not even whether the answer names a card can be found out by trying.
  for (const cardId of [f.card.id, f.create('Wegweiser').id])
    await expect(f.submit(f.editor, reply.id, { cardId, title: 'Automat' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  // What an admin submits out of it stays with the same people.
  await f.submit(f.admin, reply.id, { cardId: f.card.id, title: 'Automat' });
  expect((await f.client(f.editor).cardChanges(f.scope(f.editor))).items[0]!.change).toBeNull();
});

it('adds wording without having read the description, and says nothing about what it holds', async () => {
  const f = await fixture();
  const ask = (body: string, change: Reply = {}) => f.ask('Bitte ergänzen', [{ changeCards: ['C1'], changeBody: body, ...change }], { actor: f.editor, describes: false });
  // The sentence already stands there. A member who may not read it must not learn that.
  const known = await ask('Der Automat steht am Bahnhof.');
  expect(known.change).toEqual({ cardIds: [f.card.id], body: 'Der Automat steht am Bahnhof.' });
  expect(f.list(f.viewer).at(-1)!.change).toEqual(known.change);
  expect(f.prompts.at(-1)).toContain('the end of the description, which you have not read. Leave changeOld empty.');
  expect(f.prompts.at(-1)).not.toContain('Bahnhof');
  // A guessed passage gets a second look and is never compared with the card.
  const guessed = await f.ask('Preis ersetzen', [{ changeCards: ['C1'], changeOld: 'Preis offen.', changeBody: 'Zwei Euro.' },
    { changeCards: ['C1'], changeOld: 'Preis offen.', changeBody: 'Zwei Euro.' }], { actor: f.editor, describes: false });
  expect(guessed.change).toEqual({ cardIds: [f.card.id], body: 'Zwei Euro.', unplaced: true });
  const { item } = await f.submit(f.editor, guessed.id, changeForCard(f.card.id, guessed.change!));
  expect(item.change).toEqual({ cardId: f.card.id, text: 'Zwei Euro.' });
});

it('proposes a mark, a new title or another place', async () => {
  const f = await fixture(), column = f.store.snapshot(f.projectId).columns[2]!;
  const change = async (question: string, answer: Reply) => (await f.ask(question, [{ changeCards: ['C1'], ...answer }])).change;
  expect(await change('Das ist nur eine Info', { changeMark: 'info' })).toEqual({ cardIds: [f.card.id], body: '', mark: 'info' });
  expect(await change('Nenn sie Automat', { changeTitle: 'Automat' })).toEqual({ cardIds: [f.card.id], body: '', title: 'Automat' });
  const plan = await change('Der Automat ist fertig, bis Montag', { changeColumn: column.name, changeDue: '2028-05-01', changePriority: 'high' });
  expect(plan).toEqual({ cardIds: [f.card.id], body: '', plan: { columnId: column.id, due: '2028-05-01', priority: 'high' } });
  expect(changeForCard(f.card.id, plan!)).toEqual({ cardId: f.card.id, plan: plan!.plan });
});

it('leaves the choice between similar cards to the person', async () => {
  const f = await fixture(), twin = f.create('Cola-Maschine');
  const reply = await f.ask('Preis an die Cola-Maschine', [{ changeCards: ['C1', 'C2'], changeBody: 'Preis zeigen.' }]);
  expect(reply.change!.cardIds.toSorted()).toEqual([f.card.id, twin.id].toSorted());
  expect(reply.citedCards).toHaveLength(2);
  const other = f.create('Wegweiser');
  await expect(f.submit(f.admin, reply.id, { cardId: other.id, text: 'Preis zeigen.' })).rejects.toThrow('unavailable');
  expect((await f.submit(f.admin, reply.id, { cardId: twin.id, text: 'Preis zeigen.' })).item.cardTitle).toBe('Cola-Maschine');
});

it('asks once more when the change fits no card, and then answers without one', async () => {
  const f = await fixture();
  const archived = f.create('Alte Maschine');
  f.store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), archived.id);
  // The title is in the question, so the archived card is among those that the agent reads.
  const reply = await f.ask('Preis an der alten Maschine ergänzen', [{ changeCards: ['C99'], changeBody: 'Neu' }, { changeCards: [archived.id], changeBody: 'Neu', basis: 'missing' }]);
  expect(f.prompts[1]).toContain(archived.id);
  expect(reply).not.toHaveProperty('change');
  expect(f.prompts[1]).toContain('Your previous reply could not be used because it');
  const long = await f.ask('Preis ergänzen', [{ changeCards: ['C1'], changeBody: 'x'.repeat(8_001) }, { changeCards: ['C1'], changeBody: 'Kurz.' }]);
  expect(long.change).toEqual({ cardIds: [f.card.id], body: 'Kurz.' });
  expect(f.prompts[3]).toContain('too long');
  // An older agent answers without these fields.
  expect(await f.ask('Hallo', [{ basis: 'talk' }])).not.toHaveProperty('change');
  expect(f.prompts).toHaveLength(5);
});

it('looks again when the card changes while the manager answers', async () => {
  const f = await fixture();
  const reply = await f.ask('Preis ergänzen', [() => { f.store.updateCard({ id: f.card.id, title: 'Getränkeautomat' }); return { changeCards: ['C1'], changeTitle: 'Automat' }; },
    { changeCards: ['C1'], changeTitle: 'Getränkeautomat mit Preis' }], { actor: f.editor, describes: false });
  expect(reply.change).toEqual({ cardIds: [f.card.id], body: '', title: 'Getränkeautomat mit Preis' });
});

it('knows its own proposal when someone corrects it', async () => {
  const f = await fixture();
  await f.ask('Preis ergänzen', [{ changeCards: ['C1'], changeBody: 'Kostet drei Euro.' }]);
  await f.ask('Nein, zwei Euro', [{ changeCards: ['C1'], changeBody: 'Kostet zwei Euro.' }]);
  const earlier = JSON.parse(/^Earlier manager replies: (\[.*\])$/mu.exec(f.prompts[1]!)![1]!) as { proposed?: unknown }[];
  expect(earlier[0]!.proposed).toMatchObject({ changeCards: [f.card.id], changeBody: 'Kostet drei Euro.', changeMark: 'none' });
  // Someone without the descriptions does not carry it into the next question either.
  await f.ask('Und die Farbe?', [{ basis: 'talk' }], { actor: f.editor, describes: false });
  expect(f.prompts[2]).not.toContain('drei Euro');
});

it('asks the agent for every field, so strict schemas accept the request', async () => {
  const f = await fixture();
  for (const describes of [true, false]) await f.ask('Hallo', [{ basis: 'talk' }], { describes });
  for (const { properties, required } of f.schemas) {
    expect(required.toSorted()).toEqual(Object.keys(properties).toSorted());
    expect(required).toEqual(expect.arrayContaining(['changeCards', 'changeBody', 'changeOld', 'changeTitle', 'changeMark', 'changeColumn', 'changeDue', 'changePriority']));
  }
});

it('proposes nothing for a card that the agent was not given', async () => {
  const f = await fixture();
  f.store.db.transaction(() => { for (let number = 1; number <= MAX_PLANNING_CONTEXT_CARDS + 5; number++) f.create(`Karte ${number}`); })();
  let hidden = '';
  const reply = await f.ask('Was ist noch offen?', [prompt => {
    hidden = f.store.snapshot(f.projectId).cards.find(card => !prompt.includes(card.id))!.id;
    return { changeCards: [hidden], changeBody: 'Neu', basis: 'talk' };
  }, () => ({ changeCards: [hidden], changeBody: 'Neu', basis: 'talk' })]);
  expect(hidden).not.toBe('');
  expect(reply).not.toHaveProperty('change');
});

it('asks once more for a card when only the wording is there', async () => {
  const f = await fixture();
  const reply = await f.ask('Preis ergänzen', [{ changeBody: 'Kostet zwei Euro.' }, { changeCards: ['C1'], changeBody: 'Kostet zwei Euro.' }]);
  expect(f.prompts[1]).toContain('without the board ID of an active card in changeCards');
  expect(reply.change).toEqual({ cardIds: [f.card.id], body: 'Kostet zwei Euro.' });
});

it('names the card behind the answer when it says already what someone wants', async () => {
  const f = await fixture();
  const [preview] = teamCardReferences(f.store, f.owner.credential, { action: 'preview', projectId: f.projectId, cardIds: [f.card.id] }).preview as [ReferencePreview];
  teamCardReferences(f.store, f.owner.credential, { action: 'convert', projectId: f.projectId, cards: [{ id: f.card.id, stamp: preview.stamp }], confirmed: true });
  for (const said of [{}, { changeBody: 'Preis offen.' }, { changeMark: 'info' }]) {
    const reply = await f.ask('Preis offen, nur zur Info', [{ changeCards: ['C1'], ...said }]);
    expect(reply).not.toHaveProperty('change');
    expect(reply.citedCards).toMatchObject([{ id: f.card.id }]);
    expect(reply).not.toHaveProperty('unproven');
  }
  expect(f.prompts).toHaveLength(3);
});

it('offers new wording and a new place one after the other', async () => {
  const f = await fixture(), column = f.store.snapshot(f.projectId).columns[2]!;
  const both = { changeCards: ['C1'], changeBody: 'Kostet zwei Euro.', changeColumn: column.name };
  const reply = await f.ask('Zwei Euro, und sie ist fertig', [both, both]);
  expect(f.prompts[1]).toContain('Propose the new wording first');
  expect(reply.change).toEqual({ cardIds: [f.card.id], body: 'Kostet zwei Euro.', later: true });
});

it('takes a long passage together with its long new wording', async () => {
  const f = await fixture(), old = 'Alt. '.repeat(1_500).trim(), body = 'Neu. '.repeat(1_500).trim();
  f.store.updateCard({ id: f.card.id, description: old });
  const reply = await f.ask('Schreib den Text neu', [{ changeCards: ['C1'], changeOld: old, changeBody: body }]);
  expect(reply.change).toEqual({ cardIds: [f.card.id], old, body });
});

it('neither saves nor passes on a secret inside a change', async () => {
  const f = await fixture(), secret = `sk-${'A'.repeat(24)}`;
  await expect(f.ask('Preis ergänzen', [{ changeCards: ['C1'], changeBody: secret }])).rejects.toThrow(/^(?!.*sk-A)/);
  expect(f.list(f.host as Actor)).toEqual([]);
  await f.ask('Preis ergänzen', [{ changeCards: ['C1'], changeBody: 'Zwei Euro.' }]);
  f.store.db.prepare("UPDATE team_manager_replies SET protected_json=replace(protected_json, 'Zwei Euro.', ?)").run(secret);
  const asked = f.prompts.length;
  await expect(f.ask('Und jetzt?', [{ basis: 'talk' }])).rejects.toThrow(/^(?!.*sk-A)/);
  expect(f.prompts).toHaveLength(asked);
});
