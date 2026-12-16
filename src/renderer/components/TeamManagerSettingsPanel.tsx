import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, X } from 'lucide-react';
import './team-manager-settings.css';
import type { TeamManagerSettings, TeamManagerInitiative } from '../../main/team-manager-settings';
import type { AgentPreset, ColumnEffort } from '../../shared/types';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const initiativeLabels: Record<TeamManagerInitiative, string> = {
  attentive: 'Aufmerksam', balanced: 'Ausgewogen', quiet: 'Zurückhaltend',
};

interface SettingsProps {
  workspaceId: string;
  expectedMemberId?: string;
  isOwner: boolean;
  localOwner?: boolean;
  profiles?: AgentPreset[];
  suggestedAgent?: AgentPreset;
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export function TeamManagerSettingsPanel({ workspaceId, expectedMemberId, isOwner, localOwner = isOwner, profiles, suggestedAgent,
  onSaved, onBusyChange }: SettingsProps) {
  const [saved, setSaved] = useState<TeamManagerSettings | null>(null);
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentId, setAgentId] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<ColumnEffort | ''>('');
  const [initiative, setInitiative] = useState<TeamManagerInitiative>('attentive');
  const [memberQuestionsEnabled, setMemberQuestionsEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const viewGeneration = useRef(0);
  const currentSaved = saved?.workspaceId === workspaceId ? saved : null;
  const canEdit = isOwner && localOwner && currentSaved?.repliesSupported !== false;
  const choices = profiles ? profiles.filter((item) => item.enabled) : agents;
  // Only the live profile editor supplies updated local names. The team owns its saved identity.
  const savedProfile = profiles?.find((item) => item.id === currentSaved?.agentId);
  const executableAgent = !agentId || choices.some((item) => item.id === agentId && item.kind === 'codex');
  const hasCodex = choices.some((item) => item.kind === 'codex');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId: string; source?: object }>).detail;
      if (detail?.workspaceId === workspaceId && detail.source !== viewGeneration) setRefresh((n) => n + 1);
    };
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => window.removeEventListener('branchloom:team-manager-settings-changed', changed);
  }, [workspaceId]);

  useEffect(() => {
    let active = true;
    viewGeneration.current += 1;
    setSaved(null); setAgents([]); setBusy(false); setError(''); setNotice('');
    void (expectedMemberId ? window.studio.teamManagerSettings(workspaceId, expectedMemberId) : window.studio.teamManagerSettings(workspaceId)).then((value) => {
      if (!active) return;
      const suggested = suggestedAgent?.enabled && suggestedAgent.kind === 'codex' && suggestedAgent.id !== value.agentId
        ? suggestedAgent : null;
      setSaved(value); setAgentId(suggested?.id ?? value.agentId ?? ''); setModel((suggested ? suggested.model : value.model) ?? '');
      setEffort(suggested ? '' : value.effort ?? ''); setInitiative(value.initiative);
      setMemberQuestionsEnabled(!suggested && value.memberQuestionsEnabled === true);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    if (isOwner && localOwner && !profiles) void window.studio.agents().then((items) => {
      if (active) setAgents(items.filter((item) => item.enabled));
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; viewGeneration.current += 1; };
  }, [workspaceId, expectedMemberId, isOwner, localOwner, Boolean(profiles), suggestedAgent?.id, refresh]);

  const save = async () => {
    if (!currentSaved || !canEdit || !executableAgent || busy) return;
    const generation = viewGeneration.current;
    setBusy(true); onBusyChange?.(true); setError(''); setNotice('');
    try {
      const next = await window.studio.saveTeamManagerSettings({
        workspaceId, expectedMemberId, expectedRevision: currentSaved.revision, agentId: agentId || null,
        model: agentId ? model.trim() || null : null, effort: agentId ? effort || null : null,
        initiative, memberQuestionsEnabled: Boolean(agentId && memberQuestionsEnabled),
      });
      window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed', { detail: { workspaceId, source: viewGeneration } }));
      if (generation !== viewGeneration.current) return;
      setSaved(next); setAgentId(next.agentId ?? ''); setModel(next.model ?? '');
      setEffort(next.effort ?? ''); setInitiative(next.initiative);
      setMemberQuestionsEnabled(next.memberQuestionsEnabled === true);
      setNotice('Auswahl gespeichert. Der Manager startet dadurch noch nicht.');
      onSaved?.();
    } catch (reason) { if (generation === viewGeneration.current) setError(messageOf(reason)); }
    finally { if (generation === viewGeneration.current) setBusy(false); onBusyChange?.(false); }
  };

  const unavailable = currentSaved?.repliesSupported === false;
  const content = <div className="team-manager-settings-body">
      {unavailable ? <p>Auf diesem Teamserver ist kein Agent für Antworten eingerichtet. Das Teamgespräch funktioniert weiterhin.</p>
        : isOwner && !localOwner ? <p>Die Auswahl erfolgt auf dem Gerät, das dieses Team hostet.</p>
        : <p>Dieses Profil beantwortet Fragen in allen Projekten des Teams. Nur „Manager fragen“ fordert eine Antwort an. „Senden“ schreibt ins Teamgespräch.</p>}
      {!currentSaved && !error ? <p>Lade Einstellung …</p> : null}
      {currentSaved && canEdit ? <>
        <div className="team-manager-fields">
          <label>Festes Agentenprofil<select value={agentId} disabled={busy} onChange={(event) => {
            const id = event.currentTarget.value;
            setAgentId(id); setModel(choices.find((item) => item.id === id)?.model ?? ''); setEffort('');
            if (id !== agentId) setMemberQuestionsEnabled(false);
          }}><option value="">Kein Agent</option>{agentId && !choices.some((item) => item.id === agentId) ?
            <option value={agentId} disabled>{currentSaved.agentName ?? 'Nicht verfügbar'} (nicht ausführbar)</option> : null}{choices.map((item) =>
            <option key={item.id} value={item.id} disabled={item.kind !== 'codex'}>{agentOptionLabel(item)}{item.kind !== 'codex' ? ' · nur Codex ausführbar' : ''}</option>)}</select></label>
          <label>Modell<input value={model} disabled={!agentId || busy} maxLength={200} onChange={(event) => setModel(event.currentTarget.value)} placeholder="CLI-Standard" /></label>
          <label>Denkaufwand<select value={effort} disabled={!agentId || busy} onChange={(event) => setEffort(event.currentTarget.value as ColumnEffort | '')}>
            <option value="">CLI-Standard</option>{(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const).map((value) =>
              <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Aufmerksamkeit<select disabled={busy} value={initiative} onChange={(event) => setInitiative(event.currentTarget.value as TeamManagerInitiative)}>
            {Object.entries(initiativeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        {!hasCodex ? <p role="status">Unter „Agenten“ kannst du ein Codex-CLI-Profil anlegen oder aktivieren. Nur aktivierte Codex-Profile können im Team antworten.</p> : null}
        <label className="team-manager-member-questions"><input type="checkbox" checked={memberQuestionsEnabled}
          disabled={!agentId || !executableAgent || busy}
          onChange={(event) => setMemberQuestionsEnabled(event.currentTarget.checked)} />
          <span><strong>Fragen von Mitgliedern erlauben</strong>
            <small>Mit Planungsrecht sind höchstens 20 gestartete Versuche je 24 Stunden und Mitglied möglich. Bitte beachte, dass auch fehlgeschlagene Versuche zählen.</small></span></label>
        <p>Die Codex CLI des Hosts kann lokale Dateien lesen und Modellkosten verursachen. Die Frage und die Antwort sehen alle Projektmitglieder.</p>
        {!executableAgent ? <p role="status">Dieses Manager-Profil kann nicht starten. Wähle Codex CLI oder deaktiviere den Manager.</p> : null}
        <button type="button" className="primary-button" disabled={busy || !executableAgent || (!hasCodex && !currentSaved.agentId)} onClick={() => void save()}>{busy ? 'Speichert …' : 'Auswahl speichern'}</button>
      </> : currentSaved && !unavailable && !isOwner ? <p>{currentSaved.agentId && currentSaved.memberQuestionsEnabled ? 'Mitglieder mit Planungsrecht dürfen den Manager befragen.' : 'Mitgliederfragen sind nicht freigegeben.'} Nur der Team-Owner kann die Auswahl ändern.</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </div>;
  if (onSaved) return content;
  return <details className="team-manager-settings">
    <summary><span className="manager-picker-title"><Bot size={17} aria-hidden="true" />Team-Manager</span>
      <small>{currentSaved?.agentName ? <><AgentIdentity name={savedProfile?.name ?? currentSaved.agentName}
        kind={savedProfile?.kind ?? currentSaved.agentKind ?? agents.find((item) => item.id === currentSaved.agentId)?.kind} role="management" />
        {(savedProfile?.enabled ?? currentSaved.agentEnabled) === false && ' · deaktiviert'}</>
        : error ? 'Auswahl nicht verfügbar' : !currentSaved ? 'Wird geladen…' : 'Noch kein Agent gewählt'}</small>
      <span className="team-manager-edit">{canEdit ? currentSaved?.agentId ? 'Profil ändern' : 'Profil wählen' : 'Details'}<ChevronDown size={15} aria-hidden="true" /></span>
    </summary>
    {content}
  </details>;
}

export function TeamManagerDialog({ workspaceId, expectedMemberId, onClose, suggestedAgent }: { workspaceId: string; expectedMemberId?: string; onClose: () => void; suggestedAgent?: AgentPreset }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="team-manager-dialog" aria-label="Team-Manager festlegen"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2>Team-Manager festlegen</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label="Schließen" onClick={onClose}><X size={18} /></button>
    </header>
    <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={expectedMemberId} isOwner suggestedAgent={suggestedAgent} onBusyChange={setBusy} onSaved={onClose} />
  </dialog>;
}
