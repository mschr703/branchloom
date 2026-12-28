import { ChatStamp } from './ChatStamp';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowRight, ArrowUp, LoaderCircle, LockKeyhole, RefreshCw, RotateCcw } from 'lucide-react';
import { DESIGN_HISTORY_LIMIT, DESIGN_QUESTION_LIMIT, type DesignGuide } from '../../shared/design-guide';
import { shownFailure } from '../phrase-book';
import { withShortcut } from '../shortcut-language';
import { isShortcut } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { ModelAnswerText } from './ModelAnswerText';
import { previewLabels } from './design-preview-language';
import { guideLabels } from './design-guide-language';

interface ConversationProps {
  receipt?: ReactNode;
  active: boolean; guide: DesignGuide; remote: boolean; profile: ReactNode;
  paused?: boolean; busy: boolean; sending: boolean; ready: boolean;
  canClear: boolean; question: string; failure: string; notice: string;
  proposal: boolean; conflict: boolean;
  onChange: (value: string) => void; onAsk: () => void; onClear: () => void;
  onReview: () => void; onReload: () => void; onRefresh?: () => void;
}

export function DesignConversation({ receipt, active, guide, remote, profile, paused, busy, sending, ready, canClear,
  question, failure, notice, proposal, conflict, onChange, onAsk, onClear, onReview, onReload, onRefresh }: ConversationProps) {
  const language = useUiLanguage();
  const t = guideLabels(language), common = previewLabels(language);
  const transcript = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const canSend = !busy && !paused && ready && Boolean(question.trim());
  const pending = sending || Boolean(failure);
  useLayoutEffect(() => {
    const node = transcript.current;
    if (node && active) node.scrollTop = node.scrollHeight;
  }, [active, guide.history, sending, failure, proposal]);

  const message = (role: 'user' | 'agent', content: ReactNode, time?: { at?: string; before?: string }) =>
    <article className={'design-message ' + role} aria-label={role === 'user' ? t('you') : common('agent')}>
      <ChatStamp role={role === 'user' ? 'user' : 'design'} name={role === 'user' ? t('you') : common('agent')}
        pending={!time} at={time?.at} before={time?.before} />
      {content}
    </article>;

  return <div className="design-dialogue" hidden={!active}>
    <header className="design-chat-header">
      {profile}
      {onRefresh && <button className="text-button" type="button" disabled={busy} onClick={onRefresh}
        title={common('refresh')} aria-label={common('refresh')}><RefreshCw size={16} aria-hidden /></button>}
      <details className="design-chat-privacy">
        <summary title={t('info')}><LockKeyhole size={14} aria-hidden />{t('private')}</summary>
        <div><p>{t('scope')} {!remote && t('readme')}</p>
          <p>{t(guide.workspaceId ? 'storedTeam' : 'stored', DESIGN_HISTORY_LIMIT)}</p>
          {guide.history.length > 0 && <button className="text-button" type="button" disabled={busy || !canClear}
            onClick={() => { if (window.confirm(t('confirmClear'))) onClear(); }}>{t('clear')}</button>}
        </div>
      </details>
    </header>
    <div className="design-conversation" ref={transcript} role="log" aria-label={common('chat')} tabIndex={0}>
      {!guide.history.length && !pending && <div className="design-opening">
        <h2>{t('opening')}</h2><p>{t('hint')}</p>
      </div>}
      {guide.history.map((item, index) => <div key={index} className="design-turn">
        {message('user', <p>{item.question}</p>, { at: item.askedAt, before: guide.history[index - 1]?.repliedAt })}
        {message('agent', <><p><ModelAnswerText text={item.reply} /></p>
          {index === guide.history.length - 1 && receipt}</>, { at: item.repliedAt, before: item.askedAt })}
      </div>)}
      {pending && <div className="design-turn">
        {message('user', <p>{question.trim()}</p>)}
        {message('agent', sending
          ? <p className="design-reply-pending" role="status"><LoaderCircle size={16} aria-hidden />{t('thinking')}</p>
          : <div className="design-reply-error" role="alert">
            <strong>{t('failed')}</strong><p>{shownFailure(language, failure)}</p>
            <div className="design-guide-actions">
              <button type="button" className="secondary-button" disabled={!canSend} onClick={onAsk}>
                <RotateCcw size={15} aria-hidden />{t('retry')}</button>
              <button type="button" className="text-button" disabled={busy} onClick={() => {
                onChange(question); field.current?.focus();
              }}>{t('edit')}</button>
              <button type="button" className="text-button" disabled={busy} onClick={onReload}>{t('reload')}</button>
            </div>
          </div>)}
      </div>}
    </div>
    <div className="design-chat-footer">
      {paused && <p role="status">{t('pause')}</p>}
      {notice && <p role="status">{notice}</p>}
      {(conflict || proposal) && <div className="design-chat-review">
        <div><strong>{conflict ? t(remote ? 'teamConflict' : 'conflict') : t('suggestion')}</strong>
          {!conflict && <p>{t('previewHint')}</p>}</div>
        <button type="button" className="secondary-button" onClick={onReview}>{t('review')}<ArrowRight size={15} aria-hidden /></button>
      </div>}
      <form onSubmit={event => { event.preventDefault(); if (canSend) onAsk(); }}>
        <textarea aria-label={t('message')} ref={field} rows={2} value={pending ? '' : question}
          maxLength={DESIGN_QUESTION_LIMIT} readOnly={busy || Boolean(failure)} placeholder={t('placeholder')}
          onFocus={() => { if (failure && !busy) onChange(question); }}
          onChange={event => onChange(event.currentTarget.value)}
          onKeyDown={event => {
            if (isShortcut('send', event)) {
              event.preventDefault();
              if (canSend) onAsk();
            }
          }} />
        <div className="design-guide-actions">
          <span>{question.length > DESIGN_QUESTION_LIMIT - 150 && !pending
            ? question.length + ' / ' + DESIGN_QUESTION_LIMIT : withShortcut('send', t('shortcut'), language)}</span>
          <button type="submit" className="primary-button" disabled={!canSend || Boolean(failure)}><ArrowUp size={16} aria-hidden />{t('ask')}</button>
        </div>
      </form>
    </div>
  </div>;
}
