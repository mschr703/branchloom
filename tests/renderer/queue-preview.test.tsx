import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QueueNextCards } from '../../src/renderer/components/QueueCards';
import type { QueueOutlook } from '../../src/shared/queue-cards';

const outlook = (...next: QueueOutlook['next']): QueueOutlook => ({ next, width: { cards: 1, set: 1, reason: null }, deviceLimit: null, waiting: { cards: [], more: false }, divided: [] });
const html = (answer: QueueOutlook | null, error: string | null = null) => renderToStaticMarkup(createElement(QueueNextCards, { outlook: answer, error, language: 'de' }));

describe('queue preview', () => {
  it('shows the eligible card order and escapes titles', () => {
    const shown = html(outlook({ id: 'a', title: 'First <task>' }, { id: 'b', title: 'Second task' }));
    expect(shown.indexOf('First &lt;task&gt;')).toBeLessThan(shown.indexOf('Second task'));
    expect(shown).toContain('<ol>');
    expect(shown).toContain('Diese Vorschau startet nichts.');
  });

  it('distinguishes loading, an empty queue and a missing To-Do column', () => {
    expect(html(null)).toContain('Reihenfolge wird geladen');
    expect(html(outlook())).toContain('Keine freie To-Do-Karte');
    expect(html(null, 'Für die Warteschlange fehlt eine To-Do-Spalte.')).toContain('fehlt eine To-Do-Spalte');
  });
});
