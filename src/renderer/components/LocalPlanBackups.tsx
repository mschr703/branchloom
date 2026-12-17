import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { TransferredProject } from '../../shared/team-plan-transfer';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';

/** Local-only. The backup is deliberately outside the team directory and the active project picker. */
export function LocalPlanBackups() {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const [rows, setRows] = useState<TransferredProject[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    void window.studio.transferredProjects?.().then(result => { if (live) setRows(result); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, []);
  if (!rows.length) return error ? <p role="alert">{t('backup')} · {a.retry}</p> : null;
  async function save(id: string) {
    if (saving) return;
    setSaving(true); setError(false); setSaved(false);
    try { setSaved(!!await window.studio.exportProjectPackage(id)); }
    catch { setError(true); }
    finally { setSaving(false); }
  }
  return <details className="account-backups">
    <summary>{t('backup')} · {rows.length}</summary>
    {rows.map(row => <div key={row.projectId} className="account-line">
      <div className="account-primary"><strong>{row.name}</strong>
        <small>{new Date(row.transferredAt).toLocaleString(languageLocale(language))} · <bdi>{row.path}</bdi></small></div>
      <button type="button" disabled={saving} className="text-button" onClick={() => void save(row.projectId)}>
        <Download size={15} />{t('export')}</button>
    </div>)}
    <p>{t('unencrypted')}</p>
    {error && <p role="alert">{t('export')} · {a.retry}</p>}
    {saved && <p role="status">{t('saved')}</p>}
  </details>;
}
