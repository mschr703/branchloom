import { useEffect, useState } from 'react';
import { notifyInboxChanged } from '../decision-navigation';
import { useDesignToolText } from './design-tool-phrases-language';

export function DesignReviewNotices({ projectId }: { projectId: string }) {
  const t = useDesignToolText();
  const [enabled, setEnabled] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!window.studio.designInvitationsEnabled) return;
    let current = true;
    void window.studio.designInvitationsEnabled(projectId)
      .then(value => { if (current) setEnabled(value); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [projectId]);
  async function change(value: boolean) {
    if (saving || enabled === undefined) return;
    setSaving(true); setError(false);
    try {
      const saved = await window.studio.setDesignInvitationsEnabled({ projectId, enabled: value });
      setEnabled(saved);
      notifyInboxChanged();
    } catch { setError(true); }
    finally { setSaving(false); }
  }
  return <>
    {enabled !== undefined && <label className="card-design-notices">
      <input type="checkbox" checked={enabled} disabled={saving} onChange={event => void change(event.currentTarget.checked)} />
      <span>{t('Bei neuen Aufnahmen unter „Entscheidungen“ informieren')}
        <small>{t('Nur auf diesem Gerät. Bilder werden erst nach deiner Bestätigung gesendet.')}</small>
      </span>
    </label>}
    {error && <p role="alert" className="inline-error">{t('Prüfhinweise konnten nicht aktualisiert werden.')}</p>}
  </>;
}
