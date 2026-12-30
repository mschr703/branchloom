import { useState } from 'react';
import { ArrowDownToLine, Check, LoaderCircle } from 'lucide-react';
import type { ReleaseUpdateState } from '../../shared/release-update';
import type { LanguagePreference } from '../language';
import { releaseCopy } from './release-language';
import './release-update.css';

// The updater sends fixed German messages over IPC. Preserve unknown diagnostics verbatim.
const updateMessages = ['rateLimit', 'offline', 'invalid', 'checkFailed', 'installFailed', 'downloadFailed', 'closeWork', 'unsaved'] as const;

export function ReleaseUpdateNotice({ state, onState, language = 'de', floating = false }: { state: ReleaseUpdateState;
  onState: (state: ReleaseUpdateState) => void; floating?: boolean; language?: LanguagePreference }) {
  const t = releaseCopy[language];
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<'startError' | 'laterError' | null>(null);

  if (state.phase === 'unsupported' || state.phase === 'current' || (!state.availableVersion && state.phase !== 'error')) return null;

  const downloading = state.phase === 'downloading';
  const installing = state.phase === 'installing';
  const working = downloading || installing;
  const downloaded = state.phase === 'blocked' || installing;
  const title = downloading ? t.downloading
    : installing ? t.restarting
    : state.phase === 'blocked' ? t.complete
    : !state.availableVersion ? t.checkUnavailable
    : t.available.replace('{version}', state.availableVersion);
  const message = state.message && updateMessages.find(key => releaseCopy.de[key] === state.message);
  const detail = actionError ? t[actionError] : message ? t[message] : state.message ?? (downloading
    ? t.downloadingHint
    : installing ? t.installingHint
    : state.phase === 'blocked' ? t.blockedHint
    : state.availableVersion ? t.availableHint : t.noDownload);
  const version = state.availableVersion ? `${state.currentVersion} → ${state.availableVersion}` : state.currentVersion;
  const percent = downloading ? state.percent : downloaded ? 100 : null;

  async function update() {
    setBusy(true);
    setActionError(null);
    try { onState(await window.studio.installReleaseUpdate()); }
    catch { setActionError('startError'); }
    finally { setBusy(false); }
  }

  async function later() {
    setBusy(true);
    setActionError(null);
    try { onState(await window.studio.laterReleaseUpdate()); }
    catch { setActionError('laterError'); }
    finally { setBusy(false); }
  }

  return <aside className={`release-update-notice${floating ? ' release-update-floating' : ''}`}
    role="status" aria-live="polite" aria-label={t.updateLabel}>
    <div className="release-update-heading">
      <span className="release-update-icon" aria-hidden="true">{working ? <LoaderCircle size={17} className="release-update-spin" /> : downloaded ? <Check size={17} /> : <ArrowDownToLine size={17} />}</span>
      <div className="release-update-copy"><strong>{title}</strong><span>{version}</span></div>
    </div>
    <p className="release-update-detail">{detail}</p>
    {downloading || downloaded ? <div className="release-update-transfer" aria-live="off">
      <div className="release-update-transfer-label"><span>{downloading ? t.download : t.downloaded}</span><strong>{percent === null ? '—' : `${percent} %`}</strong></div>
      <progress aria-label={t.downloadLabel} max={100} value={percent ?? undefined} />
    </div> : null}
    {!working ? <div className="release-update-actions">
      <button type="button" className="release-update-later" disabled={busy} onClick={() => void later()}>{t.later}</button>
      {/* A double click must not also confirm the hint that its first click brings up. */}
      <button type="button" className="release-update-now" disabled={busy} onClick={event => { if (event.detail < 2) void update(); }}>{state.phase === 'blocked' ? t.install : state.phase === 'error' ? state.availableVersion ? t.retry : t.checkAgain : t.update}</button>
    </div> : null}
  </aside>;
}
