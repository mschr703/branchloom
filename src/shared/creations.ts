import { blockModel } from './block-model';
import { readIcon } from './icon-svg';
import type { StyleScope } from './project-style';
import { isRobloxSound } from './roblox-sound';
import type { AdvisoryUsage } from './usage';

/** Maps are game worlds built from parts. Only models can also come from a 3D file. */
export const creationKinds = ['icon', 'picture', 'sound', 'model', 'map'] as const;
export type CreationKind = typeof creationKinds[number];
export type FileKind = Exclude<CreationKind, 'icon' | 'map'>;
/** What such a file may end with. Programs and archives are not among them. */
export const creationEndings: Record<FileKind, readonly string[]> = {
  picture: ['png', 'jpg', 'jpeg', 'webp'], sound: ['mp3', 'ogg', 'wav', 'flac'], model: ['glb', 'fbx', 'obj', 'rbxm', 'rbxmx', 'blend'],
};
export const CREATION_FILE_SIZE = 25 * 1024 * 1024;
export const CREATION_FILE_NAME = 120;
export const CREATION_WORDS = 200;
export const CREATION_NAME = 40;
/** How many a project keeps, how many of them hang on cards, and how many one answer carries over the network. */
export const CREATIONS_MOST = 200;
export const CREATION_LINKS = 500;
export const CREATIONS_AT_ONCE = 6;
/** Earlier suggestions that stay on this device. */
export const CREATION_ROUNDS = 20;
/** So many orders can be on their way, all projects of this device together. Each of them has an agent of its own. */
export const CREATIONS_UNDERWAY = 4;
export const ICONS_WANTED = 4;
/** A picture uses up far more of a plan than a drawing does. So there are few of them, and one for a change. */
export const PICTURES_WANTED = 2;
/** Rough versions of a model to choose from. */
export const MODELS_WANTED = 3;
/** What can be missing on one card and in a project, and how many placeholders one run may name. */
export const NEEDS_CARD = 20;
export const NEEDS_MOST = 200;
export const NEEDS_FOUND = 12;
export const NEED_NAME = 60;
export const NEED_PLACE = 200;
/** What should be different about something that was given back. */
export const CREATION_BACK = 300;

