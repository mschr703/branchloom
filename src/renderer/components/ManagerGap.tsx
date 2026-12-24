import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isAdviceProgram } from '../../shared/advice';
import { keptAgents } from '../../shared/agent-removal';
import type { AgentDetection, AgentPreset, ColumnEffort } from '../../shared/types';
import { languageLocale, type LanguagePreference } from '../language';
import { managerGap } from '../manager-gap';
import { useUiLanguage } from '../ui-language';
import { agentKindName } from './AgentIdentity';
import { levelName } from './AgentSetup';
import { agentLabels, installHint } from './agent-language';
import { managerGapText } from './manager-gap-language';
import './manager-gap.css';

interface Props {
  /** The saved choice, also when it cannot answer today. */
  agentId?: string | null;
  /** The profiles that the main process accepts here. */
  usable: readonly string[];
  /** A saved level that this place does not have. */
  level?: ColumnEffort | null;
  /** For places that already know the agents of this device. */
  agents?: readonly AgentPreset[];
  /** The place itself looks for the program and says when it is missing. */
  checked?: boolean;
  /** Another deliberate choice already applies, so nothing has to be chosen. */
  replaced?: boolean;
  disabled?: boolean;
  onChanged: (agent: AgentPreset) => void;
  /** What the place says when this device cannot tell more. */
  children?: ReactNode;
}

/** The program belongs to the name, because the program is what keeps this agent from answering. */
export function programLabel(name: string, kind: AgentPreset['kind'], language: LanguagePreference) {
  const program = agentKindName(kind, language);
  return name === program ? name : `${name} (${program})`;
}

/** An agent that was just switched on here counts at once, until the next read of the project replaces the list. */
export function useSwitchedOn(agents: AgentPreset[]) {
  const [on, setOn] = useState<{ agent: AgentPreset; before: AgentPreset[] }>();
  const current = useMemo(() => on?.before === agents ? agents.map(agent => agent.id === on.agent.id ? on.agent : agent) : agents, [agents, on]);
  return [current, (agent: AgentPreset) => setOn({ agent, before: agents })] as const;
}

