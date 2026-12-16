import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { CircleStop, FolderOpen, Play, RefreshCw, TerminalSquare } from 'lucide-react';
import type { CommandShell } from '../../shared/types';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { teamTerminalMessages as messages, teamTerminalOutputLimit, type TeamTerminalEvent,
  type TeamTerminalPreview, type TeamTerminalTarget } from '../../shared/team-terminal';
import '../command-terminal.css';
import './team-terminal.css';

const TerminalDisplay = lazy(async () => ({ default: (await import('./SessionTerminal')).SessionTerminal }));
const names = { powershell: 'Windows PowerShell', cmd: 'Eingabeaufforderung (cmd)' };
const ended = {
  revoked: 'Die Berechtigung oder die Arbeitskopie konnte nicht mehr bestätigt werden.',
  expired: 'Die Vorschau ist abgelaufen. Prüfe den Ordner erneut.',
  failed: 'Die lokale Shell wurde mit einem Fehler beendet oder konnte nicht gestartet werden.',
  exited: 'Die Shell wurde beendet.',
  stopped: 'Das Terminal wurde gestoppt.',
};

interface Props extends TeamAgentScope {
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  onOpenAgents: () => void;
  onOpenTeam?: () => void;
}

function safeError(reason: unknown) {
  const text = reason instanceof Error ? reason.message : String(reason);
  return Object.values(messages).find(message => text.endsWith(message)) ?? messages.failed;
}

function targetOf({ workspaceId, projectId, expectedMemberId, terminalId }: TeamTerminalTarget) {
  return { workspaceId, projectId, expectedMemberId, terminalId };
}

function release(ticket: TeamTerminalTarget) {
  void window.studio.stopTeamTerminal(ticket).catch(() => {});
}

function matches(target: TeamTerminalTarget, event: TeamTerminalEvent) {
  return event.workspaceId === target.workspaceId && event.projectId === target.projectId &&
    event.expectedMemberId === target.expectedMemberId && event.terminalId === target.terminalId;
}

export function TeamTerminalView(props: Props) {
  return <Console key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}

