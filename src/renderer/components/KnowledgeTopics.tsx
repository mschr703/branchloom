import { useId, useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { labelKey, type ProjectLabel } from '../../shared/project-labels';
import { validPlanningArea } from '../../shared/project-planning';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { useKnowledgeTopicsText } from './knowledge-topics-language';
import './knowledge-topics.css';

const suggestionLimit = 3;
type Suggestion = { card: Card; label?: string; area?: string };

function planningArea(card: Card) {
  const area = card.planningArea?.trim();
  return validPlanningArea(area) && area !== '[Sensitive planning text hidden]' ? area : undefined;
}

function topicSuggestions(snapshot: ProjectSnapshot, cardId: string): Suggestion[] {
  const current = (card: Card) => card.projectId === snapshot.project.id && !card.archivedAt && !!card.id?.trim() && !!card.title?.trim();
  const source = snapshot.cards.find(card => card.id === cardId && current(card));
  if (!source) return [];

  // Cards store label names. Resolve both sides through the current project's catalog.
  const labels = new Map<string, ProjectLabel>();
  for (const label of snapshot.projectLabels ?? []) {
    if (label.id?.trim() && label.name?.trim() && (!snapshot.team || label.shared)) labels.set(labelKey(label.name), label);
  }
  const resolve = (name: string) => labels.get(labelKey(name));
  const labelIds = new Set((source.labels ?? []).map(name => resolve(name)?.id).filter(Boolean));
  const sourceArea = planningArea(source);
  const areaKey = sourceArea?.toLowerCase();
  if (!labelIds.size && !areaKey) return [];

  // Prefer matches on both fields, preserving snapshot order within each group.
  const both: Suggestion[] = [], single: Suggestion[] = [];
  for (const card of snapshot.cards) {
    if (card.id === source.id || !current(card)) continue;
    const label = labelIds.size ? (card.labels ?? []).map(resolve).find(item => item && labelIds.has(item.id))?.name : undefined;
    const area = areaKey && areaKey === planningArea(card)?.toLowerCase() ? sourceArea : undefined;
    if (label && area) both.push({ card, label, area });
    else if ((label || area) && single.length < suggestionLimit) single.push({ card, label, area });
    if (both.length === suggestionLimit) break;
  }
  return [...both, ...single].slice(0, suggestionLimit);
}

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
