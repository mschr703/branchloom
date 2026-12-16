import { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { Card, ProjectQaCapture, ProjectQaCaptureIndex } from '../../shared/types';
import type { ProjectWireframeIndex, WireframeElement } from '../../shared/card-wireframe';
import type { DesignSelection } from '../../shared/design-inspection';

function MiniArtboard({ elements }: { elements: WireframeElement[] }) {
  return <span className="design-overview-artboard" aria-hidden="true"><span className="design-overview-artboard-stage">{elements.slice(0, 18).map((item) => <span key={item.id} className={`design-overview-shape kind-${item.kind}`} style={{ left: `${item.x / 9.6}%`, top: `${item.y / 6}%`, width: `${item.width / 9.6}%`, height: `${item.height / 6}%` }} />)}</span></span>;
}

function CaptureTile({ capture, card, onOpen, onUseReference }: { capture: ProjectQaCapture; card: Card | undefined; onOpen: () => void | Promise<void>; onUseReference: (image: string) => void }) {
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    void window.studio.cardQaScreenshot({ cardId: capture.cardId, reportId: capture.id })
      .then((dataUrl) => { if (mounted) { if (dataUrl.startsWith('data:image/png;base64,')) setImage(dataUrl); else setError(true); } })
      .catch(() => { if (mounted) setError(true); });
    return () => { mounted = false; };
  }, [capture.cardId, capture.id]);
  let route = 'Lokale Vorschau';
  try { route = new URL(capture.requestedUrl).pathname || '/'; } catch { /* Legacy report without a valid URL. */ }
  const date = new Date(capture.endedAt);
  const when = Number.isNaN(date.getTime()) ? 'Zeit unbekannt' : new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  return <div className="design-overview-capture-tile"><button type="button" className="design-overview-capture"
    data-report-id={capture.id} disabled={!card} onClick={() => void onOpen()}
    aria-label={`QA-Bericht zu „${card?.title ?? 'nicht verfügbarer Karte'}“ öffnen · ${route} · ${when}`}>
    <span className="design-overview-capture-image">{image ? <img src={image} alt={`Gespeicherte lokale Aufnahme der Route ${route}`} onError={() => { setImage(null); setError(true); }} /> : <span>{error ? 'Aufnahme nicht verfügbar' : 'Aufnahme laden…'}</span>}</span>
    <span className="design-overview-document-text"><strong>{card?.title ?? 'Karte nicht im Board'}</strong><small>{route} · {capture.viewportWidth} × {capture.viewportHeight}</small><span>{when} · QA {capture.status === 'passed' ? 'bestanden' : capture.status === 'failed' ? 'mit Befunden' : 'mit Fehler'}</span></span>
  </button><button type="button" className="design-overview-reference-action" disabled={!card || !image} onClick={() => { if (image) onUseReference(image); }}>Als Referenz im Editor öffnen</button></div>;
}

type CardAction = (cardId: string) => void | Promise<void>;

interface OverviewProps {
  cards: Card[];
  index: ProjectWireframeIndex | null;
  captures: ProjectQaCaptureIndex | null;
  selections: DesignSelection[];
  loading: boolean;
  error: string;
  captureLoading: boolean;
  captureError: string;
  selectionLoading: boolean;
  selectionError: string;
  onRefresh: () => void;
  onOpenDraft: (cardId?: string) => void;
  onOpenQaSetup: CardAction;
  onOpenQaReport: (cardId: string, reportId: string) => void | Promise<void>;
  onOpenReference: (capture: ProjectQaCapture, image: string) => void;
  onOpenPreview: () => void;
}

