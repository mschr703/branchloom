import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionRunner } from '../../src/main/cli';
import { codexWithoutHelpers, readOnlyAgent } from '../../src/main/phase-access';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { StudioStore } from '../../src/main/store';
import type { AgentPreset } from '../../src/shared/types';

const mock = vi.hoisted(() => ({
  launches: [] as Array<{ args: string[]; env: Record<string, string> }>,
  launch(_file: string, args: string[], options: { env: Record<string, string> }) {
    this.launches.push({ args, env: options.env });
    const listen = () => ({ dispose() {} });
    return { cols: 100, rows: 30, onData: listen, onExit: listen, write() {}, resize() {}, kill() {} };
  },
}));
vi.mock('node-pty', () => ({ spawn: (...args: Parameters<typeof mock.launch>) => mock.launch(...args) }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: function MockCodexPipeProcess(...args: Parameters<typeof mock.launch>) { return mock.launch(...args); },
}));

const roots: string[] = [];
afterEach(() => vi.unstubAllEnvs());
afterEach(() => { mock.launches.length = 0; for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

const preset = (kind: AgentPreset['kind'], args: string[]): AgentPreset => ({ id: 'a', name: 'Agent', kind, command: 'agent', args, model: null, enabled: true });

function fixture(kind: AgentPreset['kind'], args: string[] = [], access: 'profile' | 'read-only' = 'read-only') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-access-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const [first, , work] = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: first!.id, title: 'Plan the search' });
  const expected = phaseRules(store, work!.id);
  setPhaseRules(store, { projectId: project.id, columnId: work!.id, rules: { ...expected, access }, expected });
  const agent = store.saveAgent({ name: 'Nadia', kind, command: process.execPath, args, model: null, enabled: true });
  servers(root, '[]');
  const bridge = { instructions: () => '\nSEND CARD DETAILS BY HTTP', environment: () => ({ BRANCHLOOM_CARD_METADATA_TOKEN: 'secret' }), revoke() {} };
  const runner = new SessionRunner(store, () => undefined, () => undefined, bridge as never);
  return { root, store, project, card, agent, runner, first: first!, work: work!, enter: () => store.moveCard({ id: card.id, columnId: work!.id }) };
}

/** The agent is Node itself. Asked for `mcp list --json` it runs this file of the project folder. */
const servers = (root: string, output: string) => writeFileSync(join(root, 'mcp'), `process.stdout.write(${JSON.stringify(output)})`);
const personal = JSON.stringify([{ name: 'notes', enabled: true }, { name: 'team files', enabled: false }]);
const helpersOff = ['--disable', 'apps', '--disable', 'plugins'];

