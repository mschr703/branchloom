import { isQueueRoute } from '../shared/queue-route';
import type { PlanSummary } from '../shared/team-workflow-plan';
import { languageLocale, type LanguagePreference } from './language';
import { searchText } from './search-language';
import { workflowLabels } from './components/workflow-language';
import { agentCaption, type AgentCaption } from './agent-caption';
import type { ProjectSnapshot, SessionSearchHit } from '../shared/types';
import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { TeamCalendarSnapshot } from '../shared/team-calendar';

export type SearchKind = 'card' | 'note' | 'workflow' | 'session';
export function viewForSearchKind(kind: SearchKind): 'board' | 'memory' | 'workflows' | 'activity' {
  return kind === 'card' ? 'board' : kind === 'note' ? 'memory' : kind === 'session' ? 'activity' : 'workflows';
}
interface SearchEntry {
  id: string;
  title: string;
  context: string;
  agentCaption?: AgentCaption;
  snippet: string;
}
export interface ProjectSearchResult extends SearchEntry {
  kind: SearchKind;
  updatedAt: string;
}
export type TeamSearchResult = SearchEntry & (
  | { kind: 'card' }
  | { kind: 'workflow' }
  | { kind: 'whiteboard' }
  | { kind: 'event'; startsAt: string }
);

export function sessionSearchResult(hit: SessionSearchHit, language: LanguagePreference = 'de'): ProjectSearchResult {
  const caption = agentCaption({ name: hit.agentName, sessionId: hit.sessionId }, searchText(language)('session') + ' · ', ' · ' + new Date(hit.startedAt).toLocaleDateString(languageLocale(language)));
  return {
    kind: 'session', id: hit.sessionId, title: hit.cardTitle,
    context: caption.text, agentCaption: caption,
    snippet: hit.snippet.slice(0, 220), updatedAt: hit.startedAt,
  };
}

function normalize(value: string): string {
  return value.toLocaleLowerCase('de-DE').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[-_]/g, '');
}

function snippet(value: string, firstTerm?: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  const match = firstTerm ? normalize(clean).indexOf(firstTerm) : -1;
  const start = match > 45 ? Math.max(0, match - 38) : 0;
  return `${start ? '…' : ''}${clean.slice(start, start + 130)}${start + 130 < clean.length ? '…' : ''}`;
}

/** Build once per snapshot. Only the visible matches need a text excerpt. */
function searchIndex<T extends SearchEntry>(items: Array<T & { searchable?: string }>) {
  const index = items.map((item) => {
    const body = normalize(item.searchable ?? item.snippet);
    const result = { ...item };
    delete result.searchable;
    return { result, title: normalize(result.title), context: normalize(result.context), body };
  });
  return (query: string, limit = 30) => {
    const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
    const matches = terms.length === 0 ? index : index.flatMap((entry) => {
      const { title, context, body } = entry;
      let score = 0;
      for (const term of terms) {
        if (title.startsWith(term)) score += 100;
        else if (title.includes(term)) score += 70;
        else if (context.includes(term)) score += 25;
        else if (body.includes(term)) score += 10;
        else return [];
      }
      return [{ ...entry, score }];
    }).sort((a, b) => b.score - a.score);
    return matches.slice(0, limit).map(({ result }) => ({ ...result, snippet: snippet(result.snippet, terms[0]) }));
  };
}

export function projectSearchIndex(snapshot: ProjectSnapshot, language: LanguagePreference = 'de') {
  const t = searchText(language);
  const columns = new Map(snapshot.columns.map(column => [column.id, column.name]));
  const titles = new Map(snapshot.cards.map(card => [card.id, card.title]));
  return searchIndex<ProjectSearchResult>([
    ...snapshot.cards.map((card) => ({
      kind: 'card' as const, id: card.id, title: card.title,
      context: `${t('card')} #${card.id.slice(0, 6)} · ${columns.get(card.columnId) ?? t('column')}${card.archivedAt ? ' · ' + t('archived') : ''}`,
      searchable: `#${card.id} ${card.description} ${(card.labels ?? []).join(' ')}`,
      snippet: [card.description, ...(card.labels ?? [])].filter(Boolean).join(' · '), updatedAt: card.updatedAt,
    })),
    ...snapshot.notes.map((note) => ({
      kind: 'note' as const, id: note.id, title: note.title,
      context: `Memory${note.tags.length ? ` · ${note.tags.slice(0, 3).join(', ')}` : ''}`,
      snippet: note.body, searchable: `${note.body} ${note.tags.join(' ')}`, updatedAt: note.updatedAt,
    })),
    ...snapshot.workflows.filter(workflow => !isQueueRoute(workflow)).map((workflow) => ({
      kind: 'workflow' as const, id: workflow.id, title: workflow.name,
      context: `Workflow · ${workflowLabels(language)(workflow.state)}`,
      snippet: `${t('cards')} ${workflow.cardIds.length} · ${t('steps')} ${workflow.steps.length}`,
      searchable: `${workflow.cardIds.map(id => titles.get(id)).join(' ')} ${workflow.steps.map(step => columns.get(step.columnId)).join(' ')}`,
      updatedAt: workflow.updatedAt,
    })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export function projectSearchResults(snapshot: ProjectSnapshot, query: string, limit = 30): ProjectSearchResult[] {
  return projectSearchIndex(snapshot)(query, limit);
}

export function teamSearchIndex(projectId: string, board: CollaborativeTeamBoard, whiteboard?: TeamWhiteboardSnapshot,
  calendar?: TeamCalendarSnapshot, plans: PlanSummary[] = [], language: LanguagePreference = 'de') {
  const t = searchText(language);
  if ((whiteboard && (whiteboard.projectId !== projectId || whiteboard.nodes.some(node => node.projectId !== projectId))) ||
    calendar && (calendar.projectId !== projectId || calendar.events.some(event => event.projectId !== projectId))) throw new Error();
  const columns = new Map(board.columns.map(column => [column.id, column.name]));
  const boards = new Map((whiteboard?.nodes ?? []).filter(node => node.subBoard).map(node => [node.id, node.title]));
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
  return searchIndex<TeamSearchResult>([
    ...board.cards.map(card => {
      const detail = [card.planningArea, card.nextStep, card.plannedDueDate, ...(card.labels ?? [])].filter(Boolean).join(' · ');
      return { kind: 'card' as const, id: card.id, title: card.title,
        context: `${t('card')} #${card.id.slice(0, 6)} · ${columns.get(card.columnId) ?? 'Board'}`,
        snippet: detail, searchable: `#${card.id} ${detail}` };
    }),
    ...plans.map(plan => ({
      kind: 'workflow' as const, id: plan.id, title: plan.name,
      context: plan.active ? t('applied') : t('plan'),
      snippet: t('tasks') + ' ' + plan.size, searchable: 'workflow #' + plan.id,
    })),
    ...(whiteboard?.nodes ?? []).map(node => ({
      kind: 'whiteboard' as const, id: node.id, title: node.title,
      // Where the box lies. A sub-board has nothing to approve.
      context: ['Whiteboard', node.boardId && boards.get(node.boardId), !node.subBoard && (node.planState === 'draft' ? t('draft') : t('accepted'))].filter(Boolean).join(' · '),
      snippet: node.description,
    })),
    ...(calendar?.events ?? []).filter(event => !event.cancelledAt).map(event => ({
      kind: 'event' as const, id: event.id, title: event.title, startsAt: event.startsAt,
      context: `${t('event')} · ${event.kind === 'review' ? t('review') : t('meeting')} · ${date.format(new Date(event.startsAt))}`,
      snippet: event.agenda,
    })),
  ]);
}