export type CreationScope = StyleScope;
/** `id` is the name it keeps when the person puts it into the collection. */
export interface Drawing { id: string; name: string; svg: string; file?: undefined; model?: undefined; map?: undefined }
/** A picture that an agent made. Its file lies on this device. */
export interface Painting { id: string; name: string; file: CreationFile; svg?: undefined; model?: undefined; map?: undefined }
/** A model or map that an agent built, as the text of its parts. */
export interface Built { id: string; name: string; model: string; map?: true; svg?: undefined; file?: undefined }
export type Suggestion = Drawing | Painting | Built;
/** What an agent can make from a few words. */
export type MadeKind = Exclude<CreationKind, 'sound'>;
export const madeKind = ({ svg, model, map }: Suggestion): MadeKind => svg !== undefined ? 'icon' : model === undefined ? 'picture' : map === true ? 'map' : 'model';
/** What an agent is asked for. It stays on the device of the person who asked. */
export interface CreationOrder {
  /** Its round has the same one, once the answer is there. */
  id: string;
  kind: MadeKind;
  /** What was asked for at first. */
  wish: string;
  /** What should be different about `basis`. */
  change?: string;
  basis?: string;
  finer?: true;
  /** The round that this piece of work began with. Missing in the first one. */
  of?: string;
  /** What is missing on a card, when it is made for that. */
  needId?: string;
  since: string;
  /** Measured here: the middle of the last ones of this sort, or only the latest while there are fewer than three. */
  usual?: { seconds: number; runs: number };
}
/** One answer of the agent. It stays on the device of the person who asked. */
export interface CreationRound {
  id: string;
  /** The round that this piece of work began with. Missing in the first one. */
  of?: string;
  /** What is missing on a card, when it was made for that. */
  needId?: string;
  /** The card on which an agent built it. Nobody asked for the first one here. */
  cardId?: string;
  /** When somebody asked for it and when it was there. Older rounds do not know. */
  since?: string;
  at?: string;
  /** What was asked for at first. */
  wish: string;
  /** What should be different from the picture this round began with. */
  change?: string;
  /** Somebody gave this one back, and the round grew out of it. In the collection it takes its place. */
  instead?: string;
  /** The saved version this suggestion would follow. Never a prompt or a card id. */
  versionOf?: string;
  icons: Suggestion[];
  usage?: AdvisoryUsage;
}
/** A file stays on the device where somebody added it. Everybody else only learns what it is. */
export interface CreationFile { file: string; size: number; sha256: string }
/** Something the project keeps. */
export interface Creation {
  id: string;
  version?: { seriesId: string; number: number };
  /** Changes only on filing or moving this item, including a move back to the root. */
  locationRevision?: number;
  kind: CreationKind;
  name: string;
  /** The drawing of an icon. Missing while the team server could not send it. */
  svg?: string;
  file?: CreationFile;
  /** The number of a sound that stays at Roblox, instead of a file. */
  roblox?: string;
  /** A model or map that an agent built from parts. */
  built?: true;
  /** The text of its parts. Missing while the team server could not send it. */
  model?: string;
  /** The file lies on this device. */
  here?: true;
  /** Somebody still has to say that it fits. Until then no agent gets it. */
  waits?: true;
  /** Somebody looked and said "not yet", with these words or without any. It still waits. */
  notYet?: string;
  /** Cards whose agents get it. */
  cards: string[];
  /** Who put it there, in a team. */
  by?: string;
  /** This person may rename and remove it. */
  mine: boolean;
}
/** Something a card needs and does not have yet. Once it is there it stays until a run has put it in. */
export interface CardNeed {
  id: string;
  cardId: string;
  kind: CreationKind;
  name: string;
  /** The agent waits for it. Otherwise it goes on with a placeholder. */
  wait: boolean;
  /** An agent named it at the end of its run. */
  reported?: true;
  /** Where the placeholder of an agent is. */
  place?: string;
  /** What takes its place. */
  creationId?: string;
  /** Who said so, in a team. */
  by?: string;
}
/** What people look at first. Agents on cards leave these kinds to them. */
export interface CreationChecks {
  kinds: CreationKind[];
  /** This person can say that something fits. */
  may: boolean;
  /** Who else in the team brings things in, and who of them may say it as well. Only the owner sees and changes all this. */
  people?: { id: string; name: string; on: boolean }[];
}
export interface FoundNeed { kind: CreationKind; name: string; place?: string }
/** What the agent of a run got, as it was at the start. */
export interface BuiltNeed { needId: string; creationId: string }
/** A missing list means an earlier server. Top-level folders have a null parent. */
export interface CreationFolder { id: string; name: string; parentId: string | null; mine: boolean; creationIds: string[] }
export const CREATION_FOLDERS = 80;
export const FOLDER_LEVELS = 8;
export type FolderChange =
  | { action: 'addCreationFolder'; folderId: string; parentId: string | null; name: string }
  | { action: 'renameCreationFolder'; folderId: string; previous: string; name: string }
  | { action: 'removeCreationFolder'; folderId: string; previous: string }
  | { action: 'moveCreation'; creationId: string; from: string | null; folderId: string | null; expectedRevision: number };
