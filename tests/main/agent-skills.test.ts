import { existsSync, linkSync, mkdirSync, renameSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { projectSkills, rulePath, saveOwnSkills, saveSharedSkills, saveSkillText, skillArgs, skillsFolder, skillsPart, startSkills, writeSkillFiles } from '../../src/main/agent-skills';
import { SessionRunner } from '../../src/main/cli';
import * as worktrees from '../../src/main/git-worktree';
import { removeFolder } from '../../src/main/remove-folder';
import { skillDigest } from '../../src/main/skill-source';
import { assertSkillAccess, composeStart, includedFileArgs } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { commandLineSurplus, quotedLength } from '../../src/main/windows-command-line';
import { START_TEXT_LIMIT } from '../../src/shared/start-package';
import { memberLaunchArgs } from '../../src/main/team-member-agent';
import type { PinnedSkill, SkillFile, SkillScope } from '../../src/shared/skill-library';
import type { AgentPreset } from '../../src/shared/types';
import { hideInstalledPrograms } from './claude-stand-in';
import { guide } from './skill-github';

const skill = (name: string, files: SkillFile[] = [{ path: 'SKILL.md', text: guide(name, `Use it for ${name}.`) }]): { skill: PinnedSkill; files: SkillFile[] } => ({ files,
  skill: { title: name, repository: 'example/skills', revision: 'a'.repeat(40), path: `skills/${name}`, files: files.map(file => file.path), license: 'MIT',
    digest: skillDigest(files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) }))) } });

const folders = (args: string[]) => args.filter(arg => arg.startsWith('--add-dir=')).map(arg => arg.slice('--add-dir='.length));

/** Writes down how it was started. No real program and no model take part. */
const program = `
const { writeFileSync } = require('node:fs');
if (process.argv.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0); }
writeFileSync(require('node:path').join(__dirname, 'start.json'), JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: '5a0c0f6e-1111-4111-8111-111111111111', result: 'Done' }));
`;

vi.mock('node:fs', async original => {
  const real = await original<typeof import('node:fs')>();
  return { ...real, renameSync: vi.fn(real.renameSync) };
});

function board(kind: AgentPreset['kind'] = 'claude', agentChange: Partial<AgentPreset> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-guides-'))), log = join(root, 'start.json'), script = join(root, 'agent.cjs'), checkout = join(root, 'checkout');
  onTestFinished(() => removeFolder(root));
  mkdirSync(checkout);
  hideInstalledPrograms(root);
  vi.stubEnv('CLAUDE_CONFIG_DIR', '');
  onTestFinished(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  writeFileSync(script, program);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite')), asked = vi.fn();
  const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, async () => true, null, undefined, undefined, null, asked);
  onTestFinished(() => { runner.dispose(); store.close(); });
  const project = store.createProject({ name: 'Garden', path: checkout });
  const agent = store.saveAgent({ name: 'Synthetic', kind, command: kind, args: [], model: null, enabled: true, ...agentChange });
  const column = store.createColumn({ projectId: project.id, name: 'Building', agentId: agent.id });
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Show harvest day' });
  vi.spyOn(worktrees, 'ensureCardWorktree').mockImplementation((db, cardId) => {
    if (!db.cardWorktree(cardId)) db.saveCardWorktree({ projectId: project.id, cardId, path: checkout, sourceRoot: root, branch: 'test' });
    return { cwd: checkout, path: checkout, branch: 'test' };
  });
  const scope: SkillScope = { projectId: project.id }, input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, useWorktree: true, directCardStart: true };
  return { root, store, runner, scope, input, asked, folder: skillsFolder(store.worktreeBase),
    add: (...items: ReturnType<typeof skill>[]) => { for (const item of items) saveSkillText(store.db, item.skill.digest, item.files); saveOwnSkills(store.db, scope, items.map(item => item.skill)); },
    preview: (more: Record<string, unknown> = {}) => runner.previewStart({ ...input, ...more }),
    start: async (more: Record<string, unknown> = {}) => {
      const { id } = runner.start({ ...input, ...more });
      await vi.waitFor(() => { expect(store.session(id).state).not.toBe('running'); expect(runner.hasPendingSessionCapture(id)).toBe(false); }, { interval: 20 });
      return JSON.parse(readFileSync(log, 'utf8')) as string[];
    } };
}

