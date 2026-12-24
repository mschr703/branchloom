import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { notifyInboxChanged } from '../decision-navigation';
import type { Card, CardQaBatchResult, CardQaPageObservation, CardQaReport, CardQaViewport } from '../../shared/types';
import { CardQaComparison } from './CardQaComparison';
import { CardQaViewportMatrix } from './CardQaViewportMatrix';
import { CardQaFixCard } from './CardQaFixCard';
import { TeamReviewPanel } from './TeamReviewPanel';
import { qaGitLabel } from './qa-git-label';
import { useCheckText, type CheckText } from './check-phrases-language';
import './card-qa.css';
const statusOf = (t: CheckText, report: CardQaReport): string => report.status === 'passed'
  ? t('Keine Konsolen- oder Ladefehler gefunden')
  : report.status === 'failed' ? t('{0} Fehler gefunden', report.diagnostics.length) : t('Prüfung nicht abgeschlossen');
const viewportOf = (t: CheckText, report: CardQaReport): string => report.viewportWidth > 0 && report.viewportHeight > 0
  ? `${report.viewportWidth} × ${report.viewportHeight} px` : t('nicht erfasst');
const observationOf = (t: CheckText, item: CardQaPageObservation): string => {
  if (item.kind === 'missing-title') return t('Die Seite hat keinen Titel.');
  if (item.kind === 'missing-image-alt') return t('{0} von {1} geprüften Bildern haben keinen Bildtext (alt).', item.count, item.scanned);
  return t('Die Seite ist {0} px breiter als das Fenster ({1} px).', item.pixels, item.clientWidth);
};

