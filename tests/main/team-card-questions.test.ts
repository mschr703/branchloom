import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { handleTeamCardQuestions } from '../../src/main/card-question-check';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamCardQuestions } from '../../src/main/team-card-questions';
import { teamDecisionsFor } from '../../src/main/team-decisions';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { openQuestions } from '../../src/shared/card-questions';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { decisionPost } from '../../src/shared/team-decision';
import { teamCardFixture } from './team-card-fixture';

const place = { question: 'Wo soll der Shop aufgehen?', options: ['Auf der Startseite neben dem Warenkorb', 'Über einen Knopf im Menü'] };
const money = { question: 'Womit bezahlt man?', options: ['Mit Karte', 'Auf Rechnung'] };
type Asked = typeof place[];
const START = 'The user started without answering this:', ANSWERS = 'Answers the user already gave on this card:';

/** A member with an own device and an own manager, and a card of the team that says next to nothing. */
async function fixture() {
  const f = await teamCardFixture(), member = f.editor;
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, member.member.id, 'start_agent', true);
  const checkoutPath = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: checkoutPath });
  git('init', '-q', '-b', 'main'); git('commit', '-q', '--allow-empty', '-m', 'Start');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-questions-')), file = join(root, 'device.sqlite');
  let device = new StudioStore(file), asked = new TeamCardQuestions(device.db);
  onTestFinished(() => { device.close(); removeFolder(root); });
  const manager = device.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  device.saveWorkflowAgentSettings({ agentId: manager.id, model: null, effort: null });
  const received = join(root, 'received.txt'), script = join(root, 'synthetic-agent.cjs');
  writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(received)}, process.argv[2]);`);
  const agent = device.saveAgent({ name: 'Synthetic', kind: 'custom', command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true });
  const shop = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Shop bauen', description: '' }).id;
  const remote = f.client(member), expectedMemberId = member.member.id, { workspaceId } = f.scope, { projectId } = f;
  const revision = (cardId: string) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
  const mine = { workspaceId, projectId, memberId: expectedMemberId }, prompts: string[] = [], answers: (Asked | Error)[] = [];
  let release: Promise<unknown> = Promise.resolve();
  const call = (cardId: string, input: { action: 'read' } | { action: 'ask' } | { action: 'answer'; id: string; answer: string }) => handleTeamCardQuestions(device, asked, remote,
    { projectId, cardId, team: { workspaceId, expectedMemberId, expectedRevision: revision(cardId) }, ...input, ...(input.action === 'ask' && { recipientKey: projectChatSettings(device).recipient!.key, language: 'de' as const }) }, async run => {
      const next = answers[prompts.push(run.stdin!) - 1];
      await release;
      if (next === undefined || next instanceof Error) throw next ?? new Error('Unexpected model call');
      writeFileSync(run.outputPath, JSON.stringify({ questions: next }));
    }, scope => teamDecisionsFor(device.db, remote, scope));
  return { ...f, get store() { return f.store; }, shop, prompts, mine, get asked() { return asked; }, wait(until: Promise<unknown>) { release = until; },
    reopen() { device.close(); device = new StudioStore(file); asked = new TeamCardQuestions(device.db); },
    read: (cardId = shop) => call(cardId, { action: 'read' }), ask(next?: Asked | Error, cardId = shop) { if (next) answers.push(next); return call(cardId, { action: 'ask' }); },
    answer: (id: string, answer: string, cardId = shop) => call(cardId, { action: 'answer', id, answer }),
    preview: async (cardId = shop) => (await previewMemberStart(device, remote, { workspaceId, projectId, cardId, expectedMemberId, agentId: agent.id, expectedRevision: revision(cardId) }, async () => undefined, async () => checkoutPath,
      undefined, undefined, undefined, (_scope, words) => asked.questions(mine, cardId, words)))!,
    async run(cardId = shop) {
      const result = await runTeamMemberWorker({ workspaceId, projectId, cardId, expectedRevision: revision(cardId), remote, deviceId: randomUUID(), mutationId: randomUUID(), checkoutPath, worktreeBase: join(root, 'worktrees'), agent,
        asked: words => asked.questions(mine, cardId, words), onStartPackage: () => asked.began(mine, cardId) });
      return { result, text: readFileSync(received, 'utf8') };
    } };
}

it('asks about a card that says little, once, and hands the answer to the agent of this member', async () => {
  const f = await fixture();
  expect(await f.read()).toEqual({ cardId: f.shop, questions: [], unsure: true });
  const { questions } = await f.ask([place, money]);
  expect(questions).toMatchObject([{ text: place.question, options: place.options }, { text: money.question }]);
  expect(f.prompts[0]).toContain('Shop bauen');
  expect(f.prompts[0]).toContain('Route');
  // Who else is in the team is no business of the manager.
  for (const name of [f.owner.owner.displayName, f.admin.member.displayName]) expect(f.prompts[0]).not.toContain(name);
  await f.answer(questions[0]!.id, 'Auf der Startseite, aber nur tagsüber');
  f.reopen();
  // Nobody asks a second time.
  await f.ask();
  expect(f.prompts).toHaveLength(1);
  const preview = await f.preview();
  expect(preview.parts.map(part => part.id)).toEqual(['title', 'answers', 'open-questions']);
  expect(preview.text).toContain(`${ANSWERS}\n- ${place.question} Auf der Startseite, aber nur tagsüber`);
  expect(preview.text).toContain(`${START}\n- ${money.question} Possible: Mit Karte / Auf Rechnung`);
  const { result, text } = await f.run();
  expect(result.state).toBe('succeeded');
  expect(text).toBe(preview.text);
  // The agent went on without the second answer, so nobody has to give it any more.
  expect(openQuestions((await f.read()).questions)).toEqual([]);
  expect((await f.read()).questions[1]).toMatchObject({ text: money.question, passed: true });
});

it('keeps question and answer on the device of the member', async () => {
  const f = await fixture(), { questions } = await f.ask([place]);
  await f.answer(questions[0]!.id, 'Nur auf der Startseite');
  const tables = f.store.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).pluck().all() as string[];
  const held = tables.filter(name => JSON.stringify(f.store.db.prepare(`SELECT * FROM "${name}"`).all()).match(/Nur auf der Startseite|Wo soll der Shop/u));
  expect(held).toEqual([]);
  // Somebody else at the same device starts with a clean card.
  expect(f.asked.questions({ ...f.mine, memberId: 'somebody-else' }, f.shop, { title: 'Shop bauen', description: '' })).toEqual([]);
});

it('lets a clear card go and leaves the manager out of it', async () => {
  const f = await fixture();
  expect(await f.ask([])).toEqual({ cardId: f.shop, questions: [], unsure: false });
  expect((await f.preview()).parts.map(part => part.id)).toEqual(['title']);
  const known = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Shop bauen', description: 'Auf der Startseite kauft man Stühle, Tische und Lampen mit Karte.' }).id;
  const points = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Shop bauen', description: '' }).id;
  createCardCriterion(f.store, { cardId: points, text: 'Neben jedem Getränk steht der Preis.' });
  for (const cardId of [known, points]) expect(await f.ask(undefined, cardId)).toEqual({ cardId, questions: [], unsure: false });
  expect(f.prompts).toHaveLength(1);
});

it('tells the manager what the team has decided about the card, so that it does not ask for it', async () => {
  const f = await fixture(), decide = (what: string) => postTeamProjectMessage(f.store, { credential: f.owner.credential, projectId: f.projectId, mutationId: randomUUID(), body: decisionPost({ what, why: '', replaces: [], cards: [] }), topicCardId: null });
  decide('Im Shop bezahlt man nur mit Karte.');
  decide('Nachts leuchten die Laternen blau.');
  await f.ask([]);
  expect(f.prompts[0]).toContain('Im Shop bezahlt man nur mit Karte.');
  expect(f.prompts[0]).not.toContain('Laternen');
});

it('forgets an open question once somebody in the team rewrote the card, and keeps the answer', async () => {
  const f = await fixture(), { questions } = await f.ask([place, money]);
  await f.answer(questions[0]!.id, 'Auf der Startseite');
  f.store.updateCard({ id: f.shop, description: 'Mit Karte.' });
  expect((await f.read()).questions).toMatchObject([{ text: place.question, answer: 'Auf der Startseite' }]);
  await expect(f.answer(questions[1]!.id, 'Auf Rechnung')).rejects.toThrow('Diese Frage gibt es an der Karte nicht mehr.');
});

it('drops a look that comes after the agent began, and writes nothing when the manager fails', async () => {
  const f = await fixture();
  await expect(f.ask(new Error('offline'))).rejects.toThrow();
  expect((await f.read()).unsure).toBe(true);
  let release!: () => void;
  f.wait(new Promise<void>(resolve => { release = resolve; }));
  const look = f.ask([place]), second = f.ask();
  while (f.prompts.length < 2) await new Promise(resolve => setImmediate(resolve));
  f.asked.began(f.mine, f.shop); release();
  // Both windows wait for the same look.
  expect(await Promise.all([look, second])).toEqual([{ cardId: f.shop, questions: [], unsure: false }, { cardId: f.shop, questions: [], unsure: false }]);
  expect(f.prompts).toHaveLength(2);
});

it('refuses credentials, and stays silent about a card whose text the team withholds', async () => {
  const f = await fixture(), { questions } = await f.ask([place]);
  await expect(f.answer(questions[0]!.id, 'ghp_' + 'a'.repeat(25))).rejects.toThrow('Zugangsdaten');
  await expect(f.answer(questions[0]!.id, ' ')).rejects.toThrow('1 bis 500 Zeichen');
  const hidden = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Shop bauen', description: 'ghp_' + 'a'.repeat(25) }).id;
  expect(await f.ask(undefined, hidden)).toEqual({ cardId: hidden, questions: [], unsure: false });
  // Whoever may not start an agent does not get to read the card this way either.
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  await expect(f.read()).rejects.toThrow();
});
