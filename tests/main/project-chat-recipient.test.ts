import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { discussIdea } from '../../src/main/ideas';
import { discussProject } from '../../src/main/project-chat';
import { getProjectChatThread, saveProjectChatThread } from '../../src/main/project-chat-history';
import { projectChatSettings, requireProjectRecipient } from '../../src/main/project-chat-recipient';
import { recipientChanged } from '../../src/shared/project-chat';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-recipient-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const first = store.saveAgent({ name: 'First', kind: 'codex', command: process.execPath, args: [], model: 'test-model', enabled: true });
  const settings = store.saveWorkflowAgentSettings({ agentId: first.id, model: null, effort: 'low' });
  const recipientKey = projectChatSettings(store).recipient!.key;
  const input = { projectId, recipientKey, turns: [{ role: 'user' as const, text: 'Hey, wie geht eigentlich XY?' }] };
  return { store, first, settings, input };
}

it('checks the displayed profile, model, effort and command before either private action', async () => {
  const { store, first, settings, input } = fixture();
  const second = store.saveAgent({ ...first, id: undefined, name: 'Second' });
  const execute = vi.fn(async () => { throw Error('unexpected model call'); });
  expect(projectChatSettings(store).recipient).toEqual({ name: 'First', kind: 'codex', key: input.recipientKey,
    model: 'test-model', modelFrom: 'profile', effort: 'low' });
  expect(() => requireProjectRecipient(store, undefined)).toThrow(recipientChanged);
  for (const change of [{ agentId: second.id }, { effort: 'high' as const }, { model: 'other-model' }, { agentId: null }]) {
    store.saveWorkflowAgentSettings({ ...settings, ...change });
    await expect(discussProject(store, input, execute)).rejects.toThrow(recipientChanged);
    await expect(discussIdea(store, { ...input, title: '', body: '', category: 'idea' }, execute)).rejects.toThrow(recipientChanged);
  }
  store.saveWorkflowAgentSettings({ ...settings, model: 'other-model' });
  expect(projectChatSettings(store).recipient).toMatchObject({ model: 'other-model' });
  expect(projectChatSettings(store).recipient).not.toHaveProperty('modelFrom');
  store.saveWorkflowAgentSettings(settings);
  store.saveAgent({ ...first, command: 'changed-codex' });
  await expect(discussProject(store, input, execute)).rejects.toThrow(recipientChanged);
  expect(execute).not.toHaveBeenCalled();
});

it('names the program that answers', () => {
  const { store, first, settings } = fixture();
  store.saveAgent({ ...first, kind: 'claude' });
  expect(projectChatSettings(store).recipient).toMatchObject({ name: 'First', kind: 'claude' });
  store.saveAgent({ ...first, kind: 'antigravity' });
  expect(projectChatSettings(store)).toMatchObject({ agentId: settings.agentId, recipient: null });
});

it('rechecks after asynchronous indexing even if the request was valid on arrival', async () => {
  const { store, settings, input } = fixture();
  const execute = vi.fn(async () => { throw Error('unexpected model call'); });
  requireProjectRecipient(store, input.recipientKey);
  const response = discussProject(store, { ...input, turns: [{ role: 'user', text: 'Was ist in unserem Projekt offen?' }] }, execute);
  store.saveWorkflowAgentSettings({ ...settings, effort: 'high' });
  await expect(response).rejects.toThrow(recipientChanged);
  expect(execute).not.toHaveBeenCalled();
});

it('keeps the recipient out of the model prompt and stores only an opaque key on local replies', async () => {
  const { store, input } = fixture();
  const { projectId, recipientKey } = input;
  const result = await discussProject(store, input, async invocation => {
    expect(invocation.stdin).not.toContain(recipientKey);
    expect(invocation.args).toContain('test-model');
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Was meinst du mit XY?', basis: 'general', organizeGoal: '', citedSourceIds: [],
      suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
  });
  const turns = [...input.turns, { role: 'assistant' as const, text: result.answer, recipientKey }];
  const { id } = saveProjectChatThread(store, { projectId, id: null, turns });
  const loaded = getProjectChatThread(store, { projectId, id });
  expect(loaded.turns[1]!.recipientKey).toBe(recipientKey);
  expect(JSON.stringify(loaded)).not.toContain('test-model');
  expect(() => saveProjectChatThread(store, { projectId, id, turns: [input.turns[0]!,
    { role: 'assistant', text: 'Example', recipientKey: 'not-an-opaque-key' }] })).toThrow('Invalid project chat recipient');
});
