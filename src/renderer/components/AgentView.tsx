import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, FileCode2, Pencil, Plus, Radar, RefreshCw, Settings2, Terminal } from 'lucide-react';
import type { AgentCapability, AgentCapabilityEvidence, AgentDetection, AgentPreset, ProjectSnapshot } from '../../shared/types';
import type { AgentCardMetadataAudit } from '../../shared/agent-card-metadata';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { AGENT_KIND_NAMES, AgentIdentity, AgentProviderMark, agentOptionLabel, agentRoleName } from './AgentIdentity';
import { AgentProfileFields, agentProfileInput, emptyAgentDraft as emptyDraft, type AgentProfileDraft as Draft } from './AgentProfileFields';
import { ApiContractPanel } from './ApiContractPanel';
import './agent-overview.css';
import { ConversationAssignments, type OpenConversation } from './ConversationAssignments';
import { AgentAssignments, projectAgentAssignments } from './AgentAssignments';
import { TeamManagerDialog, TeamManagerSettingsPanel } from './TeamManagerSettingsPanel';
import type { Mutate } from './shared';

interface Props { snapshot: ProjectSnapshot; mutate: Mutate; onOpenBrowserSettings?: () => void; onOpenConversation?: OpenConversation }
const CAPABILITIES: Array<{ id: AgentCapability; label: string; evidence: string; empty: string }> = [
  { id: 'start', label: 'Start', evidence: 'Lokaler PTY-Prozess gestartet', empty: 'Noch kein Kartenlauf belegt' },
  { id: 'input', label: 'Eingabe', evidence: 'Eingabe an laufendes PTY geschrieben', empty: 'Noch keine manuelle Eingabe belegt' },
  { id: 'stop', label: 'Stopp', evidence: 'Prozessende nach Stopp beobachtet', empty: 'Noch kein beendeter Stopp belegt' },
  { id: 'resume', label: 'Resume', evidence: 'Codex-Resume-Aufruf gestartet', empty: 'Noch kein Resume-Aufruf belegt' },
];

export function AgentCapabilityRows({ agent, evidence }: { agent: AgentPreset; evidence: AgentCapabilityEvidence[] }) {
  return <div className="agent-capability-list" aria-label={`Fähigkeitsbelege für ${agent.name}`}>
    {CAPABILITIES.map(({ id, label, evidence: proven, empty }) => {
      const item = evidence.find((entry) => entry.agentId === agent.id && entry.capability === id);
      const unsupported = id === 'resume' && agent.kind !== 'codex';
      return <div className="agent-capability-row" key={id}>
        <strong>{label}</strong>
        <span>{unsupported ? 'Für diesen Adapter derzeit nicht implementiert' : item ? proven : empty}</span>
        <small>{unsupported ? '—' : item ? <time dateTime={item.observedAt} title={`Sitzung ${item.sessionId}`}>{new Date(item.observedAt).toLocaleString('de-DE')}</time> : 'Offen'}</small>
      </div>;
    })}
  </div>;
}

export function diagnosticHint(item: AgentDetection): string {
  switch (item.status) {
    case 'missing': return `„${item.command}“ wurde nicht gefunden. CLI installieren oder den Programmpfad im Agentenprofil korrigieren; danach erneut prüfen.`;
    case 'timeout': return `Die lokale Versionsprüfung wurde nach ${item.kind === 'antigravity' ? '20' : '8'} Sekunden beendet. Prüfe die CLI im Terminal und starte die Erkennung erneut.`;
    case 'error': return 'Die lokale Versionsprüfung schlug fehl. Prüfe die CLI im Terminal und starte die Erkennung erneut.';
    case 'found': return 'Programm gefunden. Eigene CLIs werden aus Sicherheitsgründen erst beim bewussten Kartenstart ausgeführt.';
    case 'ready': return 'CLI-Version geprüft. Die Anmeldung und ein Modellaufruf wurden nicht geprüft.';
  }
}

