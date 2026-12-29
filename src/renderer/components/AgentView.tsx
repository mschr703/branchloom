import { languageLocale, type LanguagePreference } from '../language';
import { RoleLibraryPanel } from './RoleLibraryPanel';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useEscape } from '../use-escape';
import { cardDetailLabels } from './card-detail-language';
import { agentLabels } from './agent-language';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, FileCode2, Pencil, Plus, Radar, RefreshCw, RotateCcw, Settings2, Terminal, Trash2, X } from 'lucide-react';
import type { AgentCapability, AgentCapabilityEvidence, AgentDetection, AgentPreset, ProjectSnapshot } from '../../shared/types';
import { canAdvise } from '../../shared/advice';
import { agentPrograms } from '../../shared/agent-program';
import { keptAgents, type AgentUse } from '../../shared/agent-removal';
import type { AgentCardMetadataAudit } from '../../shared/agent-card-metadata';
import { boardLabels } from '../board-language';
import type { LibraryTarget } from '../team-extensions';
import { AGENT_KIND_NAMES, agentKindName, AgentIdentity, AgentProviderMark, agentOptionLabel, agentRoleName } from './AgentIdentity';
import { AgentProfileFields, agentProfileInput, emptyAgentDraft as emptyDraft, type AgentProfileDraft as Draft } from './AgentProfileFields';
import { ApiContractPanel } from './ApiContractPanel';
import './agent-overview.css';
import { ReviewSkills } from './ReviewSkills';
import { ConversationAssignments, type OpenConversation } from './ConversationAssignments';
import { AgentAssignments, projectAgentAssignments } from './AgentAssignments';
import { AgentProgramHelp } from './AgentProgramHelp';
import { profileRights } from '../../shared/agent-run-rights';
import { runRightsLine, runRightsText } from './agent-run-rights-language';
import { TeamManagerDialog, TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import type { Mutate } from './shared';

interface Props { fromWorkflow?: { agentId?: string; back: () => void }; libraryTarget?: LibraryTarget; snapshot: ProjectSnapshot; mutate: Mutate; onOpenBrowserSettings?: () => void; onOpenConversation?: OpenConversation }
export function AgentCapabilityRows({ agent, evidence }: { agent: AgentPreset; evidence: AgentCapabilityEvidence[] }) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const capabilities: Array<{ id: AgentCapability; label: string; evidence: string; empty: string }> = [
    { id: 'start', label: t('launch'), evidence: t('started'), empty: t('noStart') },
    { id: 'input', label: t('input'), evidence: t('inputSent'), empty: t('noInput') },
    { id: 'stop', label: t('stop'), evidence: t('stopped'), empty: t('noStop') },
    { id: 'resume', label: t('resume'), evidence: t('resumed'), empty: t('noResume') },
  ];
  return <div className="agent-capability-list" aria-label={t('evidenceFor', agent.name)}>
    {capabilities.map(({ id, label, evidence: proven, empty }) => {
      const item = evidence.find((entry) => entry.agentId === agent.id && entry.capability === id);
      const unsupported = id === 'resume' && agent.kind !== 'codex';
      return <div className="agent-capability-row" key={id}>
        <strong>{label}</strong>
        <span>{unsupported ? t('unsupported') : item ? proven : empty}</span>
        <small>{unsupported ? '—' : item ? <time dateTime={item.observedAt} title={`${t('session')} ${item.sessionId}`}>{new Date(item.observedAt).toLocaleString(languageLocale(language))}</time> : t('pending')}</small>
      </div>;
    })}
  </div>;
}

export function diagnosticHint(item: AgentDetection, language: LanguagePreference = 'de'): string {
  const t = agentLabels(language);
  switch (item.status) {
    case 'missing': return t('missingHint', item.command);
    case 'timeout': return t('timeoutHint', item.kind === 'antigravity' ? '20' : '8');
    case 'error': return t('errorHint');
    case 'found': return t('foundHint');
    case 'ready': return t('readyHint');
  }
}

export function DiagnosticStatus({ item }: { item: AgentDetection }) {
  const t = agentLabels(useUiLanguage());
  const label = item.status === 'ready' ? t('checked') : item.status === 'found' ? t('found') : item.status === 'missing' ? t('missing') : item.status === 'timeout' ? t('timeout') : t('failure');
  return <span className={item.available ? 'available-badge' : 'unavailable-badge'}>{item.available && <Check size={12} />}{label}</span>;
}