export const folderActions = ['addCreationFolder', 'renameCreationFolder', 'removeCreationFolder', 'moveCreation'] as const;
export const isFolderChange = (call: { action: string }): call is FolderChange => (folderActions as readonly string[]).includes(call.action);
export const FOLDER_CHANGED = 'Die Sammlung hat sich geändert. Prüfe den Ordner noch einmal.';
export const CREATION_DENIED = 'Dafür fehlt dir das Recht in diesem Projekt.';
export const VERSION_CHANGED = 'Der Entwurf hat sich geändert. Öffne die aktuelle Fassung.';
export const VERSION_SAME = 'Diese Datei ist schon die neueste Fassung.';
export const VERSION_UNSUPPORTED = 'Für Fassungen muss der Teamserver aktualisiert werden.';
export const FOLDER_TAKEN = 'Diesen Ordnernamen gibt es hier schon.';
export const FOLDER_FULL = 'Hier kannst du keinen weiteren Ordner anlegen.';
export const COPY_NO_FOLDER = 'Wähle zuerst den Ordner, in dem dein Projekt liegt.';
/** A path inside of the project folder. Short enough for every system. */
export const COPY_PATH = 200;
/** What lies at the place of a copy right now: exactly what was put there, something else, or nothing. With `away` the project folder itself is out of reach. */
export type CopyState = 'same' | 'changed' | 'gone' | 'away';
/** A version that somebody put into the project folder of this device. The note about it never leaves the device. */
export interface ProjectCopy {
  /** From the project folder on, with forward slashes. */
  path: string;
  creationId: string;
  format: CreationFormat;
  /** Which version it was. Missing when there was only one at that time. */
  number?: number;
  at: string;
  state: CopyState;
  /** Back to what was there before anything came from here: nothing, or a file of the person. */
  undo?: 'remove' | 'restore';
  /** A file of the person is still kept for it, also when there is no way back right now. It goes with this note. */
  keeps?: true;
}
/** What would happen in the project folder. Nothing is written until the person agrees to exactly this. */
export interface CopyPlan {
  creationId: string;
  format: CreationFormat;
  path: string;
  /** Stands for everything that this plan says and for what lies there now. */
  token: string;
  /** Nothing lies there, another version of the same thing that nobody has touched, exactly this version, or anything else. */
  step: 'new' | 'update' | 'same' | 'replace';
  /** What lies there came from here. Somebody may have changed it since. */
  was?: { creationId: string; number?: number; edited?: true };
  there?: { size: number; at: string; /** Only for a picture, so that both can be compared. */ type?: string; bytes?: Uint8Array };
  size: number;
  /** This folder is made for it. */
  folder?: string;
  /** The branch that can get this one file as a commit, or why it cannot. Missing without Git and in a team. */
  git?: { branch: string; /** The last commit has it exactly like this. */ saved?: true; /** So many cards were checked against the state before it and have to be checked again. */ ready?: number } | { stop: 'busy' | 'no-branch' | 'ignored' | 'staged' };
  /** Why this place was suggested. Missing when the person chose it. */
  from?: 'copy' | 'card' | 'alike' | 'free';
  /** The card that names the place. */
  cardId?: string;
}
export interface CreationsView {
  /** Local game selection and extension grant, never a shared project setting. */
  robloxSounds?: true;
  projectId: string;
  /** Whether this person can put something into the collection and hang it on cards. */
  may: boolean;
  paused: boolean;
  /** The team server does not know a collection yet. */
  unsupported?: true;
  collection: Creation[];
  /** Earlier versions for preview and export only. Missing on older hosts. */
  past?: Creation[];
  folders?: CreationFolder[];
  needs: CardNeed[];
  /** Missing while the team server does not know it. */
  checks?: CreationChecks;
  /** The latest round comes last. */
  rounds: CreationRound[];
  /** What is on its way, the latest order last. Missing while there is nothing. */
  asking?: CreationOrder[];
  /** What nothing came of. It stays until somebody tries once more or puts it away, or until the app has closed. */
  failed?: (CreationOrder & { failure: string })[];
  /** What came from here into the project folder of this device. */
  copies?: ProjectCopy[];
  /** The team server did not answer, so only `copies` is known here. */
  alone?: true;
  /** Only in the answer to `undoCopy`: the last commit still has the version that came from here. */
  stays?: true;
  /** Only in the answer to a question about it, with the folders to choose from. */
  plan?: CopyPlan;
  places?: string[];
}
type Kept<A extends 'keepCreation' | 'keepCreationInFolder' | 'keepCreationVersion' = 'keepCreation'> = { action: A; creationId: string; name: string; folderId?: string; versionOf?: string; /** The version that somebody gave back and that this one replaces, on its cards as well. */ instead?: string }
  & ({ kind: 'icon'; svg: string } | { kind: FileKind; file: CreationFile } | { kind: 'model' | 'map'; model: string } | { kind: 'sound'; roblox: string });
