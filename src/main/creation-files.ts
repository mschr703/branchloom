import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { creationKinds, fileEnding, type BuiltNeed, type CardCheckOverrides, type CardNeed, type CreationKind } from '../shared/creations';
import { ICON_SIDE } from '../shared/icon-svg';
import { modelParts } from '../shared/block-model';
import { modelGlb } from '../shared/block-model-glb';
import { modelRbxmx } from '../shared/block-model-roblox';
import type { AgentPreset } from '../shared/types';
import { rulePath } from './agent-skills';
import type { StartPictures } from './card-feedback';
import { hasCardModels, type CardModelsWay } from './card-models';
import { cardNeeds } from './card-needs';
import { cardCheckOverrides, checkedKinds } from './creation-checks';
import { CreationDesk } from './creation-desk';
import { OwnFiles } from './creation-own-files';
import { ProjectCopies } from './creation-project-copy';
import { cardCreations, type CardCreation } from './creations';
import { NEED_REPORT, type ReportWay } from './need-report';
import { removeFolder } from './remove-folder';
import type { StartPart } from './start-package';
import type { StudioStore } from './store';

type Store = Pick<StudioStore, 'worktreeBase'>;
type Written = { file: string } & ({ content: string | Buffer } | { from: string });
/** `png` is missing while no picture could be made, `path` while the file lies on another device. */
export type StartPiece = CardCreation & { png?: Buffer | null; path?: string | null; /** Where a person already put it, or another version of it, into the project. */ lies?: readonly { path: string; as: keyof typeof already }[] };
export interface StartMaterial extends StartPictures { /** What this run gets for something that was missing. */ built: BuiltNeed[]; models: CardModelsWay }
export interface CardMaterial { items: readonly StartPiece[]; needs?: readonly CardNeed[]; /** The project makes use of all this, so an agent may add to it. */ used?: boolean; /** It has 3D models. */ spatial?: boolean; /** People make these kinds, or look at them first. */ checks?: readonly CreationKind[]; overrides?: CardCheckOverrides }
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, MONTH = 30 * 24 * 60 * 60 * 1000;
/** Windows keeps these names for devices, with every ending. */
const devices = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;
export const kindWords: Record<CreationKind, string> = { icon: 'icon', picture: 'picture', sound: 'sound', model: '3D model', map: 'map' };
/** What an agent does with a file that is there before it starts. It works on a state of the project that may not have it. */
const already = {
  same: 'that is this file already: use it there and do not add it again',
  changed: 'somebody changed it there by hand: do not overwrite it or add a second one, and say so at the end',
  other: 'that is another version of it: put this one in its place instead of adding a second file, unless this task says otherwise',
};
const listed = (words: readonly string[]) => words.length < 2 ? words.join() : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** A plain name that every system takes. */
export function fileName(name: string, kind: CreationKind = 'icon'): string {
  const plain = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 41).replace(/^-+|-+$/g, '').slice(0, 40);
  return !plain ? kind : devices.test(plain) ? `${plain}-${kind}` : plain;
}

const cardsFolder = ({ worktreeBase }: Store) => join(dirname(resolve(worktreeBase)), 'creations', 'cards');

