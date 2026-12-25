import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { discussProject } from '../../src/main/project-chat';
import { removeFolder } from '../../src/main/remove-folder';
import { addStarterRules, listReviewRules } from '../../src/main/review-rules';
import { decideRuleSuggestion, openRuleSuggestions } from '../../src/main/rule-suggestions';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-rules-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Garden', path: root });
  store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show prices' });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const prompts: string[] = [];
  const say = (text: string, answer: Record<string, unknown>, before: { role: 'user' | 'assistant'; text: string }[] = []) => discussProject(store, { projectId: project.id, turns: [...before, { role: 'user', text }] }, async (call: PlannerInvocation) => {
    prompts.push(call.stdin);
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Mache ich.', basis: 'talk', organizeGoal: '', citedSourceIds: [], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], ...answer }));
  });
  return { store, project, prompts, say };
}
const earlier = [{ role: 'user' as const, text: 'Leg eine Karte für den Shop an.' }, { role: 'assistant' as const, text: 'Hier ist der Entwurf auf Englisch.' }];
const secret = 'ghp_' + 'a'.repeat(36);
const rule = { rule: 'Karten sind immer auf Deutsch.', words: 'schreib Karten immer auf Deutsch' };

it('takes a correction of the manager as a draft of a rule, with one call', async () => {
  const { store, project, prompts, say } = fixture();
  const reply = await say('Nein, schreib Karten immer auf Deutsch.', { suggestedRules: [rule] }, earlier);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('suggestedRules');
  expect(reply.rules).toMatchObject([{ body: rule.rule, words: rule.words, source: 'manager', cardId: null }]);
  expect(openRuleSuggestions(store, project.id)).toEqual(reply.rules);
  expect(listReviewRules(store, project.id)).toEqual([]);
});

it('takes the words only from the last message of the person, and nothing that is broken', async () => {
  const { store, project, say } = fixture();
  expect((await say('Passt so.', { suggestedRules: [{ rule: 'Alles auf Englisch.', words: 'Entwurf auf Englisch' }] }, earlier)).rules).toBeUndefined();
  for (const suggestedRules of [undefined, null, 'x', [null], [{ rule: 'Ohne Beleg.' }], [{ rule: 3, words: 4 }]]) expect((await say('Welche Karte ist die nächste?', { suggestedRules }, earlier)).answer).toBe('Mache ich.');
  expect(openRuleSuggestions(store, project.id)).toEqual([]);
});

it('tells the manager the accepted rules, never a draft or one that is switched off', async () => {
  const { store, project, prompts, say } = fixture();
  await say('Nein, schreib Karten immer auf Deutsch.', { suggestedRules: [rule] }, earlier);
  await say('Welche Karte ist die nächste?', {});
  expect(prompts.at(-1)).not.toContain(rule.rule);
  expect(prompts.at(-1)).not.toContain('Project rules from the user');
  decideRuleSuggestion(store, { projectId: project.id, id: openRuleSuggestions(store, project.id)[0]!.id, accept: true });
  addStarterRules(store, { projectId: project.id, rules: [`Nimm immer ${secret}.`] });
  await say('Welche Karte ist die nächste?', {});
  expect(prompts.at(-1)).toContain(`Project rules from the user:\n- ${rule.rule}`);
  expect(prompts.at(-1)).not.toContain(secret);
});

it('stays quiet in a general conversation, which knows nothing about the project', async () => {
  const { store, project, prompts, say } = fixture();
  await say('Hallo', { suggestedRules: [{ rule: 'Immer grüßen.', words: 'Hallo' }] });
  expect(prompts[0]).toContain('Leave suggestedRules empty');
  expect(openRuleSuggestions(store, project.id)).toEqual([]);
});