export type CreationChange =
  | Kept
  | { action: 'renameCreation'; creationId: string; name: string }
  | { action: 'removeCreation'; creationId: string }
  /** With `needId` it is what that card was waiting for. */
  | { action: 'hangCreation'; creationId: string; cardId: string; on: boolean; needId?: string };
export type NeedChange =
  | { action: 'addNeed'; needId: string; cardId: string; kind: CreationKind; name: string; wait: boolean }
  | { action: 'changeNeed'; needId: string; wait: boolean }
  | { action: 'removeNeed'; needId: string }
  /** After a run: the placeholders it left, and what it has put in. */
  | { action: 'reportNeeds'; cardId: string; found: FoundNeed[]; built: BuiltNeed[] };
/** A missing override follows the current project rule. It only changes the agent's instructions. */
export type CardCheckOverrides = Partial<Record<CreationKind, boolean>>;
type CardCheckChange = { action: 'setCardCheck'; kind: CreationKind; on: boolean | null };
export type CheckChange =
  | (CardCheckChange & { cardId: string })
  /** Only the owner. `people` are the members who may say that something fits. */
  | { action: 'setChecks'; kinds: CreationKind[]; people: string[] }
  | { action: 'passCreation'; creationId: string }
  /** It does not fit yet. `say` tells what should be different. */
  | { action: 'returnCreation'; creationId: string; say?: string };
export type CreationCall = CreationScope & (
  | { action: 'read' }
  /** With a basis, a suggestion or something from the collection, the words say what should be different about it. */
  | { action: 'draw'; kind?: MadeKind; words: string; basis?: string; /** A rough model is worked out. */ finer?: true; /** How the model looks right now, as a PNG. */ look?: Uint8Array; /** The failed order that this one tries once more. */ again?: string; /** What is missing on a card and will be met by this. Changes keep it without saying so. */ needId?: string; language: string }
  /** Ends an order that is on its way, or puts a failed one away. */
  | { action: 'cancel'; orderId: string }
  | { action: 'forget'; roundId: string }
  | { action: 'keep'; creationId: string; folderId?: string }
  | FolderChange
  /** Both open a page of Roblox in the browser. */
  | { action: 'searchSounds'; words: string }
  | { action: 'openSound'; creationId: string }
  /** With a card it hangs there right away, with a need it is what was missing. */
  | { action: 'addSound'; link: string; name?: string; cardId?: string; needId?: string; folderId?: string }
  | Exclude<CreationChange, { action: 'keepCreation' }>
  | Exclude<CheckChange, { action: 'setCardCheck' }>
  | CopyCall);
/** All of these are about the project folder of this device. */
export type CopyCall =
  /** What came from here, without asking the team server for anything. */
  | { action: 'listCopies' }
  /** Only looks. Without a path it suggests one. With `anyFormat` nobody chose the format yet, so the placeholder of a card may decide it. */
  | { action: 'planCopy'; creationId: string; format: CreationFormat; anyFormat?: true; path?: string }
  /** The person agreed to this plan. `replace` gives up what lies there and did not come from here like that. */
  | { action: 'putCopy'; creationId: string; format: CreationFormat; path: string; token: string; confirmed: true; replace?: true; commit?: true }
  /** Brings back what was there before anything came from here. */
  | { action: 'undoCopy'; path: string }
  /** Somebody changed the copy. This makes it the next version of what it came from. */
  | { action: 'takeCopy'; path: string }
  /** Only the note goes. The file stays as it is. */
  | { action: 'forgetCopy'; path: string };
export type CardMaterialChange = { action: 'hangCreation'; creationId: string; on: boolean; needId?: string } | { action: 'addNeed'; kind: CreationKind; name: string; wait: boolean }
  | Extract<NeedChange, { action: 'changeNeed' | 'removeNeed' }> | Extract<CheckChange, { action: 'passCreation' }> | CardCheckChange;
