import { describe, expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { atlasAlike, atlasAround, atlasGroups, atlasLabels, atlasNeighbour, atlasWords, emptyAtlasFilter, filterAtlas, fitAtlas, layoutAtlas, projectAtlas, teamAtlas, usualGrouping, zoomAtlas } from '../../src/renderer/knowledge-atlas';
import type { Card, MemoryNote, ProjectSnapshot, Session } from '../../src/shared/types';

const date = '2026-12-01T00:00:00Z', now = Date.parse('2026-12-24T00:00:00Z');
const card = (id: string, title: string, fields: Partial<Card> = {}): Card => ({ id, title, projectId: 'shop', columnId: 'todo', description: '', priority: 'none', labels: [],
  position: 0, wireframeRequired: false, createdAt: date, updatedAt: date, archivedAt: null, assigneeMemberId: null, ...fields });
const run = (id: string, cardId: string, fields: Partial<Session> = {}) => ({ id, projectId: 'shop', cardId, agentId: 'codex', state: 'exited', startedAt: date, endedAt: '2026-12-01T01:00:00Z', output: '', ...fields }) as Session;
const note = (id: string, title: string, body = '', tags: string[] = []): MemoryNote => ({ id, projectId: 'shop', title, body, tags, createdAt: date, updatedAt: date, links: [] }) as unknown as MemoryNote;
function project(fields: Partial<ProjectSnapshot>): ProjectSnapshot {
  return { project: { id: 'shop', name: 'Shop', path: 'sample', createdAt: date }, projectLabels: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }],
    columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }], notes: [], sessions: [], workflows: [], ...fields } as unknown as ProjectSnapshot;
}
const kitchen = project({
  cards: [card('a', 'Theke bestellt Suppe', { labels: ['Service'], description: 'Die Bestellung landet an der Theke.' }), card('b', 'Bestellung an der Theke zahlen', { labels: ['service'], columnId: 'done' }),
    card('c', 'Waggon ankoppeln', { planningArea: 'Zug' }), card('d', 'Waggon lackieren', { planningArea: 'Zug', archivedAt: date }), card('e', 'Musik'), card('x', 'Foreign', { projectId: 'other' })],
  sessions: [run('r1', 'a', { output: 'Read menu.ts\nChanged menu.ts\n' }), run('r2', 'a', { state: 'failed', startedAt: '2026-12-22T00:00:00Z', endedAt: '2026-12-22T01:00:00Z' }), run('r3', 'gone')],
  notes: [note('n1', 'Theke', 'Mehr in [[Waggon]].'), note('n2', 'Waggon'), note('n3', 'Lauf', 'Text', ['session', 'x'])],
  cardWaits: {
    b: [{ cardId: 'a', title: 'A', source: 'manual', state: 'open', revision: 1 }, { cardId: 'gone', title: 'G', source: 'manual', state: 'open', revision: 1 }],
    c: [{ cardId: 'a', title: 'A', source: 'split', state: 'open', revision: 1, holdOnly: true }],
  },
});

