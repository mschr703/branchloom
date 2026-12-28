import { useEffect, useRef, useState } from 'react';
import type { CardPictures, ResultPictureScope } from '../shared/result-pictures';

/** They know where they belong, so that each can be loaded on its own. */
export interface RunPictures extends CardPictures { scope: ResultPictureScope }

const none: ReadonlyMap<string, RunPictures> = new Map();

/** What was photographed of these runs, by card. `version` changes when it is worth asking again. */
export function useResultPictures(scope: ResultPictureScope, runs: Array<{ cardId: string; runId: string }>, version = 0): ReadonlyMap<string, RunPictures> {
  const [found, setFound] = useState<{ key: string; pictures: ReadonlyMap<string, RunPictures> }>();
  const latest = useRef({ scope, runs });
  latest.current = { scope, runs };
  const key = JSON.stringify([scope, runs]);
  useEffect(() => {
    const { scope, runs } = latest.current;
    if (!runs.length || typeof window.studio?.resultPictures !== 'function') { setFound(undefined); return; }
    let current = true;
    window.studio.resultPictures({ ...scope, runs }).then(pictures => { if (current) setFound({ key, pictures: new Map(pictures.map(item => [item.cardId, { ...item, scope }])) }); })
      .catch(() => { if (current) setFound(undefined); });
    return () => { current = false; };
  }, [key, version]);
  // A new run can have the same card id. Never keep its predecessor's image while waiting for the reply.
  return found?.key === key ? found.pictures : none;
}
