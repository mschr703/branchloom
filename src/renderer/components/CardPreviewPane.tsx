import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, MonitorPlay, PictureInPicture2, RotateCw, X } from 'lucide-react';
import type { CardPageState } from '../../shared/card-page';
import { browserOwnerKey, CARD_PREVIEW_ENDED, type TeamBrowserOwner } from '../../shared/browser-space';
import type { DevEnvironmentProfile } from '../../shared/dev-environment';
import type { BrowserState, Card } from '../../shared/types';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useBrowserViewport } from '../use-browser-viewport';
import { PageMarkButton, PageMarkNote, usePageMarks, type MarkTarget, type PageMarks } from './CardPageMark';
import { cardPageCopy, pageProblem } from './card-page-language';
import './card-preview-pane.css';

export type { MarkTarget } from './CardPageMark';
type PreviewCard = Pick<Card, 'id' | 'projectId' | 'title'> & { archivedAt?: string | null; /** Set for a shared card. Its `id` is the `teamCardKey` then. */ team?: TeamBrowserOwner };

/** The page next to a card. It opens on request only, belongs to this one card and closes with it. */
export function useCardPreview(card: PreviewCard, { onFull, target }: { onFull?: (() => void) | undefined; /** Asked anew each time, because runs start and end. */ target?: (() => MarkTarget) | undefined } = {}): { open: boolean; /** A note on a marked spot waits to be sent. */ unsent: boolean; runId: string | null; show: () => void; button: ReactNode; pane: ReactNode } {
  const t = cardPageCopy(useUiLanguage()), [openFor, setOpenFor] = useState<string | null>(null), [runId, setRunId] = useState<string | null>(null);
  const marks = usePageMarks(card.id), button = useRef<HTMLButtonElement>(null), open = openFor === card.id;
  const show = useCallback(() => setOpenFor(card.id), [card.id]);
  const close = useCallback(() => { marks.cancel(); setOpenFor(null); button.current?.focus(); }, [marks.cancel]);
  useEffect(() => () => { setOpenFor(null); setRunId(null); }, [card.id]);
  return { open, unsent: Boolean(marks.mark && marks.note.trim()), runId, show,
    button: <button ref={button} type="button" className="text-button card-preview-toggle" aria-pressed={open} onClick={open ? close : show}><MonitorPlay size={15} aria-hidden="true" /> {t('preview')}</button>,
    pane: open ? <CardPreviewPane key={card.id} card={card} onClose={close} onStarted={setRunId} onFull={onFull} marks={marks} target={card.archivedAt ? undefined : target} /> : null };
}

