/** Who or what took a picture: the check in the browser, the agent in Roblox Studio, the agent elsewhere, or a person who tried the app. */
export type PictureSource = 'page' | 'studio' | 'agent' | 'person';
export interface ResultPicture { id: string; source: PictureSource; takenAt: string }

/** How it looks since a run, and how it looked before. Both were really taken, on this computer. */
export interface CardPictures { cardId: string; before?: ResultPicture; after: ResultPicture }

/** With a team, `runs` are those that this member started on this computer. */
export interface ResultPictureScope { projectId: string; team?: { workspaceId: string; memberId: string } }
export interface ResultPicturesInput extends ResultPictureScope { runs: Array<{ cardId: string; runId: string }> }
export interface ResultPictureInput extends ResultPictureScope, Pick<ResultPicture, 'id' | 'source'> {
  cardId: string;
  /** For the margin of a page. */
  small?: boolean;
}
