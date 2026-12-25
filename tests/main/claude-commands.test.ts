import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { claudeCommands, commandAgent, COMMANDS_NOTE, setClaudeCommands, withoutPush } from '../../src/main/claude-commands';
import { buildAgentArgs, SessionRunner } from '../../src/main/cli';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { folderExtras, saveFolderExtras } from '../../src/main/worktree-extras';
import type { AgentPreset } from '../../src/shared/types';

const folder = () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-claude-commands-'));
  onTestFinished(() => removeFolder(root));
  return root;
};
const claude = (...args: string[]): AgentPreset => ({ id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude', args, model: null, enabled: true });
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, windowsHide: true, encoding: 'utf8' });

function fixture() {
  const root = folder(), path = join(root, 'garden');
  mkdirSync(path);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path });
  const share = () => {
    store.db.pragma('foreign_keys = OFF');
    store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id);
  };
  return { root, path, store, project, share };
}

describe('whether Claude Code may run commands in automatic runs', () => {
  it('may in an own project until somebody turns it off, also after a restart', () => {
    const { root, store, project } = fixture();
    expect(claudeCommands(store.db, project.id)).toEqual({ projectId: project.id, shared: false, allowed: true });
    expect(setClaudeCommands(store.db, { projectId: project.id, shared: false, allowed: false }).allowed).toBe(false);
    const again = new StudioStore(join(root, 'studio.sqlite'));
    expect(claudeCommands(again.db, project.id).allowed).toBe(false);
    again.close();
  });

  it('may not in a team until the person at this computer allows it, whatever stood there before', () => {
    const { store, project, share } = fixture();
    setClaudeCommands(store.db, { projectId: project.id, shared: false, allowed: true });
    share();
    expect(claudeCommands(store.db, project.id)).toEqual({ projectId: project.id, shared: true, allowed: false });
    // A project that only the team server holds.
    expect(claudeCommands(store.db, 'somewhere-else')).toEqual({ projectId: 'somewhere-else', shared: true, allowed: false });
    setClaudeCommands(store.db, { projectId: 'somewhere-else', shared: true, allowed: true });
    expect(claudeCommands(store.db, 'somewhere-else').allowed).toBe(true);
    expect(claudeCommands(store.db, project.id).allowed).toBe(false);
  });

  it('takes no choice that was made for the other case, and nothing that is no choice', () => {
    const { store, project, share } = fixture();
    share();
    expect(() => setClaudeCommands(store.db, { projectId: project.id, shared: false, allowed: true })).toThrow('gehört inzwischen zu einem Team');
    expect(claudeCommands(store.db, project.id).allowed).toBe(false);
    for (const wrong of [null, {}, { projectId: '', shared: true, allowed: true }, { projectId: project.id, shared: true, allowed: 1 }, { projectId: project.id, allowed: true }])
      expect(() => setClaudeCommands(store.db, wrong as never)).toThrow('Invalid');
    expect(() => claudeCommands(store.db, '')).toThrow('Invalid');
  });
});

