import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Mic, Square } from 'lucide-react';
import { FEEDBACK_TEXT } from '../../shared/feedback-round';
import type { ResultTrial, ResultTrialView, RoundFeedbackTarget, TrialFeedbackReceipt } from '../../shared/result-batch';
import { languageLocale, type LanguagePreference } from '../language';
import { teamCardNumbers } from '../team-card-numbers';
import { useVoiceClip } from '../use-voice-clip';
import { trialText } from './trial-feedback-language';
import './result-trial-feedback.css';

export function TrialRecord({ record, language }: { record: TrialFeedbackReceipt; language: LanguagePreference }) {
  const t = trialText(language);
  const moment = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString(languageLocale(language))}</time>;
  const past = record.source === 'report' && record.round?.kind === 'historical' ? record.round : undefined;
  return <details className="trial-record">
    <summary>{t(past ? 'earlier' : 'receipt')} · {(past ?? record).resultHead.slice(0, 9)}</summary>
    {past && <>
      <p>{t('earlier')} · {moment(past.testedAt)}<br /><code>{past.resultHead}</code></p>
      <p>{t('card')} · <code>{past.sourceHead}</code></p>
      <code>#{past.id}</code>
    </>}
    <p>{t(past ? 'destination' : 'tested')} · {moment(record.testedAt)}<br /><code>{record.resultHead}</code></p>
    <p>{t('card')} · <code>{record.sourceHead}</code></p>
    {record.source === 'report' ? <p>{t('recorded')} · {moment(record.recordedAt)}</p>
      : <p>{t('viewed')} · {moment(record.viewedAt)}<br /><bdi>{record.page}</bdi> · {t(record.viewport)}</p>}
    {record.withPicture && <p>{t('imageSaved')}</p>}
    <code>#{record.id}</code>
  </details>;
}

export function trialCardNumbers(cards: ResultTrial['cards']) {
  return teamCardNumbers(cards.map(row => ({ id: row.cardId })));
}

// Saving either form updates the cards and can replace the other report.
// Share only whether an editor is open. Drafts stay in their own components.
const FeedbackEditor = createContext<{ editing: boolean; change: (active: boolean) => void } | null>(null);

export function TrialFeedbackGroup({ children }: { children: ReactNode }) {
  const [editing, change] = useState(false);
  return <FeedbackEditor.Provider value={{ editing, change }}>{children}</FeedbackEditor.Provider>;
}