describe('sources of the project', () => {
  it('uses only saved cards, runs, notes and relations', () => {
    const data = projectAtlas(kitchen);
    expect(data.nodes.map(node => node.id)).toEqual(['task:a', 'task:b', 'task:c', 'task:d', 'task:e', 'run:r1', 'run:r2', 'note:n1', 'note:n2', 'note:n3']);
    expect(data.links).toEqual([{ from: 'task:a', to: 'run:r1', kind: 'run' }, { from: 'task:a', to: 'run:r2', kind: 'run' }, { from: 'note:n1', to: 'note:n2', kind: 'note' }, { from: 'task:a', to: 'task:b', kind: 'waits' }]);
    expect(data.nodes.find(node => node.id === 'run:r1')).toMatchObject({ title: 'Theke bestellt Suppe', text: 'Read menu.ts\nChanged menu.ts', agent: { name: 'Codex', kind: 'codex' }, state: 'exited' });
  });

  it('shows what the team shares and nothing about private notes or the text of runs', () => {
    const board = { columns: [{ id: 'todo', name: 'To do' }], truncated: true,
      cards: [{ id: 'a', title: 'A', columnId: 'todo', planningArea: 'Zug', labels: ['Service'], nextStep: 'Ask', coordination: { id: 'g' }, memberRun: { runId: 'r2', actorId: 'mira', actorName: 'Mira', state: 'running', updatedAt: date } },
        { id: 'b', title: 'B', columnId: 'todo', planningArea: null, coordination: { id: 'g' } }],
      recentMemberRuns: [{ runId: 'r1', cardId: 'a', actorId: 'jon', actorName: 'Jon', state: 'failed', updatedAt: date }, { runId: 'r9', cardId: 'closed', actorId: 'jon', actorName: 'Jon', state: 'finished', updatedAt: date }] } as unknown as CollaborativeTeamBoard;
    const data = teamAtlas(board);
    expect(data.partial).toBe(true);
    expect(data.nodes.map(({ id, state, text }) => [id, state, text])).toEqual([['task:a', undefined, 'Ask'], ['task:b', undefined, ''], ['run:r1', 'failed', ''], ['run:r2', 'running', '']]);
    expect(data.links.map(link => [link.from, link.to, link.kind])).toEqual([['task:a', 'task:b', 'agreed'], ['task:a', 'run:r1', 'run'], ['task:a', 'run:r2', 'run']]);
  });

  it('names who is responsible or ran an agent, what waits and what came out of a review', () => {
    const card = (id: string, fields: object) => ({ id, title: id, columnId: 'todo', planningArea: null, nextStep: null, memberRun: null, assigneeMemberId: null, ...fields });
    const board = { columns: [{ id: 'todo', name: 'To do' }], truncated: false, recentMemberRuns: [], cards: [
      card('a', { assigneeMemberId: 'lena', lastMemberRun: { runId: 'r1', actorId: 'jon', actorName: 'Jon', state: 'succeeded', updatedAt: date } }),
      card('b', { assigneeMemberId: 'gone', runGate: { dependencies: [{ prerequisiteCardId: 'a' }, { prerequisiteCardId: 'closed' }] } }),
      card('c', { reviewSource: { cardId: 'a' } }), card('d', { reviewSource: { cardId: 'closed' } })] } as unknown as CollaborativeTeamBoard;
    const data = teamAtlas(board, [{ id: 'lena', displayName: 'Lena' }, { id: 'mira', displayName: 'Mira' }]);
    expect(data.people).toEqual([{ id: 'person:lena', name: 'Lena', assigned: ['task:a'], worked: [] }, { id: 'person:jon', name: 'Jon', assigned: [], worked: ['task:a'] }]);
    expect(data.links).toEqual([{ from: 'task:a', to: 'run:r1', kind: 'run' }, { from: 'task:a', to: 'task:b', kind: 'waits' }, { from: 'task:a', to: 'task:c', kind: 'followup' }]);
    expect(teamAtlas(board).people?.map(person => person.name)).toEqual(['Jon']);
  });
});

describe('filter', () => {
  const data = projectAtlas(kitchen);
  const shown = (fields: Partial<typeof emptyAtlasFilter>) => filterAtlas(data, { ...emptyAtlasFilter, ...fields }, now).nodes.map(node => node.source);
  it('leaves the archive out until someone asks for it', () => {
    expect(shown({})).toEqual(['a', 'b', 'c', 'e', 'r1', 'r2', 'n1', 'n2', 'n3']);
    expect(shown({ archived: true })).toContain('d');
  });
  it('keeps the card of a run that matches', () => {
    expect(shown({ kinds: ['run'] })).toEqual(['a', 'r1', 'r2']);
    expect(shown({ state: 'failed' })).toEqual(['a', 'r2']);
    expect(shown({ days: 7 })).toEqual(['a', 'r2']);
  });
  it('drops relations whose other end is hidden', () => expect(filterAtlas(data, { ...emptyAtlasFilter, kinds: ['task'] }, now).links.map(link => link.kind)).toEqual(['waits']));
});