export type CardCreationsCall = CreationScope & { cardId: string; change?: CardMaterialChange };
export interface CardCreations {
  robloxSounds?: true;
  /** Whether this person may change what the agent of this card gets. */
  may: boolean;
  /** Whether this person can say that something fits. */
  passes?: true;
  /** Only the owner can change which kinds the agent leaves to people on this card. */
  cardChecks?: { project: CreationKind[]; overrides: CardCheckOverrides; editable: boolean };
  /** The team server cannot do this yet. */
  unsupported?: true;
  items: Omit<Creation, 'cards' | 'mine'>[];
  needs: CardNeed[];
  /** What agents built on this card, from this device only. The newest of each, and only as long as no version of it hangs here. */
  built?: Suggestion[];
  /** What was just added, so that the next step can go on with it. */
  needId?: string;
}
export type CreationFormat = 'png' | 'svg' | 'file' | 'glb' | 'rbxmx';
export type CreationStudioCall = CreationScope & { creationId: string; expectedModel: string };

export type MountRequest = CreationStudioCall & (
  { action: 'inspect'; limitHeight?: number; live?: true } |
  { action: 'bind' | 'confirm'; token: string; confirmed: true } |
  { action: 'cancel' | 'verify'; token: string });
export interface MountPlan {
  status: 'preview';
  token: string;
  place: string;
  name: string;
  nameOnly?: boolean;
  live?: { gameId: string; placeId: string; bind: boolean };
  area?: { size: number[]; exclusions: string[] };
  source: 'Attachment' | 'BasePart';
  at: number[];
  parts: number;
  expires: number;
}
export type MountResult = MountPlan | { status: 'unavailable' | 'changed' | 'selection' | 'cancelled'
  | 'owner' | 'conflict' | 'blocked' | 'occupied' | 'live-present' | 'live-unknown' | 'live-target' | 'bind-unknown'
  | 'outside' | 'protected' | 'busy' | 'read-error' | 'moved' | 'uncertain' | 'edited' | 'present' | 'absent' };
export type StudioPreviewResult = 'started' | 'missing' | 'unavailable' | 'changed' | 'failed';
export type CreationFileCall = CreationScope & ({ creationId: string; format: CreationFormat } | { /** Its place in the project: the file of the person that gave way there to something from here. */ original: string });
/** The person chooses a file. With a card it hangs there right away, with a need it is what was missing. `creationId` puts the same file on this device as well, `versionOf` makes it the next version. */
export type AddCreationFileCall = CreationScope & { kind?: CreationKind; name?: string; cardId?: string; needId?: string; creationId?: string; folderId?: string; versionOf?: string };

/** The drawing of an icon or the parts of a model or map. */
export type Drawn = { id: string; svg: string; model?: undefined } | { id: string; model: string; svg?: undefined };
/** What a team server says about the collection of a project. */
export interface SharedCreations {
  may: boolean;
  canPlace?: boolean;
  items: Creation[];
  past?: Creation[];
  folders?: CreationFolder[];
  /** The drawings, models and maps that were asked for by name. */
  pictures: Drawn[];
  /** Both unknown to an older server. */
  needs?: CardNeed[];
  checks?: CreationChecks;
  /** Only returned for the requested card by servers that understand the setting. */
  cardChecks?: { cardId: string; overrides: CardCheckOverrides; editable: boolean };
}
export type TeamCreationsRequest = { projectId: string; workspaceId: string; expectedMemberId: string; checksFor?: string } & (CreationChange | (Kept<'keepCreationInFolder'> & { folderId: string }) | (Kept<'keepCreationVersion'> & { versionOf: string }) | FolderChange | NeedChange | CheckChange | { action: 'creations'; pictures: string[]; checkPlacement?: true });
export const needActions = ['addNeed', 'changeNeed', 'removeNeed', 'reportNeeds'] as const;
export const checkActions = ['setChecks', 'setCardCheck', 'passCreation', 'returnCreation'] as const;
export const creationActions = ['creations', 'keepCreation', 'keepCreationInFolder', 'keepCreationVersion', 'renameCreation', 'removeCreation', 'hangCreation', ...folderActions, ...needActions, ...checkActions] as const;

