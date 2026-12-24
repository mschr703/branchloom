import { useEffect, useRef, useState } from 'react';
import { RUN_RESULTS_LIMIT, type RunResult } from '../shared/run-results';

const none: ReadonlyMap<string, RunResult> = new Map();

/** Recorded numbers and commits of these runs. Without an answer the list keeps what it knows from the reports. */
export function useRunResults(projectId: string, sessionIds: readonly string[], version: number): ReadonlyMap<string, RunResult> {
  const [results, setResults] = useState<{ projectId: string; rows: ReadonlyMap<string, RunResult> }>({ projectId, rows: none });
  const request = useRef(0);
  const key = sessionIds.slice(0, RUN_RESULTS_LIMIT).join(' ');
  useEffect(() => {
    if (!key || typeof window.studio.runResults !== 'function') return;
    const token = ++request.current;
    window.studio.runResults({ projectId, sessionIds: key.split(' ') })
      .then(rows => { if (token === request.current) setResults({ projectId, rows: new Map(rows.map(row => [row.run.id, row])) }); })
      .catch(() => { if (token === request.current) setResults({ projectId, rows: none }); });
    return () => { request.current += 1; };
  }, [projectId, key, version]);
  return results.projectId === projectId ? results.rows : none;
}
