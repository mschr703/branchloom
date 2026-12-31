import { createHash, randomUUID } from 'node:crypto';
import * as checkout from '../../src/main/worktree-space';
import { COMMANDS_NOTE, MEMBER_COMMANDS_NOTE } from '../../src/main/claude-commands';
import { localMemberWorktreePath } from '../../src/main/team-member-device';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createStudioDevelopmentFile } from '../../src/main/studio-development-file';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { RobloxStudio, setProjectStudio, studioNote } from '../../src/main/roblox-studio';
import { RobloxStudioBridge } from '../../src/main/roblox-studio-bridge';
import { StudioStore } from '../../src/main/store';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import type { TeamCardTask } from '../../src/shared/team-card-task';
import type { TeamCoordinationGroup, TeamRunCoordinationTarget } from '../../src/shared/team-coordination';
import { interruptedWork, runLocalMemberProcess, runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { commit as commitFiles, git as repoGit, put } from './finished-card';
import { MemberRunNotes } from '../../src/main/team-member-run-notes';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { TeamMemberReportOutboxStore } from '../../src/main/team-member-report-outbox';
import { studioStandIn } from './roblox-studio-stand-in';

// The real count of a Windows command line, also where these tests run on another system.
const system = vi.hoisted(() => ({ windows: false }));
vi.mock('../../src/main/windows-command-line', async original => {
  const real = await original<typeof import('../../src/main/windows-command-line')>();
  return { ...real, commandLineSurplus: (executable: string, args: readonly string[]) => real.commandLineSurplus(executable, args, system.windows ? 'win32' : 'linux') };
});

const roots: string[] = [], ends: Array<() => void> = [];
// What still uses a folder ends first. Under Windows the folder could not be removed otherwise.
afterEach(() => { for (const end of ends.splice(0)) end(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-worker-')); roots.push(root);
  const checkoutPath = join(root, 'checkout');
  const worktreeBase = join(root, 'worktrees');
  mkdirSync(checkoutPath);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: checkoutPath, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']);
  const script = join(root, 'synthetic-agent.cjs');
  writeFileSync(script, `const fs = require('node:fs'); fs.mkdirSync('src',{recursive:true}); fs.writeFileSync('src/member.txt','done'); process.stdout.write('local only');`);
  const input = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
    expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(), checkoutPath, worktreeBase,
    agent: { id: randomUUID(), name: 'Synthetic local agent', kind: 'custom' as const,
      command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true } };
  const run: TeamMemberRun = { id: randomUUID(), workspaceId: input.workspaceId, projectId: input.projectId,
    cardId: input.cardId, actorId: randomUUID(), deviceId: input.deviceId, mutationId: input.mutationId,
    cardRevision: 0, baseCommit: git(['rev-parse', 'HEAD']), cardTitle: 'Build a view',
    cardBrief: 'Use sample data.', state: 'reserved', createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(), updatedAt: new Date().toISOString(),
    exitCode: null, stopRequestedAt: null, changedPaths: [] };
  const calls: string[] = [];
  let state = run;
  const remote: TeamMemberRunRemote = {
    async reserveMemberRun() { calls.push('reserve'); return { run: state, repeated: false }; },
    async claimMemberRun() { calls.push('claim'); state = { ...state, state: 'dispatching' }; return { run: state, claimed: true }; },
    async reportMemberRun(report) { calls.push(report.state); state = { ...state, state: report.state,
      exitCode: report.exitCode ?? null, changedPaths: report.changedPaths ?? [] }; return state; },
    async cancelMemberRun() { calls.push('cancel'); state = { ...state, state: 'cancelled' }; return state; },
  };
  return { root, input, run, calls, remote, /** The same card once more. */ reset: () => { run.id = randomUUID(); state = { ...run, state: 'reserved' }; } };
}

it.each([108, 147])('launches and reopens a worker with a %i character profile', async length => {
  const f = fixture();
  const profile = join(f.root, 'p'.repeat(Math.max(8, length - 1 - f.root.length)));
  mkdirSync(profile);
  const { workspaceId, projectId } = f.input;
  const checkoutPath = await prepareEmptyTeamCheckout(profile, workspaceId, projectId, f.run.actorId);
  f.run.baseCommit = emptyTeamCommit(projectId);
  const worktreeBase = join(profile, 'worktrees');
  const result = await runTeamMemberWorker({ ...f.input, checkoutPath, worktreeBase, remote: f.remote });
  expect(result.state).toBe('succeeded');
  expect(result.changedPaths).toEqual(['src/member.txt']);
  expect(f.calls).toContain('claim');
  expect(f.calls).not.toContain('cancel');
  expect(localMemberWorktreePath(worktreeBase, projectId, f.run.id)).toBe(result.worktreePath);
}, 30_000);

it.skipIf(process.platform !== 'win32')('names the reason when the folder of the run lies too deep for Git', async () => {
  const f = fixture();
  const worktreeBase = join(f.root, 'w'.repeat(213 - f.root.length));
  await expect(runTeamMemberWorker({ ...f.input, worktreeBase, remote: f.remote })).rejects.toThrow('ist für Git unter Windows zu lang.');
  expect(f.calls).toContain('cancel');
  expect(f.calls).not.toContain('running');
}, 30_000);

it.each(['private','public'] as const)('uses the selected %s policy without exposing protected filenames', async visibility => {
  const f = fixture();
  const repository = { id:'47', revision:3, fullName:'example/source', commit:f.run.baseCommit,
    visibility, rules:'Review the purchase screen', privatePaths:['src/member.txt'], defaultBranch:'main', ownerType:'User' as const };
  writeFileSync(join(f.root,'synthetic-agent.cjs'), `const fs=require('node:fs');const prompt=process.argv[2];
    if(!prompt.includes('Review the purchase screen')||!prompt.includes('example/source'))process.exit(3);
    fs.mkdirSync('src',{recursive:true});fs.writeFileSync('src/member.txt','work');`);
  const reserve = vi.spyOn(f.remote,'reserveMemberRun'), claim = vi.spyOn(f.remote,'claimMemberRun');
  const report = vi.spyOn(f.remote,'reportMemberRun');
  const result = await runTeamMemberWorker({ ...f.input,remote:f.remote,repository });
  const pin = { id:repository.id,commit:repository.commit,revision:repository.revision };
  expect(reserve).toHaveBeenCalledWith(expect.objectContaining({repository:pin}));
  expect(claim).toHaveBeenCalledWith(expect.objectContaining({repository:pin}));
  expect(JSON.stringify([...reserve.mock.calls,...claim.mock.calls,...report.mock.calls])).not.toContain('src/member.txt');
  expect(result.reportConfirmed).toBe(true);
  expect(result.state).toBe(visibility==='private'?'succeeded':'failed');
  expect(existsSync(join(result.worktreePath,'src','member.txt'))).toBe(true);
},30_000);

it('brings back the 3D models that the agent described, and the team never hears of that folder', async () => {
  const f = fixture(), received = join(f.root, 'received.txt'), taken: unknown[] = [], shown: string[] = [], part = { name: 'Becken', shape: 'block', size: [3, 1, 3], at: [0, 0, 0], color: '#8899aa' };
  writeFileSync(join(f.root, 'synthetic-agent.cjs'), `const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(received)}, process.argv[2]);
    if (fs.existsSync('BranchloomModels/README.md')) fs.writeFileSync('BranchloomModels/brunnen.json', ${JSON.stringify(JSON.stringify({ name: 'Brunnen', parts: [part] }))}); fs.writeFileSync('market.txt', 'done');`);
  const report = vi.spyOn(f.remote, 'reportMemberRun'), start = (models: 'always' | 'spoken' | 'never', more: object = {}) => runTeamMemberWorker({ ...f.input, remote: f.remote, creations: { part: null, args: [], models },
    onModels: found => { taken.push(found); return '3D-Modelle in „Erstellen“: Brunnen.'; }, onEvent: event => { shown.push(event.data); }, ...more });
  const result = await start('always');
  expect(result).toMatchObject({ state: 'succeeded', changedPaths: ['market.txt'] });
  expect(readFileSync(received, 'utf8')).toContain('BranchloomModels/README.md');
  expect(taken).toEqual([{ cardId: f.input.cardId, models: [{ name: 'Brunnen', model: expect.stringContaining('Becken') }], unusable: [] }]);
  expect(shown.join('')).toContain('[3D-Modelle in „Erstellen“: Brunnen.]');
  expect(existsSync(join(result.worktreePath, 'BranchloomModels'))).toBe(false);
  expect(JSON.stringify(report.mock.calls)).not.toMatch(/Brunnen|BranchloomModels/);
  // Here people make them, the task speaks of none, or nobody would take them.
  for (const [models, more] of [['never'], ['spoken'], ['always', { onModels: undefined }]] as const) {
    f.reset();
    expect(await start(models, more)).toMatchObject({ state: 'succeeded', changedPaths: ['market.txt'] });
  }
  expect(taken).toHaveLength(1);
  // The work of the agent counts, also when its models find no place.
  f.reset();
  expect(await start('always', { onModels: () => { throw Error('Synthetic full disk'); } })).toMatchObject({ state: 'succeeded', changedPaths: ['market.txt'] });
}, 60_000);

it('hands the chosen project knowledge to the local agent and keeps it out of every report', async () => {
  const f = fixture(), received = join(f.root, 'received.txt');
  writeFileSync(join(f.root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(received)}, process.argv[2]);`);
  const spies = (['reserveMemberRun', 'claimMemberRun', 'reportMemberRun'] as const).map(name => vi.spyOn(f.remote, name));
  const knowledgeSources = [{ id: randomUUID(), stamp: 'a'.repeat(64) }];
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, knowledge: 'Projektwissen: Eine Münze ist die kleinste Währung.', knowledgeSources });
  expect(result.state).toBe('succeeded');
  expect(readFileSync(received, 'utf8')).toContain('Use sample data.\n\nProjektwissen: Eine Münze ist die kleinste Währung.');
  expect(JSON.stringify(spies.map(spy => spy.mock.calls))).not.toContain('Münze');
  // The team server learns which releases were used, and only when the run is claimed.
  expect(spies.map(spy => spy.mock.calls.filter(([call]) => 'knowledge' in call).length)).toEqual([0, 1, 0]);
  expect(spies[1]!.mock.calls[0]![0]).toMatchObject({ knowledge: knowledgeSources });
  const plain = fixture(), claim = vi.spyOn(plain.remote, 'claimMemberRun');
  await runTeamMemberWorker({ ...plain.input, remote: plain.remote, knowledge: '', knowledgeSources: [] });
  expect(claim.mock.calls[0]![0]).not.toHaveProperty('knowledge');
  // A credential never reaches a process, even if it slipped through every earlier check.
  const blocked = fixture();
  await expect(runTeamMemberWorker({ ...blocked.input, remote: blocked.remote, knowledge: 'Token ghp_' + 'a1B2'.repeat(9) })).rejects.toThrow('Project knowledge');
}, 30_000);

it('starts with the chosen model and level and tells the team only the program, model and level', async () => {
  const f = fixture(), received = join(f.root, 'received.json');
  writeFileSync(join(f.root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(received)}, JSON.stringify(process.argv.slice(2)));`);
  const agent = { ...f.input.agent, name: 'Privates Konto', kind: 'claude' as const, args: [join(f.root, 'synthetic-agent.cjs'), '--geheim'], model: 'opus' };
  const spies = (['reserveMemberRun', 'claimMemberRun', 'reportMemberRun'] as const).map(name => vi.spyOn(f.remote, name));
  expect((await runTeamMemberWorker({ ...f.input, agent, effort: 'high', remote: f.remote })).state).toBe('succeeded');
  expect(JSON.parse(readFileSync(received, 'utf8')).slice(0, 10)).toEqual(['--geheim', '--permission-mode', 'acceptEdits', '--output-format', 'stream-json', '--verbose', '--model', 'opus', '--effort', 'high']);
  expect(spies[0]).toHaveBeenCalledWith(expect.objectContaining({ agent: { kind: 'claude', model: 'opus', effort: 'high' } }));
  expect(JSON.stringify(spies.map(spy => spy.mock.calls))).not.toMatch(/Privates Konto|geheim/);
  // An own program is named as such. Its command says nothing to the team.
  const own = fixture(), reserve = vi.spyOn(own.remote, 'reserveMemberRun');
  await runTeamMemberWorker({ ...own.input, remote: own.remote });
  expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ agent: { kind: 'custom', model: null, effort: null } }));
}, 30_000);

