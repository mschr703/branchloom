import { useEffect, useEffectEvent, useRef, useState } from 'react';

/** Why there is no model to choose: Ollama does not answer at all, it has none that fits, or its answer was of no use. */
export type OllamaProblem = 'offline' | 'none' | 'unavailable';

/** Reads the installed models as soon as somebody opens the place that needs one. Only names are read and nothing is sent. */
export function useOllamaModels<Model>(open: boolean, read: () => Promise<Model[]>) {
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<OllamaProblem | null>(null);
  const turn = useRef(0);

  async function check() {
    const now = ++turn.current;
    setLoading(true); setModels([]);
    let next: OllamaProblem | null = null, found: Model[] = [];
    try { found = await read(); if (!found.length) next = 'none'; }
    catch (reason) { next = String(reason).includes('KNOWLEDGE_OFFLINE') ? 'offline' : 'unavailable'; }
    if (now !== turn.current) return;
    setModels(found); setProblem(next); setLoading(false);
  }
  /** A model that worked before does not any more. */
  function lose(code: string) {
    turn.current++;
    setLoading(false); setModels([]); setProblem(code.includes('KNOWLEDGE_OFFLINE') ? 'offline' : 'unavailable');
  }

  const first = useEffectEvent(() => void check());
  useEffect(() => { if (open) first(); }, [open]);
  // Whoever starts Ollama or loads a model comes back to this window afterwards.
  const back = useEffectEvent(() => { if (open && !loading && (problem === 'offline' || problem === 'none')) void check(); });
  useEffect(() => {
    window.addEventListener('focus', back);
    return () => { turn.current++; window.removeEventListener('focus', back); };
  }, []);

  return { models, loading, problem, check, lose };
}
