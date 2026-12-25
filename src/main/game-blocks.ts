import { randomUUID } from 'node:crypto';
import { GAME_MODEL, type BlockDraftFile, type BlockGame } from '../shared/building-blocks';
import { cleanedText, checkBlockFile } from './block-content';
import { blockFile, buildingBlock, gameBlocks } from './building-blocks';
import type { OwnStudioTool, RunLuau, StudioRun } from './roblox-studio';
import type { StudioStore } from './store';
import { insertObjects, readSelection, StudioSelectionError, takeObjects, type StudioSelection } from './studio-block-script';

export type DraftBytes = Omit<BlockDraftFile, 'size'> & { bytes: Buffer };
export interface TakenGame { files: DraftBytes[]; game: BlockGame }

const FOLDER = 'Roblox', OUTLINE = `${FOLDER}/Aufbau.txt`;
const endings: Record<string, string> = { Script: '.server.luau', LocalScript: '.client.luau' };
/** Names of a game may hold anything, names of files may not. */
export const fileName = (name: string): string => {
  const plain = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 60) || '_';
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(plain) ? `_${plain}` : plain;
};
const headLine = (path: string, className: string) => `-- ${path.replace(/[\r\n]+/g, ' ')} (${className})\n`;

/** An object called “ApiKey” says what its value is, so both are looked at together. */
const secretWord = ({ path, field, text }: StudioSelection['words'][number]): boolean => {
  const name = field === 'Value' ? path.split('/').at(-1)! : field.replace(/^Attribut /, '');
  return cleanedText(text).places.length > 0 || cleanedText(`${name.replace(/[^\w-]/g, '_')} = "${text.replace(/["\r\n]/g, ' ')}"`).places.length > 0;
};

const problems = {
  empty: 'In Roblox Studio ist nichts ausgewählt. Markiere dort im Explorer alles, was zum Baustein gehört, und versuche es noch einmal.',
  many: 'Das ist zu viel auf einmal. Markiere höchstens 40 Objekte mit zusammen 8.000 Teilen.',
  service: 'Ganze Bereiche wie Workspace oder ServerScriptService gehen nicht. Markiere die Objekte darin.',
  changed: 'In Roblox Studio hat sich gerade etwas geändert. Versuche es noch einmal.',
  unreadable: 'Roblox Studio hat die Auswahl nicht gegeben. Versuche es noch einmal.',
} as const;

/** What is selected in Studio, as files the person can look at: every script as text, how it is put together, and the objects themselves. */
export async function takeGame(run: RunLuau): Promise<TakenGame> {
  try {
    const selection = await readSelection(run), hidden = selection.words.flatMap((word, index) => secretWord(word) ? [index] : []);
    const model = await takeObjects(run, selection, hidden);
    const used = new Set<string>(), files: DraftBytes[] = [], scripts: string[] = [];
    const add = (path: string, bytes: Buffer, extra: Partial<DraftBytes> = {}) => files.push({ path, source: 'game', ...checkBlockFile(path, bytes), ...extra });
    for (const { path, className, source } of selection.scripts) {
      const names = path.split('/').map(fileName), ending = endings[className] ?? '.luau';
      let file = '';
      // Long paths make trouble under Windows, and two scripts may have the same name.
      for (let count = 1; !file || used.has(file.toLowerCase()); count++) file = `${FOLDER}/${[...names.slice(0, -1).slice(-4), names.at(-1)! + (count > 1 ? ` ${count}` : '')].join('/').slice(-140)}${ending}`;
      used.add(file.toLowerCase()); scripts.push(file);
      add(file, Buffer.from(headLine(path, className) + source));
    }
    add(OUTLINE, Buffer.from(`${selection.outline}\n`));
    if (model) add(GAME_MODEL, model, { ...(hidden.length && { removed: hidden.length }), closed: undefined });
    return { files, game: { roots: selection.roots, objects: selection.objects, model: model !== null, scripts } };
  } catch (error) { throw error instanceof StudioSelectionError ? new Error(problems[error.problem]) : error; }
}

/** What stays of the game after the person left files out. */
export function savedGame(game: BlockGame | null, paths: ReadonlySet<string>): BlockGame | null {
  if (!game || ![...paths].some(path => path.startsWith(`${FOLDER}/`))) return null;
  return { ...game, model: game.model && paths.has(GAME_MODEL) };
}

const LEFT_OUT = '-- The user left this script out when saving the building block.\n';
const TOOL = 'insert_building_block';

/** One more tool for the agent of a card that got a block with objects. It spares it from writing all of them again. */
export function blockTools(store: StudioStore, { cardId, workspaceId }: StudioRun): OwnStudioTool[] {
  const blocks = cardId ? gameBlocks(store, { cardId, ...(workspaceId && { workspaceId }) }) : [];
  if (!blocks.length) return [];
  const names = blocks.map(({ name }) => name);
  return [{ name: TOOL, description: `Puts the objects of a building block, which the user saved from another game, with their scripts into a new folder in ServerStorage of this game. Nothing runs there. Blocks: ${names.map(name => `“${name}”`).join(', ')}.`,
    inputSchema: { type: 'object', properties: { name: { type: 'string', enum: names } }, required: ['name'] },
    work: async (run, args) => {
      const { id } = blocks.find(({ name }) => name === args.name) ?? {};
      if (!id) throw new Error(`There is no such building block. Blocks: ${names.join(', ')}`);
      const { name, game, list } = buildingBlock(store.db, id), there = new Set(list.map(({ path }) => path));
      const scripts = game!.scripts.map(path => there.has(path) ? blockFile(store.db, id, path).bytes.toString('utf8').replace(/^-- [^\n]*\n/, '') : LEFT_OUT);
      const place = await insertObjects(run, randomUUID(), { name, model: blockFile(store.db, id, GAME_MODEL).bytes, scripts })
        .catch((error: unknown) => { throw new Error(`Studio did not put it in: ${error instanceof Error ? error.message : String(error)} Build the objects again from the files of the block instead.`); });
      return [`The objects of “${name}” now lie in ${place}. In the game they were made in, they stood here:`, ...game!.roots.map(({ path, className }) => `- ${path.split('/').at(-1)} (${className}): ${path}`),
        'Move them to where they belong in this game, adapt them, and delete the empty folder at the end.'].join('\n');
    } }];
}
