import { createHash } from 'node:crypto';
import { CARD_MEMORY_MAX_CHARACTERS, CARD_MEMORY_MAX_SOURCES, CARD_MEMORY_STALE, formatCardMemory,
  type CardMemoryPreview, type CardMemoryRequest, type CardMemorySelection } from '../shared/card-memory';
import { cardMemoryCandidates } from './card-memory-candidates';
import { inspectCardMemoryGit, type MemoryGitInspection } from './card-memory-git';
import { assertSafeModelContext } from './sensitive-content';
import { assertRunMemory } from '../shared/session-evidence';
import type { StudioStore } from './store';

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function previewCardMemory(store: StudioStore, input: CardMemoryRequest, inspection?: MemoryGitInspection): CardMemoryPreview {
  if (!input || typeof input.projectId !== 'string' || typeof input.cardId !== 'string' || typeof input.agentId !== 'string'
    || input.useWorktree !== undefined && typeof input.useWorktree !== 'boolean'
    || input.prompt !== undefined && (typeof input.prompt !== 'string' || input.prompt.length > 30_000)
    || input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 120)) {
    throw new Error('Ungültige Anfrage für das Projektwissen.');
  }
  const card = store.card(input.cardId);
  if (card.projectId !== input.projectId || card.archivedAt) throw new Error('Keine aktive Karte in diesem Projekt.');
  const agent = store.agent(input.agentId);
  if (!agent.enabled) throw new Error('Der gewählte Agent ist deaktiviert.');
  const column = store.column(card.columnId);
  const prompt = input.prompt?.trim() ?? '';
  const query = input.query?.trim() ?? '';
  const candidates = cardMemoryCandidates(store, card, prompt, query);
  // A different recipient, launch configuration or saved task invalidates the previous choice.
  const scope = digest([card, agent, column.agentId, column.model, column.effort, prompt, query, input.useWorktree === true]);
  return {
    limited: candidates.limited,
    blocked: candidates.blocked,
    items: candidates.items.map(({ revision, gitCommit, ...source }) => {
      if (!gitCommit) return { ...source, fingerprint: digest([scope, revision, source]) };
      const observed = inspection?.reviews.get(source.id);
      const git = observed?.commit === gitCommit ? observed : { commit: gitCommit, state: 'unavailable' as const, head: null };
      return { ...source, git, fingerprint: digest([scope, revision, source, git, inspection?.target]) };
    }),
  };
}

/** Inspect only visible citations, outside SQLite transactions. No worktree allocation. */
export async function previewCardMemoryForCheckout(store: StudioStore, input: CardMemoryRequest) {
  const preview = previewCardMemory(store, input);
  const ids = preview.items.filter(item => item.git).map(item => item.id);
  if (!ids.length) return preview;
  const inspection = await inspectCardMemoryGit(store, input.cardId, input.useWorktree === true, ids);
  return previewCardMemory(store, input, inspection);
}

function validateSelection(selection: CardMemorySelection) {
  if (!selection || typeof selection.query !== 'string' || !Array.isArray(selection.sources)
    || !selection.sources.length || selection.sources.length > CARD_MEMORY_MAX_SOURCES
    || selection.sources.some((source) => !source || typeof source.id !== 'string' || source.id.length > 64 || typeof source.fingerprint !== 'string')
    || new Set(selection.sources.map((source) => source.id)).size !== selection.sources.length) {
    throw new Error('Ungültige Memory-Auswahl. Bitte bis zu drei verschiedene Quellen auswählen.');
  }
}

/** Re-run Git independently of the preview, only for the chosen IDs. */
export function inspectSelectedCardMemory(store: StudioStore, cardId: string, useWorktree: boolean, selection: CardMemorySelection) {
  validateSelection(selection);
  return inspectCardMemoryGit(store, cardId, useWorktree, selection.sources.map(source => source.id));
}

/** Re-read the selected sources just before launch. The renderer never supplies prompt passages. */
export function resolveCardMemory(store: StudioStore, request: CardMemoryRequest, selection: CardMemorySelection,
  inspection?: MemoryGitInspection) {
  validateSelection(selection);
  return store.db.transaction(() => {
    const current = previewCardMemory(store, { ...request, query: selection.query }, inspection);
    const items = selection.sources.map(({ id, fingerprint }) => {
      const match = current.items.find((item) => item.id === id && item.fingerprint === fingerprint);
      if (!match || !match.excerpt.trim() || (match.git && (!match.git.head || !inspection?.target))) throw new Error(CARD_MEMORY_STALE);
      return match;
    });
    const text = formatCardMemory(items);
    if (text.length > CARD_MEMORY_MAX_CHARACTERS) throw new Error('Memory-Auswahl zu lang. Bitte weniger Quellen auswählen.');
    assertSafeModelContext([{ field: 'Projektwissen', text }]);
    const receipt = items.map(({ id, kind, fingerprint, excerpt, git }) => ({ id, kind, fingerprint, characters: excerpt.length,
      ...(git && git.head !== null ? { git: { commit: git.commit, state: git.state } } : {}) }));
    assertRunMemory(receipt);
    return { text, receipt, target: items.some(item => item.git) ? inspection?.target : null };
  })();
}