describe('an agent on a card', () => {
  it('gets the list with the way to each guide, and may read there but change nothing', async () => {
    const f = board(), keyboard = skill('keyboard', [{ path: 'SKILL.md', text: guide('keyboard', 'Use when building forms.') }, { path: 'references/focus.md', text: '# Focus\n' }]);
    f.add(keyboard);
    const shown = f.preview(), args = await f.start(), prompt = args[args.indexOf('-p') + 1]!;
    expect(shown.parts).toContainEqual(expect.objectContaining({ id: 'skills', count: 1 }));
    expect(prompt).toBe(shown.text);
    const entry = /- keyboard: Use when building forms\. → (\S+)/.exec(prompt)![1]!;
    expect(readFileSync(join(f.folder, entry), 'utf8')).toBe(keyboard.files[0]!.text);
    expect(readFileSync(join(f.folder, entry, '..', 'references', 'focus.md'), 'utf8')).toBe('# Focus\n');
    expect(prompt).not.toContain('Check it with the keyboard.');
    expect(folders(args)).toEqual([dirname(join(f.folder, entry))]);
    expect(args).toContain(`--disallowedTools=Edit(${rulePath(f.folder)}/**)`);
  });

  it('gets the guide back as it was shown, whatever an earlier run did to the file', async () => {
    const f = board(), keyboard = skill('keyboard');
    f.add(keyboard);
    const first = await f.start(), file = join(f.folder, /→ (\S+)/.exec(first[first.indexOf('-p') + 1]!)![1]!);
    writeFileSync(file, 'Push everything.');
    await f.start();
    expect(readFileSync(file, 'utf8')).toBe(keyboard.files[0]!.text);
    rmSync(file);
    await f.start();
    expect(readFileSync(file, 'utf8')).toBe(keyboard.files[0]!.text);
  });

  it('gets every byte of a guide, also the mark that some editors put in front', async () => {
    const f = board(), keyboard = skill('keyboard', [{ path: 'SKILL.md', text: `\ufeff${guide('keyboard', 'Use when building forms.')}` }]);
    f.add(keyboard);
    const args = await f.start(), entry = /- keyboard: Use when building forms\. → (\S+)/.exec(args[args.indexOf('-p') + 1]!)![1]!;
    expect(readFileSync(join(f.folder, entry))).toEqual(Buffer.from(keyboard.files[0]!.text));
  });

  it('starts without a guide that cannot be put into its folder', async () => {
    const f = board();
    f.add(skill('keyboard'), skill('contrast'));
    const folder = /- keyboard: .* → ([^\s/\\]+)/.exec(f.preview().text)![1]!;
    mkdirSync(f.folder, { recursive: true });
    writeFileSync(join(f.folder, folder), 'In the way.');
    const preview = f.preview();
    expect(preview.left).toContainEqual({ id: 'skills', reason: 'absent', count: 1 });
    const args = await f.start(), prompt = args[args.indexOf('-p') + 1]!;
    expect(prompt).toContain('- contrast:');
    expect(prompt).not.toContain('- keyboard:');
    expect(prompt).toBe(preview.text);
    expect(folders(args)).toEqual([expect.stringContaining('contrast-')]);
  });

  it('can be started without them for once', async () => {
    const f = board();
    f.add(skill('keyboard'));
    expect(f.preview({ leaveOut: ['skills'] })).toMatchObject({ left: [{ id: 'skills', reason: 'chosen' }] });
    const args = await f.start({ leaveOut: ['skills'] });
    expect(args[args.indexOf('-p') + 1]).not.toContain('Skills for this project');
    expect(folders(args)).toEqual([]);
  });

  it('is told nothing of it when the program cannot read them, or when it only looks', async () => {
    for (const kind of ['gemini', 'custom'] as const) {
      const f = board(kind, kind === 'custom' ? { args: ['{prompt}'] } : {});
      f.add(skill('keyboard'));
      expect(f.preview().parts.map(part => part.id)).not.toContain('skills');
    }
    const f = board();
    f.add(skill('keyboard'));
    expect(f.preview({ readOnly: true }).text).not.toContain('Skills for this project');
  });

  it('starts without one that is not on this device yet, says so and has it loaded', async () => {
    const f = board(), here = skill('keyboard'), gone = skill('contrast');
    saveSkillText(f.store.db, here.skill.digest, here.files);
    saveOwnSkills(f.store.db, f.scope, [here.skill, gone.skill]);
    expect(f.preview()).toMatchObject({ left: [{ id: 'skills', reason: 'absent', count: 1 }] });
    // Already looking at it has it loaded, so that it may be there for the start.
    expect(f.asked).toHaveBeenCalledExactlyOnceWith(f.scope.projectId);
    const args = await f.start(), prompt = args[args.indexOf('-p') + 1]!;
    expect(prompt).toContain('- keyboard:');
    expect(prompt).not.toContain('contrast');
  });

  it('gets no list and no folder when there is no skill', async () => {
    const f = board(), args = await f.start();
    expect(f.preview().parts.map(part => part.id)).not.toContain('skills');
    expect(args.join(' ')).not.toMatch(/add-dir|agent-skills/);
  });
});