export function agentProfileSummary(agent: AgentPreset, check?: AgentDetection, language: LanguagePreference = 'de'): string {
  const t = agentLabels(language);
  if (!agent.enabled) return t('disabledProfile');
  if (!check) return t('uncheckedProfile');
  if (check.status === 'missing') return t('missingProfile');
  if (!check.available) return t('failedProfile');
  if (check.status === 'found') return t('foundProfile');
  return t('readyProfile');
}

export function AgentView(props: Props) {
  return <LocalAgentView key={props.snapshot.project.id} {...props} />;
}

function LocalAgentView({ libraryTarget, fromWorkflow, snapshot, mutate, onOpenBrowserSettings, onOpenConversation }: Props) {
  const language = useUiLanguage();
  const t = agentLabels(language);
  const board = boardLabels(language);
  const agents = useMemo(() => keptAgents(snapshot.agents), [snapshot.agents]);
  const removed = snapshot.agents.filter(agent => agent.removed);
  const target = agents.find(agent => agent.id === fromWorkflow?.agentId);
  const returnButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnRequest = useRef(0);
  const back = fromWorkflow && <button type="button" className="text-button return-to-workflow"
    ref={returnButton} onClick={async () => {
      const button = returnButton.current, request = ++returnRequest.current;
      // Only standard commands can have a cached lookup. Refresh just the profile we opened.
      if (target?.enabled && Object.values(agentPrograms).some(item => item.command === target.command)) {
        try { await window.studio.locateAgents({ profileIds: [target.id], refresh: true }); }
        catch { /* The workflow will still do its own passive lookup. */ }
      }
      if (button && button === returnButton.current && request === returnRequest.current) fromWorkflow.back();
    }}>{cardDetailLabels(language)('backToWorkflow')}</button>;
  const [uses, setUses] = useState<AgentUse[]>([]);
  const [justRemoved, setJustRemoved] = useState('');
  const removedList = useRef<HTMLDetailsElement>(null);
  const assignments = useMemo(() => projectAgentAssignments(snapshot, language), [snapshot, language]);
  const proof = useRef<HTMLDetailsElement>(null);
  const [managerChoice, setManagerChoice] = useState('');
  const proposedManager = agents.find(item => item.id === managerChoice && canAdvise(item));
  const [detections, setDetections] = useState<AgentDetection[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [profileRevision, setProfileRevision] = useState(0);
  const [detectError, setDetectError] = useState('');
  const detectionRequest = useRef(0);
  const [evidence, setEvidence] = useState<AgentCapabilityEvidence[]>([]);
  const [evidenceError, setEvidenceError] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id ?? '');
  const [draft, setDraft] = useState<Draft | null>(null);
  useEscape(draft !== null, () => setDraft(null));
  const arriving = !!fromWorkflow;
  const afterEdit = useRef<'edit' | 'back' | null>(null);
  useEffect(() => {
    if (!arriving) return;
    const button = editButton.current ?? returnButton.current;
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: 'start' });
  }, [arriving, target?.id]);
  useEffect(() => {
    if (draft) {
      returnRequest.current++; // A late lookup must not close a newly opened editor.
      if (target && draft.id === target.id) afterEdit.current = 'edit';
      return;
    }
    if (!afterEdit.current) return;
    const button = afterEdit.current === 'back' ? returnButton.current : editButton.current;
    afterEdit.current = null;
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: 'nearest' });
  }, [draft, target?.id]);
  useEffect(() => {
    // Program details can make earlier rows taller after the first paint.
    const button = document.activeElement;
    if (button && (button === editButton.current || button === returnButton.current))
      button.scrollIntoView?.({ block: button === editButton.current ? 'start' : 'nearest' });
  }, [detections]);
  const [metadataEnabled, setMetadataEnabled] = useState<boolean | null>(null);
  const [metadataAvailable, setMetadataAvailable] = useState<boolean | null>(null);
  const [metadataAudit, setMetadataAudit] = useState<AgentCardMetadataAudit[]>([]);
  const [metadataError, setMetadataError] = useState('');
  const [metadataPending, setMetadataPending] = useState(false);

  useEffect(() => {
    let active = true;
    setMetadataEnabled(null);
    Promise.all([window.studio.agentCardMetadataEnabled(snapshot.project.id), window.studio.agentCardMetadataAvailable(), window.studio.agentCardMetadataAudit(snapshot.project.id)])
      .then(([enabled, available, audit]) => { if (active) { setMetadataEnabled(enabled); setMetadataAvailable(available); setMetadataAudit(audit); setMetadataError(''); } })
      .catch((reason: unknown) => { if (active) setMetadataError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [snapshot.project.id]);
  useEffect(() => {
    let active = true;
    window.studio.agentCardMetadataAudit(snapshot.project.id)
      .then((audit) => { if (active) setMetadataAudit(audit); })
      .catch(() => undefined);
    window.studio.agentCardMetadataAvailable()
      .then((available) => { if (active) setMetadataAvailable(available); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [snapshot.project.id, snapshot.cards]);

  async function setMetadataPermission(enabled: boolean) {
    setMetadataPending(true); setMetadataError('');
    try {
      const saved = await mutate(() => window.studio.setAgentCardMetadataEnabled({ projectId: snapshot.project.id, enabled }));
      if (saved !== null) setMetadataEnabled(saved);
    } catch (reason) { setMetadataError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setMetadataPending(false); }
  }

  async function refreshEvidence() {
    try { setEvidence(await window.studio.agentCapabilityEvidence()); setEvidenceError(''); }
    catch (reason) { setEvidenceError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function detect(version = false, refresh = true) {
    const request = ++detectionRequest.current;
    setDetecting(true); setDetectError('');
    void refreshEvidence();
    try {
      const next = version ? await window.studio.detectAgents() : await window.studio.locateAgents({ refresh });
      if (request === detectionRequest.current) {
        setDetections(next);
        if (refresh) setProfileRevision(value => value + 1);
      }
    } catch {
      if (request === detectionRequest.current) { setDetections([]); setDetectError(t('failure')); }
    } finally { if (request === detectionRequest.current) setDetecting(false); }
  }
  useEffect(() => { void detect(false, false); }, []);
  useEffect(() => { if (!agents.some((agent) => agent.id === selectedAgentId)) setSelectedAgentId(agents[0]?.id ?? ''); }, [agents, selectedAgentId]);

  function edit(agent: AgentPreset) { setUses([]); setDraft({ ...agent, argumentsText: agent.args.join('\n') }); }
  function fromDetection(detection: AgentDetection) {
    setDraft({ ...emptyDraft, name: AGENT_KIND_NAMES[detection.kind], kind: detection.kind, command: detection.command });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const saved = await mutate(() => window.studio.saveAgent(agentProfileInput(draft)));
    if (saved) {
      if (target && draft.id === target.id) afterEdit.current = 'back';
      setDraft(null);
      void detect();
    }
  }

  async function remove(id: string, name: string) {
    const result = await mutate(() => window.studio.removeAgent({ id }));
    if (!result) return;
    setUses(result.uses);
    if (!result.removed) return;
    setDraft(null); setJustRemoved(name);
    if (removedList.current) removedList.current.open = true;
  }

  return <div className="standard-page agent-overview">
    <header className="view-header agent-overview-heading">
      <div><h2>{t('agents')}</h2><p>{t('projectProfiles')} <strong>{snapshot.project.name}</strong></p></div>
      <button className="primary-button" type="button" onClick={() => setDraft({ ...emptyDraft })}>
        <Plus size={16} aria-hidden="true" /> {t('add')}</button>
    </header>
    {snapshot.team && <TeamManagerSettingsPanel key={snapshot.team.workspaceId}
      workspaceId={snapshot.team.workspaceId} isOwner profiles={agents} />}
    <ConversationAssignments projectId={snapshot.project.id} agents={agents} detections={detections}
      profileRevision={profileRevision} onOpen={onOpenConversation} />
    <RoleLibraryPanel reveal={libraryTarget?.panel === 'roles' ? libraryTarget : undefined} key={snapshot.project.id} projectId={snapshot.project.id} reload={profileRevision} />
    <ReviewSkills reveal={libraryTarget?.panel === 'skills' ? libraryTarget : undefined} projectId={snapshot.project.id} onDesignChange={() => setProfileRevision(value => value + 1)} />
    <section className="agent-project-profiles" aria-label={t('profiles')}>
      {!target && back}
      <div className="agent-profiles-head"><h3>{t('saved')}</h3>
        <button className="text-button" type="button" aria-label={t('detect')}
          disabled={detecting} onClick={() => void detect(true)}>
          <RefreshCw size={15} aria-hidden="true" className={detecting ? 'spin' : ''} />
          {detecting ? t('checking') : t('check')}
        </button>
      </div>
      {detectError && <p className="inline-error" role="alert">{detectError}</p>}
      {agents.length ? <ul className="agent-profile-list">{agents.map(agent => {
        const check = detections.find(item => item.profileId === agent.id && item.command === agent.command && item.kind === agent.kind);
        const rights = profileRights(agent);
        return <li key={agent.id}>
          <div className="agent-profile-description">
            <button type="button" className="preset-item" ref={target === agent ? editButton : undefined} onClick={() => edit(agent)}
              aria-label={t('editProfile', agent.name)}>
              <AgentIdentity agent={agent} /><Pencil size={14} aria-hidden="true" />
            </button>
            {target === agent && back}
            <p>{agentKindName(agent.kind, language)} · {agentRoleName(agent.role, language)}{agent.model && ` · ${agent.model}`}</p>
            <p className="agent-profile-rights" title={runRightsText(language, rights)}>{runRightsLine(language, rights)}</p>
            <span className="agent-profile-state" title={check?.available && agent.enabled ? check.version ?? undefined : agentProfileSummary(agent, check, language)}>
              {!agent.enabled ? t('disabled') : check ? <DiagnosticStatus item={check} /> : t('unchecked')}
            </span>
            {agent.enabled && check && !check.available && check.status !== 'missing' && <small>{diagnosticHint(check, language)}</small>}
            {assignments.has(agent.id) && <AgentAssignments rows={assignments.get(agent.id)} />}
          </div>
          {agent.enabled && check ? <AgentProgramHelp key={agent.kind + agent.command} item={check} detecting={detecting}
            onRecheck={detect} onPath={path => edit({ ...agent, command: path })} /> : <div />}
          <div className="agent-profile-actions">
            {snapshot.team && canAdvise(agent) && <button className="text-button" type="button"
              aria-haspopup="dialog" onClick={() => setManagerChoice(agent.id)}>
              <Bot size={15} aria-hidden="true" /> {t('manager')}</button>}
            <button className="text-button" type="button" onClick={() => {
              setSelectedAgentId(agent.id);
              if (proof.current) {
                proof.current.open = true;
                proof.current.querySelector('select')?.focus();
                proof.current.scrollIntoView?.({ block: 'nearest' });
              }
            }}>{t('viewEvidence')}</button>
          </div>
        </li>;
      })}</ul> : <p className="agent-empty">{t('empty')}</p>}
      <p className="sr-only" role="status">{justRemoved && t('removedNow', justRemoved)}</p>
      <details className="agent-removed" ref={removedList} hidden={!removed.length}>
        <summary>{t('removedList', removed.length)}</summary>
        <p>{t('removedHint')}</p>
        <ul>{removed.map(agent => <li key={agent.id}><AgentIdentity agent={agent} />
          <button type="button" className="text-button" aria-label={`${t('restore')}: ${agent.name}`} onClick={() => { setJustRemoved(''); void mutate(() => window.studio.restoreAgent({ id: agent.id })); }}>
            <RotateCcw size={14} aria-hidden="true" />{t('restore')}</button></li>)}</ul>
      </details>
      <p className="agent-local-hint">{t('boundary')} {t('signIn')}</p>
    </section>
    <details className="agent-disclosure" open={!agents.length}>
      <summary><Radar size={17} aria-hidden="true" /><span>{t('programs')}</span>
        <small>{t('setupDetected')}</small></summary>
      <div className="agent-detected-programs">
        {detecting && !detections.length && <p role="status">{t('looking')}</p>}
        {!detecting && !detectError && !detections.length && <p>{t('notFound')}</p>}
        {detections.filter(item => !item.profileId).map(item => <div key={item.kind}>
          <AgentProviderMark kind={item.kind} />
          <div><strong>{agentKindName(item.kind, language)}</strong>
            <p>{item.version || item.command}</p>
            <AgentProgramHelp item={item} detecting={detecting} onRecheck={detect}
              onPath={path => fromDetection({ ...item, command: path })} />
          </div>
          <DiagnosticStatus item={item} />
          {item.available && <button className="text-button" type="button" onClick={() => fromDetection(item)}>{t('setup')}</button>}
        </div>)}
      </div>
    </details>
    <details className="agent-disclosure">
      <summary><Settings2 size={17} aria-hidden="true" /><span>{t('rights')}</span>
        <small>{t('rightsNote')}</small></summary>
    <section className="agent-metadata-policy" aria-label={t('metadataRights')}>
      <div className="agent-metadata-policy-head"><div><h3>{t('metadata')}</h3><p>{t('metadataHint')}</p></div><label className="agent-metadata-toggle"><input type="checkbox" checked={metadataEnabled === true} disabled={metadataEnabled === null || metadataPending} onChange={(event) => void setMetadataPermission(event.target.checked)} /><span>{t('allow')}</span></label></div>
      {metadataError ? <p className="inline-error" role="alert">{shownFailure(language, metadataError)}</p> : null}
      {metadataAvailable === false ? <p className="agent-metadata-unavailable" role="status">{t('metadataUnavailable')}</p> : null}
      {metadataAudit.length > 0 ? <details className="agent-metadata-history"><summary>{t('history')} {metadataAudit.length}</summary><ol>{metadataAudit.slice(0, 10).map((item) => <li key={item.id}><time dateTime={item.changedAt}>{new Date(item.changedAt).toLocaleString(languageLocale(language))}</time><strong><AgentIdentity agentId={item.agentId} name={item.agentName} /></strong><span>{snapshot.cards.find((card) => card.id === item.cardId)?.title ?? t('card')}</span><small>{t('priority')} {board(item.beforePriority)} → {board(item.afterPriority)}{t('labels')} {item.beforeLabels.join(', ') || t('none')} → {item.afterLabels.join(', ') || t('none')}</small><p>{item.reason}</p><small>{t('session')} {item.sessionId}</small></li>)}</ol></details> : <p className="agent-metadata-empty">{t('noChanges')}</p>}
    </section>
    <p className="panel-subtitle">{t('browserHint')} <button className="text-button" type="button" onClick={onOpenBrowserSettings} disabled={!onOpenBrowserSettings}>{t('browser')}</button></p>
    </details>
    <details className="agent-disclosure" ref={proof}>
      <summary><Terminal size={17} aria-hidden="true" /><span>{t('evidence')}</span>
        <small>{t('observed')}</small></summary>
      <div className="agent-capability-panel">
      <p className="panel-subtitle">{t('evidenceNote')}</p>
      {evidenceError ? <p className="inline-error" role="alert">{shownFailure(language, evidenceError)}</p> : null}
      {agents.length ? <><label className="agent-capability-select">{t('showFor')}<select value={selectedAgentId} onChange={(event) => setSelectedAgentId(event.target.value)}>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agentOptionLabel(agent, agent.role, language)}</option>)}</select></label>
        {agents.filter((agent) => agent.id === selectedAgentId).map((agent) => <AgentCapabilityRows key={agent.id} agent={agent} evidence={evidence} />)}</> : <p className="list-empty">{t('createProfile')}</p>}
      </div>
    </details>
    <details className="agent-disclosure">
      <summary><FileCode2 size={17} aria-hidden="true" /><span>{t('api')}</span>
        <small>{t('apiHint')}</small></summary>
      <ApiContractPanel projectId={snapshot.project.id} cards={snapshot.cards} />
    </details>
    <p className="agent-local-hint">{t('trust')}</p>
    {snapshot.team && proposedManager && <TeamManagerDialog key={snapshot.team.workspaceId}
      workspaceId={snapshot.team.workspaceId} suggestedAgent={proposedManager} onClose={() => setManagerChoice('')} />}
    {draft ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null); }}>
      <form className="dialog" onSubmit={(event) => void save(event)}>
        <div className="dialog-heading"><h2>{draft.id ? t('edit') : t('add')}</h2><button className="icon-button" type="button" onClick={() => setDraft(null)} aria-label={t('close')}><X size={18} aria-hidden /></button></div>
        <AgentProfileFields draft={draft} onChange={setDraft} />
        {uses.length > 0 && <div className="agent-uses" role="alert"><p>{t('removeBlocked')}</p>
          <ul>{uses.map((use, index) => <li key={index}>{t(({ run: 'useRun', column: 'useColumn', workflow: 'useWorkflow' } as const)[use.kind])}: <strong>{use.name}</strong> · {use.project}</li>)}</ul></div>}
        <div className="dialog-actions">
          {draft.id && <button className="text-button agent-remove" type="button" onClick={() => void remove(draft.id!, draft.name)}><Trash2 size={15} aria-hidden="true" />{t('remove')}</button>}
          <button className="secondary-button" type="button" onClick={() => setDraft(null)}>{t('cancel')}</button><button className="primary-button" type="submit">{t('save')}</button></div>
      </form>
    </div> : null}
  </div>;
}
