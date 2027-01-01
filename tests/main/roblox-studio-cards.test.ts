import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { STUDIO_REPOSITORY_REQUIRED } from '../../src/shared/project-git-setup';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { WorkflowEngine } from '../../src/main/workflows';
import { cardLinks } from '../../src/main/card-links';
import { setClaudeCommands } from '../../src/main/claude-commands';
import { SessionRunner, type CardStart } from '../../src/main/cli';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { slotLine } from '../../src/main/device-runs';
import { cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { removeFolder } from '../../src/main/remove-folder';
import { cardStudio, memberUsesStudio, RobloxStudio, setCardStudio, setProjectStudio, studioNote, usesStudio } from '../../src/main/roblox-studio';
import { RobloxStudioBridge, studioCodexArgs, studioCodexProfile } from '../../src/main/roblox-studio-bridge';
import { startWhenFree, waitingStart } from '../../src/main/start-waits';
import { StudioStore } from '../../src/main/store';
import { board, closeBoards } from './queue-side-by-side-fixture';
import { studioStandIn } from './roblox-studio-stand-in';

const garden = { key: 'place:4711', name: 'Synthetic Garden' };
const open = [{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-studio-cards-')), path = join(root, 'garden');
  onTestFinished(() => removeFolder(root));
  mkdirSync(path);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path }), columns = store.snapshot(project.id).columns, outside = studioStandIn(open);
  const card = (title: string) => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title });
  setProjectStudio(store.db, { projectId: project.id, shared: false, place: garden });
  const studio = new RobloxStudio(store.db, { find: () => outside.command, onChange: () => {}, wanted: () => false, backups: root, settle: 0 }), bridge = new RobloxStudioBridge(studio);
  onTestFinished(() => { bridge.close(); studio.dispose(); });
  return { root, store, project, columns, outside, card, studio, bridge };
}

