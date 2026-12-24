import { describe, expect, it } from 'vitest';
import type { AtlasNode } from '../../src/renderer/knowledge-atlas';
import { searchAtlas, searchPlace } from '../../src/renderer/knowledge-search';

const card = (title: string, text = '', fields: Partial<AtlasNode> = {}): AtlasNode => ({ id: 'task:' + title, kind: 'task', source: title, title, text, date: '2026-11-02T10:00:00.000Z', labels: [], ...fields });
const cards = [
  card('Boot anlegen lassen', 'Das Boot hält am Steg, bis alle Gäste sitzen.', { date: '2026-12-20T10:00:00.000Z' }),
  card('Boot lackieren', 'Drei Farben zur Auswahl.'), card('Boot im Sturm', 'Wellen und Wind.'), card('Boot fährt los', 'Mit Hupe.'), card('Boote tauschen', 'Zwischen zwei Freunden.'),
  card('Steuerung am Handy', 'Daumen links lenkt, Daumen rechts bremst.'),
  card('Münzen sammeln', 'Für jeden Gast gibt es drei Stück.'), card('Kasse am Steg', 'Hier werden Münzen eingetauscht.'),
  card('Startbildschirm', 'Zeigt den letzten Spielstand.'), card('Häuser am Ufer', 'Sechs Fassaden.'),
];
const find = (query: string, nodes: readonly AtlasNode[] = cards) => searchAtlas(nodes, query).map(node => node.title);

describe('search on the knowledge map', () => {
  it('puts the card that answers a question before the ones that only share an everyday word', () => {
    const found = find('Wie steuert man das Boot am Telefon?');
    expect(found[0]).toBe('Steuerung am Handy');
    // A common word still finds its cards, they only come later.
    expect(found).toEqual(expect.arrayContaining(['Boot anlegen lassen', 'Boote tauschen'])); expect(found).not.toContain('Münzen sammeln');
  });

  it.each([['steuert', 'Steuerung am Handy'], ['gesteuert', 'Steuerung am Handy'], ['Haus', 'Häuser am Ufer'], ['Lackierung', 'Boot lackieren'], ['bremsen', 'Steuerung am Handy'], ['eintauschen Kasse', 'Kasse am Steg']])('finds another form of “%s”', (query, title) => {
    expect(find(query)).toContain(title);
  });

  it('finds related words when nobody used the typed one', () => {
    expect(find('Geld')).toEqual(['Münzen sammeln', 'Kasse am Steg']);
    expect(find('Was kostet Geld?')).toEqual(expect.arrayContaining(['Münzen sammeln', 'Kasse am Steg']));
    expect(find('coins')).toEqual(['Münzen sammeln', 'Kasse am Steg']);
  });

  it('lets the rare word of a question decide, not the one that is on every other card', () => {
    const players = ['Spieler begrüßen', 'Spieler setzen sich', 'Spieler verlassen das Haus', 'Namen der Spieler zeigen'].map(title => card(title, 'Alles für neue Spieler.', { date: '2026-12-20T10:00:00.000Z' }));
    const more = Array.from({ length: 12 }, (_, n) => card(`Aufgabe ${n}`, n % 3 ? 'Zaun streichen.' : 'Ein Spieler hilft mit.'));
    const garden = [...players, ...more, card('Münzen sammeln', 'Drei Stück je Runde.'), card('Münzen am Zaun', 'Liegen im Gras.')];
    for (const query of ['Wie bekommt der Spieler Geld?', 'How does a player get money?']) expect(find(query, garden).slice(0, 2).sort()).toEqual(['Münzen am Zaun', 'Münzen sammeln']);
    // A card that has both stays in front of those with one of them.
    expect(find('Wie bekommt der Spieler Geld?', [...garden, card('Lohn', 'Der Spieler erhält Münzen.')])[0]).toBe('Lohn');
  });

  it('finds the kind of a thing by the general word', () => {
    const lake = [card('Möwen am See', 'Drei Stück kreisen.'), card('Entern erlauben'), card('Enten füttern'), card('Steg bauen')];
    expect(find('Vögel', lake).sort()).toEqual(['Enten füttern', 'Möwen am See']); expect(find('birds', lake)).toContain('Möwen am See');
  });

  it('works across the languages of the app', () => {
    const mixed = [card('Buy coins', 'A shop for guests.'), card('Настройки звука', 'Громкость музыки.'), card('手机控制', '用两个拇指操作'), card('Traduire le menu', 'Trois langues.')];
    expect(find('Geld', mixed)).toEqual(['Buy coins']); expect(find('Einstellungen', mixed)).toEqual(['Настройки звука']); expect(find('настройка', mixed)).toEqual(['Настройки звука']);
    expect(find('如何用手机操作', mixed)[0]).toBe('手机控制'); expect(find('traduction', mixed)).toEqual(['Traduire le menu']);
  });

  it('keeps what was typed first and does not water down several words', () => {
    const shop = [card('Preis je Karte', '', { date: '2026-01-01T00:00:00.000Z' }), card('Kosten im Blick', 'Kein Preis nötig.'), card('Münzen zählen')];
    expect(find('preis', shop)).toEqual(['Preis je Karte', 'Kosten im Blick', 'Münzen zählen']);
    expect(find('Boot Sturm')).toEqual(['Boot im Sturm']); expect(find('Sturm der Boote')).toEqual(['Boot im Sturm']);
  });

  it('does not take one word for another that only looks alike', () => {
    const near = [card('Terminal öffnen'), card('Rechteck zeichnen'), card('Bildung für alle'), card('Restore the window'), card('Datei ausblenden')];
    for (const query of ['Kalender', 'Zugriff', 'Foto', 'Geschäft kaufen']) expect(find(query, near)).toEqual([]);
  });

  it('answers nothing to an empty question and to words that occur nowhere', () => {
    for (const query of ['', '  ', '?', 'Xylophon', 'wie geht das']) expect(find(query)).toEqual([]);
    expect(find('Boot', [])).toEqual([]);
  });

  it('lists a run by its agent and text, never by the title of its card', () => {
    const run: AtlasNode = { ...card('Münzen sammeln', 'Changed wallet.ts'), id: 'run:1', kind: 'run', agent: { id: 'x', name: 'Codex', kind: 'codex' } };
    expect(find('Geld', [run])).toEqual([]); expect(find('wallet.ts', [run])).toHaveLength(1);
  });

  it('names the place in the text only if the title does not already show it', () => {
    expect(searchPlace(cards[7]!, 'Geld')).toBe('Hier werden Münzen eingetauscht.'); expect(searchPlace(cards[6]!, 'Geld')).toBe('');
    const long = card('Notiz', 'Erste Zeile\n' + 'Vorher steht hier noch sehr viel anderer Text. '.repeat(4) + 'Dann kommen die Münzen, und danach geht es weiter. ' + 'Ende. '.repeat(40));
    expect(searchPlace(long, 'Geld')).toMatch(/^… .{0,30}Münzen, und danach/); expect(searchPlace(long, 'Geld').length).toBeLessThan(125);
  });
});
