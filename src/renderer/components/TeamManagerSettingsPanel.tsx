import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import type { TeamManagerSettings, TeamManagerInitiative } from '../../main/team-manager-settings';
import type { AgentPreset, ColumnEffort } from '../../shared/types';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const initiativeLabels: Record<TeamManagerInitiative, string> = {
  attentive: 'Aufmerksam', balanced: 'Ausgewogen', quiet: 'Zurückhaltend',
};

export function TeamManagerSettingsPanel({ workspaceId, isOwner }: { workspaceId: string; isOwner: boolean }) {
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
  const executableAgent = !agentId || agents.some((item) => item.id === agentId && item.kind === 'codex');

  useEffect(() => {
    let active = true;
    viewGeneration.current += 1;
    setSaved(null); setBusy(false); setError(''); setNotice('');
    void window.studio.teamManagerSettings(workspaceId).then((value) => {
      if (!active) return;
      setSaved(value); setAgentId(value.agentId ?? ''); setModel(value.model ?? '');
      setEffort(value.effort ?? ''); setInitiative(value.initiative);
      setMemberQuestionsEnabled(value.memberQuestionsEnabled === true);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    if (isOwner) void window.studio.agents().then((items) => {
      if (active) setAgents(items.filter((item) => item.enabled));
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; viewGeneration.current += 1; };
  }, [workspaceId, isOwner]);

  const save = async () => {
    if (!currentSaved || !isOwner || busy) return;
    const generation = viewGeneration.current;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await window.studio.saveTeamManagerSettings({
        workspaceId, expectedRevision: currentSaved.revision, agentId: agentId || null,
        model: agentId ? model.trim() || null : null, effort: agentId ? effort || null : null,
        initiative, memberQuestionsEnabled: Boolean(agentId && memberQuestionsEnabled),
      });
      window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed', { detail: { workspaceId } }));
      if (generation !== viewGeneration.current) return;
      setSaved(next); setAgentId(next.agentId ?? ''); setModel(next.model ?? '');
      setEffort(next.effort ?? ''); setInitiative(next.initiative);
      setMemberQuestionsEnabled(next.memberQuestionsEnabled === true);
      setNotice('Auswahl gespeichert. Der Manager startet dadurch noch nicht.');
    } catch (reason) { if (generation === viewGeneration.current) setError(messageOf(reason)); }
    finally { if (generation === viewGeneration.current) setBusy(false); }
  };

  return <details className="team-manager-settings">
    <summary><span>Team-Manager</span><small>{currentSaved?.agentName ? <AgentIdentity name={currentSaved.agentName} kind={currentSaved.agentKind} agent={agents.find((item) => item.id === currentSaved.agentId)} role="management" /> : 'Noch kein Agent gewählt'} · {initiativeLabels[currentSaved?.initiative ?? 'attentive']}</small></summary>
    <div className="team-manager-settings-body">
      <p>Ein Manager-Profil für das ganze Team. Antworten sind derzeit nur mit Codex CLI ausführbar; ausgewählte Teamnachrichten können an dessen Modellanbieter gehen. Agentenläufe und Freigaben bleiben getrennt.</p>
      {!currentSaved && !error ? <p>Lade Einstellung …</p> : null}
      {currentSaved && isOwner ? <>
        <div className="team-manager-fields">
          <label>Agent<select value={agentId} onChange={(event) => {
            const id = event.currentTarget.value;
            setAgentId(id); setModel(agents.find((item) => item.id === id)?.model ?? ''); setEffort('');
            if (!id) setMemberQuestionsEnabled(false);
          }}><option value="">Kein Agent</option>{agentId && !agents.some((item) => item.id === agentId) ?
            <option value={agentId} disabled>{currentSaved.agentName ?? 'Nicht verfügbar'} (nicht ausführbar)</option> : null}{agents.map((item) =>
            <option key={item.id} value={item.id} disabled={item.kind !== 'codex'}>{agentOptionLabel(item, 'management')}{item.kind !== 'codex' ? ' · nur Codex ausführbar' : ''}</option>)}</select></label>
          <label>Modell<input value={model} disabled={!agentId} maxLength={200} onChange={(event) => setModel(event.currentTarget.value)} placeholder="CLI-Standard" /></label>
          <label>Effort<select value={effort} disabled={!agentId} onChange={(event) => setEffort(event.currentTarget.value as ColumnEffort | '')}>
            <option value="">CLI-Standard</option>{(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const).map((value) =>
              <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Aufmerksamkeit<select value={initiative} onChange={(event) => setInitiative(event.currentTarget.value as TeamManagerInitiative)}>
            {Object.entries(initiativeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <label className="team-manager-member-questions"><input type="checkbox" checked={memberQuestionsEnabled}
          disabled={!agentId || !executableAgent || busy}
          onChange={(event) => setMemberQuestionsEnabled(event.currentTarget.checked)} />
          <span>Mitglieder mit Planungsrecht dürfen den Manager ausdrücklich zu einer Teamnachricht befragen (höchstens 20 gestartete Versuche je 24 Stunden und Mitglied; auch fehlgeschlagene Versuche zählen).
            Der Aufruf nutzt die Codex CLI auf diesem Host und kann Modellkosten verursachen. Die CLI kann dabei lokale Dateien lesen.
            Frage und Antwort sind im Team sichtbar.</span></label>
        <button type="button" className="secondary-button" disabled={busy || !executableAgent} onClick={() => void save()}>{busy ? 'Speichert …' : 'Auswahl speichern'}</button>
        {!executableAgent ? <p role="status">Dieses Manager-Profil kann nicht starten. Wähle Codex CLI oder deaktiviere den Manager.</p> : null}
      </> : currentSaved ? <p>Ausgewählt: {currentSaved.agentName ? <AgentIdentity name={currentSaved.agentName} kind={currentSaved.agentKind} role="management" /> : 'kein Agent'}{currentSaved.model ? ` · ${currentSaved.model}` : ''}{currentSaved.effort ? ` · ${currentSaved.effort}` : ''} · {initiativeLabels[currentSaved.initiative]}. {currentSaved.memberQuestionsEnabled ? 'Mitglieder mit Planungsrecht dürfen den Manager ausdrücklich befragen.' : 'Mitgliederfragen sind nicht freigegeben.'} Nur der Team-Owner kann diese Auswahl ändern.</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <p className="team-manager-limitation">Kartenthemen im menschlichen Teamgespräch sind verfügbar. Die Manager-Auswahl startet noch keine automatischen Nachrichten oder Kalenderaktionen.</p>
    </div>
  </details>;
}
