import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { checkedParts, looksSame, MODEL_LENGTH, PARTS_MOST, writeModel } from '../shared/block-model';
import { CREATION_NAME, creationLine, type CreationScope } from '../shared/creations';
import { CreationDesk } from './creation-desk';
import { removeFolder } from './remove-folder';
import { studioPlace, type OwnStudioTool, type StudioRun } from './roblox-studio';
import type { StudioStore } from './store';
import { readStudioModel } from './studio-model-read';

/** What an agent built on a card, as the text of its parts. */
export interface CardModel { name: string; model: string }
/** The folder in the working copy of a run. Every agent may write there, whatever else it may do. */
export const CARD_MODELS = 'BranchloomModels';
/** So many come in from one run. */
export const MODELS_PER_RUN = 12;
const FILE_SIZE = 256 * 1024, IGNORED = '.gitignore', README_FILE = 'README.md';
/** Git ignores everything there. The first line says for which card Branchloom made it. */
const mark = (cardId: string) => `# Branchloom ${cardId}\n*\n`, MARK = /^# Branchloom ([\w-]+)\r?\n\*\s*$/;

/** Whether an agent describes the 3D models it builds: never, when its task speaks of some, or always, because the project has some. */
export type CardModelsWay = 'never' | 'spoken' | 'always';
const SPOKEN = /(?<!\d)3[\s-]?[dд](?![a-zа-я\d])|三维|立体|\.(?:glb|gltf|fbx|obj|stl|blend|rbxmx?)\b|\b(?:glb|gltf|mesh(?:es|part)?|low[\s-]?poly|voxels?)\b/iu;
export const cardModelsNote = (way: CardModelsWay | undefined, words: string): string => way === 'always' || way === 'spoken' && SPOKEN.test(words)
  ? `If you build a 3D model yourself for this task, also describe it in ${CARD_MODELS}/ the way ${CARD_MODELS}/${README_FILE} says, so that the user can look at it and have it improved.` : '';
/** What the project of a 3D game or page has at its top: a library for it, a scene, or the file of an engine. */
const LIBRARY = /"(?:three|babylonjs|playcanvas|aframe|@(?:react-three|babylonjs)\/[\w-]+)"\s*:/, ENGINE = /^(?:project\.godot|default\.project\.json|ProjectSettings)$|\.(?:uproject|blend|rbxlx?|glb|gltf)$/i;
/** There every card may be about a model, also when nobody writes so. */
export function cardModelsWay(way: CardModelsWay | undefined, root: string | undefined): CardModelsWay | undefined {
  if (way !== 'spoken' || root === undefined) return way;
  try { return readdirSync(root).some(name => ENGINE.test(name)) || LIBRARY.test(readFileSync(join(root, 'package.json'), 'utf8')) ? 'always' : way; } catch { return way; }
}
const example = { name: 'Fountain', parts: [{ name: 'basin', shape: 'cylinder', size: [6, 1, 6], at: [0, 0.5, 0], turn: [0, 0, 0], color: '#8a8f98', look: 'plain' }] };
const README = `# 3D models for the user of Branchloom

One file for each 3D model that you build yourself for this task, for example \`fountain.json\`. The user looks at it in Branchloom and can have it improved there. This folder goes away after the run and Git does not see it. Nothing else belongs here, and nothing in the project may use it.

\`\`\`json
${JSON.stringify(example).replaceAll(':', ': ').replaceAll(',', ', ')}
\`\`\`

- \`name\` says what it shows, in the language of the task.
- At most ${MODELS_PER_RUN} files with at most ${PARTS_MOST} parts each. A finer shape becomes a few plain ones.
- y points up and the front looks along +z. One unit is one stud, about 28 cm.
- \`shape\` is \`block\`, \`ball\`, \`cylinder\` (stands along y) or \`wedge\` (full height at its back, −z, and nothing at its front, +z).
- \`size\` is the size before the part is turned, \`at\` its middle. \`turn\` are degrees, applied in the order z, x, y.
- \`look\` is \`plain\`, \`metal\`, \`glass\` or \`glow\`.
- From Roblox turn the whole model around first: x and z of \`at\` change their sign, and the turn around y gets 180 more.
- Write the file again when you change the model later.
- Leave out placeholders and what the user gave you.
`;

