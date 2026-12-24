// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useTeamBoardMetadataFilters } from '../../src/renderer/components/TeamBoardMetadataFilters';
import { boardLabels } from '../../src/renderer/board-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { filterChoice } from './filter-choice';

type Cards = NonNullable<Parameters<typeof useTeamBoardMetadataFilters>[0]>;
const cards: Cards = [
  { priority: 'high', labels: ['Review', 'UI'] }, { priority: 'none', labels: ['review'] },
  { priority: 'high', labels: ['Docs'] }, { priority: 'none' },
];

function Board({ snapshot, language }: { snapshot?: Cards; language: LanguagePreference }) {
  const filters = useTeamBoardMetadataFilters(snapshot, language);
  return <>{filters.controls}<output data-active={filters.active} data-scope={filters.scopeKey}>
    {snapshot?.filter(filters.matches).length}</output></>;
}

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (snapshot?: Cards, language: LanguagePreference = 'de') =>
    act(() => root.render(<Board snapshot={snapshot} language={language} />));
  const priority = filterChoice(host, 'Priorität filtern'), label = filterChoice(host, 'Label filtern'), area = filterChoice(host, 'Bereich filtern');
  const result = () => [host.querySelector('output')?.dataset.active, host.querySelector('output')?.textContent];
  return { host, render, priority, label, area, result, cleanup() { act(() => root.unmount()); host.remove(); } };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('combines exact priorities including none and case-insensitive shared labels without saving names', async () => {
  const save = vi.spyOn(Storage.prototype, 'setItem');
  const view = setup();
  try {
    view.render(cards);
    expect(view.result()).toEqual(['false', '4']);
    expect(view.label.names).toEqual(['Docs', 'Review', 'UI']);
    await view.label.choose('Review');
    expect(view.result()).toEqual(['true', '2']);
    await view.priority.choose('Keine');
    expect(view.result()).toEqual(['true', '1']);
    expect(view.host.querySelector('output')?.dataset.scope).toBe(JSON.stringify(['none', 'Review']));
    await view.label.choose('Docs');
    expect(view.result()).toEqual(['true', '0']);
    await view.label.choose('Docs');
    expect(view.result()).toEqual(['true', '2']);
    await view.priority.choose('Keine');
    expect(view.result()).toEqual(['false', '4']);
    expect(save).not.toHaveBeenCalled();
  } finally { view.cleanup(); }
});

it('clears a withdrawn label immediately without reapplying it on a later refresh', async () => {
  const view = setup();
  try {
    view.render(cards);
    await view.label.choose('Review');
    view.render(cards.slice(1));
    expect(view.label.value).toBe('review');
    view.render([{ priority: 'medium' }]);
    expect(view.label.names).toEqual([]);
    expect(view.host.querySelector('output')?.dataset.scope).toBe(JSON.stringify(['', '']));
    expect(view.host.textContent).not.toContain('review');
    expect(view.result()).toEqual(['false', '1']);
    view.render(cards);
    expect(view.result()).toEqual(['false', '4']);
    view.render();
    expect(view.label.names).toEqual([]);
  } finally { view.cleanup(); }
});

it('localizes keyboard-accessible controls and returns focus to the summary on Escape', () => {
  const view = setup();
  try {
    for (const { value } of LANGUAGE_OPTIONS) {
      view.render(cards, value);
      const t = boardLabels(value);
      expect(filterChoice(view.host, t('byPriority')).names.at(-1)).toBe(t('urgent'));
      expect(filterChoice(view.host, t('byLabel')).names).toEqual(['Docs', 'Review', 'UI']);
      const priority = view.host.querySelector<HTMLElement>('.filter-choice button');
      const details = view.host.querySelector('details')!;
      details.open = true;
      priority!.focus();
      priority!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      expect(details.open).toBe(false);
      expect(document.activeElement).toBe(details.querySelector('summary'));
    }
  } finally { view.cleanup(); }
});

it('filters shared cards by area, keeps cards without one reachable and drops an area that disappeared', async () => {
  const view = setup();
  const areas: Cards = [{ priority: 'high', planningArea: ' Route ' }, { priority: 'none', planningArea: 'route' },
    { priority: 'none', planningArea: 'Sound' }, { priority: 'none', planningArea: null }];
  try {
    view.render(areas);
    expect(view.area.names).toEqual(['Route', 'Sound', 'Ohne Bereich']);
    await view.area.choose('Route');
    expect(view.result()).toEqual(['true', '2']);
    await view.priority.choose('Hoch');
    expect(view.result()).toEqual(['true', '1']);
    await view.priority.choose('Hoch');
    await view.area.choose('Route');
    expect(view.result()).toEqual(['false', '4']);
    await view.area.choose('Ohne Bereich');
    expect(view.result()).toEqual(['true', '1']);
    const scope = view.host.querySelector('output')?.dataset.scope;
    await view.area.choose('Sound');
    expect(view.host.querySelector('output')?.dataset.scope).not.toBe(scope);
    view.render(areas.slice(0, 2));
    expect(view.result()).toEqual(['false', '2']);
    view.render([{ priority: 'none', planningArea: null }]);
    expect(view.area.names).toEqual([]);
    view.render(areas, 'en');
    expect(filterChoice(view.host, 'Filter by area').names.at(-1)).toBe('No area');
  } finally { view.cleanup(); }
});
