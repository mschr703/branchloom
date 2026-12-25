import { describe, expect, it } from 'vitest';
import { atlasWords, filterAtlas, emptyAtlasFilter, type AtlasData, type AtlasNode } from '../../src/renderer/knowledge-atlas';
import { fitNet, layoutNet, netHubs, netLinks, netNames, netPart, pullNet, usualHubs, type NetHubKind } from '../../src/renderer/knowledge-net';

const date = '2026-12-01T00:00:00Z';
const node = (kind: AtlasNode['kind'], source: string, title: string, fields: Partial<AtlasNode> = {}): AtlasNode => ({ id: `${kind}:${source}`, kind, source, title, text: '', date, labels: [], ...fields });
const kitchen: AtlasData = {
  columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }, { id: 'empty', name: 'Empty' }],
  nodes: [node('task', 'a', 'Theke bestellt Suppe', { labels: ['Service', 'Küche'], column: 'todo' }), node('task', 'b', 'Suppe an der Theke', { labels: ['service'], column: 'done' }), node('task', 'c', 'Waggon ankoppeln', { area: 'Zug', labels: ['Küche'], column: 'todo' }),
    node('task', 'd', 'Musik', { labels: ['Ton'], column: 'todo' }), node('run', 'r', 'Theke bestellt Suppe', { parent: 'task:a', agent: { id: 'm', name: 'Mira' }, state: 'exited' })],
  links: [{ from: 'task:a', to: 'run:r', kind: 'run' }, { from: 'task:a', to: 'task:c', kind: 'waits' }],
  people: [{ id: 'person:m', name: 'Mira', assigned: ['task:a', 'task:d'], worked: ['task:a', 'task:gone'] }, { id: 'person:x', name: 'Xaver', assigned: ['task:gone'], worked: [] }],
};
const words = atlasWords(kitchen.nodes);
const hubs = (...kinds: NetHubKind[]) => netHubs(kitchen, words, new Set(kinds), 'medium');

describe('what connects the cards', () => {
  it('takes every label and area that at least two cards share and none that only one has', () => {
    expect(hubs('topic').map(({ id, title, direct, members }) => [id, title, direct, members])).toEqual([
      ['topic:küche', 'Küche', ['task:a', 'task:c'], ['task:a', 'run:r', 'task:c']], ['topic:service', 'Service', ['task:a', 'task:b'], ['task:a', 'run:r', 'task:b']], ['rest', '', ['task:d'], ['task:d']]]);
  });
  it('connects members with their cards once, whether they are responsible or ran an agent', () => {
    expect(hubs('person').filter(hub => hub.kind === 'person').map(({ title, direct }) => [title, direct])).toEqual([['Mira', ['task:a', 'task:d']]]);
  });
  it('connects a shared word only with texts that contain it', () => {
    const shared = hubs('words').filter(hub => hub.kind === 'words');
    expect(shared.length).toBeGreaterThan(0);
    for (const { title, direct } of shared) for (const id of direct) expect(kitchen.nodes.find(item => item.id === id)!.title).toContain(title);
  });
  it('uses columns by itself only where labels say too little', () => {
    expect([...usualHubs(kitchen)]).toEqual(['topic', 'person']);
    expect([...usualHubs({ ...kitchen, nodes: kitchen.nodes.map(item => ({ ...item, labels: [], area: undefined })) })]).toEqual(['topic', 'person', 'column']);
    expect(hubs('column').map(({ title, direct }) => [title, direct.length])).toEqual([['To do', 3], ['Done', 1]]);
  });
  it('draws nothing but stored relations until someone asks for hints', () => {
    const lines = netLinks(kitchen, hubs('topic', 'person'), []).map(({ from, to, kind }) => `${kind} ${from} ${to}`);
    expect(lines).toEqual(['topic topic:küche task:a', 'topic topic:küche task:c', 'topic topic:service task:a', 'topic topic:service task:b', 'person person:m task:a', 'person person:m task:d', 'run task:a run:r', 'waits task:a task:c']);
    expect(netLinks(kitchen, [], [{ from: 'task:a', to: 'task:b', score: 1, words: ['Theke'] }]).at(-1)?.kind).toBe('alike');
  });
});

function large(cards: number, runs: number): AtlasData {
  return { columns: [], links: Array.from({ length: runs }, (_, index) => ({ from: `task:c${index * 7 % cards}`, to: `run:r${index}`, kind: 'run' as const })),
    nodes: [...Array.from({ length: cards }, (_, index) => node('task', 'c' + index, 'Karte ' + index, { labels: ['L' + index % 9, ...index % 4 ? [] : ['L' + index % 5]] })),
      ...Array.from({ length: runs }, (_, index) => node('run', 'r' + index, 'Karte', { parent: `task:c${index * 7 % cards}` }))] };
}
const net = (data: AtlasData) => { const all = netHubs(data, atlasWords(data.nodes), new Set(['topic', 'person']), 'medium'), links = netLinks(data, all, []); return { all, links, layout: layoutNet(data, all, links) }; };

