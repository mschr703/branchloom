import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { WhiteboardSection } from '../shared/types';

type Waiting = { section: WhiteboardSection; title: string };

/** Names of the areas and columns on a canvas. A new one opens its name to be typed over.
 * A press on the canvas or on a tool ends the typing and starts something else at the same time. Saving holds the canvas still
 * for a moment, so it waits for the end of that press. Otherwise the click would be lost. */
export function useSectionNames(sections: readonly WhiteboardSection[], idle: boolean,
  save: (section: WhiteboardSection, title: string) => Promise<unknown>) {
  const [naming, startNaming] = useState('');
  const [waiting, setWaiting] = useState<readonly Waiting[]>([]);
  const [, look] = useReducer((count: number) => count + 1, 0);
  const pressed = useRef(false), sending = useRef(false);

  useEffect(() => {
    let timer = 0;
    const down = ({ target }: Event) => { pressed.current = target instanceof Element && !!target.closest('.react-flow, .sketch-tools'); };
    // The click follows the release within the same task.
    const up = () => { timer = window.setTimeout(() => { if (pressed.current) { pressed.current = false; look(); } }); };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, []);

  useEffect(() => {
    const [next] = waiting;
    if (!next || !idle || pressed.current || sending.current) return;
    const done = () => { sending.current = false; setWaiting(list => list.filter(item => item !== next)); };
    const now = sections.find(item => item.id === next.section.id);
    if (!now) return done();
    sending.current = true;
    // It may have moved or been filled since. Only a name that somebody else gave it meanwhile is a conflict.
    void save(now.title === next.section.title ? now : next.section, next.title).finally(done);
  });

  const rename = useCallback((section: WhiteboardSection, title: string) =>
    setWaiting(list => [...list.filter(item => item.section.id !== section.id), { section, title }]), []);
  return useMemo(() => ({ naming, startNaming, rename, titles: new Map(waiting.map(item => [item.section.id, item.title])) }),
    [naming, rename, waiting]);
}

export type SectionNames = ReturnType<typeof useSectionNames>;
