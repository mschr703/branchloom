import { atlasGroups, atlasZoom, settler, shorten, type AtlasAlike, type AtlasData, type AtlasDetail, type AtlasGroup, type AtlasLinkKind, type AtlasPlace, type AtlasView, type AtlasWordIndex } from './knowledge-atlas';
import { labelKey } from '../shared/project-labels';

/** What several cards have in common. Each kind stands for something that is stored on the card itself. */
export type NetHubKind = 'topic' | 'words' | 'column' | 'person';
export const netHubKinds = ['topic', 'words', 'column', 'person'] as const;
export interface NetHub extends AtlasGroup {
  kind: NetHubKind | 'rest';
  /** The cards and notes that name it themselves. `members` adds their runs. */
  direct: string[];
}
export type NetLinkKind = AtlasLinkKind | NetHubKind | 'alike';
export interface NetLink { from: string; to: string; kind: NetLinkKind }

/** Areas, labels, columns, members and words that at least two sources share. One that only a single card has connects nothing. */
export function netHubs(data: AtlasData, words: AtlasWordIndex, kinds: ReadonlySet<NetHubKind>, detail: AtlasDetail): NetHub[] {
  const byId = new Map(data.nodes.map(node => [node.id, node])), below = new Map<string, string[]>();
  for (const node of data.nodes) if (node.parent && byId.has(node.parent)) below.set(node.parent, [...below.get(node.parent) ?? [], node.id]);
  const withRuns = (ids: readonly string[]): string[] => ids.flatMap(id => [id, ...withRuns(below.get(id) ?? [])]);
  const tops = data.nodes.filter(node => !node.parent || !byId.has(node.parent)), linked = new Set<string>();
  const hub = (kind: NetHubKind, id: string, title: string, direct: string[]): NetHub => { for (const item of direct) linked.add(item); return { id, title, kind, direct, members: withRuns(direct) }; };
  const bySize = (a: NetHub, b: NetHub) => b.direct.length - a.direct.length || a.title.localeCompare(b.title);
  const hubs: NetHub[] = [];

  if (kinds.has('topic')) {
    const topics = new Map<string, { title: string; direct: string[] }>();
    for (const node of tops) for (const [key, title] of new Map([...node.area ? [node.area] : [], ...node.labels].map(title => [labelKey(title), title]))) {
      const topic = topics.get(key) ?? { title, direct: [] };
      topic.direct.push(node.id); topics.set(key, topic);
    }
    hubs.push(...[...topics].filter(([, { direct }]) => direct.length > 1).map(([key, { title, direct }]) => hub('topic', 'topic:' + key, title, direct)).sort(bySize));
  }
  if (kinds.has('words')) {
    const shown = new Set(tops.map(node => node.id));
    for (const { id } of atlasGroups(data, words, 'words', detail)) {
      // A group also takes in texts that are merely close. Only those that contain the word itself are connected with it.
      const key = id.slice('words:'.length), direct = (words.documents.get(key) ?? []).filter(item => shown.has(item) && words.vectors.get(item)?.has(key));
      if (id.startsWith('words:') && direct.length > 1) hubs.push(hub('words', id, words.written.get(key)!, direct));
    }
  }
  if (kinds.has('column')) for (const group of atlasGroups(data, words, 'column', detail)) {
    if (group.id !== 'rest') hubs.push(hub('column', group.id, group.title, group.members.filter(id => byId.get(id)!.column)));
  }
  const alone = tops.filter(node => !linked.has(node.id)).map(node => node.id);
  if (kinds.has('person')) for (const person of data.people ?? []) {
    const direct = [...new Set([...person.assigned, ...person.worked])].filter(id => byId.has(id));
    if (direct.length) hubs.push(hub('person', person.id, person.name, direct));
  }
  return alone.length ? [...hubs, { id: 'rest', title: '', kind: 'rest', direct: alone, members: withRuns(alone) }] : hubs;
}

