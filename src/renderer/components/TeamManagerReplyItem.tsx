import type { TeamManagerReply } from '../../main/team-manager-replies';

/** A cited model suggestion remains visually distinct from human conversation. */
export function TeamManagerReplyItem({ reply, visibleMessageIds, onOpenSource, onPropose }: {
  reply: TeamManagerReply;
  visibleMessageIds: ReadonlySet<string>;
  onOpenSource: (messageId: string) => void;
  onPropose?: () => void;
}) {
  return <li className="team-manager-reply" data-manager-reply-id={reply.id}>
    <span className="team-discussion-avatar" aria-hidden="true">M</span>
    <div className="team-discussion-entry">
      <div className="team-discussion-meta"><strong>Manager · {reply.agentName}</strong>
        <time dateTime={reply.createdAt}>{new Date(reply.createdAt).toLocaleString('de-DE',
          { dateStyle: 'short', timeStyle: 'short' })}</time></div>
      <p className="team-manager-reply-question">Gefragt: {reply.question}</p>
      <p>{reply.body}</p>
      <div className="team-manager-reply-evidence"><span>AI-Vorschlag · keine Planänderung</span>
        <span>Quellen:</span>{reply.citedMessageIds.map((id) => visibleMessageIds.has(id) ?
          <button key={id} type="button" onClick={() => onOpenSource(id)}
            aria-label={`Quellnachricht ${id} anzeigen`}>Nachricht {id.slice(0, 8)}</button>
          : <span key={id} title={id}>Nachricht {id.slice(0, 8)} · älter</span>)}</div>
      {onPropose ? <button type="button" className="team-manager-ask-link" onClick={onPropose}>
        Planung aus Antwort vorschlagen</button> : null}
    </div>
  </li>;
}
