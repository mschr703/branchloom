import { useEffect, useState } from 'react';
import type { ProjectStaticPreview, ProjectStaticPreviewAvailability } from '../../shared/project-static-preview';
import { useHistoryText } from './history-phrases-language';
import './project-static-preview.css';

const stateText = {
  live: 'Live aus diesem Projekt-HEAD',
  stopped: 'Vorschau angehalten',
  'head-changed': 'Projekt-HEAD geändert · Vorschau veraltet',
  'app-restarted': 'App neu gestartet · Vorschau nicht mehr live',
} as const;

export function ProjectStaticPreviewPanel({ projectId, head }: { projectId: string; head: string | null }) {
  const t = useHistoryText();
  const [preview, setPreview] = useState<ProjectStaticPreview | null>(null);
  const [availability, setAvailability] = useState<ProjectStaticPreviewAvailability | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = () => { void window.studio.projectStaticPreviewStatus(projectId)
      .then((value) => { if (active) { setPreview(value); setChecking(false); } })
      .catch((reason: unknown) => { if (active) { setError(t.message(reason)); setChecking(false); } }); };
    refresh();
    void window.studio.projectStaticPreviewAvailability(projectId)
      .then((value) => { if (active) setAvailability(value); })
      .catch(() => { if (active) setAvailability({ head: null, available: false, reason: t('Projektstand konnte nicht geprüft werden.') }); });
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 20_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [projectId, head]);

  async function create() {
    setBusy(true); setPreparing(true); setError('');
    try {
      const state = await window.studio.startProjectStaticPreview(projectId);
      setPreview(state);
      await window.studio.openProjectStaticPreview(projectId);
    } catch (reason) {
      if (!(reason instanceof Error && reason.message === 'Vorschauvorbereitung abgebrochen.'))
        setError(t.message(reason));
    } finally { setBusy(false); setPreparing(false); }
  }

  async function open() {
    setBusy(true); setError('');
    try { await window.studio.openProjectStaticPreview(projectId); }
    catch (reason) {
      setError(t.message(reason));
      try { setPreview(await window.studio.projectStaticPreviewStatus(projectId)); } catch { /* Keep the original open error. */ }
    } finally { setBusy(false); }
  }

  async function stop() {
    setBusy(true); setError('');
    try { setPreview(await window.studio.stopProjectStaticPreview(projectId)); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); setPreparing(false); }
  }

  return <section className="project-static-preview" aria-label={t('Statische Projektvorschau')}>
    <div><h3>{t('Projektvorschau')}</h3><p>{t('Hier siehst du Dateien aus dem aktuellen gemeinsamen Projektstand. Änderungen einer Karte erscheinen, sobald sie dort angekommen sind. Ob eine Karte offiziell übernommen wurde, zeigt der Verlauf separat. Unterstützt werden statische Seiten mit index.html im Projektstamm und relativen Dateipfaden; Skripte und externe Verbindungen sind gesperrt.')}</p>
      {preview ? <p className="project-static-preview-state" role="status" aria-live="polite"><strong>{t(stateText[preview.state])}</strong><span>Git {preview.head.slice(0, 12)} · {t('{0} {0|Datei|Dateien}', preview.fileCount)} · {t.date(preview.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</span></p>
        : <p className="project-static-preview-state" role="status" aria-live="polite">{checking ? t('Prüft Vorschau…') : t('Noch keine statische Vorschau erstellt.')}</p>}
      {error ? <p className="project-static-preview-error" role="alert">{error}</p> : null}
      {!availability?.available && availability?.reason ? <p className="project-static-preview-unavailable">{t.message(availability.reason)}</p> : null}
    </div>
    <div className="project-static-preview-actions">
      {preview?.state === 'live' ? <><button type="button" className="secondary-button" disabled={busy} onClick={() => void open()}>{t('Vorschau öffnen')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void stop()}>{t('Anhalten')}</button></>
        : preparing ? <button type="button" className="secondary-button" onClick={() => void stop()}>{t('Vorbereitung abbrechen')}</button>
          : <button type="button" className="secondary-button" disabled={checking || busy || !head || !availability?.available || availability.head !== head} onClick={() => void create()}>{t('Statische Vorschau erstellen')}</button>}
    </div>
  </section>;
}
