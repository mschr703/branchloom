import { useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { FEEDBACK_TEXT } from '../../shared/feedback-round';
import type { ResultTrial, ResultTrialView, TrialFeedbackReceipt } from '../../shared/result-batch';
import { languageLocale, type LanguagePreference } from '../language';
import { useVoiceClip } from '../use-voice-clip';
import { trialText } from './trial-feedback-language';
import './result-trial-feedback.css';

export function TrialRecord({ record, language }: { record: TrialFeedbackReceipt; language: LanguagePreference }) {
  const t = trialText(language);
  const moment = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString(languageLocale(language))}</time>;
  return <details className="trial-record">
    <summary>{t('receipt')} · {record.resultHead.slice(0, 9)}</summary>
    <p>{t('tested')} · {moment(record.testedAt)}<br /><code>{record.resultHead}</code></p>
    <p>{t('card')} · <code>{record.sourceHead}</code></p>
    <p>{t('viewed')} · {moment(record.viewedAt)}<br /><bdi>{record.page}</bdi> · {t(record.viewport)}</p>
    {record.withPicture && <p>{t('imageSaved')}</p>}
    <code>#{record.id}</code>
  </details>;
}

export function ResultTrialFeedback({ language, trial, view, disabled, onEditing, onSaved, onOpenCard }: {
  language: LanguagePreference; trial: ResultTrial; view: ResultTrialView; disabled: boolean;
  onEditing: (value: boolean) => void; onSaved: () => void; onOpenCard?: (id: string) => void;
}) {
  const t = trialText(language);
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
  const card = trial.cards.find(row => row.cardId === cardId);
  const { projectId, id, page, viewport, feedbackId } = view;
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useLayoutEffect(() => {
    onEditing(editing);
    if (editing) field.current?.focus();
    return () => onEditing(false);
  }, [editing, onEditing]);

  const invalid = disabled || busy || saving || !card || text.length > FEEDBACK_TEXT || !text.trim() && !picture;
  async function submit() {
    if (!card || invalid || pending.current || !editing || !feedbackId) return;
    if (!window.confirm([t('save') + ' · ' + card.title, trial.resultHead.slice(0, 12) + ' · ' + page + ' · ' + t(viewport),
      text.trim(), picture && t('image'), t('impact')].filter(Boolean).join('\n\n'))) return;
    pending.current = true;
    save(true); fail('');
    try {
      const result = await window.studio.saveTrialFeedback({ projectId, id, page, viewport, feedbackId, cardId, text: text.trim(),
        withPicture: picture, language, confirm: true });
      if (!live.current) return;
      if (result.projectId !== projectId || result.id !== id || result.page !== page || result.viewport !== viewport ||
        result.cardId !== cardId || result.sourceHead !== card.sourceHead || result.resultHead !== trial.resultHead ||
        result.testedAt !== trial.testedAt || result.withPicture !== picture) throw Error();
      saved(result); edit(false); onSaved();
    } catch (reason) {
      if (live.current) fail(t(String(reason).includes('TRIAL_FEEDBACK_IMAGE') ? 'retryImage' :
        String(reason).includes('TRIAL_FEEDBACK_TEXT') ? 'retryText' : 'changed'));
    } finally { pending.current = false; if (live.current) save(false); }
  }

  if (view.frame.kind !== 'image') return null;
  if (!feedbackId || !window.studio.saveTrialFeedback) return <p>{t('unavailable')}</p>;
  if (receipt) return <div className="trial-feedback">
    <p role="status">{t('saved')} · <bdi>{card?.title}</bdi></p>
    <TrialRecord record={receipt} language={language} />
    {onOpenCard && <button className="text-button" type="button" onClick={() => onOpenCard(receipt.cardId)}>{t('open')}</button>}
  </div>;
  if (!editing) return <button className="secondary-button trial-feedback-start" type="button" disabled={disabled}
    onClick={() => edit(true)}>{t('start')}</button>;
  return <section className="trial-feedback" aria-label={t('start')}>
    <label>{t('target')}
      <select value={cardId} ref={field} disabled={disabled || busy || saving || !!text || picture}
        onChange={event => choose(event.currentTarget.value)}>
        <option value="">{t('choose')}</option>
        {trial.cards.map(row => <option key={row.cardId} value={row.cardId}>{row.title} · #{row.cardId.slice(0, 8)}</option>)}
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
      <label><input type="checkbox" checked={picture} disabled={disabled || saving || busy}
        onChange={event => include(event.currentTarget.checked)} /> {t('image')}</label>
      <p>{t('impact')}</p>
    </>}
    {text.length > FEEDBACK_TEXT ? <p role="alert">{t('retryText')}</p> : error && <p role="alert">{error}</p>}
    <div className="trial-feedback-buttons">
      {card && <button type="button" className="primary-button" disabled={invalid} onClick={() => void submit()}>{t('save')}</button>}
      <button type="button" className="text-button" disabled={saving} onClick={() => {
        voice.cancel(); edit(false); choose(''); write(''); include(false); fail('');
      }}>{t('cancel')}</button>
    </div>
  </section>;
}
