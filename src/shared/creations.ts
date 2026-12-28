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
/** One answer of the agent. It stays on the device of the person who asked. */
export interface CreationRound {
  id: string;
  /** What was asked for at first. */
  wish: string;
  /** What should be different from the picture this round began with. */
  change?: string;
  /** Somebody gave this one back, and the round grew out of it. In the collection it takes its place. */
  instead?: string;
  icons: Suggestion[];
  usage?: AdvisoryUsage;
}
/** A file stays on the device where somebody added it. Everybody else only learns what it is. */
export interface CreationFile { file: string; size: number; sha256: string }
/** Something the project keeps. */
export interface Creation {
  id: string;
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
  needs: CardNeed[];
  /** Missing while the team server does not know it. */
  checks?: CreationChecks;
  /** The latest round comes last. */
  rounds: CreationRound[];
  asking?: { kind: MadeKind; wish: string; change?: string; finer?: true };
  failure?: string;
}
type Kept = { action: 'keepCreation'; creationId: string; name: string; /** The version that somebody gave back and that this one replaces, on its cards as well. */ instead?: string }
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
  | { action: 'draw'; kind?: MadeKind; words: string; basis?: string; /** A rough model is worked out. */ finer?: true; /** How the model looks right now, as a PNG. */ look?: Uint8Array; language: string }
  | { action: 'cancel' }
  | { action: 'forget'; roundId: string }
  | { action: 'keep'; creationId: string }
  /** Both open a page of Roblox in the browser. */
  | { action: 'searchSounds'; words: string }
  | { action: 'openSound'; creationId: string }
  /** With a card it hangs there right away, with a need it is what was missing. */
  | { action: 'addSound'; link: string; name?: string; cardId?: string; needId?: string }
  | Exclude<CreationChange, { action: 'keepCreation' }>
  | Exclude<CheckChange, { action: 'setCardCheck' }>);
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
  /** What was just added, so that the next step can go on with it. */
  needId?: string;
}
export type CreationFormat = 'png' | 'svg' | 'file' | 'glb' | 'rbxmx';
export type CreationFileCall = CreationScope & { creationId: string; format: CreationFormat };
/** The person chooses a file. With a card it hangs there right away, with a need it is what was missing. `creationId` puts the same file on this device as well. */
export type AddCreationFileCall = CreationScope & { kind?: CreationKind; name?: string; cardId?: string; needId?: string; creationId?: string };

/** The drawing of an icon or the parts of a model or map. */
export type Drawn = { id: string; svg: string; model?: undefined } | { id: string; model: string; svg?: undefined };
/** What a team server says about the collection of a project. */
export interface SharedCreations {
  may: boolean;
  items: Creation[];
  /** The drawings, models and maps that were asked for by name. */
  pictures: Drawn[];
  /** Both unknown to an older server. */
  needs?: CardNeed[];
  checks?: CreationChecks;
  /** Only returned for the requested card by servers that understand the setting. */
  cardChecks?: { cardId: string; overrides: CardCheckOverrides; editable: boolean };
}
export type TeamCreationsRequest = { projectId: string; workspaceId: string; expectedMemberId: string; checksFor?: string } & (CreationChange | NeedChange | CheckChange | { action: 'creations'; pictures: string[] });
export const needActions = ['addNeed', 'changeNeed', 'removeNeed', 'reportNeeds'] as const;
export const checkActions = ['setChecks', 'setCardCheck', 'passCreation', 'returnCreation'] as const;
export const creationActions = ['creations', 'keepCreation', 'renameCreation', 'removeCreation', 'hangCreation', ...needActions, ...checkActions] as const;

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
export const creationAnswers: readonly unknown[] = [CREATION_GONE, CREATION_CARD_GONE, CREATIONS_FULL, CREATION_LINKS_FULL, NEED_GONE, NEEDS_FULL, NEED_OTHER, CREATION_PASSED, BACK_SECRET];
/** Why no agent starts on a card that waits for something. */
export const needsMissing = (names: readonly string[]) => `Es fehlt noch: ${names.map(name => `„${name}“`).join(', ')}. Gib es der Karte unter „Material“ oder lass den Agenten dort mit einem Platzhalter anfangen.`;
/** An icon can also come as a picture that somebody made. */
export const fitsNeed = (need: CreationKind, kind: CreationKind) => need === kind || need === 'icon' && kind === 'picture' || need === 'picture' && kind === 'icon';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isCreationId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const wrong = () => new Error('Ungültige Sammlung.');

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

/** The answer of a team server is read as strictly as a drawing by an agent. */
export function checkedCreations(value: unknown): SharedCreations {
  const { may, items, pictures, needs, checks, cardChecks } = (value ?? {}) as Partial<SharedCreations>;
  if (needs !== undefined && (!Array.isArray(needs) || needs.length > NEEDS_MOST) || typeof may !== 'boolean' || !Array.isArray(items) || items.length > CREATIONS_MOST || !Array.isArray(pictures) || pictures.length > CREATIONS_AT_ONCE) throw wrong();
  return { may, items: items.map(item => {
    if (!item || !isCreationId(item.id) || !isCreationKind(item.kind) || typeof item.mine !== 'boolean' || !Array.isArray(item.cards) || item.cards.length > CREATION_LINKS || !item.cards.every(isCreationId)
      || item.by !== undefined && (typeof item.by !== 'string' || item.by.length > 200)) throw wrong();
    if (item.waits !== undefined && typeof item.waits !== 'boolean') throw wrong();
    return { id: item.id, kind: item.kind, name: creationLine(item.name, CREATION_NAME), cards: item.cards, ...(item.kind !== 'icon' && checkedSource({ ...item, kind: item.kind })), ...(item.by && { by: item.by }), ...(item.waits === true && { waits: true as const, ...(item.notYet !== undefined && { notYet: backWords(item.notYet) }) }), mine: item.mine };
  }), pictures: pictures.map(picture => {
    if (!isCreationId(picture?.id)) throw wrong();
    const item = items.find(({ id }) => id === picture.id);
    if (picture.model === undefined ? item?.kind !== 'icon' : !item?.built || picture.svg !== undefined) throw wrong();
    try { return picture.model === undefined ? { id: picture.id, svg: readIcon(picture.svg) } : { id: picture.id, model: blockModel(picture.model) }; } catch { throw wrong(); }
  }), ...(needs && { needs: needs.map(checkedNeed) }), ...(checks !== undefined && { checks: checkedChecks(checks) }),
  ...(cardChecks !== undefined && { cardChecks: checkedCardChecks(cardChecks) }) };
}