describe('groups', () => {
  const data = filterAtlas(projectAtlas(kitchen), { ...emptyAtlasFilter, archived: true }, now), words = atlasWords(data.nodes);
  it('groups by area or label, puts runs beside their card and leaves the rest without a name', () => {
    expect(atlasGroups(data, words, 'topic', 'medium').map(({ id, title, members }) => [id, title, members])).toEqual([
      ['topic:service', 'Service', ['task:a', 'task:b', 'run:r1', 'run:r2']], ['topic:zug', 'Zug', ['task:c', 'task:d']], ['rest', '', ['task:e', 'note:n1', 'note:n2', 'note:n3']]]);
  });
  it('groups by words that several texts share and names them as written', () => {
    const groups = atlasGroups(data, words, 'words', 'fine');
    expect(groups.find(group => group.members.includes('task:c'))).toMatchObject({ title: 'Waggon', members: expect.arrayContaining(['task:d', 'note:n2']) });
    expect(groups.find(group => group.members.includes('task:a'))!.members).toEqual(expect.arrayContaining(['task:b', 'run:r1']));
    expect(groups.at(-1)).toMatchObject({ id: 'rest', members: ['task:e', 'note:n3'] });
  });
  it('keeps the order of the board for columns', () => expect(atlasGroups(data, words, 'column', 'medium').map(group => group.title)).toEqual(['To do', 'Done', '']));
  it('names the words behind a similarity', () => {
    const alike = atlasAlike(words);
    expect(alike.find(pair => pair.from === 'task:a' && pair.to === 'task:b')?.words).toEqual(expect.arrayContaining(['Theke']));
    expect(alike.some(pair => pair.from.startsWith('run:') || pair.to === 'task:e')).toBe(false);
  });
  it('starts with topics, then words, then columns', () => {
    expect(usualGrouping(data, words)).toBe('topic');
    const plain = projectAtlas(project({ cards: [card('a', 'Theke'), card('b', 'Musik')] }));
    expect(usualGrouping(plain, atlasWords(plain.nodes))).toBe('column');
  });
  it('does not take words that every text uses for a subject', () => {
    const same = projectAtlas(project({ cards: Array.from({ length: 12 }, (_, index) => card('c' + index, 'Synthetisch ' + 'abcdefghijkl'[index]!.repeat(5))) }));
    expect(atlasAlike(atlasWords(same.nodes))).toEqual([]);
  });
});