export const CREATION_GONE = 'Das gibt es in der Sammlung nicht mehr.';
export const CREATION_CARD_GONE = 'Diese Karte gibt es nicht mehr.';
export const CREATIONS_FULL = `Mehr als ${CREATIONS_MOST} Stück passen nicht in die Sammlung. Entferne zuerst etwas.`;
export const CREATION_LINKS_FULL = 'An den Karten hängt schon sehr viel. Nimm zuerst etwas ab.';
export const NEED_GONE = 'Das fehlt an der Karte nicht mehr.';
export const NEEDS_FULL = `Mehr als ${NEEDS_CARD} Sachen können an einer Karte nicht fehlen. Entferne zuerst etwas.`;
export const NEED_OTHER = 'Das passt nicht zu dem, was hier fehlt.';
export const CREATION_PASSED = 'Dazu hat schon jemand „Passt“ gesagt.';
export const BACK_SECRET = 'Zugangsdaten aus dem Text entfernen.';
/** Refusals that a team server may give in these very words. */
export const creationAnswers: readonly unknown[] = [CREATION_GONE, CREATION_CARD_GONE, CREATIONS_FULL, CREATION_LINKS_FULL, NEED_GONE, NEEDS_FULL, NEED_OTHER, CREATION_PASSED, BACK_SECRET, FOLDER_CHANGED, FOLDER_FULL, FOLDER_TAKEN, VERSION_CHANGED];
/** Why no agent starts on a card that waits for something. */
export const needsMissing = (names: readonly string[]) => `Es fehlt noch: ${names.map(name => `„${name}“`).join(', ')}. Gib es der Karte unter „Material“ oder lass den Agenten dort mit einem Platzhalter anfangen.`;
/** An icon can also come as a picture that somebody made. */
export const fitsNeed = (need: CreationKind, kind: CreationKind) => need === kind || need === 'icon' && kind === 'picture' || need === 'picture' && kind === 'icon';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isCreationId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
/** Also what an app says that is too old for the collection of a team server. */
export const COLLECTION_WRONG = 'Ungültige Sammlung.';
const wrong = () => new Error(COLLECTION_WRONG);

/** One line, so that nothing in it can look like a part of a task. */
export function creationLine(value: unknown, most: number): string {
  if (typeof value !== 'string') throw wrong();
  const text = value.replace(/[\s\0-\x1f\x7f]+/gu, ' ').trim();
  if (!text || text.length > most) throw wrong();
  return text;
}

/** Nobody has to say what should be different. */
export const backWords = (value: unknown): string => typeof value === 'string' && !value.trim() ? '' : creationLine(value, CREATION_BACK);

export const isCreationKind = (value: unknown): value is CreationKind => (creationKinds as readonly unknown[]).includes(value);
export const fileEnding = (file: string) => file.slice(file.lastIndexOf('.') + 1).toLowerCase();
/** What kind of file this is, going by its name. */
export const kindOfFile = (file: string): FileKind | undefined => (Object.keys(creationEndings) as FileKind[]).find(kind => file.includes('.') && creationEndings[kind].includes(fileEnding(file)));
/** The files that this device can make of something in the collection. */
export const creationFormats = ({ svg, model, file, here }: Pick<Creation, 'svg' | 'model' | 'file' | 'here'>): readonly CreationFormat[] =>
  svg !== undefined ? ['png', 'svg'] : model !== undefined ? ['glb', 'rbxmx'] : file && here ? ['file'] : [];
/** What a file has to end with so that it can be the next version. Sounds have none, and a map always comes from its parts. */
export const nextEndings = (kind: CreationKind): readonly string[] => kind === 'icon' ? ['svg'] : kind === 'picture' || kind === 'model' ? creationEndings[kind] : [];
/** All versions of the same thing, the newest first. Without any other it is only this one. */
export const seriesOf = ({ id, version }: Creation, items: readonly Creation[]): Creation[] =>
  items.filter(item => item.id === id || version !== undefined && item.version?.seriesId === version.seriesId).sort((a, b) => (b.version?.number ?? 0) - (a.version?.number ?? 0));
