import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { discussDesign } from '../../src/main/design-discussion';
import { conversationAgent } from '../../src/main/conversation-agent';
import { approvedDesignContext, decideDesignGuide, designGuide } from '../../src/main/design-guide';
import { decideProjectStyle } from '../../src/main/project-style';
import { SessionRunner } from '../../src/main/cli';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-guide-')); roots.push(root);
  const db = join(root, 'studio.sqlite');
  const store = new StudioStore(db);
  const project = store.createProject({ name: 'Synthetic market', path: root });
  const agent = store.saveAgent({ name: 'Fixture', kind: 'codex', command: process.execPath,
    args: ['--dangerously-bypass-approvals-and-sandbox'], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: 'low' });
  const key = { projectId: project.id, workspaceId: null, expectedRevision: 0 };
  const draft = { text: 'Klare Umrisse.', requestScreenshot: false };
  return { root, db, store, project, key, draft };
}

it('keeps a local profile separate per project and role over restart and explicitly restores the workflow fallback', async () => {
  const { root, db, store, project } = fixture();
  const fallback = store.workflowAgentSettings();
  const second = mkdtempSync(join(tmpdir(), 'branchloom-other-')); roots.push(second);
  const other = store.createProject({ name: 'Other project', path: second });
  const agent = store.saveAgent({ name: 'Artist', kind: 'codex', command: process.execPath, args: [], model: 'visual', enabled: true });
  const invalid = store.saveAgent({ name: 'Disabled', kind: 'codex', command: process.execPath, args: [], model: null, enabled: false });
  const key = { projectId: project.id, role: 'design' as const };
  try {
    expect((await conversationAgent(store, {} as never, key)).settings).toEqual(fallback);
    await conversationAgent(store, {} as never, key, agent.id);
    await expect(conversationAgent(store, {} as never, key, invalid.id)).rejects.toThrow('aktives Profil');
    const claude = store.agents().find(item => item.kind === 'claude')!, gemini = store.agents().find(item => item.kind === 'gemini')!;
    expect((await conversationAgent(store, {} as never, { ...key, role: 'ideas' }, claude.id)).settings.agentId).toBe(claude.id);
    await expect(conversationAgent(store, {} as never, { ...key, role: 'ideas' }, gemini.id)).rejects.toThrow('aktives Profil');
    await conversationAgent(store, {} as never, { ...key, role: 'ideas' }, null);
    expect((await conversationAgent(store, {} as never, { ...key, role: 'ideas' })).settings).toEqual(fallback);
    expect((await conversationAgent(store, {} as never, { ...key, projectId: other.id })).settings).toEqual(fallback);
    expect(store.project(project.id).path).toBe(root);
    expect(store.workflowAgentSettings()).toEqual(fallback);
  } finally { store.close(); }
  const reopened = new StudioStore(db);
  try {
    expect((await conversationAgent(reopened, {} as never, key)).settings).toEqual({ agentId: agent.id, model: null, effort: null });
    expect((await conversationAgent(reopened, {} as never, key, null)).settings).toEqual(fallback);
    expect(reopened.workflowAgentSettings()).toEqual(fallback);
  } finally { reopened.close(); }
});

