import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkedParts, looksSame, MODEL_LENGTH, PARTS_MOST, writeModel } from '../shared/block-model';
import { CREATION_NAME, creationLine, type CreationScope } from '../shared/creations';
import { CreationDesk } from './creation-desk';
import { removeFolder } from './remove-folder';
import type { OwnStudioTool, StudioRun } from './roblox-studio';
import type { StudioStore } from './store';
import { readStudioModel } from './studio-model-read';

/** What an agent built on a card, as the text of its parts. */
export interface CardModel { name: string; model: string }
/** The folder in the working copy of a run. Every agent may write there, whatever else it may do. */
export const CARD_MODELS = 'BranchloomModels';
/** So many come in from one run. */
export const MODELS_PER_RUN = 12;
const FILE_SIZE = 256 * 1024, IGNORED = '.gitignore', EVERYTHING = '*\n';
const example = { name: 'Fountain', parts: [{ name: 'basin', shape: 'cylinder', size: [6, 1, 6], at: [0, 0.5, 0], turn: [0, 0, 0], color: '#8a8f98', look: 'plain' }] };
const README = `# 3D models for the user of Branchloom

One file for each 3D model that you build yourself for this task, for example \`fountain.json\`. The user looks at it in Branchloom and can have it improved there. This folder goes away after the run and Git does not see it. Nothing else belongs here, and nothing in the project may use it.

\`\`\`json
${JSON.stringify(example).replaceAll(':', ': ').replaceAll(',', ', ')}
\`\`\`

- \`name\` says what it shows, in the language of the task.
- At most ${PARTS_MOST} parts. A finer shape becomes a few plain ones.
- y points up and the front looks along +z. One unit is one stud, about 28 cm.
- \`shape\` is \`block\`, \`ball\`, \`cylinder\` (stands along y) or \`wedge\` (full height at its back, −z, and nothing at its front, +z).
- \`size\` is the size before the part is turned, \`at\` its middle. \`turn\` are degrees, applied in the order z, x, y.
- \`look\` is \`plain\`, \`metal\`, \`glass\` or \`glow\`.
- Write the file again when you change the model later.
- Leave out placeholders and what the user gave you.
`;

const isFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
/** Before a run. False when there is no such place, or when the folder belongs to somebody else. */
export function openCardModels(root: string): boolean {
  const folder = join(root, CARD_MODELS), mark = join(folder, IGNORED);
  try {
    if (existsSync(folder) || lstatSync(folder, { throwIfNoEntry: false })) { if (!isFolder(folder) || readFileSync(mark, 'utf8') !== EVERYTHING) return false; } else mkdirSync(folder);
    writeFileSync(mark, EVERYTHING);
    writeFileSync(join(folder, 'README.md'), README);
    return true;
  } catch { return false; }
}

function read(path: string, plain: string): CardModel | { unusable: string } {
  let name = plain;
  try {
    if (lstatSync(path).size > FILE_SIZE) return { unusable: name };
    const found = JSON.parse(readFileSync(path, 'utf8')) as { name?: unknown; parts?: unknown };
    if (typeof found.name === 'string' && found.name.trim()) name = creationLine(found.name.trim().slice(0, CREATION_NAME), CREATION_NAME);
    const parts = Array.isArray(found.parts) ? found.parts.map((part: unknown, at) => ({ name: `part ${at + 1}`, turn: [0, 0, 0], look: 'plain', ...part as object })) : [];
    const model = writeModel(checkedParts(parts, PARTS_MOST));
    return model.length > MODEL_LENGTH ? { unusable: name } : { name, model };
  } catch { return { unusable: name }; }
}
/** After a run for which it was opened. The folder is gone afterwards, whatever the agent left there. */
export function takeCardModels(root: string): { models: CardModel[]; unusable: string[] } {
  const folder = join(root, CARD_MODELS), models: CardModel[] = [], unusable: string[] = [];
  // Whoever put a link there does not lead Branchloom to another place.
  if (!isFolder(folder)) return { models, unusable };
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((one, other) => one.name < other.name ? -1 : 1)) {
    if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
    const found = read(join(folder, entry.name), entry.name.slice(0, -5).slice(0, CREATION_NAME));
    if ('unusable' in found) unusable.push(found.unusable); else if (models.length < MODELS_PER_RUN) models.push(found); else unusable.push(found.name);
  }
  try { removeFolder(folder); } catch { /* Another program holds something there. Git does not see it, and the next run goes on with it. */ }
  return { models, unusable };
}

/** Puts them where the person looks at suggestions. What is new there comes back by its name. */
export function leaveCardModels(store: Pick<StudioStore, 'db' | 'worktreeBase'>, scope: CreationScope, cardId: string, models: readonly CardModel[]): string[] {
  const desk = new CreationDesk(store), at = new Date().toISOString();
  return models.flatMap(({ name, model }) => {
    const here = desk.rounds(scope).filter(round => round.cardId === cardId);
    // Also when somebody had it changed meanwhile and the agent put that version in.
    if (here.some(({ icons }) => icons.some(icon => icon.model !== undefined && looksSame(icon.model, model)))) return [];
    const first = here.find(({ wish }) => wish === name);
    desk.add(scope, { id: randomUUID(), ...(first && { of: first.of ?? first.id }), cardId, since: at, at, wish: name, icons: [{ id: randomUUID(), name, model }] });
    return [name];
  });
}

/** One more tool for the agent of a card that works in Roblox Studio. There a model lies in no file. */
export function modelTools(store: Pick<StudioStore, 'db' | 'worktreeBase'>, { projectId, cardId, workspaceId, memberId }: StudioRun, changed: () => void): OwnStudioTool[] {
  if (!cardId || workspaceId && !memberId) return [];
  const scope: CreationScope = { projectId, ...(workspaceId && { team: { workspaceId, expectedMemberId: memberId! } }) };
  return [{ name: 'share_model', reads: true, description: 'Lets the user look at a 3D model that you built in this game out of parts, and have it improved. Call it once for each finished model, and again after you changed one. It only reads. Not for placeholders and for what the user gave you.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Where the model stands, for example Workspace/Market/Fountain.' } }, required: ['path'] },
    work: async (run, { path }) => {
      const found = await readStudioModel(run, path), [fresh] = leaveCardModels(store, scope, cardId, [found]);
      if (!fresh) return `The user already has “${found.name}” the way it is.`;
      changed();
      return `The user can look at “${found.name}” in Branchloom now.`;
    } }];
}