it('lets Claude Code run commands only after the person at this computer allowed it, and never push', async () => {
  const start = async (more: { commands?: boolean; readOnly?: true }, own: string[] = []) => {
    const f = fixture(), received = join(f.root, 'received.json'), script = join(f.root, 'synthetic-agent.cjs');
    writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(received)}, JSON.stringify({ args: process.argv.slice(2), env: Object.values(process.env) }));`);
    if (more.readOnly) f.run.readOnly = true;
    expect((await runTeamMemberWorker({ ...f.input, agent: { ...f.input.agent, kind: 'claude', args: [script, ...own] }, remote: f.remote, ...more })).state).toBe('succeeded');
    const { args, env } = JSON.parse(readFileSync(received, 'utf8')) as { args: string[]; env: string[] };
    return { args, prompt: args.at(-1)!, pushes: !env.includes('url.branchloom-push-disabled://.pushInsteadOf'), base: f.input.worktreeBase };
  };
  const allowed = await start({ commands: true });
  // The stricter rules, because other people wrote the card.
  expect(allowed.args.slice(0, 4)).toEqual(['--permission-mode', 'auto', '--settings', join(dirname(allowed.base), 'agent-settings', 'claude-commands-team.json')]);
  expect(allowed.prompt).toContain(MEMBER_COMMANDS_NOTE);
  // Only commits can be handed to the team. On own cards Branchloom saves the work itself.
  expect(allowed.prompt).toContain('Commit your finished work');
  expect(allowed.prompt).toContain('Write such code into a file in this folder and run that file');
  expect(COMMANDS_NOTE).toContain('Leave your changes uncommitted');
  expect(allowed.pushes).toBe(false);
  for (const other of [await start({}), await start({ commands: false }), await start({ commands: true, readOnly: true }), await start({ commands: true }, ['--permission-mode', 'plan'])]) {
    expect(other.args).not.toContain('auto');
    expect(other.prompt).not.toContain(MEMBER_COMMANDS_NOTE);
    expect(other.pushes).toBe(true);
  }
}, 30_000);

it('says after the run whether Claude Code was signed in, and only when that is certain', async () => {
  const start = async (events: object[], kind: 'claude' | 'custom' = 'claude') => {
    const f = fixture(), script = join(f.root, 'synthetic-agent.cjs'), said = vi.fn();
    writeFileSync(script, `for (const event of ${JSON.stringify(events)}) process.stdout.write(JSON.stringify(event) + '\\n');`);
    await runTeamMemberWorker({ ...f.input, agent: { ...f.input.agent, kind, args: kind === 'custom' ? [script, '{prompt}'] : [script] }, remote: f.remote, onClaudeSignIn: said });
    return said.mock.calls;
  };
  const refused = [{ type: 'assistant', message: { content: [{ type: 'text', text: 'Not logged in' }] }, error: 'authentication_failed' }, { type: 'result', subtype: 'success', is_error: true, result: 'Not logged in' }];
  expect(await start(refused)).toEqual([['missing']]);
  expect(await start([{ type: 'result', subtype: 'success', is_error: false, result: 'Done' }])).toEqual([['works']]);
  expect(await start([])).toEqual([]);
  expect(await start(refused, 'custom')).toEqual([]);
}, 30_000);

it('lets the run work in Roblox Studio, tells what it changed there and gives Studio back before the team hears of the end', async () => {
  const f = fixture(), outside = studioStandIn([{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }]), store = new StudioStore(join(f.root, 'studio.sqlite')), { db } = store, keep = vi.fn();
  outside.change({ picture: Buffer.from('new seats').toString('base64') });
  const developmentFiles = join(f.root, 'development-files');
  const studio = new RobloxStudio(db, { developmentFiles, find: () => outside.command, onChange: () => {}, wanted: () => false, backups: f.root, settle: 0, keep }), bridge = new RobloxStudioBridge(studio);
  ends.push(() => { bridge.close(); studio.dispose(); store.close(); });
  setProjectStudio(db, { projectId: f.input.projectId, shared: true, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  await bridge.start();
  const received = join(f.root, 'received.json'), script = join(f.root, 'synthetic-agent.cjs');
  writeFileSync(script, `const { BRANCHLOOM_STUDIO_URL: url, BRANCHLOOM_STUDIO_TOKEN: token } = process.env;
    require('node:fs').writeFileSync(${JSON.stringify(received)}, JSON.stringify({ args: process.argv.slice(2), url }));
    const call = (name, args) => fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    if (url) void call('multi_edit', { file_path: 'game.ServerScriptService.Seats' }).then(() => call('screen_capture', { datamodel_type: 'Edit', capture_id: 'one' }));`);
  const input = { ...f.input, agent: { ...f.input.agent, kind: 'claude' as const, args: [script] }, remote: f.remote, commands: true }, shown: string[] = [];
  const work = () => JSON.parse(readFileSync(received, 'utf8')) as { args: string[]; url: string };
  await studio.look();
  const { projectId, workspaceId, cardId } = f.input;
  expect(() => bridge.member({ projectId, workspaceId, cardId })).toThrow('lokale Entwicklungskopie');
  expect(outside.calls()).toEqual([]);
  const original = join(f.root, 'Synthetic Garden.rbxlx');
  writeFileSync(original, 'before');
  const source = { id: 'studio-original', file: basename(original), path: original, mode: 'Edit', persistedToCloud: false };
  outside.change({ studios: [source] });
  await studio.look();
  expect(studio.project(projectId).open).toEqual([]);
  setProjectStudio(db, { projectId, shared: true, place: { key: 'file:' + source.file, name: source.file } });
  expect(() => bridge.member({ projectId, workspaceId, cardId })).toThrow();
  expect(outside.calls()).toEqual([]);
  const path = await createStudioDevelopmentFile(developmentFiles, projectId, original), file = basename(path);
  outside.change({ studios: [source, { id: 'studio-2', name: file, file, path, mode: 'Edit', persistedToCloud: false }] });
  await studio.look();
  const choices = studio.project(projectId).open;
  expect(choices.map(place => place.name)).toEqual([file]);
  setProjectStudio(db, { projectId, shared: true, place: choices[0]! });
  const held = bridge.member({ projectId, workspaceId, cardId });
  expect(() => bridge.member({ projectId, workspaceId, cardId })).toThrow('In Roblox Studio arbeitet gerade eine andere Karte.');
  const claim = f.remote.claimMemberRun.bind(f.remote), report = f.remote.reportMemberRun.bind(f.remote);
  f.remote.claimMemberRun = async target => { expect(studio.wait(f.input.projectId)).toBe('In Roblox Studio arbeitet gerade „Build a view“.'); return claim(target); };
  f.remote.reportMemberRun = async target => { if (target.state !== 'running') expect(studio.wait(f.input.projectId)).toBeNull(); return report(target); };
  expect(await runTeamMemberWorker({ ...input, studio: held, onEvent: event => { shown.push(event.data); } })).toMatchObject({ state: 'succeeded', reportConfirmed: true });
  expect(work().args).toContain('--strict-mcp-config');
  expect(work().args).toContain(join(dirname(f.input.worktreeBase), 'agent-settings', 'claude-commands-team-studio.json'));
  expect(work().args.at(-1)).toContain(studioNote(file));
  expect(shown.join('')).toContain('Roblox Studio, „' + file + '“: ein Skript geändert (game.ServerScriptService.Seats), nicht im Spiel getestet.');
  expect(readFileSync(original, 'utf8')).toBe('before');
  expect(outside.calls()).toEqual(['save_place', 'multi_edit', 'screen_capture', 'save_place']);
  // What the agent looked at goes to the run that the team server named.
  expect(keep.mock.calls.map(([run, { before, after }]) => [run, before, String(after.picture)])).toEqual([[{ projectId, workspaceId, cardId, runId: f.run.id }, undefined, 'new seats']]);
  // Without it the run knows nothing about Studio.
  const plain = fixture();
  expect((await runTeamMemberWorker({ ...input, ...plain.input, agent: input.agent, remote: plain.remote })).state).toBe('succeeded');
  expect(work().url).toBe('');
  expect(work().args.join(' ')).not.toMatch(/mcp-config|Roblox/);
}, 30_000);

it('keeps a run to reading where the column only allows that, and does not believe a changed file', async () => {
  const start = async (script: string, readOnly: boolean, confirmed = readOnly, own = '--dangerously-skip-permissions') => {
    const f = fixture(), received = join(f.root, 'received.json');
    writeFileSync(join(f.root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(received)}, JSON.stringify(process.argv.slice(2)));${script}`);
    if (confirmed) f.run.readOnly = true;
    const agent = { ...f.input.agent, kind: 'claude' as const, args: [join(f.root, 'synthetic-agent.cjs'), own] };
    const reserve = vi.spyOn(f.remote, 'reserveMemberRun'), report = vi.spyOn(f.remote, 'reportMemberRun');
    const result = runTeamMemberWorker({ ...f.input, agent, remote: f.remote, ...(readOnly && { readOnly: true as const }) });
    return { f, result, reserve, report, args: () => JSON.parse(readFileSync(received, 'utf8')) as string[] };
  };
  const reading = await start('', true);
  expect(await reading.result).toMatchObject({ state: 'succeeded', changedPaths: [] });
  expect(reading.reserve).toHaveBeenCalledWith(expect.objectContaining({ access: 'read-only' }));
  expect(reading.args()).not.toContain('--dangerously-skip-permissions');
  expect(reading.args()).toContain('--disallowedTools=mcp__*');
  expect(reading.args().at(-1)).toContain('This column only allows reading.');

  const wrote = await start("require('node:fs').writeFileSync('changed.txt', 'x');", true);
  expect(await wrote.result).toMatchObject({ state: 'failed', exitCode: 0, startError: expect.stringContaining('only allowed reading') });
  expect(wrote.report).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'failed', changedPaths: ['changed.txt'] }));

  const free = await start('', false, false, '--verbose');
  await free.result;
  expect(free.reserve.mock.calls[0]![0]).not.toHaveProperty('access');
  expect(free.args()).toEqual(expect.arrayContaining(['--verbose', '--permission-mode', 'acceptEdits']));
  // What the server confirmed and what this device would start have to be the same.
  for (const [asked, confirmed] of [[true, false], [false, true]] as const) {
    const wrong = await start('', asked, confirmed, '--verbose');
    await expect(wrong.result).rejects.toThrow('invalid member run');
    expect(wrong.f.calls).not.toContain('claim');
  }
}, 30_000);

it('refuses a Claude profile that reaches further than the project folder before it reserves the card', async () => {
  const f = fixture(), agent = { ...f.input.agent, kind: 'claude' as const, args: [...f.input.agent.args, '--dangerously-skip-permissions'] };
  await expect(runTeamMemberWorker({ ...f.input, agent, remote: f.remote })).rejects.toThrow('starten nicht mit dem Profilargument --dangerously-skip-permissions');
  expect(f.calls).toEqual([]);
});

it('refuses a Claude profile that chooses a conversation before reserving even a read-only card', async () => {
  const f = fixture();
  for (const readOnly of [false, true]) {
    const agent = { ...f.input.agent, kind: 'claude' as const, args: [...f.input.agent.args, '--continue'] };
    await expect(runTeamMemberWorker({ ...f.input, agent, remote: f.remote, commands: true, ...(readOnly && { readOnly: true as const }) }))
      .rejects.toThrow('Gespräch der Karte');
  }
  expect(f.calls).toEqual([]);
  expect(existsSync(f.input.worktreeBase)).toBe(false);
});

it('refuses a program that cannot be kept to reading before it reserves the card', async () => {
  const f = fixture();
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote, readOnly: true })).rejects.toThrow('cannot keep this program to reading');
  expect(f.calls).toEqual([]);
});

it('rejects another member reservation before creating a worktree', async () => {
  const f = fixture();
  const memberId = randomUUID();
  const reserve = vi.spyOn(f.remote, 'reserveMemberRun');
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote,
    checkoutSession: { memberId, assertCurrent: async () => {} } })).rejects.toThrow('invalid member run');
  expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ expectedMemberId: memberId }));
  expect(f.calls).toEqual(['reserve']);
  expect(existsSync(f.input.worktreeBase)).toBe(false);
});

it('does not launch a CLI or transmit a report with replacement credentials after claim', async () => {
  const f = fixture();
  const checkoutSession = { memberId: f.run.actorId, assertCurrent: async () => {
    if (f.calls.includes('claim')) throw new TeamRemoteAccessDeniedError(403);
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, checkoutSession });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: false });
  expect(f.calls).toEqual(['reserve', 'claim']);
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(false);
});