const there = (path: string) => lstatSync(path, { throwIfNoEntry: false });
/** The card of a folder that Branchloom made. Anything else with this name belongs to somebody else. */
function madeFor(folder: string): string | null {
  try { return there(folder)?.isDirectory() ? MARK.exec(readFileSync(join(folder, IGNORED), 'utf8'))?.[1] ?? null : null; } catch { return null; }
}
export const mayOpenCardModels = (root: string): boolean => !there(join(root, CARD_MODELS)) || madeFor(join(root, CARD_MODELS)) !== null;
/** Before a run. False when something else is there, or no such place. */
export function openCardModels(root: string, cardId: string): boolean {
  const folder = join(root, CARD_MODELS);
  try {
    if (there(folder)) return false;
    mkdirSync(folder);
    writeFileSync(join(folder, IGNORED), mark(cardId));
    writeFileSync(join(folder, README_FILE), README);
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
export interface TakenModels { cardId: string | null; models: CardModel[]; unusable: string[] }
/** After a run, and before the next one for what is still there. The folder is gone afterwards, unless another program holds it. A run names the card for which it opened the folder. */
export function takeCardModels(root: string, own?: string): TakenModels {
  const folder = join(root, CARD_MODELS), models: CardModel[] = [], unusable: string[] = [], cardId = own ?? madeFor(folder);
  let entries: Dirent[];
  // Whoever put a link there does not lead Branchloom to another place. Models are an extra, so nothing here ends the work of an agent.
  try { if (cardId === null || !there(folder)?.isDirectory()) return { cardId, models, unusable }; entries = readdirSync(folder, { withFileTypes: true }); } catch { return { cardId, models, unusable }; }
  for (const entry of entries.sort((one, other) => one.name < other.name ? -1 : 1)) {
    if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
    const found = read(join(folder, entry.name), entry.name.slice(0, -5).slice(0, CREATION_NAME));
    if ('unusable' in found) unusable.push(found.unusable); else if (models.length < MODELS_PER_RUN) models.push(found); else unusable.push(found.name);
  }
  try { removeFolder(folder); } catch { /* Another program holds something there. Git does not see it, and the next run goes on with it. */ }
  return { cardId, models, unusable };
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

/** The start of a run on this device. What an earlier one left there, because Branchloom was closed, still goes to its own card. */
export function beginCardModels(store: Pick<StudioStore, 'db' | 'worktreeBase'>, scope: CreationScope, root: string, cardId: string): boolean {
  try {
    const before = takeCardModels(root);
    if (before.cardId) leaveCardModels(store, scope, before.cardId, before.models);
  } catch { /* An extra. The run begins either way. */ }
  return openCardModels(root, cardId);
}
/** What a run left comes into Create. The line is for its history, and `fresh` says whether there is something new to look at. */
export function keepCardModels(store: Pick<StudioStore, 'db' | 'worktreeBase'>, scope: CreationScope, cardId: string, { models, unusable }: Omit<TakenModels, 'cardId'>): { fresh: boolean; line: string } {
  const listed = (words: readonly string[]) => words.join(', ');
  try {
    const names = leaveCardModels(store, scope, cardId, models);
    return { fresh: names.length > 0, line: names.length ? `3D-Modelle in „Erstellen“: ${listed(names)}.${unusable.length ? ` Nicht lesbar: ${listed(unusable)}.` : ''}` : unusable.length ? `3D-Modelle, die nicht lesbar waren: ${listed(unusable)}.` : '' };
  } catch { return { fresh: false, line: '' }; }
}

/** A project that has 3D models gets more of them. `kinds` are those of what it keeps and of what its cards miss. */
export const hasCardModels = (store: Pick<StudioStore, 'db' | 'worktreeBase'>, scope: CreationScope, kinds: readonly string[]): boolean =>
  kinds.some(kind => kind === 'model' || kind === 'map') || studioPlace(store.db, scope.projectId) !== null || new CreationDesk(store).hasModels(scope);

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
