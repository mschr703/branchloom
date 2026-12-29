import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { ResultTrial, ResultTrialPage, ResultTrialView, TrialFeedbackReceipt } from '../../shared/result-batch';
import { ProjectImage, ProjectNavigation } from './TeamJointProject';
import { useJointText } from './joint-phrases-language';
import { presentationText } from './presentation-text';
import { ResultTrialFeedback, trialCardNumbers } from './ResultTrialFeedback';

const change = { added: 'Neu', modified: 'Geändert', deleted: 'Gelöscht' } as const;

export function ResultTrialReport({ trial, language, disabled, refresh, editing, onEditing, onSaved, onOpenCard }: {
  trial: ResultTrial; language: LanguagePreference; disabled: boolean; refresh: () => void;
  editing: boolean; onEditing: (value: boolean) => void; onSaved: () => void; onOpenCard?: (id: string) => void;
}) {
  const t = presentationText(language);
  const label = useJointText();
  const [view, setView] = useState<ResultTrialView>();
  const [previous, remember] = useState<TrialFeedbackReceipt>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { projectId, id, pages } = trial;
  const numbers = trialCardNumbers(trial.cards);
  const [app, setApp] = useState<'ready' | 'opening' | 'failed'>();
  const launch = useRef<{ opening: boolean } | null>(null);
  useLayoutEffect(() => {
    const current = { opening: false };
    launch.current = current;
    setApp(undefined);
    if (typeof window.studio.trialAppAvailable === 'function' && typeof window.studio.openTrialApp === 'function') {
      void window.studio.trialAppAvailable({ projectId, id }).then(available => {
        if (launch.current === current && available === true) setApp('ready');
      }).catch(() => undefined);
    }
    return () => { launch.current = null; };
  }, [projectId, id]);

  async function openApp() {
    const current = launch.current;
    if (!app || !current || current.opening || disabled || loading || editing) return;
    current.opening = true;
    setApp('opening');
    try {
      await window.studio.openTrialApp({ projectId, id, language });
      if (launch.current === current) setApp('ready');
    } catch (error) {
      if (launch.current === current) setApp(error instanceof Error && error.name === 'AbortError' ? 'ready' : 'failed');
    } finally { current.opening = false; }
  }

  const close = () => {
    ticket.current++;
    setView(undefined);
    setLoading(false);
  };
  useLayoutEffect(() => {
    // A local comment is tied to this exact frame. Losing access still unmounts
    // the report, and saving checks the grant again in the main process.
    const hide = () => { if (document.hidden && !editing) close(); };
    document.addEventListener('visibilitychange', hide);
    return () => { ticket.current++; document.removeEventListener('visibilitychange', hide); };
  }, [editing]);
  useLayoutEffect(() => {
    if (view && !panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    else if (!view && ticket.current) trigger.current?.focus({ preventScroll: true });
  }, [view]);

  async function load(page: string, viewport: ResultTrialPage['viewport']) {
    if (disabled || loading || editing) return;
    const token = ++ticket.current;
    setLoading(true);
    setFailed(false);
    try {
      const result = await window.studio.resultTrialPage({ projectId, id, page, viewport });
      if (token !== ticket.current) return;
      if (result.projectId !== projectId || result.id !== id || result.page !== page || result.viewport !== viewport)
        throw Error();
      setView(result);
    } catch {
      if (token === ticket.current) {
        setView(undefined);
        setFailed(true);
        refresh();
      }
    } finally { if (token === ticket.current) setLoading(false); }
  }
  const still = pages.length ? <button className="secondary-button" ref={trigger} type="button" disabled={loading || disabled || editing}
    onClick={() => void load('index.html', window.matchMedia?.('(max-width: 640px)').matches ? 'mobile' : 'desktop')}>
    {t('try')}</button> : <p>{t('noPage')}</p>;
  return <div className="batch-trial">
    <strong role="status">{t('tested')} · <code title={trial.resultHead}>{trial.resultHead.slice(0, 9)}</code></strong>
    <p>npm run {trial.scriptName} · {new Date(trial.testedAt).toLocaleString(language)}</p>
    <details className="batch-changes">
      <summary>{t('report')} · {trial.cards.length}</summary>
      <div className="batch-target"><bdi>{trial.targetBranch}</bdi><code title={trial.targetHead}>{trial.targetHead.slice(0, 9)}</code></div>
      {trial.cards.map(card => <div className="batch-target" key={card.cardId}>
        <bdi>{numbers.get(card.cardId)} · {card.title}</bdi><code title={card.sourceHead}>{card.sourceHead.slice(0, 9)}</code>
      </div>)}
      <ul>{trial.changes.map(file => <li key={file.path}>{label(change[file.kind])} · <bdi>{file.path}</bdi></li>)}</ul>
      {trial.openFiles && <p>{t('ownFiles')}</p>}
    </details>
    {view ? <div className="joint-project" ref={panel} tabIndex={-1}>
      <div className="joint-web-bar">
        <button type="button" className="text-button" disabled={editing} onClick={close}>
          <ArrowLeft size={16} aria-hidden="true" />{label('Zum Prüfbericht')}</button>
        <ProjectNavigation pages={pages} page={view.page} viewport={view.viewport} loading={loading || disabled || editing} load={load} />
      </div>
      <div className="joint-web-surface" aria-busy={loading}>
        <ProjectImage key={view.page + view.viewport} frame={view.frame} page={view.page} revision="current"
          other={{ kind: 'missing' }} disabled={loading || disabled || editing} navigate={page => void load(page, view.viewport)} />
      </div>
      <p>{label('Statische Aufnahme mit lokalen Seitenlinks. Projektskripte, Formulare und externe Inhalte sind gesperrt.')}</p>
      <ResultTrialFeedback key={view.feedbackId} language={language} trial={trial} view={view} disabled={loading || disabled}
        onEditing={onEditing} onOpenCard={onOpenCard} onSaved={onSaved} />
    </div> : app ? <div className="batch-target">
      {still}
      <button type="button" className="secondary-button trial-app" aria-busy={app === 'opening'}
        disabled={disabled || loading || editing || app === 'opening'} onClick={() => void openApp()}>
        {t(app === 'opening' ? 'openingApp' : 'tryApp')}
      </button>
    </div> : still}
    {/* Keep the receipt when returning from a page. Only a fresh report grant can be used again. */}
    {!!trial.reportFeedbackId && <ResultTrialFeedback key={trial.reportFeedbackId} hidden={!!view} language={language} trial={trial}
      disabled={loading || disabled || app === 'opening'} onEditing={onEditing} onOpenCard={onOpenCard}
      previous={previous} onSaved={receipt => { remember(receipt); onSaved(); }} />}
    {!view && app === 'failed' && <p role="alert">{t('appFailed')}</p>}
    {loading && <p role="status">{label('Die Seite wird lokal geprüft und dargestellt …')}</p>}
    {failed && <p role="alert">{t('trialUnavailable')}</p>}
  </div>;
}