describe('the profile of such a run', () => {
  const rules = (agent: AgentPreset) => JSON.parse(readFileSync(agent.args[agent.args.indexOf('--settings') + 1]!, 'utf8'));

  it('lets the safety check of Claude Code decide and keeps the task short on the command line', () => {
    const base = join(folder(), 'worktrees'), agent = commandAgent(claude('--verbose'), { allowed: true, shared: false }, base);
    const file = join(dirname(base), 'agent-settings', 'claude-commands-own.json');
    expect(buildAgentArgs(agent, 'Synthetic task', 'one-shot')).toEqual(['--verbose', '--permission-mode', 'auto', '--settings', file, '--output-format', 'stream-json', '-p', 'Synthetic task']);
    const { permissions, autoMode } = rules(agent);
    // Without the check a run can still change files, but it never gets a command for free.
    expect(permissions.allow).toEqual(['Edit(./**)']);
    expect(permissions.deny).toEqual(expect.arrayContaining(['Bash(git push *)', 'PowerShell(git push *)', 'Bash(npm publish *)', 'Edit(./.git/**)', 'Edit(./.claude/**)']));
    // The rules Claude Code brings stay in force.
    for (const list of [autoMode.environment, autoMode.hard_deny]) expect(list[0]).toBe('$defaults');
    expect(autoMode.hard_deny.join('\n')).toMatch(/Push[^]*Publish[^]*Outside Folder[^]*mcp__/);
  });

  it('is stricter where other people write the cards', () => {
    const base = join(folder(), 'worktrees');
    const own = rules(commandAgent(claude(), { allowed: true, shared: false }, base)), team = rules(commandAgent(claude(), { allowed: true, shared: true }, base));
    expect(own.permissions.blockReadsOutsideWorkingDirectories).toBeUndefined();
    expect(team.permissions.blockReadsOutsideWorkingDirectories).toBe(true);
    expect(team.autoMode.environment.join()).toContain('other members of a team');
    expect(own.autoMode.environment.join()).not.toContain('other members of a team');
  });

  it('opens nothing but the connection to Roblox Studio when a run works there', () => {
    const base = join(folder(), 'worktrees');
    const [own, team] = [false, true].map(shared => commandAgent(claude(), { allowed: true, shared }, base, { studio: true }));
    const servers = join(dirname(base), 'agent-settings', 'roblox-studio.json');
    expect(own!.args.slice(-3)).toEqual(['--mcp-config', servers, '--strict-mcp-config']);
    expect(Object.keys(JSON.parse(readFileSync(servers, 'utf8')).mcpServers)).toEqual(['branchloom_studio']);
    const without = rules(commandAgent(claude(), { allowed: true, shared: false }, base));
    expect(rules(own!).permissions.allow).toEqual([...without.permissions.allow, 'mcp__branchloom_studio']);
    // Cards of other people: the safety check looks at every call.
    expect(rules(team!).permissions.allow).toEqual(without.permissions.allow);
    for (const agent of [own!, team!]) expect(rules(agent).autoMode.hard_deny.join('\n')).toContain('except those that start with mcp__branchloom_studio__');
    expect(without.autoMode.hard_deny.join('\n')).not.toContain('branchloom_studio');
  });

  it('repairs its rules when somebody changed them and leaves nothing half written', () => {
    const base = join(folder(), 'worktrees'), write = () => commandAgent(claude(), { allowed: true, shared: false }, base), path = write().args.at(-1)!, text = readFileSync(path, 'utf8');
    writeFileSync(path, '{}');
    write();
    expect(readFileSync(path, 'utf8')).toBe(text);
    expect(readdirSync(dirname(path))).toEqual(['claude-commands-own.json']);
  });

  it('names linked folders of the project in the rules and refuses what would empty them', () => {
    const base = join(folder(), 'worktrees'), agent = (links: string[]) => commandAgent(claude(), { allowed: true, shared: false }, base, { links });
    const { permissions, autoMode } = rules(agent(['node_modules', 'assets/raw (1)']));
    expect(autoMode.hard_deny.join('\n')).toContain('“node_modules”, “assets/raw (1)”');
    for (const command of ['npm ci', 'npm ci *', 'npm clean-install', 'pnpm install *', 'yarn']) expect(permissions.deny).toEqual(expect.arrayContaining([`Bash(${command})`, `PowerShell(${command})`]));
    expect(permissions.deny).toContain('Edit(./node_modules/**)');
    // Only packages are installed by such commands.
    expect(rules(agent(['assets'])).permissions.deny.join()).not.toContain('npm ci');
    const plain = rules(agent([]));
    expect(plain.permissions.deny.join()).not.toContain('npm ci');
    expect(plain.autoMode.hard_deny.join('\n')).toMatch(/Outside Folder[^]*through a link/);
    expect(agent([]).args.at(-1)).not.toBe(agent(['assets']).args.at(-1));
  });

  it.each([[claude('--permission-mode', 'plan')], [claude('--settings', 'own.json')], [claude('--settings=own.json')], [claude('--dangerously-skip-permissions')], [{ ...claude(), kind: 'codex' as const }]])(
    'leaves a profile alone that decides for itself: %j', (agent) => {
      const base = join(folder(), 'worktrees');
      expect(commandAgent(agent, { allowed: true, shared: false }, base)).toBe(agent);
      expect(existsSync(join(dirname(base), 'agent-settings'))).toBe(false);
    });

  it('changes nothing without the permission', () => {
    const agent = claude();
    expect(commandAgent(agent, { allowed: false, shared: false }, join(folder(), 'worktrees'))).toBe(agent);
  });
});

