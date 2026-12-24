import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SessionTerminal } from './LazySessionTerminal';
import { ArrowRight, CircleStop, FolderOpen, Play, RefreshCw, TerminalSquare } from 'lucide-react';
import type { CommandShell } from '../../shared/types';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { teamTerminalMessages as messages, type TeamTerminalPreview, type TeamTerminalTarget } from '../../shared/team-terminal';
import { viewName } from '../project-views';
import { terminalLook } from '../terminal-look';
import { currentTeamTerminal, discardTeamTerminal, releaseTerminal, sameTerminal, startTeamTerminal, stopTeamTerminal,
  takeTeamTerminalEnd, terminalTarget, useTeamTerminalEnd, useTeamTerminalRun, type TeamTerminalEnd } from '../team-terminal-session';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { TerminalHeightHandle } from './PanelSizeHandle';
import { teamProblemText, teamTerminalEnd, teamTerminalProblem, terminalText, type TeamTerminalProblem } from './terminal-language';
import '../command-terminal.css';
import './team-terminal.css';

interface TerminalProject { workspaceId: string; projectId: string; projectName: string }
interface Props<Project extends TerminalProject> extends TeamAgentScope {
  /** Names the project of a console that still runs somewhere else. */
  projects?: Project[];
  onOpenProject?: (project: Project) => void;
  onOpenAgents: () => void;
  onOpenTeam?: () => void;
}

export function TeamTerminalView<Project extends TerminalProject>(props: Props<Project>) {
  return <Console key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}