describe('which cards work in Roblox Studio', () => {
  it('binds a Codex grant to this device, project and game, checked again at launch', async () => {
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [] });
    const f = fixture(), card = f.card('Bridge'), agent = f.store.snapshot(f.project.id).agents.find(a => a.kind === 'codex')!;
    const scope = { projectId: f.project.id, cardId: card.id };
    setClaudeCommands(f.store.db, { projectId: scope.projectId, shared: false, allowed: false });
    expect(usesStudio(f.store, card.id, agent)).toBe(false);
    setProjectStudio(f.store.db, { projectId: scope.projectId, shared: false, place: garden, codex: true });
    expect(f.studio.project(scope.projectId).codex).toBe(true);
    expect(usesStudio(f.store, card.id, agent)).toBe(true);
    expect(memberUsesStudio(f.store.db, scope, agent, true)).toBe(false);
    expect(memberUsesStudio(f.store.db, scope, { ...agent, args: ['--profile', 'alternate'] })).toBe(false);
    expect(memberUsesStudio(f.store.db, scope, { kind: 'claude', args: [] })).toBe(false);
    const runner = new SessionRunner(f.store, () => undefined, () => undefined, null, null, async () => false, null, undefined, () => {}, f.bridge);
    onTestFinished(() => runner.dispose());
    const input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, expectedStudioKey: garden.key };
    expect(runner.previewStart(input).text).toContain(studioNote(garden.name));
    setCardStudio(f.store.db, { ...scope, uses: false });
    expect(() => runner.previewStart(input)).toThrow('Studio-Freigabe');
    setCardStudio(f.store.db, { ...scope, uses: true });
    expect(() => runner.previewStart({ ...input, expectedStudioKey: null })).toThrow('Studio-Freigabe');
    setProjectStudio(f.store.db, { projectId: scope.projectId, shared: false, place: { key: 'place:22', name: 'Other' } });
    expect(usesStudio(f.store, card.id, agent)).toBe(false);
    expect(() => runner.start(input)).toThrow('Studio-Freigabe');
    expect(f.store.snapshot(f.project.id).sessions).toHaveLength(0);
  });

  it('refuses a local Studio start without Git before reserving a session', () => {
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [] });
    const f = fixture(), { store, project } = f, card = f.card('Bridge');
    const agent = store.snapshot(project.id).agents.find(a => a.kind === 'codex')!;
    setProjectStudio(store.db, { projectId: project.id, shared: false, place: garden, codex: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, async () => false, null, undefined, () => {}, f.bridge);
    onTestFinished(() => runner.dispose());
    const input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, expectedStudioKey: garden.key };
    expect(runner.previewStart(input).text).toContain(studioNote(garden.name));
    expect(() => runner.start(input)).toThrow(STUDIO_REPOSITORY_REQUIRED);
    expect(store.latestSession(card.id)).toBeNull();
    expect(existsSync(join(project.path, '.git'))).toBe(false);
  });

  it.each(['step', 'card', 'same column'] as const)('checks the actual Studio profile before moving a card (%s)', async source => {
    const f = fixture(), { store, project, columns } = f, card = f.card('Bridge');
    const agents = store.snapshot(project.id).agents, codex = agents.find(a => a.kind === 'codex')!;
    const agentId = source === 'card' ? agents.find(a => a.kind === 'claude')!.id : codex.id;
    const columnId = source === 'same column' ? card.columnId : columns[2]!.id;
    const scope = { projectId: project.id, cardId: card.id };
    setProjectStudio(store.db, { projectId: project.id, shared: false, place: garden, codex: true });
    await f.studio.look();
    expect(cardRunGate(store, card.id, null, true).canStart).toBe(true);
    if (source === 'card') {
      store.updateColumn({ id: columnId, agentId });
      setCardAgentChoice(store, { ...scope, choice: { agentId: codex.id, model: null, effort: null } });
    }
    const { id } = store.createWorkflow({ projectId: project.id, name: 'Test scene', cardIds: [card.id],
      steps: [{ id: 'run', columnId, agentId, requireApproval: false, useWorktree: false }] });
    const start = vi.fn((input: CardStart) => reserveCardSession(store, {
      cardId: input.cardId, agentId: input.agentId!, studio: source === 'step',
    }));
    const engine = new WorkflowEngine(store, { start, stop: vi.fn() });
    engine.setState({ id, state: 'running' });
    expect(start).not.toHaveBeenCalled();
    expect(store.workflow(id)).toMatchObject({ state: 'paused', pauseReason: 'user', steps: [{ agentId }],
      startError: { message: STUDIO_REPOSITORY_REQUIRED } });
    expect(store.workflowProgress(id, 0)).toMatchObject([{ cardId: card.id, state: 'pending' }]);
    expect(store.card(card.id).columnId).toBe(card.columnId);
    expect(store.latestSession(card.id)).toBeNull();
    if (source === 'card') setCardStudio(store.db, { ...scope, uses: false });
    else if (source === 'same column') {
      const expected = phaseRules(store, columnId);
      setPhaseRules(store, { projectId: project.id, columnId, rules: { ...expected, access: 'read-only' }, expected });
    } else {
      // A subfolder of an initialized repository works, even before the first commit.
      execFileSync('git', ['init', '-q'], { cwd: f.root, windowsHide: true });
    }
    expect(start).not.toHaveBeenCalled();
    engine.setState({ id, state: 'running' });
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ cardId: card.id, agentId: codex.id }));
    expect(store.card(card.id).columnId).toBe(columnId);
    expect(store.workflowProgress(id, 0)).toMatchObject([{ cardId: card.id, state: 'running' }]);
  });

  it('only registers the bound Studio bridge, and drops it when the same card opts out', async () => {
    const f = fixture(), card = f.card('Windows'), agent = f.store.snapshot(f.project.id).agents.find(a => a.kind === 'codex')!;
    const script = join(f.root, 'codex.cjs'), seen = join(f.root, 'connections.json');
    writeFileSync(script, `
      const fs = require('node:fs'), args = process.argv.slice(2);
      if (args.includes('--version')) { console.log('codex-cli 0.174.0'); process.exit(0); }
      if (args[0] === 'mcp') { console.log('[{"name":"Roblox_Studio"}]'); process.exit(0); }
      if (!args.includes('exec')) process.exit(2);
      fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({
        personalDisabled: args.includes('mcp_servers.Roblox_Studio.enabled=false'),
        isolated: args.includes('--ignore-user-config'),
        grants: args.filter(a => a.startsWith('mcp_servers.branchloom_studio=')).length,
        access: Boolean(process.env.BRANCHLOOM_STUDIO_TOKEN)
      }));
      console.log(JSON.stringify({ type: 'turn.completed' }));
    `);
    execFileSync('git', ['init', '-q'], { cwd: f.project.path, windowsHide: true });
    const launcher = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    onTestFinished(() => { launcher.mockRestore(); });
    await f.bridge.start();
    setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: garden, codex: true });
    await f.studio.look();
    let ended = 0;
    const runner = new SessionRunner(f.store, () => undefined, () => undefined, null, null, async () => false, null, undefined, () => { ended++; }, f.bridge);
    onTestFinished(() => runner.dispose());
    const input = { agentId: agent.id, cardId: card.id, mode: 'one-shot' as const };
    runner.start({ ...input, expectedStudioKey: garden.key });
    await vi.waitFor(() => expect(ended).toBe(1));
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ personalDisabled: false, isolated: true, grants: 1, access: true });
    setCardStudio(f.store.db, { projectId: f.project.id, cardId: card.id, uses: false });
    expect(() => runner.start({ ...input, expectedStudioKey: garden.key })).toThrow('Studio-Freigabe');
    runner.start({ ...input, expectedStudioKey: null });
    await vi.waitFor(() => expect(ended).toBe(2));
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ personalDisabled: true, isolated: false, grants: 0, access: false });
  });

  it('keeps bearer credentials out of argv and ignores the personal Codex configuration', () => {
    const access = { BRANCHLOOM_STUDIO_URL: 'http://127.0.0.1:34000/v1/studio', BRANCHLOOM_STUDIO_TOKEN: randomUUID() };
    const args = studioCodexArgs(access).join(' ');
    expect(args).toContain("bearer_token_env_var='BRANCHLOOM_STUDIO_TOKEN'");
    expect(args).not.toContain(access.BRANCHLOOM_STUDIO_TOKEN);
    expect(() => studioCodexArgs({ ...access, BRANCHLOOM_STUDIO_URL: 'https://example.invalid/v1/studio' })).toThrow();
    const f = fixture(), agent = f.store.snapshot(f.project.id).agents.find(a => a.kind === 'codex')!;
    expect(studioCodexProfile(studioCodexProfile(agent)).args).toEqual(['--ignore-user-config']);
    expect(agent.args).toEqual([]);
  });

  it('are those whose agent may change something, unless the card does without', () => {
    const f = fixture(), card = f.card('Tische'), scope = { projectId: f.project.id, cardId: card.id }, claude = { kind: 'claude' as const, args: [] as string[] }, uses = (agent = claude) => usesStudio(f.store, card.id, agent);
    expect(uses()).toBe(true);
    expect(uses({ kind: 'codex' as never, args: [] })).toBe(false);
    expect(uses({ kind: 'claude', args: ['--permission-mode', 'plan'] })).toBe(false);
    expect(cardStudio(f.store.db, scope)).toEqual({ ...scope, uses: true });
    expect(setCardStudio(f.store.db, { ...scope, uses: false })).toEqual({ ...scope, uses: false });
    expect(uses()).toBe(false);
    // The choice belongs to the card and does not keep it from being deleted.
    expect(cardLinks(f.store.db, f.project.id, card.id).other).toBe(false);
    setCardStudio(f.store.db, { ...scope, uses: true });
    expect(uses()).toBe(true);
    const expected = phaseRules(f.store, card.columnId);
    setPhaseRules(f.store, { projectId: f.project.id, columnId: card.columnId, rules: { ...expected, access: 'read-only' }, expected });
    expect(uses()).toBe(false);
    // The column in which the work will happen counts, not the one the card comes from.
    expect(usesStudio(f.store, card.id, claude, f.columns[2]!.id)).toBe(true);
    setClaudeCommands(f.store.db, { projectId: f.project.id, shared: false, allowed: false });
    expect(usesStudio(f.store, card.id, claude, f.columns[2]!.id)).toBe(false);
    setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: null });
    expect(cardStudio(f.store.db, scope).uses).toBeNull();
    expect(() => setCardStudio(f.store.db, scope as never)).toThrow('Invalid');
  });

  it('are chosen by every member of a team for the own computer, also for cards that only the team server knows', () => {
    const { store: { db } } = fixture(), scope = { projectId: randomUUID(), cardId: randomUUID() }, claude = { kind: 'claude' as const, args: [] as string[] };
    const uses = (readOnly = false, agent = claude) => memberUsesStudio(db, scope, agent, readOnly);
    setProjectStudio(db, { projectId: scope.projectId, shared: true, place: garden });
    // Without commands on this computer an agent of a team card does not get Studio either.
    expect(uses()).toBe(false);
    setClaudeCommands(db, { projectId: scope.projectId, shared: true, allowed: true });
    expect(uses()).toBe(true);
    expect(uses(true)).toBe(false);
    expect(uses(false, { kind: 'codex' as never, args: [] })).toBe(false);
    expect(setCardStudio(db, { ...scope, uses: false })).toEqual({ ...scope, uses: false });
    expect(uses()).toBe(false);
    expect(memberUsesStudio(db, { ...scope, cardId: randomUUID() }, claude)).toBe(true);
  });

  it('wait like for a free place, and only when they need it', async () => {
    const f = fixture(), card = f.card('Tische');
    f.outside.change({ studios: [] });
    await f.studio.look();
    expect(cardRunGate(f.store, card.id)).toMatchObject({ canStart: true, studio: null });
    const gate = cardRunGate(f.store, card.id, undefined, true);
    expect(gate).toMatchObject({ canStart: false, waitsForSlot: true, studio: gate.blockers[0] });
    expect(gate.blockers).toEqual([expect.stringContaining('Öffne „Synthetic Garden“')]);
  });
});

