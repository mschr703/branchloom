import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { KnowledgeModel } from '../shared/local-knowledge';

/** Why there is no model to choose: Ollama does not answer at all, it has none that fits, or its answer was of no use. */
export type OllamaProblem = 'offline' | 'none' | 'unavailable';

/** Reads local model metadata when the panel opens, without sending any project text. */
export function useOllamaModels<Model extends KnowledgeModel>(open: boolean, read: () => Promise<Model[]>) {
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState<Model>();
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<OllamaProblem | null>(null);
  const turn = useRef(0);

  function chooseModel(name: string) {
    setModel(models.find(item => item.name === name));
  }

  async function check() {
    const now = ++turn.current;
    setLoading(true); setModels([]);
    let next: OllamaProblem | null = null, found: Model[] = [];
    try { found = await read(); if (!found.length) next = 'none'; }
    catch (reason) { next = String(reason).includes('KNOWLEDGE_OFFLINE') ? 'offline' : 'unavailable'; }
    if (now !== turn.current) return;
    // A local tag can point to a different model after an update. That requires a new choice.
    setModel(previous => previous && found.find(item => item.name === previous.name && item.digest === previous.digest));
    setModels(found); setProblem(next); setLoading(false);
  }
  /** A model that worked before does not any more. */
  function lose(code: string) {
    turn.current++;
    setModel(undefined); setLoading(false); setModels([]); setProblem(code.includes('KNOWLEDGE_OFFLINE') ? 'offline' : 'unavailable');
  }

  const first = useEffectEvent(() => void check());
  useEffect(() => { if (open) first(); }, [open]);
  // Whoever starts Ollama or loads a model comes back to this window afterwards.
  const back = useEffectEvent(() => { if (open && !loading && (problem === 'offline' || problem === 'none')) void check(); });
  useEffect(() => {
    window.addEventListener('focus', back);
    return () => { turn.current++; window.removeEventListener('focus', back); };
  }, []);

  return { models, model: loading ? undefined : model, chooseModel, loading, problem, check, lose };
}