describe('Git in such a run', () => {
  it('pushes to no server, however the command is written, but to a folder of a test', () => {
    const root = folder(), work = join(root, 'work'), other = join(root, 'other.git');
    git(root, 'init', '-q', work);
    git(root, 'init', '-q', '--bare', other);
    git(work, 'commit', '-q', '--allow-empty', '-m', 'Start');
    const env = { ...process.env, ...withoutPush(process.env, work), GIT_TERMINAL_PROMPT: '0' };
    const push = (...args: string[]) => spawnSync('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
    git(work, 'remote', 'add', 'origin', 'https://example.invalid/garden.git');
    for (const args of [['-C', work, 'push', 'origin', 'HEAD:main'], ['-C', work, '-c', 'a.b=c', 'push', 'https://example.invalid/x.git', 'HEAD:main'],
      ['-C', work, 'push', 'git@example.invalid:x.git', 'HEAD:main'], ['-C', work, 'push', 'ssh://git@example.invalid/x.git', 'HEAD:main']]) {
      const { status, stderr } = push(...args);
      expect(status).not.toBe(0);
      expect(stderr).toContain('branchloom-push-disabled');
    }
    expect(push('-C', work, 'push', '-q', other, 'HEAD:main').status).toBe(0);
    expect(push('-C', work, 'remote', 'get-url', 'origin').stdout.trim()).toBe('https://example.invalid/garden.git');
  });

  it.each([
    ['an address of its own for pushing', [['remote.origin.url', 'https://example.invalid/garden.git'], ['remote.origin.pushurl', 'http://127.0.0.1:9/garden.git']]],
    ['another user for SSH', [['remote.origin.url', 'gardener@example.invalid:garden.git']]],
    ['a short name from the SSH configuration', [['remote.origin.url', 'garden-host:owner/garden']]],
    ['a rule of the person that leads elsewhere', [['remote.origin.url', 'https://example.invalid/garden.git'], ['url.gardener@example.invalid:.pushInsteadOf', 'https://example.invalid/']]],
  ])('pushes to no remote of the project with %s', (_name, config) => {
    const root = folder(), called = join(root, 'called');
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'Start');
    for (const [key, value] of config) git(root, 'config', key!, value!);
    // Whoever gets as far as SSH leaves a trace. Nothing connects anywhere.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_VARIANT: 'ssh', GIT_SSH_COMMAND: `echo called > '${called.replaceAll('\\', '/')}' && false`, ...withoutPush(process.env, root) };
    const { status, stderr } = spawnSync('git', ['push', 'origin', 'HEAD:main'], { cwd: root, env, encoding: 'utf8', windowsHide: true });
    expect(status).not.toBe(0);
    expect(stderr).toContain('branchloom-push-disabled');
    expect(existsSync(called)).toBe(false);
  });

  it('still fetches from a remote that it may not push to', () => {
    const root = folder(), other = join(root, 'other'), work = join(root, 'work');
    git(root, 'init', '-q', '-b', 'main', other);
    git(other, 'commit', '-q', '--allow-empty', '-m', 'Start');
    git(root, 'clone', '-q', other, work);
    git(work, 'config', 'remote.origin.pushurl', 'http://127.0.0.1:9/garden.git');
    const run = (...args: string[]) => spawnSync('git', args, { cwd: work, env: { ...process.env, ...withoutPush(process.env, work) }, encoding: 'utf8', windowsHide: true }).status;
    expect(run('fetch', '-q', 'origin')).toBe(0);
    expect(run('push', '-q', 'origin', 'HEAD:new')).not.toBe(0);
  });

  it('keeps settings that already stand in the environment', () => {
    const before = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_CONFIG_KEY_1: 'd.e', GIT_CONFIG_VALUE_1: 'f' };
    const root = folder(), next = withoutPush(before, root);
    expect(Object.keys(next).filter(key => key in before)).toEqual(['GIT_CONFIG_COUNT']);
    expect(next.GIT_CONFIG_COUNT).toBe(String(2 + Object.keys(next).filter(key => key.startsWith('GIT_CONFIG_KEY_')).length));
    expect(withoutPush({ GIT_CONFIG_COUNT: 'x' }, root).GIT_CONFIG_KEY_0).toContain('pushInsteadOf');
  });
});

