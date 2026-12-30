import { useSyncExternalStore } from 'react';

/** Talks that stay in the window until the app closes. An answer that arrives after the person went elsewhere still lands here. */
export function talkStore<T extends object>(blank: T, limit = 24, pending?: (talk: T, key: string) => boolean) {
  const talks = new Map<string, T>(), readers = new Set<() => void>();
  const subscribe = (reader: () => void) => { readers.add(reader); return () => { readers.delete(reader); }; };
  function change(key: string, patch: Partial<T>) {
    const next = { ...talks.get(key) ?? blank, ...patch };
    talks.delete(key);
    talks.set(key, next);
    if (talks.size > limit) {
      for (const [id, talk] of talks) {
        if (talks.size <= limit) break;
        if (id !== key && !pending?.(talk, id)) talks.delete(id);
      }
    }
    readers.forEach(reader => reader());
  }
  return { get: (key: string) => talks.get(key), change, use: (key: string) => useSyncExternalStore(subscribe, () => talks.get(key) ?? blank, () => blank) };
}
