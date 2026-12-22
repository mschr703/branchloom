// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useTeamBoardMetadataFilters } from '../../src/renderer/components/TeamBoardMetadataFilters';
import { boardLabels } from '../../src/renderer/board-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';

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
  const choose = (index: number, value: string) => act(() => {
    const select = host.querySelectorAll('select')[index]!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const result = () => [host.querySelector('output')?.dataset.active, host.querySelector('output')?.textContent];
  return { host, render, choose, result, cleanup() { act(() => root.unmount()); host.remove(); } };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('combines exact priorities including none and case-insensitive shared labels without saving names', () => {
  const save = vi.spyOn(Storage.prototype, 'setItem');
  const view = setup();
  try {
    view.render(cards);
    expect(view.result()).toEqual(['false', '4']);
    expect([...view.host.querySelectorAll('select')[1]!.options].map(option => option.value)).toEqual(['', 'Docs', 'Review', 'UI']);
    view.choose(1, 'Review');
    expect(view.result()).toEqual(['true', '2']);
    view.choose(0, 'none');
    expect(view.result()).toEqual(['true', '1']);
    expect(view.host.querySelector('output')?.dataset.scope).toBe(JSON.stringify(['none', 'Review']));
    view.choose(1, 'Docs');
    expect(view.result()).toEqual(['true', '0']);
    view.choose(1, '');
    expect(view.result()).toEqual(['true', '2']);
    view.choose(0, '');
    expect(view.result()).toEqual(['false', '4']);
    expect(save).not.toHaveBeenCalled();
  } finally { view.cleanup(); }
});

it('clears a withdrawn label immediately without reapplying it on a later refresh', () => {
  const view = setup();
  try {
    view.render(cards);
    view.choose(1, 'Review');
    view.render(cards.slice(1));
    expect(view.host.querySelectorAll('select')[1]?.value).toBe('review');
    view.render([{ priority: 'medium' }]);
    expect(view.host.querySelectorAll('select')).toHaveLength(1);
    expect(view.host.querySelector('output')?.dataset.scope).toBe(JSON.stringify(['', '']));
    expect(view.host.textContent).not.toContain('review');
    expect(view.result()).toEqual(['false', '1']);
    view.render(cards);
    expect(view.result()).toEqual(['false', '4']);
    view.render();
    expect(view.host.querySelectorAll('select')).toHaveLength(1);
  } finally { view.cleanup(); }
});

it('localizes keyboard-accessible controls and returns focus to the summary on Escape', () => {
  const view = setup();
  try {
    for (const { value } of LANGUAGE_OPTIONS) {
      view.render(cards, value);
      const t = boardLabels(value);
      const [priority, label] = view.host.querySelectorAll('select');
      expect(priority?.getAttribute('aria-label')).toBe(t('byPriority'));
      expect(priority?.options[0]?.textContent).toBe(t('priorities'));
      expect(priority?.options[5]?.textContent).toBe(t('urgent'));
      expect(label?.getAttribute('aria-label')).toBe(t('byLabel'));
      expect(label?.options[0]?.textContent).toBe(t('labels'));
      const details = view.host.querySelector('details')!;
      details.open = true;
      priority!.focus();
      priority!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      expect(details.open).toBe(false);
      expect(document.activeElement).toBe(details.querySelector('summary'));
    }
  } finally { view.cleanup(); }
});

it('filters shared cards by area, keeps cards without one reachable and drops an area that disappeared', () => {
  const view = setup();
  const areas: Cards = [{ priority: 'high', planningArea: ' Route ' }, { priority: 'none', planningArea: 'route' },
    { priority: 'none', planningArea: 'Sound' }, { priority: 'none', planningArea: null }];
  const area = () => view.host.querySelector<HTMLSelectElement>('select[aria-label="Bereich filtern"]');
  try {
    view.render(areas);
    expect([...area()!.options].map(option => option.textContent)).toEqual(['Alle Bereiche', 'Route', 'Sound', 'Ohne Bereich']);
    view.choose(1, 'route');
    expect(view.result()).toEqual(['true', '2']);
    view.choose(0, 'high');
    expect(view.result()).toEqual(['true', '1']);
    view.choose(0, '');
    view.choose(1, '');
    expect(view.result()).toEqual(['false', '4']);
    view.choose(1, area()!.options[3]!.value);
    expect(view.result()).toEqual(['true', '1']);
    const scope = view.host.querySelector('output')?.dataset.scope;
    view.choose(1, 'sound');
    expect(view.host.querySelector('output')?.dataset.scope).not.toBe(scope);
    view.render(areas.slice(0, 2));
    expect(view.result()).toEqual(['false', '2']);
    view.render([{ priority: 'none', planningArea: null }]);
    expect(area()).toBeNull();
    view.render(areas, 'en');
    expect(view.host.querySelector('select[aria-label="Filter by area"]')?.querySelector('option')?.textContent).toBe('All areas');
  } finally { view.cleanup(); }
});
