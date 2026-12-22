import { useCallback, useEffect, useState } from 'react';

interface Known { cardId: string; own: boolean }

/** Whether the next run of a card uses its own work folder. The Git default counts only until the person chooses. */
export function useOwnFolder(cardId: string): readonly [boolean, (own: boolean) => void] {
  const [chosen, setChosen] = useState<Known | null>(null);
  const [suggested, setSuggested] = useState<Known | null>(null);
  useEffect(() => {
    let open = true;
    setChosen(null);
    void window.studio.cardStartsInOwnFolder?.(cardId).then(own => { if (open) setSuggested({ cardId, own }); }, () => undefined);
    return () => { open = false; };
  }, [cardId]);
  const known = [chosen, suggested].find(item => item?.cardId === cardId);
  return [known?.own ?? false, useCallback((own: boolean) => setChosen({ cardId, own }), [cardId])];
}
