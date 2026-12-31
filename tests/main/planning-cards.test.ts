import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { MAX_PLANNING_CONTEXT_CARDS } from '../../src/main/project-card-context';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { discussTaskDraft } from '../../src/main/task-draft';
import { proposeWorkflow } from '../../src/main/workflow-planner';

const wish = 'We need a page for a forgotten password';
const fitting = 'Reset a forgotten password';

function board(titles: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-cards-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic', path: root }), columnId = store.snapshot(project.id).columns[0]!.id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const ids = store.db.transaction(() => titles.map(title => store.createCard({ projectId: project.id, columnId, title }).id))();
  return { store, projectId: project.id, columnId, ids };
}
type Board = ReturnType<typeof board>;

const questions = {
  'a proposed workflow': async ({ store, projectId, columnId, ids }: Board) => {
    let prompt = '';
    const answer = await proposeWorkflow(store, { projectId, request: wish }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ title: 'Password', explanation: `Builds on [card:${ids.at(-1)}].`, cards: [{ title: 'Page', description: 'Show it.' }], columnIds: [columnId] }));
    });
    expect(answer.explanation).toContain(ids.at(-1));
    return prompt;
  },
  'a discussed task': async ({ store, projectId }: Board) => {
    let prompt = '';
    await discussTaskDraft(store, { projectId, turns: [{ role: 'user', text: wish }, { role: 'assistant', text: 'For whom?' }, { role: 'user', text: 'For everybody.' }] }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'This exists already.', ready: false, specTitle: '', specDescription: '' }));
    });
    return prompt;
  },
};
const numbered = (count: number) => Array.from({ length: count }, (_, i) => `Task number ${i + 1}.`);

it.each(Object.entries(questions))('%s knows every active card and names the fitting one first', async (_name, ask) => {
  const found = board(['Task that is put away', ...numbered(39), fitting]);
  found.store.setCardArchived({ id: found.ids[0]!, archived: true });
  const prompt = await ask(found);
  for (const title of [...numbered(39), fitting]) expect(prompt).toContain(title);
  expect(prompt.indexOf(fitting)).toBeLessThan(prompt.indexOf('Task number 1.'));
  expect(prompt).toContain('(40 of 40, ');
  expect(prompt).not.toContain('put away');
  expect(prompt).not.toContain('kept back');
});

it.each(Object.entries(questions))('%s keeps the fitting card of a very large project and says that others are missing', async (_name, ask) => {
  const prompt = await ask(board([...numbered(MAX_PLANNING_CONTEXT_CARDS + 4), fitting]));
  expect(prompt).toContain(fitting);
  expect(prompt).toContain(`(${MAX_PLANNING_CONTEXT_CARDS} of ${MAX_PLANNING_CONTEXT_CARDS + 5}, `);
  expect(prompt).not.toContain(`Task number ${MAX_PLANNING_CONTEXT_CARDS}.`);
});

it.each(Object.entries(questions))('%s keeps back a title with an access key, works without it and lets the person know', async (_name, ask) => {
  const key = 'sk-' + 'X'.repeat(25), prompt = await ask(board([`Renew ${key}`, fitting]));
  expect(prompt).not.toContain(key);
  expect(prompt).toContain('(1 of 2, ');
  expect(prompt).toContain('1 kept back because the title holds an access key or a private path, tell the user once');
});