function coordinatedFixture() {
  const f = fixture();
  const { workspaceId, projectId, cardId, deviceId } = f.input;
  const group: TeamCoordinationGroup = { id: randomUUID(), revision: 3, stale: false,
    agreement: 'Use JSON everywhere.', updatedAt: new Date().toISOString(), messages: [],
    cards: [cardId, randomUUID()].map((id, i) => ({ id, active: true, changed: false, title: 'Card ' + i })) };
  const snapshot = { workspaceId, projectId, cardId, canManage: false, group };
  const coordination = { id: group.id, revision: group.revision };
  const scope = { workspaceId, projectId, cardId, deviceId, groupId: group.id, revision: group.revision, runId: f.run.id };
  const read = vi.fn(async (_input: TeamRunCoordinationTarget) => snapshot);
  const remote: TeamMemberRunRemote = {
    ...f.remote,
    async reserveMemberRun(input) { return { ...await f.remote.reserveMemberRun(input), coordination }; },
    async teamCoordination() { f.calls.push('preview'); return snapshot; },
    async readTeamRunCoordination(input) { f.calls.push('refresh'); return read(input); },
    async postTeamCoordination() { throw new Error('Unexpected post'); },
  };
  return { ...f, remote, group, scope, snapshot, read };
}

it('counts a long task the way Windows does and starts nothing that would not fit', async () => {
  const f = fixture();
  f.run.cardBrief = 'x'.repeat(27_000) + '"'.repeat(2_000);
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote })).rejects.toThrow('Member task prompt is too long.');
  expect(f.calls).toEqual(['reserve', 'cancel']);
  // Everything else in the line counts as well, the profile of this device included.
  const g = fixture();
  g.run.cardBrief = 'x'.repeat(28_000);
  const withNote = ({ agent }: typeof g.input) => ({ ...agent, args: [...agent.args, '--note', 'y'.repeat(6_000)] });
  system.windows = true;
  try { await expect(runTeamMemberWorker({ ...g.input, agent: withNote(g.input), remote: g.remote })).rejects.toThrow('Member task prompt is too long.'); }
  finally { system.windows = false; }
  expect(g.calls).toEqual(['reserve', 'cancel']);
  // The same task runs where this limit does not exist. Windows itself refuses the line, whatever the app counts.
  const elsewhere = fixture();
  elsewhere.run.cardBrief = g.run.cardBrief;
  expect((await runTeamMemberWorker({ ...elsewhere.input, agent: withNote(elsewhere.input), remote: elsewhere.remote })).state)
    .toBe(process.platform === 'win32' ? 'failed' : 'succeeded');
}, 30_000);

it.each([['the quotation marks', '"', 600, 0], ['the profile', 'x', 1, 6_000]])('says that nothing started when %s make a task with an agreement too long', async (_what, sign, count, profile) => {
  const f = coordinatedFixture();
  f.run.cardBrief = 'x'.repeat(27_500);
  f.group.agreement = sign.repeat(count);
  const agent = { ...f.input.agent, args: [...f.input.agent.args, 'y'.repeat(profile)] };
  system.windows = true;
  try {
    const result = await runTeamMemberWorker({ ...f.input, agent, remote: f.remote });
    expect(result).toMatchObject({ state: 'failed', exitCode: null, changedPaths: [], startError: expect.stringContaining('zusammen zu lang') });
  } finally { system.windows = false; }
}, 30_000);

const cardTask: TeamCardTask = { area: 'Shop', labels: [], nextStep: 'Farbe prüfen', criteria: ['Neben jedem Getränk steht der Preis.'],
  larger: { title: 'Automat bauen', parts: ['Münzen einwerfen'] }, reasons: [], design: 'Design v2\nGroße Umrisse.' };
