import { createHash } from 'node:crypto';
import { CARD_MEMORY_MAX_CHARACTERS, CARD_MEMORY_MAX_SOURCES, formatCardMemory,
  type CardMemoryPreview, type CardMemoryRequest, type CardMemorySelection } from '../shared/card-memory';
import { cardMemoryCandidates } from './card-memory-candidates';
import { assertSafeModelContext } from './sensitive-content';
import { assertRunMemory } from '../shared/session-evidence';
import type { StudioStore } from './store';

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const stale = 'Die Memory-Auswahl passt nicht mehr zum aktuellen Auftrag. Bitte Quellen erneut prüfen und auswählen.';

export function previewCardMemory(store: StudioStore, input: CardMemoryRequest): CardMemoryPreview {
  if (!input || typeof input.projectId !== 'string' || typeof input.cardId !== 'string' || typeof input.agentId !== 'string'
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
  const scope = digest([card, agent, column.agentId, column.model, column.effort, prompt, query]);
  return {
    limited: candidates.limited,
    blocked: candidates.blocked,
    items: candidates.items.map(({ revision, ...source }) => ({
      ...source, fingerprint: digest([scope, revision, source]),
    })),
  };
}

/** Re-read the selected sources just before launch. The renderer never supplies prompt passages. */
export function resolveCardMemory(store: StudioStore, request: CardMemoryRequest, selection: CardMemorySelection) {
  if (!selection || typeof selection.query !== 'string' || !Array.isArray(selection.sources)
    || !selection.sources.length || selection.sources.length > CARD_MEMORY_MAX_SOURCES
    || selection.sources.some((source) => !source || typeof source.id !== 'string' || typeof source.fingerprint !== 'string')
    || new Set(selection.sources.map((source) => source.id)).size !== selection.sources.length) {
    throw new Error('Ungültige Memory-Auswahl. Bitte bis zu drei verschiedene Quellen auswählen.');
  }
  return store.db.transaction(() => {
    const current = previewCardMemory(store, { ...request, query: selection.query });
    const items = selection.sources.map(({ id, fingerprint }) => {
      const match = current.items.find((item) => item.id === id && item.fingerprint === fingerprint);
      if (!match || !match.excerpt.trim()) throw new Error(stale);
      return match;
    });
    const text = formatCardMemory(items);
    if (text.length > CARD_MEMORY_MAX_CHARACTERS) throw new Error('Memory-Auswahl zu lang. Bitte weniger Quellen auswählen.');
    assertSafeModelContext([{ field: 'Projektwissen', text }]);
    const receipt = items.map(({ id, kind, fingerprint, excerpt }) => ({ id, kind, fingerprint, characters: excerpt.length }));
    assertRunMemory(receipt);
    return { text, receipt };
  })();
}
