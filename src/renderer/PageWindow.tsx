import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import { CARD_PREVIEW_ENDED } from '../shared/browser-space';
import type { PageWindowAPI } from '../shared/page-window';
import type { BrowserTabState } from '../shared/types';
import { cardPageCopy, pageProblem } from './components/card-page-language';
import './components/card-preview-pane.css';
import { failureText } from './failure-text';
import { currentLanguage } from './language';
import { shownFailure } from './phrase-book';
import { themeColorScheme, useTheme } from './theme';
import { useBrowserViewport } from './use-browser-viewport';

/** The page of one card in a window of its own. The app keeps the card, its agent and the notes on marked spots. */
export function PageWindow({ api }: { api: PageWindowAPI }) {
  const [language, setLanguage] = useState(currentLanguage), [theme] = useTheme(), t = cardPageCopy(language);
  const [tab, setTab] = useState<BrowserTabState | null>(null), [address, setAddress] = useState(''), [error, setError] = useState('');
  const viewport = useRef<HTMLDivElement>(null), title = tab?.card?.title ?? '';
  const act = (action: Promise<void>) => { setError(''); action.catch((reason: unknown) => setError(failureText(reason))); };
  useBrowserViewport(viewport, Boolean(tab?.url && !tab.error), reason => setError(failureText(reason)), api);

  useEffect(() => {
    const unsubscribe = api.onState(setTab);
    void api.state().then(known => setTab(old => old ?? known)).catch((reason: unknown) => setError(failureText(reason)));
    // Chosen in the app and stored for all of its windows.
    const follow = () => setLanguage(currentLanguage());
    window.addEventListener('storage', follow);
    return () => { unsubscribe(); window.removeEventListener('storage', follow); };
  }, [api]);
  useEffect(() => { if (tab?.url) setAddress(tab.url); }, [tab?.url]);
  useEffect(() => { document.title = title ? `${title} · ${t('preview')}` : t('preview'); document.documentElement.lang = language; }, [title, language]);
  useEffect(() => {
    const { dataset, style } = document.documentElement;
    dataset.theme = style.colorScheme = themeColorScheme(theme); dataset.palette = theme;
  }, [theme]);

  const submit = (event: FormEvent) => { event.preventDefault(); if (address.trim()) act(api.open(address)); };
  return <main className="card-preview-pane page-window" aria-label={t('label', title)}>
    <div className="card-preview-bar">
      <button type="button" className="icon-button" aria-label={t('back')} title={t('back')} disabled={!tab?.canGoBack} onClick={() => act(api.back())}><ArrowLeft size={17} /></button>
      <button type="button" className="icon-button" aria-label={t('forward')} title={t('forward')} disabled={!tab?.canGoForward} onClick={() => act(api.forward())}><ArrowRight size={17} /></button>
      <button type="button" className="icon-button" aria-label={t('reload')} title={t('reload')} disabled={!tab?.url} onClick={() => act(api.reload())}><RotateCw size={17} className={tab?.loading ? 'spin' : undefined} /></button>
      <form onSubmit={submit}><label className="sr-only" htmlFor="page-window-address">{t('address')}</label>
        <input id="page-window-address" type="text" inputMode="url" autoComplete="off" spellCheck={false} value={address} onChange={event => setAddress(event.target.value)} />
        <button type="submit" className="secondary-button">{t('open')}</button></form>
    </div>
    {error ? <p className="card-preview-error" role="alert">{shownFailure(language, error)}</p> : null}
    <div className="card-preview-viewport" ref={viewport}>
      {tab?.error ? <div><p role="alert">{pageProblem(language, { url: tab.url, error: tab.error })}</p>
        <button type="button" className="secondary-button" onClick={() => act(api.open(tab.error === CARD_PREVIEW_ENDED ? null : tab.url))}>{t('retry')}</button></div> : null}
    </div>
  </main>;
}