const keepPrompt = (root: string) => {
  const received = join(root, 'received.txt');
  writeFileSync(join(root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(received)}, process.argv[2]);`);
  return () => readFileSync(received, 'utf8');
};

async function teamPreview(kind: 'shared' | 'repository' | 'legacy' = 'shared', tracked: boolean | ((cwd: string) => void) = false, missing?: 'git' | 'paths') {
  const f = fixture(), prompt = keepPrompt(f.root), device = new StudioStore(join(f.root, 'device.sqlite'));
  ends.push(() => device.close());
  if (tracked) {
    put(f.input.checkoutPath, 'src/source.txt', 'confirmed');
    put(f.input.checkoutPath, 'docs/other.txt', 'excluded');
    if (typeof tracked === 'function') tracked(f.input.checkoutPath);
    commitFiles(f.input.checkoutPath, 'Tracked files');
    f.run.baseCommit = repoGit(f.input.checkoutPath, 'rev-parse', 'HEAD');
  }
  const agent = device.saveAgent({ ...f.input.agent, id: undefined });
  const { workspaceId, projectId, cardId, expectedRevision, checkoutPath } = f.input;
  const { actorId: memberId, baseCommit: head, cardBrief: description } = f.run;
  const prior = { cardId: randomUUID(), title: 'Fare table', done: 'run' as const, at: f.run.updatedAt,
    changed: false, corrected: false, notes: null, git: { head, committed: true, dirty: false, files: ['fares.json'], fileCount: 1 },
    code: { commit: head, reason: 'unknown' as const } };
  const task = { ...cardTask, predecessors: [missing ? { ...prior, code: { commit: null, reason: 'apart' as const },
    git: missing === 'git' ? { ...prior.git, committed: false, dirty: true } : null } : prior] };
  f.run.task = task;
  f.run.cardBrief += '\n\n' + task.design;
  const repository = kind === 'repository' ? { id: '47', revision: 3, fullName: 'example/source', commit: head, visibility: 'private' as const,
    rules: '', privatePaths: [], defaultBranch: 'main', ownerType: 'User' as const } : undefined;
  const actor = { memberId, fingerprint: 'synthetic-session' };
  const brief = { workspaceId, projectId, cardId, memberId, revision: expectedRevision, description,
    task: { ...task, title: f.run.cardTitle } as TeamCardTask & { title: string }, ...(kind !== 'legacy' && { base: repository ? 'a'.repeat(40) : head }) };
  const previous = missing === 'paths' ? { ...f.run, id: randomUUID(), cardId: prior.cardId, cardTitle: prior.title,
    state: 'succeeded' as const, exitCode: 0, changedPaths: ['unshared-path.json'] } : null;
  const predecessor = vi.fn(async () => previous);
  const own = vi.fn<NonNullable<TeamMemberRunRemote['memberRunForCard']>>(async () => ({ ...f.run, state: 'dispatching' as const }));
  const remote = { ...f.remote, cardBrief: async () => brief,
    memberRunForCard: (...args: Parameters<typeof own>) => args[0].cardId === cardId ? own(...args) : predecessor() };
  const workflowStep = missing === 'paths' ? { cardId, cardRevision: expectedRevision, planId: randomUUID(), planRevision: 1,
    step: 1, stepRevision: 1, role: 'review' as const, instruction: 'Check the fare table.' } : undefined;
  const refresh = () => previewMemberStart(device, {
    ...remote, runKnowledge: async () => { throw Error('No knowledge requested'); }
  }, { workspaceId, projectId, cardId, expectedRevision, expectedMemberId: memberId, agentId: agent.id, workflowStep },
  async () => repository, async () => checkoutPath);
  const preview = await refresh();
  expect(preview?.memberTask).toMatch(/^(?:legacy:)?[0-9a-f]{64}$/);
  expect(preview!.missingCode).toEqual(missing && !repository
    ? [{ cardId: prior.cardId, title: prior.title, reason: 'apart', accepted: false }] : []);
  return { ...f, prior, prompt, predecessor, brief, own, actor, refresh, preview: preview!,
    worker: { ...f.input, agent, remote, repository, workflowStep, checkoutSession: { ...actor, assertCurrent: async () => {} }, expectedMemberTask: preview!.memberTask } };
}

it.each(['shared', 'repository', 'legacy'] as const)('starts the previewed task once with its own %s base contract', async kind => {
  const { worker, calls, prompt, preview, predecessor, own, actor } = await teamPreview(kind);
  const sent = (['reserveMemberRun', 'claimMemberRun', 'reportMemberRun'] as const).map(method => vi.spyOn(worker.remote, method));
  const result = await runTeamMemberWorker(worker);
  expect(result.state).toBe('succeeded');
  expect(calls.filter(action => action === 'claim')).toHaveLength(1);
  expect(prompt()).toBe(preview.text);
  expect([1, 2]).toContain(own.mock.calls.length);
  for (const call of own.mock.calls)
    expect(call).toEqual([{ workspaceId: worker.workspaceId, projectId: worker.projectId, cardId: worker.cardId }, actor]);
  if (kind === 'repository') expect(predecessor).not.toHaveBeenCalled();
  else expect(prompt()).toContain('included in this folder');
  for (const spy of sent) expect(JSON.stringify(spy.mock.calls)).not.toContain(preview.memberTask!);
}, 30_000);

it.each(['git', 'paths'] as const)('shows a finished predecessor still on the same base (%s) and stops before reserving', async evidence => {
  const { worker, preview, calls, root } = await teamPreview('shared', false, evidence);
  expect(preview.memberCodeBlocked).toBe(true);
  expect(preview.text).toContain('Fare table');
  if (evidence === 'paths') expect(preview.text).toContain('Current shared workflow step 1 (review)');
  expect(JSON.stringify(preview)).not.toContain('unshared-path.json');
  await expect(runTeamMemberWorker(worker)).rejects.toThrow('Änderungen der Vorgänger');
  expect(calls).toEqual([]);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('does not replace a prior run if the report for the preview is no longer available', async () => {
  const { worker, predecessor, calls, refresh } = await teamPreview('shared', false, 'paths');
  predecessor.mockResolvedValueOnce(null);
  await expect(refresh()).rejects.toThrow('Bericht eines Vorgängers');
  predecessor.mockRejectedValueOnce(Error('offline'));
  await expect(runTeamMemberWorker(worker)).rejects.toThrow('Bericht eines Vorgängers');
  expect(calls).toEqual([]);
}, 30_000);

it.each([true, false])('distinguishes hidden code from visibly empty changes without a preview, hidden=%s', async hidden => {
  const { worker, predecessor, root, calls, refresh } = await teamPreview('shared', false, 'paths');
  const previous = (await predecessor())!;
  const report = { ...previous, changedPaths: [], ...(hidden && { codeHidden: true as const }) };
  predecessor.mockResolvedValue(report);
  if (hidden) await expect(refresh()).rejects.toThrow('Lesezugriff');
  else expect((await refresh())?.memberCodeBlocked).toBeUndefined();
  const launch = runTeamMemberWorker({ ...worker, workflowStep: undefined, expectedMemberTask: undefined });
  if (hidden) {
    await expect(launch).rejects.toThrow('Lesezugriff');
    expect(calls).toEqual(['reserve', 'cancel']);
  } else {
    expect((await launch).state).toBe('succeeded');
    expect(calls.filter(action => action === 'claim')).toHaveLength(1);
  }
  expect(existsSync(join(root, 'received.txt'))).toBe(!hidden);
}, 30_000);

it('stops after the claim if the visible empty result cannot be rechecked', async () => {
  const { worker, predecessor, calls, root } = await teamPreview('shared', false, 'paths');
  predecessor.mockResolvedValueOnce({ ...(await predecessor())!, changedPaths: [] }).mockResolvedValueOnce(null);
  const result = await runTeamMemberWorker({ ...worker, workflowStep: undefined, expectedMemberTask: undefined });
  expect(result).toMatchObject({ state: 'failed', changedPaths: [], startError: expect.stringContaining('Bericht eines Vorgängers') });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('does not waive missing input for a read-only review without a preview', async () => {
  const { worker, run, calls, root } = await teamPreview('shared', false, 'paths');
  run.readOnly = true;
  const agent = { ...worker.agent, kind: 'claude' as const, args: [join(root, 'synthetic-agent.cjs')] };
  await expect(runTeamMemberWorker({ ...worker, agent, workflowStep: undefined, expectedMemberTask: undefined, readOnly: true, leaveOut: ['predecessors'] }))
    .rejects.toThrow('Änderungen der Vorgänger');
  expect(calls).toEqual(['reserve', 'cancel']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('does not launch if the claim first reveals an unmerged result', async () => {
  const { worker, prior, calls, root } = await teamPreview();
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    const task = { ...reply.run.task!, predecessors: [{ ...prior, git: { ...prior.git, committed: false, dirty: true },
      code: { commit: null, reason: 'apart' as const } }] };
    return { ...reply, run: { ...reply.run, task } };
  };
  const onStartPackage = vi.fn();
  expect(await runTeamMemberWorker({ ...worker, onStartPackage })).toMatchObject({
    state: 'failed', reportConfirmed: true, exitCode: null, changedPaths: [], startError: expect.stringContaining('Änderungen der Vorgänger')
  });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(onStartPackage).not.toHaveBeenCalled();
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('keeps an explicitly separate repository independent of changes to the shared base', async () => {
  const { worker, preview, predecessor } = await teamPreview('repository', false, 'git');
  expect(preview.memberCodeBlocked).toBeUndefined();
  expect((await runTeamMemberWorker(worker)).state).toBe('succeeded');
  expect(predecessor).not.toHaveBeenCalled();
}, 30_000);

it.each(['matching', 'wrong object', 'pointer only', 'edited during claim'] as const)(
  'checks the actual LFS bytes on a fresh checkout (%s)', async change => {
    const path = 'train body.mesh', bytes = 'local train', other = 'other train';
    const { worker, root, calls, prompt, preview } = await teamPreview('shared', cwd => {
      // A local pointer and expansion only. No dependency on an installed LFS executable or server.
      for (const driver of ['process', 'clean', 'smudge']) repoGit(cwd, 'config', 'filter.lfs.' + driver, '');
      repoGit(cwd, 'config', 'filter.lfs.required', 'false');
      put(cwd, '.gitattributes', '*.mesh filter=lfs -text\n');
      put(cwd, path, 'version https://git-lfs.github.com/spec/v1\noid sha256:' +
        createHash('sha256').update(bytes).digest('hex') + '\nsize ' + bytes.length + '\n');
    });
    const create = checkout.createCheckout;
    const expand = vi.spyOn(checkout, 'createCheckout').mockImplementationOnce(input => {
      const result = create(input);
      if (change !== 'pointer only') put(input.path, path, change === 'wrong object' ? other : bytes);
      return result;
    });
    const claim = worker.remote.claimMemberRun;
    worker.remote.claimMemberRun = async target => {
      const reply = await claim(target);
      if (change === 'edited during claim') {
        const cwd = localMemberWorktreePath(worker.worktreeBase, worker.projectId, reply.run.id)!;
        put(cwd, path, other);
      }
      return reply;
    };
    const pending = runTeamMemberWorker(worker).finally(() => expand.mockRestore());
    if (change === 'pointer only') {
      await expect(pending).rejects.toThrow('Für „train body.mesh“ liegt nur der Git-LFS-Verweis vor.');
      expect(calls).not.toContain('claim');
      expect(existsSync(join(root, 'received.txt'))).toBe(false);
      return;
    }
    const result = await pending;
    if (change === 'matching') {
      expect(result.state).toBe('succeeded');
      expect(prompt()).toBe(preview.text);
      expect(readFileSync(join(result.worktreePath, path), 'utf8')).toBe(bytes);
    } else {
      expect(result).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null, reportConfirmed: true });
      expect(calls).toEqual(['reserve', 'claim', 'failed']);
      expect(existsSync(join(root, 'received.txt'))).toBe(false);
    }
  }, 60_000);

it('accepts a clean sparse checkout with genuinely excluded files', async () => {
  const { worker, prompt, preview } = await teamPreview('shared', true);
  const result = await runTeamMemberWorker({ ...worker, checkoutChoice: () => ({ selected: ['src'], running: 0 }) });
  expect(result.state).toBe('succeeded');
  expect(repoGit(result.worktreePath, 'config', '--bool', 'core.sparseCheckout')).toBe('true');
  expect(repoGit(result.worktreePath, 'ls-files', '-v', 'docs/other.txt')).toBe('S docs/other.txt');
  expect(existsSync(join(result.worktreePath, 'docs/other.txt'))).toBe(false);
  expect(readFileSync(join(result.worktreePath, 'src/source.txt'), 'utf8')).toBe('confirmed');
  expect(prompt()).toBe(preview.text);
}, 30_000);

it('does not silently widen a partial selection to unpack an earlier run', async () => {
  const { root, run, calls, worker } = await teamPreview('shared', true);
  const from = { folder: worker.checkoutPath, base: run.baseCommit, ownBase: false };
  await expect(runTeamMemberWorker({ ...worker, rework: { points: [], runId: randomUUID(), from },
    checkoutChoice: () => ({ selected: ['src'], running: 0 }) })).rejects.toThrow('Git-Auswahl');
  expect(calls).toEqual([]);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it.each(['partial', 'complete', 'hidden', 'withdrawn at claim', 'restricted at claim'] as const)(
  'checks both accepted contributions against the selected paths (%s)', async mode => {
    const { worker, run, brief, prior, root, calls, refresh } = await teamPreview('shared',
      cwd => put(cwd, 'unrelated/private.txt', 'outside the selection'));
    const cards = ['A', 'B'].map(title => ({ ...prior, cardId: randomUUID(), title, git: null,
      code: { commit: run.baseCommit, reason: null } }));
    brief.task.predecessors = cards;
    run.task = { ...run.task!, predecessors: cards };
    const baseCommit = repoGit(worker.checkoutPath, 'rev-parse', 'HEAD^');
    const reports = cards.map(({ cardId, at }, index) => ({ ...run, id: randomUUID(), cardId, updatedAt: at, baseCommit,
      state: 'succeeded' as const, exitCode: 0,
      changedPaths: [index === 0 ? 'src/source.txt' : 'docs/other.txt'] }));
    const remote: TeamMemberRunRemote = { ...worker.remote, memberRunForCard: async (target, session) => {
      const report = reports.find(item => item.cardId === target.cardId);
      if (!report) return worker.remote.memberRunForCard(target, session);
      if (report === reports[1] && (mode === 'hidden' || mode === 'withdrawn at claim' && calls.includes('claim')))
        return { ...report, changedPaths: [], codeHidden: true };
      return report;
    } };
    const selected = mode === 'partial' ? ['src'] : mode === 'restricted at claim' ? [] : ['src', 'docs'];
    const launch = runTeamMemberWorker({ ...worker, remote, expectedMemberTask: (await refresh())!.memberTask,
      checkoutChoice: () => ({ selected: mode === 'restricted at claim' && calls.includes('claim') ? ['src'] : selected, running: 0 }) });
    if (mode === 'complete') {
      const result = await launch;
      expect(result.state).toBe('succeeded');
      expect(readFileSync(join(result.worktreePath, 'src/source.txt'), 'utf8')).toBe('confirmed');
      expect(readFileSync(join(result.worktreePath, 'docs/other.txt'), 'utf8')).toBe('excluded');
      expect(existsSync(join(result.worktreePath, 'unrelated/private.txt'))).toBe(false);
      return;
    }
    if (mode === 'withdrawn at claim' || mode === 'restricted at claim') {
      expect(await launch).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null,
        startError: expect.stringContaining(mode === 'withdrawn at claim' ? 'Git-Auswahl' : 'Prüfe die Vorschau') });
      expect(calls).toEqual(['reserve', 'claim', 'failed']);
    } else {
      await expect(launch).rejects.toThrow('Git-Auswahl');
      expect(calls).toEqual([]);
    }
    expect(existsSync(join(root, 'received.txt'))).toBe(false);
  }, 30_000);

it.each(['description', 'predecessor', 'commit', 'base', 'program', 'rules', 'style', 'profile'] as const)(
  'protects the last successful run by checking the %s before reserving again', async change => {
    const { worker, run, calls, prior, brief } = await teamPreview();
    if (change === 'description') brief.description = 'Use public data.';
    if (change === 'predecessor') prior.cardId = randomUUID();
    // Same ten characters shown in the text, same local Git finding, but different full evidence from the team.
    if (change === 'commit') prior.code.commit = prior.code.commit.slice(0, -1) + (prior.code.commit.endsWith('0') ? '1' : '0');
    if (change === 'base') brief.base = 'b'.repeat(40);
    if (change === 'program') worker.agent = { ...worker.agent, args: ['--no-warnings', ...worker.agent.args] };
    if (change === 'rules') brief.task.rules = { entries: ['Use the revised style.'], total: 1 };
    if (change === 'style') brief.task.style = 'A different style.';
    const currentProgram = () => ({ agent: change === 'profile' ? { ...worker.agent, id: randomUUID() } : worker.agent, commands: false });
    await expect(runTeamMemberWorker({ ...worker, currentProgram })).rejects.toThrow('Prüfe die Vorschau erneut');
    expect(calls).toEqual([]);
    expect(localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)).toBeNull();
  }, 30_000);

it('avoids reservation when the client cannot check its own dispatch', async () => {
  const { worker, calls } = await teamPreview();
  await expect(runTeamMemberWorker({ ...worker, remote: { ...worker.remote, memberRunForCard: undefined } }))
    .rejects.toThrow('Prüfe die Vorschau erneut');
  expect(calls).toEqual([]);
}, 30_000);

it('also compares the actual reservation when the task changes after the last read', async () => {
  const { worker, run, calls } = await teamPreview();
  run.cardBrief = run.cardBrief.replace('sample', 'public');
  await expect(runTeamMemberWorker(worker)).rejects.toThrow('Prüfe die Vorschau erneut');
  expect(calls).toEqual(['reserve', 'cancel']);
}, 30_000);

it.each(['predecessor', 'git', 'description', 'base', 'worktree', 'dirty', '--assume-unchanged', '--skip-worktree', 'program'] as const)('reports a failed run without launching when the %s changed after reservation', async change => {
  const hidden = change === '--assume-unchanged' || change === '--skip-worktree';
  const { worker, prior, calls, root } = await teamPreview('shared', hidden);
  let current = worker.agent;
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    const run = { ...reply.run };
    if (change === 'description') run.cardBrief = run.cardBrief.replace('sample', 'public');
    if (change === 'predecessor') run.task = { ...run.task!, predecessors: [{ ...prior, cardId: randomUUID() }] };
    if (change === 'git') run.task = { ...run.task!, predecessors: [{ ...prior, git: { ...prior.git, dirty: true } }] };
    if (change === 'base') run.baseCommit = 'c'.repeat(40);
    if (change === 'dirty') {
      const cwd = localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)!;
      writeFileSync(join(cwd, 'unrelated.txt'), 'foreign edit');
    }
    if (hidden) {
      const cwd = localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)!;
      repoGit(cwd, 'update-index', change, '--', 'src/source.txt');
      writeFileSync(join(cwd, 'src/source.txt'), 'foreign edit');
      expect(repoGit(cwd, 'status', '--porcelain')).toBe('');
    }
    if (change === 'worktree') {
      const cwd = localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)!;
      expect(cwd).toBeTruthy();
      const moved = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        'commit', '-q', '--allow-empty', '-m', 'Moved during claim'], { cwd, windowsHide: true });
      expect(moved.status).toBe(0);
    }
    if (change === 'program') current = { ...current, args: ['--no-warnings', ...current.args] };
    return { ...reply, run };
  };
  const onStartPackage = vi.fn();
  expect(await runTeamMemberWorker({ ...worker, currentProgram: () => ({ agent: current, commands: false }), onStartPackage })).toMatchObject({
    state: 'failed', reportConfirmed: true, exitCode: null, changedPaths: [], startError: expect.stringContaining('Prüfe die Vorschau erneut')
  });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(onStartPackage).not.toHaveBeenCalled();
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it.each(['card', 'evidence', 'base'] as const)('rejects a changed predecessor %s after the claim even without shared words', async change => {
  const { worker, brief, prior, root, calls } = await teamPreview();
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    if (change === 'card') brief.task.predecessors = [{ ...prior, cardId: randomUUID() }];
    if (change === 'evidence') brief.task.predecessors = [{ ...prior, git: { ...prior.git, dirty: true } }];
    if (change === 'base') brief.base = 'b'.repeat(40);
    return reply;
  };
  expect(await runTeamMemberWorker(worker)).toMatchObject({
    state: 'failed', exitCode: null, changedPaths: [], startError: expect.stringContaining('Prüfe die Vorschau erneut')
  });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('refuses a changed review of the same predecessor files after the claim', async () => {
  const { worker, brief, prior, root, calls, run, refresh } = await teamPreview('shared', true);
  const reviewed = { id: randomUUID(), revision: 2, paths: ['src/source.txt'] };
  const confirmed = { ...prior, done: 'confirmed' as const, git: null, code: { commit: run.baseCommit, reason: null }, reviewed };
  brief.task.predecessors = [confirmed];
  run.task = { ...run.task!, predecessors: [confirmed] };
  const expectedMemberTask = (await refresh())!.memberTask;
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    brief.task.predecessors = [{ ...confirmed, reviewed: { ...reviewed, id: randomUUID() } }];
    return reply;
  };
  expect(await runTeamMemberWorker({ ...worker, expectedMemberTask })).toMatchObject({
    state: 'failed', exitCode: null, changedPaths: [], startError: expect.stringContaining('Prüfe die Vorschau erneut')
  });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('rechecks the local Git finding against the actual claim even on starts without a preview', async () => {
  const { worker, prior, prompt, predecessor } = await teamPreview();
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    const task = { ...reply.run.task!, predecessors: [{ ...prior, git: { ...prior.git, dirty: true } }] };
    return { ...reply, run: { ...reply.run, task } };
  };
  predecessor.mockClear();
  expect((await runTeamMemberWorker({ ...worker, expectedMemberTask: undefined })).state).toBe('succeeded');
  expect(predecessor).toHaveBeenCalledTimes(2);
  expect(prompt()).toContain('Git could not tell whether it is here');
  expect(prompt()).not.toContain('included in this folder');
}, 30_000);

it('does not use a local Git match to override access denied while rereading a claimed predecessor', async () => {
  const { worker, predecessor, calls, root } = await teamPreview();
  predecessor.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockRejectedValueOnce(new TeamRemoteAccessDeniedError(403));
  const result = await runTeamMemberWorker(worker);
  expect(result).toMatchObject({ state: 'failed', exitCode: null, startError: expect.stringContaining('Teamzugriff') });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it.each(['missing', 'offline', 'wrong run', 'other device', 'other member', 'already running', 'stopped', 'code hidden'] as const)(
  'refuses a claim when the final status of this device is %s', async change => {
    const { worker, own, calls, root, run } = await teamPreview();
    if (change === 'missing') own.mockResolvedValueOnce(null);
    else if (change === 'offline') own.mockRejectedValueOnce(Error('No response'));
    else own.mockResolvedValueOnce({ ...run, state: change === 'already running' ? 'running' : 'dispatching',
      ...(change === 'code hidden' && { codeHidden: true as const }),
      ...(change === 'wrong run' && { id: randomUUID() }), ...(change === 'other device' && { deviceId: randomUUID() }),
      ...(change === 'other member' && { actorId: randomUUID() }), ...(change === 'stopped' && { stopRequestedAt: run.updatedAt }) });
    expect(await runTeamMemberWorker(worker)).toMatchObject({ state: 'failed', changedPaths: [], startError: expect.stringContaining('Agent nicht gestartet') });
    expect(calls).toEqual(['reserve', 'claim', 'failed']);
    expect(existsSync(join(root, 'received.txt'))).toBe(false);
  }, 30_000);

it('handles a queued Stop before spawning the agent during the final Git check', async () => {
  const { worker, own, run, calls, root } = await teamPreview();
  const controller = new AbortController();
  own.mockImplementationOnce(async () => {
    // A user action reaches the main process on the next event-loop turn, not in this promise.
    setImmediate(() => controller.abort());
    return { ...run, state: 'dispatching' as const };
  });
  const launching = vi.fn(() => { throw Error('A stopped job must not reach spawn'); });
  const trace = { claiming: vi.fn(), launching, launched: vi.fn(), ended: vi.fn(), settled: vi.fn(), close: vi.fn() };
  const result = await runTeamMemberWorker({ ...worker, signal: controller.signal, trace });
  expect(launching).not.toHaveBeenCalled();
  expect(result).toMatchObject({ state: 'failed', stopped: true, exitCode: null, reportConfirmed: true, changedPaths: [] });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 60_000);

it('checks for hidden edits made while the server confirmed dispatch', async () => {
  const { worker, own, run, calls, root } = await teamPreview('shared', true);
  own.mockImplementationOnce(async () => {
    const path = localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)!;
    repoGit(path, 'update-index', '--assume-unchanged', '--', 'src/source.txt');
    writeFileSync(join(path, 'src/source.txt'), 'unapproved');
    return { ...run, state: 'dispatching' as const };
  });
  const result = await runTeamMemberWorker(worker);
  expect(result).toMatchObject({ state: 'failed', exitCode: null, reportConfirmed: true, changedPaths: [],
    startError: expect.stringContaining('Prüfe die Vorschau erneut') });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 60_000);

it.each(['approved', 'stopped', 'edited'] as const)('checks a slow checkout again without claiming twice when %s', async decision => {
  const { worker, own, run, calls, root, prompt, preview } = await teamPreview('shared', true);
  const now = performance.now.bind(performance);
  let delay = 0;
  // Advance the clock only after the first status reply and while Git runs.
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + delay);
  own.mockImplementationOnce(async () => {
    setImmediate(() => { delay = 4_000; });
    return { ...run, state: 'dispatching' as const };
  }).mockImplementationOnce(async () => {
    const path = localMemberWorktreePath(worker.worktreeBase, worker.projectId, run.id)!;
    if (decision === 'edited') writeFileSync(join(path, 'src/source.txt'), 'new change');
    return { ...run, state: 'dispatching' as const, ...(decision === 'stopped' && { stopRequestedAt: run.updatedAt }) };
  });
  try {
    const result = await runTeamMemberWorker(worker);
    expect(own).toHaveBeenCalledTimes(2);
    expect(calls.filter(action => action === 'claim')).toHaveLength(1);
    if (decision === 'approved') {
      expect(result.state).toBe('succeeded');
      expect(prompt()).toBe(preview.text);
    } else {
      expect(result).toMatchObject({ state: 'failed', exitCode: null, reportConfirmed: true, changedPaths: [] });
      expect(calls).toEqual(['reserve', 'claim', 'failed']);
      expect(existsSync(join(root, 'received.txt'))).toBe(false);
    }
  } finally { clock.mockRestore(); }
}, 60_000);

it('stops during a pending dispatch check and ignores its late positive reply', async () => {
  const { worker, own, run, calls, root } = await teamPreview();
  const controller = new AbortController();
  const pending = Promise.withResolvers<typeof run>();
  own.mockImplementationOnce(async () => {
    setImmediate(() => controller.abort());
    return pending.promise;
  });
  try {
    const result = await runTeamMemberWorker({ ...worker, signal: controller.signal });
    expect(result).toMatchObject({ state: 'failed', stopped: true, exitCode: null, reportConfirmed: true });
  } finally { pending.resolve({ ...run, state: 'dispatching' }); }
  await new Promise(resolve => setImmediate(resolve));
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 60_000);

it('checks the program again if the profile changed during the last dispatch read', async () => {
  const { worker, own, run, calls, root } = await teamPreview();
  let current = worker.agent;
  own.mockImplementationOnce(async () => {
    current = { ...current, args: ['--no-warnings', ...current.args] };
    return { ...run, state: 'dispatching' as const };
  });
  const onStartPackage = vi.fn();
  const result = await runTeamMemberWorker({ ...worker, currentProgram: () => ({ agent: current, commands: false }), onStartPackage });
  expect(result).toMatchObject({ state: 'failed', exitCode: null, changedPaths: [], startError: expect.stringContaining('Prüfe die Vorschau erneut') });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
  expect(onStartPackage).not.toHaveBeenCalled();
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('does not start or publish under a new login during the final dispatch check', async () => {
  const { worker, own, calls, root } = await teamPreview();
  worker.checkoutSession.assertCurrent = async () => {
    if (own.mock.calls.length) throw new TeamRemoteAccessDeniedError(403);
  };
  expect(await runTeamMemberWorker(worker)).toMatchObject({ state: 'failed', changedPaths: [], reportConfirmed: false,
    startError: expect.stringContaining('Teamzugriff') });
  expect(calls).toEqual(['reserve', 'claim']);
  expect(existsSync(join(root, 'received.txt'))).toBe(false);
}, 30_000);

it('settles an already dispatched run when the workflow digest changes at claim', async () => {
  const { worker, calls } = await teamPreview();
  const claim = worker.remote.claimMemberRun;
  worker.remote.claimMemberRun = async target => ({ ...await claim(target), stepDigest: 'a'.repeat(64) });
  expect(await runTeamMemberWorker(worker)).toMatchObject({ state: 'failed', exitCode: null, startError: expect.stringContaining('workflow step changed') });
  expect(calls).toEqual(['reserve', 'claim', 'failed']);
}, 30_000);

it('hands the whole task of the card to the agent, each part once, and says afterwards what went along', async () => {
  const f = fixture(), prompt = keepPrompt(f.root), onStartPackage = vi.fn();
  Object.assign(f.run, { task: cardTask, cardBrief: `Use sample data.\n\n${cardTask.design}`, cardPlanningContext: 'Saved card plan:\nPlanned date: 2026-12-30' });
  const spies = (['claimMemberRun', 'reportMemberRun'] as const).map(name => vi.spyOn(f.remote, name));
  expect((await runTeamMemberWorker({ ...f.input, remote: f.remote, onStartPackage })).state).toBe('succeeded');
  for (const part of ['Use sample data.', cardTask.design, cardTask.criteria[0]!, 'Area: Shop', 'Farbe prüfen', 'Münzen einwerfen']) expect(prompt().split(part)).toHaveLength(2);
  expect(prompt()).not.toContain('Planned date');
  // The device keeps a list of the parts. Neither it nor the team server gets the words again.
  expect(onStartPackage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: f.run.id }), { characters: prompt().length, left: [],
    parts: expect.arrayContaining([{ id: 'criteria', characters: expect.any(Number), count: 1, version: expect.any(String) }]) });
  for (const calls of [onStartPackage.mock.calls.map(([, receipt]) => receipt), ...spies.map(spy => spy.mock.calls)]) expect(JSON.stringify(calls)).not.toContain('Getränk');
}, 30_000);

it('refuses changed project rules before claiming a reservation and refuses mismatched design text', async () => {
  const f = fixture();
  f.run.task = { ...cardTask, design: '', rules: { entries: ['New instruction'], total: 1 } };
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote, expectedRules: '[]' })).rejects.toThrow('Vorschau');
  expect(f.calls).not.toContain('claim');
  const g = fixture();
  g.run.task = cardTask;
  await expect(runTeamMemberWorker({ ...g.input, remote: g.remote })).rejects.toThrow('Designregeln');
  expect(g.calls).not.toContain('claim');
}, 30_000);

it('leaves out what the person took out for this start', async () => {
  const f = fixture(), prompt = keepPrompt(f.root), onStartPackage = vi.fn();
  Object.assign(f.run, { task: { ...cardTask, design: '' } });
  await runTeamMemberWorker({ ...f.input, remote: f.remote, leaveOut: ['split'], onStartPackage });
  expect(prompt()).not.toContain('Münzen einwerfen');
  expect(prompt()).toContain('Neben jedem Getränk');
  expect(onStartPackage.mock.calls[0]![1].left).toEqual([{ id: 'split', reason: 'chosen' }]);
  const g = fixture();
  await expect(runTeamMemberWorker({ ...g.input, remote: g.remote, leaveOut: ['criteria' as never] })).rejects.toThrow('nicht weglassen');
  expect(g.calls).toEqual([]);
}, 30_000);

it('starts nothing when the criteria changed between reservation and claim', async () => {
  const f = fixture();
  f.run.task = { ...cardTask, design: '' };
  const remote = { ...f.remote, async claimMemberRun() {
    f.calls.push('claim');
    return { run: { ...f.run, state: 'dispatching' as const, task: { ...cardTask, design: '', criteria: ['Etwas anderes.'] } }, claimed: true };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('changed between reservation and claim');
  expect(f.calls).not.toContain('running');
});

it('lets the parts of the larger card give way before a team agreement stops the start', async () => {
  const f = coordinatedFixture(), prompt = keepPrompt(f.root), onStartPackage = vi.fn();
  f.group.agreement = 'y'.repeat(600);
  Object.assign(f.run, { task: { ...cardTask, design: '', larger: { title: 'Automat bauen', parts: Array.from({ length: 5 }, (_, index) => `${index} ${'p'.repeat(90)}`) } } });
  const length = async (cardBrief: string) => {
    f.run.cardBrief = cardBrief;
    const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, onStartPackage });
    return { result, characters: onStartPackage.mock.lastCall![1].characters as number };
  };
  const { characters } = await length('x');
  const g = coordinatedFixture(), long = keepPrompt(g.root);
  g.group.agreement = f.group.agreement;
  Object.assign(g.run, { task: f.run.task, cardBrief: 'x'.repeat(30_000 - characters + 200) });
  expect(await runTeamMemberWorker({ ...g.input, remote: g.remote, onStartPackage })).toMatchObject({ state: 'succeeded' });
  expect(prompt()).toContain('Automat bauen');
  expect(long()).not.toContain('Automat bauen');
  expect(long()).toContain(g.group.agreement);
  expect(onStartPackage.mock.lastCall![1].left).toEqual([{ id: 'split', reason: 'size' }]);
}, 30_000);

it.each(['before', 'during'])('rejects an account switch %s the run-bound launch read', async phase => {
  const f = coordinatedFixture();
  const preview = vi.spyOn(f.remote, 'teamCoordination');
  const checkoutSession = { memberId: f.run.actorId, assertCurrent: async () => {
    if (f.calls.includes(phase === 'before' ? 'claim' : 'refresh')) throw new TeamRemoteAccessDeniedError(403);
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, checkoutSession });
  expect(preview).toHaveBeenCalledExactlyOnceWith({ workspaceId: f.run.workspaceId, projectId: f.run.projectId,
    cardId: f.run.cardId, expectedMemberId: f.run.actorId });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: false, exitCode: null,
    startError: expect.stringContaining('Teamzugriff') });
  expect(f.calls).toEqual(['reserve', 'preview', 'claim', ...(phase === 'during' ? ['refresh'] : [])]);
}, 30_000);

it('refreshes the run-bound agreement after claim and passes late questions to the local CLI exactly once', async () => {
  const f = coordinatedFixture();
  const question = { id: randomUUID(), runId: randomUUID(), kind: 'question' as const, replyTo: null,
    text: 'Which stock field?', cardId: f.group.cards[1]!.id, createdAt: new Date().toISOString() };
  f.read.mockResolvedValueOnce({ ...f.snapshot, group: { ...f.group, messages: [question] } });
  writeFileSync(join(f.root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync('prompt.txt', process.argv[2]);`);
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote });
  expect(result).toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true });
  expect(f.calls).toEqual(['reserve', 'preview', 'claim', 'refresh', 'running', 'succeeded']);
  expect(f.read).toHaveBeenCalledWith(f.scope);
  const prompt = readFileSync(join(result.worktreePath, 'prompt.txt'), 'utf8');
  for (const value of [f.run.cardBrief, f.group.agreement, question.text, question.id]) expect(prompt.split(value)).toHaveLength(2);
}, 30_000);

