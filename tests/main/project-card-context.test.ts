import { expect, it } from 'vitest';
import { compactBoardTitles, MAX_DETAILED_PLANNING_CARDS, planningCardCatalog } from '../../src/main/project-card-context';
import type { Card, Column } from '../../src/shared/types';

it('ranks old matching titles, reports partial projections and never leaks other fields', () => {
  const cards = Array.from({ length: 320 }, (_, i) => ({ title: 'New card ' + i, description: 'Private' }));
  cards.push({ title: 'Archive invoices', description: 'Private' });
  const catalog = compactBoardTitles(cards, 'How do we archive invoices?');
  expect(catalog.titles).toHaveLength(300);
  expect(catalog.titles[0]).toBe('Archive invoices');
  expect(catalog.partial).toBe(true);
  expect(JSON.stringify(catalog)).not.toContain('Private');
  expect(compactBoardTitles([], '', true)).toEqual({ titles: [], partial: true });
  expect(compactBoardTitles([], '')).toEqual({ titles: [], partial: false });
});

it('keeps every card in a long planning overview while spending details on current active cards', () => {
  const projectId = '00000000-0000-4000-8000-000000000001';
  const columnId = '00000000-0000-4000-8000-000000000002';
  const cards = Array.from({ length: 30 }, (_, index): Card => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    projectId, columnId, title: `Task ${index}`, description: `Description ${index}`,
    priority: 'medium', labels: [], wireframeRequired: false, position: index,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    archivedAt: index === 29 ? '2026-01-02T00:00:00.000Z' : null,
    assigneeMemberId: null, planningArea: `Area ${index}`, nextStep: `Next ${index}`,
  }));
  const columns = [{ id: columnId, name: 'To Do' }] as Column[];
  const catalog = planningCardCatalog(cards, columns);
  expect(catalog).toHaveLength(cards.length);
  expect(catalog.map((card) => card.id)).toEqual(cards.map((card) => card.id));
  expect(catalog.filter((card) => card.detailsIncluded)).toHaveLength(MAX_DETAILED_PLANNING_CARDS);
  expect(catalog[0]).toMatchObject({ title: 'Task 0', detailsIncluded: false,
    description: '', planningArea: null, nextStep: null, archived: false });
  expect(catalog[28]).toMatchObject({ title: 'Task 28', detailsIncluded: true,
    description: 'Description 28', planningArea: 'Area 28', nextStep: 'Next 28' });
  expect(catalog[29]).toMatchObject({ title: 'Task 29', detailsIncluded: false, archived: true });
  expect(planningCardCatalog(cards.slice(0, 2), columns).every((card) => card.detailsIncluded)).toBe(true);
  const named = planningCardCatalog(cards, columns, 'Was ist im Projekt für Task 0 geplant?');
  expect(named.filter((card) => card.detailsIncluded)).toHaveLength(MAX_DETAILED_PLANNING_CARDS);
  expect(named[0]).toMatchObject({ detailsIncluded: true, description: 'Description 0' });
  expect(named[9]).toMatchObject({ detailsIncluded: false });
  expect(planningCardCatalog(cards, columns, `Plan für ${cards[0]!.id}?`)[0]!.detailsIncluded).toBe(true);
  expect(planningCardCatalog(cards, columns, 'Plan für Task 10?')[1]!.detailsIncluded).toBe(false);
  expect(planningCardCatalog(cards, columns, 'Plan für Task 29?')[29]!.detailsIncluded).toBe(true);
  cards[0]!.title = 'UI';
  expect(planningCardCatalog(cards, columns, 'Was ist für UI im Projekt geplant?')[0]!.detailsIncluded).toBe(true);
  expect(planningCardCatalog(cards, columns, 'Was ist im Projekt für GUIDs geplant?')[0]!.detailsIncluded).toBe(false);
  cards[1]!.title = 'API';
  expect(planningCardCatalog(cards, columns, 'Was ist für API im Projekt geplant?')[1]!.detailsIncluded).toBe(true);
});
