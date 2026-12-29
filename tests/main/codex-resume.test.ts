import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionRunner } from '../../src/main/cli';
import { cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { addStarterRules, listReviewRules, updateReviewRule } from '../../src/main/review-rules';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { setHostCardBase, teamCardBase } from '../../src/main/team-card-base';
import { TEAM_BASE_OWN_FOLDER } from '../../src/shared/team-card-base';
import { teamRunFixture } from './team-run-fixture';

const mock = vi.hoisted(() => ({
  launches: [] as Array<{ executable: string; args: string[]; cwd: string; writes: string[];
    data: (value: string) => void; exit: (event: { exitCode: number }) => void }>,
  launch(executable: string, args: string[], options: { cwd: string }) {
      const launch = { executable, args, cwd: options.cwd, writes: [] as string[],
        data: (_value: string) => undefined, exit: (_event: { exitCode: number }) => undefined };
      this.launches.push(launch);
      return {
        cols: 100, rows: 30,
        onData(callback: (value: string) => void) { launch.data = callback; return { dispose() {} }; },
        onExit(callback: (event: { exitCode: number }) => void) { launch.exit = callback; return { dispose() {} }; },
        write(value: string) { launch.writes.push(value); },
        resize() {}, kill() {},
      };
  },
}));
vi.mock('node-pty', () => ({ spawn: vi.fn((...args: Parameters<typeof mock.launch>) => mock.launch(...args)) }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: function MockCodexPipeProcess(...args: Parameters<typeof mock.launch>) { return mock.launch(...args); },
}));

const roots: string[] = [];
afterEach(() => {
  mock.launches.length = 0;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-resume-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'store.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Task' });
  const agent = store.saveAgent({ name: 'Codex fixture', kind: 'codex', command: process.execPath, args: ['--search'], model: 'synthetic-model', enabled: true });
  const previous = store.createSession({ cardId: card.id, agentId: agent.id });
  store.finishSession(previous.id, 'failed', 1);
  return { root, store, project, card, agent, previous };
}

