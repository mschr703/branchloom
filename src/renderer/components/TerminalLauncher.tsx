import { useEffect, useState } from 'react';
import { TerminalSquare } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { viewName } from '../project-views';
import { useTeamTerminalProject } from '../team-terminal-session';
import { terminalText } from './terminal-language';
import './terminal-launcher.css';

/** The terminal of a local project belongs to the main process and outlives every view. */
function useProjectTerminal(projectId: string | null) {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    setRunning(false);
    if (!projectId || typeof window.studio.onCommandTerminalEvent !== 'function') return;
    let live = true, heard = false;
    const unsubscribe = window.studio.onCommandTerminalEvent(event => {
      if (!live || event.projectId !== projectId || event.type !== 'state') return;
      heard = true;
      setRunning(event.state === 'running');
    });
    void window.studio.commandTerminals(projectId).then(rows => {
      if (live && !heard) setRunning(rows.some(row => row.state === 'running'));
    }).catch(() => { /* Without an answer the button claims nothing. */ });
    return () => { live = false; unsubscribe(); };
  }, [projectId]);
  return running;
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
  const running = shared ? team === JSON.stringify([shared.workspaceId, shared.projectId]) : local;
  const label = viewName('terminal', language) + (running ? ', ' + terminalText(language)('running') : '');
  return <button className="icon-button project-terminal-launcher" type="button" title={label} aria-label={label}
    aria-current={current ? 'page' : undefined} disabled={disabled} onClick={onOpen}>
    <TerminalSquare size={17} aria-hidden />{running && <span className="terminal-running" aria-hidden />}
  </button>;
}