function BrowserCheck({ cards, onOpen }: { cards: Card[]; onOpen: CardAction }) {
  const [picked, setPicked] = useState('');
  const selected = picked || (cards.length === 1 ? cards[0]!.id : '');
  const current = cards.find((card) => card.id === selected);
  if (!cards.length) return <p className="design-overview-empty">Für eine neue Aufnahme brauchst du eine aktive Karte im Board.</p>;
  return <div className="design-overview-qa">
    <select aria-label="Karte für die Browser-QA" value={current?.id ?? ''} title={current?.title}
      onChange={(event) => setPicked(event.currentTarget.value)}>
      <option value="" disabled>Karte auswählen…</option>
      {cards.map((card) => <option value={card.id} key={card.id}>#{card.id.slice(0, 6)} · {card.title}</option>)}
    </select>
    <button type="button" className="secondary-button" disabled={!current}
      onClick={() => { if (current) void onOpen(current.id); }}>Browser-QA öffnen <ArrowUpRight size={15} aria-hidden="true" /></button>
  </div>;
}

export function DesignProjectOverview({ cards, index, captures, selections, loading, error, captureLoading, captureError,
  selectionLoading, selectionError, onRefresh, onOpenDraft, onOpenQaSetup, onOpenQaReport, onOpenReference, onOpenPreview }: OverviewProps) {
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const available = cards.filter((card) => !card.archivedAt);
  const hasCaptures = Boolean(captures?.items.length);
  const refreshing = loading || captureLoading || selectionLoading;
  return <div className="design-overview">
    <header className="design-overview-header">
      <p>Ein Agentenlauf allein belegt keine sichtbare Änderung. Im Designagenten kannst du Screenshots anfordern.</p>
      <button type="button" className="text-button design-overview-refresh" disabled={refreshing} onClick={onRefresh}>
        <RefreshCw size={15} aria-hidden="true" />{refreshing ? 'Lädt…' : 'Aktualisieren'}
      </button>
    </header>
    <div className={`design-overview-primary${hasCaptures ? ' has-captures' : ''}`}>
      <section className="design-overview-section" aria-label="Gespeicherte Entwürfe">
        <div className="design-overview-section-heading"><h3>Entwürfe</h3>
          {index && !error && !loading ? <span>{index.items.length}{index.moreAvailable ? '+' : ''} gespeichert</span> : null}
        </div>
        {loading ? <p role="status">Gespeicherte Entwürfe werden geladen…</p>
          : error ? <p className="inline-error" role="alert">Entwürfe konnten nicht geladen werden. {error}</p>
          : index?.items.length ? <>
            <div className="design-overview-grid">{index.items.map((item) => {
              const card = cardById.get(item.cardId);
              return <button key={item.cardId} type="button" className="design-overview-document" onClick={() => onOpenDraft(item.cardId)}
                aria-label={`Entwurf „${item.title}“ zu „${card?.title ?? 'entfernter Aufgabe'}“ öffnen`}>
                <MiniArtboard elements={item.elements} />
                <span className="design-overview-document-text"><strong>{item.title}</strong><small>{card?.title ?? 'Aufgabe nicht mehr im Board'}</small>
                  <span>{item.approvedRevision === item.revision ? 'Für Agenten freigegeben' : 'Gespeichert, nicht freigegeben'} · Version {item.revision}</span>
                </span>
              </button>;
            })}</div>
            {index.moreAvailable ? <p className="design-overview-note">Hier siehst du die neuesten 24 Entwürfe. Ältere erreichst du über ihre Karte.</p> : null}
            <button type="button" className="design-overview-open-draft" onClick={() => onOpenDraft()}>Entwurf öffnen <ArrowUpRight size={15} aria-hidden="true" /></button>
          </> : <div className="design-overview-first-draft">
            <div><strong>Der erste Entwurf beginnt hier.</strong>
              {available.length ? <>
                <p>Wähle eine Karte. Zeichne selbst oder bearbeite einen Agentenvorschlag. Mit „Entwurf speichern“ erscheint der Entwurf hier.</p>
                <div className="design-overview-start-cards" aria-label="Aufgabe für einen Entwurf wählen">
                  {available.slice(0, 3).map((card) => <button key={card.id} type="button" onClick={() => onOpenDraft(card.id)}>
                    <span>{card.title}</span><ArrowUpRight size={15} aria-hidden="true" />
                  </button>)}
                  {available.length > 3 && <button type="button" onClick={() => onOpenDraft()}>Weitere Karte wählen <ArrowUpRight size={15} aria-hidden="true" /></button>}
                </div>
              </> : <p>Lege im Board eine Karte an. Du kannst dann für diese Karte einen Entwurf speichern.</p>}
            </div>
          </div>}
      </section>
      <section className="design-overview-section" aria-label="Gespeicherte App-Aufnahmen">
        <div className="design-overview-section-heading"><h3>App-Aufnahmen</h3>
          {captures && !captureError && !captureLoading ? <span>{captures.items.length}{captures.moreAvailable ? '+' : ''} aus Karten-QA</span> : null}
        </div>
        {!hasCaptures && !captureError && !captureLoading &&
          <p className="design-overview-empty">Starte deine Website oder dein Browserspiel lokal. Prüfe dann die URL in der Karte, um hier einen Screenshot zu sehen.</p>}
        <BrowserCheck cards={available} onOpen={onOpenQaSetup} />
        {captureLoading ? <p role="status">Aufnahmen werden geladen…</p>
          : captureError ? <p className="inline-error" role="alert">Aufnahmen konnten nicht geladen werden. {captureError}</p>
          : hasCaptures ? <>
            <p className="design-overview-note">Jede Aufnahme zeigt den damaligen Stand und öffnet ihren Prüfbericht.</p>
            <div className="design-overview-grid">{captures?.items.map((capture) =>
              <CaptureTile key={capture.id} capture={capture} card={cardById.get(capture.cardId)}
                onOpen={() => onOpenQaReport(capture.cardId, capture.id)}
                onUseReference={(image) => onOpenReference(capture, image)} />)}</div>
          </> : null}
        <details className="design-overview-help"><summary>Wann wird ein Bild gespeichert?</summary>
          <p>Nach dem Laden der lokalen Seite speichert die Browser-QA ein Bild im Kartenbericht, sofern die Aufnahme gelingt. Die sechs neuesten Bilder erscheinen hier.</p>
          <p>In der Queue kannst du die Prüfung nach bestandenem npm-Test freigeben. Bei Browserspielen siehst du einen Moment nach dem Laden. Spielzüge und native Fenster prüft die Browser-QA nicht.</p>
          <p>Die Bilder dienen im Editor als Referenz. „Größen aufnehmen“ unter „Laufende App prüfen“ zeigt nur temporäre Bilder.</p>
        </details>
      </section>
    </div>
    <section className="design-overview-section" aria-label="Belege aus laufender App">
      <div className="design-overview-section-heading"><h3>Ausgewählte Elemente</h3>
        <button type="button" onClick={onOpenPreview}>Vorschau prüfen <ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>
      {selectionLoading ? <p role="status">Elemente werden geladen…</p>
        : selectionError ? <p className="inline-error" role="alert">Elemente konnten nicht geladen werden. {selectionError}</p>
        : selections.length ? <ul className="design-overview-evidence">{selections.slice(0, 3).map((selection) =>
          <li key={selection.id}><code>{selection.selector}</code><span>{selection.sourceUrl}</span></li>)}</ul>
          : <p className="design-overview-empty">Wähle in der lokalen Vorschau ein Element aus, um seine CSS-Werte zu speichern.</p>}
    </section>
  </div>;
}