describe('explicit Codex conversation picker', () => {
  it('persists a structured thread ID, resumes exactly that ID and allows an explicit picker fallback', async () => {
    const { root, store, card, agent } = fixture();
    const first = store.createSession({ cardId: card.id, agentId: agent.id });
    const threadId = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    store.linkCodexThread(first.id, threadId);
    store.finishSession(first.id, 'failed', 1);
    const reopened = new StudioStore(join(root, 'store.sqlite'));
    let releaseCapture!: (saved: boolean) => void;
    const capture = new Promise<boolean>((resolveCapture) => { releaseCapture = resolveCapture; });
    let captureFinished!: () => void;
    const finished = new Promise<void>((resolveFinished) => { captureFinished = resolveFinished; });
    const recorder = vi.fn(() => capture);
    const runner = new SessionRunner(reopened, () => undefined, () => captureFinished(), null, null, recorder);
    try {
      expect(reopened.session(first.id).codexThreadId).toBe(threadId);
      const resumed = runner.resumeCodex({ sessionId: first.id });
      expect(resumed.codexThreadId).toBe(threadId);
      expect(reopened.agentCapabilityEvidence()).toEqual(expect.arrayContaining([
        expect.objectContaining({ agentId: agent.id, capability: 'resume', sessionId: resumed.id }),
        expect.objectContaining({ agentId: agent.id, capability: 'start', sessionId: resumed.id }),
      ]));
      expect(mock.launches[0]?.args).toEqual(['resume', threadId]);
      expect(mock.launches[0]?.args).not.toContain('--last');
      mock.launches[0]!.exit({ exitCode: 0 });
      expect(reopened.session(resumed.id).state).toBe('exited');
      expect(() => runner.resumeCodex({ sessionId: first.id, picker: true })).toThrow('Git-Ergebnisaufnahme');
      expect(mock.launches).toHaveLength(1);
      releaseCapture(false);
      await finished;
      expect(recorder).toHaveBeenCalledTimes(1);
      const picker = runner.resumeCodex({ sessionId: first.id, picker: true });
      expect(picker.codexThreadId).toBeNull();
      expect(mock.launches[1]?.args).toEqual(['resume', '--include-non-interactive']);
      runner.stop(picker.id);
    } finally {
      runner.dispose(); reopened.close(); store.close();
    }
  });

  it('keeps a local Codex conversation closed during a team member run and reopens it after confirmed exit', async () => {
    const f = await teamRunFixture();
    const { store, card } = f;
    const agent = store.saveAgent({ name: 'Local Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    const target = { cardId: card.id, agentId: agent.id };
    const previous = store.createSession(target);
    const thread = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    store.linkCodexThread(previous.id, thread);
    store.finishSession(previous.id, 'stopped', null);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      expect(cardRunGate(store, card.id).canStart).toBe(true);
      const run = await f.start(f.editor);
      const client = f.client(f.editor);
      // A member claimed the card after the host's initial checks, before the final reservation.
      expect(() => reserveCardSession(store, target)).toThrow('team member has reserved');
      await client.reportMemberRun({ ...f.act(run), state: 'running' });
      const resume = { sessionId: previous.id };
      expect(() => runner.resumeCodex(resume)).toThrow('team member has reserved');
      expect(() => runner.resumeCodex({ ...resume, picker: true })).toThrow('team member has reserved');
      expect(store.latestSession(card.id)?.id).toBe(previous.id);
      expect(mock.launches).toHaveLength(0);

      await client.reportMemberRun({ ...f.act(run), state: 'succeeded', exitCode: 0 });
      const next = runner.resumeCodex(resume);
      expect(next.codexThreadId).toBe(thread);
      expect(mock.launches.map(launch => launch.args)).toEqual([['resume', thread]]);
    } finally { runner.dispose(); }
  });

  it('rechecks the team base before resuming an old project conversation and never moves it silently', async () => {
    const f = await teamRunFixture();
    const { store, card } = f;
    f.git('branch', 'release/2');
    f.git('commit', '--allow-empty', '-qm', 'Project moves ahead');
    const agent = store.saveAgent({ name: 'Local Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    const previous = store.createSession({ cardId: card.id, agentId: agent.id });
    const thread = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    store.linkCodexThread(previous.id, thread);
    store.finishSession(previous.id, 'stopped', null);
    const choose = (ref: string | null) => setHostCardBase(store, {
      credential: f.owner.credential, workspaceId: f.scope.workspaceId, memberId: f.scope.expectedMemberId,
    }, { projectId: f.projectId, cardId: card.id, ref, seenAt: teamCardBase(store.db, card.id)?.at ?? null });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const resume = { sessionId: previous.id };
    const evidence = await import('../../src/main/session-evidence');
    const read = evidence.captureRunGit;
    const capture = vi.spyOn(evidence, 'captureRunGit').mockImplementationOnce((cwd, scope) => {
      const observed = read(cwd, scope);
      // The owner fixes the base after preflight but before the local session is claimed.
      choose('refs/heads/release/2');
      return observed;
    });
    try {
      expect(() => runner.resumeCodex(resume)).toThrow(TEAM_BASE_OWN_FOLDER);
      expect(teamCardBase(store.db, card.id)?.branch).toBe('release/2');
      expect(() => runner.resumeCodex({ ...resume, picker: true })).toThrow(TEAM_BASE_OWN_FOLDER);
      expect(() => runner.resumeCodex({ ...resume, continueTurn: true })).toThrow(TEAM_BASE_OWN_FOLDER);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(store.latestSession(card.id)?.id).toBe(previous.id);
      expect(store.cardWorktree(card.id)).toBeFalsy();
      expect(mock.launches).toHaveLength(0);

      choose(null);
      expect(runner.resumeCodex(resume).codexThreadId).toBe(thread);
      expect(mock.launches).toMatchObject([{ cwd: f.path, args: ['resume', thread] }]);
    } finally { capture.mockRestore(); runner.dispose(); }
  }, 30_000);

  it('adds one short message only when the conversation has to go on by itself, never the old task', () => {
    const { store, card, agent } = fixture();
    const first = store.createSession({ cardId: card.id, agentId: agent.id });
    const threadId = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    store.linkCodexThread(first.id, threadId);
    store.finishSession(first.id, 'stopped', null);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      const next = runner.resumeCodex({ sessionId: first.id, continueTurn: true });
      expect(next.codexThreadId).toBe(threadId);
      expect(mock.launches[0]?.args).toEqual(['resume', threadId, 'The usage limit has reset. Continue where you left off, in the language of this conversation.']);
      expect(mock.launches[0]?.args.join(' ')).not.toContain(card.title);
      runner.stop(next.id);
    } finally { runner.dispose(); store.close(); }
  });

  it('stops a usage-limit continuation in both launch paths after a project rule changed on an unchanged card', async () => {
    const { store, card, agent } = fixture();
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    let ended = false;
    const runner = new SessionRunner(store, () => undefined, () => { ended = true; }, null, null, async () => false);
    try {
      addStarterRules(store, { projectId: card.projectId, rules: ['Read temperatures in Celsius.'] });
      const first = runner.start({ cardId: card.id, agentId: agent.id, mode: 'interactive' });
      store.linkCodexThread(first.id, id);
      mock.launches[0]!.exit({ exitCode: 1 });
      await vi.waitFor(() => expect(ended).toBe(true));
      expect(() => runner.resumeCodex({ sessionId: first.id, picker: true })).toThrow('bestätigtes Gespräch');
      const rule = listReviewRules(store, card.projectId)[0]!;
      updateReviewRule(store, { projectId: card.projectId, id: rule.id, body: 'Read temperatures in Kelvin.' });
      expect(() => runner.resumeCodex({ sessionId: first.id, continueTurn: true })).toThrow('geltenden Regeln');
      expect(() => runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', conversation: { id } })).toThrow('geltenden Regeln');
      expect(mock.launches).toHaveLength(1);
    } finally { runner.dispose(); store.close(); }
  });

  it('sends no message into a conversation that is not proven', () => {
    const { store, previous } = fixture();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      expect(() => runner.resumeCodex({ sessionId: previous.id, continueTurn: true })).toThrow('kein gespeichertes Codex-Gespräch');
      expect(mock.launches).toHaveLength(0);
    } finally { runner.dispose(); store.close(); }
  });

  it('links only a running Codex session and ignores model text pretending to be a JSONL event', () => {
    const { store, card, agent, previous } = fixture();
    store.saveAgent({ ...agent, args: [] });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    try {
      const active = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      expect(mock.launches[0]?.args).toContain('--json');
      expect(mock.launches[0]?.args).toContain('--ephemeral');
      expect(store.session(active.id).codexEphemeral).toBe(true);
      mock.launches[0]!.data('{"type":"item.completed","item":{"type":"agent_message","text":"{\\"type\\":\\"thread.started\\",\\"thread_id\\":\\"00000000-0000-0000-0000-000000000000\\"}"}}\n');
      expect(store.session(active.id).codexThreadId).toBeNull();
      mock.launches[0]!.data('{"type":"thread.started","thread_id":"01a20afb-b90e-7e43-aabe-7d0a76dc3b63"}\n');
      expect(store.session(active.id).codexThreadId).toBe(id);
      expect(store.session(active.id).output).toContain(`Codex-Lauf-ID (nicht zum Fortsetzen gespeichert): ${id}`);
      expect(() => store.linkCodexThread(active.id, '00000000-0000-0000-0000-000000000000')).toThrow('widerspricht');
      runner.stop(active.id);
      expect(() => store.linkCodexThread(active.id, id)).toThrow('nicht zugeordnet');
      expect(store.session(previous.id).codexThreadId).toBeNull();
    } finally { runner.dispose(); store.close(); }
  });

  it('keeps the conversation of a one-shot run only when asked, and goes on there without the old task', async () => {
    const { store, card, agent } = fixture();
    store.saveAgent({ ...agent, args: [] });
    let ended = 0;
    const runner = new SessionRunner(store, () => undefined, () => { ended += 1; }, null, null, async () => false);
    const end = async (index: number) => {
      mock.launches[index]!.exit({ exitCode: 1 });
      await vi.waitFor(() => expect(ended).toBe(index + 1));
    };
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    const overrides = { model: 'step-model', effort: 'low' as const };
    const start = (conversation: { id: string | null; changed?: boolean }) =>
      runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task', overrides, conversation });
    try {
      const first = start({ id: null });
      expect(mock.launches[0]!.args).not.toContain('--ephemeral');
      expect(mock.launches[0]!.args).not.toContain('resume');
      expect(mock.launches[0]!.args.at(-1)).toContain('Synthetic task');
      mock.launches[0]!.data(`{"type":"thread.started","thread_id":"${id}"}\n`);
      // Still one run of a step, so nobody can open it in a terminal and give it more rights.
      expect(store.session(first.id)).toMatchObject({ codexEphemeral: true, codexThreadId: id });
      expect(store.session(first.id).output).toContain(`Codex-Gespräch: ${id}`);
      await end(0);
      expect(() => runner.resumeCodex({ sessionId: first.id })).toThrow('lässt sich nicht als Gespräch öffnen');

      const next = start({ id });
      const { args } = mock.launches[1]!;
      expect(args.slice(-3)).toEqual(['resume', id, 'The usage limit has reset. Continue where you left off, in the language of this conversation.']);
      // codex exec takes its options only in front of `resume`.
      expect(args.slice(0, args.indexOf('resume'))).toEqual(expect.arrayContaining(['exec', '--json', '--approve-for-me', '--output-last-message', '-m', 'step-model', '-c', 'model_reasoning_effort="low"']));
      expect(args).not.toContain('--ephemeral');
      expect(args.join(' ')).not.toContain('Synthetic task');
      expect(sessionRunEvidence(store, { projectId: card.projectId, sessionId: next.id }).launch?.sources).toEqual(['codex-resume-id']);
      await end(1);

      start({ id, changed: true });
      expect(mock.launches[2]!.args.at(-3)).toBe('resume');
      expect(mock.launches[2]!.args.at(-1)).toMatch(/^The task has changed since your last turn\.[\s\S]*Synthetic task/);
      await end(2);
    } finally { runner.dispose(); store.close(); }
  });

  it('keeps no conversation for an interactive run or another agent', () => {
    const { store, card, agent } = fixture();
    const other = store.saveAgent({ name: 'Other fixture', kind: 'custom', command: process.execPath, args: ['{prompt}'], model: null, enabled: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, prompt: 'Synthetic task', conversation: { id: null } };
    try {
      for (const start of [{ ...input, mode: 'interactive' as const }, { ...input, agentId: other.id }])
        expect(() => runner.start(start)).toThrow('Only a one-shot run of Codex or Claude Code keeps its conversation.');
      expect(mock.launches).toHaveLength(0);
    } finally { runner.dispose(); store.close(); }
  });

  it('retains the ephemeral marker after reopening and blocks a false Codex resume', () => {
    const { root, store, card, agent } = fixture();
    const run = store.createSession({ cardId: card.id, agentId: agent.id, codexEphemeral: true });
    store.linkCodexThread(run.id, '01a20afb-b90e-7e43-aabe-7d0a76dc3b63');
    store.finishSession(run.id, 'exited', 0);
    store.close();
    const reopened = new StudioStore(join(root, 'store.sqlite'));
    const runner = new SessionRunner(reopened, () => undefined, () => undefined);
    try {
      expect(reopened.session(run.id).codexEphemeral).toBe(true);
      expect(() => runner.resumeCodex({ sessionId: run.id })).toThrow('lässt sich nicht als Gespräch öffnen');
      expect(mock.launches).toHaveLength(0);
    } finally { runner.dispose(); reopened.close(); }
  });

  it('starts a fresh Studio session in the same directory without replaying a prompt or choosing --last', () => {
    const { root, store, previous } = fixture();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      const next = runner.resumeCodex({ sessionId: previous.id });
      expect(next.id).not.toBe(previous.id);
      expect(next.state).toBe('running');
      expect(mock.launches).toHaveLength(1);
      expect(mock.launches[0]).toMatchObject({ executable: process.execPath, args: ['resume', '--include-non-interactive'], cwd: root });
      expect(mock.launches[0]!.args).not.toContain('--last');
      expect(mock.launches[0]!.args).not.toContain('--search');
      expect(store.session(previous.id).state).toBe('failed');
      mock.launches[0]!.data('Picker ready');
      expect(store.session(next.id).output).toContain('Picker ready');
      runner.writeRaw({ sessionId: next.id, data: '\x1b[A' });
      expect(mock.launches[0]!.writes).toEqual(['\x1b[A']);
      runner.stop(next.id);
      expect(store.session(next.id).state).toBe('stopped');
    } finally {
      runner.dispose();
      store.close();
    }
  });

  it('rejects running, archived, and non-Codex source sessions without spawning', () => {
    const { store, card, previous } = fixture();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const running = store.createSession({ cardId: card.id, agentId: previous.agentId });
    expect(() => runner.resumeCodex({ sessionId: running.id })).toThrow('Laufende');
    store.finishSession(running.id, 'exited', 0);
    store.setCardArchived({ id: card.id, archived: true });
    expect(() => runner.resumeCodex({ sessionId: previous.id })).toThrow('Archivierte');
    store.setCardArchived({ id: card.id, archived: false });
    const other = store.saveAgent({ name: 'Other', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
    const nonCodex = store.createSession({ cardId: card.id, agentId: other.id });
    store.finishSession(nonCodex.id, 'failed', 1);
    expect(() => runner.resumeCodex({ sessionId: nonCodex.id })).toThrow('Codex');
    expect(mock.launches).toHaveLength(0);
    runner.dispose();
    store.close();
  });

  it('does not recreate a lost worktree from a previous session', () => {
    const { store, card, agent } = fixture();
    const old = store.createSession({ cardId: card.id, agentId: agent.id, worktreePath: join(tmpdir(), 'synthetic-missing-worktree') });
    store.finishSession(old.id, 'failed', 1);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    expect(() => runner.resumeCodex({ sessionId: old.id })).toThrow('nicht mehr verknüpft');
    expect(mock.launches).toHaveLength(0);
    expect(store.snapshot(card.projectId).sessions).toHaveLength(2);
    runner.dispose();
    store.close();
  });
});