it.each(['revision', 'scope', 'aborted', 'offline'])('does not spawn after a failed post-claim check (%s)', async (mode) => {
  const f = coordinatedFixture();
  const controller = new AbortController();
  f.read.mockImplementationOnce(async () => {
    if (mode === 'offline') throw new Error('PRIVATE_TRANSPORT_DETAIL');
    if (mode === 'scope') return { ...f.snapshot, cardId: randomUUID() };
    if (mode === 'revision') return { ...f.snapshot, group: { ...f.group, revision: f.group.revision + 1 } };
    controller.abort();
    return f.snapshot;
  });
  const events: string[] = [];
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, signal: controller.signal,
    onEvent: ({ data }) => events.push(data) });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: true, changedPaths: [], exitCode: null,
    startError: expect.stringContaining(mode === 'aborted' ? 'gestoppt' : 'Team-Absprache') });
  expect(events.at(-1)).toBe(result.startError);
  expect(events.join(' ')).not.toMatch(/PRIVATE_TRANSPORT_DETAIL|Local agent starting/);
  expect(f.calls).toEqual(['reserve', 'preview', 'claim', 'refresh', 'failed']);
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(false);
}, 30_000);

it('retains the failed terminal report without retrying the start when access is revoked after claim', async () => {
  const f = coordinatedFixture();
  f.read.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(403));
  const reportOutbox = { enqueue: vi.fn<TeamMemberReportOutboxStore['enqueue']>(async () => {}), acknowledge: vi.fn(async () => {}) };
  const reportMemberRun = vi.fn(async () => { throw new TeamRemoteAccessDeniedError(403); });
  const result = await runTeamMemberWorker({ ...f.input, remote: { ...f.remote, reportMemberRun }, reportOutbox });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: false, exitCode: null,
    startError: expect.stringContaining('Teamzugriff') });
  expect(reportMemberRun).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    state: 'failed', runId: f.run.id, expectedMemberId: f.run.actorId }));
  expect(reportOutbox.enqueue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'failed', runId: f.run.id }),
    expect.any(Function));
  await expect(reportOutbox.enqueue.mock.calls[0]![1]!()).rejects.toThrow('did not confirm');
  expect(reportOutbox.acknowledge).not.toHaveBeenCalled();
  expect(f.calls).toEqual(['reserve', 'preview', 'claim', 'refresh']);
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(false);
}, 30_000);

