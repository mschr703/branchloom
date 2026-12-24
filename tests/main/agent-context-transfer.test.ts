import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localAgentContext } from '../../src/main/agent-context-transfer';
import { addCardContextReference } from '../../src/main/card-context';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { editRunHandoff, recordAgentHandoff, recordFinalHandoff } from '../../src/main/run-handoff';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { TeamPlanTransfer } from '../../src/main/team-plan-transfer';
import type { TeamProjectDirectory } from '../../src/shared/cloud-account';
import type { HandoffNotes } from '../../src/shared/run-handoff';
import { AGENT_CONTEXT_BYTES, checkedAgentContext, type AgentContext } from '../../src/shared/team-agent-context';
import type { ImportTeamPlan, TransferReceipt } from '../../src/shared/team-plan-transfer';
import { hostedProject, notes } from './agent-context-fixture';

/** A project on the device of its owner. Its agents are only simulated. */
function device() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-owner-context-')), path = join(root, 'projekt');
  mkdirSync(path);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  const file = (name: string) => { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), name); };
  const commit = (name: string) => { file(name); git('add', '-f', name); git('commit', '-qm', name); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  commit('docs/karte.md'); commit('src/route.ts');
  const project = store.createProject({ name: 'Festival', path }), columnId = store.snapshot(project.id).columns[0]!.id;
  const create = (title: string) => store.createCard({ projectId: project.id, columnId, title, description: 'Synthetic brief' }).id;
  let made = 0;
  const rule = (body: string, enabled = 1) => store.db.prepare(`INSERT INTO review_rules (id, project_id, body, enabled, source_kind, source_id, source_label, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'plan', ?, 'Planzeile 1', '2026-12-01', ?)`).run(randomUUID(), project.id, body, enabled, randomUUID(), `2026-12-01T10:00:${String(59 - made++).padStart(2, '0')}.000Z`);
  const agent = store.saveAgent({ name: 'Simulated agent', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  let day = 0;
  const run = async (cardId: string, { says = notes, makes, state = 'exited', exit = 0 }: { says?: HandoffNotes | string | null; makes?: string; state?: 'exited' | 'stopped'; exit?: number } = {}) => {
    const { id } = reserveCardSession(store, { cardId, agentId: agent.id });
    recordSessionLaunch(store, { sessionId: id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none', git: captureRunGit(path, 'project') });
    if (says && typeof says !== 'string') recordAgentHandoff(store, id, says);
    const head = makes && commit(makes);
    const ended = store.finishSession(id, state, exit);
    if (typeof says === 'string') recordFinalHandoff(store, ended, says);
    await recordSessionGitResult(store, id, path);
    store.db.prepare('DELETE FROM session_finalizations WHERE session_id = ?').run(id);
    store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(`2026-12-${String(++day).padStart(2, '0')}T10:00:00.000Z`, id);
    return { id, head };
  };
  return { store, path, git, file, commit, projectId: project.id, create, rule, run, refer: (cardId: string, kind: 'file' | 'folder' | 'url', target: string) => addCardContextReference(store, { cardId, kind, target }),
    known: () => localAgentContext(store, project.id) };
}

it('collects the rules that are switched on, committed paths and the reports the next runs would get here', async () => {
  const d = device(), card = d.create('Route'), other = d.create('Tarife');
  d.create('Leer');
  d.rule('Preise immer in Cent.'); d.rule('Alte Regel.', 0); d.rule('Tests zuerst.');
  d.refer(card, 'file', 'docs/karte.md'); d.refer(card, 'folder', 'src'); d.refer(other, 'url', 'https://example.invalid/privat');
  await d.run(card, { says: { ...notes, new: 'Ganz alt.' } });
  const built = await d.run(card, { makes: 'src/stops.ts' });
  await d.run(card, { says: { ...notes, new: 'Dazwischen.' } });
  const last = await d.run(card, { says: { ...notes, new: 'Nur nachgesehen.' }, state: 'stopped', exit: 1 });
  expect(d.known()).toEqual({ held: [], cut: 0, context: { rules: ['Preise immer in Cent.', 'Tests zuerst.'], paths: [{ cardId: card, entries: ['docs/karte.md', 'src/'] }],
    runs: [{ cardId: card, runId: last.id, startedAt: '2026-12-04T10:00:00.000Z', endedAt: expect.any(String), finished: false, stopped: true, changed: false, edited: false, notes: { ...notes, new: 'Nur nachgesehen.' }, git: expect.objectContaining({ committed: false }) },
      { cardId: card, runId: built.id, startedAt: '2026-12-02T10:00:00.000Z', endedAt: expect.any(String), finished: true, stopped: false, changed: false, edited: false, notes, git: { head: built.head, committed: true, dirty: false, files: ['src/stops.ts'], fileCount: 1 } }] } });
  expect(checkedAgentContext(d.known().context)).toEqual(d.known().context);
});

it('keeps on the device what may name credentials, what was never committed and what an agent only said to its user', async () => {
  const d = device(), card = d.create('Route'), token = `${'gh'}p_${'a1B2'.repeat(9)}`;
  d.rule(`Anmelden mit ${token}`); d.rule('Tests zuerst.');
  await d.run(card, { says: 'Ich habe dir die Route gebaut.', makes: 'src/stops.ts' });
  d.file('Notizen.txt'); d.refer(card, 'file', 'Notizen.txt');
  d.commit('.env.test'); d.refer(card, 'file', '.env.test'); d.commit(`docs/${token}.md`); d.refer(card, 'file', `docs/${token}.md`); d.refer(card, 'file', 'docs/karte.md');
  const { held, context } = d.known();
  expect(held).toEqual([{ kind: 'rule', name: 'Anmelden mit …', reason: 'private' }, { kind: 'path', name: 'Notizen.txt', reason: 'uncommitted' },
    { kind: 'path', name: '.env.test', reason: 'private' }, { kind: 'path', name: 'docs/…', reason: 'private' }]);
  expect(context).toMatchObject({ rules: ['Tests zuerst.'], paths: [{ cardId: card, entries: ['docs/karte.md'] }], runs: [{ notes: null, git: { files: ['src/stops.ts'] } }] });
});

it('names each rule and path that stays once, and never the part that looks private', () => {
  const d = device(), card = d.create('Route'), other = d.create('Tarife');
  d.rule('Passwort: geheim123 für den Probezugang nehmen.'); d.rule(`Lies\n  erst ${['', 'home', 'max', 'notizen.md'].join('/')}${' und mehr'.repeat(30)}`); d.rule(`${'Lange Regel '.repeat(20)}token: abc`); d.rule('ghp_' + 'a1B2'.repeat(9));
  d.file('neu.md'); d.refer(card, 'file', 'neu.md'); d.refer(other, 'file', 'neu.md'); d.refer(card, 'folder', '.');
  const { held, context } = d.known();
  expect(held.map(({ name }) => name)).toEqual(['Passwort: …', 'Lies erst …', `${'Lange Regel '.repeat(6)}Lange …`, '…', 'neu.md']);
  expect(JSON.stringify(held)).not.toMatch(/geheim|max|abc|ghp_/);
  expect(context).toEqual({ rules: [], paths: [], runs: [] });
});

it('says which reports the person corrected and which task is a different one by now', async () => {
  const d = device(), card = d.create('Route');
  const { id } = await d.run(card);
  editRunHandoff(d.store, { projectId: d.projectId, sessionId: id, notes: { ...notes, new: 'Berichtigt.' } });
  d.store.updateCard({ id: card, description: 'Etwas anderes.' });
  expect(d.known().context.runs).toMatchObject([{ edited: true, changed: true, notes: { new: 'Berichtigt.' } }]);
});

it('hands on what it can without a Git repository', async () => {
  const d = device(), card = d.create('Route');
  d.rule('Tests zuerst.'); d.refer(card, 'file', 'docs/karte.md');
  rmSync(join(d.path, '.git'), { recursive: true, force: true });
  expect(d.known()).toMatchObject({ held: [{ kind: 'path', name: 'docs/karte.md', reason: 'uncommitted' }], context: { rules: ['Tests zuerst.'], paths: [] } });
});

it('leaves out the oldest reports when all of them are more than one request takes', async () => {
  const d = device(), card = d.create('Route'), { id } = await d.run(card);
  const long = JSON.stringify({ new: 'ü'.repeat(1_600), use: '', checked: '', open: '' });
  const copy = (table: string, row: Record<string, unknown>) => d.store.db.prepare(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row));
  const session = d.store.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Record<string, unknown>;
  d.store.db.transaction(() => {
    for (let index = 0; index < 700; index++) {
      const cardId = d.create(`Karte ${index}`), sessionId = randomUUID();
      copy('sessions', { ...session, id: sessionId, card_id: cardId, started_at: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString() });
      copy('run_handoffs', { session_id: sessionId, notes_json: long, received_at: '2026-11-01T00:00:00.000Z' });
    }
  })();
  const { context, cut } = d.known();
  expect(cut).toBeGreaterThan(0);
  expect(context.runs.length + cut).toBe(701);
  expect(Buffer.byteLength(JSON.stringify(context))).toBeLessThanOrEqual(AGENT_CONTEXT_BYTES);
  // The newest ones stay.
  expect(context.runs[0]!.runId).toBe(id);
  expect(context.runs.at(-1)!.startedAt > new Date(Date.UTC(2026, 10, 1, 0, cut - 1)).toISOString()).toBe(true);
});

/** The move itself goes to a double of the cloud directory, everything after it to a real hosted coordinator with synthetic accounts. */
async function move() {
  const d = device(), server = await hostedProject(d.git('rev-parse', 'HEAD'));
  const card = d.create('Karte');
  // The same card has the same id on both sides. The import into the team server is tested with the service.
  const row = { ...server.store.db.prepare('SELECT * FROM cards WHERE id = ?').get(server.card) as object, id: card };
  server.store.db.prepare(`INSERT INTO cards (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row));
  d.rule('Tests zuerst.'); d.refer(card, 'file', 'docs/karte.md'); await d.run(card);
  const scope = { projectId: d.projectId, workspaceId: server.workspaceId, expectedMemberId: server.owner.id };
  const directory: TeamProjectDirectory = { workspaceId: scope.workspaceId, memberId: scope.expectedMemberId, importVersion: 1, limit: 3, projects: [], members: [] };
  const cloud = { cancelImport: vi.fn(async () => {}), teamProjectDirectory: vi.fn(async () => directory),
    importPlan: vi.fn(async (_scope: unknown, data: ImportTeamPlan | Omit<ImportTeamPlan, 'plan'>): Promise<TransferReceipt> => {
      if (!('plan' in data)) throw Error('CLOUD_UPDATE');
      expect(data.digest).toBe(createHash('sha256').update(JSON.stringify(data.plan)).digest('hex'));
      directory.projects.push({ id: server.projectId, name: data.plan.name, primary: false, access: [] });
      return { id: server.projectId, name: data.plan.name, digest: data.digest };
    }) };
  const remote = server.client(), context = { takesAgentContext: vi.fn(remote.takesAgentContext.bind(remote)), giveAgentContext: vi.fn(remote.giveAgentContext.bind(remote)) };
  const transfer = () => new TeamPlanTransfer(d.store, cloud, { checkout: vi.fn(() => null), setCheckout: vi.fn(() => d.path) }, undefined, context);
  return { d, server, card, scope, cloud, context, transfer: transfer(), again: transfer,
    task: async () => (await server.client(server.developer).cardBrief({ ...server.target(server.developer, card), withTask: true }))!.task! };
}

it('shows what agents of the team would get and hands it over with the move', async () => {
  const f = await move();
  const shown = await f.transfer.preview(f.scope);
  expect(shown.context).toMatchObject({ supported: true, held: [], cut: 0, titles: { [f.card]: 'Karte' }, context: { rules: ['Tests zuerst.'], paths: [{ entries: ['docs/karte.md'] }], runs: [{ notes }] } });
  // The path is no longer among what stays here.
  expect(shown.excluded.references).toBe(0);
  expect(f.context.giveAgentContext).not.toHaveBeenCalled();
  expect(await f.transfer.confirm({ ...f.scope, previewId: shown.previewId, confirmed: true, shareContext: true })).toMatchObject({ id: f.server.projectId, context: 'given' });
  expect(await f.task()).toMatchObject({ rules: { entries: ['Tests zuerst.'] }, references: { entries: ['docs/karte.md'] }, previous: { moved: true, notes } });
  expect(f.again().backups()).toMatchObject([{ projectId: f.d.projectId, contextGiven: { rules: 1, paths: 1, runs: 1, skipped: 0 } }]);
});

it('keeps everything here without the consent of the owner, who can still hand it over later', async () => {
  const f = await move(), { previewId } = await f.transfer.preview(f.scope);
  const result = await f.transfer.confirm({ ...f.scope, previewId, confirmed: true });
  expect(result).not.toHaveProperty('context');
  expect(f.context.giveAgentContext).not.toHaveBeenCalled();
  expect(await f.task()).toMatchObject({ previous: null });
  const later = f.again();
  expect(later.backups()).toMatchObject([{ contextGiven: null }]);
  const shown = (await later.previewContext(f.d.projectId))!;
  expect(shown).toMatchObject({ supported: true, context: { rules: ['Tests zuerst.'] } });
  f.d.rule('Eine neue Regel.');
  await expect(later.giveContext({ projectId: f.d.projectId, digest: shown.digest })).rejects.toThrow('PLAN_CHANGED');
  const { digest } = (await later.previewContext(f.d.projectId))!;
  expect(await later.giveContext({ projectId: f.d.projectId, digest })).toMatchObject({ rules: 2, paths: 1, runs: 1 });
  expect(await f.task()).toMatchObject({ rules: { total: 2 }, previous: { moved: true } });
  expect(later.backups()).toMatchObject([{ contextGiven: { rules: 2 } }]);
});

it('finishes the move even if handing over fails, and takes a lost answer for what it was', async () => {
  const f = await move(), { previewId } = await f.transfer.preview(f.scope);
  f.context.giveAgentContext.mockImplementationOnce(async (scope, context) => { await f.server.client().giveAgentContext(scope, context); throw Error('Coordinator is unavailable.'); });
  expect(await f.transfer.confirm({ ...f.scope, previewId, confirmed: true, shareContext: true })).toMatchObject({ id: f.server.projectId, context: 'open' });
  expect(f.transfer.backups()).toMatchObject([{ remoteId: f.server.projectId, contextGiven: null }]);
  const { digest } = (await f.transfer.previewContext(f.d.projectId))!;
  expect(await f.transfer.giveContext({ projectId: f.d.projectId, digest })).toMatchObject({ rules: 1, repeated: true });
  expect(f.transfer.backups()).toMatchObject([{ contextGiven: { rules: 1 } }]);
});

it('moves nothing when the rules changed after they were shown', async () => {
  const f = await move(), { previewId } = await f.transfer.preview(f.scope);
  f.d.rule('Eine neue Regel.');
  await expect(f.transfer.confirm({ ...f.scope, previewId, confirmed: true, shareContext: true })).rejects.toThrow('PLAN_CHANGED');
  expect(f.cloud.importPlan).not.toHaveBeenCalled();
});

it('says so when the team server cannot take it yet, and moves the plan as before', async () => {
  const f = await move();
  f.context.takesAgentContext.mockResolvedValue(false);
  const shown = await f.transfer.preview(f.scope);
  expect(shown.context).toMatchObject({ supported: false });
  expect(shown.excluded.references).toBe(1);
  await expect(f.transfer.confirm({ ...f.scope, previewId: shown.previewId, confirmed: true, shareContext: true })).rejects.toThrow('PLAN_CHANGED');
  const { previewId } = await f.transfer.preview(f.scope);
  expect(await f.transfer.confirm({ ...f.scope, previewId, confirmed: true })).toMatchObject({ id: f.server.projectId });
});

it('shows no word of it while the plan itself must not leave the device', async () => {
  const f = await move();
  f.d.store.updateCard({ id: f.card, title: `Anmelden mit ${'gh'}p_${'a1B2'.repeat(9)}` });
  const shown = await f.transfer.preview(f.scope);
  expect(shown).toMatchObject({ blocked: true });
  expect(shown).not.toHaveProperty('context');
});

it('mentions nothing in a project that has nothing of it, and only knows projects that moved', async () => {
  const d = device();
  d.create('Leer');
  expect(d.known()).toEqual({ held: [], cut: 0, context: { rules: [], paths: [], runs: [] } satisfies AgentContext });
  const f = await move();
  await expect(f.transfer.previewContext(f.d.projectId)).rejects.toThrow('PLAN_INVALID');
  f.d.store.db.prepare('DELETE FROM review_rules').run(); f.d.store.db.prepare('DELETE FROM card_context_refs').run(); f.d.store.db.prepare('DELETE FROM sessions').run();
  expect(await f.transfer.preview(f.scope)).not.toHaveProperty('context');
});