export function DiagnosticStatus({ item }: { item: AgentDetection }) {
  const label = item.status === 'ready' ? 'CLI geprüft' : item.status === 'found' ? 'CLI gefunden' : item.status === 'missing' ? 'CLI fehlt' : item.status === 'timeout' ? 'Zeitlimit' : 'Prüfung fehlgeschlagen';
  return <span className={item.available ? 'available-badge' : 'unavailable-badge'}>{item.available && <Check size={12} />}{label}</span>;
}

export function agentProfileSummary(agent: AgentPreset, check?: AgentDetection): string {
  if (!agent.enabled) return 'Profil deaktiviert';
  if (!check) return 'Profil aktiviert · CLI noch nicht geprüft';
  if (check.status === 'missing') return 'Profil aktiviert · CLI fehlt · Start derzeit unmöglich';
  if (!check.available) return 'Profil aktiviert · CLI-Prüfung fehlgeschlagen · Start derzeit unmöglich';
  if (check.status === 'found') return 'Profil aktiviert · CLI gefunden · Anmeldung ungeprüft';
  return 'Profil aktiviert · CLI-Version geprüft · Anmeldung ungeprüft';
}

export function AgentView(props: Props) {
  return <LocalAgentView key={props.snapshot.project.id} {...props} />;
}