it('skips all coordination reads for an unlinked card on a capable coordinator', async () => {
  const f = fixture();
  const read = vi.fn(async () => { throw new Error('Unlinked card'); });
  const result = await runTeamMemberWorker({ ...f.input, remote: { ...f.remote, teamCoordination: read,
    readTeamRunCoordination: read, postTeamCoordination: read } });
  expect(result.state).toBe('succeeded');
  expect(read).not.toHaveBeenCalled();
  expect(f.calls).toEqual(['reserve', 'claim', 'running', 'succeeded']);
}, 30_000);

it('renders Codex JSONL for the local dock while retaining raw events only on the executing client', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-output-')); roots.push(root);
  const script = join(root, 'synthetic-codex.cjs');
  writeFileSync(script, `process.stdout.write(JSON.stringify({type:'turn.started'})+'\\n');
    process.stdout.write(JSON.stringify({type:'item.started',item:{type:'command_execution',command:'npm test'}})+'\\n');
    const line = Buffer.from(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Finished the task. Ä 😀 '+ 'x'.repeat(5000)}})+'\\n');
    const split = line.indexOf(Buffer.from('😀')) + 1;
    process.stdout.write(line.subarray(0, split));
    process.stdout.write(line.subarray(split));`);
  const events: Array<{ type: 'state' | 'output' | 'raw'; data: string }> = [];
  const code = await runLocalMemberProcess({ executable: process.execPath, args: [script], cwd: root,
    codexJson: true, onEvent: (event) => events.push(event) });
  expect(code).toBe(0);
  const display = events.filter((event) => event.type === 'output').map((event) => event.data).join('');
  const raw = events.filter((event) => event.type === 'raw').map((event) => event.data).join('');
  expect(display).toContain('> npm test');
  expect(display).toContain('Finished the task.');
  expect(display).toContain('Ä 😀');
  expect(display).toContain('x'.repeat(5000));
  expect(display).not.toContain('item.started');
  expect(raw).toContain('item.started');
});

it('keeps private request receipts and tool diagnostics out of both local logs while preserving measured usage', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-projection-')); roots.push(root);
  const script = join(root, 'synthetic-events.cjs');
  const receipt = randomUUID();
  writeFileSync(script, `
    const receipt = '${receipt}';
    const unsafe = 'http://127.0.0.1:1234/v1/coordination/mcp ' + receipt;
    process.stderr.write('diagnostics ' + unsafe);
    process.stdout.write('plaintext ' + unsafe + '\\n');
    const send = payload => process.stdout.write(JSON.stringify(payload) + '\\n');
    send({type:'turn.started'});
    send({type:'item.completed', item:{type:'mcp_tool_call', server:'branchloom_team', tool:'team_change_read', result:{receipt}}});
    send({type:'item.completed', item:{type:'command_execution', command:'echo', aggregated_output:unsafe}});
    send({type:'item.completed', item:{type:'agent_message',text:'Echo ' + receipt}});
    send({type:'item.completed', item:{type:'agent_message',text:'Validated required fields.'}});
    process.stdout.write(JSON.stringify({type:'turn.completed', usage:{input_tokens:100,cached_input_tokens:25,output_tokens:4}}));
  `);
  const events: Array<{ type: string; data: string }> = [];
  const usage = vi.fn();
  const code = await runLocalMemberProcess({ executable: process.execPath, args: [script], cwd: root,
    codexJson: true, protectSupplement: true, onUsage: usage, onEvent: event => events.push(event) });
  expect(code).toBe(0);
  expect(events.some(event => event.type === 'raw')).toBe(false);
  expect(JSON.stringify(events)).not.toContain(receipt);
  expect(JSON.stringify(events)).not.toMatch(/127\.0\.0\.1|https?:|mcp|tool_call|branchloom_team|team_change|diagnostics|plaintext/i);
  expect(JSON.stringify(events)).toContain('Validated required fields.');
  expect(usage).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: 100, cachedInputTokens: 25, outputTokens: 4 }), { model: null, reportedCost: null, cacheWriteTokens: null });
});

it('runs a local CLI in its own verified worktree and sends only bounded relative paths to the host', async () => {
  const f = fixture();
  const output: string[] = [];
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote,
    onEvent: (event) => { if (event.type === 'output') output.push(event.data); } });
  expect(result).toMatchObject({ runId: f.run.id, state: 'succeeded', exitCode: 0,
    changedPaths: ['src/member.txt'], reportConfirmed: true });
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(true);
  expect(f.calls).toEqual(['reserve', 'claim', 'running', 'succeeded']);
  expect(output.join('')).toContain('local only');
});

const sourceRepository = (commit: string) => ({ id: '47', revision: 3, fullName: 'example/source', commit,
  visibility: 'private' as const, rules: '', privatePaths: [], defaultBranch: 'main', ownerType: 'User' as const });

it.each(['project folder', 'project repository'])('retries a running heartbeat during a long local CLI while the team server restarts, without starting twice, in a %s', async place => {
  const f = fixture();
  const releaseFile = join(f.root, 'release-agent');
  writeFileSync(join(f.root, 'synthetic-agent.cjs'), `const fs = require('node:fs');
    const releaseFile = ${JSON.stringify(releaseFile)};
    const timer = setInterval(() => {
      if (!fs.existsSync(releaseFile)) return;
      fs.mkdirSync('src', { recursive: true });
      fs.writeFileSync('src/member.txt', 'done');
      clearInterval(timer);
    }, 20);`);
  // First nobody answers, then only what stands in front of the server.
  const silence = ['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'];
  const remote = { ...f.remote, async reportMemberRun(input: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    const missing = input.state === 'running' && silence.shift();
    if (missing) {
      f.calls.push('running-offline');
      throw new Error(missing);
    }
    return f.remote.reportMemberRun(input);
  } };
  const events: string[] = [];
  const pending = runTeamMemberWorker({ ...f.input, remote,
    ...(place === 'project repository' && { repository: sourceRepository(f.run.baseCommit) }),
    onEvent: (event) => { if (event.type === 'state') events.push(event.data); } });
  try {
    const deadline = Date.now() + 35_000;
    while (f.calls.filter((call) => call === 'running').length < 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(f.calls).toEqual(['reserve', 'claim', 'running-offline', 'running-offline', 'running']);
    writeFileSync(releaseFile, 'go');
    const result = await pending;
    expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: true });
    expect(f.calls).toEqual(['reserve', 'claim', 'running-offline', 'running-offline', 'running', 'succeeded']);
    // Once per outage, and it does not stay on the card after the connection is back.
    expect(events.filter(event => event.startsWith('Coordinator'))).toEqual([
      'Coordinator is unavailable; the local process continues.', 'Coordinator is available again; the local process continues.']);
  } finally {
    writeFileSync(releaseFile, 'go');
    await pending.catch(() => undefined);
  }
}, 50_000);

it('stops a run in a project repository as soon as the team refuses its report, also right after an outage', async () => {
  const f = fixture();
  writeFileSync(join(f.root, 'synthetic-agent.cjs'),
    `setTimeout(() => require('node:fs').writeFileSync('finished.txt', 'should not finish'), 25_000);`);
  const answers = ['Coordinator is unavailable.', 'Coordinator request failed (HTTP 409).'];
  const remote = { ...f.remote, async reportMemberRun(input: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    if (input.state !== 'running') return f.remote.reportMemberRun(input);
    f.calls.push('running');
    throw new Error(answers.shift());
  } };
  const events: string[] = [];
  const result = await runTeamMemberWorker({ ...f.input, remote, repository: sourceRepository(f.run.baseCommit),
    onEvent: (event) => { if (event.type === 'state') events.push(event.data); } });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: true });
  expect(f.calls).toEqual(['reserve', 'claim', 'running', 'running', 'failed']);
  expect(events).toContain('Stopp angefordert. Die Freigabe wurde nicht mehr bestätigt.');
  expect(existsSync(join(result.worktreePath, 'finished.txt'))).toBe(false);
}, 45_000);

// A failed assertion must not run a second taskkill on a PID the OS may already have reused.
function syntheticTree(root: string, childPidFile: string) {
  const marker = join(root, 'keep-tree-alive');
  writeFileSync(marker, '');
  const idle = `const timer = setInterval(() => {
    if (!require('node:fs').existsSync(${JSON.stringify(marker)})) clearInterval(timer);
  }, 50);
  setTimeout(() => clearInterval(timer), 60_000).unref();`;
  writeFileSync(join(root, 'synthetic-agent.cjs'), `const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(idle)}], { stdio: 'ignore', windowsHide: true });
    require('node:fs').writeFileSync(${JSON.stringify(childPidFile)}, JSON.stringify({ parent: process.pid, child: child.pid }));
    ${idle}`);
  return () => rmSync(marker, { force: true });
}