describe('places', () => {
  const data = large(90, 160), { all, links, layout } = net(data);
  const far = (a: string, b: string) => Math.hypot(layout.places.get(a)!.x - layout.places.get(b)!.x, layout.places.get(a)!.y - layout.places.get(b)!.y);
  it('gives every point its own place, always the same one', () => {
    expect(layout.places.size).toBe(90 + 160 + 9);
    const places = [...layout.places.values()];
    for (let a = 0; a < places.length; a++) for (let b = a + 1; b < places.length; b++) expect(Math.hypot(places[a]!.x - places[b]!.x, places[a]!.y - places[b]!.y)).toBeGreaterThan(places[a]!.r + places[b]!.r);
    expect(layoutNet(data, all, links)).toEqual(layout);
  });
  it('keeps what is connected closer together than what is not', () => {
    const mean = (pairs: Array<[string, string]>) => pairs.reduce((sum, [a, b]) => sum + far(a, b), 0) / pairs.length;
    const own = all.flatMap(hub => hub.direct.map((id): [string, string] => [hub.id, id])), foreign = all.flatMap(hub => data.nodes.filter(item => item.kind === 'task' && !hub.direct.includes(item.id)).map((item): [string, string] => [hub.id, item.id]));
    expect(mean(own) * 1.8).toBeLessThan(mean(foreign));
    for (const item of data.nodes) if (item.kind === 'run') expect(far(item.id, item.parent!)).toBeLessThan(60);
  });
  it('stays small points on thin lines, not discs', () => { for (const { r } of layout.places.values()) expect(r).toBeLessThanOrEqual(12.5); });
  it('moves little when a filter hides something', () => {
    const fewer = filterAtlas(data, { ...emptyAtlasFilter, kinds: ['task'] }, 0), next = layoutNet(fewer, all, netLinks(fewer, all, []), { before: layout });
    const moved = fewer.nodes.map(item => Math.hypot(next.places.get(item.id)!.x - layout.places.get(item.id)!.x, next.places.get(item.id)!.y - layout.places.get(item.id)!.y));
    expect(moved.reduce((sum, value) => sum + value, 0) / moved.length).toBeLessThan(layout.width / 25);
  });
  it('goes on from where it is when a card arrives', () => {
    const more = { ...data, nodes: [...data.nodes, node('task', 'new', 'Neue Karte', { labels: ['L3'] })] }, hubs = netHubs(more, atlasWords(more.nodes), new Set(['topic', 'person']), 'medium');
    const next = layoutNet(more, hubs, netLinks(more, hubs, []), { before: layout }), moved = [...layout.places].map(([id, place]) => Math.hypot(next.places.get(id)!.x - place.x, next.places.get(id)!.y - place.y)).sort((a, b) => a - b);
    expect(next.places.has('task:new')).toBe(true); expect(moved[moved.length >> 1]).toBeLessThan(layout.width / 100);
  });
  it('fits into wide and narrow windows', () => {
    for (const room of [{ width: 900, height: 660 }, { width: 385, height: 480 }]) {
      const view = fitNet(layout, room);
      for (const place of layout.places.values()) { const x = place.x * view.zoom + view.x, y = place.y * view.zoom + view.y; expect(x > 0 && x < room.width && y > 0 && y < room.height).toBe(true); }
    }
    expect(netPart(layout, [])).toBeNull();
  });
  it('takes the runs of a card along when someone pulls it, and moves the rest only a little', () => {
    const card = data.nodes.find(item => item.kind === 'run')!.parent!, runs = data.nodes.filter(item => item.parent === card), hub = all.find(item => item.direct.includes(card))!;
    const next = pullNet(layout.places, links, card, { x: 100, y: 0 }), by = (id: string) => next.get(id)!.x - layout.places.get(id)!.x;
    expect([by(card), ...runs.map(run => by(run.id))]).toEqual([card, ...runs].map(() => expect.closeTo(100)));
    expect(by(hub.id)).toBeCloseTo(30);
    expect(by(data.nodes.find(item => item.kind === 'task' && item.id !== card)!.id)).toBe(0);
  });
  it('always names what connects, and cards only where there is room', () => {
    const names = (zoom: number, chosen: string | null = null) => netNames(data, all, layout, zoom, chosen, null, true);
    expect(names(1).filter(name => name.hub)).toHaveLength(9);
    expect(names(.4).filter(name => !name.hub)).toEqual([]);
    expect(names(3).length).toBeGreaterThan(names(1).length);
    expect(names(.4, 'task:c89').some(name => name.id === 'task:c89')).toBe(true);
  });
});

it('copes with nothing and with single cards', () => {
  const none = net({ nodes: [], links: [], columns: [] }); expect(none.layout.places.size).toBe(0); expect(fitNet(none.layout, { width: 700, height: 500 }).zoom).toBeGreaterThan(0);
  expect(net({ nodes: [node('task', 'a', 'A')], links: [], columns: [] }).layout.places.size).toBe(1);
});
it('stays quick with a large project', () => {
  const data = large(600, 1_500), start = performance.now();
  const { layout } = net(data);
  expect(layout.places.size).toBe(2_109); expect(performance.now() - start).toBeLessThan(3_000);
});
