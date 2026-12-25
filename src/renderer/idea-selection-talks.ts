import { useLayoutEffect } from 'react';
import type { IdeaCategory, IdeaSelectionPreview, IdeaSynthesisPreview } from '../shared/ideas';
import type { DraftTurn } from '../shared/task-draft';
import { talkStore } from './talk-store';

/** The talk about several notes with everything that is not saved yet. */
export interface SelectionTalk {
  preview: IdeaSelectionPreview | null;
  turns: DraftTurn[];
  synthesis: { title: string; body: string; category: IdeaCategory } | null;
  synthesisPreview: IdeaSynthesisPreview | null;
  message: string;
  busy: boolean;
  error: string;
}
// Per window, like the free talk. Each choice of notes has its own, so other notes cannot carry a previous talk into a prompt.
const talks = talkStore<SelectionTalk>({ preview: null, turns: [], synthesis: null, synthesisPreview: null, message: '', busy: false, error: '' });
const keyOf = (projectId: string, ideaIds: string[]) => JSON.stringify([projectId, ...[...ideaIds].sort()]);

export const hasSelectionTalk = (projectId: string, ideaIds: string[]) => talks.get(keyOf(projectId, ideaIds)) !== undefined;

/** An answer that arrives after the person went elsewhere still lands here. */
export function useSelectionTalk(projectId: string, ideaIds: string[]) {
  const key = keyOf(projectId, ideaIds);
  const talk = talks.use(key);
  const change = (patch: Partial<SelectionTalk>) => talks.change(key, patch);
  // Leaving asks about an unsent message, so it is given up here. A question the agent has already is not.
  useLayoutEffect(() => () => {
    const left = talks.get(key);
    if (left && !left.busy && (left.message || left.error)) change({ message: '', error: '' });
  }, [key]);
  return [talk, change] as const;
}
