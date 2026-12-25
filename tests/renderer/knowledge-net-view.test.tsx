// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeAtlas } from '../../src/renderer/components/KnowledgeAtlas';
import type { AtlasData, AtlasNode } from '../../src/renderer/knowledge-atlas';
import { readAtlasDisplay } from '../../src/renderer/knowledge-atlas-view';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const recent = new Date(Date.now() - 86_400_000).toISOString();
const node = (kind: AtlasNode['kind'], source: string, title: string, fields: Partial<AtlasNode> = {}): AtlasNode => ({ id: `${kind}:${source}`, kind, source, title, text: '', date: recent, labels: [], ...fields });
const data: AtlasData = {
  columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }],
  nodes: [node('task', 'a', 'Bestellung an der Theke', { labels: ['Service'], column: 'todo' }), node('task', 'b', 'Theke aufräumen', { labels: ['Service'], column: 'done' }),
    node('task', 'c', 'Waggon lackieren', { area: 'Zug', column: 'todo' }), node('task', 'd', 'Waggon ankoppeln', { area: 'Zug', column: 'todo' }), node('task', 'e', 'Musik', { column: 'todo' }),
    node('run', 'r1', 'Bestellung an der Theke', { parent: 'task:a', state: 'exited', agent: { id: 'mira', name: 'Mira' } })],
  links: [{ from: 'task:a', to: 'run:r1', kind: 'run' }, { from: 'task:a', to: 'task:b', kind: 'waits' }],
  people: [{ id: 'person:lena', name: 'Lena Maier', assigned: ['task:a', 'task:c'], worked: [] }, { id: 'person:mira', name: 'Mira', assigned: [], worked: ['task:a'] }],
};
let host: HTMLElement, root: ReturnType<typeof createRoot>;
const onOpenTask = vi.fn();
const render = (language: LanguagePreference = 'de', next = data) => act(async () => root.render(<UiLanguageContext.Provider value={language}><KnowledgeAtlas projectId="p" team net data={next} onOpenTask={onOpenTask} /></UiLanguageContext.Provider>));
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const points = () => all('[role="option"]').map(item => item.id.replace(/^.*-(?=(task|run|note|topic|column|words|person):)/, ''));
const lines = (part = '.net-all') => Object.fromEntries(all(`${part} .net-lines path`).map(path => [path.dataset.kind + (path.dataset.tone?.startsWith('slot') ? ' ' + path.dataset.tone : ''), Number(path.dataset.count)]));
const lit = () => all('.net-front [data-lit]').map(item => item.dataset.lit);
const press = (element: Element | undefined | null) => act(async () => { (element as HTMLElement).click(); });
const box = (name: string) => all('.atlas-kinds label').find(item => item.textContent?.startsWith(name))?.querySelector('input');
const surface = () => host.querySelector<HTMLElement>('.knowledge-net')!;
const key = (name: string) => act(async () => { surface().querySelector('svg')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
/** Where a point is drawn. The test window has no layout, so the surface keeps its usual size. */
function spot(id: string) {
  const [x, y, zoom] = host.querySelector('.atlas-field')!.getAttribute('transform')!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number) as [number, number, number];
  const [px, py] = all('[role="option"]').find(item => item.id.endsWith(id))!.style.transform.match(/-?[\d.]+/g)!.map(Number) as [number, number];
  return { clientX: px * zoom + x, clientY: py * zoom + y };
}
const pointer = (type: string, at: { clientX: number; clientY: number }) => act(async () => { surface().dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, ...at }), { pointerId: 1 })); });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear(); onOpenTask.mockReset();
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('knowledge net', () => {
  it('draws labels, areas and members as points and connects them with their cards, without regions', async () => {
    await render();
    expect(points()).toEqual(['task:a', 'task:b', 'task:c', 'task:d', 'task:e', 'run:r1', 'topic:service', 'topic:zug', 'person:lena', 'person:mira']);
    expect(lines()).toEqual({ 'topic slot-1': 2, 'topic slot-2': 2, person: 3, run: 1, waits: 1 });
    expect(host.querySelector('.atlas-region')).toBeNull();
    expect(all('[role="option"]').map(item => item.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Thema: Service (2)', 'Mitglied: Lena Maier (2)', 'Aufgabe: Musik']));
    expect(all('.net-all [data-hub="person"] text').map(item => item.textContent)).toEqual(['LM', 'M']);
    expect(all('.atlas-groups button').map(item => item.textContent)).toEqual(['Service2', 'Zug2', 'Ohne Thema1']);
  });

  it('lets someone decide what connects the cards and remembers it', async () => {
    await render();
    await press(box('Mitglieder')); expect(points().some(id => id.startsWith('person:'))).toBe(false); expect(lines().person).toBeUndefined();
    await press(box('Spalten')); expect(points()).toEqual(expect.arrayContaining(['column:todo', 'column:done'])); expect(all('.atlas-groups button').map(item => item.textContent)).toContain('To do4');
    expect(readAtlasDisplay('p').hubs).toEqual(['topic', 'column']);
    window.localStorage.setItem('branchloom:knowledge-map:v1:p', '{"hubs":["person","x",3]}'); expect(readAtlasDisplay('p').hubs).toEqual(['person']);
    window.localStorage.setItem('branchloom:knowledge-map:v1:p', '{"hubs":"x"}'); expect(readAtlasDisplay('p').hubs).toBeNull();
  });

  it('shows the neighbours of a point while someone points at it', async () => {
    await render();
    await pointer('pointermove', spot('task:a'));
    expect(lit()).toEqual(['task:a', 'task:b', 'run:r1', 'topic:service', 'person:lena', 'person:mira']);
    expect(lines('.net-front')).toEqual({ 'topic slot-1': 1, person: 2, run: 1, waits: 1 });
    expect(host.querySelector('.net-all')!.hasAttribute('data-dim')).toBe(true);
    await pointer('pointermove', { clientX: 2, clientY: 2 });
    expect(host.querySelector('.net-front')).toBeNull();
  });

  it('opens a card with a click and names the members behind it', async () => {
    await render();
    await pointer('pointerdown', spot('task:a')); await pointer('pointerup', spot('task:a'));
    const detail = host.querySelector('.atlas-detail')!;
    expect(detail.querySelector('h3')?.textContent).toBe('Bestellung an der Theke');
    expect(detail.textContent).toContain('Zuständig: Lena Maier'); expect(detail.textContent).toContain('Agenten gestartet von: Mira');
    await press(all('button').find(item => item.textContent === 'Aufgabe öffnen')); expect(onOpenTask).toHaveBeenCalledWith('a');
    await key('Escape'); expect(host.querySelector('.atlas-detail')).toBeNull();
  });

  it('lights up everything behind a label with a click and with the keyboard', async () => {
    await render();
    await pointer('pointerdown', spot('topic:zug')); await pointer('pointerup', spot('topic:zug'));
    expect(lit()).toEqual(['task:c', 'task:d', 'topic:zug']);
    expect(all('.atlas-groups button')[1]!.getAttribute('aria-pressed')).toBe('true');
    await pointer('pointerdown', { clientX: 2, clientY: 2 }); await pointer('pointerup', { clientX: 2, clientY: 2 });
    expect(host.querySelector('.net-front')).toBeNull();
    const active = () => surface().querySelector('svg')!.getAttribute('aria-activedescendant') ?? '', zug = () => active().endsWith('topic:zug');
    for (let step = 0; step < 20 && !zug(); step++) {
      const from = active() ? spot(active()) : { clientX: 0, clientY: 0 }, to = spot('topic:zug'), x = to.clientX - from.clientX, y = to.clientY - from.clientY;
      await key((Math.abs(x) > Math.abs(y)) !== (step % 5 === 4) ? x > 0 ? 'ArrowRight' : 'ArrowLeft' : y > 0 ? 'ArrowDown' : 'ArrowUp');
    }
    expect(zug()).toBe(true);
    await key('Enter'); expect(lit()).toEqual(['task:c', 'task:d', 'topic:zug']);
  });

  it('pulls a point aside without choosing it and puts it back', async () => {
    await render();
    const at = spot('task:e'), before = host.querySelector('.atlas-field')!.getAttribute('transform');
    await pointer('pointerdown', at); await pointer('pointermove', { clientX: at.clientX + 40, clientY: at.clientY + 10 }); await pointer('pointerup', { clientX: at.clientX + 40, clientY: at.clientY + 10 });
    expect(spot('task:e').clientX).toBeCloseTo(at.clientX + 40, 0); expect(host.querySelector('.atlas-field')!.getAttribute('transform')).toBe(before);
    expect(host.querySelector('.atlas-detail')).toBeNull();
    await press(host.querySelector('.atlas-zoom button:last-child')); expect(spot('task:e').clientX).toBeCloseTo(at.clientX, 0);
  });

  it('keeps names, colours and members of the topics while a filter hides cards', async () => {
    const shown = { ...data, nodes: data.nodes.map(item => item.source === 'd' ? { ...item, date: '2025-01-01T00:00:00Z' } : item) };
    await render('de', shown);
    const field = all('.atlas-choice').find(item => item.textContent?.startsWith('Zeitraum'))!.querySelector('select')!;
    await act(async () => { field.value = '30'; field.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(points()).not.toContain('task:d'); expect(points()).toContain('topic:zug');
    expect(lines()).toMatchObject({ 'topic slot-1': 2, 'topic slot-2': 1 });
  });

  it('goes on from where it is when the team changes something', async () => {
    await render(); await key('+');
    const view = () => host.querySelector('.atlas-field')!.getAttribute('transform'), before = view(), place = (id: string) => all('[role="option"]').find(item => item.id.endsWith(id))!.style.transform, places = ['task:a', 'topic:zug', 'person:mira'].map(place);
    await render('de', { ...data, nodes: data.nodes.map(item => ({ ...item, title: item.title + '!', date: new Date().toISOString() })) });
    expect(['task:a', 'topic:zug', 'person:mira'].map(place)).toEqual(places); expect(view()).toBe(before);
    await render('de', { ...data, nodes: [...data.nodes, node('task', 'f', 'Waggon reinigen', { area: 'Zug', column: 'todo' })] });
    expect(points()).toContain('task:f'); expect(view()).toBe(before);
  });

  it('marks similar words as a dashed hint only when someone switches them on', async () => {
    await render(); expect(lines().alike).toBeUndefined();
    await press(all('.atlas-side .setting-switch').at(-1)); expect(lines().alike).toBeGreaterThan(0);
  });

  it.each([['en', 'Connected by', 'Members'], ['fr', 'Reliées par', 'Membres'], ['zh-CN', '关联依据', '成员'], ['ru', 'Связаны через', 'Участники']] as const)('is written in %s', async (language, title, members) => {
    await render(language);
    expect(host.querySelector('.atlas-controls h3')?.textContent).toBe(title);
    expect(all('.atlas-kinds label').map(item => item.textContent)).toContain(members + '2');
    expect(host.textContent).not.toMatch(/Verbunden|Mitglied|\{n\}/);
  });
});
