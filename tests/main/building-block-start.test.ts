import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { cardBlocks, giveBlock, saveBlock } from '../../src/main/building-blocks';
import { SessionRunner } from '../../src/main/cli';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

/** A simulated agent that writes down its task and what it finds in the folder of the block. No real CLI takes part. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-block-start-')), repo = join(root, 'bakery'), log = join(root, 'task.json'), script = join(root, 'agent.cjs');
  mkdirSync(repo);
  writeFileSync(script, `const fs = require('node:fs'), args = process.argv.slice(2);
    if (args[0] === '--version') { console.log('simulated 1.0'); process.exit(0); }
    const text = args.at(-1), folder = /  Folder: (.*)/.exec(text)?.[1];
    fs.writeFileSync(${JSON.stringify(log + '.part')}, JSON.stringify({ text, args, shop: folder && fs.readFileSync(require('node:path').join(folder, 'shop.ts'), 'utf8') }));
    fs.renameSync(${JSON.stringify(log + '.part')}, ${JSON.stringify(log)});`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite')), project = store.createProject({ name: 'Bakery', path: repo });
  const ended = vi.fn(), runner = new SessionRunner(store, () => undefined, ended);
  onTestFinished(async () => { runner.dispose(); store.close(); vi.restoreAllMocks(); await vi.waitFor(() => removeFolder(root), { interval: 50 }); });
  const agent = store.saveAgent({ name: 'Simulated Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const card = (title: string, description: string) => store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title, description });
  const start = async (input: Omit<Parameters<SessionRunner['start']>[0], 'agentId' | 'mode'>) => {
    const request = { agentId: agent.id, mode: 'one-shot' as const, ...input }, preview = runner.previewStart(request);
    runner.start(request);
    await vi.waitFor(() => { expect(existsSync(log)).toBe(true); expect(ended).toHaveBeenCalled(); }, { timeout: 15_000, interval: 50 });
    return { preview, got: JSON.parse(readFileSync(log, 'utf8')) as { text: string; args: string[]; shop?: string } };
  };
  const { id } = saveBlock(store, { name: 'Shop', about: 'Mit Warenkorb.', from: 'Shoes', game: null, files: [{ path: 'shop.ts', kind: 'text', bytes: Buffer.from('export const shop = 1;\n') }] });
  return { store, card, start, id };
}

it('hands over the saved shop as soon as the card says “nimm meinen Shop”', async () => {
  const f = fixture(), { id: cardId } = f.card('Bestellseite', 'Nimm meinen Shop und verkaufe damit Brötchen.');
  const { preview, got } = await f.start({ cardId });
  expect(preview.parts.find(part => part.id === 'blocks')).toMatchObject({ count: 1 });
  expect(got.text).toBe(preview.text);
  expect(got.text).toContain('“Shop” from the project “Shoes”: Mit Warenkorb.');
  expect(got.shop).toBe('export const shop = 1;\n');
  // Later runs of the card know it as well, even after its text changed.
  expect(cardBlocks(f.store, { cardId }).given).toEqual([{ id: f.id, named: false }]);
}, 20_000);

it('says nothing about blocks to a card that does not ask for one', async () => {
  const f = fixture(), { id: cardId } = f.card('Shop aufräumen', 'Der Shop ist zu langsam.');
  const { preview, got } = await f.start({ cardId });
  expect(preview.parts.map(part => part.id)).not.toContain('blocks');
  expect(got.text).not.toContain('Building blocks');
}, 20_000);

it('can leave them out for one start', async () => {
  const f = fixture(), { id: cardId } = f.card('Bestellseite', '');
  giveBlock(f.store, { cardId }, f.id, true);
  const { preview, got } = await f.start({ cardId, leaveOut: ['blocks'] });
  expect(preview.left).toEqual([{ id: 'blocks', reason: 'chosen' }]);
  expect(got.text).not.toContain('Building blocks');
}, 20_000);
