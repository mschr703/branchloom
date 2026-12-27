import { readQuestions } from '../shared/card-questions';
import { asksToSplit } from '../shared/chat-split-request';
import type { Idea } from '../shared/ideas';
import type { ChatSource, ProjectChatInput, ProjectChatSuggestion } from '../shared/project-chat';
import type { Card } from '../shared/types';
import { checkedSplitItems } from './card-split';
import { cut, modelDescription } from './project-board-context';
import { sharedTeamTitle } from './sensitive-content';
import { withoutTrelloCardLinks } from './trello-card-links';

export const cardReferences = (text: string) => [...new Set([...text.matchAll(/\b([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\b|#([a-f0-9]{6,8})\b(?!-)/giu)]
  .map(match => (match[1] ?? match[2]!).toLowerCase()))].slice(0, 8);

const parentWord = /(?<!\p{L})(?:(?:die|diese|meine|unsere|bestehende) (?:große |eine )?karten?|(?:this|that|the) cards?|(?:la|cette|les) cartes?|эту карточку)(?!\p{L})|这张卡片/iu;
const refersBack = /(?<!\p{L})(?:sie|das|daraus|diese|die karte|die(?= (?:bitte )?auf\b)|this|it|that|ça|это)(?!\p{L})|它/iu;
const titleOf = (title: string) => sharedTeamTitle(withoutTrelloCardLinks(title));

export interface SplitContext {
  requested: boolean;
  /** A request naming a saved card must never become an unrelated goal. */
  needsCard: boolean;
  parent?: Card;
  sources: ChatSource[];
  data: object;
}

/** Never include an older card named by the model. The person's ID, title or open card takes precedence. */
export function splitContext(input: ProjectChatInput, question: string, previous: readonly string[], cards: readonly Card[], references: readonly string[], ideas: readonly Idea[]): SplitContext {
  const open = input.split, task = input.taskDraft, last = previous.at(-1) ?? '';
  const ids = cardReferences(question);
  const titleMatches = (text: string) => {
    const words = text.toLowerCase();
    return cards.filter(card => card.title.trim().length >= 3 && words.includes(card.title.trim().toLowerCase()));
  };
  // An answer to “Which card?” can be just its number.
  const asking = asksToSplit(question), clarifies = !asking && asksToSplit(last) && question.length <= 200;
  const named = (asking || clarifies) && !ids.length && !task ? titleMatches(question) : [];
  const requested = asking || clarifies && (ids.length > 0 || named.length > 0);
  if (!requested && !open && !task) return { requested, needsCard: false, sources: [], data: {} };
  const previousIds = cardReferences(last);
  const active = cards.filter(card => !card.archivedAt && !references.includes(card.id));
  const byPrefix = (ids: string[]) => ids.length === 1 ? cards.filter(card => card.id.startsWith(ids[0]!)) : [];
  const existing = requested && !task && !input.goalId && (parentWord.test(question)
    || refersBack.test(question) && (!!input.focusCardId || previousIds.length > 0));
  function resolve() {
    if (ids.length) return byPrefix(ids);
    if (named.length) return named;
    if (open) return cards.filter(card => card.id === open.cardId);
    if (!existing) return [];
    if (input.focusCardId) return cards.filter(card => card.id === input.focusCardId);
    if (previousIds.length) return byPrefix(previousIds);
    if (active.length === 1) return active;
    return titleMatches(last);
  }
  const candidates = resolve();
  const only = candidates.length === 1 ? candidates[0] : undefined;
  const parent = only && (requested || open) && active.includes(only) && modelDescription(only.description) !== null
    && (!open || only.id !== open.cardId || only.updatedAt === open.updatedAt) ? only : undefined;
  const needsCard = !!open || requested && (!!ids.length || !!named.length || existing);
  // Only names of linked notes. Their original text can contain unrelated private material.
  const sources: ChatSource[] = parent ? ideas.filter(idea => idea.cardId === parent.id).slice(0, 8).map(idea => ({
    kind: 'idea', sourceId: idea.id, title: titleOf(idea.title), snippet: '', updatedAt: idea.updatedAt,
    gitRef: null, path: null, cardId: null, sessionId: null,
  })) : [];
  const safe = (text: unknown, limit: number) => typeof text === 'string' ? cut(modelDescription(text) ?? '', limit) : '';
  const items = open && open.cardId === parent?.id && Array.isArray(open.items) ? open.items.slice(0, 8).map((item, index) => ({
    title: safe(item?.title, 160), description: safe(item?.description, 3000),
    after: Number.isInteger(item?.dependsOnIndex) && item.dependsOnIndex !== null && item.dependsOnIndex >= 0 && item.dependsOnIndex < index ? [item.dependsOnIndex + 1] : [],
  })) : undefined;
  const data = {
    ...(parent && { parent: { title: titleOf(parent.title), description: safe(parent.description, 12000), linkedIdeas: sources.map(source => source.title) }, items }),
    ...(task && { unsavedTask: { title: safe(task.title, 160), body: safe(task.body, 8000), steps: Array.isArray(task.steps) ? task.steps.slice(0, 8).map(step => safe(step, 500)) : [],
      questions: readQuestions(task.questions).map(q => ({ text: safe(q.text, 200), options: q.options.map(option => safe(option, 90)), ...(q.answer && { answer: safe(q.answer, 500) }) })) } }),
  };
  return { requested, needsCard, parent, sources, data };
}

export function splitPrompt(context: SplitContext, numbers: ReadonlyMap<string, string>): string[] {
  const id = context.parent && numbers.get(context.parent.id);
  return [
    'For several ideas from the conversation or an unsavedTask, use suggestionKind goal with a separate part for each distinct result, even if they can proceed independently. Preserve their details. For existing ideas in the collection use organizeFrom ideas and their exact organizeIdeaIds. Sorting the board is different from splitting work.',
    ...(context.requested ? ['The person may want several cards. Never pack a requested split into a single task or a numbered answer.'] : []),
    ...(id ? [
      ...(context.requested ? ['The person has identified the saved parent unambiguously. Return its editable split now. Do not ask them to confirm the card again. Ask a single question only if the work itself cannot be divided from the details provided.'] : []),
      'To split the saved parent below, use suggestionKind split, basis project, changeCards and citedSourceIds both ["' + id + '"], organizeGoal empty. Leave the parent intact. For a correction of the open items return the whole corrected split, preserving unrelated details. For an unrelated question answer normally.',
      'For split, goalParts contains 2 to 8 new cards in order. Each has card null, a distinct title up to 160 characters, a self-contained description up to 3000 characters including how to verify it and after [] or the one earlier part number it needs (count from 1). Leave points, questions, signs, goalSigns and goalId empty. Explain the division briefly, relate it to the original and its linked ideas and say a person still reviews it. No card has been created.',
    ] : [context.needsCard
      ? 'No single current parent is available. Use suggestionKind none, leave organizeGoal empty and ask which single active task to use by title or #number, or ask for the missing details. Never choose for the person.'
      : 'Never use suggestionKind split without a supplied parent. If asked to split a saved card, ask for its title or #number.']),
    ...('unsavedTask' in context.data ? ['unsavedTask is the open editable card draft. For an answer to a question or a correction, return the complete updated task and preserve the other content and answers. Incorporate newly settled questions into its text. For an unrelated message leave it alone.'] : []),
    ...(Object.keys(context.data).length ? ['Work draft: ' + JSON.stringify({ ...context.data, parentId: id })] : []),
  ];
}

/** The model chooses no persistent IDs. Use the same bounds and dependency checks as the final preview. */
export function readSplit(item: Record<string, unknown>, context: SplitContext | undefined, active: (id: string) => Card | undefined): ProjectChatSuggestion | null {
  const ids = item.changeCards, parts = item.goalParts, card = context?.parent;
  if (!card || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string' || active(ids[0])?.id !== card.id
    || !Array.isArray(parts) || parts.length < 2 || parts.length > 8) return null;
  try {
    const items = checkedSplitItems(parts.map(part => {
      if (!part || part.card || typeof part.description !== 'string' || !part.description.trim() || !Array.isArray(part.after) || part.after.length > 1
        || (part.after.length && !Number.isInteger(part.after[0])) || part.questions?.length || part.points?.length) return null;
      return { title: part.title, description: part.description, dependsOnIndex: part.after.length ? part.after[0] - 1 : null };
    }));
    return { kind: 'split', title: titleOf(card.title), body: '', steps: items.map(item => item.title), split: { cardId: card.id, updatedAt: card.updatedAt, items } };
  } catch { return null; }
}
