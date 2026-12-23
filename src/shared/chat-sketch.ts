import type { WhiteboardNodeShape } from './types';

export const MAX_SKETCH_BOXES = 30;
const MAX_LINES = 60, MAX_LABEL = 120, MAX_TEXT = 2_000, MAX_CARD_ID = 256;
export const SKETCH_SHAPES = ['card', 'step', 'decision', 'terminator', 'document', 'data', 'note'] as const satisfies readonly WhiteboardNodeShape[];

/** A drawing from a conversation. It has no places and no identities until a person looks at it on the whiteboard. */
export interface ChatSketch {
  boxes: { title: string; text: string; shape: WhiteboardNodeShape; /** The card that the box stands for. */ cardId?: string }[];
  /** `from` and `to` are positions in `boxes`. */
  lines: { from: number; to: number; label: string }[];
}
export type TitledSketch = ChatSketch & { title: string };
/** As the agent writes and reads it. */
export interface SketchAnswer {
  suggestionBoxes: { box: string; title: string; text: string; shape: string | null; card: string | null }[];
  suggestionLines: { from: string; to: string; label: string }[];
}

const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const wording = (value: unknown, max: number) => typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, max).replace(/[\ud800-\udbff]$/u, '') : '';

/** Leaves out what does not fit. One wrong line must not cost the person the whole drawing. `cardOf` finds the card that a box names. */
export function readSketch(boxes: unknown, lines: unknown, cardOf?: (id: string) => { id: string; title: string } | undefined): ChatSketch | undefined {
  const sketch: ChatSketch = { boxes: [], lines: [] };
  const places = new Map<unknown, number>();
  for (const item of Array.isArray(boxes) ? boxes.map(record) : []) {
    // Each card gets one box. Another one that names it stays an ordinary box.
    const named = typeof item.card === 'string' && item.card ? cardOf?.(item.card) : undefined;
    const card = named && !sketch.boxes.some(box => box.cardId === named.id) ? named : undefined;
    const title = wording(card?.title ?? item.title, MAX_LABEL);
    if (!title || typeof item.box !== 'string' || places.has(item.box) || sketch.boxes.length === MAX_SKETCH_BOXES) continue;
    places.set(item.box, sketch.boxes.length);
    sketch.boxes.push(card ? { title, text: '', shape: 'card', cardId: card.id }
      : { title, text: wording(item.text, MAX_TEXT), shape: SKETCH_SHAPES.find(shape => shape === item.shape) ?? 'card' });
  }
  for (const item of Array.isArray(lines) ? lines.map(record) : []) {
    const from = places.get(item.from), to = places.get(item.to);
    if (from === undefined || to === undefined || from === to || sketch.lines.length === MAX_LINES
      || sketch.lines.some(line => line.from === from && line.to === to)) continue;
    sketch.lines.push({ from, to, label: wording(item.label, MAX_LABEL) });
  }
  // A single box is a note, and the chat can already save that.
  return sketch.boxes.length > 1 ? sketch : undefined;
}

/** The open drawing in the agent's own terms, so that a follow-up can correct it. `reference` gives the ID under which it knows a card. */
export function describeSketch({ boxes, lines }: ChatSketch, reference: (cardId: string) => string | undefined): SketchAnswer {
  return { suggestionBoxes: boxes.map(({ title, text, shape, cardId }, i) => ({ box: `N${i + 1}`, title, text, shape, card: cardId === undefined ? null : reference(cardId) ?? null })),
    suggestionLines: lines.map(({ from, to, label }) => ({ from: `N${from + 1}`, to: `N${to + 1}`, label })) };
}

/** A drawing that comes back from a window or a team server is read like an answer. */
export function openSketch(value: unknown): TitledSketch | undefined {
  const { title, boxes, lines } = record(value);
  if (typeof title !== 'string' || !Array.isArray(boxes) || !Array.isArray(lines)) return;
  const { suggestionBoxes, suggestionLines } = describeSketch({ boxes: boxes.map(record), lines: lines.map(record) } as unknown as ChatSketch, id => id);
  const titles = new Map(suggestionBoxes.map(box => [box.card, box.title]));
  const sketch = readSketch(suggestionBoxes, suggestionLines, id => id.length <= MAX_CARD_ID ? { id, title: titles.get(id)! } : undefined);
  return sketch && { title: wording(title, 160), ...sketch };
}
