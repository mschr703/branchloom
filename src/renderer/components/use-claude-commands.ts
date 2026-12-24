import { useEffect, useState } from 'react';
import type { ClaudeCommands } from '../../shared/project-agent-rights';
import { failureText } from '../failure-text';

/** Whether Claude Code may run commands in this project on this computer. A change counts from the next start. */
export function useClaudeCommands(projectId: string) {
  const [current, setCurrent] = useState<ClaudeCommands | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setCurrent(null); setSaved(false); setError('');
    if (typeof window.studio?.claudeCommands !== 'function') return;
    void window.studio.claudeCommands(projectId).then(value => { if (active) setCurrent(value); })
      .catch((reason: unknown) => { if (active) setError(failureText(reason)); });
    return () => { active = false; };
  }, [projectId]);

  async function choose(allowed: boolean) {
    if (!current || busy || allowed === current.allowed) return;
    setBusy(true); setSaved(false); setError('');
    try { setCurrent(await window.studio.setClaudeCommands({ projectId, shared: current.shared, allowed })); setSaved(true); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }
  return { current, busy, saved, error, choose };
}
