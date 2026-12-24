import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beginModelCall, readModelCalls, withModelCalls } from '../../src/main/model-calls';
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