it('remembers a project design model and level independently and sends them only to that conversation', async () => {
  const { db, store, project, key, draft, root } = fixture();
  const fallback = store.workflowAgentSettings();
  const scope = { projectId: project.id, role: 'design' } as const;
  const settings = { model: 'visual', effort: 'high' as const };
  const catalog = (levels: string[]) => writeFileSync(join(root, 'models_cache.json'), JSON.stringify({
    fetched_at: new Date().toISOString(), models: [{ slug: settings.model, supported_reasoning_levels: levels.map(effort => ({ effort })) }],
  }));
  catalog(['low', 'high']);
  vi.stubEnv('CODEX_HOME', root);
  try {
    await conversationAgent(store, {} as never, scope, fallback.agentId, settings);
    await expect(conversationAgent(store, {} as never, scope, fallback.agentId, { effort: 'invalid' as never })).rejects.toThrow('Stufe');
  } finally { store.close(); }
  const reopened = new StudioStore(db);
  try {
    expect((await conversationAgent(reopened, {} as never, scope)).settings).toEqual({ agentId: fallback.agentId, ...settings });
    expect((await conversationAgent(reopened, {} as never, { ...scope, role: 'ideas' })).settings).toEqual(fallback);
    await discussDesign(reopened, { ...key, draft, question: 'Welche Richtung?' }, async call => {
      expect(call.args).toEqual(expect.arrayContaining(['--model', 'visual', 'model_reasoning_effort="high"', 'read-only']));
      expect(call.args).not.toContain('synthetic');
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Ruhe.', rules: 'Große Formen.' }));
    });
    await expect(conversationAgent(reopened, {} as never, scope, fallback.agentId, { ...settings, effort: 'xhigh' })).rejects.toThrow('Stufe');
    catalog(['low']);
    const execute = vi.fn();
    await expect(discussDesign(reopened, { ...key, expectedRevision: 1, draft, question: 'Noch einmal?' }, execute)).rejects.toThrow('Stufe');
    expect(execute).not.toHaveBeenCalled();
    expect((await conversationAgent(reopened, {} as never, scope, null)).settings).toEqual(fallback);
  } finally { reopened.close(); }
});

it('discards an in-flight reply when a different design agent is selected', async () => {
  const { store, key, draft, project } = fixture();
  try {
    const next = store.saveAgent({ name: 'Other', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    const input = { ...key, draft, question: 'Welche Richtung?' };
    await expect(discussDesign(store, input, async call => {
      await conversationAgent(store, {} as never, { projectId: project.id, role: 'design' }, next.id);
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Old reply.', rules: 'Obsolete.' }));
    })).rejects.toThrow('geändert');
    expect(designGuide(store, project.id).history).toHaveLength(0);
  } finally { store.close(); }
});

it('keeps bounded design dialogue separate from approvals and preserves it on restart', async () => {
  const { root, db, store, key, draft } = fixture();
  writeFileSync(join(root, 'README.md'), 'Warm light in the arcade');
  writeFileSync(join(root, '.env'), 'Never use this');
  const guide = await discussDesign(store, { ...key, draft, question: 'Welche Richtung?' }, async call => {
    expect(call.cwd).not.toBe(root);
    expect(call.args).toEqual(expect.arrayContaining(['read-only', '--ignore-user-config', '--ephemeral', '--model', 'synthetic']));
    expect(call.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(call.stdin).toContain('Warm light');
    expect(call.stdin).not.toContain('Never use this');
    writeFileSync(call.outputPath, JSON.stringify({ reply: 'Was ist aus der Ferne sichtbar?', rules: 'Große Formen.' }));
  });
  expect(guide.draft).toEqual({ text: 'Große Formen.', requestScreenshot: false });
  expect(guide.history[0]).toMatchObject({ askedAt: expect.any(String), repliedAt: expect.any(String) });
  expect(approvedDesignContext(store, key.projectId)).toBe('');
  await discussDesign(store, { ...key, expectedRevision: 1, draft: guide.draft, question: 'Helle Dächer.' }, async call => {
    expect(call.stdin).toContain('aus der Ferne');
    expect(call.stdin).not.toMatch(/askedAt|repliedAt/);
    writeFileSync(call.outputPath, JSON.stringify({ reply: 'Ein heller Dachrand.', rules: 'Große Formen. Helle Dächer.' }));
  });
  decideDesignGuide(store, { ...key, expectedRevision: 2, action: 'approve' });
  decideDesignGuide(store, { ...key, expectedRevision: 3, action: 'save', draft });
  store.close();
  const second = new StudioStore(db);
  try {
    expect(designGuide(second, key.projectId)).toMatchObject({ revision: 4, draft, approved: { revision: 3 } });
    expect(designGuide(second, key.projectId).history).toHaveLength(2);
    expect(designGuide(second, key.projectId).history[0]).toEqual(guide.history[0]);
    const context = approvedDesignContext(second, key.projectId);
    expect(context).toContain('Helle Dächer.');
    expect(context).not.toMatch(/Klare Umrisse|Welche Richtung|Warm light|screenshot/);
    decideDesignGuide(second, { ...key, expectedRevision: 4, action: 'revoke' });
    expect(approvedDesignContext(second, key.projectId)).toBe('');
  } finally { second.close(); }
});

it('talks about the design with the style of the project in mind', async () => {
  const { store, key, draft } = fixture();
  try {
    decideProjectStyle(store, { projectId: key.projectId, action: 'useStyle', expectedRevision: 0,
      card: { summary: 'Toy harbour at dusk', colours: [], shapes: '', detail: '', avoid: '', examples: [] } });
    await discussDesign(store, { ...key, draft, question: 'Welche Schrift?' }, async call => {
      expect(call.stdin).toContain('Toy harbour at dusk');
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Eine runde.', rules: '' }));
    });
  } finally { store.close(); }
});

it('keeps design suggestions and unsaved capture settings out of persisted rules until a decision', async () => {
  const { store, key, draft } = fixture();
  try {
    decideDesignGuide(store, { ...key, action: 'save', draft });
    const approved = decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    const preview = await discussDesign(store, { ...key, expectedRevision: 2, previewChanges: true,
      question: 'More contrast?', draft: { text: 'Unsaved changes', requestScreenshot: true } }, async call => {
      expect(call.stdin).toContain('Unsaved changes');
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Try darker ink.', rules: 'High contrast.' }));
    });
    expect(preview.suggestedText).toBe('High contrast.');
    const stored = designGuide(store, key.projectId);
    expect(stored).toMatchObject({ revision: 3, approved: approved.approved, draft, history: [{ reply: 'Try darker ink.' }] });
    expect(stored).not.toHaveProperty('suggestedText');
    expect(approvedDesignContext(store, key.projectId)).not.toContain('High contrast.');
    expect(() => decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 2, draft })).toThrow('geändert');
  } finally { store.close(); }
});

it('blocks injected approvals, private paths, stale replies and silent expansion to a team', async () => {
  const { store, key, draft } = fixture();
  const input = { ...key, draft, question: 'Welche Richtung?' };
  try {
    await expect(discussDesign(store, input, async call => writeFileSync(call.outputPath,
      JSON.stringify({ reply: 'Ok', rules: 'Blue', approved: true })))).rejects.toThrow('gültige Antwort');
    expect(() => decideDesignGuide(store, { ...key, action: 'save', draft: { ...draft, text: posix.join('/home', key.projectId, 'sample.md') } })).toThrow('gesperrt');
    await expect(discussDesign(store, input, async call => {
      decideDesignGuide(store, { ...key, action: 'save', draft });
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Late', rules: 'Stale' }));
    })).rejects.toThrow('geändert');
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    expect(approvedDesignContext(store, key.projectId)).toContain(draft.text);
    createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: key.projectId, ownerName: 'Owner' });
    expect(approvedDesignContext(store, key.projectId)).toBe('');
    expect(() => decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 2 })).toThrow('geändert');
  } finally { store.close(); }
});

