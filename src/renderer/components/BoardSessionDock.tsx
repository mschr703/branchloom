import { heldRunLabel } from './UsageLimit';
import { languageLocale, type LanguagePreference } from '../language';
import { boardLabels, boardCount } from '../board-language';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, ChevronDown, Eye, Terminal } from 'lucide-react';
import type { ProjectSnapshot, Session } from '../../shared/types';
import type { SessionRunEvidence } from '../../shared/session-evidence';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { WorkflowRunEvidence } from '../../shared/workflow-evidence';
import { observedSessionActivity, observedSessionSteps, readableSessionOutput } from '../activity-transcript';
import { cardWorkflowSignal } from '../board-workflow-signals';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { agentCardHistory, sessionAttention, workflowAttentionForSession } from '../session-dock-model';
import { boardPreferenceStorage, readAgentBarOpen, saveAgentBarOpen } from '../board-view-preference';
import { useSessionInputMode } from '../session-input-mode';
import './board-session-dock.css';

interface Props {
  language?: LanguagePreference;
  snapshot: ProjectSnapshot;
  onOpenSession: (cardId: string, sessionId: string) => void;
  memberActivity?: HostedTeamMemberActivity | null;
  memberActivityError?: boolean;
  onOpenMemberCard?: (cardId: string) => void;
  onShowCard?: (cardId: string) => void;
  onOpenTeamCard?: (cardId: string) => void;
  onOpenQaReport?: (cardId: string, reportId: string) => void;
  teamPresence?: TeamPresenceMember[];
  workflowEvidence?: Record<string, WorkflowRunEvidence>;
  /** Someone asked for the runs just now. */
  startOpen?: boolean;
}

/** Quote recorded output only. Structured protocol frames belong in the full session. */
export function sessionOutputPreview(output: string, maxLines = 3, maxChars = 480): string {
  return readableSessionOutput(output).split('\n').map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !/^\s*\{\s*"type"\s*:/.test(line))
    .slice(-maxLines).join('\n').slice(-maxChars);
}

