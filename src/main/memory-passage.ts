import { noteTitleKey, wikiLinkTitles } from '../shared/memory-links';
import type { Card } from '../shared/types';
import { scanModelContext } from './sensitive-content';

export function unsafe(fields: string[]): boolean {
  return fields.some((text) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text)
    || /(?:passw(?:ord|ort|d)|kennwort|\bpwd|api[_-]?key|token|secret)["']?\s*(?:[:=]|ist\b|is\b)\s*\S|\bbearer\s+\S/i.test(text))
    || scanModelContext(fields.map((text) => ({ field: 'Memory', text }))).length > 0;
}

export const compact = (value: string) => value.replace(/\s+/gu, ' ').trim();

export function clip(text: string, limit: number, focus = 0): string {
  if (text.length <= limit) return text;
  const start = Math.max(0, Math.min(focus - 120, text.length - limit + 1));
  const end = start + limit - (start ? 1 : 0);
  const cut = end < text.length;
  const part = text.slice(start, cut ? end - 1 : end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').trim();
  return (start ? '…' : '') + part + (cut ? '…' : '');
}

const generic = new Set(`aber alle auch aufgabe aufgaben bauen bitte branchloom brauchen damit dass diese dieser dieses durch eine einem einen einer erstellen genau haben jetzt kann karte karten machen mehr muss neue neuen noch oder ohne projekt prüfen soll sollen sowie über umsetzen werden wird wurde nicht
  about agent also build card cards change create from have into make must only please project should task that their this what when which with work would`.split(/\s+/));

/** What a task is about: titles it links to, its labels and its telling words. */
export function memoryTopics(card: Pick<Card, 'title' | 'description' | 'labels'> & Partial<Pick<Card, 'planningArea' | 'nextStep'>>, prompt: string) {
  const context = [card.title, card.description, card.planningArea, card.nextStep, prompt].join('\n');
  const words = noteTitleKey(context.replace(/\[\[[^\[\]\n]*\]\]/g, ' ')).match(/[\p{L}\p{N}]+/gu) ?? [];
  return { references: new Set(wikiLinkTitles(context).map(noteTitleKey)), labels: new Set(card.labels.map(noteTitleKey)),
    terms: new Set([...new Set(words)].filter((word) => word.length >= 4 && word.length <= 48 && /\p{L}/u.test(word) && !generic.has(word)).slice(0, 40)) };
}