/** Says why the chosen agent cannot answer and what else is there. It never chooses or switches on anything by itself. */
export function ManagerGap({ agentId, usable, level, agents: given, checked = false, replaced = false, disabled = false, onChanged, children }: Props) {
  const language = useUiLanguage();
  const t = managerGapText.useText();
  const label = agentLabels(language);
  const [loaded, setLoaded] = useState<{ key: string; agents: AgentPreset[] }>();
  const [missing, setMissing] = useState('');
  const [check, setCheck] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ name: string; queue: boolean }>();
  const mounted = useRef(true);
  const key = JSON.stringify([agentId ?? null, usable]);
  const own = given === undefined;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    setFailure(undefined);
    if (!own || typeof window.studio?.agents !== 'function') return;
    let live = true;
    void window.studio.agents().then(agents => { if (live) setLoaded({ key, agents }); })
      .catch(() => { if (live) setLoaded(undefined); });
    return () => { live = false; };
  }, [own, key]);

  const looksUsable = !checked && Boolean(agentId && usable.includes(agentId));
  useEffect(() => {
    if (!looksUsable || !agentId || typeof window.studio?.locateAgents !== 'function') { setMissing(''); return; }
    let live = true;
    // Only a finished search proves that the program is not there.
    const absent = (found: AgentDetection[]) => found.some(item => item.profileId === agentId && item.status === 'missing' && !item.available);
    void window.studio.locateAgents({ profileIds: [agentId], refresh: check > 0 })
      .then(found => { if (live) setMissing(absent(found) ? agentId : ''); })
      .catch(() => { if (live) setMissing(''); });
    return () => { live = false; };
  }, [looksUsable, agentId, check]);

  const known = given ?? (loaded?.key === key ? loaded.agents : undefined);
  if (!known) return <>{children}</>;
  const agents = keptAgents(known);

  async function switchOn(agent: AgentPreset) {
    setSaving(true); setFailure(undefined);
    try {
      // Saving replaces the whole profile, so start from what it says now.
      const current = typeof window.studio.agents === 'function' ? (await window.studio.agents()).find(item => item.id === agent.id) : agent;
      if (!current) throw new Error();
      const saved = await window.studio.saveAgent({ ...current, enabled: true });
      if (saved?.id !== agent.id || saved.enabled !== true) throw new Error();
      if (!mounted.current) return;
      setLoaded(list => list && { ...list, agents: list.agents.map(item => item.id === saved.id ? saved : item) });
      onChanged(saved);
    } catch (reason) {
      if (mounted.current) setFailure({ name: agent.name, queue: String(reason).includes('Pause the project queue') });
    } finally { if (mounted.current) setSaving(false); }
  }

  const gap = managerGap(agentId, agents, usable, level);
  const absent = !gap && Boolean(agentId) && missing === agentId;
  const others = usable.filter(id => id !== agentId);
  const programs = [...new Set(agents.filter(agent => agent.enabled && !isAdviceProgram(agent.kind)).map(agent => agentKindName(agent.kind, language)))];
  const chosenOff = gap?.cause === 'off' ? [gap.agent] : [];
  const off = usable.length ? chosenOff
    : [...chosenOff, ...agents.filter(agent => !agent.enabled && isAdviceProgram(agent.kind) && agent.id !== agentId)].slice(0, 3);

  function sentence() {
    if (!gap) return null;
    if (gap.cause === 'removed') return t('Der gewählte Agent ist auf diesem Gerät nicht mehr eingerichtet.');
    const { name, kind } = gap.agent;
    if (gap.cause === 'off') return t('{0} ist unter „Agenten“ ausgeschaltet.', name);
    if (gap.cause === 'setup') return t('{0} hat eigene Startoptionen oder ein eigenes Programm. Hier geht nur ein Standardprofil mit Codex oder Claude Code.', name);
    if (gap.cause === 'level') return t('{0} ist auf die Denkstufe {1} eingestellt. Die steht hier nicht zur Wahl.', name, levelName(level!, language));
    return t('{0} kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.', programLabel(name, kind, language));
  }
  const lines = [
    sentence(),
    absent && label(installHint(agents.filter(agent => agent.id === agentId).map(agent => agent.kind))),
    gap && others.length > 0 && !replaced && t(gap.cause === 'off' ? 'Schalte ihn ein oder wähle einen anderen. Von selbst springt keiner ein.'
      : 'Wähle einen anderen Agenten. Von selbst springt keiner ein.'),
    !usable.length && gap?.cause !== 'program' && programs.length > 0 &&
      t('{0} {1|kann|können} Karten bearbeiten, das hier aber noch nicht übernehmen.',
        new Intl.ListFormat(languageLocale(language), { type: 'conjunction' }).format(programs), programs.length),
  ].filter(Boolean);
  if (!lines.length && !off.length) return null;
  return <div className="manager-gap">
    {lines.length > 0 && <p role="status">{lines.join(' ')}</p>}
    {absent && <button type="button" className="text-button" disabled={disabled}
      onClick={() => setCheck(value => value + 1)}>{label('retry')}</button>}
    {off.length > 0 && typeof window.studio?.saveAgent === 'function' && <>
      {off.map(agent => <button key={agent.id} type="button" className="secondary-button small" disabled={disabled || saving}
        onClick={() => void switchOn(agent)}>{t('{0} einschalten', agent.name)}</button>)}
      <small>{t('Gilt für alle Projekte auf diesem Gerät.')}</small>
    </>}
    {failure && <p role="alert">{failure.queue ? t('Eine laufende Warteschlange nutzt {0}. Pausiere sie zuerst.', failure.name)
      : t('{0} ließ sich nicht einschalten. Prüfe das Profil unter „Agenten“.', failure.name)}</p>}
  </div>;
}