function CardQaScreenshot({ cardId, reportId }: { cardId: string; reportId: string }) {
  const t = useCheckText();
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open() {
    if (busy) return;
    if (dataUrl) { setDataUrl(null); return; }
    setBusy(true); setError('');
    try { setDataUrl(await window.studio.cardQaScreenshot({ cardId, reportId })); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  return <div className="card-qa-screenshot">
    <button className="secondary-button small" type="button" disabled={busy} onClick={() => void open()}>{busy ? t('Lädt…') : dataUrl ? t('Screenshot schließen') : t('Screenshot ansehen')}</button>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {dataUrl ? <figure><img src={dataUrl} alt={t('Lokaler Screenshot der geprüften Seite')} /><figcaption>{t('Momentaufnahme dieser Route zum Prüfzeitpunkt. Kein Vorher/Nachher-Vergleich.')}</figcaption></figure> : null}
  </div>;
}

function CardQaReportItem({ card, report, initiallyOpen, onCheckDesign }: { card: Card; report: CardQaReport; initiallyOpen: boolean; onCheckDesign?: (id: string) => void }) {
  const t = useCheckText();
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => { setOpen(initiallyOpen); }, [initiallyOpen]);
  return <details className="card-qa-report" id={"card-qa-report-" + report.id} tabIndex={-1} open={open} onToggle={(event) => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary><span className={`card-qa-state ${report.status}`}>{statusOf(t, report)}</span>{report.pageObservations.length ? <span className="card-qa-observation-count">{t('{0} {0|Hinweis|Hinweise} zur Seite', report.pageObservations.length)}</span> : null}<time dateTime={report.endedAt}>{t.date(report.endedAt)}</time><span className="card-qa-viewport">{viewportOf(t, report)}</span></summary>
    <p className="card-qa-source"><strong>{t('Seite:')}</strong> {report.requestedUrl}{report.finalUrl && report.finalUrl !== report.requestedUrl ? <> · <strong>{t('Geladen:')}</strong> {report.finalUrl}</> : null}</p>
    {report.note ? <p className="inline-note">{t.message(report.note)}</p> : null}
    {report.diagnostics.length ? <ol className="card-qa-findings">{report.diagnostics.map((item) => <li key={item.id}><strong>{item.kind === 'console' ? t('Konsole') : t('Laden')}:</strong> {t.message(item.message)}{item.sourceUrl ? <small>{item.sourceUrl}{item.line ? `:${item.line}` : ''}</small> : null}</li>)}</ol> : null}
    <div className="card-qa-page-check"><strong>{t('Seitenstruktur')}</strong>
      {report.pageCheck === 'not-run' ? <p>{t('Für diesen Bericht nicht geprüft.')}</p> : report.pageCheck === 'unavailable' ? <p>{t('Titel, Bildtexte und Breite ließen sich nicht prüfen.')}</p> : <>
        <p>{report.pageCheck === 'partial' ? t('Titel, Bildtexte und Breite geprüft, bei den Bildern nur die ersten 200.') : t('Titel, Bildtexte und Breite geprüft.')}</p>
        {report.pageObservations.length ? <ul>{report.pageObservations.map((item) => <li key={item.kind}>{observationOf(t, item)}</li>)}</ul> : <p>{t('Dabei ist nichts aufgefallen.')}</p>}
      </>}
    </div>
    {open && report.screenshotAvailable ? <CardQaScreenshot cardId={card.id} reportId={report.id} /> : null}
    {open && report.screenshotAvailable && onCheckDesign && !card.archivedAt &&
      <button type="button" className="text-button" onClick={() => onCheckDesign(report.id)}>{t('Design dieser Aufnahme prüfen')}</button>}
    <details className="card-qa-proof"><summary>{t('Einzelheiten')}</summary><p className="card-qa-source">{t.message(qaGitLabel(report))}. {t('Welche Dateien der Server wirklich gezeigt hat, ist nicht belegt.')}</p></details>
    {open && report.screenshotAvailable ? <TeamReviewPanel card={card} report={report} /> : null}
    {open && report.status !== 'passed' ? <CardQaFixCard sourceCard={card} report={report} /> : null}
  </details>;
}

export function CardQaPanel({ card, previewUrl = null, focusReport, onOpenDesignOverview, onCheckDesign }: { card: Card; /** Address of the running preview of this card. */ previewUrl?: string | null; onCheckDesign?: (id: string) => void; onOpenDesignOverview?: () => void; focusReport?: { id: string; token: number } | null }) {
  const t = useCheckText();
  const [url, setUrl] = useState('');
  const [extraRoutes, setExtraRoutes] = useState('');
  const [viewport, setViewport] = useState<CardQaViewport>('desktop');
  const [batchResult, setBatchResult] = useState<CardQaBatchResult | null>(null);
  const [reports, setReports] = useState<CardQaReport[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showLatest, setShowLatest] = useState(false);
  const focusedToken = useRef<number | null>(null);
  /** What the app put into the address field. */
  const suggested = useRef('');

  useEffect(() => { setShowLatest(false); focusedToken.current = null; }, [card.id, focusReport?.token]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(''); setReports([]); setUrl(''); setExtraRoutes(''); setViewport('desktop'); setBatchResult(null);
    void window.studio.cardQaReports(card.id).then((items) => {
      if (!alive) return;
      setReports(items); setLoading(false);
      setUrl((current) => current || (suggested.current = items[0]?.requestedUrl || ''));
    }).catch((reason: unknown) => { if (alive) { setError(t.message(reason)); setLoading(false); } });
    return () => { alive = false; };
  }, [card.id]);

  // The preview gets another port each time. An address typed by hand stays.
  useEffect(() => {
    if (!previewUrl) return;
    const before = suggested.current;
    suggested.current = previewUrl;
    setUrl((current) => !current || current === before ? previewUrl : current);
  }, [card.id, previewUrl]);

  useLayoutEffect(() => {
    if (loading || !focusReport || showLatest || focusedToken.current === focusReport.token || !reports.some((item) => item.id === focusReport.id)) return;
    const target = document.getElementById(`card-qa-report-${focusReport.id}`);
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
    focusedToken.current = focusReport.token;
  }, [loading, reports, showLatest, focusReport?.id, focusReport?.token]);

  async function run(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || card.archivedAt) return;
    const additional = extraRoutes.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    if (additional.length > 4) { setError(t('Gib höchstens vier weitere Seiten ein.')); return; }
    setBusy(true); setError(''); setBatchResult(null);
    try {
      if (additional.length) {
        const result = await window.studio.runCardQaBatch({ cardId: card.id, urls: [url, ...additional], viewport });
        if (result.reports.length) notifyInboxChanged();
        setBatchResult(result);
        setReports(await window.studio.cardQaReports(card.id));
        if (result.reports.length) setShowLatest(true);
      } else {
        const report = await window.studio.runCardQa({ cardId: card.id, url, viewport });
        notifyInboxChanged();
        setReports((items) => [report, ...items.filter((item) => item.id !== report.id)].slice(0, 20));
        setShowLatest(true);
      }
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  const savedReports = batchResult?.reports ?? (showLatest ? reports.slice(0, 1) : []);
  const pages = 1 + extraRoutes.split(/\r?\n/).filter((item) => item.trim()).length;
  return <section className="card-qa" aria-label={t('Seite prüfen')}>
    <div className="card-qa-heading"><h3>{t('Seite prüfen')}</h3><p>{t('Öffnet die Seite einmal in einem frischen Browser, macht ein Bild und meldet Fehler.')}</p></div>
    <form className="card-qa-form" onSubmit={(event) => void run(event)}>
      <label className="card-qa-address">{t('Adresse')}<input type="url" value={url} required maxLength={2048} disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setUrl(event.target.value)} placeholder="http://127.0.0.1:5173/" /></label>
      <label>{t('Prüfgröße')}<select value={viewport} disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setViewport(event.target.value as CardQaViewport)}><option value="desktop">{t('Desktop')} · 1280 × 800</option><option value="tablet">{t('Tablet')} · 768 × 1024</option><option value="mobile">{t('Mobile')} · 390 × 844</option></select></label>
      <button className="secondary-button" type="submit" disabled={busy || Boolean(card.archivedAt) || !url.trim()}>{busy ? t('Prüft…') : pages > 1 ? t('{0} Seiten prüfen', pages) : t('Jetzt prüfen')}</button>
      <details className="card-qa-more"><summary>{t('Weitere Seiten mitprüfen')}</summary><label>{t('Eine Adresse je Zeile, höchstens vier')}<textarea rows={3} value={extraRoutes} maxLength={8195} disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setExtraRoutes(event.target.value)} placeholder={'http://127.0.0.1:5173/settings\nhttp://127.0.0.1:5173/profile'} /></label></details>
    </form>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {!busy && (batchResult || (showLatest && !error && onOpenDesignOverview)) && <p className="inline-note" role="status">
      {batchResult && <>{t('{0} von {1} Seiten geprüft', batchResult.reports.length, batchResult.requested)} · {t('{0} ohne erfasste Fehler', batchResult.reports.filter((item) => item.status === 'passed').length)} · {t('{0} mit Fehlern', batchResult.reports.filter((item) => item.status === 'failed').length)} · {t('{0} nicht abgeschlossen.', batchResult.reports.filter((item) => item.status === 'error').length)}{batchResult.error ? <> {t('Lauf vorzeitig beendet: {0}', t.message(batchResult.error))}</> : null} </>}
      {savedReports.length > 0 && onOpenDesignOverview && (savedReports.some((item) => item.screenshotAvailable)
        ? <>{t('Aufnahme gespeichert.')} <button className="text-button" type="button" onClick={onOpenDesignOverview}>{t('In Design ansehen')}</button></>
        : t('Prüfbericht gespeichert. Für Design ist kein Screenshot verfügbar.'))}
    </p>}
    {!loading && !showLatest && focusReport && !reports.some((item) => item.id === focusReport.id) ? <p className="inline-note" role="status">{t('Dieser QA-Bericht ist nicht mehr gespeichert.')}</p> : null}
    {loading ? <p className="section-copy" role="status">{t('Gespeicherte Prüfungen werden geladen…')}</p> : reports.length === 0 ? null : <div className="card-qa-reports">
      {reports.map((report) => <CardQaReportItem key={report.id} card={card} report={report} onCheckDesign={onCheckDesign} initiallyOpen={report.id === (showLatest ? reports[0]?.id : focusReport?.id ?? reports[0]?.id)} />)}
    </div>}
    {!loading && reports.length > 0 ? <CardQaComparison cardId={card.id} reports={reports} /> : null}
    {!loading && reports.length > 0 ? <CardQaViewportMatrix cardId={card.id} reports={reports} /> : null}
    {reports.length > 0 && <p className="card-qa-limit">{t('Geprüft ist nur dieser Seitenaufruf. Bedienung, Aussehen und Barrierefreiheit prüfst du selbst.')}</p>}
  </section>;
}
