/** Saved work of the person, kept on this device alone, that an agent can build into another project. */
export const blockLimits = { name: 60, about: 500, blocks: 200, files: 300, fileBytes: 5 * 1024 * 1024, totalBytes: 20 * 1024 * 1024, perCard: 5, path: 180 } as const;

/** What stands where a credential or a private path was. The agent is told what it means. */
export const REMOVED = '[removed]';

/** The objects of a game with everything but the text of their scripts. */
export const GAME_MODEL = 'Roblox/Objekte.rbxm';

export type BlockFileKind = 'text' | 'picture' | 'binary';
export interface BlockFile {
  path: string;
  size: number;
  kind: BlockFileKind;
  /** Places where a credential or a private path was taken out. */
  removed?: number;
}

/** What came out of the game. The files hold its scripts as text, `model` the objects with everything else. */
export interface BlockGame { roots: { path: string; className: string }[]; objects: number; model: boolean;
  /** The files of its scripts, in the order in which the objects count them. */ scripts: string[] }

export interface BuildingBlock {
  id: string;
  name: string;
  about: string;
  /** The project it was made in, as it was called then. */
  from: string;
  savedAt: string;
  files: number;
  size: number;
  game: BlockGame | null;
}
export interface BuildingBlockDetails extends BuildingBlock { list: BlockFile[] }

/** Why a file can never go into a building block. */
export type BlockRefusal = 'secret-file' | 'secret' | 'private-data' | 'program' | 'too-large' | 'unknown' | 'link' | 'gone';
export interface BlockDraftFile extends BlockFile {
  /** `new` and `changed` come from the card, `picked` from the person, `game` out of Roblox Studio. */
  source: 'new' | 'changed' | 'picked' | 'game';
  refused?: BlockRefusal;
  /** Where something was taken out, so that the person can look at it. */
  places?: { line: number; what: 'credential' | 'path' }[];
  /** May hold something nobody can search from outside, such as a saved game. */
  closed?: true;
}
/** Everything that could be saved. Until the person saves, it only stands in memory. */
export interface BlockDraft {
  id: string;
  name: string;
  about: string;
  from: string;
  files: BlockDraftFile[];
  game: BlockGame | null;
  /** The game this project works in, when there is one. */
  studio: string | null;
  /** The work of the card is in the game and not in files. */
  inGame?: true;
  /** There was more than fits. */
  more?: true;
}

export interface BlockPlace { projectId: string; team?: { workspaceId: string; expectedMemberId: string } }
export type BlockDraftCall =
  /** `title` and `project` are what the screen shows. A team project only lies on its server, so this device does not know them itself. */
  | { action: 'open'; place?: BlockPlace; cardId?: string; title?: string; project?: string }
  | { action: 'files' | 'folder' | 'studio' | 'refresh' | 'close'; draftId: string };
export interface SaveBlockInput { draftId: string; name: string; about: string; paths: string[]; /** The saved block this one takes the place of. */ replaces?: string }
export type SaveBlockAnswer = { saved: BuildingBlock } | { taken: BuildingBlock };
export type ChangeBlockInput = { action: 'rename'; id: string; name: string; about: string } | { action: 'delete'; id: string };

export type BlockFileInput = { path: string } & ({ draftId: string } | { blockId: string });
export type BlockFileView = { text: string; cut: boolean } | { picture: string } | { closed: true };

export interface CardBlocksInput { cardId: string; projectId: string; workspaceId?: string;
  /** What the card says. On this device the card is read itself, only a team card has to bring it along. */ text?: string;
  /** Puts one block on the card or takes it off again. */ change?: { id: string; on: boolean } }
export interface CardBlocks {
  /** All blocks on this device, the last saved one first. */
  blocks: Pick<BuildingBlock, 'id' | 'name' | 'about' | 'from'>[];
  /** What the agent of this card gets. `named`: because the card asks for it by its name. */
  given: { id: string; named: boolean }[];
  /** The card names them, but nobody has decided yet. */
  suggested: string[];
}

/** Puts a card for the block into a project. It does not start an agent. */
export interface UseBlockInput extends BlockPlace { id: string; columnId: string; title: string; description: string; mutationId: string }
