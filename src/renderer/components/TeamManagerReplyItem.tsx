import { BranchloomMark } from './BranchloomMark';
import { AgentIdentity } from './AgentIdentity';
import { ModelAnswerText } from './ModelAnswerText';
import { managerReplyLabel } from './manager-reply-language';
import { teamPeopleText } from './team-people-language';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import type { TeamManagerReplySource } from '../../main/team-manager-replies';

/** A cited model suggestion remains visually distinct from human conversation. */
export function TeamManagerReplyItem({ reply, visibleMessageIds, onOpenSource, onLoadSource, onPropose, onOpenCard, organize, change, sketch, manager }: {
  reply: TeamManagerReply;
  visibleMessageIds: ReadonlySet<string>;
  onOpenSource: (messageId: string) => void;
  onLoadSource: (replyId: string, messageId: string, topicCardId: string | null) => Promise<TeamManagerReplySource>;
  onPropose?: () => void;
  onOpenCard?: (cardId: string) => void;
  /** The way to the ordering proposal, only below the newest answer. */
  organize?: ReactNode;
  /** The proposed change to an existing card with its decisions. */
  change?: ReactNode;
  /** The drawing with its way to the whiteboard. */
  sketch?: ReactNode;
  /** Today's manager. The team does not record which program wrote an answer. */
  manager?: Pick<TeamManagerSettings, 'agentId' | 'agentKind'> | null;
}) {
  const language = useUiLanguage();
  const t = managerReplyLabel(language);
  const locale = languageLocale(language);
  const stamp = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
  const [source, setSource] = useState<TeamManagerReplySource | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [loadingSourceId, setLoadingSourceId] = useState<string | null>(null);
  const sourceRequest = useRef(0);
  useEffect(() => () => { sourceRequest.current += 1; }, [reply.id]);

  const inspectOlderSource = async (messageId: string) => {
    const request = ++sourceRequest.current;
    setSource(null); setSourceError(''); setLoadingSourceId(messageId);
    try {
      const current = await onLoadSource(reply.id, messageId, reply.topicCardId);
      if (request !== sourceRequest.current) return;
      if (current.replyId !== reply.id || current.message.id !== messageId ||
        current.message.topicCardId !== reply.topicCardId) throw new Error(t('otherSource'));
      setSource(current);
    } catch (reason) {
      if (request === sourceRequest.current) setSourceError(reason instanceof Error ? reason.message : String(reason));
    } finally { if (request === sourceRequest.current) setLoadingSourceId(null); }
  };
  return <li className="team-manager-reply" data-manager-reply-id={reply.id}>
    <span className="team-discussion-avatar" aria-hidden="true"><BranchloomMark /></span>
    <div className="team-discussion-entry">
      <div className="team-discussion-meta"><strong>{t('manager')} · <AgentIdentity name={reply.agentName} agentId={reply.agentId}
        kind={manager && manager.agentId === reply.agentId ? manager.agentKind : undefined} role="management" /></strong>
        <time dateTime={reply.createdAt} title={new Date(reply.createdAt).toLocaleString(locale)}>
          {new Date(reply.createdAt).toLocaleTimeString(locale, { timeStyle: 'short' })}</time></div>
      <p className="team-manager-reply-question">{t('asked')} {reply.question}</p>
      <p>{reply.restricted ? t('restricted') : <ModelAnswerText text={reply.body} />}</p>
      {reply.citedCards?.length ? <ul className="team-manager-card-sources" aria-label={t('cards')}>{reply.citedCards.map(card => {
        // Titles repeat. Column and number always say which of them this is.
        const number = '#' + card.id.slice(0, 8);
        return <li key={card.id} className="team-manager-card-source">
          {onOpenCard ? <button type="button" onClick={() => onOpenCard(card.id)}
            aria-label={`${teamPeopleText[language].openCard.replace('{card}', () => card.title)}, ${card.column}, ${number}`}>{card.title}</button>
            : <strong>{card.title}</strong>}
          <small>{card.column} · {number} · {t('asOf', stamp(card.updatedAt))}</small>
          {card.quote ? <q>{card.quote}</q> : reply.usesDescriptions ? <small>{t('noPassage')}</small> : null}
        </li>; })}</ul> : null}
      <div className="team-manager-reply-evidence"><span>{t('suggestion')}</span>
        {reply.usesDescriptions && !reply.restricted ? <span>{t('audience')}</span> : null}
        {reply.citedCards?.length === 0 && !reply.restricted && (!reply.basis || reply.unproven) ? <span>{t('noCard')}</span> : null}
        {reply.basis === 'general' ? <span>{t('general')}</span> : null}
        <span>{t('sources')}</span>{reply.citedMessageIds.map((id) => visibleMessageIds.has(id) ?
          <button key={id} type="button" onClick={() => onOpenSource(id)}
            aria-label={t('showSource', id)}>{t('message', id.slice(0, 8))}</button>
          : <button key={id} type="button" disabled={loadingSourceId === id}
            onClick={() => { void inspectOlderSource(id); }}
            aria-label={t('checkSource', id)}>{t('older', id.slice(0, 8))}</button>)}</div>
      {loadingSourceId ? <p role="status" className="team-manager-source-state">{t('loadingSource')}</p> : null}
      {sourceError ? <p role="alert" className="team-manager-source-state">{t('sourceOffline')} {shownFailure(language, sourceError)}</p> : null}
      {source ? <section className="team-manager-source-review" aria-label={t('olderSource')}>
        <div><strong>{source.message.authorName}</strong><time dateTime={source.message.createdAt}>{stamp(source.message.createdAt)}</time>
          <button type="button" onClick={() => { sourceRequest.current += 1; setSource(null); }}>{t('close')}</button></div>
        <p tabIndex={0}>{source.message.body}</p>
        <small>{t('savedSource', source.message.id.slice(0, 8))}</small>
      </section> : null}
      {organize ? <div className="team-manager-organize">{organize}</div> : null}
      {change}
      {sketch}
      {onPropose && !reply.organize && !reply.change && !reply.sketch && reply.basis !== 'talk' ? <button type="button" className="team-manager-ask-link" onClick={onPropose}>{t('propose')}</button> : null}
    </div>
  </li>;
}
