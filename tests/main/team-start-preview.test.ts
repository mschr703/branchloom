import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { saveSharedSkills, saveSkillText, skillsFolder, startSkills } from '../../src/main/agent-skills';
import { giveBlock, saveBlock, startBlocks } from '../../src/main/building-blocks';
import { givePictures, startPictures } from '../../src/main/card-feedback';
import { startCreations } from '../../src/main/creation-files';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { MEMBER_COMMANDS_NOTE, setClaudeCommands } from '../../src/main/claude-commands';
import { setProjectStudio, studioNote } from '../../src/main/roblox-studio';
import { decideDesignGuide } from '../../src/main/design-guide';
import { skillDigest } from '../../src/main/skill-source';
import { assertSkillAccess, includedFileArgs } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { teamDecisionsFor } from '../../src/main/team-decisions';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { changeMemberRunNotes } from '../../src/main/team-run-notes';
import { runTeamMemberWorker, type TeamMemberWorkerInput } from '../../src/main/team-member-worker';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { MemberStartRequest } from '../../src/shared/start-package';
import { decisionPost } from '../../src/shared/team-decision';
import { teamCardFixture } from './team-card-fixture';

/** The team server, a member who may start agents and an own device with its own database. */
async function fixture() {
  const f = await teamCardFixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const checkoutPath = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: checkoutPath });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-device-'));
  const device = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => { device.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  createCardCriterion(f.store, { cardId: f.card.id, text: 'Neben jedem Getränk steht der Preis.' });
  const received = join(root, 'received.txt'), script = join(root, 'synthetic-agent.cjs');
  writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(received)}, process.argv[2]);