it('delivers only compact approved rules to an ordinary card CLI and records the source', async () => {
  const { root, store, key, draft } = fixture();
  const card = store.createCard({ projectId: key.projectId, columnId: store.snapshot(key.projectId).columns[0]!.id, title: 'Getränkeautomat' });
  decideDesignGuide(store, { ...key, action: 'save', draft: { ...draft, requestScreenshot: true } });
  decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
  const script = join(root, 'capture.cjs'), target = join(root, 'prompt.txt');
  writeFileSync(script, 'require("node:fs").writeFileSync(process.argv[3], process.argv[2]);');
  const agent = store.saveAgent({ name: 'Capture', kind: 'custom', command: process.execPath, args: [script, '{prompt}', target], model: null, enabled: true });
  let finish!: () => void;
  const ended = new Promise<void>(resolve => { finish = resolve; });
  const runner = new SessionRunner(store, () => undefined, () => finish());
  try {
    const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', directCardStart: true });
    await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error('CLI timeout')), 20_000))]);
    const prompt = readFileSync(target, 'utf8');
    expect(prompt).toContain(card.title);
    expect(prompt).toContain(draft.text);
    expect(prompt).toContain('real screenshot');
    expect(prompt.length).toBeLessThan(1500);
    expect(sessionRunEvidence(store, { projectId: key.projectId, sessionId: session.id }).launch?.sources).toContain('approved-design');
  } finally { runner.dispose(); store.close(); }
});
