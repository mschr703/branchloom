import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import type { CloudCoreInfo, CloudDesktopProgress, CloudUpdateScope } from '../../shared/cloud-account';

function message(error: unknown, en: boolean): string {
  const code = error instanceof Error ? error.message : '';
  if (code.includes('CLOUD_UPDATE')) return en ? 'This server does not report its version yet.' : 'Dieser Server meldet seinen Stand noch nicht.';
  if (/CLOUD_(EXPIRED|LOCKED|CONFLICT)/.test(code)) return en
    ? 'Check your team account and sign in again.' : 'Prüfe dein Teamkonto und melde dich erneut an.';
  if (code.includes('CLOUD_CHANGED')) return en
    ? 'The package has changed. Check again.' : 'Das Paket hat sich geändert. Prüfe den Stand erneut.';
  if (code.includes('CLOUD_DAMAGED')) return en
    ? 'The ZIP failed verification and was discarded.' : 'Die ZIP hat die Prüfung nicht bestanden und wurde verworfen.';
  if (code.includes('CLOUD_EXISTS')) return en
    ? 'Choose a new file name. The existing file is unchanged.' : 'Wähle einen neuen Dateinamen. Die vorhandene Datei bleibt erhalten.';
  if (code.includes('CLOUD_SAVE')) return en
    ? 'Choose another folder on your PC.' : 'Wähle einen anderen Ordner auf diesem PC.';
  if (code.includes('CLOUD_LIMIT')) return en ? 'Too many requests. Try again later.' : 'Zu viele Anfragen. Versuche es später erneut.';
  if (code.includes('CLOUD_BUSY')) return en ? 'A download is still in progress.' : 'Ein Download läuft bereits.';
  return en ? 'Unable to reach the team server. Check your connection.' : 'Teamserver nicht erreichbar. Prüfe deine Verbindung.';
}

function sizeLabel(bytes: number, en: boolean) {
  const [unit, scale] = bytes < 1000 ? ['byte', 1] as const
    : bytes < 1_000_000 ? ['kilobyte', 1000] as const : ['megabyte', 1_000_000] as const;
  return new Intl.NumberFormat(en ? 'en' : 'de', { maximumFractionDigits: 1, style: 'unit', unit }).format(bytes / scale);
}

interface Props extends CloudUpdateScope { revision: string | null; en: boolean }

/** Compare the configured service with this build. Different hashes alone cannot tell which is newer. */
export function TeamReleaseInfo({ workspaceId, expectedMemberId, revision, en }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [info, setInfo] = useState<CloudCoreInfo | null>();
  const [error, setError] = useState<unknown>();
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'cancelled'>('idle');
  const [progress, setProgress] = useState<CloudDesktopProgress>();
  const active = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(undefined);
    setInfo(undefined);
    setStatus('idle');
    void window.studio.cloudCoreInfo({ workspaceId, expectedMemberId }).then(value => {
      if (live) setInfo(value);
    }, reason => { if (live) setError(reason ?? new Error()); });
    const unsubscribe = window.studio.onCloudDesktopProgress(event => {
      if (live && event.requestId === active.current) setProgress(event);
    });
    return () => {
      live = false;
      unsubscribe();
      const requestId = active.current;
      active.current = null;
      if (requestId) void window.studio.cancelCloudDesktop(requestId).catch(() => undefined);
    };
  }, [workspaceId, expectedMemberId, attempt]);

  async function save() {
    if (!info?.windows || active.current) return;
    const requestId = crypto.randomUUID();
    active.current = requestId;
    setError(undefined);
    setProgress(undefined);
    setStatus('saving');
    try {
      const result = await window.studio.saveCloudDesktop({
        workspaceId, expectedMemberId, requestId, coreRevision: info.coreRevision, sha256: info.windows.sha256,
      });
      if (active.current === requestId) setStatus(result);
    } catch (reason) {
      if (active.current !== requestId) return;
      setError(reason ?? new Error());
      setStatus('idle');
      if (/CLOUD_(EXPIRED|LOCKED|CONFLICT|CHANGED|DAMAGED)/.test(String(reason))) setInfo(undefined);
    } finally { if (active.current === requestId) active.current = null; }
  }

  if (info === null) return null;
  const saving = status === 'saving';
  const matching = revision === info?.coreRevision;
  return <>
    <div><dt>{en ? 'Team server' : 'Teamserver'}</dt>
      <dd>
        {info && <><code title={info.coreRevision}>{info.coreRevision.slice(0, 12)}…</code>
          {revision && <span>{matching
            ? en ? 'Matches this app' : 'Gleicher Kernstand'
            : en ? 'Different core revision' : 'Abweichender Kernstand'}</span>}
        </>}
        {!info && !error && <span role="status">{en ? 'Checking…' : 'Wird geprüft…'}</span>}
        {(info || !!error) && <button className="text-button" type="button" disabled={saving} onClick={() => setAttempt(n => n + 1)}>
          <RefreshCw size={14} aria-hidden />{en ? 'Check again' : 'Erneut prüfen'}
        </button>}
      </dd>
    </div>
    {!!error && !info?.windows && <div><dt>{en ? 'Notice' : 'Hinweis'}</dt><dd role="alert">{message(error, en)}</dd></div>}
    {info?.windows && <div><dt>{en ? 'Windows package' : 'Windows-Paket'}</dt>
      <dd className="team-release-download">
        {saving ? <>
          {progress ? <>
            <progress aria-label="Download" value={progress.received} max={progress.size} />
            <span>{progress.received === progress.size
              ? en ? 'Verifying file…' : 'Datei wird geprüft…'
              : sizeLabel(progress.received, en) + ' / ' + sizeLabel(progress.size, en)}</span>
          </> : <span>{en ? 'Preparing download…' : 'Download wird vorbereitet…'}</span>}
          <button type="button" className="text-button" onClick={() => {
            if (active.current) void window.studio.cancelCloudDesktop(active.current).catch(() => undefined);
          }}><X size={14} aria-hidden />{en ? 'Cancel' : 'Abbrechen'}</button>
          <small>{en ? 'Leaving this view cancels the download.' : 'Beim Verlassen dieser Ansicht bricht der Download ab.'}</small>
        </> : <>
          <button type="button" className="secondary-button" onClick={() => void save()}>
            <Download size={15} aria-hidden />{en ? 'Save ZIP' : 'ZIP speichern'}
          </button>
          <span>{sizeLabel(info.windows.size, en)}</span>
          {!!error && <span role="alert">{message(error, en)}</span>}
          {status === 'saved' && <span role="status">{en ? 'ZIP verified and saved.' : 'ZIP geprüft und gespeichert.'}</span>}
          {status === 'cancelled' && <span role="status">{en ? 'Download cancelled.' : 'Download abgebrochen.'}</span>}
        </>}
      </dd>
    </div>}
  </>;
}