export function BoardSessionDock({ language = 'de', snapshot, onOpenSession, memberActivity = null,
  memberActivityError = false, onOpenMemberCard, onShowCard, onOpenTeamCard, onOpenQaReport,
  teamPresence = [], workflowEvidence = {}, startOpen = false }: Props) {
  const t = boardLabels(language);
  const stateLabel = (session: Session) => heldRunLabel(language, session) ?? t(session.state === 'running' ? 'running' : session.state === 'failed' ? 'error' : session.state === 'stopped' ? 'stoppedState' : 'exited');
  const outputTime = (session: Session) => session.lastOutputAt && Number.isFinite(Date.parse(session.lastOutputAt))
    ? new Date(session.lastOutputAt).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' }) : null;
  const running = snapshot.sessions.filter((session) => session.state === 'running').sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = [...snapshot.sessions].filter((session) => session.state !== 'running')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt)).slice(0, 3);
  const [agentFilter, setAgentFilter] = useState('all');
  const [followAgentId, setFollowAgentId] = useState<string | null>(null);
  const followedLatest = followAgentId ? [...snapshot.sessions].filter((session) => session.agentId === followAgentId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] : null;
  const baseVisible = agentFilter === 'all' ? [...running, ...recent]
    : [...snapshot.sessions].filter((session) => session.agentId === agentFilter)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3);
  const visible = followedLatest && !baseVisible.some((session) => session.id === followedLatest.id)
    ? [...baseVisible, followedLatest] : baseVisible;
  const [expanded, setExpanded] = useState(() => startOpen || readAgentBarOpen(boardPreferenceStorage()));
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'local' | 'team'>('all');
  const [detailTab, setDetailTab] = useState<'result' | 'cards' | 'team' | 'notices'>('result');
  const [evidenceRefresh, setEvidenceRefresh] = useState(0);
  const [runEvidence, setRunEvidence] = useState<{ sessionId: string; value: SessionRunEvidence | null; error: boolean } | null>(null);
  const followedCardId = useRef<string | null>(null);
  const agentOptions = [...new Set(snapshot.sessions.map((session) => session.agentId))].map((id) => {
    const agent = snapshot.agents.find((item) => item.id === id);
    return { id, label: agent ? agentOptionLabel(agent, agent.role, language) : t('unknownAgent') };
  });
  const agentOptionKey = agentOptions.map((agent) => agent.id).join('|');
  const filtered = agentFilter === 'all' ? visible : visible.filter((session) => session.agentId === agentFilter);
  const selected = (followAgentId ? filtered.find((session) => session.id === followedLatest?.id) : null)
    ?? filtered.find((session) => session.id === selectedSessionId) ?? filtered[0] ?? null;
  const selectedCard = selected ? snapshot.cards.find((card) => card.id === selected.cardId) : null;
  const selectedAgent = selected ? snapshot.agents.find((agent) => agent.id === selected.agentId) : null;
  const selectedInputMode = useSessionInputMode(snapshot.project.id, selected, selectedAgent?.kind);
  const excerpt = selected ? sessionOutputPreview(selected.output, 9, 1500) : '';
  const latestActivity = selected ? observedSessionActivity(selected.output) : null;
  const selectedOutputTime = selected ? outputTime(selected) : null;
  const recentSteps = selected ? observedSessionSteps(selected.output) : [];
  const selectedColumn = selectedCard ? snapshot.columns.find((column) => column.id === selectedCard.columnId) : null;
  const selectedSignal = selectedCard ? cardWorkflowSignal(selectedCard.id, snapshot.workflows, workflowEvidence, language) : null;
  const attention = selected ? sessionAttention(selected, null, false, language)
    ?? workflowAttentionForSession(selected, snapshot.workflows, workflowEvidence, language) : null;
  const history = selected ? agentCardHistory(snapshot.sessions, snapshot.cards, selected.agentId) : [];
  const boardViewers = teamPresence.filter((member) => member.view === 'board');
  const cardViewers = selectedCard ? boardViewers.filter((member) => member.cardId === selectedCard.id) : [];
  const memberRuns = [...(memberActivity?.runs ?? []), ...(memberActivity?.recent ?? [])];
  const localSummary = t('localSummary', running.length, recent.length);
  const reports = boardCount(language, 'reports', memberRuns.length, memberActivity?.truncated);
  const summary = memberActivity ? t('teamSummary', running.length, recent.length) + (memberRuns.length ? ' · ' + reports : '')
    : memberActivityError ? localSummary + ' · ' + t('teamUnavailable') : localSummary;
  const accessibleSummary = boardCount(language, 'localActive', running.length) + ', ' + boardCount(language, 'localRecent', recent.length);
  const accessibleTeamSummary = memberActivity && memberRuns.length ? ', ' + (language === 'de' && memberActivity.truncated ? reports.replace('+', ' oder mehr') : reports)
    : memberActivityError && !memberActivity ? ', ' + t('teamUnavailable') : '';
  const showLocal = !memberActivity || sourceFilter !== 'team';
  const showTeam = Boolean(memberActivity && sourceFilter !== 'local');
  const fetchedRunEvidence = runEvidence?.sessionId === selected?.id ? runEvidence : null;
  const gitResult = selected?.state !== 'running' ? fetchedRunEvidence?.value?.gitResult : null;

  useEffect(() => { if (!memberActivity) setSourceFilter('all'); }, [memberActivity?.ownerMemberId]);
  useEffect(() => {
    if (agentFilter !== 'all' && !agentOptions.some((agent) => agent.id === agentFilter)) setAgentFilter('all');
  }, [agentFilter, agentOptionKey]);
  useEffect(() => {
    if (!followAgentId || !followedLatest || !onShowCard) return;
    if (followedCardId.current === followedLatest.cardId) return;
    followedCardId.current = followedLatest.cardId;
    onShowCard(followedLatest.cardId);
  }, [followAgentId, followedLatest?.cardId, onShowCard]);
  useEffect(() => {
    if (!expanded || !selected || detailTab !== 'result') return;
    let active = true;
    setRunEvidence(null);
    if (typeof window.studio?.sessionRunEvidence !== 'function') {
      setRunEvidence({ sessionId: selected.id, value: null, error: true });
      return;
    }
    void window.studio.sessionRunEvidence({ projectId: snapshot.project.id, sessionId: selected.id })
      .then((value) => {
        if (!active) return;
        const valid = value.sessionId === selected.id && value.projectId === snapshot.project.id && value.cardId === selected.cardId;
        setRunEvidence({ sessionId: selected.id, value: valid ? value : null, error: !valid });
      })
      .catch(() => { if (active) setRunEvidence({ sessionId: selected.id, value: null, error: true }); });
    return () => { active = false; };
  }, [snapshot.project.id, selected?.id, selected?.state, selected?.endedAt, detailTab, evidenceRefresh, expanded]);
  useEffect(() => {
    if (!expanded || !selected || typeof window.studio?.onSessionEvent !== 'function') return;
    return window.studio.onSessionEvent((event) => {
      if (event.type === 'evidence' && event.sessionId === selected.id && event.cardId === selected.cardId)
        setEvidenceRefresh((value) => value + 1);
    });
  }, [expanded, selected?.id, selected?.cardId]);

  return <section className="board-session-dock" aria-label={t('sessions')}>
    <button type="button" className="board-session-toggle" aria-expanded={expanded} aria-controls={expanded ? 'board-session-list' : undefined}
      aria-label={t('sessions') + ': ' + accessibleSummary + accessibleTeamSummary + '; ' + t(expanded ? 'collapse' : 'expand')}
      onClick={() => { setExpanded(!expanded); saveAgentBarOpen(boardPreferenceStorage(), !expanded); }}>
      <Terminal size={15} aria-hidden="true" />
      <span>{t('sessions')}</span>
      <strong>{summary}</strong>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {expanded ? <div id="board-session-list" className={`board-session-list board-session-workspace${memberActivity ? ' has-member-reports' : ''}`}>
      <div className="board-session-filters">
        <div className="board-session-scope" role="group" aria-label={t('source')}>
          {memberActivity ? <>
            <button type="button" aria-pressed={sourceFilter === 'all'} onClick={() => setSourceFilter('all')}>{t('all')}</button>
            <button type="button" aria-pressed={sourceFilter === 'local'} onClick={() => setSourceFilter('local')}>{t('local')}</button>
            <button type="button" aria-pressed={sourceFilter === 'team'} onClick={() => setSourceFilter('team')}>{t('team')}</button>
          </> : <>
            <button type="button" aria-pressed="true">{t('all')}</button>
            <button type="button" disabled title={t('noMapping')}>{t('mySessions')}</button>
            <button type="button" disabled title={t('missingRuns')}>{t('team')}</button>
          </>}
        </div>
        {showLocal ? <label>{t('agent')} <select aria-label={t('filterAgent')} value={agentFilter} onChange={(event) => { setAgentFilter(event.target.value); setFollowAgentId(null); followedCardId.current = null; setSelectedSessionId(null); }}>
          <option value="all">{t('allAgents')}</option>{agentOptions.map((agent) => <option key={agent.id} value={agent.id}>{agent.label}</option>)}
        </select></label> : null}
        {!memberActivity ? <span className="board-session-scope-note">{t('noMembers')}</span> : null}
      </div>
      {showLocal && visible.length ? <div className="board-session-layout">
        <div className="board-session-agent-list" aria-label={t('recentRuns')}>
          {filtered.map((session) => {
            const card = snapshot.cards.find((item) => item.id === session.cardId);
            const agent = snapshot.agents.find((item) => item.id === session.agentId);
            const activity = observedSessionActivity(session.output);
            const rowAttention = sessionAttention(session, null, false, language)
              ?? workflowAttentionForSession(session, snapshot.workflows, workflowEvidence, language);
            const lastOutputTime = outputTime(session);
            return <button type="button" key={session.id} className="board-session-agent" data-attention={rowAttention?.kind ?? undefined}
              aria-pressed={selected?.id === session.id} onClick={() => { setFollowAgentId(null); followedCardId.current = null; setSelectedSessionId(session.id); setDetailTab('result'); }}>
              <span className="board-session-agent-copy"><strong>{agent ? <AgentIdentity agent={agent} /> : t('unknownAgent')}</strong><small>#{card?.id.slice(0, 6) ?? '—'} · {snapshot.columns.find((column) => column.id === card?.columnId)?.name ?? t('missing')}</small><span className="board-session-agent-card">{card?.title ?? t('missingCard')}</span><span>{activity ?? (session.state === 'running' ? t('firstOutput') : t('noOutput'))}</span>{session.output ? <small className="board-session-output-time">{lastOutputTime ? <>{t('output')} <time dateTime={session.lastOutputAt!}>{lastOutputTime}</time></> : t('missingTime')}</small> : null}</span>
              <span className="board-session-agent-state">{rowAttention?.kind === 'review' || rowAttention?.kind === 'manual'
                ? <><AlertTriangle size={13} aria-hidden="true" /> {rowAttention.kind === 'review' ? t('reviewNeeded') : t('manualOpen')}</>
                : stateLabel(session)}</span>
            </button>;
          })}
          {!filtered.length ? <p className="board-session-empty">{t('noVisibleRun')}</p> : null}
        </div>
        {selected ? <><section className="board-session-detail" aria-label={t('selectedRun')}>
          <header><div><span className="board-session-source">{selectedAgent ? <AgentIdentity agent={selectedAgent} /> : t('unknownAgent')} · {selectedAgent?.kind ?? 'CLI'} · #{selectedCard?.id.slice(0, 6) ?? '—'}</span><strong>{selectedCard?.title ?? t('missingCard')}</strong><span>{selectedColumn?.name ?? t('cardUnavailable')} · {stateLabel(selected)} · {Number.isNaN(Date.parse(selected.startedAt)) ? t('unknownStart') : t('started') + new Date(selected.startedAt).toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' })}</span></div>
            {selectedCard ? <button type="button" title={selected.state === 'running' && selectedInputMode === 'interactive' ? t('openActive') : undefined}
              onClick={() => onOpenSession(selectedCard.id, selected.id)}>{selected.state === 'running' && selectedInputMode === 'interactive' ? t('guide') : t('openSession')}</button> : null}</header>
          {selectedCard ? <div className="board-session-follow"><span>{t('currentCard')} <strong>#{selectedCard.id.slice(0, 6)} · {selectedCard.title}</strong></span>
            <button type="button" aria-pressed={followAgentId === selected.agentId} onClick={() => { const enable = followAgentId !== selected.agentId; followedCardId.current = enable ? selectedCard.id : null; setFollowAgentId(enable ? selected.agentId : null); setSelectedSessionId(null); if (enable) onShowCard?.(selectedCard.id); }}>{followAgentId === selected.agentId ? t('following') : t('follow')}</button>
            <button type="button" disabled={!onShowCard} onClick={() => onShowCard?.(selectedCard.id)}>{t('showCard')}</button></div> : null}
          {attention ? <div className="board-session-attention" data-kind={attention.kind}><strong>{attention.title}</strong><span>{attention.detail}</span><small>{attention.next}</small></div> : null}
          <div className="board-session-now" aria-label={t('recentActivity')}>
            <span className={'board-session-running state-' + selected.state} aria-hidden="true" />
            <div><small>{t('recorded')}</small><strong>{latestActivity ?? (selected.state === 'running' ? t('firstOutput') : t('noOutput'))}</strong></div>
          </div>
          <details className="board-session-timeline">
            <summary className="board-session-timeline-heading"><strong>{t('timeline')}</strong><small>{selected.output ? selectedOutputTime ? <>{t('lastOutput')} <time dateTime={selected.lastOutputAt!}>{selectedOutputTime}</time></> : t('missingTime') : stateLabel(selected)}</small></summary>
            <ol>
              <li><time dateTime={selected.startedAt}>{Number.isNaN(Date.parse(selected.startedAt)) ? '—' : new Date(selected.startedAt).toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' })}</time><span>{t('processStarted')}</span></li>
              {recentSteps.length ? recentSteps.map((step, index) => <li key={`${index}-${step}`} className={index === recentSteps.length - 1 ? 'is-latest' : undefined}><span aria-label={t('noTime')}>—</span><span>{step}</span></li>)
                : <li><span aria-label={t('noTime')}>—</span><span>{selected.state === 'running' ? t('firstOutput') : t('noOutput')}</span></li>}
              {selected.endedAt && selected.state !== 'running' ? <li><time dateTime={selected.endedAt}>{Number.isNaN(Date.parse(selected.endedAt)) ? '—' : new Date(selected.endedAt).toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' })}</time><span>{selected.state === 'exited' ? t('processEnded') : selected.state === 'failed' ? t('failed') : t('stopped')}</span></li> : null}
            </ol>
            <p>{t('timeNote')}</p>
          </details>
          <details className="board-session-raw"><summary>{t('showOutput')}</summary><pre role="log" aria-live="off" aria-label={t('latestOutput')}>{excerpt || (selected.state === 'running' ? t('noneYet') : t('noneSaved'))}</pre></details>
        </section>
        <aside className="board-session-context" aria-label={t('context')}>
          <nav aria-label={t('sessionDetail')}>{([['result', t('result')], ['cards', t('cards')], ['team', t('team')], ['notices', t('notices')]] as const).map(([id, label]) => <button key={id} type="button" aria-current={detailTab === id ? 'page' : undefined} onClick={() => setDetailTab(id)}>{label}</button>)}</nav>
          {detailTab === 'result' ? <div className="board-session-context-body"><h3>{t('resultContext')}</h3><p>{selected.state === 'running' ? t('stillRunning') : selected.state === 'exited' ? t('checkDiff') : t('unverified')}</p>{selectedSignal ? <><h4>{t('workflowAll')}</h4><p>{selectedSignal.summary}</p></> : null}
            {gitResult ? <div className="board-session-git-result">
              <h4>{t('gitState')}</h4>
              <p>{gitResult.fileCount === 0 ? t('noChanges')
                : t('observedFiles', boardCount(language, 'paths', gitResult.fileCount), t(gitResult.git.scope === 'card-worktree' ? 'cardTree' : 'checkout'))}</p>
              {gitResult.files.length ? <ul>{gitResult.files.map((file) => <li key={file}><code title={file}>{file}</code></li>)}</ul> : null}
              {gitResult.truncated ? <small>{t('morePaths')}</small> : null}
              <small>{t('asOf')} <time dateTime={gitResult.git.checkedAt}>{new Date(gitResult.git.checkedAt).toLocaleString(languageLocale(language))}</time>. {gitResult.preexistingChanges === null ? t('initialStateUnknown') + ' ' : gitResult.preexistingChanges ? t('preexisting') : ''}{t('snapshotHint')}</small>
              {selectedCard ? <button type="button" onClick={() => onOpenSession(selectedCard.id, selected.id)}>{t('openDiff')}</button> : null}
            </div> : null}
            {fetchedRunEvidence?.value?.linkedQa.length ? <div className="board-session-linked-qa">
              <div><h4>{t('browserQA')}</h4>
                <button type="button" onClick={() => setEvidenceRefresh((value) => value + 1)}>{t('refresh')}</button></div>
              <ul>{fetchedRunEvidence.value.linkedQa.map((qa) => <li key={qa.reportId} data-status={qa.status}>
                <span><strong>{qa.status !== 'passed' ? <AlertTriangle size={12} aria-hidden="true" /> : null}
                  {qa.status === 'passed' ? t('qaPassed') : qa.status === 'failed' ? t('qaFailed') : t('qaError')}</strong>
                  <small>{Number.isFinite(Date.parse(qa.endedAt))
                    ? <time dateTime={qa.endedAt}>{new Date(qa.endedAt).toLocaleString(languageLocale(language))}</time> : t('unknownTime')}
                    {' · '}{qa.viewportWidth} × {qa.viewportHeight}</small></span>
                <button type="button" disabled={!onOpenQaReport}
                  onClick={() => onOpenQaReport?.(selected.cardId, qa.reportId)}>{t('openReport')}</button>
              </li>)}</ul>
              <p>{t('manualReports')}</p>
            </div> : null}
            {!fetchedRunEvidence ? <p role="status">{t('loadingEvidence')}</p>
              : fetchedRunEvidence.error ? <p role="status">{t('noEvidence')}</p>
                : !fetchedRunEvidence.value?.linkedQa.length ? <p>{t('noReport')}</p> : null}
            <p className="board-session-evidence-note">{t('evidenceNote')}</p>
          </div> : null}
          {detailTab === 'cards' ? <div className="board-session-context-body"><h3>{t('agentCards')}</h3><ol className="board-session-history">{history.map(({ card, session }) => <li key={session.cardId}><button type="button" disabled={!card || !onShowCard} onClick={() => card && onShowCard?.(card.id)}><strong>{card?.title ?? t('missingCard')}</strong><small>#{session.cardId.slice(0, 6)} · {new Date(session.startedAt).toLocaleString(languageLocale(language))} · {stateLabel(session)}</small></button></li>)}</ol><p>{t('followHint')}</p></div> : null}
          {detailTab === 'team' ? <div className="board-session-context-body"><h3>{t('teamOnBoard')}</h3>{cardViewers.length ? <><strong>{boardCount(language, 'viewing', cardViewers.length)}</strong><ul className="board-session-presence">{cardViewers.map((member) => <li key={member.memberId}><Eye size={14} aria-hidden="true" />{member.displayName} {t('cardOpened')}</li>)}</ul></> : null}{boardViewers.filter((member) => member.cardId !== selectedCard?.id).length ? <ul className="board-session-presence">{boardViewers.filter((member) => member.cardId !== selectedCard?.id).map((member) => <li key={member.memberId}><Eye size={14} aria-hidden="true" />{member.displayName} {t('viewingBoard')}</li>)}</ul> : !cardViewers.length ? <p>{onOpenTeamCard ? t('nobody') : t('noPresence')}</p> : null}<p className="board-session-evidence-note">{t('presenceNote')}</p>{selectedCard && onOpenTeamCard ? <button type="button" onClick={() => onOpenTeamCard(selectedCard.id)}>{t('teamDiscuss')}</button> : null}</div> : null}
          {detailTab === 'notices' ? <div className="board-session-context-body"><h3>{t('runNotices')}</h3>{attention ? <><div className="board-session-notice"><Bell size={14} aria-hidden="true" /><strong>{attention.title}</strong></div><p>{attention.detail}</p><p>{attention.next}</p></> : <p>{t('noNotices')}</p>}<p className="board-session-evidence-note">{t('bell')}</p></div> : null}
        </aside></> : null}
      </div> : showLocal ? <p className="board-session-empty">{memberActivity ? t('noLocalSessions') : t('noSessions')}</p> : null}
      {showTeam && (memberRuns.length > 0 || sourceFilter === 'team') ? <div className="board-session-member-reports" aria-label={t('memberRuns')}>
        <div className="board-session-member-heading"><strong>{t('reportedBy')}</strong><span>{t('asOf')} {new Date(memberActivity!.observedAt).toLocaleTimeString(languageLocale(language), { hour: '2-digit', minute: '2-digit' })}</span></div>
        {memberRuns.length ? <div className="board-session-member-list">{memberRuns.map((run) => {
          const card = snapshot.cards.find((item) => item.id === run.cardId);
          const state = run.state === 'succeeded' ? t('successReported')
            : run.state === 'failed' ? t('failureReported')
              : memberRunReportLabel(run.state, run.updatedAt, memberActivity!.observedAt,
                'stopRequestedAt' in run ? run.stopRequestedAt : null, language);
          const freshness = run.state === 'succeeded' || run.state === 'failed' ? 'fresh'
            : memberRunFreshness(run.state, run.updatedAt, memberActivity!.observedAt);
          const reportedAt = Number.isFinite(Date.parse(run.updatedAt))
            ? new Date(run.updatedAt).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' }) : t('unknown');
          return <button key={run.runId} type="button" className="board-session-member-row"
            disabled={!card || !onOpenMemberCard} onClick={() => onOpenMemberCard?.(run.cardId)}
            aria-label={t('openReported', card?.title ?? t('cardUnavailable'), run.actorName, state, reportedAt)}>
            <span className="board-session-member-marker" data-freshness={freshness} aria-hidden="true" />
            <span className="board-session-member-copy"><strong>{card?.title ?? t('cardUnavailable')}</strong><small>{run.actorName}</small></span>
            <span className="board-session-member-state">{state}<small>{run.state === 'succeeded' || run.state === 'failed' ? t('reportedEnd') : t('lastReport')}{reportedAt}</small></span>
          </button>;
        })}</div> : <p className="board-session-empty">{t('emptyReports')}</p>}
        {memberActivity?.truncated ? <p className="board-session-member-note">{t('reportLimit')}</p> : null}
        <p className="board-session-member-note">{t('reportHint')}</p>
      </div> : null}
      {memberActivityError ? <p className="board-session-member-note" role="status">{t('unavailableNow')}</p> : null}
    </div> : null}
  </section>;
}