/** Areas, labels and members come from the project. Columns help out where too few cards carry one. */
export function usualHubs(data: AtlasData): ReadonlySet<NetHubKind> {
  const tasks = data.nodes.filter(node => node.kind === 'task' && !node.archived), counts = new Map<string, number>();
  const topics = tasks.map(node => [...new Set([...node.area ? [node.area] : [], ...node.labels].map(labelKey))]);
  for (const key of topics.flat()) counts.set(key, (counts.get(key) ?? 0) + 1);
  const covered = topics.filter(keys => keys.some(key => counts.get(key)! > 1)).length;
  return new Set<NetHubKind>(['topic', 'person', ...covered * 2 < tasks.length ? ['column' as const] : []]);
}

/** Every line of the net. Nothing is drawn that is not stored, except for the dashed hints that someone switches on. */
export function netLinks(data: AtlasData, hubs: readonly NetHub[], alike: readonly AtlasAlike[]): NetLink[] {
  return [...hubs.flatMap(hub => hub.kind === 'rest' ? [] : hub.direct.map((to): NetLink => ({ from: hub.id, to, kind: hub.kind as NetHubKind }))), ...data.links,
    ...alike.map(({ from, to }): NetLink => ({ from, to, kind: 'alike' }))];
}

// ---------------------------------------------------------------- places

export interface NetLayout {
  places: ReadonlyMap<string, AtlasPlace>; left: number; top: number; width: number; height: number;
  /** How far the net was drawn out to the shape of the window. Going on from here must not let it fall together again. */
  stretch: number;
}

/** Points grow with their connections, but slowly. The net should show lines, not discs. */
const pointSize = (kind: 'run' | 'note' | 'task', degree: number) => kind === 'run' ? 2.6 : (kind === 'note' ? 3.8 : 4.4) + Math.min(3, Math.sqrt(degree) * .7);
const hubSize = (hub: NetHub) => hub.kind === 'person' ? 12 : 6.5 + Math.min(6, Math.sqrt(hub.direct.length) * .9);
const golden = 2.399963229728653, reach = 330;

/** Lines pull, points push each other away. The same data always gives the same net.
 * `before` holds the places of the whole project, so that a filter only closes the gaps and nobody has to search anew. */
