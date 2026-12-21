import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { brainstormIdeas } from '../../src/main/brainstorm';
import { WorkflowPlanSuggestions } from '../../src/main/workflow-plan-suggestion';
import { workflowPlans } from '../../src/main/workflow-plan';

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('discusses a new project and previews an isolated workflow with real Codex', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-conversation-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  try {
    const projectId = store.createProject({ name: 'Synthetic planning board', path: root }).id;
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: 'codex', args: [], enabled: true, model: null });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const text = 'Suggest a feature for a command line tool to count unique words in a text file and print a sorted list.';
    const answer = await brainstormIdeas(store, { projectId, includeProject: true, turns: [{ role: 'user', text }] });
    expect(answer.reply).toBeTruthy();
    expect(answer.features.length).toBeGreaterThan(0);
    expect(store.snapshot(projectId).cards).toHaveLength(0);
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id,
      title: 'Read text files', description: 'Unshared project detail' });
    const service = new WorkflowPlanSuggestions(store, {} as never);
    const idea = answer.features[0]!;
    const result = await service.suggest({ projectId, requestId: randomUUID(), language: 'en', includeTitles: true,
      request: [text, idea.title, idea.body, 'Use the existing Read text files task for file input. Then implement the word counter and test it.'].join('\n') });
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw Error(result.status);
    expect(result.board?.matches.some(item => item.cardId === card.id)).toBe(true);
    expect(result.plan.tasks.length).toBeGreaterThanOrEqual(3);
    expect(result.plan.tasks.at(-1)?.after.length).toBeGreaterThan(0);
    expect(result.plan.tasks.at(-1)?.steps[0]?.role).toBeNull();
    expect(JSON.stringify(result.plan)).not.toContain('Unshared project detail');
    expect(workflowPlans(store, projectId)).toHaveLength(0);
    expect(store.snapshot(projectId).cards).toHaveLength(1);
    expect(store.snapshot(projectId).sessions).toHaveLength(0);
  } finally {
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5 });
  }
}, 210_000);
