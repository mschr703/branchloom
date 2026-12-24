// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ActiveFilters, FilterBar, FilterChoice, FilterMenu } from '../../src/renderer/components/FilterMenu';
import { ideaFilters } from '../../src/renderer/components/IdeaFilters';
import type { LanguagePreference } from '../../src/renderer/language';

async function mount(view: React.ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  await act(async () => root.render(view));
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
  const click = (target: Element) => act(async () => (target as HTMLElement).click());
  const chip = (name: string) => all('.filter-choice button').find(item => item.textContent === name)!;
  const pressed = () => all('.filter-choice [aria-pressed="true"]').map(item => item.textContent);
  return { host, get, all, click, chip, pressed };
}

const priorities = ['urgent', 'high', 'low'].map(value => ({ value, name: value }));
function Board({ labels = [], start = '', language = 'en' }: { labels?: string[]; start?: string; language?: LanguagePreference }) {
  const [priority, setPriority] = useState(start), [label, setLabel] = useState(''), [query, setQuery] = useState('');
  const active = [{ field: 'Priority', name: priority, clear: () => setPriority('') }, { field: 'Label', name: label, clear: () => setLabel('') }].filter(item => item.name);
  return <div className="board-filters">
    <input value={query} onChange={event => setQuery(event.target.value)} />
    <FilterBar active={active.length > 0 && <ActiveFilters language={language} count={3} active={active} reset={() => { setPriority(''); setLabel(''); }} />}>
    <FilterMenu language={language} count={active.length}>
      <FilterChoice language={language} name="Priority" label="Filter by priority" value={priority} onChange={setPriority} options={priorities} />
      <FilterChoice language={language} name="Label" label="Filter by label" value={label} onChange={setLabel} options={labels.map(value => ({ value, name: value }))} />
    </FilterMenu></FilterBar>
  </div>;
}

it('shows every choice at once and takes one back with a second click', async () => {
  const f = await mount(<Board />);
  // Nothing to choose from is no filter.
  expect(f.all('.filter-choice').map(item => item.getAttribute('aria-label'))).toEqual(['Filter by priority']);
  expect(f.all('.filter-choice button').map(item => item.textContent)).toEqual(['urgent', 'high', 'low']);
  expect(f.host.querySelector('select')).toBeNull();
  expect(f.get('summary').textContent).toBe('Filters');
  await f.click(f.chip('high'));
  expect(f.pressed()).toEqual(['high']);
  await f.click(f.chip('low'));
  expect(f.pressed()).toEqual(['low']);
  // The number says how many filters are on, for the ears in words.
  expect(f.get('summary').textContent).toBe('Filters1 active');
  await f.click(f.chip('low'));
  expect(f.pressed()).toEqual([]);
  expect(f.get('summary').textContent).toBe('Filters');
});

it('names what is active and removes one filter or all of them', async () => {
  const f = await mount(<Board labels={['Shop']} start="high" />);
  await f.click(f.chip('Shop'));
  expect(f.all('.active-filter').map(item => [item.textContent, item.getAttribute('aria-label')]))
    .toEqual([['Priority: high', 'Remove filter Priority: high'], ['Label: Shop', 'Remove filter Label: Shop']]);
  expect(f.get('.board-active-filters [role=status]').textContent).toBe('3 matches');
  f.all('.active-filter')[0]!.focus();
  await f.click(f.all('.active-filter')[0]!);
  expect(f.all('.active-filter').map(item => item.textContent)).toEqual(['Label: Shop']);
  // The pressed button is gone. The keyboard goes on at the menu.
  expect(document.activeElement).toBe(f.get('summary'));
  await f.click(f.chip('low'));
  f.get('[aria-label="Clear all filters"]').focus();
  await f.click(f.get('[aria-label="Clear all filters"]'));
  expect(f.host.querySelector('.board-active-filters')).toBeNull();
  expect(document.activeElement).toBe(f.get('summary'));
});