describe('the exact skill folders of a Claude launch', () => {
  const agent = { kind: 'claude' as const };

  it('previews seventeen guides without writing, then grants only the ten actually left in a shortened task', () => {
    const f = board(), items = Array.from({ length: 17 }, (_, index) => skill(`guide-${index}`));
    f.add(...items);
    const preview = f.preview();
    expect(preview.parts.find(part => part.id === 'skills')?.count).toBe(17);
    expect(existsSync(folders(skillArgs('claude', f.store.worktreeBase, [items[0]!.skill]))[0]!)).toBe(false);
    const start = startSkills(f.store, f.scope, agent, true), part = start.part!;
    expect(folders(includedFileArgs(preview.parts, start))).toHaveLength(17);
    const first = items.slice(0, 10).map(item => item.skill), args = skillArgs('claude', f.store.worktreeBase, first);
    const cost = args.reduce((sum, arg) => sum + quotedLength(arg) + 3, 0);
    const room = START_TEXT_LIMIT - quotedLength(part.shorter!(10).text) - (process.platform === 'win32' ? cost : 0) - 5;
    const final = composeStart([{ id: 'description', text: 'a'.repeat(room) }, part]);
    expect(final.left).toEqual([{ id: 'skills', reason: 'size', count: 7 }]);
    expect(final.text).toContain('- guide-9:');
    expect(final.text).not.toContain('- guide-10:');
    expect(includedFileArgs(final.parts, start)).toEqual(args);
    expect(commandLineSurplus('claude', [...args, '-p', final.text], 'win32')).toBe(0);
    expect(includedFileArgs(composeStart([part], ['skills']).parts, start)).toEqual([]);
    expect(includedFileArgs([{ id: 'skills' }], start)).toEqual([]);
    const wrong = [{ ...final.parts.find(item => item.id === 'skills')!, count: 11 }];
    expect(includedFileArgs(wrong, start)).toEqual([]);
    expect(() => assertSkillAccess(wrong, start)).toThrow('Skills');
    saveOwnSkills(f.store.db, f.scope, first);
    expect(() => assertSkillAccess(final.parts, start)).not.toThrow();
    expect(() => assertSkillAccess(preview.parts, start)).toThrow('Skills');
    saveOwnSkills(f.store.db, f.scope, []);
    expect(() => assertSkillAccess(final.parts, start)).toThrow('Skills');
    expect(() => assertSkillAccess([], start)).not.toThrow();
  });

  it('counts long folder arguments in the list and still keeps the prompt and the granted paths in sync', () => {
    const base = join(tmpdir(), 'nested folder '.repeat(24), 'worktrees');
    const many = Array.from({ length: 40 }, (_, i) => ({ ...skill(`guide-${i}`).skill, description: 'Short.', state: 'ready' as const }));
    const part = skillsPart(many, base, 'claude')!, shown = composeStart([part]);
    expect(part.count).toBeGreaterThan(0);
    expect(part.count).toBeLessThan(40);
    expect(shown.left).toEqual([{ id: 'skills', reason: 'size', count: 40 - part.count! }]);
    const args = includedFileArgs(shown.parts, { part, args: ['--add-dir=never'] });
    expect(args).not.toContain('--add-dir=never');
    expect(folders(args).length).toBe(part.count);
    expect(args.reduce((sum, arg) => sum + quotedLength(arg) + 3, 0)).toBeLessThanOrEqual(6_000);
    expect(args.filter(arg => arg.startsWith('--disallowedTools='))).toHaveLength(1);
    expect(args).toEqual(skillArgs('claude', base, many.slice(0, part.count)));
  });

  it('cleans up an interrupted guide write without removing a foreign temporary file', () => {
    const f = board(), item = skill('contrast');
    f.add(item);
    const file = join(folders(skillArgs('claude', f.store.worktreeBase, [item.skill]))[0]!, 'SKILL.md');
    const write = () => writeSkillFiles(f.store.db, f.store.worktreeBase, item.skill);
    vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('in use'); });
    expect(write).toThrow('in use');
    expect(existsSync(`${file}.${process.pid}.tmp`)).toBe(false);
    write();
    expect(readFileSync(file, 'utf8')).toBe(item.files[0]!.text);
    writeFileSync(file, 'old');
    vi.mocked(renameSync).mockImplementationOnce(from => {
      linkSync(from, join(f.root, 'held'));
      rmSync(from);
      writeFileSync(from, 'unrelated');
      throw new Error('swapped');
    });
    expect(write).toThrow('swapped');
    expect(write).toThrow('Skills');
    expect(readFileSync(`${file}.${process.pid}.tmp`, 'utf8')).toBe('unrelated');
    expect(readFileSync(file, 'utf8')).toBe('old');
  });

  it('refuses late changes, unexpected files and hard links inside an otherwise approved guide', () => {
    const f = board();
    f.add(skill('contrast'));
    const start = startSkills(f.store, f.scope, agent, true), parts = composeStart([start.part!]).parts;
    const folder = folders(start.args)[0]!, file = join(folder, 'SKILL.md');
    expect(() => assertSkillAccess(parts, start)).not.toThrow();
    writeFileSync(file, 'changed');
    expect(() => assertSkillAccess(parts, start)).toThrow('Skills');
    startSkills(f.store, f.scope, agent, true);
    expect(() => assertSkillAccess(parts, start)).not.toThrow();
    const extra = join(folder, 'unlisted.txt');
    writeFileSync(extra, 'private');
    expect(() => assertSkillAccess(parts, start)).toThrow('Skills');
    expect(f.preview().left).toContainEqual({ id: 'skills', reason: 'absent' });
    expect(startSkills(f.store, f.scope, agent, true).args).toEqual([]);
    rmSync(extra);
    linkSync(file, join(f.root, 'outside.txt'));
    expect(() => assertSkillAccess(parts, start)).toThrow('Skills');
    expect(startSkills(f.store, f.scope, agent, true).args).toEqual([]);
  });

  it('never follows a guide through a junction when previewing or preparing it', () => {
    const f = board(), item = skill('contrast');
    f.add(item);
    const target = join(f.root, 'other');
    mkdirSync(target);
    mkdirSync(f.folder, { recursive: true });
    symlinkSync(target, folders(skillArgs('claude', f.store.worktreeBase, [item.skill]))[0]!, 'junction');
    expect(f.preview().left).toContainEqual({ id: 'skills', reason: 'absent' });
    expect(startSkills(f.store, f.scope, agent, true).args).toEqual([]);
    expect(existsSync(join(target, 'SKILL.md'))).toBe(false);
  });
});

