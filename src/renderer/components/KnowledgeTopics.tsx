import { useId, useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import { topicSuggestions } from '../knowledge-topic-groups';
import { useKnowledgeTopicsText } from './knowledge-topics-language';
import './knowledge-topics.css';

export function KnowledgeTopics({ snapshot, cardId, onInspect }: {
  snapshot: ProjectSnapshot; cardId: string; onInspect: (id: string) => void;
}) {
  const t = useKnowledgeTopicsText();
  const heading = useId();
  const suggestions = useMemo(() => topicSuggestions(snapshot, cardId), [snapshot, cardId]);
  if (!suggestions.length) return null;

  return <section className="knowledge-topics" aria-labelledby={heading}>
    <h4 id={heading}>{t('Themenhinweise')}</h4>
    <p>{t('Im Graphen ansehen, ohne Karten zu verknüpfen.')}</p>
    <ul>{suggestions.map(({ card, label, area }) => <li key={card.id}>
      <button type="button" onClick={() => onInspect(card.id)}>
        <span>
          <bdi title={card.title}>{card.title}</bdi>
          {label && <small>{t.rich('Gleiches Label „{0}“', <bdi>{label}</bdi>)}</small>}
          {area && <small>{t.rich('Gleicher Planungsbereich „{0}“', <bdi>{area}</bdi>)}</small>}
        </span>
        <ArrowRight size={14} aria-hidden="true" />
      </button>
    </li>)}</ul>
  </section>;
}
