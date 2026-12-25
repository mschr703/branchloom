import { useEffect, useState } from 'react';
import { ArrowRight, Bot, ShieldCheck } from 'lucide-react';
import type { CodexWorkflowAccessMode } from '../../shared/project-agent-rights';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { ClaudeCommandSettings } from './ClaudeCommands';
import { projectSettingsCopy } from './project-settings-language';
import { SettingChoice, SettingGroup, SettingSaved } from './SettingRows';
import { settingsCopy } from './settings-language';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

/** Going back to less access takes one click. Full access starts only after somebody has read and agreed to what it means. */
export function ProjectAgentRights({ projectId, language = 'de', onOpenAgents }: { projectId: string; language?: LanguagePreference; onOpenAgents?: () => void }) {
  const t = projectSettingsCopy[language];
  const [mode, setMode] = useState<CodexWorkflowAccessMode>('workspace');
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setBusy(true); setError(''); setSaved(false); setAsking(false);
    void window.studio.projectCodexWorkflowAccess(projectId)
      .then(current => { if (active) setMode(current.mode); })
      .catch((reason: unknown) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [projectId]);

  async function save(next: CodexWorkflowAccessMode) {
    if (busy) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const kept = await window.studio.setProjectCodexWorkflowAccess({ projectId, mode: next, acknowledgeFullAccess: next === 'full' && agreed });
      setMode(kept.mode); setAsking(false); setSaved(true);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }
  function choose(next: CodexWorkflowAccessMode) {
    setError(''); setSaved(false); setAgreed(false);
    if (next === mode) setAsking(false);
    else if (next === 'full') setAsking(true);
    else void save(next);
  }

  const shown = asking ? 'full' : mode;
  return <>
    <SettingGroup icon={ShieldCheck} title={t.codexRights} hint={t.codexHint} className="project-agent-rights" action={<SettingSaved>{saved ? t.saved : ''}</SettingSaved>}>
      <SettingChoice label={t.access} hint={shown === 'full' ? t.fullCliHint : t.projectModeHint} value={shown} disabled={busy}
        options={[['workspace', t.projectMode], ['full', t.fullAccess]]} onChange={choose} />
      {asking && <form className="setting-more" onSubmit={event => { event.preventDefault(); if (agreed) void save('full'); }}>
        <p>{t.fullWarning}</p>
        <label><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.currentTarget.checked)} /><span>{t.acknowledge}</span></label>
        <div className="setting-actions"><button type="submit" className="secondary-button small" disabled={busy || !agreed}>{t.allowFull}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => choose(mode)}>{t.cancel}</button></div>
      </form>}
      {error && <p role="alert">{shownFailure(language, error)}</p>}
    </SettingGroup>
    <ClaudeCommandSettings projectId={projectId} language={language} />
    <SettingGroup icon={Bot} title={t.otherAgents} hint={t.otherAgentsHint} action={<button type="button" className="secondary-button" onClick={onOpenAgents} disabled={!onOpenAgents}>
      {settingsCopy[language].openAgents} <ArrowRight size={15} aria-hidden="true" /></button>} />
  </>;
}
