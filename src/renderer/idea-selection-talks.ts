import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { IdeaCategory, IdeaSelectionPreview, IdeaSynthesisPreview } from '../shared/ideas';
import type { DraftTurn } from '../shared/task-draft';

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
const blank: SelectionTalk = { preview: null, turns: [], synthesis: null, synthesisPreview: null, message: '', busy: false, error: '' };
// Per window, like the free talk. Each choice of notes has its own, so other notes cannot carry a previous talk into a prompt.
const talks = new Map<string, SelectionTalk>();
const readers = new Set<() => void>();
const keyOf = (projectId: string, ideaIds: string[]) => JSON.stringify([projectId, ...[...ideaIds].sort()]);
const subscribe = (reader: () => void) => { readers.add(reader); return () => { readers.delete(reader); }; };

export const hasSelectionTalk = (projectId: string, ideaIds: string[]) => talks.has(keyOf(projectId, ideaIds));

/** An answer that arrives after the person went elsewhere still lands here. */
export function useSelectionTalk(projectId: string, ideaIds: string[]) {
  const key = keyOf(projectId, ideaIds);
  const talk = useSyncExternalStore(subscribe, () => talks.get(key) ?? blank);
  function change(patch: Partial<SelectionTalk>) {
    const next = { ...talks.get(key) ?? blank, ...patch };
    talks.delete(key);
    if (talks.size >= 24) talks.delete(talks.keys().next().value!);
    talks.set(key, next);
    readers.forEach((reader) => reader());
  }
  // Leaving asks about an unsent message, so it is given up here. A question the agent has already is not.
  useLayoutEffect(() => () => {
    const left = talks.get(key);
    if (left && !left.busy && (left.message || left.error)) change({ message: '', error: '' });
  }, [key]);
  return [talk, change] as const;
}