describe('places', () => {
  const many = project({ cards: Array.from({ length: 60 }, (_, index) => card('c' + index, 'Karte ' + index, { labels: ['L' + index % 7] })), sessions: Array.from({ length: 200 }, (_, index) => run('r' + index, 'c' + index * index % 60)) });
  const data = projectAtlas(many), words = atlasWords(data.nodes), groups = atlasGroups(data, words, 'topic', 'medium'), layout = layoutAtlas(data, groups, []);
  it('places every source once, without overlap and always at the same spot', () => {
    expect(layout.places.size).toBe(260);
    const places = [...layout.places.values()];
    for (let a = 0; a < places.length; a++) for (let b = a + 1; b < places.length; b++)
      expect(Math.hypot(places[a]!.x - places[b]!.x, places[a]!.y - places[b]!.y)).toBeGreaterThan(places[a]!.r + places[b]!.r);
    for (const region of layout.regions) for (const id of region.group.members) {
      const place = layout.places.get(id)!;
      expect(Math.hypot(place.x - region.x, place.y - region.y)).toBeLessThan(region.r);
    }
    expect(layoutAtlas(data, groups, [])).toEqual(layout);
  });
  it('fits into the room and keeps the point under the pointer while zooming', () => {
    const view = fitAtlas(layout, { width: 700, height: 500 });
    expect(layout.width * view.zoom).toBeLessThanOrEqual(700); expect(layout.height * view.zoom).toBeLessThanOrEqual(500);
    const at = { x: 200, y: 90 }, next = zoomAtlas(view, 1.5, at);
    expect((at.x - next.x) / next.zoom).toBeCloseTo((at.x - view.x) / view.zoom);
    expect(zoomAtlas(view, 1e9, at).zoom).toBe(5);
  });
  it('shows more names the closer it is and always the chosen one', () => {
    const far = atlasLabels(data.nodes, layout, .4, 'task:c59', new Set(), true), near = atlasLabels(data.nodes, layout, 3, null, new Set(), true);
    expect(near.length).toBeGreaterThan(far.length);
    expect(far.map(label => label.id)).toContain('task:c59');
    expect(near.some(label => label.id.startsWith('run:'))).toBe(false);
  });
  it('moves to the next point in the direction of the arrow', () => {
    const places = new Map([['a', { x: 0, y: 0, r: 5 }], ['b', { x: 40, y: 5, r: 5 }], ['c', { x: 20, y: 60, r: 5 }]]);
    expect(atlasNeighbour(places, 'a', [1, 0])).toBe('b');
    expect(atlasNeighbour(places, 'a', [0, 1])).toBe('c');
    expect(atlasNeighbour(places, 'a', [-1, 0])).toBeNull();
    expect(atlasNeighbour(places, null, [1, 0])).toBe('a');
  });
  it('explores only what hangs together with one source', () => {
    const small = projectAtlas(kitchen);
    expect(atlasAround(small, 'note:n1', []).nodes.map(node => node.source)).toEqual(['n1', 'n2']);
    expect(atlasAround(small, 'task:b', [{ from: 'task:b', to: 'task:c', score: .5, words: [] }]).nodes.map(node => node.source)).toEqual(['a', 'b', 'c', 'r1', 'r2']);
  });
});

it('stays quick when all cards stand in one column', () => {
  const data = projectAtlas(project({ cards: Array.from({ length: 400 }, (_, index) => card('c' + index, 'Karte ' + index)) }));
  const groups = atlasGroups(data, atlasWords(data.nodes), 'column', 'medium');
  const related = Array.from({ length: 399 }, (_, index) => ({ from: 'task:c' + (index + 1), to: 'task:c' + (index >> 1), score: 1, words: [] }));
  for (const alike of [[], related]) {
    const start = performance.now(), places = [...layoutAtlas(data, groups, alike).places.values()];
    expect(performance.now() - start).toBeLessThan(1_500);
    expect(places).toHaveLength(400);
    expect(places.some((place, index) => places.slice(0, index).some(other => Math.hypot(place.x - other.x, place.y - other.y) < 2 * 13 + 9 - 1e-6))).toBe(false);
  }
});

it('stays quick with a large project', () => {
  const words = ['Theke', 'Suppe', 'Zug', 'Wagen', 'Kasse', 'Musik', 'Kunde', 'Lager', 'Karte', 'Licht', 'Tisch', 'Boden', 'Farbe', 'Signal', 'Gleis', 'Küche'];
  const data = projectAtlas(project({ cards: Array.from({ length: 600 }, (_, index) => card('c' + index, `${words[index % 16]} ${words[index * 7 % 13]}`, { description: `${words[index * 3 % 16]} ${words[index * 5 % 16]}` })),
    sessions: Array.from({ length: 1_500 }, (_, index) => run('r' + index, 'c' + index % 600)) }));
  const start = performance.now(), index = atlasWords(data.nodes), alike = atlasAlike(index);
  layoutAtlas(data, atlasGroups(data, index, 'words', 'medium'), alike);
  expect(performance.now() - start).toBeLessThan(3_000);
});