/** What the agent of this card gets: the files in a folder of their own, what is still missing, and what to do with both. A look at the start writes nothing. */
export function startCreations(store: Store, cardId: string, { items, needs = [], used = false, spatial = false, checks: project = [], overrides = {} }: CardMaterial, kind: AgentPreset['kind'], { look = false, report = null }: { look?: boolean; report?: ReportWay } = {}): StartMaterial {
  const custom = Object.keys(overrides).length > 0, checks = custom ? creationKinds.filter(kind => overrides[kind] ?? project.includes(kind)) : project;
  const models = checks.includes('model') ? 'never' : spatial ? 'always' : 'spoken';
  if (!items.length && !needs.length && !used && !checks.length) return { part: null, args: [], built: [], models };
  if (!UUID.test(cardId)) throw new Error('Diese Karte gibt es nicht.');
  const passed = items.filter(({ waits }) => !waits), here = passed.filter(({ svg, model, path, roblox }) => svg !== undefined || model !== undefined || Boolean(path) || roblox !== undefined), absent = passed.length - here.length;
  const folder = join(cardsFolder(store), cardId), names = new Set<string>(), pieces = here.map(({ id, kind: sort, name, svg, model, png, file, path, roblox, lies = [] }) => {
    const place = needs.find(({ creationId }) => creationId === id)?.place;
    if (roblox) return { name, sort, place, roblox, lies, written: [] };
    const plain = fileName(name, sort);
    let own = plain;
    for (let number = 2; names.has(own); number++) own = `${plain}-${number}`;
    names.add(own);
    const built = model !== undefined && modelParts(model);
    const written: Written[] = built ? [{ file: `${own}.glb`, content: Buffer.from(modelGlb(name, built)) }, { file: `${own}.rbxmx`, content: modelRbxmx(name, built) }] : svg !== undefined ? [{ file: `${own}.svg`, content: svg }, ...(png ? [{ file: `${own}.png`, content: png }] : [])] : [{ file: `${own}.${fileEnding(file!.file)}`, from: path! }];
    return { name, sort, place, lies, written };
  }), built = here.some(({ model }) => model !== undefined), files = pieces.filter(({ written }) => written.length > 0), sounds = pieces.length > files.length;
  if (!look && files.length) {
    const wanted = files.flatMap(({ written }) => written), kept = new Set(wanted.map(({ file }) => file));
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) try { if (!kept.has(name)) rmSync(join(folder, name), { force: true }); } catch { /* Something old that stays there stops no start. The agent goes by the names it reads. */ }
    for (const piece of wanted) {
      const path = join(folder, piece.file);
      // Only a plain file is written over. A folder or a link of an agent in its place goes first.
      if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) removeFolder(path);
      if ('from' in piece) copyFileSync(piece.from, path); else writeFileSync(path, piece.content);
    }
    utimesSync(folder, new Date(), new Date());
  }
  const arrived = new Set(here.map(({ id }) => id)), open = needs.filter(({ creationId }) => !creationId || !arrived.has(creationId)), named = new Set(open.map(({ creationId }) => creationId));
  const missingItems = [...open, ...items.filter(({ id }) => !arrived.has(id) && !named.has(id))];
  const missing = missingItems.map(item => `- ${kindWords[item.kind]} “${item.name}”${'place' in item && item.place ? `, placeholder so far: ${item.place}` : ''}`);
  // An inherited project selection narrows the request just like an explicit card selection.
  const general = !custom && !project.length;
  const mentions = (kind: CreationKind) => general || checks.includes(kind) || missingItems.some(item => item.kind === kind);
  const placeholders = missing.length > 0 || checks.length > 0 || (general && report);
  const introduction = missing.length ? '' : general ? 'If this task needs an icon, picture, sound, 3D model or map that nobody has made yet: ' : 'For the kinds listed above, ';
  const pictures = files.some(({ sort, written }) => sort === 'icon' && written.length > 1);
  // A different version can deliberately keep the same visible name and path.
  // Use the item's own content, also for the preview which writes no files.
  const revisions = here.map(({ id, svg, model, file, roblox }) =>
    [id, file?.sha256 ?? (model !== undefined || svg !== undefined ? createHash('sha256').update(model ?? svg!).digest('hex') : roblox)]);
  const shown = (count: number): StartPart => ({ id: 'creations',
    ...(count && { revision: createHash('sha256').update(JSON.stringify(revisions.slice(0, count))).digest('hex') }), ...(passed.length && { count }), ...(files.length && { folder }), ...(pieces.length > count && { missing: pieces.length - count }), ...(absent && { absent }), shorter: fewer => shown(Math.min(fewer, count)),
    text: [count > 0 && ['The user chose these for this task:',
      ...pieces.slice(0, count).map(({ name, sort, place, roblox, lies, written }) => `- ${kindWords[sort]} “${name}”: ${roblox ? `rbxassetid://${roblox}` : written.map(({ file }) => join(folder, file)).join(' and ')}${place ? `. It takes the place of the placeholder in: ${place}` : ''}${lies.map(({ path, as }) => `. If “${path}” exists in the project, ${already[as]}`).join('')}`),
      pieces.length > count && (sounds ? `(${pieces.length - count} more did not fit here. Say so at the end.)` : `(${pieces.length - count} more are in the same folder.)`),
      files.length > 0 && `Copy the ones you need to where this project keeps such files, and use them as they are. Do not redraw, change or replace them, and do not leave a path to that folder in the project.${pictures ? ` The PNG of an icon has ${ICON_SIDE} × ${ICON_SIDE} pixels and no background.` : ''}`
      + `${built ? ' Both files of a built 3D model or map describe the same parts: the .glb for any engine, one unit is one stud and its front looks along +z, and the .rbxmx with ordinary Roblox parts, which needs no upload and has its front along −z. In a Roblox game take the .rbxmx, or create the same parts from the numbers in it. If an earlier run built a 3D model of the same name, this one takes its place.' : ''}`
      + ' If one cannot be put to use from here, for example because the engine wants an upload first, leave a placeholder and say so at the end.',
      sounds && 'A sound with rbxassetid:// stays at Roblox. Use that ID in the game, for example as the SoundId of a Sound. Do not download it or replace it with another one. If this is not a Roblox game, leave a placeholder and say so at the end.'],
    missing.length > 0 && ['Not there yet, a person takes care of it:', ...missing],
    checks.length > 0 && [`${custom ? 'For this task' : 'In this project'} people make all ${listed(checks.map(kind => `${kindWords[kind]}s`))} themselves and look at each one first. Do not make, generate, download or change any, not even when this task asks for it.`],
    (placeholders || report) && [placeholders && `${introduction}${missing.length ? 'U' : 'u'}se one simple placeholder of your own for each, in one place only and with “placeholder” in its name, so that the real one can take its place later. `
      + (mentions('model') ? 'A 3D model gets a plain block in its final size with the front marked. ' : '')
      + (mentions('map') ? 'For a map, mark the playable area with a plain floor. ' : '')
      + `Do not wait for the real one and do not try hard to make it yourself.${general && !missingItems.some(({ kind }) => kind === 'model') ? ' If the task itself asks you to build a 3D model, build it.' : ''}${missing.length && report && general ? ' Do the same for anything else of this kind that this task needs.' : ''}`, report && NEED_REPORT[report]]]
      .flatMap(part => part ? [part.filter(Boolean).join('\n')] : []).join('\n\n') });
  return { part: shown(pieces.length), args: kind === 'claude' && files.length ? [`--add-dir=${folder}`, `--disallowedTools=Edit(${rulePath(folder)}/**)`] : [],
    built: needs.flatMap(({ id, creationId }) => creationId && arrived.has(creationId) ? [{ needId: id, creationId }] : []), models };
}