function Console<Project extends TerminalProject>({ workspaceId, projectId, expectedMemberId, projects, onOpenProject, onOpenAgents, onOpenTeam }: Props<Project>) {
  const language = useUiLanguage();
  const t = terminalText(language), tx = useWorkspaceText();
  const names = { powershell: 'Windows PowerShell', cmd: tx('Eingabeaufforderung (cmd)') };
  const account = useRef(expectedMemberId);
  /** Whose console may be shown here. Undefined until the project or this device names the account, null if nobody is signed in. */
  const [member, setMember] = useState<string | null | undefined>(expectedMemberId);
  /** Reserved by the preview. Once started, the session belongs to the window and no longer to this view. */
  const reserved = useRef<TeamTerminalTarget | null>(null);
  const [preview, setPreview] = useState<TeamTerminalPreview | null>(null);
  const [shell, setShell] = useState<CommandShell>(() => terminalLook().shell);
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'ended'>('loading');
  const [ended, setEnded] = useState<TeamTerminalEnd | null>(null);
  const [needsGrant, setNeedsGrant] = useState(false);
  const [problem, setProblem] = useState<TeamTerminalProblem | null>(null);
  const [stopFailed, setStopFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const current = useTeamTerminalRun();
  const lastEnd = useTeamTerminalEnd();
  const here = (target: TeamTerminalTarget) => target.workspaceId === workspaceId && target.projectId === projectId;
  const own = current && here(current.preview) ? current : null;
  const run = own && member === own.preview.expectedMemberId ? own : null;
  const elsewhere = current && !own ? current : null;

  function clear() {
    reserved.current = null;
    setPreview(null); setConfirmed(false); setPhase('ended');
  }

  // The reason is shown once, no matter which view was open when the console ended.
  useEffect(() => {
    if (!lastEnd || !here(lastEnd.target) || expectedMemberId !== undefined && lastEnd.target.expectedMemberId !== expectedMemberId) return;
    setEnded(lastEnd);
    takeTeamTerminalEnd(lastEnd);
  }, [lastEnd]);

  useLayoutEffect(() => {
    let live = true;
    const active = currentTeamTerminal();
    if (active && (!here(active.preview) || member === active.preview.expectedMemberId)) { setPhase('ended'); return; }
    setPhase('loading'); setProblem(null); setNeedsGrant(false);
    if (active && member === undefined) {
      window.studio.teamConnections().then(
        rows => { if (live) setMember(rows.find(row => row.workspaceId === workspaceId)?.memberId ?? null); },
        reason => { if (live) { clear(); setProblem(teamTerminalProblem(reason)); } });
      return () => { live = false; };
    }
    if (active) discardTeamTerminal();
    const unsubscribe = window.studio.onTeamTerminalEvent(event => {
      if (!live || event.type !== 'ended' || !reserved.current || !sameTerminal(reserved.current, event)) return;
      clear();
      setEnded({ target: terminalTarget(event), reason: event.reason, exitCode: event.exitCode });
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
        if (!live) return releaseTerminal(value);
        reserved.current = terminalTarget(value);
        setPreview(value); setPhase('ready');
      } catch (reason) {
        if (!live) return;
        const problem = teamTerminalProblem(reason);
        // Only offer the team rights route when that specific member still
        // belongs to the project and the server confirms the missing grant.
        if (problem === 'access') {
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
        if (live) { clear(); setProblem(problem); }
      }
    }
    void read();
    return () => {
      live = false; unsubscribe();
      if (reserved.current) releaseTerminal(reserved.current);
      reserved.current = null;
    };
  }, [workspaceId, projectId, refresh, !elsewhere, member]);

  async function start() {
    if (!preview || !confirmed || !reserved.current || currentTeamTerminal()) return;
    clear(); setEnded(null); setProblem(null); setStopFailed(false);
    setMember(preview.expectedMemberId);
    await startTeamTerminal(preview, shell);
  }

  async function stop() {
    setStopFailed(false);
    setStopFailed(!await stopTeamTerminal());
  }

  const failed = ended && (ended.reason === 'revoked' || ended.reason === 'failed');
  const endText = ended && (ended.problem ? teamProblemText(language, ended.problem) : teamTerminalEnd(language, ended.reason, ended.exitCode));
  const other = elsewhere && projects?.find(item => item.workspaceId === elsewhere.preview.workspaceId && item.projectId === elsewhere.preview.projectId);
  return <section className="standard-page command-terminal-page team-terminal" aria-label={t('teamTerminal')}>
    <div className="view-header"><div><h2>{viewName('terminal', language)}</h2>
      <p>{t('private')}</p>
    </div></div>
    {(problem || failed || stopFailed) && <p className="inline-error" role="alert">
      {stopFailed ? t('stopFailed') : problem ? teamProblemText(language, problem) : endText}</p>}
    {endText && !failed && !run && <p role="status">{endText}</p>}
    {needsGrant && <p role="status">{t('needsGrant')}</p>}
    {run ? <section className="command-terminal-screen" aria-label={tx('Befehlsterminal')}>
      <div className="command-terminal-screen-header">
        <div><strong>{names[run.shell]}</strong><span>{t('startFolder')} · <bdi>{run.preview.checkoutPath}</bdi></span></div>
        <button type="button" className="secondary-button small" disabled={run.phase === 'stopping'} onClick={() => void stop()}>
          <CircleStop size={15} aria-hidden="true" />{run.phase === 'starting' ? t('cancel') : tx('Stoppen')}</button>
      </div>
      {run.phase === 'running' ? <Suspense fallback={<p role="status">{tx('Terminal wird geladen…')}</p>}>
        <SessionTerminal session={{ id: run.preview.terminalId, state: 'running', output: run.output }} ariaLabel={t('teamTerminal')}
          onInput={async (id, data) => {
            const target = currentTeamTerminal()?.preview;
            if (target?.terminalId !== id) return;
            try { await window.studio.writeTeamTerminal({ ...terminalTarget(target), data }); }
            catch (reason) { throw Error(teamProblemText(language, teamTerminalProblem(reason))); }
          }}
          onResize={async (id, cols, rows) => {
            const target = currentTeamTerminal()?.preview;
            if (target?.terminalId === id) await window.studio.resizeTeamTerminal({ ...terminalTarget(target), cols, rows });
          }} />
      </Suspense> : <p role="status">{t(run.phase === 'starting' ? 'checkingAgain' : 'stopping')}</p>}
      {run.phase === 'running' && <TerminalHeightHandle language={language} />}
    </section> : elsewhere ? <section className="command-terminal-intro team-terminal-elsewhere" aria-label={t('elsewhere')}>
      <TerminalSquare size={22} aria-hidden="true" />
      <div>
        <h3>{other ? <bdi>{other.projectName}</bdi> : t('elsewhere')}</h3>
        <p>{t('elsewhereWhy')}</p>
        <p className="command-terminal-cwd"><FolderOpen size={16} aria-hidden="true" /><code><bdi>{elsewhere.preview.checkoutPath}</bdi></code></p>
        <div className="team-terminal-actions">
          {other && onOpenProject && <button className="secondary-button" type="button" onClick={() => onOpenProject(other)}>
            {t('openProject')}<ArrowRight size={15} aria-hidden="true" /></button>}
          <button className="text-button" type="button" disabled={elsewhere.phase === 'stopping'} onClick={() => void stop()}>
            {tx('Stoppen')}</button>
        </div>
      </div>
    </section> : phase === 'loading' ? <p role="status">{t('checking')}</p> : phase === 'ready' && preview ? <>
      <div className="command-terminal-start">
        <div className="team-terminal-folder">
          <strong>{t('folder')}</strong>
          <p className="command-terminal-cwd"><FolderOpen size={16} aria-hidden="true" />
            <code><bdi>{preview.checkoutPath}</bdi></code></p>
          <span>{t('head')} <code title={preview.localCommit}>{preview.localCommit.slice(0, 12)}</code>
            {preview.baseCommit && preview.baseCommit !== preview.localCommit &&
              <> · <span className="team-terminal-base">{t('otherBase')} <code title={preview.baseCommit}>{preview.baseCommit.slice(0, 12)}</code></span></>}
          </span>
        </div>
        <label>{t('shell')}<select aria-label={tx('Shell auswählen')} value={shell}
          onChange={event => { setShell(event.target.value as CommandShell); setConfirmed(false); }}>
          <option value="powershell">{names.powershell}</option><option value="cmd">{names.cmd}</option>
        </select></label>
        <label className="team-terminal-confirm"><input type="checkbox" checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)} />{t('confirm')}</label>
        <button type="button" className="primary-button" disabled={!confirmed} onClick={() => void start()}>
          <Play size={15} aria-hidden="true" />{tx('Terminal starten')}</button>
      </div>
      <div className="command-terminal-intro"><TerminalSquare size={22} aria-hidden="true" /><div>
        <h3>{t('own')}</h3>
        <p>{t('rights')}</p>
        <p>{t('teamStays')}</p>
      </div></div>
    </> : <div className="team-terminal-actions">
      <button className="secondary-button" type="button" onClick={() => { setEnded(null); setRefresh(count => count + 1); }}>
        <RefreshCw size={15} aria-hidden="true" />{t('recheck')}</button>
      {own ? <button className="text-button" type="button" disabled={own.phase === 'stopping'} onClick={() => void stop()}>{tx('Stoppen')}</button>
        : needsGrant && onOpenTeam ? <button className="text-button" type="button" onClick={onOpenTeam}>{t('openTeam')}</button>
        : <button className="text-button" type="button" onClick={onOpenAgents}>{t('openAgents')}</button>}
    </div>}
  </section>;
}
