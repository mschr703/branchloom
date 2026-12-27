import { useEffect, useState } from 'react';
import { runRights } from '../../shared/agent-run-rights';
import { canUseStudio, type CardStudio, type ProjectStudio } from '../../shared/roblox-studio';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { withProgram } from './AgentIdentity';
import { CardStudioChoice, situation } from './RobloxStudio';
import { robloxStudioPhrases } from './roblox-studio-language';
import { startTargetText } from './start-target-language';
import { workCopy } from './work-chat-copy';

interface Readout {
  key: string;
  choice?: CardStudio;
  studio?: ProjectStudio;
  commands?: boolean;
  full?: boolean;
  failed?: boolean;
}

interface Options {
  language: LanguagePreference;
  projectId: string;
  cardId?: string;
  agent?: AgentPreset;
  active: boolean;
  reads: boolean;
  interactive?: boolean;
  /** A member starts in a separate checkout with the team runner's own sandbox. */
  member?: boolean;
  revision?: string;
  disabled: boolean;
  waitForSlot?: boolean;
  onAgent?: () => void;
  onSettings?: () => void;
  onChange?: () => void;
}

/** One destination for the card, work chat and the member's local start.
 * Inspecting it never chooses a profile, changes permissions or opens a game. */
export function useCardStartTarget({ language, projectId, cardId, agent, active, reads, interactive, member, revision, disabled, waitForSlot, onAgent, onSettings, onChange }: Options) {
  const t = startTargetText.speak(language), work = workCopy(language);
  const [known, setKnown] = useState<Readout>();
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  const kind = agent?.kind;
  const key = active && cardId && agent ? JSON.stringify([projectId, cardId, agent.id, kind, agent.args, reads, interactive, member, revision, refresh]) : '';
  useEffect(() => {
    if (!key || !cardId) { setKnown(undefined); return; }
    let live = true;
    const api = window.studio;
    const read = async () => {
      const [choice, commands, access] = await Promise.all([
        api.cardStudio?.({ projectId, cardId }),
        kind === 'claude' && !reads && !interactive && runRights({ kind, args: agent?.args ?? [] }, true).type === 'commands'
          ? api.claudeCommands?.(projectId) : undefined,
        kind === 'codex' && !reads && !interactive && !member ? api.projectCodexWorkflowAccess?.(projectId) : undefined,
      ]);
      if (!live) return;
      if (choice && (choice.projectId !== projectId || choice.cardId !== cardId)) throw Error();
      const studio = choice && choice.uses !== null ? await api.projectStudio({ projectId, look: choice.uses }) : undefined;
      if (studio && (studio.projectId !== projectId || !studio.place)) throw Error();
      if (live) setKnown({ key, choice, studio, commands: commands?.allowed, full: access?.mode === 'full' });
    };
    void read().catch(() => { if (live) setKnown({ key, failed: true }); });
    window.addEventListener('focus', reload);
    window.addEventListener('card-studio-changed', reload);
    return () => {
      live = false;
      window.removeEventListener('focus', reload);
      window.removeEventListener('card-studio-changed', reload);
    };
  }, [key]);
  const readout = known?.key === key ? known : undefined;
  const { choice, studio, commands, full } = readout ?? {};
  const uses = choice?.uses === true;
  const profile = agent && { kind: agent.kind, args: agent.args ?? [] };
  const supported = !!profile && canUseStudio(profile, !!commands, studio?.codex);
  const incompatible = uses && (reads || interactive || !supported);
  const unavailable = uses && studio?.state !== 'ready';
  const blocked = !!key && (!readout || readout.failed || saving || incompatible || (unavailable && !(waitForSlot && studio?.state === 'busy')));
  const rights = profile && runRights(profile, commands);
  const access = reads ? t('Nur lesen') : interactive ? t('Terminal')
    : kind === 'codex' ? work(full ? 'full' : 'workspace') : rights?.type === 'commands' ? t('Dateien und Befehle')
      : commands !== undefined && rights?.type === 'files' ? t('Dateien ändern') : t('Rechte des Profils');
  const issue = incompatible ? reads ? t('Diese Spalte erlaubt nur Lesen. Für Änderungen in Studio brauchst du eine Spalte mit Schreibzugriff.')
    : interactive ? t('Studio steht nur beim selbstständigen Start zur Verfügung. Prüfe den Startmodus.')
    : kind === 'codex' && !studio?.codex ? t('Für dieses Spiel fehlt die Freigabe von Codex auf diesem Gerät.')
    : kind === 'claude' && !commands ? t('Claude Code braucht für Studio „Dateien und Befehle“.')
      : t('Dieses Profil kann über Branchloom nicht in Studio arbeiten.')
    : unavailable && studio ? studio.state === 'elsewhere' && studio.open.length === 1 && studio.open[0]!.name !== studio.place?.name
      ? t('Erwartet wird „{0}“. In Studio ist „{1}“ geöffnet.', studio.place!.name, studio.open[0]!.name)
      : situation(robloxStudioPhrases.speak(language), studio) : null;
  const target = (folder: string) => !key || !agent || !cardId ? null : <div className="field-help card-start-target" role={blocked ? 'status' : undefined}>
    {!readout ? t('Ziel und Rechte werden geprüft …') : readout.failed ? t('Das Startziel konnte nicht geprüft werden.') : <>
      <bdi>{withProgram(agent.name, agent.kind, language)}</bdi> · {folder} · {access}
      {uses && studio?.place && <> · Roblox Studio · <bdi>{studio.place.name}</bdi></>}
      {choice && choice.uses !== null && (uses || !interactive && !reads && supported) && <CardStudioChoice key={key} language={language} projectId={projectId} cardId={cardId} known={choice}
        disabled={disabled} onSaving={setSaving} onChange={() => { onChange?.(); window.dispatchEvent(new Event('card-studio-changed')); }} />}
      {issue && <span>{issue} </span>}
      {incompatible && !reads && onAgent && <button type="button" className="text-button" disabled={disabled} onClick={onAgent}>{t('Agent wechseln')}</button>}
      {issue && onSettings && <button type="button" className="text-button" disabled={disabled} onClick={onSettings}>{t('Projekteinstellungen')}</button>}
    </>}
    {(readout?.failed || unavailable && !incompatible) && <button type="button" className="text-button" disabled={disabled} onClick={reload}>{t('Erneut prüfen')}</button>}
  </div>;
  return { target, blocked: Boolean(blocked), reload,
    request: choice ? { expectedStudioKey: uses ? studio?.place?.key : null } : {},
    start: uses && agent && !blocked ? t('Mit {0} in Studio starten', agent.name) : null };
}