/** The same for a card of this device. The pictures of its icons were made when they were hung on it. */
export function startCardCreations(store: Pick<StudioStore, 'db' | 'worktreeBase' | 'project'>, card: { id: string; projectId: string }, kind: AgentPreset['kind'], options: { look?: boolean; report?: ReportWay } = {}): StartMaterial {
  const desk = new CreationDesk(store), files = new OwnFiles(store), scope = { projectId: card.projectId };
  const copies = new ProjectCopies(store).list(scope, store.project(card.projectId).path), series = store.db.prepare('SELECT series_id FROM creation_versions WHERE creation_id = ?').pluck();
  /** A file that is gone says nothing about where the next one belongs. */
  const lies = (id: string): StartPiece['lies'] => copies.flatMap(({ path, creationId, state }) => {
    const own = creationId === id, known = own || series.get(id) !== undefined && series.get(id) === series.get(creationId);
    return known && (state === 'same' || state === 'changed') ? [{ path, as: state === 'same' && !own ? 'other' as const : state }] : [];
  });
  const kinds = store.db.prepare('SELECT kind FROM project_creations WHERE project_id = @id UNION SELECT kind FROM card_needs WHERE project_id = @id').pluck().all({ id: card.projectId }) as string[];
  return startCreations(store, card.id, { used: kinds.length > 0 && Boolean(options.report), spatial: hasCardModels(store, scope, kinds), checks: checkedKinds(store, card.projectId), overrides: cardCheckOverrides(store, card.projectId, card.id), needs: cardNeeds(store, card.id),
    items: cardCreations(store, card.id).map(item => ({ ...item, lies: lies(item.id), ...(item.file ? { path: files.path(scope, item.id, item.file) } : { png: desk.picture(scope, item.id) }) })) }, kind, options);
}

/** Every start writes its folder again, so an old one can go. */
export function sweepCreationFiles(store: Store): void {
  const folder = cardsFolder(store);
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) try { if (Date.now() - statSync(join(folder, name)).mtimeMs > MONTH) removeFolder(join(folder, name)); } catch { /* The next start tries again. */ }
}
