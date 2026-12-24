import { useEffect, useId, useState } from 'react';
import { Download } from 'lucide-react';
import type { TransferredProject } from '../../shared/team-plan-transfer';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { useAgentContextText } from './agent-context-language';
import { BackupAgentContext } from './AgentContextPart';
import { teamAccessText } from './team-access-language';
import { backupText } from './local-backup-language';
import { LocalBackupReader, type BackupArea } from './LocalBackupReader';
import './local-plan-backups.css';

/** Local-only. The backup is deliberately outside the team directory and the active project picker. */
export function LocalPlanBackups() {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const b = backupText(language), c = useAgentContextText();
  const id = useId();
  const [selected, setSelected] = useState<{ projectId: string; area: BackupArea | 'agents' }>();
  const [rows, setRows] = useState<TransferredProject[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState('');
  useEffect(() => {
    let live = true;
    setError(false);
    void window.studio.transferredProjects?.().then(result => { if (live) setRows(result); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [attempt]);
  if (!rows.length) return error ? <div className="account-line">
    <p role="alert">{t('backup')} · {b('failed')}</p>
    <button className="text-button" type="button" onClick={() => setAttempt(n => n + 1)}>{a.retry}</button>
  </div> : null;
  async function save(id: string) {
    if (saving) return;
    setSaving(true); setError(false); setSaved('');
    try { if (await window.studio.exportProjectPackage(id)) setSaved(id); }
    catch { setError(true); }
    finally { setSaving(false); }
  }
  return <details className="account-backups" onToggle={event => {
    if (event.target === event.currentTarget && !event.currentTarget.open) setSelected(undefined);
  }}>
    <summary>{t('backup')} · {rows.length}</summary>
    <p className="backup-scope" id={id}>{b('package')}</p>
    {rows.map(({ projectId, name, path, transferredAt, contextGiven }) => {
      const active = selected?.projectId === projectId ? selected.area : null;
      const panel = id + '-' + projectId;
      return <section className="backup-project" aria-label={name} key={projectId}>
        <strong><bdi>{name}</bdi></strong>
        <small>{new Date(transferredAt).toLocaleString(languageLocale(language))} · <bdi>{path}</bdi></small>
        <div className="backup-actions">
          {(['ideas', 'whiteboard', 'agents'] as const).map(area => <button key={area} type="button" className="text-button"
            aria-expanded={active === area} aria-controls={panel}
            onClick={() => setSelected(active === area ? undefined : { projectId, area })}>
            {area === 'ideas' ? t('ideas') : area === 'whiteboard' ? b('whiteboard') : c('Für Agenten des Teams')}
          </button>)}
          <button type="button" disabled={saving} className="text-button" aria-describedby={id} onClick={() => void save(projectId)}>
            <Download size={15} aria-hidden />{t('export')}</button>
        </div>
        {saved === projectId && <p role="status">{t('saved')}</p>}
        <div id={panel} hidden={!active}>
          {active === 'agents' ? <BackupAgentContext projectId={projectId} given={contextGiven} onGiven={() => setAttempt(n => n + 1)} />
            : active && <LocalBackupReader key={active} projectId={projectId} area={active} />}
        </div>
      </section>;
    })}
    {error && <p role="alert">{t('export')} · {a.retry}</p>}
  </details>;
}
