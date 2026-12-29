import { useEffect, useState } from 'react';
import { TerminalSquare } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { viewName } from '../project-views';
import { useTeamTerminalProject } from '../team-terminal-session';
import { terminalText } from './terminal-language';
import './terminal-launcher.css';

/** The terminal of a local project belongs to the main process and outlives every view. */
function useProjectTerminal(projectId: string | null) {
  type Status = 'running' | 'stopping' | null;
  const [status, setStatus] = useState<Status>(null);
  useEffect(() => {
    setStatus(null);
    if (!projectId || typeof window.studio.onCommandTerminalEvent !== 'function') return;
    let live = true, loading = true;
    // A previous folder can finish closing after a new terminal starts in this project.
    const byId = new Map<string, Status>();
    const show = () => {
      const states = [...byId.values()];
      setStatus(states.includes('running') ? 'running' : states.includes('stopping') ? 'stopping' : null);
    };
    const unsubscribe = window.studio.onCommandTerminalEvent(event => {
      if (!live || event.projectId !== projectId || event.type !== 'state') return;
      if (event.state === 'running') byId.set(event.terminalId, 'running');
      else if (event.exitPending) byId.set(event.terminalId, 'stopping');
      else if (loading) byId.set(event.terminalId, null); // Ignore this ID in the older snapshot.
      else byId.delete(event.terminalId);
      show();
    });
    void window.studio.commandTerminals(projectId).then(rows => {
      if (!live) return;
      for (const row of rows) {
        if (byId.has(row.id)) continue;
        if (row.state === 'running') byId.set(row.id, 'running');
        else if (row.exitPending) byId.set(row.id, 'stopping');
      }
      show();
    }).catch(() => { /* Without an answer the button claims nothing. */ }).finally(() => { loading = false; });
    return () => { live = false; unsubscribe(); };
  }, [projectId]);
  return status;
}

export function TerminalLauncher({ language, projectId, shared, current, disabled, onOpen }: {
  language: LanguagePreference;
  projectId: string | null;
  shared: { workspaceId: string; projectId: string } | null;
  current: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  const local = useProjectTerminal(shared ? null : projectId);
  const team = useTeamTerminalProject();
  const status = shared ? (team === JSON.stringify([shared.workspaceId, shared.projectId]) ? 'running' : null) : local;
  const label = viewName('terminal', language) + (status ? ', ' + terminalText(language)(status) : '');
  return <button className="icon-button project-terminal-launcher" type="button" title={label} aria-label={label}
    aria-current={current ? 'page' : undefined} disabled={disabled} onClick={onOpen}>
    <TerminalSquare size={17} aria-hidden />{status === 'running' && <span className="terminal-running" aria-hidden />}
  </button>;
}