/** What the collection shows for this version by now: itself, a newer one, or nothing any more. */
export function currentVersion(id: string, { collection, past = [] }: Pick<CreationsView, 'collection' | 'past'>): Creation | undefined {
  const source = collection.find(item => item.id === id) ?? past.find(item => item.id === id);
  return source && seriesOf(source, collection)[0];
}
/** Whether this person can put a new version in its place. While somebody still has to look at it, nothing comes after it. */
export const canFollow = ({ mine, waits, notYet }: Creation): boolean => mine && (!waits || notYet !== undefined);

export function checkedFile(value: unknown, kind: FileKind): CreationFile {
  const { file, size, sha256 } = (value ?? {}) as Partial<CreationFile>;
  if (creationLine(file, CREATION_FILE_NAME) !== file || /[\\/:*?"<>|]/.test(file) || kindOfFile(file) !== kind || !Number.isInteger(size) || size! < 1 || size! > CREATION_FILE_SIZE
    || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw wrong();
  return { file, size: size!, sha256 };
}

/** What the list says about something that is no drawing. */
export function checkedSource({ kind, file, roblox, built }: { kind: FileKind | 'map'; file?: unknown; roblox?: unknown; built?: unknown }): Pick<Creation, 'file' | 'roblox' | 'built'> {
  if (built === true && (kind === 'model' || kind === 'map') && file === undefined && roblox === undefined) return { built };
  if (kind === 'map' || built !== undefined) throw wrong();
  if (roblox === undefined) return { file: checkedFile(file, kind) };
  if (kind !== 'sound' || !isRobloxSound(roblox)) throw wrong();
  return { roblox };
}

function checkedNeed(value: unknown): CardNeed {
  const need = (value ?? {}) as Partial<CardNeed>;
  if (!isCreationId(need.id) || !isCreationId(need.cardId) || !isCreationKind(need.kind) || typeof need.wait !== 'boolean' || need.creationId !== undefined && !isCreationId(need.creationId)
    || need.by !== undefined && (typeof need.by !== 'string' || need.by.length > 200)) throw wrong();
  return { id: need.id, cardId: need.cardId, kind: need.kind, name: creationLine(need.name, NEED_NAME), wait: need.wait, ...(need.reported === true && { reported: true as const }),
    ...(need.place !== undefined && { place: creationLine(need.place, NEED_PLACE) }), ...(need.creationId && { creationId: need.creationId }), ...(need.by && { by: need.by }) };
}

function checkedChecks(value: unknown): CreationChecks {
  const { kinds, may, people } = (value ?? {}) as Partial<CreationChecks>;
  if (!Array.isArray(kinds) || kinds.length > creationKinds.length || !kinds.every(isCreationKind) || typeof may !== 'boolean' || people !== undefined && (!Array.isArray(people) || people.length > 500)) throw wrong();
  return { kinds, may, ...(people && { people: people.map(person => {
    if (typeof person?.id !== 'string' || person.id.length > 100 || typeof person.name !== 'string' || person.name.length > 200 || typeof person.on !== 'boolean') throw wrong();
    return { id: person.id, name: person.name, on: person.on };
  }) }) };
}

function checkedCardChecks(value: unknown): NonNullable<SharedCreations['cardChecks']> {
  const { cardId, overrides, editable } = (value ?? {}) as Partial<NonNullable<SharedCreations['cardChecks']>>;
  if (!isCreationId(cardId) || typeof editable !== 'boolean' || !overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw wrong();
  const result: CardCheckOverrides = {};
  for (const [kind, on] of Object.entries(overrides)) {
    if (!isCreationKind(kind) || typeof on !== 'boolean') throw wrong();
    result[kind] = on;
  }
  return { cardId, overrides: result, editable };
}

/** A nested view must be complete, acyclic, and assign each creation at most once. */
function checkedFolders(value: unknown, items: Creation[]): CreationFolder[] {
  if (!Array.isArray(value) || value.length > CREATION_FOLDERS) throw wrong();
  const ids = new Set(items.map(item => item?.id)), parents = new Map<string, string | null>();
  if (ids.size !== items.length) throw wrong();
  const folders = value.map((folder: CreationFolder) => {
    const { id, name, parentId, mine, creationIds } = folder ?? {};
    if (!isCreationId(id) || parents.has(id) || typeof mine !== 'boolean' || parentId !== null && !isCreationId(parentId)
      || !Array.isArray(creationIds) || creationIds.length > items.length || !creationIds.every(key => isCreationId(key) && ids.delete(key))) throw wrong();
    parents.set(id, parentId);
    return { id, name: creationLine(name, CREATION_NAME), parentId, mine, creationIds };
  });
  for (const { id } of folders) {
    let at: string | null = id;
    for (let level = 0; at !== null; level++) {
      if (level >= FOLDER_LEVELS || !parents.has(at)) throw wrong();
      at = parents.get(at)!;
    }
  }
  return folders;
}

/** The answer of a team server is read as strictly as a drawing by an agent. */
export function checkedCreations(value: unknown): SharedCreations {
  const { may, canPlace, items, past, folders, pictures, needs, checks, cardChecks } = (value ?? {}) as Partial<SharedCreations>;
  if (needs !== undefined && (!Array.isArray(needs) || needs.length > NEEDS_MOST) || typeof may !== 'boolean' || !Array.isArray(items) || items.length > CREATIONS_MOST || !Array.isArray(pictures) || pictures.length > CREATIONS_AT_ONCE) throw wrong();
  if (past !== undefined && (!Array.isArray(past) || items.length + past.length > CREATIONS_MOST)) throw wrong();
  const ids = new Set<string>(), series = new Map<string, CreationKind>(), editions = new Set<string>();
  const check = (item: Creation, archived: boolean): Creation => {
    if (!item || !isCreationId(item.id) || !isCreationKind(item.kind) || typeof item.mine !== 'boolean' || !Array.isArray(item.cards) || item.cards.length > CREATION_LINKS || !item.cards.every(isCreationId)
      || item.by !== undefined && (typeof item.by !== 'string' || item.by.length > 200)) throw wrong();
    if (item.waits !== undefined && typeof item.waits !== 'boolean') throw wrong();
    if (item.locationRevision !== undefined && (!Number.isSafeInteger(item.locationRevision) || item.locationRevision < 1)) throw wrong();
    if (ids.has(item.id) || archived && (!item.version || item.mine || item.cards.length || item.waits || item.locationRevision)) throw wrong();
    ids.add(item.id);
    let version: Creation['version'];
    if (item.version !== undefined) {
      const { seriesId, number } = item.version ?? {}, key = seriesId + '/' + number;
      if (!isCreationId(seriesId) || !Number.isSafeInteger(number) || number < 1 || editions.has(key)
        || (archived || series.has(seriesId)) && series.get(seriesId) !== item.kind) throw wrong();
      series.set(seriesId, item.kind); editions.add(key);
      version = { seriesId, number };
    }
    return { id: item.id, kind: item.kind, name: creationLine(item.name, CREATION_NAME), cards: item.cards, ...(version && { version }), ...(item.locationRevision && { locationRevision: item.locationRevision }), ...(item.kind !== 'icon' && checkedSource({ ...item, kind: item.kind })), ...(item.by && { by: item.by }), ...(item.waits === true && { waits: true as const, ...(item.notYet !== undefined && { notYet: backWords(item.notYet) }) }), mine: item.mine };
  };
  return { may, ...(canPlace === true && { canPlace }), items: items.map(item => check(item, false)), ...(past && { past: past.map(item => check(item, true)) }), pictures: pictures.map(picture => {
    if (!isCreationId(picture?.id)) throw wrong();
    const item = items.find(({ id }) => id === picture.id) ?? past?.find(({ id }) => id === picture.id);
    if (picture.model === undefined ? item?.kind !== 'icon' : !item?.built || picture.svg !== undefined) throw wrong();
    try { return picture.model === undefined ? { id: picture.id, svg: readIcon(picture.svg) } : { id: picture.id, model: blockModel(picture.model) }; } catch { throw wrong(); }
  }), ...(needs && { needs: needs.map(checkedNeed) }), ...(checks !== undefined && { checks: checkedChecks(checks) }),
  ...(folders !== undefined && { folders: checkedFolders(folders, items) }), ...(cardChecks !== undefined && { cardChecks: checkedCardChecks(cardChecks) }) };
}
