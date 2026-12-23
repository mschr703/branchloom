import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ShieldCheck, Square } from 'lucide-react';
import type { CardDisclosureCategory, CardDisclosureCheck, CardDisclosureMonitor } from '../../shared/card-disclosure-check';
import { notifyInboxChanged } from '../decision-navigation';
import { useTeamWorkText, type TeamWorkPhrase } from './team-work-phrases-language';

const summary = {
  clear: 'Keine bekannten Muster gefunden',
  warning: 'Vor der Übernahme prüfen',
  incomplete: 'Nicht vollständig geprüft',
} as const satisfies Record<string, TeamWorkPhrase>;
const reasons = {
  unavailable: 'Hier fehlt ein aktueller, vorbereiteter Git-Stand. Merke die Karte für die Integration vor und wähle „Git-Stand neu prüfen“.',
  stale: 'Karte oder Git-Stand haben sich geändert. Bereite die Integration erneut vor.',
  cancelled: 'Prüfung abgebrochen. Es liegt kein Ergebnis vor.',
  busy: 'Eine andere Prüfung läuft bereits. Warte kurz und versuche es erneut.',
  failed: 'Die Prüfung konnte nicht abgeschlossen werden. Prüfe den lokalen Git-Stand.',
} as const satisfies Record<string, TeamWorkPhrase>;
const categories: Record<CardDisclosureCategory, TeamWorkPhrase> = {
  credential: 'Mögliche Zugangsdaten',
  'sensitive-path': 'Potenziell vertrauliche Dateipfade',
  metadata: 'Hinweis im Commitprotokoll',
  unreadable: 'Nicht vollständig lesbare Inhalte',
};

type Props = { projectId: string; cardId: string; paused: boolean; reviewId?: string };

function useDisclosureMonitor({ projectId, cardId, paused, reviewId }: Props, manual: boolean) {
  const [monitor, setMonitor] = useState<CardDisclosureMonitor>();
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  useEffect(() => {
    if (!window.studio.cardDisclosureMonitor || saving || manual) return;
    let live = true;
    let reading = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (reading || document.hidden) return;
      clearTimeout(timer);
      reading = true;
      let delay = 20_000;
      try {
        const next = await window.studio.cardDisclosureMonitor({ cardId, reviewId });
        if (!live) return;
        setLoadError(false);
        const result = next.result;
        if (result && 'fingerprint' in result && (result.cardId !== cardId || (reviewId && result.fingerprint !== reviewId))) {
          setMonitor({ enabled: next.enabled, pending: false, result: { state: 'stale' } });
        } else setMonitor(next);
        if (next.pending) delay = 2_000;
      } catch {
        if (live) {
          setMonitor(previous => previous && { enabled: previous.enabled, pending: false });
          setLoadError(true);
        }
      } finally {
        reading = false;
        if (live && !paused) timer = setTimeout(read, delay);
      }
    };
    void read();
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      live = false; clearTimeout(timer);
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [cardId, reviewId, paused, saving, manual]);

  async function change(enabled: boolean) {
    if (!monitor || saving) return;
    setSaving(true); setSaveError(false);
    try {
      const saved = await window.studio.setDisclosureMonitorEnabled({ projectId, enabled });
      setMonitor({ enabled: saved, pending: false });
      notifyInboxChanged();
    } catch { setSaveError(true); }
    finally { setSaving(false); }
  }
  const error: TeamWorkPhrase | undefined = saveError ? 'Die Einstellung konnte nicht gespeichert werden.'
    : loadError ? 'Lokaler Prüfstand konnte nicht geladen werden.' : undefined;
  return { monitor, saving, error, change };
}

