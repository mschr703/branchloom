import { readIcon } from './icon-svg';
import type { StyleScope } from './project-style';
import type { AdvisoryUsage } from './usage';

/** What a project can have made for it. Pictures, sounds and models follow with a provider of their own. */
export type CreationKind = 'icon';
export const CREATION_WORDS = 200;
export const CREATION_NAME = 40;
/** How many a project keeps, how many of them hang on cards, and how many one answer carries over the network. */
export const CREATIONS_MOST = 200;
export const CREATION_LINKS = 500;
export const CREATIONS_AT_ONCE = 6;
/** Earlier suggestions that stay on this device. */
export const CREATION_ROUNDS = 20;
export const ICONS_WANTED = 4;

export type CreationScope = StyleScope;
/** `id` is the name it keeps when the person puts it into the collection. */
export interface Drawing { id: string; name: string; svg: string }
/** One answer of the agent. It stays on the device of the person who asked. */
export interface CreationRound {
  id: string;
  /** What was asked for at first. */
  wish: string;
  /** What should be different from the picture this round began with. */
  change?: string;
  icons: Drawing[];
  usage?: AdvisoryUsage;
}
/** Something the project keeps. */
export interface Creation {
  id: string;
  kind: CreationKind;
  name: string;
  /** Missing while the team server could not send it. */
  svg?: string;
  /** Cards whose agents get it. */
  cards: string[];
  /** Who put it there, in a team. */
  by?: string;
  /** This person may rename and remove it. */
  mine: boolean;
}
export interface CreationsView {
  projectId: string;
  /** Whether this person can put something into the collection and hang it on cards. */
  may: boolean;
  paused: boolean;
  /** The team server does not know a collection yet. */
  unsupported?: true;
  collection: Creation[];
  /** The latest round comes last. */
  rounds: CreationRound[];
  asking?: { wish: string; change?: string };
  failure?: string;
}
export type CreationChange =
  | { action: 'keepCreation'; creationId: string; kind: CreationKind; name: string; svg: string }
  | { action: 'renameCreation'; creationId: string; name: string }
  | { action: 'removeCreation'; creationId: string }
  | { action: 'hangCreation'; creationId: string; cardId: string; on: boolean };
export type CreationCall = CreationScope & (
  | { action: 'read' }
  /** With a basis, a suggestion or something from the collection, the words say what should be different about it. */
  | { action: 'draw'; words: string; basis?: string; language: string }
  | { action: 'cancel' }
  | { action: 'forget'; roundId: string }
  | { action: 'keep'; creationId: string }
  | Exclude<CreationChange, { action: 'keepCreation' }>);
/** With `creationId` it is taken off this card. */
export type CardCreationsCall = CreationScope & { cardId: string; creationId?: string };
export interface CardCreations {
  /** Whether this person may take something off the card. */
  may: boolean;
  items: Drawing[];
}
export type CreationFileCall = CreationScope & { creationId: string; format: 'png' | 'svg' };

/** What a team server says about the collection of a project. */
export interface SharedCreations {
  may: boolean;
  items: Creation[];
  /** The pictures that were asked for by name. */
  pictures: { id: string; svg: string }[];
}
export type TeamCreationsRequest = { projectId: string; workspaceId: string; expectedMemberId: string } & (CreationChange | { action: 'creations'; pictures: string[] });
export const creationActions = ['creations', 'keepCreation', 'renameCreation', 'removeCreation', 'hangCreation'] as const;

export const CREATION_GONE = 'Dieses Icon gibt es nicht mehr.';
export const CREATION_CARD_GONE = 'Diese Karte gibt es nicht mehr.';
export const CREATIONS_FULL = `Mehr als ${CREATIONS_MOST} Icons passen nicht in die Sammlung. Entferne zuerst eines.`;
export const CREATION_LINKS_FULL = 'An den Karten hängen schon sehr viele Icons. Nimm zuerst welche ab.';
/** Refusals that a team server may give in these very words. */
export const creationAnswers: readonly unknown[] = [CREATION_GONE, CREATION_CARD_GONE, CREATIONS_FULL, CREATION_LINKS_FULL];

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

/** The answer of a team server is read as strictly as a drawing by an agent. */
export function checkedCreations(value: unknown): SharedCreations {
  const { may, items, pictures } = (value ?? {}) as Partial<SharedCreations>;
  if (typeof may !== 'boolean' || !Array.isArray(items) || items.length > CREATIONS_MOST || !Array.isArray(pictures) || pictures.length > CREATIONS_AT_ONCE) throw wrong();
  return { may, items: items.map(item => {
    if (!item || !isCreationId(item.id) || item.kind !== 'icon' || typeof item.mine !== 'boolean' || !Array.isArray(item.cards) || item.cards.length > CREATION_LINKS || !item.cards.every(isCreationId)
      || item.by !== undefined && (typeof item.by !== 'string' || item.by.length > 200)) throw wrong();
    return { id: item.id, kind: item.kind, name: creationLine(item.name, CREATION_NAME), cards: item.cards, ...(item.by && { by: item.by }), mine: item.mine };
  }), pictures: pictures.map(picture => {
    if (!isCreationId(picture?.id)) throw wrong();
    try { return { id: picture.id, svg: readIcon(picture.svg) }; } catch { throw wrong(); }
  }) };
}