describe('a card run in Roblox Studio', () => {
  /** Works in the game through the address it was given. No real program and no model take part. */
  async function running() {
    const f = fixture(); await f.bridge.start();
    const script = join(f.root, 'claude.cjs'), seen = join(f.root, 'seen.json');
    writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.358 (Claude Code)'); process.exit(0); }
      const { BRANCHLOOM_STUDIO_URL: url, BRANCHLOOM_STUDIO_TOKEN: token } = process.env, say = event => process.stdout.write(JSON.stringify(event) + '\\n');
      require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), url, token }));
      say({ type: 'system', subtype: 'init', permissionMode: 'auto', model: 'claude-opus-5-6', session_id: 'synthetic' });
      (async () => {
        if (url) for (const [name, args] of [['multi_edit', { file_path: 'game.ServerScriptService.Seats' }], ['start_stop_play', { is_start: true }]])
          await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
        say({ type: 'result', subtype: 'success', is_error: false, result: 'Seats work.' });
      })();`);
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    onTestFinished(() => { vi.restoreAllMocks(); });
    const agent = f.store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    let released = 0;
    const runner = new SessionRunner(f.store, () => undefined, () => undefined, null, null, async () => false, null, undefined, () => { released++; }, f.bridge);
    onTestFinished(() => runner.dispose());
    const ended = (count: number) => vi.waitFor(() => expect(released).toBe(count), { interval: 20 });
    return { ...f, runner, agent, ended, seen: () => JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; url?: string; token?: string } };
  }

  it('gets the game, tells what it changed there and frees Studio for the next card', async () => {
    const f = await running(), first = f.card('Tische'), second = f.card('Theke'), start = { agentId: f.agent.id, mode: 'one-shot' as const };
    await f.studio.look();
    const shown = f.runner.previewStart({ cardId: first.id, ...start }).text, { id } = f.runner.start({ cardId: first.id, ...start });
    expect(shown).toContain(studioNote('Synthetic Garden'));
    expect(() => f.runner.start({ cardId: second.id, ...start })).toThrow('In Roblox Studio arbeitet gerade „Tische“.');
    await f.ended(1);
    const { args, url } = f.seen();
    expect(args).toContain('--strict-mcp-config');
    expect(args.at(-1)).toBe(shown);
    expect(args.join('\n')).not.toContain(url);
    const { output } = f.store.session(id);
    expect(output).toContain('Roblox Studio, „Synthetic Garden“: ein Skript geändert (game.ServerScriptService.Seats), 1-mal getestet.');
    // The terminal of the card starts a new line only with both signs.
    expect(output.slice(output.indexOf('[Roblox Studio,'))).not.toMatch(/(?<!\r)\n/);
    expect(output).not.toContain('Testspiel läuft noch');
    expect(f.outside.calls()).toEqual(['save_place', 'multi_edit', 'start_stop_play', 'start_stop_play', 'save_place']);
    f.runner.start({ cardId: second.id, ...start });
    await f.ended(2);
    expect(f.outside.calls().filter(name => name === 'save_place')).toHaveLength(4);
  });

  it('leaves Studio alone on a card without it, beside one that works there', async () => {
    const f = await running(), card = f.card('Texte'), scope = { projectId: f.project.id, cardId: card.id };
    await f.studio.look();
    f.studio.begin({ id: 'other', projectId: f.project.id, title: 'Tische' });
    setCardStudio(f.store.db, { ...scope, uses: false });
    const { id } = f.runner.start({ cardId: card.id, agentId: f.agent.id, mode: 'one-shot' });
    await f.ended(1);
    expect(f.seen().url).toBe('');
    expect(f.seen().args).not.toContain('--mcp-config');
    expect(f.seen().args.at(-1)).not.toContain('Roblox');
    expect(f.store.session(id).output).not.toContain('Roblox');
    expect(f.outside.calls()).toEqual([]);
  });

  it('gives Studio back when the program cannot be started', async () => {
    const f = await running(), card = f.card('Tische');
    await f.studio.look();
    expect(() => f.runner.start({ cardId: card.id, agentId: f.agent.id, mode: 'one-shot', beforeRoundSpawn: () => { throw new Error('Too late'); } } as CardStart)).toThrow('Too late');
    await vi.waitFor(() => expect(f.studio.wait(f.project.id)).toBeNull(), { interval: 10 });
    expect(f.outside.calls()).toEqual([]);
  });
});

describe('the queue of a project with Roblox Studio', () => {
  afterEach(closeBoards);

  function queueing(cards: number, capacity = 3) {
    const f = board({ cards, capacity }), outside = studioStandIn(open), { runner } = f, plain = runner.start.bind(runner);
    setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: garden });
    const studio = new RobloxStudio(f.store.db, { find: () => outside.command, onChange: () => f.queue.resumeWaiting(), wanted: () => [...slotLine(f.store.db).values()].some(wait => wait.reason === 'studio'),
      backups: f.root, pause: 30, settle: 0 });
    onTestFinished(() => studio.dispose());
    runner.start = (input: CardStart) => {
      const works = usesStudio(f.store, input.cardId, f.store.agent(input.agentId!)), session = plain(input);
      if (works) studio.begin({ id: session.id, projectId: f.project.id, title: f.store.card(input.cardId).title });
      return session;
    };
    const template = f.store.createWorkflow({ projectId: f.project.id, name: 'Im Studio', cardIds: [f.card('Vorlage 2').id], steps: [{ id: 's', columnId: f.columns[2]!.id, agentId: f.claude.id, requireApproval: false }] });
    f.store.moveCard({ id: f.id('Vorlage 2'), columnId: f.columns[1]!.id });
    return { f, outside, studio, begin: () => f.start({ templateWorkflowId: template.id }), succeed: async (title: string) => { const { id } = f.sessionOf(title); await f.succeed(title); await studio.finish(id); } };
  }

  it('lets one card after the other into Studio, while cards without it go on beside', async () => {
    const { f, studio, begin, succeed } = queueing(4);
    setCardStudio(f.store.db, { projectId: f.project.id, cardId: f.id('Karte 3'), uses: false });
    await studio.look();
    begin();
    expect(f.running()).toEqual(['Karte 1', 'Karte 3']);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'In Roblox Studio arbeitet gerade „Karte 1“.' });
    expect(deviceRunOverview(f.store).waiting.find(item => item.kind === 'queue')).toMatchObject({ reason: 'studio', detail: 'In Roblox Studio arbeitet gerade „Karte 1“.' });
    await succeed('Karte 1');
    expect(f.running()).toEqual(['Karte 3', 'Karte 2']);
    await succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 3', 'Karte 4']);
  }, 60_000);

  it('keeps a start that waits for a place waiting until Studio is free too', async () => {
    const { f, studio, begin, succeed } = queueing(3, 2), cardId = f.id('Karte 3');
    setCardStudio(f.store.db, { projectId: f.project.id, cardId: f.id('Karte 2'), uses: false });
    await studio.look();
    begin();
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    const input: CardStart = { cardId, agentId: f.claude.id, mode: 'one-shot', useWorktree: true };
    const asked = startWhenFree(f.store, input, async () => f.runner.start(input), () => f.queue.resumeWaiting());
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 1']);
    expect(waitingStart(f.store, cardId)).toBeDefined();
    await succeed('Karte 1');
    await asked;
    expect(f.running()).toEqual(['Karte 3']);
  }, 60_000);

  it('shares a parallel step of a workflow the same way', async () => {
    const { f, studio, succeed } = queueing(3), { store } = f;
    setCardStudio(store.db, { projectId: f.project.id, cardId: f.id('Karte 3'), uses: false });
    await studio.look();
    const { id } = store.createWorkflow({ projectId: f.project.id, name: 'Nebeneinander', cardIds: ['Karte 1', 'Karte 2', 'Karte 3'].map(f.id),
      steps: [{ id: 's', columnId: f.columns[2]!.id, agentId: f.claude.id, requireApproval: false, parallel: true, useWorktree: true }] });
    f.workflows.setState({ id, state: 'running' });
    expect(f.running()).toEqual(['Karte 3', 'Karte 1']);
    expect(store.workflow(id).state).toBe('running');
    expect(deviceRunOverview(store).waiting).toMatchObject([{ title: 'Karte 2', reason: 'studio', detail: 'In Roblox Studio arbeitet gerade „Karte 1“.' }]);
    await succeed('Karte 1');
    expect(f.running()).toEqual(['Karte 3', 'Karte 2']);
  }, 60_000);

  it('waits until the game is open instead of starting agents that cannot do anything', async () => {
    const { f, outside, studio, begin } = queueing(2);
    outside.change({ studios: [] });
    begin();
    expect(f.running()).toEqual([]);
    await vi.waitFor(() => expect(studio.project(f.project.id).state).toBe('closed'), { interval: 10 });
    expect(f.now().state).toBe('running');
    expect(f.running()).toEqual([]);
    outside.change({ studios: open });
    await vi.waitFor(() => expect(f.running()).toEqual(['Karte 1']), { interval: 20 });
  }, 60_000);
});