function LocalAgentView({ snapshot, mutate, onOpenBrowserSettings, onOpenConversation }: Props) {
  const assignments = useMemo(() => projectAgentAssignments(snapshot), [snapshot]);
  const proof = useRef<HTMLDetailsElement>(null);
  const [managerChoice, setManagerChoice] = useState('');
  const proposedManager = snapshot.agents.find(item => item.id === managerChoice && item.kind === 'codex' && item.enabled);
  const [detections, setDetections] = useState<AgentDetection[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState('');
  const [evidence, setEvidence] = useState<AgentCapabilityEvidence[]>([]);
  const [evidenceError, setEvidenceError] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState(snapshot.agents[0]?.id ?? '');
  const [draft, setDraft] = useState<Draft | null>(null);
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

  async function detect() {
    setDetecting(true); setDetectError('');
    void refreshEvidence();
    try { setDetections(await window.studio.detectAgents()); }
    catch (reason) { setDetectError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setDetecting(false); }
  }
  useEffect(() => { void detect(); }, []);
  useEffect(() => { if (!snapshot.agents.some((agent) => agent.id === selectedAgentId)) setSelectedAgentId(snapshot.agents[0]?.id ?? ''); }, [snapshot.agents, selectedAgentId]);

  function edit(agent: AgentPreset) { setDraft({ ...agent, argumentsText: agent.args.join('\n') }); }
  function fromDetection(detection: AgentDetection) {
    setDraft({ ...emptyDraft, name: AGENT_KIND_NAMES[detection.kind], kind: detection.kind, command: detection.command });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const saved = await mutate(() => window.studio.saveAgent(agentProfileInput(draft)));
    if (saved) { setDraft(null); void detect(); }
  }

  return <div className="standard-page agent-overview">
    <header className="view-header agent-overview-heading">
      <div><h2>Agenten</h2><p>Profile auf diesem Gerät und ihre Aufgaben in <strong>{snapshot.project.name}</strong></p></div>
      <button className="primary-button" type="button" onClick={() => setDraft({ ...emptyDraft })}>
        <Plus size={16} aria-hidden="true" /> Agent anlegen</button>
    </header>
    {snapshot.team && <TeamManagerSettingsPanel key={snapshot.team.workspaceId}
      workspaceId={snapshot.team.workspaceId} isOwner profiles={snapshot.agents} />}
    <ConversationAssignments projectId={snapshot.project.id} agents={snapshot.agents} onOpen={onOpenConversation} />
    <section className="agent-project-profiles" aria-label="Profile und Projekteinsatz">
      <div className="agent-profiles-head"><h3>Gespeicherte Profile</h3>
        <button className="text-button" type="button" aria-label="Erkennung erneut starten"
          disabled={detecting} onClick={() => void detect()}>
          <RefreshCw size={15} aria-hidden="true" className={detecting ? 'spin' : ''} />
          {detecting ? 'Prüfe Programme …' : 'Programme prüfen'}
        </button>
      </div>
      {detectError && <p className="inline-error" role="alert">{detectError}</p>}
      {snapshot.agents.length ? <ul className="agent-profile-list">{snapshot.agents.map(agent => {
        const check = detections.find(item => item.profileId === agent.id);
        return <li key={agent.id}>
          <div className="agent-profile-description">
            <button type="button" className="preset-item" onClick={() => edit(agent)}
              aria-label={`Profil „${agent.name}“ bearbeiten`}>
              <AgentIdentity agent={agent} /><Pencil size={14} aria-hidden="true" />
            </button>
            <p>{AGENT_KIND_NAMES[agent.kind]} · {agentRoleName(agent.role)}{agent.model && ` · ${agent.model}`}</p>
            <span className="agent-profile-state" title={agentProfileSummary(agent, check)}>
              {!agent.enabled ? 'Deaktiviert' : check ? <DiagnosticStatus item={check} /> : 'Programm ungeprüft'}
            </span>
            {agent.enabled && check && !check.available && <small>{diagnosticHint(check)}</small>}
          </div>
          <AgentAssignments rows={assignments.get(agent.id)} />
          <div className="agent-profile-actions">
            {snapshot.team && agent.enabled && agent.kind === 'codex' && <button className="text-button" type="button"
              aria-haspopup="dialog" onClick={() => setManagerChoice(agent.id)}>
              <Bot size={15} aria-hidden="true" /> Als Manager wählen</button>}
            <button className="text-button" type="button" onClick={() => {
              setSelectedAgentId(agent.id);
              if (proof.current) {
                proof.current.open = true;
                proof.current.querySelector('select')?.focus();
                proof.current.scrollIntoView?.({ block: 'nearest' });
              }
            }}>Nachweise ansehen</button>
          </div>
        </li>;
      })}</ul> : <p className="agent-empty">Noch kein Profil gespeichert. Wähle unten ein erkanntes Programm oder lege einen Agenten an.</p>}
      <p className="agent-local-hint">Die Programmprüfung bestätigt weder eine Anmeldung noch den Zugriff auf ein Modell.</p>
    </section>
    <details className="agent-disclosure" open={!snapshot.agents.length}>
      <summary><Radar size={17} aria-hidden="true" /><span>Programme auf diesem Gerät</span>
        <small>Erkannte CLIs einrichten</small></summary>
      <div className="agent-detected-programs">
        {detecting && !detections.length && <p role="status">Suche nach CLIs …</p>}
        {!detecting && !detectError && !detections.length && <p>Keine Programme erkannt.</p>}
        {detections.filter(item => !item.profileId).map(item => <div key={item.kind}>
          <AgentProviderMark kind={item.kind} />
          <div><strong>{AGENT_KIND_NAMES[item.kind]}</strong>
            <p>{item.version || item.command}</p><small>{diagnosticHint(item)}</small>
          </div>
          <DiagnosticStatus item={item} />
          {item.available && <button className="text-button" type="button" onClick={() => fromDetection(item)}>Einrichten</button>}
        </div>)}
      </div>
    </details>
    <details className="agent-disclosure">
      <summary><Settings2 size={17} aria-hidden="true" /><span>Projektrechte</span>
        <small>Priorität, Labels und Browserzugriff</small></summary>
    <section className="agent-metadata-policy" aria-label="Agentenrechte für Kartenmetadaten">
      <div className="agent-metadata-policy-head"><div><h3>Priorität und Labels durch Agenten</h3><p>Nur für dieses Projekt. Ein laufender Kartenagent erhält bei erlaubter Einstellung einen lokalen, auf seine Karte begrenzten Schreibweg. Änderungen bleiben mit Sitzung und Begründung nachvollziehbar.</p></div><label className="agent-metadata-toggle"><input type="checkbox" checked={metadataEnabled === true} disabled={metadataEnabled === null || metadataPending} onChange={(event) => void setMetadataPermission(event.target.checked)} /><span>Agenten dürfen ändern</span></label></div>
      {metadataError ? <p className="inline-error" role="alert">{metadataError}</p> : null}
      {metadataAvailable === false ? <p className="agent-metadata-unavailable" role="status">Der lokale Metadaten-Dienst ist gerade nicht verfügbar. Die Projektfreigabe bleibt gespeichert; Agenten können damit erst nach einem erfolgreichen Neustart Kartenwerte ändern.</p> : null}
      {metadataAudit.length > 0 ? <details className="agent-metadata-history"><summary>Agentenänderungen · {metadataAudit.length}</summary><ol>{metadataAudit.slice(0, 10).map((item) => <li key={item.id}><time dateTime={item.changedAt}>{new Date(item.changedAt).toLocaleString('de-DE')}</time><strong><AgentIdentity agentId={item.agentId} name={item.agentName} /></strong><span>{snapshot.cards.find((card) => card.id === item.cardId)?.title ?? 'Karte'}</span><small>Priorität: {CARD_PRIORITIES.find((entry) => entry.value === item.beforePriority)?.label} → {CARD_PRIORITIES.find((entry) => entry.value === item.afterPriority)?.label}; Labels: {item.beforeLabels.join(', ') || 'keine'} → {item.afterLabels.join(', ') || 'keine'}</small><p>{item.reason}</p><small>Sitzung {item.sessionId}</small></li>)}</ol></details> : <p className="agent-metadata-empty">Noch keine Agentenänderungen an Priorität oder Labels.</p>}
    </section>
    <p className="panel-subtitle">Lesende lokale Browserprüfungen werden pro Projekt unter Einstellungen freigegeben. <button className="text-button" type="button" onClick={onOpenBrowserSettings} disabled={!onOpenBrowserSettings}>Browser-Einstellungen öffnen</button></p>
    </details>
    <details className="agent-disclosure" ref={proof}>
      <summary><Terminal size={17} aria-hidden="true" /><span>Fähigkeitsbelege</span>
        <small>Was hat Branchloom bei Kartenläufen beobachtet?</small></summary>
      <div className="agent-capability-panel">
      <p className="panel-subtitle">Hier siehst du die protokollierten Aktionen eines Profils auf diesem Gerät.
        Ein gestarteter Terminalprozess (PTY) sagt nichts darüber aus, ob das Modell geantwortet hat.
        „Resume“ protokolliert den Versuch, eine frühere Sitzung fortzusetzen.</p>
      {evidenceError ? <p className="inline-error" role="alert">{evidenceError}</p> : null}
      {snapshot.agents.length ? <><label className="agent-capability-select">Fähigkeitsbelege anzeigen für<select value={selectedAgentId} onChange={(event) => setSelectedAgentId(event.target.value)}>{snapshot.agents.map((agent) => <option key={agent.id} value={agent.id}>{agentOptionLabel(agent)}</option>)}</select></label>
        {snapshot.agents.filter((agent) => agent.id === selectedAgentId).map((agent) => <AgentCapabilityRows key={agent.id} agent={agent} evidence={evidence} />)}</> : <p className="list-empty">Erst ein Agentenprofil anlegen.</p>}
      </div>
    </details>
    <details className="agent-disclosure">
      <summary><FileCode2 size={17} aria-hidden="true" /><span>Gemeinsamer API-Vertrag</span>
        <small>Datenformat vereinbaren und Beispielantworten prüfen</small></summary>
      <ApiContractPanel projectId={snapshot.project.id} cards={snapshot.cards} />
    </details>
    <p className="agent-local-hint">CLI-Agenten können Dateien im Projektordner ändern und das Netzwerk nutzen. Verwende nur vertrauenswürdige Programme und Modelle.</p>
    {snapshot.team && proposedManager && <TeamManagerDialog key={snapshot.team.workspaceId}
      workspaceId={snapshot.team.workspaceId} suggestedAgent={proposedManager} onClose={() => setManagerChoice('')} />}
    {draft ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null); }}>
      <form className="dialog" onSubmit={(event) => void save(event)}>
        <div className="dialog-heading"><div><small>Agentenprofil</small><h2>{draft.id ? 'Agent bearbeiten' : 'Agent anlegen'}</h2></div><button className="icon-button" type="button" onClick={() => setDraft(null)} aria-label="Schließen">×</button></div>
        <AgentProfileFields draft={draft} onChange={setDraft} />
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setDraft(null)}>Abbrechen</button><button className="primary-button" type="submit">Speichern</button></div>
      </form>
    </div> : null}
  </div>;
}