export function ResultTrialFeedback({ language, trial, view, hidden, disabled, previous, onEditing, onSaved, onOpenCard }: {
  language: LanguagePreference; hidden?: boolean; disabled: boolean;
  previous?: TrialFeedbackReceipt;
  onEditing: (value: boolean) => void; onSaved?: (receipt: TrialFeedbackReceipt) => void; onOpenCard?: (id: string) => void;
} & ({ trial: ResultTrial; view?: ResultTrialView } | { trial: RoundFeedbackTarget & { reportFeedbackId: string }; view?: never })) {
  const t = trialText(language);
  const group = useContext(FeedbackEditor);
  const mark = group?.change;
  const [editing, edit] = useState(false);
  const [cardId, choose] = useState('');
  const [text, write] = useState('');
  const [picture, include] = useState(false);
  const [error, fail] = useState('');
  const [saving, save] = useState(false);
  const [receipt, saved] = useState<TrialFeedbackReceipt>();
  const voice = useVoiceClip(words => write(value => [value.trim(), words].filter(Boolean).join('\n')), language);
  const field = useRef<HTMLSelectElement>(null);
  const live = useRef(true);
  const pending = useRef(false);
  const busy = voice.state !== 'idle';
  const numbers = trialCardNumbers(trial.cards);
  const label = (row: ResultTrial['cards'][number]) => numbers.get(row.cardId) + ' · ' + row.title;
  const card = trial.cards.find(row => row.cardId === cardId);
  const { projectId, id } = trial;
  const feedbackId = view ? view.feedbackId : trial.reportFeedbackId;
  const round = 'round' in trial ? trial.round : undefined;
  const past = round?.kind === 'historical' ? round : undefined;
  const action = t(view ? 'start' : past ? 'historyStart' : 'reportStart');
  const stamp = (value: { testedAt: string; resultHead: string; id: string }) =>
    [new Date(value.testedAt).toLocaleString(languageLocale(language)), value.resultHead.slice(0, 12), '#' + value.id.slice(0, 10)].join(' · ');
  const originLabel = past && t('earlier') + ' · ' + stamp(past);
  const targetLabel = past && t('destination') + ' · ' + stamp(trial);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useLayoutEffect(() => {
    if (voice.state !== 'opening' && voice.state !== 'recording') return;
    const stop = () => { if (document.hidden) voice.cancel(); };
    document.addEventListener('visibilitychange', stop);
    return () => document.removeEventListener('visibilitychange', stop);
  }, [voice]);
  useLayoutEffect(() => {
    if (!editing || !mark) return;
    mark(true);
    return () => mark(false);
  }, [editing, mark]);
  useLayoutEffect(() => {
    onEditing(editing);
    if (editing) field.current?.focus();
    return () => onEditing(false);
  }, [editing, onEditing]);

  // A new grant may follow a board refresh. Only the receipt can survive that
  // refresh, and only for the same verified report, destination and contribution.
  function matches(result: TrialFeedbackReceipt) {
    const target = trial.cards.find(row => row.cardId === result.cardId);
    if (!target || result.projectId !== projectId || result.id !== id || result.sourceHead !== target.sourceHead ||
      result.resultHead !== trial.resultHead || result.testedAt !== trial.testedAt) return false;
    if (view) return result.source === undefined && result.page === view.page && result.viewport === view.viewport;
    if (result.source !== 'report' || result.withPicture !== false || 'page' in result || 'viewport' in result ||
        'viewedAt' in result || !Number.isFinite(Date.parse(result.recordedAt))) return false;
    const origin = result.round;
    if (!round) return !origin;
    return !!origin && origin.id === round.id && origin.kind === round.kind && origin.runId === round.runId &&
      origin.activationId === round.activationId && origin.testedAt === round.testedAt && origin.resultHead === round.resultHead &&
      'roundHead' in target && origin.sourceHead === target.roundHead;
  }

  const invalid = hidden || disabled || busy || saving || !card || text.length > FEEDBACK_TEXT || !text.trim() && !(view && picture);
  async function submit() {
    if (!card || invalid || pending.current || !editing || !feedbackId) return;
    const source = view ? view.page + ' · ' + t(view.viewport) : t('reportSource');
    if (!window.confirm([t('save') + ' · ' + label(card), originLabel, targetLabel || trial.resultHead.slice(0, 12) + ' · ' + source,
      text.trim(), picture && t('image'), t('impact')].filter(Boolean).join('\n\n'))) return;
    pending.current = true;
    save(true); fail('');
    try {
      const shared = { projectId, id, feedbackId, cardId, text: text.trim(), language, confirm: true as const };
      const result = await window.studio.saveTrialFeedback(view
        ? { ...shared, page: view.page, viewport: view.viewport, withPicture: picture }
        : { ...shared, source: 'report', withPicture: false, ...(round && { round }) });
      if (!live.current) return;
      if (result.cardId !== cardId || result.withPicture !== picture || !matches(result)) throw Error();
      saved(result); edit(false); onSaved?.(result);
    } catch (reason) {
      if (live.current) fail(t(String(reason).includes('TRIAL_FEEDBACK_IMAGE') ? 'retryImage' :
        String(reason).includes('TRIAL_FEEDBACK_TEXT') ? 'retryText' : 'changed'));
    } finally { pending.current = false; if (live.current) save(false); }
  }

  if (hidden || view && view.frame.kind !== 'image') return null;
  if (!feedbackId || !window.studio.saveTrialFeedback) return <p>{t('unavailable')}</p>;
  if (!editing) {
    const candidate = receipt ?? (view ? undefined : previous);
    const shown = candidate && matches(candidate) ? candidate : undefined;
    return <>
      {shown && <div className="trial-feedback">
        <p role="status">{t('saved')} · {numbers.get(shown.cardId)} · <bdi>{trial.cards.find(row => row.cardId === shown.cardId)?.title}</bdi></p>
        <TrialRecord record={shown} language={language} />
        {onOpenCard && <button className="text-button" type="button" disabled={group?.editing} onClick={() => onOpenCard(shown.cardId)}>{t('open')}</button>}
      </div>}
      {!receipt && <button className="secondary-button trial-feedback-start" type="button" disabled={disabled || group?.editing}
        onClick={() => edit(true)}>{action}</button>}
    </>;
  }
  const discard = text || picture || busy ? t('discard') : undefined;
  return <section className="trial-feedback" aria-label={action}
    data-feedback-editor="" data-feedback-discard={discard} data-feedback-saving={saving || undefined}>
    {past && <p>{originLabel}<br />{targetLabel}</p>}
    <label>{t('target')}
      <select value={cardId} ref={field} disabled={disabled || busy || saving || !!text || picture}
        onChange={event => choose(event.currentTarget.value)}>
        <option value="">{t('choose')}</option>
        {trial.cards.map(row => <option key={row.cardId} value={row.cardId}>{label(row)}</option>)}
      </select>
    </label>
    {card && <>
      <label>{t('text')}<textarea value={text} rows={3} maxLength={FEEDBACK_TEXT} disabled={disabled || saving || busy}
        onChange={event => write(event.currentTarget.value)} /></label>
      <div className="trial-feedback-buttons">
        <button type="button" className="text-button" onClick={voice.toggle}
          disabled={disabled || saving || voice.state === 'opening' || voice.state === 'working'}>
          {voice.state === 'recording' ? <Square size={14} aria-hidden /> : <Mic size={16} aria-hidden />}
          {t(voice.state === 'recording' ? 'stop' : voice.state === 'working' ? 'working' : 'voice')}
        </button>
        {busy && <button type="button" className="text-button" onClick={voice.cancel}>{t('cancelVoice')}</button>}
      </div>
      {voice.error && <p role="alert">{voice.error}</p>}
      {view && <label><input type="checkbox" checked={picture} disabled={disabled || saving || busy}
        onChange={event => include(event.currentTarget.checked)} /> {t('image')}</label>}
      <p>{t('impact')}</p>
    </>}
    {text.length > FEEDBACK_TEXT ? <p role="alert">{t('retryText')}</p> : error && <p role="alert">{error}</p>}
    <div className="trial-feedback-buttons">
      {card && <button type="button" className="primary-button" disabled={invalid} onClick={() => void submit()}>{t('save')}</button>}
      <button type="button" className="text-button" disabled={saving} onClick={() => {
        if (pending.current || (discard && !window.confirm(discard))) return;
        voice.cancel(); edit(false); choose(''); write(''); include(false); fail('');
      }}>{t('cancel')}</button>
    </div>
  </section>;
}
