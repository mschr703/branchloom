import { useUiLanguage } from '../ui-language';
import { shownFailure } from '../phrase-book';
import { teamManagerText } from './team-manager-language';
import { managerEntry } from './ManagerNavigation';
import { ManagerGap, useSwitchedOn } from './ManagerGap';
import { TeamManagerReason, teamManagerStop } from './TeamManagerReason';
import { AgentModelFields, AgentSetupLine, levelNeedsProof, useCodexModels } from './AgentSetup';
import { agentOptionLabel } from './AgentIdentity';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MemberManagerCard, type AskManager } from './TeamManagerCard';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { Bot, ChevronDown, X } from 'lucide-react';
import './team-manager-settings.css';
import type { TeamManagerSettings, TeamManagerInitiative } from '../../main/team-manager-settings';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import { canAdvise } from '../../shared/advice';

/** The host reports its profile model. This device only adds what it knows about the same local profile. */
export function teamManagerSetup(settings: TeamManagerSettings, profile?: Pick<AgentPreset, 'kind' | 'model'>) {
  const inherited = profile ? profile.model ?? null : settings.profileModel;
  return { name: settings.agentName ?? '', kind: profile?.kind ?? settings.agentKind, role: 'management' as const,
    model: settings.model ?? inherited, effort: settings.effort,
    ...(!settings.model && inherited && { modelFrom: 'profile' as const }) };
}

/** The agent that already answers this person in private on this device, with the same model and level. */
async function privateManager() {
  try {
    const [own, agents] = await Promise.all([window.studio.workflowAgentSettings(), window.studio.agents()]);
    return agents.some(agent => agent.id === own.agentId && canAdvise(agent)) ? { ...own, agentId: own.agentId! } : null;
  } catch { return null; }
}

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
interface SettingsProps {
  workspaceId: string;
  expectedMemberId?: string;
  isOwner: boolean;
  localOwner?: boolean;
  profiles?: AgentPreset[];
  suggestedAgent?: AgentPreset;
  /** Suggests this person's private manager while the team has none. */ suggestPrivate?: boolean;
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
  /** Opens the team chat with a question for the manager. */ onQuestion?: () => void;
  /** Name of the owner, if this device knows it. */ host?: string;
  /** Members who may let the team manager answer. */ hosts?: string[];
  /** This person's own conversation with the manager in this project. */ onAskPrivately?: AskManager;
  scope?: DeviceManagerScope;
  children?: ReactNode;
}

