import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { decideDecisionDraft, keepDecision, projectDecisions } from '../../src/main/decisions';
import { discussProject } from '../../src/main/project-chat';
import { getProjectChatThread, saveProjectChatThread } from '../../src/main/project-chat-history';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-decisions-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Garden', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Shop mit Preisen' });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const prompts: string[] = [];
  const say = (text: string, answer: Record<string, unknown> = {}, before: { role: 'user' | 'assistant'; text: string }[] = []) => discussProject(store, { projectId: project.id, turns: [...before, { role: 'user', text }] }, async (call: PlannerInvocation) => {
    prompts.push(call.stdin);
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Gut.', basis: 'talk', organizeGoal: '', citedSourceIds: [], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], ...answer }));
  });
  const keep = (what: string, why = '', replaces: string[] = []) => keepDecision(store, { projectId: project.id, what, why, replaces, language: 'de' });
  const known = () => JSON.parse(/^Decisions: (.+)$/mu.exec(prompts.at(-1)!)?.[1] ?? 'null') as Record<string, unknown> | null;
  return { store, project, card, prompts, say, keep, known };
}
const asked = [{ role: 'user' as const, text: 'Was fehlt noch für die Karte Shop?' }, { role: 'assistant' as const, text: 'Womit zahlt man im Shop, mit Coins oder mit Robux?' }];
const coins = { decision: 'Im Shop zahlt man mit Coins.', reason: 'Kinder sollen kein Geld ausgeben.', words: 'Mit Coins, Kinder sollen kein Geld ausgeben', replaces: [], cards: ['C1'] };
const secret = 'ghp_' + 'a'.repeat(36);

it('takes what the person decides in the chat as a draft, with one call, and tells the manager at once', async () => {
  const { store, project, card, prompts, say, known } = fixture();
  const reply = await say('Mit Coins, Kinder sollen kein Geld ausgeben.', { newDecisions: [coins] }, asked);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('put it into newDecisions');
  expect(known()).toBeNull();
  // The words of the person are what this answer rests on.
  expect(reply.unproven).toBeUndefined();
  expect(reply.decisions).toMatchObject([{ what: coins.decision, why: coins.reason, words: coins.words, replaces: [], cards: [{ id: card.id, title: 'Shop mit Preisen' }] }]);
  expect(projectDecisions(store, project.id)).toMatchObject({ current: [], drafts: reply.decisions! });

  await say('Welche Karte ist die nächste?');
  expect(known()).toEqual({ waiting: [{ decision: coins.decision, reason: coins.reason }] });
  decideDecisionDraft(store, { projectId: project.id, id: reply.decisions![0]!.id, keep: true, language: 'de' });
  await say('Welche Karte ist die nächste?');
  expect(known()).toEqual({ current: [{ id: 'D1', decision: coins.decision, reason: coins.reason, at: new Date().toISOString().slice(0, 10), cards: ['Shop mit Preisen'] }] });
});

it('replaces an earlier decision that the manager names by its number, once the person agrees', async () => {
  const { store, project, say, keep, known } = fixture();
  keep('Der Shop liegt am Eingang.');
  const old = keep('Im Shop zahlt man mit Robux.');
  const reply = await say('Doch lieber Coins im Shop.', { newDecisions: [{ ...coins, reason: '', words: 'Doch lieber Coins im Shop', replaces: ['D1', 'D9', 'C1'], cards: ['C7', 'Shop'] }] });
  expect(known()).toMatchObject({ current: [{ id: 'D1', decision: old.what }, { id: 'D2' }] });
  expect(reply.decisions).toMatchObject([{ replaces: [{ id: old.id, what: old.what }], cards: [] }]);
  decideDecisionDraft(store, { projectId: project.id, id: reply.decisions![0]!.id, keep: true, language: 'de' });
  await say('Womit zahlt man im Shop?');
  expect(known()).toMatchObject({ current: [{ decision: coins.decision }, { decision: 'Der Shop liegt am Eingang.' }], before: [{ decision: old.what, replacedBy: coins.decision }] });
});