require('node:fs').writeFileSync(${JSON.stringify(`${received}.json`)}, JSON.stringify(process.argv.slice(2)));
require('node:fs').writeFileSync('preise.txt', '1');`);
  const agent = device.saveAgent({ name: 'Synthetic', kind: 'custom', command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true });
  const request = (more: Partial<MemberStartRequest> = {}): MemberStartRequest => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, cardId: f.card.id,
    expectedMemberId: f.editor.member.id, agentId: agent.id, ...more,
    expectedRevision: f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number });
  const remote = f.client(f.editor);
  const decided = () => teamDecisionsFor(device.db, remote, { workspaceId: f.scope.workspaceId, projectId: f.projectId, memberId: f.editor.member.id });
  const preview = (more?: Partial<MemberStartRequest>, who = remote, creations?: Parameters<typeof previewMemberStart>[6]) => previewMemberStart(device, who, request(more), async () => undefined, async () => checkoutPath, undefined, creations, decided);
  const run = async (more?: Partial<MemberStartRequest>, own: Partial<Pick<TeamMemberWorkerInput, 'agent' | 'skills' | 'pictures' | 'creations' | 'blocks'>> = {}) => {
    const { agentId: _agent, expectedMemberId: _member, knowledge: _knowledge, allowSupplements: _supplement, ...input } = request(more);
    // A follow-up has to produce its own files. Surface a rejected start before reading them.
    rmSync(received, { force: true });
    rmSync(received + '.json', { force: true });
    const result = await runTeamMemberWorker({ ...input, remote, deviceId: randomUUID(), mutationId: randomUUID(), checkoutPath, worktreeBase: join(root, 'worktrees'), agent, decisions: await decided(), ...own });
    const { state, exitCode, reportConfirmed, startError } = result;
    expect({ state, exitCode, reportConfirmed }, startError).toEqual({ state: 'succeeded', exitCode: 0, reportConfirmed: true });
    return { result, text: readFileSync(received, 'utf8'), args: JSON.parse(readFileSync(`${received}.json`, 'utf8')) as string[] };
  };
  return { ...f, get store() { return f.store; }, device, agent, remote, checkoutPath, worktreeBase: join(root, 'worktrees'), request, preview, run };
}

it('asks the agent of a member to describe its 3D models, with the same words before and at the start', async () => {
  const f = await fixture(), made = (models: 'never' | 'spoken' | 'always') => ({ part: null, args: [], models }), shown = async (models: Parameters<typeof made>[0], more?: Partial<MemberStartRequest>) => (await f.preview(more, f.remote, async () => made(models)))!.text;
  const text = await shown('always');
  expect(text).toContain('BranchloomModels/README.md');
  expect((await f.run({}, { creations: made('always') })).text).toBe(text);
  for (const other of [await shown('never'), await shown('spoken'), await shown('always', { readOnly: true })]) expect(other).not.toContain('BranchloomModels');
  // A game made of 3D files on this device needs no such word in its cards.
  writeFileSync(join(f.checkoutPath, 'project.godot'), '');
  expect([(await shown('spoken')).includes('BranchloomModels'), (await shown('never')).includes('BranchloomModels')]).toEqual([true, false]);
}, 60_000);

it('shows exactly the text that the start hands over afterwards', async () => {
  const f = await fixture();
  const key = { workspaceId: f.scope.workspaceId, projectId: f.projectId };
  decideDesignGuide(f.store, { ...key, expectedRevision: 0, action: 'save', draft: { text: 'Große Umrisse.', requestScreenshot: false } });
  decideDesignGuide(f.store, { ...key, expectedRevision: 1, action: 'approve' });
  f.store.updateCard({ id: f.card.id, planningArea: 'Shop' });
  const all = await f.preview();
  expect(all).toMatchObject({ surplus: 0, attachments: 0, left: [] });
  expect(all!.parts.map((part) => part.id)).toEqual(['title', 'area', 'description', 'criteria', 'design']);
  expect(all!.text.split('Große Umrisse.')).toHaveLength(2);
  const less = await f.preview({ leaveOut: ['area'] });
  expect(less!.left).toEqual([{ id: 'area', reason: 'chosen' }]);
  // Looking at it reserves nothing.
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(0);
  expect(less!.memberTask).toMatch(/^[0-9a-f]{64}$/);
  const started = await f.run({ leaveOut: ['area'], expectedMemberTask: less!.memberTask });
  expect(started.result.state).toBe('succeeded');
  expect(started.text).toBe(less!.text);
  // The next run of the card learns what this one did. The preview shows the same words.
  const next = await f.preview();
  expect(next!.parts.map((part) => part.id)).toEqual(['title', 'area', 'description', 'criteria', 'previous', 'design']);
  expect(next!.text).toContain('preise.txt');
  expect((await f.run({ expectedMemberTask: next!.memberTask })).text).toBe(next!.text);
}, 30_000);

it('does not replace the good run with a cancelled reservation when its earlier report changed after preview', async () => {
  const f = await fixture(), script = f.agent.args[0]!;
  // Only a profile that was asked to hand over its work can leave a report.
  writeFileSync(script, "\nprocess.stdout.write('Handoff\\nNew: Original.\\nChecked: Price.');", { flag: 'a' });
  const agent = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude', args: [script] });
  const choice = { agentId: agent.id };
  const run = (expectedMemberTask: string) => f.run({ ...choice, expectedMemberTask }, { agent });
  const initial = await f.preview(choice);
  expect(initial!.memberTask).toBeTruthy();
  const { result } = await run(initial!.memberTask!);
  expect(result.state).toBe('succeeded');
  const preview = await f.preview(choice);
  expect(preview!.text).toContain('New: Original.');
  expect(preview!.memberTask).not.toBe(initial!.memberTask);
  expect(changeMemberRunNotes(f.store.db, f.projectId, result.runId, { new: 'Corrected report.', use: '', checked: '', open: '' })).toBe(true);
  const reserve = vi.spyOn(f.remote, 'reserveMemberRun');
  await expect(run(preview!.memberTask!)).rejects.toThrow('Prüfe die Vorschau erneut');
  expect(reserve).not.toHaveBeenCalled();
  const target = { workspaceId: f.scope.workspaceId, projectId: f.projectId, cardId: f.card.id };
  expect(await f.remote.memberRunForCard(target)).toMatchObject({ id: result.runId, state: 'succeeded' });
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(1);

  const revised = await f.preview(choice);
  expect(revised!.memberTask).toBeTruthy();
  expect(revised!.memberTask).not.toBe(preview!.memberTask);
  expect(revised!.text).toContain('New: Corrected report.');
  expect(revised!.text).not.toContain('New: Original.');
  expect(reserve).not.toHaveBeenCalled();
  const next = await run(revised!.memberTask!);
  expect(next.result.state).toBe('succeeded');
  expect(next.args[next.args.indexOf('-p') + 1]).toBe(revised!.text);
  expect(reserve).toHaveBeenCalledOnce();
}, 30_000);

it('reads its own dispatch once more after losing the right to work but retaining read access', async () => {
  const f = await fixture(), preview = await f.preview();
  const { workspaceId, projectId, cardId, expectedRevision } = f.request();
  const session = await f.remote.checkoutSession(workspaceId);
  const claim = f.remote.claimMemberRun.bind(f.remote), onStartPackage = vi.fn();
  const statuses: Array<{ state?: string; stop?: string | null }> = [];
  const read = f.remote.memberRunForCard.bind(f.remote);
  vi.spyOn(f.remote, 'memberRunForCard').mockImplementation(async (target, actor) => {
    const current = await read(target, actor);
    if (target.cardId === cardId) statuses.push({ state: current?.state, stop: current?.stopRequestedAt });
    return current;
  });
  vi.spyOn(f.remote, 'claimMemberRun').mockImplementation(async target => {
    const reply = await claim(target);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, projectId, f.editor.member.id, 'start_agent', false);
    return reply;
  });
  const result = await runTeamMemberWorker({ workspaceId, projectId, cardId, expectedRevision, onStartPackage,
    agent: f.agent, remote: f.remote, checkoutPath: f.checkoutPath, worktreeBase: f.worktreeBase, deviceId: randomUUID(),
    mutationId: randomUUID(), expectedMemberTask: preview!.memberTask,
    checkoutSession: { ...session, assertCurrent: async () => { await f.remote.checkoutSession(workspaceId, session); } } });
  expect(statuses).toEqual([{ state: 'dispatching', stop: expect.any(String) }]);
  expect(result).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null, startError: expect.stringContaining('Teamzugriff') });
  expect(onStartPackage).not.toHaveBeenCalled();
}, 30_000);

it('shows and hands over the skills of the project, for a program that can read them', async () => {
  const f = await fixture(), files = [{ path: 'SKILL.md', text: '---\nname: contrast\ndescription: Use when choosing colours.\n---\n' }];
  const digest = skillDigest(files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) }))), scope = { projectId: f.projectId, team: { workspaceId: f.scope.workspaceId, expectedMemberId: f.editor.member.id } };
  saveSkillText(f.device.db, digest, files);
  saveSharedSkills(f.device.db, scope, [{ title: 'Contrast', repository: 'example/skills', revision: 'a'.repeat(40), path: 'contrast', files: ['SKILL.md'], license: 'MIT', digest }]);
  expect((await f.preview())!.parts.map(part => part.id)).not.toContain('skills');
  const claude = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' }), skills = startSkills(f.device, scope, claude, true);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const shown = await f.preview({ agentId: claude.id }), started = await f.run({ agentId: claude.id, expectedMemberTask: shown!.memberTask }, { agent: claude, skills });
  expect(shown!.text).toContain('- Contrast: Use when choosing colours. →');
  expect(started.args[started.args.indexOf('-p') + 1]).toBe(shown!.text);
  expect(started.args).toEqual(expect.arrayContaining(skills.args));
  const folder = join(skillsFolder(f.device.worktreeBase), 'contrast-' + digest.slice(0, 12));
  expect(started.args.filter(arg => arg.startsWith('--add-dir='))).toEqual(['--add-dir=' + folder]);
  const skipped = await f.preview({ agentId: claude.id, leaveOut: ['skills'] });
  expect(includedFileArgs(skipped!.parts, skills)).toEqual([]);
  saveSharedSkills(f.device.db, scope, []);
  expect(() => assertSkillAccess(shown!.parts, skills)).toThrow('Skills');
}, 30_000);

it('confirms only the selected team pictures and notices replacements before reservation and during setup', async () => {
  const f = await fixture(), scope = { cardId: f.card.id, workspaceId: f.scope.workspaceId };
  const agent = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' }), choice = { agentId: agent.id };
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  const reserve = vi.spyOn(f.remote, 'reserveMemberRun');
  onTestFinished(() => { vi.restoreAllMocks(); });
  const path = join(f.worktreeBase, '..', 'sample.png');
  writeFileSync(path, 'synthetic picture');
  const give = (said: string, cardId = scope.cardId) => givePictures(f.device, { ...scope, cardId },
    [{ path, said, marked: false, takenAt: new Date().toISOString() }]);
  const photos = () => startPictures(f.device, scope, 'claude');
  const launch = (expectedMemberTask: string) => f.run({ ...choice, expectedMemberTask }, { agent, pictures: photos() });
  give('PRIVATE_TEST_MARKER');
  const first = (await f.preview(choice))!, before = photos(), folder = before.part!.folder!;
  expect(first.memberTask).toMatch(/^[0-9a-f]{64}$/);
  give('Other card', randomUUID());
  expect((await f.preview(choice))!.memberTask).toBe(first.memberTask);

  writeFileSync(join(folder, readdirSync(folder)[0]!), 'a much larger synthetic replacement');
  expect(() => before.assertCurrent!()).toThrow('Bilder');
  const replaced = (await f.preview(choice))!;
  expect(replaced.text).toBe(first.text);
  expect(replaced.memberTask).not.toBe(first.memberTask);
  await expect(launch(first.memberTask!)).rejects.toThrow('Prüfe die Vorschau erneut');
  const omitted = (await f.preview({ ...choice, leaveOut: ['pictures'] }))!;
  give('Additional picture');
  expect((await f.preview({ ...choice, leaveOut: ['pictures'] }))!.memberTask).toBe(omitted.memberTask);
  await expect(launch(replaced.memberTask!)).rejects.toThrow('Prüfe die Vorschau erneut');
  expect(reserve).not.toHaveBeenCalled();
  const selected = (await f.preview(choice))!, started = await launch(selected.memberTask!);
  expect(started.result.state).toBe('succeeded');
  expect(started.args).toEqual(expect.arrayContaining(photos().args));
  expect(reserve).toHaveBeenCalledOnce();
}, 60_000);

it('checks the revision of an included icon even when its visible file name is unchanged', async () => {
  const f = await fixture();
  const icon = (fill: string, look: boolean) => startCreations(f.device, f.card.id, {
    items: [{ id: 'a', kind: 'icon', name: 'Ticket', svg: `<svg fill="${fill}"/>` }],
  }, 'custom', { look });
  const shown = (await f.preview({}, undefined, async () => icon('blue', true)))!;
  const revised = (await f.preview({}, undefined, async () => icon('red', true)))!;
  expect(shown.text).toContain('ticket.svg');
  expect(revised.text).toBe(shown.text);
  expect(revised.memberTask).not.toBe(shown.memberTask);
  const creations = icon('red', false);
  await expect(f.run({ expectedMemberTask: shown.memberTask }, { creations })).rejects.toThrow('Prüfe die Vorschau erneut');
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(0);
  expect((await f.run({ expectedMemberTask: revised.memberTask }, { creations })).result.state).toBe('succeeded');
}, 30_000);

it('shows and hands over the pictures of a feedback round that lie on this device', async () => {
  const f = await fixture(), scope = { cardId: f.card.id, workspaceId: f.scope.workspaceId }, picture = join(tmpdir(), `synthetic-${randomUUID()}.png`);
  writeFileSync(picture, 'synthetic picture'); onTestFinished(() => rmSync(picture, { force: true }));
  givePictures(f.device, scope, [{ path: picture, said: 'Die soll größer sein.', marked: true, takenAt: '2026-12-25T00:00:00.000Z' }]);
  const claude = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' }), pictures = startPictures(f.device, scope, 'claude');
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const shown = await f.preview({ agentId: claude.id }), started = await f.run({ agentId: claude.id }, { agent: claude, pictures });
  expect(shown!.parts.find(({ id }) => id === 'pictures')).toMatchObject({ count: 1 });
  expect(shown!.text).toMatch(/\.png \(with a mark\): “Die soll größer sein\.”/u);
  expect(started.args[started.args.indexOf('-p') + 1]).toBe(shown!.text);
  expect(started.args).toEqual(expect.arrayContaining(pictures.args));
  // The same card on another team, or without pictures, says nothing about them.
  expect(startPictures(f.device, { cardId: f.card.id }, 'claude')).toEqual({ part: null, args: [] });
}, 30_000);

it('does not grant Claude access to an omitted picture folder even if it is still on the device', async () => {
  const f = await fixture(), scope = { cardId: f.card.id, workspaceId: f.scope.workspaceId };
  const picture = join(tmpdir(), `synthetic-${randomUUID()}.png`);
  writeFileSync(picture, 'synthetic picture');
  onTestFinished(() => { rmSync(picture, { force: true }); vi.restoreAllMocks(); });
  givePictures(f.device, scope, [{ path: picture, said: 'PRIVATE_TEST_MARKER', marked: false, takenAt: new Date().toISOString() }]);
  const claude = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' });
  const pictures = startPictures(f.device, scope, 'claude');
  expect(pictures.args[0]).toContain('--add-dir=');
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  writeFileSync(join(pictures.part!.folder!, 'unrelated.txt'), 'unrelated');
  expect((await f.preview({ agentId: claude.id }))!.left).toContainEqual({ id: 'pictures', reason: 'folder' });
  rmSync(join(pictures.part!.folder!, 'unrelated.txt'));
  const started = await f.run({ agentId: claude.id, leaveOut: ['pictures'] }, { agent: claude, pictures });
  expect(started.args.join(' ')).not.toContain(pictures.part!.folder);
  expect(started.args.join(' ')).not.toContain('PRIVATE_TEST_MARKER');
}, 60_000);

it('shows and hands over the icons that hang on the card', async () => {
  const f = await fixture(), claude = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' });
  const creations = startCreations(f.device, f.card.id, { items: [{ id: 'a', kind: 'icon', name: 'Münze', svg: '<svg/>', png: Buffer.from('png') }] }, 'claude');
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const look = vi.fn(async () => creations), shown = await f.preview({ agentId: claude.id }, undefined, look), started = await f.run({ agentId: claude.id }, { agent: claude, creations });
  expect(look).toHaveBeenCalledWith({ workspaceId: f.scope.workspaceId, projectId: f.projectId, expectedMemberId: f.editor.member.id }, f.card.id, 'claude');
  expect(shown!.parts.map(({ id }) => id)).toEqual(['title', 'description', 'creations', 'criteria', 'report']);
  expect(started.args[started.args.indexOf('-p') + 1]).toBe(shown!.text);
  expect(started.args).toEqual(expect.arrayContaining(creations.args));
}, 30_000);

it('shows and hands over saved work that this person gave to the card, and tells the team nothing about it', async () => {
  const f = await fixture(), scope = { workspaceId: f.scope.workspaceId, cardId: f.card.id };
  const { id } = saveBlock(f.device, { name: 'Automat', about: 'Mit Münzen.', from: 'Synthetic', game: null, files: [{ path: 'automat.ts', kind: 'text', bytes: Buffer.from('export {};\n') }] });
  const claude = f.device.saveAgent({ ...f.agent, id: undefined, kind: 'claude' });
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: f.agent.args.slice(0, 1) });
  onTestFinished(() => { vi.restoreAllMocks(); });
  // Another member may have written its name into the card, so it only goes along after a click.
  expect((await f.preview({ agentId: claude.id }))!.parts.map(part => part.id)).not.toContain('blocks');
  giveBlock(f.device, scope, id, true);
  const shown = await f.preview({ agentId: claude.id }), blocks = startBlocks(f.device, scope, 'claude', { write: true }), started = await f.run({ agentId: claude.id }, { agent: claude, blocks });
  expect(shown!.parts.find(part => part.id === 'blocks')).toMatchObject({ count: 1 });
  expect(shown!.text).toContain('“Automat” from the project “Synthetic”: Mit Münzen.');
  expect(started.result.state).toBe('succeeded');
  expect(started.args[started.args.indexOf('-p') + 1]).toBe(shown!.text);
  expect(started.args).toEqual(expect.arrayContaining(blocks.args));
  const known = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];
  expect(known.flatMap(name => f.store.db.prepare(`SELECT * FROM "${name}"`).all()).filter(row => JSON.stringify(row).includes('Automat”'))).toEqual([]);
}, 30_000);

it('refuses a preview for a member without the right to start agents and for an outdated card', async () => {
  const f = await fixture();
  await expect(f.preview({ expectedMemberId: f.viewer.member.id }, f.client(f.viewer))).rejects.toThrow('not permitted');
  const { request } = f, revision = request().expectedRevision;
  f.store.updateCard({ id: f.card.id, title: 'Neue Route' });
  await expect(previewMemberStart(f.device, f.client(f.editor), { ...request(), expectedRevision: revision }, async () => undefined, async () => null)).rejects.toThrow('Reload');
});

it('says that the text stays closed instead of showing a protected word', async () => {
  const f = await fixture();
  createCardCriterion(f.store, { cardId: f.card.id, text: 'Datei C:\\Users\\Synthetic\\geheim.txt lesen.' });
  const error = await f.preview().then(() => null, (reason: Error) => reason);
  expect(error?.message).toBe('No preview: the card may name credentials or private paths.');
});

it('stays away when the team server does not know the task yet', async () => {
  const f = await fixture();
  const old = { cardBrief: async () => ({ workspaceId: '', projectId: '', memberId: '', cardId: '', revision: 0, description: 'x' }) };
  expect(await f.preview({}, old as never)).toBeNull();
  expect(await f.preview({}, { cardBrief: async () => null } as never)).toBeNull();
});

it('shows the words about commands only when this computer allows them for the project', async () => {
  const f = await fixture();
  const claude = f.device.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const text = async (more: Partial<MemberStartRequest> = {}) => (await f.preview({ agentId: claude.id, ...more }))!.text;
  expect(await text()).not.toContain(MEMBER_COMMANDS_NOTE);
  setClaudeCommands(f.device.db, { projectId: f.projectId, shared: true, allowed: true });
  expect(await text()).toContain(MEMBER_COMMANDS_NOTE);
  expect(await text({ readOnly: true })).not.toContain(MEMBER_COMMANDS_NOTE);
  // It is only about Claude Code.
  expect((await f.preview())!.text).not.toContain(MEMBER_COMMANDS_NOTE);
  // The game that the person at this computer chose is named in the same way.
  expect(await text()).not.toContain('Roblox');
  setProjectStudio(f.device.db, { projectId: f.projectId, shared: true, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  expect(await text()).toContain(studioNote('Synthetic Garden'));
  expect(await text({ readOnly: true })).not.toContain('Roblox');
  expect((await f.preview())!.text).not.toContain('Roblox');
});

it('hands the decisions of the team that concern the card to the agent, and shows them before', async () => {
  const f = await fixture();
  const decide = (what: string) => postTeamProjectMessage(f.store, { credential: f.owner.credential, projectId: f.projectId, mutationId: randomUUID(), body: decisionPost({ what, why: '', replaces: [], cards: [] }), topicCardId: null });
  decide(`${f.card.title}: Preise stehen immer in Coins.`);
  decide('Nachts leuchten die Laternen blau.');
  const shown = await f.preview();
  expect(shown!.parts.find(part => part.id === 'decisions')).toMatchObject({ count: 1 });
  const { text } = await f.run();
  expect(text).toBe(shown!.text);
  expect(text).toMatch(/Decisions the team already made that may concern this task\..*\n- .*Preise stehen immer in Coins\. \(\d{4}-\d\d-\d\d\)/);
  expect(text).not.toContain('Laternen');
  expect((await f.preview({ leaveOut: ['decisions'] }))!.text).not.toContain('Preise stehen immer in Coins');
});
