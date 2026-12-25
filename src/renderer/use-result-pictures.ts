import { useEffect, useRef, useState } from 'react';
import type { CardPictures, ResultPictureScope } from '../shared/result-pictures';

/** They know where they belong, so that each can be loaded on its own. */
export interface RunPictures extends CardPictures { scope: ResultPictureScope }

const none: ReadonlyMap<string, RunPictures> = new Map();

/** What was photographed of these runs, by card. `version` changes when it is worth asking again. */
export function useResultPictures(scope: ResultPictureScope, runs: Array<{ cardId: string; runId: string }>, version = 0): ReadonlyMap<string, RunPictures> {
  const [found, setFound] = useState(none);
  const latest = useRef({ scope, runs });
  latest.current = { scope, runs };
  const key = JSON.stringify([scope, runs]);
  useEffect(() => {
    const { scope, runs } = latest.current;
    if (!runs.length || typeof window.studio?.resultPictures !== 'function') { setFound(none); return; }
    let current = true;
    window.studio.resultPictures({ ...scope, runs }).then(pictures => { if (current) setFound(new Map(pictures.map(item => [item.cardId, { ...item, scope }]))); })
      .catch(() => { /* A picture is an extra. */ });
    return () => { current = false; };
  }, [key, version]);
  return found;
}
