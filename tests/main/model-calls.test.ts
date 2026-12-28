import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beginModelCall, callProfile, readModelCalls, withModelCalls, withSpecialistCall } from '../../src/main/model-calls';
import { StudioStore } from '../../src/main/store';
import { USAGE_DAYS } from '../../src/shared/usage';
import { executePlanner } from '../../src/main/workflow-planner';

const since = () => new Date(Date.now() - 86_400_000).toISOString();
const tokens = { inputTokens: 900, cachedInputTokens: 300, outputTokens: 40 };

describe('model calls outside of agent runs', () => {
  let root: string;
  let store: StudioStore;
  let projectId: string;
  const calls = () => store.usageSessions({ projectId, since: since() }).calls;
  /** Stands in for the Codex CLI: `exec` is a script file, so that Node runs it with the arguments of the real call. */
  const codex = (script: string) => {
    writeFileSync(join(root, 'exec'), script);
    return (stdin?: string) => executePlanner({ executable: process.execPath, args: ['exec', '--ephemeral', '-'], cwd: root, outputPath: join(root, 'reply.json'), stdin });
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-model-calls-'));
    mkdirSync(join(root, 'project'));
    store = new StudioStore(join(root, 'studio.sqlite'));
    projectId = store.createProject({ name: 'Calls', path: join(root, 'project') }).id;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('stores numbers, purpose and outcome of a call for the project that asked', async () => {
    await withModelCalls(store.db, 'discussProject', { projectId, question: 'PRIVATE QUESTION' }, async () => {
      const call = beginModelCall();
      await new Promise(resolve => setTimeout(resolve, 20));
      call.end(true, tokens);
      call.end(false, null); // a second end changes nothing
    });
    await withModelCalls(store.db, 'discussIdea', { projectId }, async () => beginModelCall().end(false, null));
    const [failed, answered] = calls()!.sort((a, b) => a.purpose.localeCompare(b.purpose));
    expect(answered).toMatchObject({ purpose: 'manager', completed: true, tokens });
    expect(answered!.durationMs).toBeGreaterThanOrEqual(15);
    expect(failed).toMatchObject({ purpose: 'ideas', completed: false });
    expect(failed!.tokens).toBeUndefined();
    expect(JSON.stringify(calls())).not.toMatch(/PRIVATE|discussProject/);
  });

  it('counts nothing without a project, for an unknown project or outside a request', async () => {
    beginModelCall().end(true, tokens);
    await withModelCalls(store.db, 'discussProject', undefined, async () => beginModelCall().end(true, tokens));
    await withModelCalls(store.db, 'discussProject', { projectId: 'elsewhere' }, async () => beginModelCall().end(true, tokens));
    expect(calls()).toEqual([]);
    await withModelCalls(store.db, 'somethingNew', projectId, async () => beginModelCall().end(true, tokens));
    expect(calls()).toMatchObject([{ purpose: 'other' }]);
  });

  it('counts a delegated design consultation once, keeping the exact profile at each launch and the manager separate', async () => {
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' });
    const manager = store.saveAgent({ name: 'Lead', kind: 'codex', role: 'management', command: 'codex', args: [], model: null, enabled: true });
    const designer = store.saveAgent({ ...manager, id: undefined, name: 'Artist', role: 'design', model: 'profile-model' });
    const other = store.saveAgent({ ...manager, id: undefined, name: 'Planner', role: 'planning', kind: 'claude', command: 'claude' });
    await withModelCalls(store.db, 'startDeviceManager', { projectId, question: 'PRIVATE BODY', agentId: 'PRIVATE FORGED' }, async () => {
      await withSpecialistCall('design', card.id, async () => {
        const selected = callProfile(designer, 'chosen-model');
        const call = beginModelCall(selected);
        selected.name = 'Edited during the call';
        store.saveAgent({ ...designer, name: 'Renamed', role: 'research', model: 'replacement' });
        await Promise.resolve();
        call.end(true, tokens);
        call.end(false, null);
      });
      beginModelCall(manager).end(true, { inputTokens: 10, cachedInputTokens: null, outputTokens: 3 });
    });
    withModelCalls(store.db, 'proposeWorkflow', { projectId, cardId: 'PRIVATE UNVERIFIED' }, () => beginModelCall(other).end(false, null));
    const history = calls()!;
    expect(history).toHaveLength(3);
    expect(history.find(call => call.purpose === 'design')).toMatchObject({ agentId: designer.id, agentName: 'Artist', provider: 'codex',
      role: 'design', model: 'chosen-model', cardId: card.id, tokens });
    const own = history.find(call => call.purpose === 'manager')!;
    expect(own).toMatchObject({ agentId: manager.id, provider: 'codex', role: 'management', tokens: { inputTokens: 10 } });
    expect(own.cardId).toBeUndefined();
    expect(own.model).toBeUndefined();
    const failed = history.find(call => call.purpose === 'planning')!;
    expect(failed).toMatchObject({ provider: 'claude', agentName: 'Planner', completed: false });
    expect(failed.tokens).toBeUndefined();
    expect(history.reduce((sum, call) => sum + (call.tokens?.inputTokens ?? 0), 0)).toBe(910);
    expect(JSON.stringify(store.db.prepare('SELECT * FROM model_calls').all())).not.toMatch(/PRIVATE|Renamed|replacement/);
  });

  it('keeps direct starts out of model calls and never attributes old receipts to a later profile', () => {
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' });
    const agent = store.saveAgent({ name: 'First', kind: 'codex', role: 'coding', command: 'codex', args: [], model: null, enabled: true });
    const start = () => withModelCalls(store.db, 'startSession', { projectId, cardId: card.id }, () => {
      const session = store.createSession({ cardId: card.id, agentId: agent.id });
      store.finishSession(session.id, 'exited', 0);
      return session.id;
    });
    const old = start();
    withModelCalls(store.db, 'discussProject', { projectId }, () => beginModelCall(agent).end(true, tokens));
    // Recreate both earlier schemas. A restart may add fields but cannot reconstruct old identities.
    for (const column of ['agent_id', 'agent_name', 'agent_role', 'provider', 'model', 'card_id'])
      store.db.exec('ALTER TABLE model_calls DROP COLUMN ' + column);
    store.db.exec('ALTER TABLE session_usage_origins DROP COLUMN agent_name; ALTER TABLE session_usage_origins DROP COLUMN agent_role');
    store.close();
    store = new StudioStore(join(root, 'studio.sqlite'));
    const fresh = start();
    store.saveAgent({ ...agent, name: 'Later', role: 'review' });
    const page = store.usageSessions({ projectId, since: since() });
    expect(page.sessions).toHaveLength(2);
    expect(page.sessions.find(run => run.id === fresh)).toMatchObject({ agentId: agent.id, agentName: 'First', role: 'coding' });
    expect(page.sessions.find(run => run.id === old)?.agentName).toBeUndefined();
    expect(page.calls).toHaveLength(1);
    expect(page.calls![0]).toMatchObject({ purpose: 'manager', tokens });
    for (const field of ['agentId', 'agentName', 'role', 'provider', 'model', 'cardId']) expect(page.calls![0]).not.toHaveProperty(field);
  });

  it('keeps requests that overlap with their own project and purpose', async () => {
    const second = store.createProject({ name: 'Second', path: root }).id;
    await Promise.all([[projectId, 'discussProject'], [second, 'proposeWorkflow']].map(([id, name]) =>
      withModelCalls(store.db, name!, { projectId: id }, async () => {
        const call = beginModelCall();
        await new Promise(resolve => setTimeout(resolve, 10));
        call.end(true, tokens);
      })));
    expect(calls()).toMatchObject([{ purpose: 'manager' }]);
    expect(readModelCalls(store.db, second, since())).toMatchObject([{ purpose: 'planning' }]);
  });

  it('drops entries that no view can show any more', async () => {
    store.db.prepare(`INSERT INTO model_calls (project_id, purpose, started_at, duration_ms, completed) VALUES (?, 'manager', ?, 5, 1)`)
      .run(projectId, new Date(Date.now() - (USAGE_DAYS + 1) * 86_400_000).toISOString());
    await withModelCalls(store.db, 'discussProject', { projectId }, async () => beginModelCall().end(true, null));
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM model_calls').get()).toEqual({ count: 1 });
  });

  it('reads the tokens that Codex reports and passes the prompt on unchanged', async () => {
    const run = codex(`let input = ''; process.stdin.on('data', part => input += part).on('end', () => {
      require('node:fs').writeFileSync('reply.json', JSON.stringify({ input, args: process.argv.slice(2) }));
      console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'x'.repeat(3_000_000) } }));
      console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 900, cached_input_tokens: 300, output_tokens: 40 } }));
      console.error('y'.repeat(3_000_000));
    });`);
    await withModelCalls(store.db, 'discussProject', { projectId }, () => run('Frage äöü'));
    const reply = JSON.parse((await import('node:fs')).readFileSync(join(root, 'reply.json'), 'utf8'));
    expect(reply).toEqual({ input: 'Frage äöü', args: ['--json', '--ephemeral', '-'] });
    expect(calls()).toMatchObject([{ completed: true, tokens }]);
  });

  it('counts a failed call once and keeps its error', async () => {
    const run = codex('process.exit(3)');
    await expect(withModelCalls(store.db, 'discussProject', { projectId }, () => run())).rejects.toThrow('Workflow agent failed or timed out (3)');
    await expect(withModelCalls(store.db, 'discussProject', { projectId }, () =>
      executePlanner({ executable: join(root, 'missing'), args: ['exec'], cwd: root, outputPath: '' }))).rejects.toThrow('(ENOENT)');
    expect(calls()).toMatchObject([{ completed: false }, { completed: false }]);
  });
});
