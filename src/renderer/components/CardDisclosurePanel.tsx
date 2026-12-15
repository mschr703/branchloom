import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ShieldCheck, Square } from 'lucide-react';
import type { CardDisclosureCategory, CardDisclosureCheck } from '../../shared/card-disclosure-check';

const summary = {
  clear: 'Keine bekannten Muster gefunden',
  warning: 'Vor der Übernahme prüfen',
  incomplete: 'Nicht vollständig geprüft',
};
const reasons = {
  unavailable: 'Hier fehlt ein aktueller, vorbereiteter Git-Stand. Merke die Karte für die Integration vor und wähle „Git-Stand neu prüfen“.',
  stale: 'Karte oder Git-Stand haben sich geändert. Bereite die Integration erneut vor.',
  cancelled: 'Prüfung abgebrochen. Es liegt kein Ergebnis vor.',
  busy: 'Eine andere Prüfung läuft bereits. Warte kurz und versuche es erneut.',
  failed: 'Die Prüfung konnte nicht abgeschlossen werden. Prüfe den lokalen Git-Stand.',
};
const categories: Record<CardDisclosureCategory, string> = {
  credential: 'Mögliche Zugangsdaten',
  'sensitive-path': 'Potenziell vertrauliche Dateipfade',
  metadata: 'Hinweis im Commitprotokoll',
  unreadable: 'Nicht vollständig lesbare Inhalte',
};

export function CardDisclosurePanel({ cardId, paused }: { cardId: string; paused: boolean }) {
  const [result, setResult] = useState<CardDisclosureCheck>();
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  const control = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    if (busy || document.activeElement === document.body || document.activeElement?.tagName === 'DIALOG')
      control.current?.focus({ preventScroll: true });
    if (!busy) restoreFocus.current = false;
  }, [busy]);

  useEffect(() => () => {
    generation.current++;
    if (active.current) void window.studio.stopCardDisclosure(cardId).catch(() => undefined);
  }, [cardId]);

  useEffect(() => {
    if (!result || !('fingerprint' in result)) return;
    if (paused) { setResult({ state: 'stale' }); return; }
    let live = true;
    let pending = false;
    const source = { cardId, fingerprint: result.fingerprint };
    const recheck = async () => {
      if (document.hidden || pending) return;
      pending = true;
      const same = await window.studio.cardDisclosureCurrent(source).catch(() => false);
      if (live && !same) setResult({ state: 'stale' });
      pending = false;
    };
    void recheck();
    const timer = setInterval(recheck, 20_000);
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => {
      live = false; clearInterval(timer);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
    };
  }, [cardId, result, paused]);

  async function check() {
    if (busy || paused || active.current) return;
    const call = ++generation.current;
    restoreFocus.current = document.activeElement === control.current;
    setBusy(true); setResult(undefined);
    active.current = true;
    try {
      const next = await window.studio.checkCardDisclosure(cardId);
      if (generation.current !== call) return;
      setResult('fingerprint' in next && next.cardId !== cardId ? { state: 'stale' } : next);
    } catch { if (generation.current === call) setResult({ state: 'failed' }); }
    finally {
      if (generation.current === call) { active.current = false; setBusy(false); setStopping(false); }
    }
  }

  async function stop() {
    if (stopping || !active.current) return;
    setStopping(true);
    try { await window.studio.stopCardDisclosure(cardId); }
    catch { setStopping(false); }
  }

  return <section className="card-disclosure-panel" aria-label="Lokaler Schutz vor unbeabsichtigter Veröffentlichung">
    <h3>Sensible Inhalte vor der Übernahme</h3>
    <p>Prüft die Commits zwischen Ziel und Ergebnis auf mögliche Zugangsdaten und vertrauliche Dateipfade. Auch später gelöschte Zwischenstände zählen.</p>
    <small>Die Prüfung läuft lokal. Sie zeigt nur Kategorien und Anzahlen und erteilt keine Freigabe.</small>
    {busy ? <div className="card-check-working">
      <span role="status">{stopping ? 'Stopp angefordert…' : 'Commits werden geprüft…'}</span>
      <button ref={control} type="button" className="secondary-button" disabled={stopping} onClick={() => void stop()}>
        <Square size={14} aria-hidden="true" />Stoppen</button>
    </div> : paused ? <p role="status">Das Projekt ist angehalten.</p> : <>
      {result && ('fingerprint' in result ? <div className="card-disclosure-report" role="status">
        <h3>{summary[result.state]}</h3>
        <p>Ziel <code>{result.targetHead.slice(0, 8)}</code> → Ergebnis <code>{result.sourceHead.slice(0, 8)}</code></p>
        <small>{result.scannedBlobs} {result.scannedBlobs === 1 ? 'Dateiversion geprüft' : 'Dateiversionen geprüft'} · <time dateTime={result.checkedAt}>{new Date(result.checkedAt).toLocaleString('de-DE')}</time></small>
        {!!result.findings.length && <ul>{result.findings.map(item =>
          <li key={item.category}>{categories[item.category]} <strong>{item.count}</strong></li>)}</ul>}
        {result.state !== 'clear' && <p>Prüfe die Änderungen lokal, bevor du den Stand teilst.</p>}
      </div> : <p role="status">{reasons[result.state]}</p>)}
      <button ref={control} type="button" className="primary-button" onClick={() => void check()}>
        <ShieldCheck size={16} aria-hidden="true" />{result ? 'Erneut prüfen' : 'Commits lokal prüfen'}
      </button>
    </>}
  </section>;
}
