import { labelKey, labelName } from '../shared/project-labels';
import { validPlanningArea } from '../shared/project-planning';
import type { Card, ProjectSnapshot } from '../shared/types';

type Topic = { id: string; kind: 'area' | 'label'; title: string };
export type KnowledgeTopicGroup = Topic & { cardIds: ReadonlySet<string> };

const redacted = new Set(['[Sensitive planning text hidden]', '[Sensitive title hidden]', '[Inhalt ausgeblendet]']);

/** Resolve only visible project metadata. Cards store label names, while the catalog owns label IDs. */
function topicCards(snapshot: ProjectSnapshot) {
  const labels = new Map<string, Topic>();
  for (const label of snapshot.projectLabels ?? []) {
    if (!label.id?.trim() || (snapshot.team && !label.shared)) continue;
    let title: string;
    try { title = labelName(label.name); } catch { continue; }
    if (!redacted.has(title)) labels.set(labelKey(title), { id: 'label:' + label.id, kind: 'label', title });
  }

  const cards = new Map<string, { card: Card; topics: Topic[] }>();
  for (const card of snapshot.cards) {
    if (card.projectId !== snapshot.project.id || card.archivedAt || !card.id?.trim() || cards.has(card.id) ||
        !card.title?.trim() || redacted.has(card.title.trim())) continue;
    const topics: Topic[] = [];
    const area = card.planningArea?.trim();
    if (validPlanningArea(area) && !redacted.has(area)) {
      topics.push({ id: 'area:' + area.toLowerCase(), kind: 'area', title: area });
    }
    for (const name of card.labels ?? []) {
      const label = labels.get(labelKey(name));
      if (label) topics.push(label);
    }
    if (topics.length) cards.set(card.id, { card, topics });
  }
  return cards;
}

export function knowledgeTopicGroups(snapshot: ProjectSnapshot): KnowledgeTopicGroup[] {
  const groups = new Map<string, Topic & { cardIds: Set<string> }>();
  for (const { card, topics } of topicCards(snapshot).values()) {
    for (const topic of topics) {
      let group = groups.get(topic.id);
      if (!group) {
        group = { ...topic, cardIds: new Set<string>() };
        groups.set(topic.id, group);
      }
      group.cardIds.add(card.id);
    }
  }
  return [...groups.values()].filter(group => group.cardIds.size >= 2).sort((a, b) =>
    a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id, 'de'));
}

const suggestionLimit = 3;
type Suggestion = { card: Card; label?: string; area?: string };

export function topicSuggestions(snapshot: ProjectSnapshot, cardId: string): Suggestion[] {
  const cards = topicCards(snapshot);
  const source = cards.get(cardId);
  if (!source) return [];
  const sourceTopics = new Map(source.topics.map(topic => [topic.id, topic]));

  // Prefer matches on both fields, preserving snapshot order within each group.
  const both: Suggestion[] = [], single: Suggestion[] = [];
  for (const { card, topics } of cards.values()) {
    if (card.id === cardId) continue;
    let label: string | undefined, area: string | undefined;
    for (const topic of topics) {
      const match = sourceTopics.get(topic.id);
      if (!match) continue;
      if (topic.kind === 'area') area = match.title;
      else label ??= topic.title;
    }
    if (label && area) both.push({ card, label, area });
    else if ((label || area) && single.length < suggestionLimit) single.push({ card, label, area });
    if (both.length === suggestionLimit) break;
  }
  return [...both, ...single].slice(0, suggestionLimit);
}