export function layoutNet(data: AtlasData, hubs: readonly NetHub[], links: readonly NetLink[], { wide = 1.7, before }: { wide?: number; before?: NetLayout } = {}): NetLayout {
  const byId = new Map(data.nodes.map(node => [node.id, node])), children = new Map<string, string[]>(), degree = new Map<string, number>();
  for (const node of data.nodes) if (node.parent && byId.has(node.parent)) children.set(node.parent, [...children.get(node.parent) ?? [], node.id]);
  for (const { from, to } of links) for (const id of [from, to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const satellites = (id: string): string[] => (children.get(id) ?? []).flatMap(child => [child, ...satellites(child)]);
  const drawn = hubs.filter(hub => hub.kind !== 'rest');

  // Runs belong to exactly one card and travel with it. Only what can have several connections takes part in the balance.
  const points = [...drawn.map(hub => ({ id: hub.id, r: hubSize(hub), hub, runs: [] as string[] })),
    ...data.nodes.filter(node => !node.parent || !byId.has(node.parent)).map(node => ({ id: node.id, r: pointSize(node.kind, degree.get(node.id) ?? 0), hub: undefined, runs: satellites(node.id).sort((a, b) => byId.get(a)!.date.localeCompare(byId.get(b)!.date) || a.localeCompare(b)) }))];
  const rows = (count: number) => { const rows: number[] = []; for (let left = count, row = 0; left > 0; row++) { const room = 7 + row * 3; rows.push(Math.min(left, room)); left -= room; } return rows; };
  const far = (r: number, row: number) => r + 12 + row * 8;
  const index = new Map(points.map((point, position) => [point.id, position])), count = points.length;
  const pulls = links.flatMap(({ from, to, kind }) => { const a = index.get(from), b = index.get(to); return a === undefined || b === undefined || a === b || kind === 'alike' ? [] : [{ a, b, kind }]; });
  const own = new Float64Array(count);
  for (const { a, b } of pulls) { own[a]! += 1; own[b]! += 1; }

  const x = new Float64Array(count), y = new Float64Array(count), vx = new Float64Array(count), vy = new Float64Array(count);
  const mass = Float64Array.from(points, point => point.hub ? 3 + Math.sqrt(point.hub.direct.length) : 1 + Math.min(2, rows(point.runs.length).length * .6));
  const partners: number[][] = points.map(() => []);
  for (const { a, b } of pulls) { partners[a]!.push(b); partners[b]!.push(a); }
  points.forEach((point, position) => {
    const known = before?.places.get(point.id);
    if (known) { x[position] = known.x / before!.stretch; y[position] = known.y; return; }
    // Hubs start apart from each other, everything else beside what it hangs together with.
    const near = partners[position]!.filter(other => other < position), turn = position * golden;
    if (near.length && !point.hub) {
      x[position] = near.reduce((sum, other) => sum + x[other]!, 0) / near.length + Math.cos(turn) * 40; y[position] = near.reduce((sum, other) => sum + y[other]!, 0) / near.length + Math.sin(turn) * 40;
    } else { const away = (point.hub ? 90 : 40) * Math.sqrt(position + .5); x[position] = Math.cos(turn) * away * wide; y[position] = Math.sin(turn) * away; }
  });

  const rounds = before ? 60 : count > 900 ? 90 : count > 350 ? 150 : 260;
  const cells = new Map<number, number[]>();
  for (let round = 0; round < rounds; round++) {
    const heat = (before ? .3 : 1) * (1 - round / rounds) ** 1.4 + .004;
    cells.clear();
    for (let i = 0; i < count; i++) {
      const cell = Math.floor(x[i]! / reach) * 0x100000 + Math.floor(y[i]! / reach), others = cells.get(cell);
      if (others) others.push(i); else cells.set(cell, [i]);
    }
    for (const [cell, here] of cells) for (const [right, down] of [[0, 0], [1, 0], [0, 1], [1, 1], [1, -1]] as const) {
      const there = cells.get(cell + right * 0x100000 + down);
      if (!there) continue;
      for (let m = 0; m < here.length; m++) for (let n = there === here ? m + 1 : 0; n < there.length; n++) {
        const i = here[m]!, j = there[n]!;
        let dx = x[i]! - x[j]!; const dy = y[i]! - y[j]!;
        if (!dx && !dy) dx = .1;
        const apart = dx * dx + dy * dy;
        if (apart > reach * reach) continue;
        const push = 420 * heat / Math.max(60, apart);
        vx[i]! += dx * push * mass[j]!; vy[i]! += dy * push * mass[j]!; vx[j]! -= dx * push * mass[i]!; vy[j]! -= dy * push * mass[i]!;
      }
    }
    for (const { a, b, kind } of pulls) {
      const dx = x[b]! + vx[b]! - x[a]! - vx[a]!, dy = y[b]! + vy[b]! - y[a]! - vy[a]!, long = Math.hypot(dx, dy) || .1;
      // Lines between two cards say more than a shared column, so they are the shorter ones.
      const rest = kind === 'column' ? 62 : kind === 'person' ? 88 : kind === 'topic' || kind === 'words' ? 50 : 40;
      const pull = (long - rest) / long * heat * (kind === 'person' ? .45 : 1) / Math.min(own[a]!, own[b]!), share = own[a]! / (own[a]! + own[b]!);
      vx[b]! -= dx * pull * share; vy[b]! -= dy * pull * share; vx[a]! += dx * pull * (1 - share); vy[a]! += dy * pull * (1 - share);
    }
    for (let i = 0; i < count; i++) {
      // Windows are wider than high, so the net is held together more loosely from side to side.
      // What nothing else holds would drift far away, so it is drawn in more firmly.
      const [across, down] = own[i] ? [.045 / wide, .045 * wide] : [.16, .16];
      vx[i] = (vx[i]! - x[i]! * across * heat) * .6; vy[i] = (vy[i]! - y[i]! * down * heat) * .6;
      x[i]! += vx[i]!; y[i]! += vy[i]!;
    }
  }

  // A large net comes out round. Spread to the shape of the window it has more room for its names.
  const span = (axis: Float64Array) => Math.max(...axis) - Math.min(...axis) || 1;
  const stretch = before?.stretch ?? (count > 2 ? Math.min(1.45, Math.max(1, wide * span(y) / span(x))) : 1);
  for (let i = 0; i < count; i++) x[i]! *= stretch;
  // The most connected points keep their place, the others move aside until nothing overlaps.
  const room = points.map(point => point.runs.length ? far(point.r, rows(point.runs.length).length - 1) + 4 : point.r + 3);
  const settle = settler(Math.max(0, ...room), 5, .3), places = new Map<string, AtlasPlace>();
  for (const position of points.map((_, position) => position).sort((a, b) => own[b]! - own[a]! || a - b)) {
    const point = points[position]!, { x: px, y: py } = settle({ x: x[position]!, y: y[position]! }, room[position]!);
    places.set(point.id, { x: px, y: py, r: point.r });
  }
  for (const point of points) {
    if (!point.runs.length) continue;
    const at = places.get(point.id)!, near = partners[index.get(point.id)!]!.map(other => places.get(points[other]!.id)!);
    // Runs open like a fan on the side where no other line leaves the card.
    const lean = near.reduce((sum, other) => { const long = Math.hypot(other.x - at.x, other.y - at.y) || 1; return { x: sum.x + (other.x - at.x) / long, y: sum.y + (other.y - at.y) / long }; }, { x: 0, y: 0 });
    const away = near.length ? Math.atan2(-lean.y, -lean.x) : -Math.PI / 2;
    let next = 0;
    rows(point.runs.length).forEach((size, row) => {
      for (let place = 0; place < size; place++) {
        const turn = away + (place - (size - 1) / 2) * (row ? 4.6 / (7 + row * 3) : .62), id = point.runs[next++]!;
        places.set(id, { x: at.x + Math.cos(turn) * far(point.r, row), y: at.y + Math.sin(turn) * far(point.r, row), r: pointSize(byId.get(id)!.kind, 0) });
      }
    });
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const place of places.values()) { left = Math.min(left, place.x - place.r); top = Math.min(top, place.y - place.r); right = Math.max(right, place.x + place.r); bottom = Math.max(bottom, place.y + place.r); }
  return places.size ? { places, left, top, width: right - left, height: bottom - top, stretch } : { places, left: 0, top: 0, width: 1, height: 1, stretch: 1 };
}

// ---------------------------------------------------------------- view

/** Points stay points: closer up they grow less than the distances between them, and from afar they do not vanish. */
export const netScale = (zoom: number) => zoom > 1.1 ? Math.sqrt(1.1 / zoom) : zoom < .7 ? Math.sqrt(.7 / zoom) : 1;

export function fitNet({ left, top, width, height }: Pick<NetLayout, 'left' | 'top' | 'width' | 'height'>, room: { width: number; height: number }, most = 1.6): AtlasView {
  // Names stand below their points and reach to both sides.
  const zoom = atlasZoom(Math.min(most, (room.width - Math.min(150, room.width * .2)) / width, (room.height - 84) / height));
  return { zoom, x: room.width / 2 - (left + width / 2) * zoom, y: room.height / 2 - (top + height / 2) * zoom - 6 };
}

/** The part of the net around some of its points. */
export function netPart({ places }: NetLayout, ids: Iterable<string>): Pick<NetLayout, 'left' | 'top' | 'width' | 'height'> | null {
  const found = [...ids].flatMap(id => { const place = places.get(id); return place ? [place] : []; });
  if (!found.length) return null;
  const left = Math.min(...found.map(place => place.x - place.r)), top = Math.min(...found.map(place => place.y - place.r));
  return { left, top, width: Math.max(...found.map(place => place.x + place.r)) - left, height: Math.max(...found.map(place => place.y + place.r)) - top };
}

/** Moves one point by hand. Its runs come along, whatever else hangs on it gives way a little. */
export function pullNet(places: ReadonlyMap<string, AtlasPlace>, links: readonly NetLink[], id: string, by: { x: number; y: number }): Map<string, AtlasPlace> {
  const degree = new Map<string, number>(), next = new Map(places);
  for (const { from, to } of links) for (const end of [from, to]) degree.set(end, (degree.get(end) ?? 0) + 1);
  const move = (target: string, share: number) => { const place = places.get(target); if (place) next.set(target, { ...place, x: place.x + by.x * share, y: place.y + by.y * share }); };
  for (const { from, to } of links) {
    const other = from === id ? to : to === id ? from : null;
    if (!other) continue;
    const share = degree.get(other) === 1 ? 1 : .3;
    move(other, share);
    if (share < 1) for (const link of links) if (link.kind === 'run' && link.from === other) move(link.to, share);
  }
  move(id, 1);
  return next;
}

export interface NetName { id: string; text: string; hub: boolean }

/** Hubs always keep their names. Those of the best connected cards follow, as long as they cover neither another name nor a point. */
export function netNames(data: AtlasData, hubs: readonly NetHub[], { places }: Pick<NetLayout, 'places'>, zoom: number, chosen: string | null, lit: ReadonlySet<string> | null, all: boolean): NetName[] {
  const scale = netScale(zoom), box = (place: AtlasPlace, text: string, hub: boolean) => {
    const half = [...text].reduce((sum, letter) => sum + (/\p{Script=Han}/u.test(letter) ? 13 : hub ? 7.2 : 6.4), 0) / 2 + 4, y = place.y * zoom + place.r * scale * zoom;
    return { left: place.x * zoom - half, right: place.x * zoom + half, top: y + 2, bottom: y + 19 };
  };
  type Box = ReturnType<typeof box>;
  const cells = new Map<number, Box[]>(), size = 48;
  const each = (area: Box, visit: (cell: number) => boolean) => { for (let column = Math.floor(area.left / size); column <= Math.floor(area.right / size); column++) for (let row = Math.floor(area.top / size); row <= Math.floor(area.bottom / size); row++) if (visit(column * 0x100000 + row)) return true; return false; };
  const take = (area: Box) => each(area, cell => { const own = cells.get(cell); if (own) own.push(area); else cells.set(cell, [area]); return false; });
  const covered = (area: Box) => each(area, cell => cells.get(cell)?.some(other => area.left < other.right && area.right > other.left && area.top < other.bottom && area.bottom > other.top) === true);

  // A name may touch the small points of runs, but never a card or a hub.
  const point = (id: string) => { const place = places.get(id); if (!place) return; const r = place.r * scale * zoom - 1; take({ left: place.x * zoom - r, right: place.x * zoom + r, top: place.y * zoom - r, bottom: place.y * zoom + r }); };
  const items: Array<NetName & { rank: number }> = [];
  const add = (id: string, title: string, hub: boolean, rank: number) => {
    const own = id === chosen, near = lit?.has(id) === true;
    if (!places.has(id) || !(own || hub || (rank >= 0 && (near || (all && !lit && (zoom > .62 || data.nodes.length < 30)))))) return;
    items.push({ id, text: shorten(title, hub ? 30 : 26), hub, rank: rank + (own ? 100_000 : near ? 10_000 : 0) });
  };
  for (const hub of hubs) if (hub.kind !== 'rest') { point(hub.id); add(hub.id, hub.title, true, hub.direct.length); }
  for (const node of data.nodes) add(node.id, node.kind === 'run' && node.agent?.name ? node.agent.name : node.title, false, node.kind === 'run' ? -1 : places.get(node.id)?.r ?? 0);
  const place = (wanted: typeof items) => wanted.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id)).flatMap(({ id, text, hub }) => {
    const area = box(places.get(id)!, text, hub);
    if (id !== chosen && covered(area)) return [];
    take(area);
    return [{ id, text, hub }];
  });
  const first = place(items.filter(item => item.hub || item.id === chosen));
  for (const node of data.nodes) if (node.kind !== 'run' && (!lit || lit.has(node.id))) point(node.id);
  return [...first, ...place(items.filter(item => !item.hub && item.id !== chosen))];
}