it.skipIf(process.platform !== 'win32')('stops a local member process tree after an explicit coordinator access denial', async () => {
  const f = fixture();
  const childPidFile = join(f.root, 'revoked-child.pid');
  const release = syntheticTree(f.root, childPidFile);
  const remote = { ...f.remote, async reportMemberRun(report: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    f.calls.push(`${report.state}-denied`);
    if (report.state === 'running') {
      const deadline = Date.now() + 15_000;
      while (!existsSync(childPidFile) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new TeamRemoteAccessDeniedError(403);
  } };
  const events: string[] = [];
  try {
    const result = await runTeamMemberWorker({ ...f.input, remote,
      onEvent: (event) => { if (event.type === 'state') events.push(event.data); } });
    const { child: childPid } = JSON.parse(readFileSync(childPidFile, 'utf8')) as { child: number };
    expect(childPid).toBeGreaterThan(0);
    expect(result).toMatchObject({ state: 'failed', reportConfirmed: false });
    expect(f.calls).toEqual(['reserve', 'claim', 'running-denied', 'failed-denied']);
    expect(events).toContain('Coordinator denied this run; stopping the local agent. Its final status needs review.');
    expect(() => process.kill(childPid, 0)).toThrow();
  } finally {
    release();
  }
}, 80_000);

it.skipIf(process.platform !== 'win32')('stops the exact local process tree once after an authenticated stop heartbeat', async () => {
  const f = fixture();
  const childPidFile = join(f.root, 'stop-child.pid');
  const release = syntheticTree(f.root, childPidFile);
  const remote = { ...f.remote, async reportMemberRun(report: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    const result = await f.remote.reportMemberRun(report);
    if (report.state === 'running') {
      const deadline = Date.now() + 15_000;
      while (!existsSync(childPidFile) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
      return { ...result, stopRequestedAt: new Date().toISOString() };
    }
    return result;
  } };
  const events: string[] = [];
  try {
    const result = await runTeamMemberWorker({ ...f.input, remote,
      onEvent: (event) => { if (event.type === 'state') events.push(event.data); } });
    const { child: childPid } = JSON.parse(readFileSync(childPidFile, 'utf8')) as { child: number };
    expect(childPid).toBeGreaterThan(0);
    expect(result).toMatchObject({ state: 'failed', reportConfirmed: true, stopped: true });
    expect(f.calls).toEqual(['reserve', 'claim', 'running', 'failed']);
    expect(events).toContain('Coordinator requested a stop; stopping this local agent.');
    expect(() => process.kill(childPid, 0)).toThrow();
  } finally {
    release();
  }
}, 80_000);

it('does not launch a local process if the claim already carries a stop request', async () => {
  const f = fixture();
  const remote = { ...f.remote, async claimMemberRun() {
    f.calls.push('claim'); return { run: { ...f.run, state: 'dispatching' as const,
      stopRequestedAt: new Date().toISOString() }, claimed: true };
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote });
  expect(result).toMatchObject({ state: 'failed', reportConfirmed: true });
  expect(f.calls).toEqual(['reserve', 'claim', 'failed']);
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(false);
});

it('cancels before claim when the member checkout does not match the host Git base', async () => {
  const f = fixture();
  const remote = { ...f.remote, async reserveMemberRun() {
    f.calls.push('reserve'); return { run: { ...f.run, baseCommit: '0'.repeat(40) }, repeated: false };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('different Git HEAD');
  expect(f.calls).toEqual(['reserve', 'cancel']);
  expect(existsSync(f.input.worktreeBase)).toBe(false);
});

it('starts from the fixed base of the card although the checkout stands on another commit', async () => {
  const f = fixture();
  const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args],
    { cwd: f.input.checkoutPath, encoding: 'utf8', windowsHide: true }).stdout.trim();
  const base = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-qm', 'later on main');
  expect(git('rev-parse', 'HEAD')).not.toBe(base);
  const run = { ...f.run, baseBranch: 'release/2' };
  const remote = { ...f.remote, async reserveMemberRun() { f.calls.push('reserve'); return { run, repeated: false }; },
    async claimMemberRun() { f.calls.push('claim'); return { run: { ...run, state: 'dispatching' as const }, claimed: true }; } };
  const result = await runTeamMemberWorker({ ...f.input, remote });
  expect(result).toMatchObject({ state: 'succeeded', changedPaths: ['src/member.txt'] });
  expect(spawnSync('git', ['merge-base', 'HEAD', base], { cwd: result.worktreePath, encoding: 'utf8', windowsHide: true }).stdout.trim()).toBe(base);
  // The checkout of the person stays where it was.
  expect(git('log', '-1', '--format=%s')).toBe('later on main');
});

it('starts from the shared state although a result was adopted into the project folder since', async () => {
  const f = fixture();
  const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args],
    { cwd: f.input.checkoutPath, encoding: 'utf8', windowsHide: true }).stdout.trim();
  const base = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-qm', 'adopted');
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote });
  expect(result).toMatchObject({ state: 'succeeded', changedPaths: ['src/member.txt'] });
  expect(spawnSync('git', ['merge-base', 'HEAD', git('rev-parse', 'HEAD')], { cwd: result.worktreePath, encoding: 'utf8', windowsHide: true }).stdout.trim()).toBe(base);
  expect(git('log', '-1', '--format=%s')).toBe('adopted');
});

it('names the missing commit before claim when the checkout does not know the fixed base', async () => {
  const f = fixture();
  const remote = { ...f.remote, async reserveMemberRun() {
    f.calls.push('reserve'); return { run: { ...f.run, baseCommit: 'c'.repeat(40), baseBranch: 'release/2' }, repeated: false };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('does not contain the fixed base');
  expect(f.calls).toEqual(['reserve', 'cancel']);
  expect(existsSync(f.input.worktreeBase)).toBe(false);
});

it('rejects a fixed base found only in the parent process object directory before claim', async () => {
  const f = fixture(), other = fixture().input.checkoutPath;
  repoGit(other, 'commit', '--allow-empty', '-qm', 'Only in the other repository');
  const baseCommit = repoGit(other, 'rev-parse', 'HEAD');
  const remote = { ...f.remote, async reserveMemberRun() {
    f.calls.push('reserve'); return { run: { ...f.run, baseCommit, baseBranch: 'release/2' }, repeated: false };
  } };
  vi.stubEnv('GIT_ALTERNATE_OBJECT_DIRECTORIES', join(other, '.git', 'objects'));
  try {
    // An ordinary Git process inherits this extra source and would falsely accept the commit.
    expect(repoGit(f.input.checkoutPath, 'rev-parse', '--verify', `${baseCommit}^{commit}`)).toBe(baseCommit);
    await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('does not contain the fixed base');
    expect(f.calls).toEqual(['reserve', 'cancel']);
    expect(existsSync(f.input.worktreeBase)).toBe(false);
  } finally { vi.unstubAllEnvs(); }
});

it('never launches a second process when the claim is already consumed', async () => {
  const f = fixture();
  const remote = { ...f.remote, async claimMemberRun() {
    f.calls.push('claim'); return { run: { ...f.run, state: 'dispatching' as const }, claimed: false };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('claim is uncertain');
  expect(f.calls).toContain('claim');
  expect(f.calls).not.toContain('running');
  expect(existsSync(join(f.input.worktreeBase, f.input.projectId, f.run.id, 'src', 'member.txt'))).toBe(false);
});

it('does not launch when the coordinator changes the card brief between reservation and claim', async () => {
  const f = fixture();
  const remote = { ...f.remote, async claimMemberRun() {
    f.calls.push('claim');
    return { run: { ...f.run, state: 'dispatching' as const,
      cardBrief: 'A different task than the one reserved.' }, claimed: true };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('changed between reservation and claim');
  expect(f.calls).not.toContain('running');
  expect(existsSync(join(f.input.worktreeBase, f.input.projectId, f.run.id, 'src', 'member.txt'))).toBe(false);
});

it('does not launch when the coordinator changes the saved plan between reservation and claim', async () => {
  const f = fixture();
  const plan = 'Saved card plan (current card data, not completion evidence):\nPlanning area: Interface';
  const remote = { ...f.remote,
    async reserveMemberRun() { f.calls.push('reserve'); return { run: { ...f.run, cardPlanningContext: plan }, repeated: false }; },
    async claimMemberRun() { f.calls.push('claim'); return { run: { ...f.run, state: 'dispatching' as const,
      cardPlanningContext: plan.replace('Interface', 'Payments') }, claimed: true }; },
  };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('changed between reservation and claim');
  expect(f.calls).not.toContain('running');
  expect(existsSync(join(f.input.worktreeBase, f.input.projectId, f.run.id, 'src', 'member.txt'))).toBe(false);
});

it('rejects a reservation without a valid member identity before creating a worktree', async () => {
  const f = fixture();
  const remote = { ...f.remote, async reserveMemberRun() {
    f.calls.push('reserve');
    return { run: { ...f.run, actorId: 'invalid' }, repeated: false };
  } };
  await expect(runTeamMemberWorker({ ...f.input, remote })).rejects.toThrow('invalid member run');
  expect(f.calls).toEqual(['reserve']);
  expect(existsSync(f.input.worktreeBase)).toBe(false);
});

it('does not reserve when stopped before start and does not accept a worktree inside the checkout', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote, signal: controller.signal }))
    .rejects.toThrow('stopped before reservation');
  expect(f.calls).toEqual([]);
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote,
    worktreeBase: join(f.input.checkoutPath, 'worktrees') })).rejects.toThrow('outside the selected checkout');
  expect(f.calls).toEqual(['reserve', 'cancel']);
});

it('keeps a completed local result explicit when final coordinator reporting fails', async () => {
  const f = fixture();
  const remote = { ...f.remote, async reportMemberRun(input: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    if (input.state === 'succeeded') throw new Error('network lost');
    return f.remote.reportMemberRun(input);
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote });
  expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: false });
  expect(existsSync(join(result.worktreePath, 'src', 'member.txt'))).toBe(true);
  expect(f.calls).toEqual(['reserve', 'claim', 'running']);
});

it('stores an unconfirmed terminal report locally and never relaunches its CLI on retry', async () => {
  const f = fixture();
  const secure = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
    decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString().slice(7), 'base64').toString(),
      shouldReEncrypt: false }) };
  const outbox = new TeamMemberReportOutboxStore(f.root, secure);
  const remote = { ...f.remote, async reportMemberRun(input: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    if (input.state === 'succeeded') throw new Error('Synthetic response lost');
    return f.remote.reportMemberRun(input);
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote, reportOutbox: outbox });
  expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: false });
  expect(await new TeamMemberReportOutboxStore(f.root, secure).list()).toEqual([{
    workspaceId: f.run.workspaceId, projectId: f.run.projectId, cardId: f.run.cardId,
    runId: f.run.id, actorId: f.run.actorId, deviceId: f.run.deviceId, state: 'succeeded',
    exitCode: 0, changedPaths: ['src/member.txt'],
  }]);
  await expect(runTeamMemberWorker({ ...f.input, remote: f.remote, reportOutbox: outbox }))
    .rejects.toThrow('already been claimed');
  expect(f.calls).toEqual(['reserve', 'claim', 'running', 'reserve']);
});

it('does not send an unpersisted terminal report when protected storage fails', async () => {
  const f = fixture();
  const reportOutbox = { enqueue: async () => { throw new Error('storage unavailable'); },
    acknowledge: async () => undefined };
  const result = await runTeamMemberWorker({ ...f.input, remote: f.remote, reportOutbox });
  expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: false });
  expect(f.calls).toEqual(['reserve', 'claim', 'running']);
});

function noted() {
  const f = fixture(), db = new Database(':memory:'), notes = new MemberRunNotes(db);
  const row = () => db.prepare('SELECT run_id, executable, launching_at IS NOT NULL AS launching, pid, ended_at IS NOT NULL AS ended FROM team_member_run_notes').get() as
    { run_id: string; executable: string | null; launching: 0 | 1; pid: number | null; ended: 0 | 1 } | undefined;
  return { ...f, notes, row, input: { ...f.input, trace: notes.trace({ kind: 'custom', chat: null }) } };
}