export function CardDisclosurePanel(props: Props) {
  const t = useTeamWorkText();
  const { cardId, paused } = props;
  const [manual, setManual] = useState<CardDisclosureCheck>();
  const [busy, setBusy] = useState(false);
  const { monitor, saving, error, change } = useDisclosureMonitor(props, busy || !!manual);
  const result = manual ?? monitor?.result;
  const loading = !!window.studio.cardDisclosureMonitor && !monitor && !error;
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
    if (!manual || !('fingerprint' in manual)) return;
    if (paused) { setManual({ state: 'stale' }); return; }
    let live = true;
    let pending = false;
    const source = { cardId, fingerprint: manual.fingerprint };
    const recheck = async () => {
      if (document.hidden || pending) return;
      pending = true;
      const same = await window.studio.cardDisclosureCurrent(source).catch(() => false);
      if (live && !same) setManual({ state: 'stale' });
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
  }, [cardId, manual, paused]);

  async function check() {
    if (busy || paused || active.current || loading || monitor?.pending) return;
    const call = ++generation.current;
    restoreFocus.current = document.activeElement === control.current;
    setBusy(true); setManual(undefined);
    active.current = true;
    try {
      const next = await window.studio.checkCardDisclosure(cardId);
      if (generation.current !== call) return;
      setManual('fingerprint' in next && next.cardId !== cardId ? { state: 'stale' } : next);
    } catch { if (generation.current === call) setManual({ state: 'failed' }); }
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

  return <section className="card-disclosure-panel" aria-label={t('Lokaler Schutz vor unbeabsichtigter Veröffentlichung')}>
    {!busy && !paused && result && 'fingerprint' in result ? null : <>
      <h3>{t('Sensible Inhalte vor der Übernahme')}</h3>
      <p>{t('Prüft die Commits zwischen Ziel und Ergebnis auf mögliche Zugangsdaten und vertrauliche Dateipfade. Auch später gelöschte Zwischenstände zählen.')}</p>
      <small>{t('Die Prüfung läuft lokal. Sie zeigt nur Kategorien und Anzahlen und erteilt keine Freigabe.')}</small>
    </>}
    {busy ? <div className="card-check-working">
      <span role="status">{stopping ? t('Stopp angefordert…') : t('Commits werden geprüft…')}</span>
      <button ref={control} type="button" className="secondary-button" disabled={stopping} onClick={() => void stop()}>
        <Square size={14} aria-hidden="true" />{t('Stoppen')}</button>
    </div> : paused ? <p role="status">{t('Das Projekt ist angehalten.')}</p>
      : loading ? <p role="status">{t('Prüfstand wird geladen…')}</p>
      : monitor?.pending ? <p role="status">{t('Lokale Prüfung vorgemerkt. Das Ergebnis erscheint hier.')}</p> : <>
      {result && ('fingerprint' in result ? <div className="card-disclosure-report" role="status">
        <h3>{t(summary[result.state])}</h3>
        <p>{t.rich('Ziel {0} → Ergebnis {1}', <code>{result.targetHead.slice(0, 8)}</code>, <code>{result.sourceHead.slice(0, 8)}</code>)}</p>
        <small>{manual ? t('Lokal') : t('Automatisch lokal geprüft')} · {t('{0} {0|Dateiversion|Dateiversionen}', result.scannedBlobs)} · <time dateTime={result.checkedAt}>{t.date(result.checkedAt, { dateStyle: 'short', timeStyle: 'short' })}</time></small>
        {!!result.findings.length && <ul>{result.findings.map(item =>
          <li key={item.category}>{t(categories[item.category])} <strong>{item.count}</strong></li>)}</ul>}
        {result.state !== 'clear' && <p>{t('Prüfe die Änderungen lokal, bevor du den Stand teilst.')}</p>}
        <small>{t('Die Prüfung erteilt keine Freigabe.')}</small>
      </div> : <p role="status">{t(reasons[result.state])}</p>)}
      <button ref={control} type="button" className="primary-button" onClick={() => void check()}>
        <ShieldCheck size={16} aria-hidden="true" />{result ? t('Erneut prüfen') : t('Commits lokal prüfen')}
      </button>
    </>}
    {monitor && <label className="card-design-notices">
      <input type="checkbox" checked={monitor.enabled} disabled={saving} onChange={event => void change(event.currentTarget.checked)} />
      <span>{t('Neue Integrationsstände automatisch prüfen')}
        <small>{t('Nur für lokale Karten dieses Projekts auf diesem Gerät. Bei Funden oder Prüflücken erscheint ein Hinweis unter „Entscheidungen“. Kein Modellaufruf.')}</small>
        {monitor.enabled && <small>{t('Ausschalten stoppt die automatischen Prüfungen und löscht ihre Ergebnisse.')}</small>}
      </span>
    </label>}
    {error && <p className="inline-error" role="alert">{t(error)}</p>}
  </section>;
}