it('answers from a decision and links it', async () => {
  const { store, project, say, keep } = fixture();
  const note = keep('Im Shop zahlt man mit Coins.');
  const reply = await say('Womit zahlt man im Shop?', { answer: 'Mit Coins (D1).', basis: 'project', citedSourceIds: ['D1'] });
  expect(reply).toMatchObject({ basis: 'project', answer: 'Mit Coins („Im Shop zahlt man mit Coins.“).', sources: [{ kind: 'decision', sourceId: note.id, title: note.what }] });
  expect(reply.supplied!.items).toContainEqual(expect.objectContaining({ kind: 'decision', sourceId: note.id }));
  // Both survive with the conversation.
  const thread = saveProjectChatThread(store, { projectId: project.id, id: null, turns: [{ role: 'user', text: 'Womit?' }, { role: 'assistant', text: reply.answer, sources: reply.sources, decisions: ['draft-id'] }] });
  expect(getProjectChatThread(store, { projectId: project.id, id: thread.id }).turns[1]).toMatchObject({ sources: [{ kind: 'decision', sourceId: note.id }], decisions: ['draft-id'] });
  expect(() => saveProjectChatThread(store, { projectId: project.id, id: null, turns: [{ role: 'user', text: 'Womit?' }, { role: 'assistant', text: 'So.', decisions: ['a', 'b', 'c'] }] })).toThrow('Invalid project chat decisions');
});

it('believes only the last message, reads a plain yes as an answer, and leaves out what is broken', async () => {
  const { say } = fixture();
  expect((await say('Und die nächste Karte?', { newDecisions: [{ ...coins, words: 'Mit Coins' }] }, [...asked, { role: 'user', text: 'Mit Coins.' }, { role: 'assistant', text: 'Gut.' }])).decisions).toBeUndefined();
  for (const newDecisions of [undefined, null, 'x', [null], [{ decision: 'Ohne Beleg.' }], [{ ...coins, words: 4 }], [{ ...coins, cards: 'C1' }]])
    expect((await say('Welche Karte ist die nächste?', { newDecisions }, asked)).answer).toBe('Gut.');
  expect((await say('Ja', { newDecisions: [{ ...coins, reason: '', words: 'Ja' }] }, [asked[0]!, { role: 'assistant', text: 'Sollen wir im Shop Coins nehmen?' }])).decisions).toMatchObject([{ what: coins.decision, words: 'Ja' }]);
});

it('does not make the same words a rule and a decision', async () => {
  const { say } = fixture();
  const reply = await say('Nein, Preise im Projekt immer in Coins.', { suggestedRules: [{ rule: 'Preise stehen immer in Coins.', words: 'Preise im Projekt immer in Coins' }], newDecisions: [{ ...coins, words: 'Preise im Projekt immer in Coins' }] }, asked);
  expect(reply.rules).toHaveLength(1);
  expect(reply.decisions).toBeUndefined();
});

it('keeps recognizable credentials and what does not fit on this device', async () => {
  const { store, project, prompts, say, keep, known } = fixture();
  store.saveNote({ projectId: project.id, title: 'Der Schlüssel', body: secret, tags: ['entscheidung'], links: [] });
  const old = keep('Der Brunnen steht in der Mitte.');
  for (let index = 0; index < 45; index++) keep(`Beet ${index} bekommt eine eigene Farbe.`);
  await say('Wo steht der Brunnen im Projekt?');
  expect(prompts.at(-1)).not.toContain(secret);
  expect(known()).toMatchObject({ current: expect.arrayContaining([expect.objectContaining({ decision: old.what })]), unlisted: 7 });
  expect((known() as { current: unknown[] }).current).toHaveLength(40);
});

it('knows nothing about decisions in a general conversation, and in a private one about a team project', async () => {
  const { store, project, prompts, say, keep, known } = fixture();
  keep('Im Shop zahlt man mit Coins.');
  await say('Hallo', { newDecisions: [{ ...coins, words: 'Hallo' }] });
  expect(prompts[0]).toContain('Leave newDecisions empty.');
  expect(prompts[0]).not.toContain('Coins');
  store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
  store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id);
  expect((await say('Mit Coins, Kinder sollen kein Geld ausgeben.', { newDecisions: [coins] }, asked)).decisions).toBeUndefined();
  expect(known()).toBeNull();
  expect(prompts.at(-1)).toContain('Leave newDecisions empty.');
});
