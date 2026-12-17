import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import type { CloudCoreInfo, CloudDesktopProgress, CloudUpdateScope } from '../../shared/cloud-account';
import { languageLocale, type LanguagePreference } from '../language';
import { releaseCopy } from './release-language';

function message(error: unknown, language: LanguagePreference): string {
  const t = releaseCopy[language];
  const code = error instanceof Error ? error.message : '';
  if (code.includes('CLOUD_UPDATE')) return t.noVersion;
  if (/CLOUD_(EXPIRED|LOCKED|CONFLICT)/.test(code)) return t.accountError;
  if (code.includes('CLOUD_CHANGED')) return t.changed;
  if (code.includes('CLOUD_DAMAGED')) return t.damaged;
  if (code.includes('CLOUD_EXISTS')) return t.exists;
  if (code.includes('CLOUD_SAVE')) return t.saveError;
  if (code.includes('CLOUD_LIMIT')) return t.limit;
  if (code.includes('CLOUD_BUSY')) return t.busy;
  return t.serverError;
}

function sizeLabel(bytes: number, language: LanguagePreference) {
  const [unit, scale] = bytes < 1000 ? ['byte', 1] as const
    : bytes < 1_000_000 ? ['kilobyte', 1000] as const : ['megabyte', 1_000_000] as const;
  return new Intl.NumberFormat(languageLocale(language), { maximumFractionDigits: 1, style: 'unit', unit }).format(bytes / scale);
}

interface Props extends CloudUpdateScope { revision: string | null; language: LanguagePreference }

/** Compare the configured service with this build. Different hashes alone cannot tell which is newer. */
export function TeamReleaseInfo({ workspaceId, expectedMemberId, revision, language }: Props) {
  const t = releaseCopy[language];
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
    <div><dt>{t.server}</dt>
      <dd>
        {info && <><code title={info.coreRevision}>{info.coreRevision.slice(0, 12)}…</code>
          {revision && <span>{matching
            ? t.matches
            : t.differs}</span>}
        </>}
        {!info && !error && <span role="status">{t.checking}</span>}
        {(info || !!error) && <button className="text-button" type="button" disabled={saving} onClick={() => setAttempt(n => n + 1)}>
          <RefreshCw size={14} aria-hidden />{t.checkAgain}
        </button>}
      </dd>
    </div>
    {!!error && !info?.windows && <div><dt>{t.notice}</dt><dd role="alert">{message(error, language)}</dd></div>}
    {info?.windows && <div><dt>{t.package}</dt>
      <dd className="team-release-download">
        {saving ? <>
          {progress ? <>
            <progress aria-label={t.download} value={progress.received} max={progress.size} />
            <span>{progress.received === progress.size
              ? t.verify
              : sizeLabel(progress.received, language) + ' / ' + sizeLabel(progress.size, language)}</span>
          </> : <span>{t.prepare}</span>}
          <button type="button" className="text-button" onClick={() => {
            if (active.current) void window.studio.cancelCloudDesktop(active.current).catch(() => undefined);
          }}><X size={14} aria-hidden />{t.cancel}</button>
          <small>{t.leave}</small>
        </> : <>
          <button type="button" className="secondary-button" onClick={() => void save()}>
            <Download size={15} aria-hidden />{t.saveZip}
          </button>
          <span>{sizeLabel(info.windows.size, language)}</span>
          {!!error && <span role="alert">{message(error, language)}</span>}
          {status === 'saved' && <span role="status">{t.saved}</span>}
          {status === 'cancelled' && <span role="status">{t.cancelled}</span>}
        </>}
      </dd>
    </div>}
  </>;
}
