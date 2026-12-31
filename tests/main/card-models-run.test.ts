import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { CARD_MODELS, openCardModels } from '../../src/main/card-models';
import { SessionRunner } from '../../src/main/cli';
import { changeChecks } from '../../src/main/creation-checks';
import { CreationDesk } from '../../src/main/creation-desk';
import { changeCreations } from '../../src/main/creations';
import { removeFolder } from '../../src/main/remove-folder';
import { setCardStudio, setProjectStudio } from '../../src/main/roblox-studio';
import { StudioStore } from '../../src/main/store';
import { modelParts, writeModel } from '../../src/shared/block-model';

/** Another program holds the folder with the models. */
const held = vi.hoisted(() => ({ folder: '' }));
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, readdirSync: (path: string, options: object) => { if (held.folder && String(path) === held.folder) throw Error('EPERM: operation not permitted, scandir'); return fs.readdirSync(path, options as never); } };
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
const model = writeModel([{ name: 'Becken', shape: 'cylinder', size: [6, 1, 6], at: [0, 0, 0], turn: [0, 0, 0], color: '#8899aa', look: 'plain', mirror: false }]), described = JSON.stringify({ name: 'Brunnen', parts: modelParts(model) });

/** Plays an agent that writes these files while it works. No real program and no model take part. */
function fixture(writes: Record<string, string> = {}, code = 0) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-models-run-')), repo = join(root, 'park'), script = join(root, 'claude.cjs'), seen = join(root, 'seen.json');
  onTestFinished(() => removeFolder(root));
  mkdirSync(repo);
  writeFileSync(join(repo, 'plan.md'), 'Beete\n');
  git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Baseline');
  writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    const fs = require('node:fs');
    fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ text: process.argv.at(-1), folder: fs.existsSync('${CARD_MODELS}/README.md') }));
    for (const [path, content] of Object.entries(${JSON.stringify(writes)})) try { fs.writeFileSync(path, content); } catch { /* This run has no such folder. */ }
    process.stdout.write('Fertig.'); process.exitCode = ${code};`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const store = new StudioStore(join(root, 'studio.sqlite')), changed = vi.fn();
  onTestFinished(() => store.close());
  const projectId = store.createProject({ name: 'Synthetic park', path: repo }).id, columnId = store.snapshot(projectId).columns[0]!.id;
  const agentId = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true }).id;
  let released = 0;
  const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, undefined, null, undefined, () => { released++; }, null, undefined, changed);
  onTestFinished(async () => { runner.dispose(); await new Promise(resolve => setTimeout(resolve, 200)); });
  const card = (title: string) => store.createCard({ projectId, columnId, title }).id;
  const run = async (cardId: string) => {
    const before = released, { id } = runner.start({ cardId, agentId, mode: 'one-shot' });
    await vi.waitFor(() => expect(released).toBeGreaterThan(before), { interval: 50, timeout: 20_000 });
    return { ...store.session(id), ...JSON.parse(readFileSync(seen, 'utf8')) as { text: string; folder: boolean } };
  };
  return { root, repo, store, projectId, card, run, changed, preview: (cardId: string) => runner.previewStart({ cardId, agentId, mode: 'one-shot' }).text,
    made: () => new CreationDesk(store).rounds({ projectId }).map(({ cardId, wish, icons }) => ({ cardId, wish, models: icons.map(icon => icon.model) })) };
}

it('brings a model that the agent of a card built into Create, and Git never sees how', async () => {
  const f = fixture({ [`${CARD_MODELS}/brunnen.json`]: described, [`${CARD_MODELS}/turm.json`]: '{', 'market.js': 'build();\n' }), cardId = f.card('Brunnen als 3D-Modell'), shown = f.preview(cardId);
  expect(shown).toContain(`${CARD_MODELS}/README.md`);
  expect(existsSync(join(f.repo, CARD_MODELS))).toBe(false);
  const { state, text, folder, output } = await f.run(cardId);
  expect([state, folder]).toEqual(['exited', true]);
  expect(text).toBe(shown);
  expect(f.made()).toEqual([{ cardId, wish: 'Brunnen', models: [model] }]);
  expect(git(f.repo, 'status', '--porcelain')).toBe('?? market.js');
  expect(output).toContain('[3D-Modelle in „Erstellen“: Brunnen. Nicht lesbar: turm.]');
  expect(f.changed).toHaveBeenCalledTimes(1);
  // The next run of the card leaves it as it was, so there is nothing new to say.
  expect((await f.run(cardId)).output).toContain('[3D-Modelle, die nicht lesbar waren: turm.]');
  expect(f.made()).toHaveLength(1);
  expect(f.changed).toHaveBeenCalledTimes(1);
}, 60_000);

it('takes what is finished also from a run that failed', async () => {
  const f = fixture({ [`${CARD_MODELS}/brunnen.json`]: described }, 1), cardId = f.card('Brunnen als 3D-Modell');
  expect((await f.run(cardId)).state).toBe('failed');
  expect(f.made()).toEqual([{ cardId, wish: 'Brunnen', models: [model] }]);
  expect(existsSync(join(f.repo, CARD_MODELS))).toBe(false);
}, 60_000);

it('ends a run the way it went when nobody can look at its models, and brings them with the next one', async () => {
  const f = fixture({ [`${CARD_MODELS}/brunnen.json`]: described, 'market.js': 'build();\n' }), cardId = f.card('Brunnen als 3D-Modell');
  held.folder = join(f.repo, CARD_MODELS); onTestFinished(() => { held.folder = ''; });
  const { state, output } = await f.run(cardId);
  expect([state, f.made(), git(f.repo, 'status', '--porcelain')]).toEqual(['exited', [], '?? market.js']);
  expect(output).not.toContain('Erstellen');
  held.folder = '';
  await f.run(f.card('Fix the checkout button'));
  await f.run(f.card('Baum als 3D-Modell'));
  expect(f.made()[0]).toEqual({ cardId, wish: 'Brunnen', models: [model] });
}, 60_000);

it('ends a run also when nobody is there any more to hear of its models', async () => {
  const f = fixture({ [`${CARD_MODELS}/brunnen.json`]: described }), cardId = f.card('Brunnen als 3D-Modell');
  f.changed.mockImplementation(() => { throw Error('Object has been destroyed'); });
  expect((await f.run(cardId)).state).toBe('exited');
  expect(f.made()).toEqual([{ cardId, wish: 'Brunnen', models: [model] }]);
}, 60_000);

it('gives what an earlier run left behind to the card of that run', async () => {
  const f = fixture(), [market, park] = [f.card('Brunnen als 3D-Modell'), f.card('Baum als 3D-Modell')];
  // Branchloom was closed while the agent of the first card still worked.
  openCardModels(f.repo, market);
  writeFileSync(join(f.repo, CARD_MODELS, 'brunnen.json'), described);
  expect((await f.run(park)).output).not.toContain('Erstellen');
  expect(f.made()).toEqual([{ cardId: market, wish: 'Brunnen', models: [model] }]);
}, 60_000);

it('asks for nothing where no model belongs, and leaves the folder of a project alone', async () => {
  const f = fixture({ [`${CARD_MODELS}/brunnen.json`]: described }), told = (title: string) => f.preview(f.card(title)).includes(CARD_MODELS);
  expect(await f.run(f.card('Fix the checkout button'))).toMatchObject({ folder: false, state: 'exited' });
  expect([told('Fix the checkout button'), told('Brunnen als 3D-Modell')]).toEqual([false, true]);
  // The fountain of a 3D game needs no such word.
  writeFileSync(join(f.repo, 'package.json'), '{ "dependencies": { "three": "0.190.0" } }');
  expect(told('Brunnen bauen')).toBe(true);
  removeFolder(join(f.repo, 'package.json'));
  // People make them here. This card is an exception.
  changeChecks(f.store, f.projectId, { action: 'setChecks', kinds: ['model'], people: [] } as Parameters<typeof changeChecks>[2]);
  expect(told('Brunnen als 3D-Modell')).toBe(false);
  const cardId = f.card('Brunnen als 3D-Modell');
  changeChecks(f.store, f.projectId, { action: 'setCardCheck', cardId, kind: 'model', on: false });
  expect(f.preview(cardId)).toContain(CARD_MODELS);
  mkdirSync(join(f.repo, CARD_MODELS));
  writeFileSync(join(f.repo, CARD_MODELS, 'brunnen.json'), described);
  expect(f.preview(cardId)).not.toContain(CARD_MODELS);
  await f.run(cardId);
  expect(readFileSync(join(f.repo, CARD_MODELS, 'brunnen.json'), 'utf8')).toBe(described);
  expect(f.made()).toEqual([]);
}, 60_000);

it('also asks when the task does not speak of it but the project has models', () => {
  const f = fixture(), told = () => f.preview(f.card('Den Marktplatz ausbauen')).includes(CARD_MODELS);
  expect(told()).toBe(false);
  setProjectStudio(f.store.db, { projectId: f.projectId, shared: false, place: { key: 'place:1', name: 'Synthetic Garden' } });
  // In the game the agent has a tool for it. This card stays out of the game.
  const cardId = f.card('Den Marktplatz ausbauen');
  expect(f.preview(cardId)).toContain('share_model');
  expect(f.preview(cardId)).not.toContain(CARD_MODELS);
  setCardStudio(f.store.db, { projectId: f.projectId, cardId, uses: false } as Parameters<typeof setCardStudio>[1]);
  expect(f.preview(cardId)).toContain(CARD_MODELS);
  expect(f.preview(cardId)).not.toContain('share_model');
  setProjectStudio(f.store.db, { projectId: f.projectId, shared: false, place: null });
  expect(told()).toBe(false);
  new CreationDesk(f.store).add({ projectId: f.projectId }, { id: 'round', wish: 'Bank', icons: [{ id: 'bank', name: 'Bank', model }] });
  expect(told()).toBe(true);
  const other = fixture();
  changeCreations(other.store, other.projectId, { action: 'keepCreation', creationId: '7f0c2f7e-3f0e-4a63-9d5e-0a4c4b7b1a01', kind: 'model', name: 'Bank', model });
  expect(other.preview(other.card('Den Marktplatz ausbauen'))).toContain(CARD_MODELS);
});