describe('a card run with Claude Code that may run commands', () => {
  let seen: string;
  /** Writes down how it was started and says that it is done. No real program and no model take part. */
  function runnerFixture() {
    const f = fixture();
    writeFileSync(join(f.path, 'plan.md'), 'Beds\n');
    for (const args of [['init', '-q'], ['add', '.'], ['commit', '-qm', 'Baseline']]) git(f.path, ...args);
    const script = join(f.root, 'claude.cjs');
    seen = join(f.root, 'seen.json');
    writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.358 (Claude Code)'); process.exit(0); }
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('GIT_CONFIG_')));
      require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), env, cwd: process.cwd() }));
      const say = event => process.stdout.write(JSON.stringify(event) + '\\n');
      say({ type: 'system', subtype: 'init', permissionMode: 'auto', model: 'claude-opus-5-6', session_id: 'synthetic' });
      say({ type: 'system', subtype: 'status', status: null, permissionMode: 'default' });
      say({ type: 'result', subtype: 'success', is_error: false, result: 'Tests: 12 passed.' });`);
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    onTestFinished(() => { vi.restoreAllMocks(); });
    const agent = f.store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    const card = f.store.createCard({ projectId: f.project.id, columnId: f.store.snapshot(f.project.id).columns[0]!.id, title: 'Show harvest day' });
    let released = 0;
    const runner = new SessionRunner(f.store, () => undefined, undefined, null, null, undefined, null, undefined, () => { released++; });
    onTestFinished(() => runner.dispose());
    const start = async (more: object = {}) => {
      const before = released, { id } = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', ...more });
      await vi.waitFor(() => expect(released).toBe(before + 1), { interval: 50 });
      return { ...JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; env: Record<string, string>; cwd: string }, output: f.store.session(id).output };
    };
    return { ...f, runner, agent, card, start };
  }

  it('starts with the safety check, the words about testing and without a way to push', async () => {
    const f = runnerFixture(), shown = f.runner.previewStart({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot' }).text, { args, env, output } = await f.start();
    expect(args.slice(0, 4)).toEqual(['--permission-mode', 'auto', '--settings', join(dirname(f.store.worktreeBase), 'agent-settings', 'claude-commands-own.json')]);
    expect(args.at(-1)).toContain(COMMANDS_NOTE);
    expect(args.at(-1)).toBe(shown);
    expect(Object.values(env)).toContain('url.branchloom-push-disabled://.pushInsteadOf');
    expect(output).toContain('Dieser Lauf ändert deshalb nur Dateien.');
  });

  it('tells the agent on a team card how to run own code, because the stricter rules refuse it inline', async () => {
    const f = runnerFixture(), written = 'Write such code into a file in this folder and run that file';
    expect((await f.start()).args.at(-1)).not.toContain(written);
    f.share();
    setClaudeCommands(f.store.db, { projectId: f.project.id, shared: true, allowed: true });
    const { args } = await f.start();
    expect(args[3]).toBe(join(dirname(f.store.worktreeBase), 'agent-settings', 'claude-commands-team.json'));
    expect(args.at(-1)).toContain(written);
  });

  it('tells the agent which folders of its card folder belong to the project, before the folder exists and afterwards', async () => {
    const f = runnerFixture(), note = 'links to folders of the project itself: “node_modules”';
    writeFileSync(join(f.path, '.gitignore'), 'node_modules\n');
    for (const args of [['add', '.'], ['commit', '-qm', 'Ignore']]) git(f.path, ...args);
    mkdirSync(join(f.path, 'node_modules'));
    const preview = (useWorktree: boolean) => f.runner.previewStart({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree }).text;
    expect(preview(true)).not.toContain('links to folders');
    saveFolderExtras(f.store, { projectId: f.project.id, repositoryId: folderExtras(f.store, f.project.id).repositoryId, extras: { copies: [], links: ['node_modules'] } });
    const shown = preview(true), first = await f.start({ useWorktree: true });
    expect(shown).toContain(note);
    expect(first.args.at(-1)).toBe(shown);
    expect(readFileSync(first.args[3]!, 'utf8')).toContain('“node_modules”');
    expect(preview(true)).toContain(note);
    // Without a repository there is nothing to link. That a card folder is not possible then, the start says itself.
    const plain = f.store.createProject({ name: 'Notes', path: mkdtempSync(join(f.root, 'notes-')) });
    const other = f.store.createCard({ projectId: plain.id, columnId: f.store.snapshot(plain.id).columns[0]!.id, title: 'Write notes' });
    expect(f.runner.previewStart({ cardId: other.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true }).text).toContain(COMMANDS_NOTE);
    // In the folder of the project itself nothing is linked.
    expect(preview(false)).not.toContain('links to folders');
    // The card got its own folder in the meantime. That one it may install into.
    unlinkSync(join(first.cwd, 'node_modules'));
    mkdirSync(join(first.cwd, 'node_modules'));
    const second = await f.start({ useWorktree: true });
    expect(second.args.at(-1)).not.toContain('links to folders');
    expect(second.args[3]).toBe(join(dirname(f.store.worktreeBase), 'agent-settings', 'claude-commands-own.json'));
  });

  it('works as before when the project does not allow it', async () => {
    const f = runnerFixture();
    setClaudeCommands(f.store.db, { projectId: f.project.id, shared: false, allowed: false });
    const { args, env, output } = await f.start();
    expect(args.slice(0, 2)).toEqual(['--permission-mode', 'acceptEdits']);
    expect(args).not.toContain('--settings');
    expect(args.at(-1)).not.toContain(COMMANDS_NOTE);
    expect(Object.values(env)).not.toContain('url.branchloom-push-disabled://.pushInsteadOf');
    expect(output).not.toContain('ändert deshalb nur Dateien');
  });

  it('gives neither commands nor words about them in a column that only allows reading', async () => {
    const f = runnerFixture(), columnId = f.card.columnId, expected = phaseRules(f.store, columnId);
    setPhaseRules(f.store, { projectId: f.project.id, columnId, rules: { ...expected, access: 'read-only' }, expected });
    const { args, output } = await f.start();
    expect(output).not.toContain('ändert deshalb nur Dateien');
    expect(args).not.toContain('auto');
    expect(args.join('\n')).not.toContain(COMMANDS_NOTE);
  });
});
