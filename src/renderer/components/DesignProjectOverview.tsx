import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { useDesignToolText } from './design-tool-phrases-language';
import { languageLocale } from '../language';
import { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { Card, ProjectQaCapture, ProjectQaCaptureIndex } from '../../shared/types';
import type { ProjectWireframeIndex, WireframeElement } from '../../shared/card-wireframe';
import type { DesignSelection } from '../../shared/design-inspection';

function MiniArtboard({ elements }: { elements: WireframeElement[] }) {
  return <span className="design-overview-artboard" aria-hidden="true"><span className="design-overview-artboard-stage">{elements.slice(0, 18).map((item) => <span key={item.id} className={`design-overview-shape kind-${item.kind}`} style={{ left: `${item.x / 9.6}%`, top: `${item.y / 6}%`, width: `${item.width / 9.6}%`, height: `${item.height / 6}%` }} />)}</span></span>;
}

function CaptureTile({ capture, card, onOpen, onUseReference }: { capture: ProjectQaCapture; card: Card | undefined; onOpen: () => void | Promise<void>; onUseReference: (image: string) => void }) {
  const language = useUiLanguage();
  const t = previewLabels(language);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    void window.studio.cardQaScreenshot({ cardId: capture.cardId, reportId: capture.id })
      .then((dataUrl) => { if (mounted) { if (dataUrl.startsWith('data:image/png;base64,')) setImage(dataUrl); else setError(true); } })
      .catch(() => { if (mounted) setError(true); });
    return () => { mounted = false; };
  }, [capture.cardId, capture.id]);
  let route = t('local');
  try { route = new URL(capture.requestedUrl).pathname || '/'; } catch { /* Legacy report without a valid URL. */ }
  const date = new Date(capture.endedAt);
  const when = Number.isNaN(date.getTime()) ? t('unknownTime') : new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' }).format(date);
  return <div className="design-overview-capture-tile"><button type="button" className="design-overview-capture"
    data-report-id={capture.id} disabled={!card} onClick={() => void onOpen()}
    aria-label={t('report', card?.title ?? t('missingCard'), route, when)}>
    <span className="design-overview-capture-image">{image ? <img src={image} alt={t('captureAlt', route)} onError={() => { setImage(null); setError(true); }} /> : <span>{error ? t('unavailable') : t('loadingCapture')}</span>}</span>
    <span className="design-overview-document-text"><strong>{card?.title ?? t('absentCard')}</strong><small>{route} · {capture.viewportWidth} × {capture.viewportHeight}</small><span>{when} {t('qa')} {capture.status === 'passed' ? t('passed') : capture.status === 'failed' ? t('findings') : t('error')}</span></span>
  </button><button type="button" className="design-overview-reference-action" disabled={!card || !image} onClick={() => { if (image) onUseReference(image); }}>{t('reference')}</button></div>;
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
  const t = previewLabels(useUiLanguage());
  const [picked, setPicked] = useState('');
  const selected = picked || (cards.length === 1 ? cards[0]!.id : '');
  const current = cards.find((card) => card.id === selected);
  if (!cards.length) return <p className="design-overview-empty">{t('needCard')}</p>;
  return <div className="design-overview-qa">
    <select aria-label={t('qaCard')} value={current?.id ?? ''} title={current?.title}
      onChange={(event) => setPicked(event.currentTarget.value)}>
      <option value="" disabled>{t('chooseCard')}</option>
      {cards.map((card) => <option value={card.id} key={card.id}>#{card.id.slice(0, 6)} · {card.title}</option>)}
    </select>
    <button type="button" className="secondary-button" disabled={!current}
      onClick={() => { if (current) void onOpen(current.id); }}>{t('openQA')} <ArrowUpRight size={15} aria-hidden="true" /></button>
  </div>;
}

export function DesignProjectOverview({ cards, index, captures, selections, loading, error, captureLoading, captureError,
  selectionLoading, selectionError, onRefresh, onOpenDraft, onOpenQaSetup, onOpenQaReport, onOpenReference, onOpenPreview }: OverviewProps) {
  const t = previewLabels(useUiLanguage());
  const { message } = useDesignToolText();
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const available = cards.filter((card) => !card.archivedAt);
  // A finished card rarely needs its first draft.
  const drawable = [...available.filter((card) => !card.completedAt), ...available.filter((card) => card.completedAt)];
  const hasCaptures = Boolean(captures?.items.length);
  const refreshing = loading || captureLoading || selectionLoading;
  return <div className="design-overview">
    <div className={`design-overview-primary${hasCaptures ? ' has-captures' : ''}`}>
      <section className="design-overview-section" aria-label={t('savedDrafts')}>
        <div className="design-overview-section-heading"><h3>{t('drafts')}</h3>
          {index?.items.length && !error && !loading ? <span>{index.items.length}{index.moreAvailable ? '+' : ''}</span> : null}
          <button type="button" data-design-view="draft" onClick={() => onOpenDraft()}>{t('openDraft')} <ArrowUpRight size={15} aria-hidden /></button>
        </div>
        {loading ? <p role="status">{t('loadingDrafts')}</p>
          : error ? <p className="inline-error" role="alert">{t('draftError')} {message(error)}</p>
          : index?.items.length ? <>
            <div className="design-overview-grid">{index.items.map((item) => {
              const card = cardById.get(item.cardId);
              return <button key={item.cardId} type="button" className="design-overview-document" onClick={() => onOpenDraft(item.cardId)}
                aria-label={t('openDraftFor', item.title, card?.title ?? t('removed'))}>
                <MiniArtboard elements={item.elements} />
                <span className="design-overview-document-text"><strong>{item.title}</strong><small>{card?.title ?? t('absentTask')}</small>
                  <span>{item.approvedRevision === item.revision ? t('approved') : t('unapproved')} {t('version')} {item.revision}</span>
                </span>
              </button>;
            })}</div>
            {index.moreAvailable ? <p className="design-overview-note">{t('recent')}</p> : null}
          </> : <div className="design-overview-first-draft">
            <div><strong>{t('firstDraft')}</strong>
              {available.length ? <>
                <p>{t('draftHint')}</p>
                <div className="design-overview-start-cards" aria-label={t('chooseDraft')}>
                  {drawable.slice(0, 3).map((card) => <button key={card.id} type="button" onClick={() => onOpenDraft(card.id)}>
                    <span>{card.title}</span><ArrowUpRight size={15} aria-hidden="true" />
                  </button>)}
                  {available.length > 3 && <button type="button" onClick={() => onOpenDraft()}>{t('anotherCard')} <ArrowUpRight size={15} aria-hidden="true" /></button>}
                </div>
              </> : <p>{t('createCard')}</p>}
            </div>
          </div>}
      </section>
      <section className="design-overview-section" aria-label={t('savedCaptures')}>
        <div className="design-overview-section-heading"><h3>{t('captures')}</h3>
          {captures?.items.length && !captureError && !captureLoading ? <span>{captures.items.length}{captures.moreAvailable ? '+' : ''}</span> : null}
          <button type="button" className="design-overview-refresh" disabled={refreshing} title={t('refresh')} onClick={onRefresh}
            aria-label={refreshing ? t('loading') : t('refresh')}><RefreshCw size={15} aria-hidden="true" /></button>
        </div>
        {!hasCaptures && !captureError && !captureLoading &&
          <p className="design-overview-empty">{t('startLocal')}</p>}
        <BrowserCheck cards={available} onOpen={onOpenQaSetup} />
        {captureLoading ? <p role="status">{t('loadingCaptures')}</p>
          : captureError ? <p className="inline-error" role="alert">{t('capturesError')} {message(captureError)}</p>
          : hasCaptures ? <>
            <p className="design-overview-note">{t('capturedState')}</p>
            <div className="design-overview-grid">{captures?.items.map((capture) =>
              <CaptureTile key={capture.id} capture={capture} card={cardById.get(capture.cardId)}
                onOpen={() => onOpenQaReport(capture.cardId, capture.id)}
                onUseReference={(image) => onOpenReference(capture, image)} />)}</div>
          </> : null}
        <details className="design-overview-help"><summary>{t('when')}</summary>
          <p>{t('agentHint')}</p>
          <p>{t('latestImages')}</p>
          <p>{t('qaLimits')}</p>
          <p>{t('temporary')}</p>
        </details>
      </section>
    </div>
    <section className="design-overview-section" aria-label={t('evidence')}>
      <div className="design-overview-section-heading"><h3>{t('elements')}</h3>
        <button type="button" onClick={onOpenPreview}>{t('checkPreview')} <ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>
      {selectionLoading ? <p role="status">{t('loadingElements')}</p>
        : selectionError ? <p className="inline-error" role="alert">{t('elementsError')} {message(selectionError)}</p>
        : selections.length ? <ul className="design-overview-evidence">{selections.slice(0, 3).map((selection) =>
          <li key={selection.id}><code>{selection.selector}</code><span>{selection.sourceUrl}</span></li>)}</ul>
          : <p className="design-overview-empty">{t('selectElement')}</p>}
    </section>
  </div>;
}