function Console({ workspaceId, projectId, expectedMemberId, registerLeaveGuard, onOpenAgents, onOpenTeam }: Props) {
  const account = useRef(expectedMemberId);
  const target = useRef<TeamTerminalTarget | null>(null);
  const active = useRef(false);
  const [preview, setPreview] = useState<TeamTerminalPreview | null>(null);
  const [shell, setShell] = useState<CommandShell>('powershell');
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'starting' | 'running' | 'stopping' | 'ended'>('loading');
  const [output, setOutput] = useState('');
  const [notice, setNotice] = useState('');
  const [needsGrant, setNeedsGrant] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  function clear() {
    active.current = false;
    target.current = null;
    setPreview(null); setOutput(''); setConfirmed(false); setPhase('ended');
  }

  useLayoutEffect(() => registerLeaveGuard?.(() => !active.current ||
    window.confirm('Beim Verlassen wird das lokale Terminal beendet und die Ausgabe verworfen. Ansicht wechseln?')),
  [registerLeaveGuard]);

  useLayoutEffect(() => {
    let live = true;
    setPhase('loading'); setError(''); setNotice(''); setNeedsGrant(false);
    const unsubscribe = window.studio.onTeamTerminalEvent(event => {
      if (!live || !target.current || !matches(target.current, event)) return;
      if (event.type === 'output') {
        if (active.current) setOutput(text => (text + event.data).slice(-teamTerminalOutputLimit));
      } else {
        clear();
        const text = ended[event.reason] + (event.exitCode === null ? '' : ' · Exit-Code ' + event.exitCode);
        if (event.reason === 'revoked' || event.reason === 'failed') setError(text);
        else setNotice(text);
      }
    });
    async function read() {
      try {
        if (account.current === undefined) {
          const { member, projects } = await window.studio.teamWorkspace(workspaceId);
          if (!live) return;
          if (member.workspaceId !== workspaceId || member.revokedAt || !member.id ||
            !projects.some(project => project.id === projectId && project.canStartAgent)) throw Error(messages.access);
          account.current = member.id;
        }
        const value = await window.studio.previewTeamTerminal({ workspaceId, projectId, expectedMemberId: account.current });
        if (value.projectId !== projectId || value.workspaceId !== workspaceId ||
          value.expectedMemberId !== account.current || !value.terminalId || !value.checkoutPath || !value.localCommit)
          throw Error(messages.changed);
        if (!live) { release(targetOf(value)); return; }
        target.current = targetOf(value);
        setPreview(value); setPhase('ready');
      } catch (reason) {
        if (!live) return;
        const message = safeError(reason);
        // Only offer the team rights route when that specific member still
        // belongs to the project and the server confirms the missing grant.
        if (message === messages.access) {
          try {
            const { member, projects } = await window.studio.teamWorkspace(workspaceId);
            if (!live) return;
            if (member.workspaceId === workspaceId && !member.revokedAt && member.id &&
                (!account.current || member.id === account.current) &&
                projects.some(item => item.id === projectId && item.canStartAgent === false)) {
              account.current = member.id;
              clear(); setNeedsGrant(true);
              return;
            }
          } catch { /* The original access error still applies. */ }
        }
        if (live) { clear(); setError(message); }
      }
    }
    void read();
    return () => {
      live = false; unsubscribe();
      const ticket = target.current;
      active.current = false; target.current = null;
      if (ticket) release(ticket);
    };
  }, [workspaceId, projectId, refresh]);

  async function start() {
    const ticket = target.current;
    if (!ticket || !confirmed || active.current || phase !== 'ready') return;
    active.current = true;
    setPhase('starting'); setError('');
    try {
      await window.studio.startTeamTerminal({ ...ticket, shell, confirmed: true });
      if (ticket !== target.current) return release(ticket);
      setPhase(current => current === 'starting' ? 'running' : current);
    } catch (reason) {
      // An interrupted IPC reply cannot prove that the local process failed to start.
      release(ticket);
      if (ticket === target.current) { clear(); setError(safeError(reason)); }
    }
  }

  async function stop() {
    const ticket = target.current;
    if (!ticket || phase === 'stopping') return;
    setPhase('stopping');
    try {
      await window.studio.stopTeamTerminal(ticket);
      if (ticket === target.current) { clear(); setNotice(ended.stopped); }
    } catch {
      if (ticket === target.current) { setPhase(phase); setError('Stopp nicht bestätigt. Bitte erneut stoppen.'); }
    }
  }

  const ticket = target.current;
  return <section className="standard-page command-terminal-page team-terminal" aria-label="Teamterminal">
    <div className="view-header"><div><h2>Projekt-Terminal</h2>
      <p>Nur auf diesem Gerät. Branchloom speichert den Verlauf nicht und teilt ihn nicht im Team.</p>
    </div></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {needsGrant && <p role="status">Für das Terminal brauchst du die Freigabe „Agenten starten“. Wende dich dafür an den Team-Owner.</p>}
    {phase === 'loading' ? <p role="status">Berechtigung und Arbeitskopie werden geprüft…</p> :
      preview && ticket ? phase === 'ready' ? <>
        <div className="command-terminal-start">
          <div className="team-terminal-folder">
            <strong>Lokale Arbeitskopie</strong>
            <p className="command-terminal-cwd"><FolderOpen size={16} aria-hidden="true" />
              <code><bdi>{preview.checkoutPath}</bdi></code></p>
            <span>Lokaler HEAD <code title={preview.localCommit}>{preview.localCommit.slice(0, 12)}</code>
              {preview.baseCommit && preview.baseCommit !== preview.localCommit &&
                <> · <span className="team-terminal-base">Abweichende Teambasis <code title={preview.baseCommit}>{preview.baseCommit.slice(0, 12)}</code></span></>}
            </span>
          </div>
          <label>Shell<select aria-label="Shell auswählen" value={shell}
            onChange={event => { setShell(event.target.value as CommandShell); setConfirmed(false); }}>
            <option value="powershell">{names.powershell}</option><option value="cmd">{names.cmd}</option>
          </select></label>
          <label className="team-terminal-confirm"><input type="checkbox" checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)} />In diesem Ordner starten</label>
          <button type="button" className="primary-button" disabled={!confirmed} onClick={() => void start()}>
            <Play size={15} aria-hidden="true" />Terminal starten</button>
        </div>
        <div className="command-terminal-intro"><TerminalSquare size={22} aria-hidden="true" /><div>
          <h3>Eigene Befehle</h3>
          <p>Die Shell läuft mit deinen Windows-Rechten. Befehle können auch Dateien außerhalb der Arbeitskopie ändern.</p>
          <p>Beim Verlassen der Ansicht endet die Sitzung. Programme können eigene Protokolle anlegen.</p>
        </div></div>
      </> : <section className="command-terminal-screen" aria-label="Befehlsterminal">
        <div className="command-terminal-screen-header">
          <div><strong>{names[shell]}</strong><span>Startordner · <bdi>{preview.checkoutPath}</bdi></span></div>
          <button type="button" className="secondary-button small" disabled={phase === 'stopping'} onClick={() => void stop()}>
            <CircleStop size={15} aria-hidden="true" />{phase === 'starting' ? 'Abbrechen' : 'Stoppen'}</button>
        </div>
        {phase === 'running' ? <Suspense fallback={<p role="status">Terminal wird geladen…</p>}>
          <TerminalDisplay session={{ id: ticket.terminalId, state: 'running', output }} ariaLabel="Lokales Teamterminal" fontSize={13}
            onInput={async (id, data) => {
              if (ticket !== target.current || ticket.terminalId !== id) return;
              try { await window.studio.writeTeamTerminal({ ...ticket, data }); }
              catch (reason) { throw Error(safeError(reason)); }
            }}
            onResize={async (id, cols, rows) => {
              if (ticket === target.current && ticket.terminalId === id) await window.studio.resizeTeamTerminal({ ...ticket, cols, rows });
            }} />
        </Suspense> : <p role="status">{phase === 'starting' ? 'Arbeitskopie wird nochmals geprüft…' : 'Terminal wird beendet…'}</p>}
      </section> : <div className="team-terminal-actions">
        <button className="secondary-button" type="button" onClick={() => setRefresh(count => count + 1)}>
          <RefreshCw size={15} aria-hidden="true" />Erneut prüfen</button>
        {needsGrant && onOpenTeam ? <button className="text-button" type="button" onClick={onOpenTeam}>Team öffnen</button>
          : <button className="text-button" type="button" onClick={onOpenAgents}>Agenten öffnen</button>}
      </div>}
  </section>;
}
