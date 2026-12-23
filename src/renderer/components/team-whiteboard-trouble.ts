import type { TeamWhiteboardPhrase, TeamWhiteboardPhrases } from './team-whiteboard-phrases-language';

/** What went wrong stays as it was reported, so that it can be said in another language later. `wording` says it with {0} as its place. */
export type Trouble = string | { reason: string; wording: TeamWhiteboardPhrase };

export const inWords = (t: TeamWhiteboardPhrases, trouble: Trouble): string =>
  typeof trouble === 'string' ? t.message(trouble) : t(trouble.wording, t.message(trouble.reason));
