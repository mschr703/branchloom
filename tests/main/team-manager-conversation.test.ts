import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-conversation-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic harbour', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: null, effort: null,
    initiative: 'attentive', expectedRevision: 0 });
  const card = (title: string, description = '') => store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title, description });
  /** Runs the real request path. Only the external CLI process is replaced. */
  const ask = async (question: string, answer: string, change: { citedCardIds?: string[] } = {}) => {
    const source = postTeamProjectMessage(store, { credential: owner.credential, projectId: project.id,
      mutationId: randomUUID(), body: question }).message;
    let prompt = '';
    const { reply } = await requestTeamManagerReply(store, { credential: owner.credential, projectId: project.id,
      sourceMessageId: source.id, question, mutationId: randomUUID() }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ answer, citedMessageIds: [source.id], citedCardIds: [], ...change }));
    });
    return { reply, prompt };
  };
  return { card, ask };
}

it.each(['Was ist eine gute Roadmap für ein kleines Spiel?', 'Erklär mir allgemein, was ein Projektplan ist.', 'What is a good plan for learning to draw?'])
('answers the general question "%s" without demanding a project card', async question => {
  const f = fixture();
  f.card('Steg');
  const { reply, prompt } = await f.ask(question, 'Allgemein gilt: Fang klein an.');
  expect(reply).toMatchObject({ body: 'Allgemein gilt: Fang klein an.', citedCards: [] });
  expect(prompt).not.toContain('complete compact inventory');
});

it('tells the manager to use the language of the question instead of always German', async () => {
  const { prompt } = await fixture().ask('How does an inventory work?', 'In general, it stores items.');
  expect(prompt).not.toContain('Reply in German');
  expect(prompt).toContain('in the language of the team question');
});