it('keeps the place for active filters beside the menu, so that a filter moves nothing', async () => {
  const f = await mount(<Board labels={['Shop']} />);
  const place = f.get('.board-filter-options + .board-filter-place');
  expect(place.childElementCount).toBe(0);
  await f.click(f.chip('high'));
  expect(f.get('.board-filter-options + .board-filter-place')).toBe(place);
  expect(place.querySelector('[role=status]')!.textContent).toBe('3 matches');
  // The short chip names its filter for the mouse too.
  expect(f.all('.active-filter').map(item => item.title)).toEqual(['Priority: high']);
  // The board shows the icon, the backlog has the room for the word.
  expect(f.get('.board-active-filters > .text-button').textContent).toBe('Clear');
  await f.click(f.chip('high'));
  expect(place.childElementCount).toBe(0);
  // What stands in the place never makes it wider or higher than it was when empty.
  const css = readFileSync('src/renderer/components/filter-menu.css', 'utf8');
  expect(css).toMatch(/\.board-filter-place \{[^}]*contain: inline-size;[^}]*\}/);
  expect(css).toMatch(/\.board-filter-place \.active-filters \{[^}]*overflow: hidden;[^}]*\}/);
});

it('keeps a long list short, but never hides what is chosen', async () => {
  const labels = Array.from({ length: 14 }, (_, index) => 'Label ' + (index + 1));
  const f = await mount(<Board labels={labels} />), names = () => f.all('.filter-choice[aria-label="Filter by label"] button').map(item => item.textContent);
  expect(names()).toEqual([...labels.slice(0, 9), '+5 more']);
  await f.click(f.chip('+5 more'));
  expect(names()).toEqual(labels);
  expect(document.activeElement?.textContent).toBe('Label 10');
  await f.click(f.chip('Label 13'));
  const again = await mount(<FilterChoice language="en" name="Label" label="Filter by label" value="Label 13" onChange={() => {}} options={labels.map(value => ({ value, name: value }))} />);
  expect(again.all('button').map(item => item.textContent)).toEqual([...labels.slice(0, 9), 'Label 13', '+4 more']);
});

it('closes with Escape and when the focus leaves, but not for a click between the choices', async () => {
  const f = await mount(<><Board /><button className="elsewhere">Elsewhere</button></>), menu = f.get<HTMLDetailsElement>('details');
  await f.click(f.get('summary'));
  expect(menu.open).toBe(true);
  // What lies between the choices takes the focus itself.
  f.chip('high').focus();
  f.get('.board-filter-fields').focus();
  expect(document.activeElement).toBe(f.get('.board-filter-fields'));
  expect(menu.open).toBe(true);
  await act(async () => { f.chip('high').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(f.get('summary'));
  await f.click(f.get('summary'));
  await act(async () => f.get('.elsewhere').focus());
  expect(menu.open).toBe(false);
});

it('opens to the side that has room', async () => {
  const f = await mount(<Board />), menu = f.get<HTMLDetailsElement>('details');
  let left = 200;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this === menu ? new DOMRect(left, 100, 80, 38) : this === f.get('.board-filter-fields') ? new DOMRect(left, 143, 440, 300) : new DOMRect();
  });
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1440);
  await f.click(f.get('summary'));
  expect(menu.dataset.side).toBe('start');
  await f.click(f.get('summary'));
  left = 1155;
  await f.click(f.get('summary'));
  expect(menu.dataset.side).toBe('end');
});

it('uses Escape up, so that a window around it stays open', async () => {
  const f = await mount(<Board />), outside = vi.fn();
  document.addEventListener('keydown', outside);
  onTestFinished(() => document.removeEventListener('keydown', outside));
  const press = () => act(async () => { f.get('summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  f.get<HTMLDetailsElement>('details').open = true;
  await press();
  expect(outside).not.toHaveBeenCalled();
  // Once it is closed, the key belongs to the page again.
  await press();
  expect(outside).toHaveBeenCalledOnce();
});

it('counts and takes back what is chosen about ideas, and forgets it with the last sorted idea', async () => {
  const onKnown = vi.fn(), base = { language: 'en' as const, source: 'all', sources: [], onSource: vi.fn(), known: 'kind:task' as const, onKnown };
  const { active, menu } = ideaFilters({ ...base, options: { decision: [], kinds: [{ filter: 'kind:task', count: 2 }], areas: [] } });
  expect(active).toHaveLength(1);
  const f = await mount(menu);
  expect(f.get('summary b').textContent).toContain('1');
  expect(f.pressed()).toHaveLength(1);
  await f.click(f.all('.filter-choice button')[0]!);
  expect(onKnown).toHaveBeenCalledExactlyOnceWith('all');
  expect(ideaFilters({ ...base, options: undefined }).active).toEqual([]);
});