export function TeamManagerSettingsPanel({ workspaceId, expectedMemberId, isOwner, localOwner = isOwner, profiles, suggestedAgent, suggestPrivate,
  onSaved, onBusyChange, onQuestion, host, hosts, onAskPrivately, scope, children }: SettingsProps) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const initiativeLabels: Record<TeamManagerInitiative, string> = {
    attentive: t.attentive, balanced: t.balanced, quiet: t.quiet,
  };
  const [saved, setSaved] = useState<TeamManagerSettings | null>(null);
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentId, setAgentId] = useState('');
  const [fromPrivate, setFromPrivate] = useState('');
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
  const [known, switchedOn] = useSwitchedOn(profiles ?? agents);
  const choices = known.filter((item) => item.enabled);
  const savedAgent = known.find((item) => item.id === currentSaved?.agentId);
  // Only the live profile editor supplies updated local names. The team owns its saved identity.
  const savedProfile = profiles?.find((item) => item.id === currentSaved?.agentId);
  const executableAgent = !agentId || choices.some((item) => item.id === agentId && canAdvise(item));
  const canChoose = choices.some(canAdvise);
  const codex = useCodexModels(Boolean(canEdit && currentSaved));
  const selected = choices.find((item) => item.id === agentId);
  const levelBlocked = levelNeedsProof(selected, { model, effort }, currentSaved, codex.models);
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
    setSaved(null); setFromPrivate(''); setAgents([]); setBusy(false); setError(''); setNotice('');
    void (expectedMemberId ? window.studio.teamManagerSettings(workspaceId, expectedMemberId) : window.studio.teamManagerSettings(workspaceId)).then(async (value) => {
      const own = suggestPrivate && teamManagerStop(value) === 'unset' ? await privateManager() : null;
      if (!active) return;
      const suggested = suggestedAgent && canAdvise(suggestedAgent) && suggestedAgent.id !== value.agentId
        ? { agentId: suggestedAgent.id, model: null, effort: null } : own;
      setFromPrivate(own?.agentId ?? '');
      const shown = suggested ?? value;
      setSaved(value); setAgentId(shown.agentId ?? ''); setModel(shown.model ?? '');
      setEffort(shown.effort ?? ''); setInitiative(value.initiative);
      setMemberQuestionsEnabled(!suggested && value.memberQuestionsEnabled === true);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    if (isOwner && localOwner && !profiles) void window.studio.agents().then((items) => {
      if (active) setAgents(items);
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)); });
    return () => { active = false; viewGeneration.current += 1; };
  }, [workspaceId, expectedMemberId, isOwner, localOwner, Boolean(profiles), suggestedAgent?.id, suggestPrivate, refresh]);

  const save = async () => {
    if (!currentSaved || !canEdit || !executableAgent || levelBlocked || busy) return;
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
      setNotice(t.savedChoice);
      onSaved?.();
    } catch (reason) { if (generation === viewGeneration.current) setError(messageOf(reason)); }
    finally { if (generation === viewGeneration.current) setBusy(false); onBusyChange?.(false); }
  };

  const unavailable = currentSaved?.repliesSupported === false;
  const memberEntry = unavailable && !isOwner && !localOwner;
  const entry = managerEntry[language];
  const content = <div className="team-manager-settings-body">
      {memberEntry ? <>
        <p>{entry.explain}</p>
        {onQuestion && <button type="button" className="text-button" onClick={onQuestion}>{entry.chat}</button>}
      </> : unavailable ? <p>{t.noReplies}</p>
        : isOwner && !localOwner ? <p>{t.host}</p>
        : <p>{t.scope}</p>}
      {!currentSaved && !error ? <p>{t.loadingSettings}</p> : null}
      {currentSaved && canEdit ? <>
        {fromPrivate && agentId === fromPrivate && <p role="status">{t.fromPrivate}</p>}
        <div className="team-manager-fields">
          <label>{t.assigned}<select value={agentId} disabled={busy} onChange={(event) => {
            const id = event.currentTarget.value;
            setAgentId(id); setModel(''); setEffort('');
            if (id !== agentId) setMemberQuestionsEnabled(false);
          }}><option value="">{t.noAgent}</option>{agentId && !choices.some((item) => item.id === agentId) ?
            <option value={agentId} disabled>{currentSaved.agentName ?? t.missing} {t.notRunnable}</option> : null}{choices.map((item) =>
            <option key={item.id} value={item.id} disabled={!canAdvise(item)}>{agentOptionLabel(item, item.role, language)}{canAdvise(item) ? '' : ' ' + t.adviceOnly}</option>)}</select></label>
          <AgentModelFields profile={selected} model={model} effort={effort} codex={codex} disabled={busy}
            onModel={(model, effort) => { setModel(model); setEffort(effort); }} onEffort={setEffort} />
          <label>{t.initiative}<select disabled={busy} value={initiative} onChange={(event) => setInitiative(event.currentTarget.value as TeamManagerInitiative)}>
            {Object.entries(initiativeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        {known.length || executableAgent ? <ManagerGap agentId={agentId} agents={known}
          usable={choices.filter(canAdvise).map((item) => item.id)}
          disabled={busy} onChanged={(agent) => {
            switchedOn(agent);
            window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed', { detail: { workspaceId, source: viewGeneration } }));
          }} /> : <p role="status">{t.cannotRun}</p>}
        {!canChoose && !agentId ? <p role="status">{t.enableProfile}</p> : null}
        <label className="team-manager-member-questions"><input type="checkbox" checked={memberQuestionsEnabled}
          disabled={!agentId || !executableAgent || busy}
          onChange={(event) => setMemberQuestionsEnabled(event.currentTarget.checked)} />
          <span><strong>{t.allowQuestions}</strong>
            <small>{t.attempts}</small></span></label>
        <p>{t.hostWarning}</p>
        <button type="button" className="primary-button" disabled={busy || !executableAgent || levelBlocked || (!canChoose && !currentSaved.agentId)} onClick={() => void save()}>{busy ? t.saving : t.save}</button>
      </> : currentSaved && !unavailable && !isOwner ? teamManagerStop(currentSaved)
        ? <TeamManagerReason settings={currentSaved} owner={false} local={false} canPropose /> : <p>{currentSaved.memberQuestionsEnabled ? t.allowed : t.notAllowed} {t.ownerOnly}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    </div>;
  if (onSaved) return content;
  if (memberEntry && scope) return <MemberManagerCard scope={scope} host={host} hosts={hosts} onAsk={onAskPrivately} onAskInTeam={onQuestion}>{children}</MemberManagerCard>;
  return <details className="team-manager-settings">
    <summary><span className="manager-picker-title"><Bot size={17} aria-hidden="true" />{t.teamManager}</span>
      <small>{currentSaved?.agentName ? <><AgentSetupLine {...teamManagerSetup(currentSaved, savedAgent)}
        name={savedProfile?.name ?? currentSaved.agentName} />
        {(savedAgent?.enabled ?? currentSaved.agentEnabled) === false && ' ' + t.disabled}</>
        : error ? t.noChoice : !currentSaved ? t.loading : memberEntry ? entry.member : t.notSelected}</small>
      <span className="team-manager-edit">{canEdit ? currentSaved?.agentId ? t.changeProfile : t.choose : t.details}<ChevronDown size={15} aria-hidden="true" /></span>
    </summary>
    {content}
  </details>;
}

export function TeamManagerDialog({ workspaceId, expectedMemberId, onClose, suggestedAgent }: { workspaceId: string; expectedMemberId?: string; onClose: () => void; suggestedAgent?: AgentPreset }) {
  const t = teamManagerText[useUiLanguage()];
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="team-manager-dialog" aria-label={t.configure}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2>{t.configure}</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label={t.close} onClick={onClose}><X size={18} /></button>
    </header>
    <TeamManagerSettingsPanel workspaceId={workspaceId} expectedMemberId={expectedMemberId} isOwner suggestedAgent={suggestedAgent} suggestPrivate={!suggestedAgent} onBusyChange={setBusy} onSaved={onClose} />
  </dialog>;
}