it('writes down on this device what runs, from before the claim until the report is safe', async () => {
  const f = noted(), seen: unknown[] = [];
  let worked = false;
  const remote: TeamMemberRunRemote = { ...f.remote,
    async reserveMemberRun(input) { seen.push(['reserve', f.row()]); return f.remote.reserveMemberRun(input); },
    async claimMemberRun(input) { seen.push(['claim', f.row()]); return f.remote.claimMemberRun(input); },
    async reportMemberRun(input) {
      const row = f.row();
      if (input.state === 'running') { worked = row!.pid! > 0; seen.push(['running', row]); } else seen.push([input.state, row]);
      return f.remote.reportMemberRun(input);
    } };
  const reportOutbox = { enqueue: async () => { seen.push(['save', f.row()]); }, acknowledge: async () => undefined };
  await runTeamMemberWorker({ ...f.input, remote, reportOutbox });
  const note = { run_id: f.run.id, executable: null, launching: 0, pid: null, ended: 0 }, started = { ...note, executable: process.execPath, launching: 1, pid: expect.any(Number) };
  expect(seen).toEqual([['reserve', undefined], ['claim', note], ['running', started], ['save', { ...started, ended: 1 }], ['succeeded', undefined]]);
  expect(worked).toBe(true);
  expect(f.notes.left()).toEqual([]);
}, 30_000);

it('keeps the note as long as only this device knows how the run ended', async () => {
  const unsaved = noted();
  await runTeamMemberWorker({ ...unsaved.input, remote: unsaved.remote, reportOutbox: { enqueue: async () => { throw new Error('storage unavailable'); }, acknowledge: async () => undefined } });
  expect(unsaved.row()).toMatchObject({ run_id: unsaved.run.id, ended: 1 });
  const unheard = noted();
  await runTeamMemberWorker({ ...unheard.input, remote: { ...unheard.remote, reportMemberRun: async () => { throw new Error('network lost'); } } });
  expect(unheard.notes.left()).toMatchObject([{ runId: unheard.run.id, endedAt: expect.any(Number) }]);
  const heard = noted();
  await runTeamMemberWorker({ ...heard.input, remote: heard.remote });
  expect(heard.row()).toBeUndefined();
}, 30_000);

it('remembers a claim without an answer, unless the reservation could be given back or belongs to somebody else', async () => {
  const lost = noted(), claimMemberRun = async () => { throw new Error('Synthetic response lost'); };
  await expect(runTeamMemberWorker({ ...lost.input, remote: { ...lost.remote, claimMemberRun, cancelMemberRun: async () => { throw new Error('HTTP 409'); } } })).rejects.toThrow('response lost');
  expect(lost.notes.left()).toMatchObject([{ runId: lost.run.id, launchingAt: null }]);
  const back = noted();
  await expect(runTeamMemberWorker({ ...back.input, remote: { ...back.remote, claimMemberRun } })).rejects.toThrow('response lost');
  expect(back.row()).toBeUndefined();
  const foreign = noted();
  await expect(runTeamMemberWorker({ ...foreign.input, remote: { ...foreign.remote, claimMemberRun: async () => ({ run: { ...foreign.run, state: 'dispatching' as const }, claimed: false }) } })).rejects.toThrow('claim is uncertain');
  expect(foreign.row()).toBeUndefined();
}, 30_000);

it('starts nothing that it could not write down', async () => {
  const f = noted();
  const trace = { ...f.input.trace, claiming: () => { throw new Error('database or disk is full'); } };
  await expect(runTeamMemberWorker({ ...f.input, trace, remote: f.remote })).rejects.toThrow('disk is full');
  expect(f.calls).toEqual(['reserve', 'cancel']);
});

it('tells about a run that was cut off what is in its folder, and only what the team may know', () => {
  const f = fixture(), base = f.run.baseCommit;
  writeFileSync(join(f.input.checkoutPath, 'half.txt'), 'half');
  expect(interruptedWork(f.input.checkoutPath, base, { sharePaths: true, handoff: true })).toEqual({ changedPaths: ['half.txt'], handoff: { notes: null, git: { head: base, committed: false, dirty: true } } });
  expect(interruptedWork(f.input.checkoutPath, base, { sharePaths: false, handoff: false })).toEqual({ changedPaths: [] });
  expect(interruptedWork(null, base, { sharePaths: true, handoff: true })).toEqual({ changedPaths: [] });
});

it('finishes a read-only team run in a fresh checkout with Windows text conversion', async () => {
  const f = fixture();
  for (let i = 0; i < 12; i++) put(f.input.checkoutPath, 'stop-' + i + '.txt', 'north\nsouth\n');
  commitFiles(f.input.checkoutPath);
  f.run.baseCommit = repoGit(f.input.checkoutPath, 'rev-parse', 'HEAD');
  f.run.readOnly = true;
  writeFileSync(join(f.root, '.gitconfig'), '[core]\n\tautocrlf = true\n');
  vi.stubEnv('HOME', f.root);
  vi.stubEnv('XDG_CONFIG_HOME', f.root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', undefined);
  try {
    const script = join(f.root, 'read-text.cjs');
    writeFileSync(script, `const fs = require('node:fs');
      for (let i = 0; i < 12; i++) {
        if (fs.readFileSync('stop-' + i + '.txt', 'utf8') !== 'north\\r\\nsouth\\r\\n') process.exit(1);
      }`);
    const agent = { ...f.input.agent, kind: 'claude' as const, args: [script] };
    const result = await runTeamMemberWorker({ ...f.input, agent, remote: f.remote, readOnly: true });
    expect(result).toMatchObject({ state: 'succeeded', exitCode: 0, changedPaths: [], reportConfirmed: true });
    expect(f.calls).toEqual(['reserve', 'claim', 'running', 'succeeded']);
  } finally { vi.unstubAllEnvs(); }
});

it('reports only a real edit after a CRLF rewrite with a user-wide ignore file', () => {
  const f = fixture(), cwd = f.input.checkoutPath;
  put(cwd, 'same.txt', 'first\nsecond\n');
  commitFiles(cwd); // This fixture commits LF independently of the host.
  const base = repoGit(cwd, 'rev-parse', 'HEAD');
  writeFileSync(join(f.root, '.gitconfig'), '[core]\n\tautocrlf = true\n\texcludesFile = ~/member.ignore\n');
  writeFileSync(join(f.root, 'member.ignore'), 'generated.txt\n');
  put(cwd, 'same.txt', 'first\r\nsecond\r\n');
  put(cwd, 'generated.txt', 'ignored');
  vi.stubEnv('HOME', f.root);
  vi.stubEnv('XDG_CONFIG_HOME', f.root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', undefined);
  try {
    const report = () => interruptedWork(cwd, base, { sharePaths: true, handoff: true });
    expect(report()).toMatchObject({ changedPaths: [], handoff: { git: { head: base, dirty: false } } });
    put(cwd, 'same.txt', 'first\r\nedited\r\n');
    expect(report()).toMatchObject({ changedPaths: ['same.txt'], handoff: { git: { head: base, dirty: true } } });
    put(cwd, 'same.txt', 'first\r\nsecond\r\n');
    put(cwd, 'edit.txt', 'intentional');
    expect(report()).toMatchObject({ changedPaths: ['edit.txt'], handoff: { git: { head: base, dirty: true } } });
  } finally { vi.unstubAllEnvs(); }
});

it('reads the interrupted checkout HEAD and index despite inherited Git paths', () => {
  const f = fixture(), selected = f.input.checkoutPath, other = fixture().input.checkoutPath;
  const tracked = join(selected, 'tracked.txt');
  writeFileSync(tracked, 'first');
  commitFiles(selected, 'Only in the selected checkout');
  const head = repoGit(selected, 'rev-parse', 'HEAD');
  const report = () => interruptedWork(selected, f.run.baseCommit, { sharePaths: false, handoff: true }).handoff?.git;
  vi.stubEnv('GIT_DIR', join(other, '.git'));
  vi.stubEnv('GIT_WORK_TREE', other);
  vi.stubEnv('GIT_INDEX_FILE', join(other, '.git', 'index'));
  try {
    expect(report()).toEqual({ head, committed: true, dirty: false });
    writeFileSync(tracked, 'edited');
    expect(report()).toEqual({ head, committed: true, dirty: true });
  } finally { vi.unstubAllEnvs(); }
});

it('keeps a pending report when the coordinator returns the same state with different evidence', async () => {
  const f = fixture();
  const secure = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
    decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString().slice(7), 'base64').toString(),
      shouldReEncrypt: false }) };
  const outbox = new TeamMemberReportOutboxStore(f.root, secure);
  const remote = { ...f.remote, async reportMemberRun(input: Parameters<TeamMemberRunRemote['reportMemberRun']>[0]) {
    const reported = await f.remote.reportMemberRun(input);
    return input.state === 'succeeded' ? { ...reported, changedPaths: [] } : reported;
  } };
  const result = await runTeamMemberWorker({ ...f.input, remote, reportOutbox: outbox });
  expect(result).toMatchObject({ state: 'succeeded', reportConfirmed: false });
  expect((await outbox.list()).map((item) => item.runId)).toEqual([f.run.id]);
});

it.skipIf(process.platform !== 'win32')('stops the member CLI and its child process before reporting a terminal state', async () => {
  const f = fixture();
  const childPidFile = join(f.root, 'child.pid');
  const release = syntheticTree(f.root, childPidFile);
  const controller = new AbortController();
  let childPid = 0;
  let parentPid = 0;
  try {
    const pending = runTeamMemberWorker({ ...f.input, remote: f.remote, signal: controller.signal });
    const deadline = Date.now() + 15_000;
    while (!existsSync(childPidFile) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(existsSync(childPidFile)).toBe(true);
    ({ parent: parentPid, child: childPid } = JSON.parse(readFileSync(childPidFile, 'utf8')) as { parent: number; child: number });
    expect(parentPid).toBeGreaterThan(0);
    expect(childPid).toBeGreaterThan(0);
    controller.abort();
    const result = await pending;
    expect(result.state).toBe('failed');
    expect(result.reportConfirmed).toBe(true);
    expect(f.calls).toEqual(['reserve', 'claim', 'running', 'failed']);
    expect(() => process.kill(childPid, 0)).toThrow();
  } finally {
    controller.abort();
    release();
  }
}, 80_000);

it.each(['profile changed', 'offline', 'stop requested'] as const)(
  'stops the actual child on a lost follow-up grant (%s) before any successful report', async reason => {
    const f = coordinatedFixture();
    writeFileSync(join(f.root, 'synthetic-agent.cjs'), `require('node:fs').writeFileSync('running.txt','started');
      setTimeout(() => require('node:fs').writeFileSync('finished.txt','should not finish'), 20_000);`);
    let ticks = 0;
    const remote: TeamMemberRunRemote = {
      ...f.remote,
      async reportMemberRun(input) {
        if (input.state === 'running' && ticks > 1) {
          if (reason === 'offline') throw Error('Coordinator is unavailable.');
          if (reason === 'stop requested') return { ...await f.remote.reportMemberRun(input), stopRequestedAt: new Date().toISOString() };
        }
        return f.remote.reportMemberRun(input);
      }
    };
    const follow = {
      reserve: (mutationId: string) => f.remote.reserveMemberRun({ ...f.input, mutationId }),
      check: vi.fn(async () => {}),
      assertLocal: () => { if (++ticks > 1 && reason === 'profile changed') throw Error('profile changed'); },
      started: vi.fn(), reporting: vi.fn()
    };
    const result = await runTeamMemberWorker({ ...f.input, remote, follow });
    expect(result).toMatchObject({ state: 'failed', reportConfirmed: true });
    expect(follow.started).toHaveBeenCalledOnce();
    expect(follow.reporting).not.toHaveBeenCalled();
    expect(ticks).toBe(2);
    expect(f.calls).not.toContain('succeeded');
    expect(existsSync(join(result.worktreePath, 'running.txt'))).toBe(true);
    expect(existsSync(join(result.worktreePath, 'finished.txt'))).toBe(false);
  }, 35_000);

it.each([true, false])('keeps a failed file change with a successful turn and exit 0, private channel %s', async protectSupplement => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-protection-')); roots.push(root);
  const event = JSON.stringify({ type: 'item.completed', item: { type: 'file_change', status: 'failed' } }) +
    '\n' + JSON.stringify({ type: 'turn.completed' });
  const blocked = vi.fn();
  const code = await runLocalMemberProcess({ executable: process.execPath, cwd: root,
    args: ['-e', 'process.stdout.write(' + JSON.stringify(event) + ')'], codexJson: true,
    protectSupplement, onIncompleteFileChange: blocked });
  expect(code).toBe(0);
  expect(blocked).toHaveBeenCalledOnce();
});
