import { createContext, useEffect, useState } from 'react';
import type { KnowledgeFacts } from './knowledge-facts';

type Read = (active: () => boolean) => Promise<KnowledgeFacts>;
interface FactsView extends KnowledgeFacts {
  loading?: boolean;
  onOpenCard?: (id: string) => void;
  onOpenNote?: (id: string) => void;
  onOpenSession?: (id: string) => void;
}
export const FactSources = createContext<FactsView>({ items: [], partial: false });

/** Keep expanded details through refreshes only for the same project and authorized reader. */
export function useKnowledgeFacts(read: Read | null, scope: string): FactsView {
  const [saved, setSaved] = useState<KnowledgeFacts & { scope: string }>();
  useEffect(() => {
    if (!read) { setSaved(undefined); return; }
    let active = true;
    void read(() => active).then(result => {
      if (active) setSaved({ ...result, scope });
    }, () => { if (active) setSaved({ items: [], partial: true, scope }); });
    return () => { active = false; };
  }, [read, scope]);
  return read && saved?.scope === scope ? saved : { items: [], partial: false, loading: !!read };
}
