import { BranchloomMark } from './BranchloomMark';
import { AgentIdentity } from './AgentIdentity';
import { ModelAnswerText } from './ModelAnswerText';
import { useEffect, useRef, useState } from 'react';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import type { TeamManagerReplySource } from '../../main/team-manager-replies';

/** A cited model suggestion remains visually distinct from human conversation. */
export function TeamManagerReplyItem({ reply, visibleMessageIds, onOpenSource, onLoadSource, onPropose }: {
  reply: TeamManagerReply;
  visibleMessageIds: ReadonlySet<string>;
  onOpenSource: (messageId: string) => void;
  onLoadSource: (replyId: string, messageId: string, topicCardId: string | null) => Promise<TeamManagerReplySource>;
  onPropose?: () => void;
}) {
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
        current.message.topicCardId !== reply.topicCardId) throw new Error('Der Host bestätigte eine andere Quelle.');
      setSource(current);
    } catch (reason) {
      if (request === sourceRequest.current) setSourceError(reason instanceof Error ? reason.message : String(reason));
    } finally { if (request === sourceRequest.current) setLoadingSourceId(null); }
  };
  return <li className="team-manager-reply" data-manager-reply-id={reply.id}>
    <span className="team-discussion-avatar" aria-hidden="true"><BranchloomMark /></span>
    <div className="team-discussion-entry">
      <div className="team-discussion-meta"><strong>Manager · <AgentIdentity name={reply.agentName} kind="codex" role="management" /></strong>
        <time dateTime={reply.createdAt} title={new Date(reply.createdAt).toLocaleString('de-DE')}>
          {new Date(reply.createdAt).toLocaleTimeString('de-DE', { timeStyle: 'short' })}</time></div>
      <p className="team-manager-reply-question">Gefragt: {reply.question}</p>
      <p><ModelAnswerText text={reply.body} /></p>
      <div className="team-manager-reply-evidence"><span>AI-Vorschlag · keine Planänderung</span>
        <span>Quellen:</span>{reply.citedMessageIds.map((id) => visibleMessageIds.has(id) ?
          <button key={id} type="button" onClick={() => onOpenSource(id)}
            aria-label={`Quellnachricht ${id} anzeigen`}>Nachricht {id.slice(0, 8)}</button>
          : <button key={id} type="button" disabled={loadingSourceId === id}
            onClick={() => { void inspectOlderSource(id); }}
            aria-label={`Ältere Quellnachricht ${id} prüfen`}>Nachricht {id.slice(0, 8)} · älter</button>)}
        {reply.citedCards?.map((card) => <details key={card.id} className="team-manager-card-source">
          <summary>Karte · {card.title}</summary>
          <span>{card.column} · Stand {new Date(card.updatedAt).toLocaleString('de-DE',
            { dateStyle: 'short', timeStyle: 'short' })} · {card.id.slice(0, 8)}</span>
        </details>)}</div>
      {loadingSourceId ? <p role="status" className="team-manager-source-state">Lade Quellnachricht …</p> : null}
      {sourceError ? <p role="alert" className="team-manager-source-state">Quellnachricht nicht erreichbar: {sourceError}</p> : null}
      {source ? <section className="team-manager-source-review" aria-label="Ältere Quellnachricht">
        <div><strong>{source.message.authorName}</strong><time dateTime={source.message.createdAt}>{new Date(source.message.createdAt)
          .toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
          <button type="button" onClick={() => { sourceRequest.current += 1; setSource(null); }}>Schließen</button></div>
        <p tabIndex={0}>{source.message.body}</p>
        <small>Gespeicherte Teamnachricht · Quelle {source.message.id.slice(0, 8)}</small>
      </section> : null}
      {onPropose ? <button type="button" className="team-manager-ask-link" onClick={onPropose}>
        Planung aus Antwort vorschlagen</button> : null}
    </div>
  </li>;
}