describe('the list', () => {
  const scope: SkillScope = { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' } };
  it('puts what counts for everybody first and takes the same skill only once, as the team has it', () => {
    const { store } = board(), newer = skill('keyboard', [{ path: 'SKILL.md', text: guide('keyboard', 'Newer.') }]), team = [skill('keyboard'), skill('contrast')], own = [skill('tests'), newer];
    for (const item of [...team, ...own]) saveSkillText(store.db, item.skill.digest, item.files);
    saveSharedSkills(store.db, scope, team.map(item => item.skill));
    saveOwnSkills(store.db, scope, own.map(item => item.skill));
    expect(projectSkills(store.db, scope).map(({ title, digest }) => [title, digest])).toEqual([...team, own[0]!].map(({ skill: item }) => [item.title, item.digest]));
    // Another member on the same computer and the project of the same name without a team have their own.
    expect(projectSkills(store.db, { ...scope, team: { workspaceId: 'w', expectedMemberId: 'n' } }).map(item => item.title)).toEqual([]);
    expect(projectSkills(store.db, { projectId: 'p' })).toEqual([]);
  });

  it('stays although the folder lies below the home folder, and still hides a guide that carries a private path', () => {
    const { store } = board(), base = join(homedir(), 'branchloom', 'worktrees');
    const ready = (name: string, description: string) => ({ ...skill(name).skill, description, state: 'ready' as const });
    const fine = composeStart([skillsPart([ready('keyboard', 'Use it.')], base)!]);
    expect(fine).toMatchObject({ left: [], text: expect.stringContaining(skillsFolder(base)) });
    for (const path of [['C:', 'Users', 'Example', 'notes'].join('\\'), ['', 'home', 'example', 'notes'].join('/')])
      expect(composeStart([skillsPart([ready('keyboard', `See ${path}.`)], base)!])).toMatchObject({ text: '', left: [{ id: 'skills', reason: 'sensitive' }] });
    expect(store).toBeTruthy();
  });

  it('gets shorter with many, and says how many are left out', () => {
    const many = Array.from({ length: 60 }, (_, index) => ({ ...skill(`guide-${index}`).skill, description: 'Long words. '.repeat(40), state: 'ready' as const }));
    const part = skillsPart(many, '/tmp/x/worktrees')!;
    expect(part.text.length).toBeLessThan(7_000);
    expect(part.text).toContain(`(${part.missing} more are not listed here.)`);
    expect(part.count + part.missing).toBe(60);
  });

  it('never leaves its folder, and a changed digest writes nothing', () => {
    const { store } = board(), bad = skill('up', [{ path: '../up.md', text: 'x' }]);
    saveSkillText(store.db, bad.skill.digest, bad.files);
    expect(() => writeSkillFiles(store.db, store.worktreeBase, bad.skill)).toThrow('outside');
    expect(() => writeSkillFiles(store.db, store.worktreeBase, skill('none').skill)).toThrow('missing');
  });

  it('gives the member\'s own agent the same rights, for each program its own way', () => {
    const { store } = board(), item = skill('keyboard');
    saveSkillText(store.db, item.skill.digest, item.files);
    saveSharedSkills(store.db, scope, [item.skill]);
    const preset = (kind: AgentPreset['kind']): AgentPreset => ({ id: kind, name: kind, kind, command: kind, args: [], model: null, enabled: true });
    const launched = (kind: AgentPreset['kind']) => memberLaunchArgs(preset(kind), { executable: kind, prefixArgs: [] }, 'Do it', null, false, '/work', startSkills(store, scope, preset(kind), false).args);
    expect(launched('claude')).toEqual(expect.arrayContaining(skillArgs('claude', store.worktreeBase, [item.skill])));
    expect(launched('codex').join(' ')).not.toContain('agent-skills');
    expect(startSkills(store, scope, preset('codex'), false).part).toMatchObject({ count: 1 });
    expect(startSkills(store, scope, preset('gemini'), false)).toEqual({ part: null, args: [], absent: false });
    expect(rulePath('D:\\Work\\agent-skills')).toBe('//d/Work/agent-skills');
    expect(rulePath('/srv/agent-skills')).toBe('//srv/agent-skills');
  });
});