describe('a column that only allows reading', () => {
  it('replaces every switch for rights in a Codex profile', () => {
    expect(readOnlyAgent(preset('codex', ['--search', '--sandbox', 'danger-full-access', '-a', 'on-request', '--add-dir', '/data', '-c', 'approval_policy="never"', '-c', 'tools.web_search=true', '--enable', 'apps', '--enable', 'goals', '-c', 'features.plugins=true', '--yolo'])).args)
      .toEqual(['--search', '-c', 'tools.web_search=true', '--enable', 'goals', '--sandbox', 'read-only', '--ask-for-approval', 'never']);
    expect(readOnlyAgent(preset('codex', ['--sandbox=workspace-write', '-s=workspace-write', '-sworkspace-write', '-anever', '--ask-for-approval=never', '--config=sandbox_mode="workspace-write"', '--approve-for-me', '--full-auto', '--dangerously-bypass-approvals-and-sandbox'])).args)
      .toEqual(['--sandbox', 'read-only', '--ask-for-approval', 'never']);
  });

  it('leaves Claude only its reading tools and keeps what the profile already forbids', () => {
    const own = ['--tools=Read,Grep,Glob,WebFetch,WebSearch,AskUserQuestion', '--disallowedTools=mcp__*', '--permission-mode', 'default'];
    expect(readOnlyAgent(preset('claude', ['--dangerously-skip-permissions', '--permission-mode', 'acceptEdits', '--disallowedTools', 'Read(.env)', '--verbose'])).args)
      .toEqual(['--disallowedTools', 'Read(.env)', '--verbose', ...own]);
    expect(readOnlyAgent(preset('claude', ['--tools', 'Bash', 'Read,Edit', '--allow-dangerously-skip-permissions'])).args).toEqual(['--tools=Read', ...own.slice(1)]);
    expect(readOnlyAgent(preset('claude', ['--tools=default', '--permission-mode=bypassPermissions'])).args).toEqual(own);
  });

  it('refuses programs that it cannot keep from writing', () => {
    for (const kind of ['gemini', 'antigravity', 'custom'] as const) expect(() => readOnlyAgent(preset(kind, []))).toThrow('nur Lesen');
  });

  it('starts an interactive and a single run without rights to write, and tells the agent', () => {
    for (const mode of ['interactive', 'one-shot'] as const) {
      const { store, card, agent, runner, enter } = fixture('codex');
      enter();
      runner.start({ cardId: card.id, agentId: agent.id, mode });
      const { args, env } = mock.launches.at(-1)!;
      expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only');
      expect(args).not.toContain('--approve-for-me');
      expect(args.at(-1)).toContain('This column only allows reading.');
      // The sandbox has no network, so these instructions could only fail.
      expect(args.at(-1)).not.toContain('SEND CARD DETAILS');
      expect(env.BRANCHLOOM_CARD_METADATA_TOKEN).toBe('');
      runner.dispose(); store.close();
    }
  });

  it('stays narrow although the project gives workflow steps full access', () => {
    const { store, project, card, agent, runner, enter } = fixture('codex');
    store.db.prepare("INSERT INTO project_codex_workflow_access (project_id, mode, updated_at) VALUES (?, 'full', 'now')").run(project.id);
    enter();
    runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Look around' });
    expect(mock.launches.at(-1)!.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(mock.launches.at(-1)!.args).toContain('read-only');
    runner.dispose(); store.close();
  });

  it('starts nothing with an agent that cannot be kept from writing', () => {
    const { store, card, agent, runner, enter } = fixture('gemini');
    enter();
    expect(() => runner.start({ cardId: card.id, agentId: agent.id })).toThrow('„Nadia“');
    expect(mock.launches).toEqual([]);
    expect(store.latestSession(card.id)).toBeNull();
    runner.dispose(); store.close();
  });

  it('turns off the MCP servers of the personal Codex configuration for this run only', () => {
    vi.stubEnv('SYNTHETIC_UNRELATED_KEY', 'private');
    const { root, store, card, agent, runner, enter } = fixture('codex');
    servers(root, personal);
    enter();
    const first = runner.start({ cardId: card.id, agentId: agent.id });
    expect(mock.launches.at(-1)!.env.SYNTHETIC_UNRELATED_KEY).toBeUndefined();
    expect(mock.launches.at(-1)!.args.slice(0, 6)).toEqual(['-c', 'mcp_servers={notes={enabled=false},"team files"={enabled=false}}', ...helpersOff]);
    store.finishSession(first.id, 'exited', 0);
    // A single run does not load the personal configuration at all.
    runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Look around' });
    expect(mock.launches.at(-1)!.env.SYNTHETIC_UNRELATED_KEY).toBeUndefined();
    expect(mock.launches.at(-1)!.args.slice(0, 4)).toEqual(helpersOff);
    expect(mock.launches.at(-1)!.args).toContain('--ignore-user-config');
    runner.dispose(); store.close();
  });

  it('starts nothing when Codex cannot name its MCP servers', () => {
    for (const output of ['', '{}', '[{"command":"x"}]']) {
      const { root, store, card, agent, runner, enter } = fixture('codex');
      servers(root, output);
      enter();
      expect(() => runner.start({ cardId: card.id, agentId: agent.id })).toThrow('MCP-Server');
      expect(mock.launches).toEqual([]);
      expect(store.latestSession(card.id)).toBeNull();
      runner.dispose(); store.close();
    }
  });

  it('asks Codex with the configuration that the profile adds', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-access-'));
    roots.push(root);
    writeFileSync(join(root, 'codex.cjs'), 'process.stdout.write(JSON.stringify([{ name: process.argv.slice(2).join(" ") }]))');
    expect(codexWithoutHelpers({ executable: process.execPath, prefixArgs: [join(root, 'codex.cjs')] }, ['--search', '-p', 'work', '-c', 'mcp_servers.x.command="y"', '--config=a=1'], root)[1])
      .toBe('mcp_servers={"-p work -c mcp_servers.x.command=\\"y\\" --config=a=1 mcp list --json"={enabled=false}}');
  });

  it('continues a Codex conversation with the rights of the column the card is in now', () => {
    const { root, store, card, agent, runner, first, enter } = fixture('codex');
    servers(root, personal);
    const thread = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    const before = store.createSession({ cardId: card.id, agentId: agent.id });
    store.linkCodexThread(before.id, thread);
    store.finishSession(before.id, 'failed', 1);
    enter();
    vi.stubEnv('SYNTHETIC_UNRELATED_KEY', 'private');
    vi.stubEnv('BRANCHLOOM_STUDIO_TOKEN', 'old-grant');
    const resumed = runner.resumeCodex({ sessionId: before.id });
    expect(mock.launches.at(-1)!.env.SYNTHETIC_UNRELATED_KEY).toBeUndefined();
    expect(mock.launches.at(-1)!.env.BRANCHLOOM_STUDIO_TOKEN).toBe('');
    expect(mock.launches.at(-1)!.args).toEqual(['-c', 'mcp_servers={notes={enabled=false},"team files"={enabled=false}}', ...helpersOff, 'resume', '--sandbox', 'read-only', '--ask-for-approval', 'never', thread]);
    store.finishSession(resumed.id, 'exited', 0);
    store.moveCard({ id: card.id, columnId: first.id });
    runner.resumeCodex({ sessionId: before.id });
    expect(mock.launches.at(-1)!.args).toEqual(['resume', thread]);
    runner.dispose(); store.close();
  });

  it('changes nothing for other columns', () => {
    const { store, card, agent, runner, enter } = fixture('codex', ['--sandbox', 'workspace-write'], 'profile');
    enter();
    runner.start({ cardId: card.id, agentId: agent.id });
    expect(mock.launches.at(-1)!.args.slice(0, 2)).toEqual(['--sandbox', 'workspace-write']);
    expect(mock.launches.at(-1)!.args.at(-1)).toContain('SEND CARD DETAILS');
    runner.dispose(); store.close();
  });
});