function CardPreviewPane({ card, onClose, onStarted, onFull, marks, target }: { marks: PageMarks; target: (() => MarkTarget) | undefined; card: PreviewCard; onClose: () => void; onStarted: (runId: string) => void; onFull: (() => void) | undefined }) {
  const language = useUiLanguage(), t = cardPageCopy(language);
  const [latest, setLatest] = useState<BrowserState | null>(null), [page, setPage] = useState<CardPageState | null>(null), [profile, setProfile] = useState<DevEnvironmentProfile | null>(null);
  const [address, setAddress] = useState(''), [error, setError] = useState(''), [starting, setStarting] = useState<'asked' | 'runs' | null>(null), [enlarged, setEnlarged] = useState(false);
  const owner = browserOwnerKey(card.team ?? { kind: 'project', projectId: card.projectId });
  const pane = useRef<HTMLElement>(null), viewport = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), live = useRef(true);
  // Only the page of this card may appear here. Another card or project can have used the browser meanwhile.
  const away = latest?.windows?.find(item => item.card?.id === card.id) ?? null;
  const tab = away ?? (latest?.space.key === owner ? latest.tabs.find(item => item.id === latest.activeTabId && item.card?.id === card.id) ?? null : null);
  const run = page?.run?.managed && page.run.state === 'ready' ? page.run : null, own = Boolean(tab && run && tab.url.startsWith(new URL('/', run.url).href));
  const fail = (reason: unknown) => { if (live.current) setError(failureText(reason)); };
  useBrowserViewport(viewport, Boolean(tab?.url && !tab.error && !away), fail);

  async function visit(target: string | null) {
    setError('');
    try { const next = await window.studio.openCardPage({ cardId: card.id, address: target, ...(card.team && { title: card.title }) }); if (live.current) setPage(next); }
    catch (reason) { fail(reason); }
  }

  useEffect(() => {
    live.current = true;
    pane.current?.focus({ preventScroll: true });
    const unsubscribe = window.studio.onBrowserState(setLatest);
    void Promise.all([window.studio.cardPage(card.id), window.studio.browserState()]).then(async ([known, browser]) => {
      if (!live.current) return;
      setPage(known); setLatest(browser);
      const there = browser.windows?.some(item => item.card?.id === card.id) || browser.space.key === owner && browser.tabs.some(item => item.id === browser.activeTabId && item.card?.id === card.id && item.url && !item.error);
      if (there) return;
      if (known.next.url) await visit(null);
      else field.current?.focus();
      if (known.canStart && live.current) { const saved = await window.studio.devEnvironmentProfile(card.projectId); if (live.current) setProfile(saved); }
    }).catch(fail);
    return () => { live.current = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!tab?.url) return;
    setAddress(tab.url);
    void window.studio.cardPage(card.id).then(next => { if (live.current) setPage(next); }).catch(fail);
  }, [tab?.url]);

  // Its window was closed. Another card may have used the browser meanwhile, then the page is fetched back.
  const wasAway = useRef(false);
  useEffect(() => { if (wasAway.current && !away && !tab) void visit(null); wasAway.current = Boolean(away); }, [away]);

  useEffect(() => {
    if (starting !== 'runs') return;
    const timer = setInterval(() => void window.studio.cardPage(card.id).then(async next => {
      if (!live.current || next.run?.state === 'starting') return;
      setStarting(null); setPage(next);
      if (next.run?.managed && next.run.state === 'ready') await visit(next.run.url);
      else setError(t('startFailed'));
    }).catch(reason => { if (live.current) setStarting(null); fail(reason); }), 1200);
    return () => clearInterval(timer);
  }, [starting]);

  async function start() {
    if (!profile || starting) return;
    setError(''); setStarting('asked');
    pane.current?.focus({ preventScroll: true });
    try { onStarted((await window.studio.startCardDevEnvironment({ cardId: card.id, expectedProfileFingerprint: profile.fingerprint })).id); if (live.current) setStarting('runs'); }
    catch (reason) { if (live.current) setStarting(null); fail(reason); }
  }

  async function keepHome(target: string | null) {
    setError('');
    try { const home = await window.studio.setProjectStartPage({ projectId: card.projectId, address: target, ...(card.team && { team: { workspaceId: card.team.workspaceId, memberId: card.team.memberId } }) }); if (live.current) setPage(old => old && { ...old, home }); }
    catch (reason) { fail(reason); }
  }

  // Over the card, the page would hide the instructions the note has just moved to.
  const showCard = () => { const drawer = pane.current?.nextElementSibling; if (drawer && getComputedStyle(drawer).visibility === 'hidden') onClose(); };
  const move = (action: 'open' | 'focus' | 'dock') => { setError(''); void window.studio.cardPageWindow({ cardId: card.id, action }).then(next => {
    if (!live.current) return;
    setLatest(next);
    if (action === 'open') { setEnlarged(false); if (!enlarged) showCard(); }
  }).catch(fail); };
  const act = (action: () => Promise<BrowserState>) => { setError(''); void action().then(next => { if (live.current) setLatest(next); }).catch(fail); };
  const submit = (event: FormEvent) => { event.preventDefault(); if (address.trim()) void visit(address); };
  const starter = profile ? <div className="card-preview-start"><p>{t('runs')} <code>{[profile.executable, ...profile.args].join(' ')}</code></p>
    <button type="button" className="secondary-button" disabled={starting !== null} onClick={() => void start()}>{t('start')}</button></div> : null;
  const source = own ? t('own') : tab && page?.home === tab.url ? t('project') : null;

  return <section ref={pane} tabIndex={-1} className={enlarged ? 'card-preview-pane enlarged' : 'card-preview-pane'} aria-label={t('label', card.title)} onKeyDown={event => {
    if (event.key !== 'Escape') return;
    // Otherwise a card in a dialog would close together with its preview.
    event.preventDefault(); event.stopPropagation();
    if (marks.waiting) marks.cancel(); else if (enlarged) setEnlarged(false); else onClose();
  }}>
    <div className="card-preview-bar">
      {away ? <p>{away.url}</p> : <>
      <button type="button" className="icon-button" aria-label={t('back')} title={t('back')} disabled={!tab?.canGoBack} onClick={() => act(() => window.studio.browserBack())}><ArrowLeft size={17} /></button>
      <button type="button" className="icon-button" aria-label={t('forward')} title={t('forward')} disabled={!tab?.canGoForward} onClick={() => act(() => window.studio.browserForward())}><ArrowRight size={17} /></button>
      <button type="button" className="icon-button" aria-label={t('reload')} title={t('reload')} disabled={!tab?.url} onClick={() => act(() => window.studio.browserReload())}><RotateCw size={17} className={tab?.loading ? 'spin' : undefined} /></button>
      <form onSubmit={submit}><label className="sr-only" htmlFor="card-preview-address">{t('address')}</label>
        <input ref={field} id="card-preview-address" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="localhost:5173" value={address} onChange={event => setAddress(event.target.value)} />
        <button type="submit" className="secondary-button">{t('open')}</button></form></>}
      {target ? <PageMarkButton marks={marks} disabled={!tab?.url || Boolean(tab.error)} /> : null}
      {away ? null : <><button type="button" className="icon-button" aria-label={t('detach')} title={t('detach')} disabled={!tab?.url || Boolean(tab.error)} onClick={() => move('open')}><PictureInPicture2 size={17} /></button>
      <button type="button" className="icon-button card-preview-enlarge" aria-label={t(enlarged ? 'shrink' : 'enlarge')} title={t(enlarged ? 'shrink' : 'enlarge')} onClick={() => setEnlarged(!enlarged)}>{enlarged ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button></>}
      <button type="button" className="icon-button" aria-label={t('close')} title={t('close')} onClick={onClose}><X size={17} /></button>
    </div>
    {error ? <p className="card-preview-error" role="alert">{shownFailure(language, error)}</p> : null}
    {target ? <PageMarkNote marks={marks} target={target()} onDrafted={showCard} /> : null}
    <div className="card-preview-viewport" ref={viewport}>
      {starting ? <p role="status">{t('starting')}</p>
        : away ? <div><h3>{t('away')}</h3><p>{t('awayHint')}</p><div className="card-preview-away"><button type="button" className="secondary-button" onClick={() => move('focus')}>{t('showWindow')}</button>
          <button type="button" className="text-button" onClick={() => move('dock')}>{t('dock')}</button></div></div>
        : tab?.error ? <div><p role="alert">{pageProblem(language, { url: tab.url, error: tab.error })}</p>
          <button type="button" className="secondary-button" onClick={() => void visit(tab.error === CARD_PREVIEW_ENDED ? null : tab.url)}>{t('retry')}</button>{run ? null : starter}</div>
        : !tab?.url && page ? <div><h3>{t('choose')}</h3><p>{t('chooseHint')}{card.team ? ` ${t('ownDevice')}` : ''}</p>{starter}<p>{t('noWeb')}</p></div> : null}
    </div>
    <footer>
      {tab?.url ? <p>{source ? `${source}. ` : ''}{t('session')}</p> : <p>{page?.home ? t('homeHint') : ''}</p>}
      {tab?.url && !tab.error && !own && page?.home !== tab.url ? <button type="button" className="text-button" title={t('homeHint')} onClick={() => void keepHome(tab.url)}>{t('homeSet')}</button> : null}
      {tab?.url && onFull && !away ? <button type="button" className="text-button" onClick={onFull}>{t('full')}</button> : null}
      {page?.home && !own ? <button type="button" className="text-button" onClick={() => void keepHome(null)}>{t('homeRemove')}</button> : null}
    </footer>
  </section>;
}
