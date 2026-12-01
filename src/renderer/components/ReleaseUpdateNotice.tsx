import { useState } from 'react';
import { ArrowDownToLine, Check, LoaderCircle } from 'lucide-react';
import type { ReleaseUpdateState } from '../../shared/release-update';
import './release-update.css';

export function ReleaseUpdateNotice({ state, onState, floating = false }: { state: ReleaseUpdateState;
  onState: (state: ReleaseUpdateState) => void; floating?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (state.phase === 'unsupported' || state.phase === 'current' || (!state.availableVersion && state.phase !== 'error')) return null;

  const downloading = state.phase === 'downloading';
  const installing = state.phase === 'installing';
  const working = downloading || installing;
  const downloaded = state.phase === 'blocked' || installing;
  const title = downloading ? 'Update wird geladen'
    : installing ? 'Branchloom startet neu'
    : state.phase === 'blocked' ? 'Download abgeschlossen'
    : !state.availableVersion ? 'Updateprüfung nicht möglich'
    : `Update ${state.availableVersion} verfügbar`;
  const detail = actionError ?? state.message ?? (downloading
    ? 'Du kannst während des Downloads weiterarbeiten.'
    : installing ? 'Die Installation läuft ohne weiteres Fenster. Danach öffnet sich die neue Version.'
    : state.phase === 'blocked' ? 'Laufende Arbeit zuerst abschließen. Das Update bleibt bereit.'
    : state.availableVersion ? 'Entscheide selbst, wann die neue Version installiert wird.' : 'Es wurde nichts heruntergeladen.');
  const version = state.availableVersion ? `${state.currentVersion} → ${state.availableVersion}` : state.currentVersion;
  const percent = downloading ? state.percent : downloaded ? 100 : null;

  async function update() {
    setBusy(true);
    setActionError(null);
    try { onState(await window.studio.installReleaseUpdate()); }
    catch { setActionError('Das Update konnte nicht gestartet werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }

  async function later() {
    setBusy(true);
    setActionError(null);
    try { onState(await window.studio.laterReleaseUpdate()); }
    catch { setActionError('Die Auswahl konnte nicht gespeichert werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }

  return <aside className={`release-update-notice${floating ? ' release-update-floating' : ''}`}
    role="status" aria-live="polite" aria-label="Branchloom Update">
    <div className="release-update-heading">
      <span className="release-update-icon" aria-hidden="true">{working ? <LoaderCircle size={17} className="release-update-spin" /> : downloaded ? <Check size={17} /> : <ArrowDownToLine size={17} />}</span>
      <div className="release-update-copy"><strong>{title}</strong><span>{version}</span></div>
    </div>
    <p className="release-update-detail">{detail}</p>
    {downloading || downloaded ? <div className="release-update-transfer" aria-live="off">
      <div className="release-update-transfer-label"><span>{downloading ? 'Download' : 'Paket geladen'}</span><strong>{percent === null ? '—' : `${percent} %`}</strong></div>
      <progress aria-label="Update-Download" max={100} value={percent ?? undefined} />
    </div> : null}
    {!working ? <div className="release-update-actions">
      <button type="button" className="release-update-later" disabled={busy} onClick={() => void later()}>Später</button>
      <button type="button" className="release-update-now" disabled={busy} onClick={() => void update()}>{state.phase === 'blocked' ? 'Jetzt installieren' : state.phase === 'error' ? state.availableVersion ? 'Erneut versuchen' : 'Erneut prüfen' : 'Aktualisieren'}</button>
    </div> : null}
  </aside>;
}
