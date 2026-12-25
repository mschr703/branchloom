import type { DiffPreview } from './diff-review';
import type { TeamResultTarget } from './team-result-adoption';

/** Out of the project again, or back into it after somebody changed their mind. */
export type TakeBackWay = 'back' | 'again';
export interface TakeBackCard { id: string; title: string }

/** Why nothing is taken back now. Nothing was changed in any of these cases. */
export type TakeBackStop =
  /** Something that came later changed the same places. `others` are the titles of commits that belong to no card. */
  | { kind: 'later'; cards: TakeBackCard[]; others: string[]; files: string[] }
  /** Cards that were planned to follow this one are in the project as well. */
  | { kind: 'needed'; cards: TakeBackCard[] }
  /** The own open files that Git would have to overwrite. */
  | { kind: 'open-files'; files: string[] }
  | { kind: 'branch'; branch: string }
  | { kind: 'agent' }
  /** Git or another adoption is at work in the project folder. */
  | { kind: 'busy' }
  /** The project does not contain the change any more, for example because somebody removed it by hand. */
  | { kind: 'gone' };

/** What a click would do to the project now: its present state on the left, the state afterwards on the right. */
export interface TakeBackLook extends DiffPreview {
  way: TakeBackWay;
  /** Names exactly this change on exactly this state of the project. Only that is taken back. */
  token: string;
  branch: string;
  stop: TakeBackStop | null;
  /** Work of this card that came into the project before stays there. */
  earlier: boolean;
  /** Something came into the project since, so nobody has seen the state that this makes. This script tests it. */
  test: string | null;
  /** The project has none, so nothing says whether what came later still works. */
  untested: boolean;
  /** A run of this card also changed the game in Roblox Studio. Git knows nothing about that. */
  studio: boolean;
}
/** A card of a project on this device, or one result in the folder of the owner of a cloud project. */
export interface OwnTakeBackTarget { workspaceId?: undefined; projectId: string; cardId: string }
export type TakeBackTarget = OwnTakeBackTarget | TeamResultTarget;
export interface TakeBackConsent { token: string; confirm: true; /** The test failed and somebody wants it anyway. */ despiteTest?: true }
export interface TakenBack { way: TakeBackWay; branch: string; commit: string;
  /** Where the card stands now. Absent when nobody could read or move it. */
  column?: string;
  /** Whether the colleague who made it reads that it is no longer in the project. */
  told?: boolean }
export interface TakeBackTest { passed: boolean; output: string }
