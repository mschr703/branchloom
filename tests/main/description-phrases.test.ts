import { describe, expect, it } from 'vitest';
import { asksForProjectPlan } from '../../src/main/project-card-context';
import { descriptionSearch } from '../../src/main/team-manager-descriptions';
import { TRELLO_CARD_LINK } from '../../src/main/trello-card-links';

const card = (id: string, title: string, description: string) => ({
  id, title, description, archivedAt: null, nextStep: null, planningArea: null,
});

describe('finding a quoted passage in a description', () => {
  it('distinguishes a lookup from an overview, including words containing “all”', () => {
    for (const text of ['Welche Karte im Projektboard nennt das Segel? Sage es offen.',
      'Welche Karte enthält den Faltplan? Falls er fehlt, sage das.',
      'Wo steht im Projekt „alle offenen Karten“?', 'Which cards contain "all planned fixes"?',
      'Welche Karten enthalten «Messfahrt am Kai»?', 'Was ist für “Übersicht” geplant?'])
      expect(asksForProjectPlan(text)).toBe(false);
    for (const text of ['Was ist im Projekt noch offen?', 'Welche Karten sind geplant?', 'Alle Karten auf dem Board',
      'What is planned for the entire project?', 'Überblick über alle Aufgaben'])
      expect(asksForProjectPlan(text)).toBe(true);
  });

  it('puts a complete phrase before titles that only share words and keeps its continuation across a line break', () => {
    const extras = Array.from({ length: 20 }, (_, i) => card('other' + i, 'Segel und Wind am Kai', 'Wind am Ufer.'));
    const noise = 'Wind am Ufer. Segel am Fluss. Am Kai. '.repeat(350);
    const passage = 'Segel am\nKai mit blauer Naht.';
    const target = card('target', 'Standort', noise + passage + ' ' + noise);
    const search = descriptionSearch([...extras, target], 'Wo steht „Segel am Kai“?', '');
    const selected = search.select(null);
    expect(selected.chosen[0]).toBe(target);
    expect(selected.chosen).toHaveLength(8);
    const shown = search.describe([target], 1_200).get(target.id);
    expect(shown?.descriptionState).toBe('excerpt');
    expect(shown?.description).toContain(passage);
    expect(shown?.description).not.toContain(noise);
  });

  it('keeps a pinned topic first and finds short quoted words that ordinary search omits', () => {
    const pinned = card('topic', 'Thema', '');
    const other = card('other', 'Knoten', 'Der Weg von A zu B ist frei.');
    const search = descriptionSearch([pinned, other], '«A zu B»', '');
    expect(search.select(pinned.id).chosen).toEqual([pinned, other]);
  });

  it('removes ordinary Trello links before ranking and preserves the original card', () => {
    const link = 'https://trello.com/c/abcd1234/42-wind-und-segel';
    const text = 'Kurs am Kap. ' + link;
    const target = card('t', 'Karte', text);
    const search = descriptionSearch([target], 'Welche Karte enthält „Kurs am Kap“?', '');
    expect(search.select(null).chosen).toEqual([target]);
    expect(search.describe([target]).get('t')?.description).toBe('Kurs am Kap. ' + TRELLO_CARD_LINK);
    expect(descriptionSearch([target], '„wind und segel“', '').select(null).chosen).toEqual([]);
    expect(target.description).toBe(text);
  });

  it('excludes protected words from ranking and never reveals them even for an explicitly selected topic', () => {
    const rows = ['https://trello.com/c/abcd1234/42-probe?key=synthetic', '\u0001', 'A'.repeat(100_001)]
      .map((suffix, index) => card(String(index), 'Karte', 'Kurs am Kap. ' + suffix));
    const search = descriptionSearch(rows, '„Kurs am Kap“', '');
    expect(search.select(null)).toEqual({ chosen: [], more: 0 });
    for (const row of rows) {
      expect(search.select(row.id).chosen).toEqual([row]);
      expect(search.describe([row]).get(row.id)).toEqual({ description: null, descriptionState: 'withheld' });
    }
  });
});
