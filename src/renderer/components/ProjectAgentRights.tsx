import { useEffect, useState } from 'react';
import type { CodexWorkflowAccessMode } from '../../shared/project-agent-rights';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { projectSettingsCopy } from './project-settings-language';
import './project-agent-rights.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export function ProjectAgentRights({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = projectSettingsCopy[language];
  const [savedMode, setSavedMode] = useState<CodexWorkflowAccessMode>('workspace');
  const [mode, setMode] = useState<CodexWorkflowAccessMode>('workspace');
  const [acknowledged, setAcknowledged] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'' | 'fullSaved' | 'modeSaved'>('');

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setNotice(''); setAcknowledged(false);
    void window.studio.projectCodexWorkflowAccess(projectId)
      .then((saved) => { if (active) { setSavedMode(saved.mode); setMode(saved.mode); } })
      .catch((reason: unknown) => { if (active) setError(messageOf(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || saving || mode === savedMode || (mode === 'full' && !acknowledged)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const saved = await window.studio.setProjectCodexWorkflowAccess({ projectId, mode, acknowledgeFullAccess: mode === 'full' && acknowledged });
      setSavedMode(saved.mode);
      setMode(saved.mode);
      setAcknowledged(false);
      setNotice(saved.mode === 'full' ? 'fullSaved' : 'modeSaved');
    } catch (reason) { setError(messageOf(reason)); }
    finally { setSaving(false); }
  }

  return <section className="project-agent-rights" aria-label={t.codexRights}>
    <header><div><h3>{t.codexRights}</h3><p>{t.codexHint}</p></div><span>{mode === savedMode ? savedMode === 'full' ? t.fullAccess : t.projectMode : t.unsaved}</span></header>
    <form onSubmit={(event) => void save(event)}>
      <label className="project-agent-rights-choice"><input type="radio" name={`codex-access-${projectId}`} checked={mode === 'workspace'} disabled={loading || saving} onChange={() => { setMode('workspace'); setAcknowledged(false); }} /><span><strong>{t.projectMode}</strong><small>{t.projectModeHint}</small></span></label>
      <label className="project-agent-rights-choice"><input type="radio" name={`codex-access-${projectId}`} checked={mode === 'full'} disabled={loading || saving} onChange={() => { setMode('full'); setAcknowledged(false); }} /><span><strong>{t.fullCli}</strong><small>{t.fullCliHint}</small></span></label>
      {mode === 'full' ? <div className="project-agent-rights-warning">
        <p>{t.fullWarning}</p>
        {savedMode !== 'full' ? <label><input type="checkbox" checked={acknowledged} disabled={loading || saving} onChange={(event) => setAcknowledged(event.currentTarget.checked)} /><span>{t.acknowledge}</span></label> : null}
      </div> : null}
      <div className="project-agent-rights-actions"><button type="submit" className="secondary-button" disabled={loading || saving || mode === savedMode || (mode === 'full' && !acknowledged)}>{saving ? t.saving : t.saveRights}</button><small>{t.pauseQueue}</small></div>
    </form>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{t[notice]}</p> : null}
  </section>;
}
