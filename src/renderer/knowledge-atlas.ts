import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { labelKey } from '../shared/project-labels';
import type { AgentPreset, ProjectSnapshot } from '../shared/types';
import { observedSessionSteps, sourceSessionIdFromNote } from './activity-transcript';
import { noteEdges } from './memory-graph';

export type AtlasKind = 'task' | 'run' | 'note';
export type AtlasState = 'running' | 'exited' | 'failed' | 'stopped';

/** One saved source. Every text comes from the project, nothing is summed up by a model. */
export interface AtlasNode {
  id: string;
  kind: AtlasKind;
  /** The ID of the card, run or note behind it. */
  source: string;
  title: string;
  text: string;
  date: string;
  /** The card of a run, or the run a note was copied from. */
  parent?: string;
  column?: string;
  area?: string;
  labels: string[];
  agent?: { id: string; name: string; kind?: AgentPreset['kind'] };
  state?: AtlasState;
  ended?: string | null;
  archived?: true;
}

/** Only saved relations. Similar words never create one. */
export type AtlasLinkKind = 'run' | 'source' | 'note' | 'waits' | 'agreed' | 'followup';
export interface AtlasLink { from: string; to: string; kind: AtlasLinkKind }
/** A member of the team with the cards they are responsible for or ran an agent on. */
export interface AtlasPerson { id: string; name: string; assigned: string[]; worked: string[] }
export interface AtlasData { nodes: AtlasNode[]; links: AtlasLink[]; columns: Array<{ id: string; name: string }>; people?: AtlasPerson[]; partial?: true }

export function projectAtlas(snapshot: ProjectSnapshot): AtlasData {
  const projectId = snapshot.project.id;
  const agents = new Map(snapshot.agents.map(agent => [agent.id, agent]));
  const nodes = new Map<string, AtlasNode>();
  const links: AtlasLink[] = [];
  for (const card of snapshot.cards) {
    if (card.projectId !== projectId) continue;
    nodes.set('task:' + card.id, { id: 'task:' + card.id, kind: 'task', source: card.id, title: card.title, text: card.description.trim(), date: card.updatedAt,
      column: card.columnId, area: card.planningArea?.trim() || undefined, labels: card.labels ?? [], ...(card.archivedAt && { archived: true }) });
  }
  for (const run of snapshot.sessions) {
    const parent = 'task:' + run.cardId, card = nodes.get(parent);
    if (run.projectId !== projectId || !card) continue;
    const agent = agents.get(run.agentId);
    const id = 'run:' + run.id;
    nodes.set(id, { id, kind: 'run', source: run.id, title: card.title, text: observedSessionSteps(run.output, 3).join('\n'), date: run.endedAt ?? run.startedAt,
      parent, labels: [], agent: { id: run.agentId, name: agent?.name ?? '', kind: agent?.kind }, state: run.state, ended: run.endedAt, ...(card.archived && { archived: true }) });
    links.push({ from: parent, to: id, kind: 'run' });
  }
  const notes = snapshot.notes.filter(note => note.projectId === projectId);
  for (const note of notes) {
    const run = sourceSessionIdFromNote(note), parent = run && nodes.has('run:' + run) ? 'run:' + run : undefined;
    const id = 'note:' + note.id;
    nodes.set(id, { id, kind: 'note', source: note.id, title: note.title, text: note.body.trim(), date: note.updatedAt, parent, labels: note.tags });
    if (parent) links.push({ from: parent, to: id, kind: 'source' });
  }
  for (const edge of noteEdges(notes)) links.push({ from: 'note:' + edge.from, to: 'note:' + edge.to, kind: 'note' });
  for (const [cardId, waits] of Object.entries(snapshot.cardWaits ?? {})) for (const wait of waits) {
    if (!wait.holdOnly && nodes.has('task:' + cardId) && nodes.has('task:' + wait.cardId)) links.push({ from: 'task:' + wait.cardId, to: 'task:' + cardId, kind: 'waits' });
  }
  return { nodes: [...nodes.values()], links, columns: snapshot.columns.map(({ id, name }) => ({ id, name })) };
}

/** What the team already shares about its open cards. Private notes and the text of runs stay on their devices.
 * `roster` names the members. Without it only those are known whose runs the board names. */
export function teamAtlas(board: CollaborativeTeamBoard, roster: ReadonlyArray<{ id: string; displayName: string }> = []): AtlasData {
  const nodes = new Map<string, AtlasNode>();
  const links: AtlasLink[] = [];
  const last = new Map<string, string>();
  const runs: Array<Omit<CollaborativeTeamBoard['recentMemberRuns'][number], 'state' | 'exitCode'> & { state: AtlasState }> = [
    ...board.recentMemberRuns.map(run => ({ ...run, state: run.state === 'failed' ? 'failed' as const : 'exited' as const })),
    ...board.cards.flatMap(card => card.lastMemberRun ? [{ ...card.lastMemberRun, cardId: card.id, state: card.lastMemberRun.state === 'failed' ? 'failed' as const : 'exited' as const }] : []),
    ...board.cards.flatMap(card => card.memberRun?.state === 'running' ? [{ ...card.memberRun, cardId: card.id, state: 'running' as const }] : []),
  ];
  for (const run of runs) if ((last.get(run.cardId) ?? '') < run.updatedAt) last.set(run.cardId, run.updatedAt);
  const agreed = new Map<string, string>();
  for (const card of board.cards) {
    const id = 'task:' + card.id;
    nodes.set(id, { id, kind: 'task', source: card.id, title: card.title, text: card.nextStep?.trim() ?? '', date: card.completedAt ?? last.get(card.id) ?? '',
      column: card.columnId, area: card.planningArea?.trim() || undefined, labels: card.labels ?? [] });
    const group = card.coordination?.id;
    if (!group) continue;
    const before = agreed.get(group);
    if (before) links.push({ from: before, to: id, kind: 'agreed' });
    else agreed.set(group, id);
  }
  for (const run of runs) {
    const parent = 'task:' + run.cardId, id = 'run:' + run.runId, card = nodes.get(parent);
    if (!card || nodes.has(id)) continue;
    nodes.set(id, { id, kind: 'run', source: run.runId, title: card.title, text: '', date: run.updatedAt, parent, labels: [],
      agent: { id: run.actorId, name: run.actorName }, state: run.state, ended: run.state === 'running' ? null : run.updatedAt });
    links.push({ from: parent, to: id, kind: 'run' });
  }
  const people = new Map<string, AtlasPerson>(roster.map(({ id, displayName }) => [id, { id: 'person:' + id, name: displayName, assigned: [], worked: [] }]));
  const worked = (actor: { actorId: string; actorName: string } | null | undefined, cardId: string) => {
    if (!actor) return;
    const person = people.get(actor.actorId) ?? { id: 'person:' + actor.actorId, name: actor.actorName, assigned: [], worked: [] };
    if (!person.worked.includes(cardId)) person.worked.push(cardId);
    people.set(actor.actorId, person);
  };
  for (const run of runs) if (nodes.has('task:' + run.cardId)) worked(run, 'task:' + run.cardId);
  for (const card of board.cards) {
    const id = 'task:' + card.id;
    worked(card.memberRun, id);
    for (const { prerequisiteCardId } of card.runGate?.dependencies ?? []) if (nodes.has('task:' + prerequisiteCardId)) links.push({ from: 'task:' + prerequisiteCardId, to: id, kind: 'waits' });
    if (card.reviewSource && card.reviewSource.cardId !== card.id && nodes.has('task:' + card.reviewSource.cardId)) links.push({ from: 'task:' + card.reviewSource.cardId, to: id, kind: 'followup' });
  }
  for (const card of board.cards) if (card.assigneeMemberId) people.get(card.assigneeMemberId)?.assigned.push('task:' + card.id);
  const named = [...people.values()].filter(person => person.assigned.length || person.worked.length);
  return { nodes: [...nodes.values()], links, columns: board.columns.map(({ id, name }) => ({ id, name })), ...(named.length && { people: named }), ...(board.truncated && { partial: true }) };
}

// ---------------------------------------------------------------- filter

export interface AtlasFilter { kinds: readonly AtlasKind[]; days: 0 | 7 | 30 | 90; state: 'all' | AtlasState; archived: boolean }
export const atlasKinds = ['task', 'run', 'note'] as const;
export const emptyAtlasFilter: AtlasFilter = { kinds: atlasKinds, days: 0, state: 'all', archived: false };

/** A card stays as long as one of its runs or notes matches. Without it nobody could tell where they belong. */
export function filterAtlas(data: AtlasData, filter: AtlasFilter, now: number): AtlasData {
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const since = filter.days ? now - filter.days * 86_400_000 : -Infinity;
  const kept = new Set<string>();
  for (const node of data.nodes) {
    if (!filter.kinds.includes(node.kind) || (node.archived && !filter.archived)) continue;
    if (filter.days && !(Date.parse(node.date) >= since)) continue;
    // Only a run has a state, so choosing one asks for runs.
    if (filter.state !== 'all' && node.state !== filter.state) continue;
    for (let current: AtlasNode | undefined = node; current && !kept.has(current.id); current = current.parent ? byId.get(current.parent) : undefined) kept.add(current.id);
  }
  return { ...data, nodes: data.nodes.filter(node => kept.has(node.id)), links: data.links.filter(link => kept.has(link.from) && kept.has(link.to)) };
}

/** Everything that hangs together with one source through saved relations or alike words, up to two steps away. */
export function atlasAround(data: AtlasData, root: string, alike: readonly AtlasAlike[]): AtlasData {
  const near = new Map<string, Set<string>>();
  const join = (a: string, b: string) => { near.set(a, (near.get(a) ?? new Set()).add(b)); near.set(b, (near.get(b) ?? new Set()).add(a)); };
  for (const link of data.links) join(link.from, link.to);
  const direct = new Set([root, ...(near.get(root) ?? [])]);
  for (const pair of alike) if (pair.from === root || pair.to === root) direct.add(pair.from === root ? pair.to : pair.from);
  const kept = new Set(direct);
  for (const id of direct) for (const other of near.get(id) ?? []) kept.add(other);
  // A run alone says little without its card.
  for (const node of data.nodes) if (kept.has(node.id) && node.parent) kept.add(node.parent);
  return { ...data, nodes: data.nodes.filter(node => kept.has(node.id)), links: data.links.filter(link => kept.has(link.from) && kept.has(link.to)) };
}

// ---------------------------------------------------------------- words

const common = new Set((`aber alle allem allen aller alles also andere auch auf aus bei beim bereits bitte danach dann darf dass dein deine dem den denn der des die dies diese diesem diesen dieser dieses doch dort durch ein eine einem einen einer eines einmal erst etwas für ganz geht gibt haben hat hier immer jede jedem jeden jeder jedes jetzt kann kein keine keinen können legen machen man mehr mit muss müssen nach neue neuen neuer neues nicht noch nur oder ohne schon sehr sein seine sich sie sind soll sollen sowie über und uns unser unter vom von vor war warten was weiter wenn wer werden wie wieder wird wurde zum zur zwei zwischen
about after also and any are because been before but can could does each for from has have how into its just like make more must need new not now one only other our out over should some than that the their them then there these they this those through until use using was what when where which while will with without would you your
aux avec avant cette ces ceux chaque comme dans des doit elle est être fait les leur mais même nous par pas peut plus pour que qui sans ses son sont sur tous tout toute une vous
без более был была было быть вам все всех для его если есть или как когда который меня может можно надо нас нет них она они оно под при про так такой также там то только у уже чем что чтобы эта эти это этот`).split(/\s+/));

export const fold = (word: string) => word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
/** Joins the most frequent endings of one word. It does not need to be a real stem, only the same for all of them. */
const root = (word: string) => word.length > 5 ? word.replace(/(?:ungen|enden|ern|en|er|es|em|e|n|s|а|я|ы|и|у|ю|ов|ам|ах|ой)$/u, '') : word;
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;

export const splitWords = (text: string): string[] => segmenter ? [...segmenter.segment(text)].flatMap(part => part.isWordLike ? [part.segment] : []) : text.match(/[\p{L}\p{N}]+/gu) ?? [];
export const isCommonWord = (word: string) => common.has(word.toLowerCase());
const wordsOf = (text: string) => splitWords(text).filter(word => (/\p{Script=Han}/u.test(word) ? word.length > 1 : word.length > 3) && !/\d/.test(word) && !isCommonWord(word));

export interface AtlasAlike { from: string; to: string; score: number; words: string[] }
export interface AtlasWordIndex { vectors: Map<string, Map<string, number>>; written: Map<string, string>; documents: Map<string, string[]> }

/** Which words are typical for a card or note. Words that nearly every text uses say nothing about its subject. */
export function atlasWords(nodes: readonly AtlasNode[]): AtlasWordIndex {
  const texts = nodes.filter(node => node.kind !== 'run' && !(node.kind === 'note' && node.parent));
  const counts = new Map<string, Map<string, number>>(), documents = new Map<string, string[]>(), forms = new Map<string, Map<string, number>>();
  for (const node of texts) {
    const own = new Map<string, number>();
    for (const [text, weight] of [[node.title, 3], [node.text.slice(0, 4_000), 1]] as const) for (const word of wordsOf(text)) {
      const key = root(fold(word));
      if (key.length < 2) continue;
      own.set(key, Math.min(6, (own.get(key) ?? 0) + weight));
      const written = forms.get(key) ?? new Map<string, number>();
      written.set(word, (written.get(word) ?? 0) + weight); forms.set(key, written);
    }
    counts.set(node.id, own);
    for (const key of own.keys()) documents.set(key, [...documents.get(key) ?? [], node.id]);
  }
  const most = texts.length < 6 ? texts.length : Math.max(4, texts.length * .34);
  const vectors = new Map<string, Map<string, number>>();
  for (const [id, own] of counts) {
    const vector = new Map<string, number>();
    for (const [key, count] of own) {
      const used = documents.get(key)!.length;
      if (used > 1 && used <= most) vector.set(key, (1 + Math.log(count)) * Math.log(1 + texts.length / used));
    }
    const length = Math.hypot(...vector.values()) || 1;
    for (const [key, value] of vector) vector.set(key, value / length);
    vectors.set(id, vector);
  }
  const written = new Map([...forms].map(([key, spellings]) => [key, [...spellings].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0]![0]]));
  return { vectors, written, documents };
}

/** The closest texts by shared words. A hint for reading on, not a saved relation. */
export function atlasAlike({ vectors, written }: AtlasWordIndex, most = 3, least = .24): AtlasAlike[] {
  const holders = new Map<string, Array<[string, number]>>();
  for (const [id, vector] of vectors) for (const [key, value] of vector) holders.set(key, [...holders.get(key) ?? [], [id, value]]);
  const pairs = new Map<string, AtlasAlike>();
  for (const [id, vector] of vectors) {
    const scores = new Map<string, number>();
    for (const [key, value] of vector) for (const [other, weight] of holders.get(key)!) if (other !== id) scores.set(other, (scores.get(other) ?? 0) + value * weight);
    for (const [other, score] of [...scores].filter(([, score]) => score >= least).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, most)) {
      const [from, to] = id < other ? [id, other] : [other, id];
      if (pairs.has(from + '\n' + to)) continue;
      const theirs = vectors.get(other)!;
      const words = [...vector].filter(([key]) => theirs.has(key)).sort((a, b) => b[1] * theirs.get(b[0])! - a[1] * theirs.get(a[0])!).slice(0, 3).map(([key]) => written.get(key)!);
      pairs.set(from + '\n' + to, { from, to, score, words });
    }
  }
  return [...pairs.values()].sort((a, b) => b.score - a.score || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

// ---------------------------------------------------------------- groups

export type AtlasGrouping = 'topic' | 'words' | 'column';
export type AtlasDetail = 'coarse' | 'medium' | 'fine';
/** An empty title stands for everything without a group. */
export interface AtlasGroup { id: string; title: string; members: string[] }
const rest = 'rest';

function groupsFrom(nodes: readonly AtlasNode[], assigned: ReadonlyMap<string, { id: string; title: string }>): AtlasGroup[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const groups = new Map<string, AtlasGroup>();
  for (const node of nodes) {
    let top = node;
    for (let parent = top.parent; parent && byId.has(parent); parent = top.parent) top = byId.get(parent)!;
    const { id, title } = assigned.get(top.id) ?? { id: rest, title: '' };
    const group = groups.get(id) ?? { id, title, members: [] };
    group.members.push(node.id); groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.id === rest) - Number(b.id === rest) || b.members.length - a.members.length || a.title.localeCompare(b.title));
}

function byTopic(nodes: readonly AtlasNode[]) {
  const tops = nodes.filter(node => !node.parent);
  const names = new Map<string, { id: string; title: string; count: number }>();
  const topics = new Map(tops.map(node => [node.id, [...node.area ? [node.area] : [], ...node.labels].map(title => {
    const id = 'topic:' + labelKey(title), entry = names.get(id) ?? { id, title, count: 0 };
    entry.count++; names.set(id, entry);
    return id;
  })]));
  // The planning area comes first, then the labels in the order of the card. A name that only one source uses is no region.
  return new Map(tops.flatMap(node => {
    const id = topics.get(node.id)!.find(item => names.get(item)!.count > 1);
    return id ? [[node.id, names.get(id)!] as const] : [];
  }));
}

function byWords(nodes: readonly AtlasNode[], { vectors, written, documents }: AtlasWordIndex, detail: AtlasDetail) {
  const tops = nodes.filter(node => !node.parent && vectors.has(node.id)).map(node => node.id);
  const open = new Set(tops), assigned = new Map<string, { id: string; title: string }>();
  const limit = { coarse: 5, medium: 9, fine: 16 }[detail], size = detail === 'coarse' && tops.length > 20 ? 3 : 2;
  const seeds: Array<{ id: string; title: string; members: string[] }> = [];
  while (seeds.length < limit) {
    let best: { key: string; score: number; members: string[] } | undefined;
    for (const [key, holders] of documents) {
      const members = holders.filter(id => open.has(id) && vectors.get(id)!.has(key));
      if (members.length < size) continue;
      const score = members.reduce((sum, id) => sum + vectors.get(id)!.get(key)!, 0);
      if (!best || score > best.score || (score === best.score && key < best.key)) best = { key, score, members };
    }
    if (!best) break;
    // A second word that most of them share makes the name easier to recognise.
    const shared = new Map<string, number>();
    for (const id of best.members) for (const [key, value] of vectors.get(id)!) if (key !== best.key) shared.set(key, (shared.get(key) ?? 0) + value);
    const second = [...shared].filter(([key]) => best.members.filter(id => vectors.get(id)!.has(key)).length * 2 > best.members.length).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const seed = { id: 'words:' + best.key, title: [best.key, ...second ? [second[0]] : []].map(key => written.get(key)!).join(', '), members: best.members };
    seeds.push(seed);
    for (const id of best.members) { open.delete(id); assigned.set(id, seed); }
  }
  // What is left joins the region it shares most words with.
  for (const id of open) {
    const own = vectors.get(id)!;
    const near = seeds.map(seed => ({ seed, score: seed.members.reduce((sum, other) => {
      let same = 0;
      for (const [key, value] of own) same += value * (vectors.get(other)!.get(key) ?? 0);
      return sum + same;
    }, 0) / seed.members.length })).sort((a, b) => b.score - a.score)[0];
    if (near && near.score > .08) assigned.set(id, near.seed);
  }
  return assigned;
}

export function atlasGroups(data: AtlasData, words: AtlasWordIndex, by: AtlasGrouping, detail: AtlasDetail): AtlasGroup[] {
  if (by === 'words') return groupsFrom(data.nodes, byWords(data.nodes, words, detail));
  if (by === 'topic') return groupsFrom(data.nodes, byTopic(data.nodes));
  const names = new Map(data.columns.map(column => [column.id, column.name]));
  const order = new Map(data.columns.map((column, index) => ['column:' + column.id, index]));
  return groupsFrom(data.nodes, new Map(data.nodes.flatMap(node => node.column && names.has(node.column)
    ? [[node.id, { id: 'column:' + node.column, title: names.get(node.column)! }] as const] : [])))
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
}

/** Areas and labels are the project's own words. Without enough of them, words that several texts share come next. */
export function usualGrouping(data: AtlasData, words: AtlasWordIndex): AtlasGrouping {
  const tops = data.nodes.filter(node => !node.parent).length;
  const covered = (by: AtlasGrouping) => tops && (by === 'topic' ? byTopic(data.nodes) : byWords(data.nodes, words, 'medium')).size / tops;
  return covered('topic') >= .5 ? 'topic' : covered('words') >= .4 ? 'words' : data.columns.length ? 'column' : 'topic';
}

// ---------------------------------------------------------------- places

export interface AtlasPlace { x: number; y: number; r: number }
export interface AtlasRegion extends AtlasPlace { group: AtlasGroup }
export interface AtlasLayout { places: Map<string, AtlasPlace>; regions: AtlasRegion[]; width: number; height: number }

const beside = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Finds the free place closest to a wish, one circle after the other. The spiral is wider than high, because windows are.
 * Hundreds of cards can stand in one column. So a grid names the few circles that can be in the way, and the next circle
 * of the same size goes on where the last one with this wish ended: what was taken is still taken. */
export function settler(largest: number, gap: number, stride: number, wide = 1) {
  const size = 2 * largest + gap, cells = new Map<number, AtlasPlace[]>(), ended = new Map<string, number>();
  const cell = (column: number, row: number) => column * 0x100000 + row;
  return (wish: { x: number; y: number }, r: number): AtlasPlace => {
    const same = [wish.x, wish.y, r].join(' ');
    for (let step = ended.get(same) ?? 0; ; step++) {
      const angle = step * 2.399963229728653, far = Math.sqrt(step) * Math.max(3, r * stride);
      const x = wish.x + Math.cos(angle) * far * wide, y = wish.y + Math.sin(angle) * far;
      const column = Math.floor(x / size), row = Math.floor(y / size);
      if (beside.some(([right, down]) => cells.get(cell(column + right, row + down))?.some(other => Math.hypot(other.x - x, other.y - y) < other.r + r + gap))) continue;
      const place = { x, y, r }, own = cells.get(cell(column, row));
      if (own) own.push(place); else cells.set(cell(column, row), [place]);
      ended.set(same, step);
      return place;
    }
  };
}

const sizeOf = (node: AtlasNode, children: number) => node.kind === 'run' ? 3.4 : node.kind === 'note' ? 6 : 6.5 + Math.min(4, Math.sqrt(children));

/** The same data always gives the same map. Runs circle their card, cards with a relation or alike words lie side by side. */
export function layoutAtlas(data: AtlasData, groups: readonly AtlasGroup[], alike: readonly AtlasAlike[], wide = 1.7): AtlasLayout {
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const children = new Map<string, AtlasNode[]>();
  for (const node of data.nodes) if (node.parent && byId.has(node.parent)) children.set(node.parent, [...children.get(node.parent) ?? [], node]);
  const partners = new Map<string, string[]>();
  for (const { from, to } of [...data.links.filter(link => link.kind !== 'run' && link.kind !== 'source'), ...alike]) {
    partners.set(from, [...partners.get(from) ?? [], to]); partners.set(to, [...partners.get(to) ?? [], from]);
  }

  const rings = (id: string): Array<{ node: AtlasNode; x: number; y: number; r: number }> => {
    // A note copied from a run sits on the same ring as the runs, so that every point stays readable.
    const all = (children.get(id) ?? []).flatMap(node => [node, ...children.get(node.id) ?? []]).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const placed: Array<{ node: AtlasNode; x: number; y: number; r: number }> = [];
    for (let start = 0, ring = 0; start < all.length; ring++) {
      const far = 19 + ring * 10, room = Math.floor(Math.PI * 2 * far / 11), part = all.slice(start, start + room);
      part.forEach((node, index) => {
        const angle = -Math.PI / 2 + index / Math.max(part.length, 5) * Math.PI * 2 + ring * .4;
        placed.push({ node, x: Math.cos(angle) * far, y: Math.sin(angle) * far, r: sizeOf(node, 0) });
      });
      start += room;
    }
    return placed;
  };

  const drawn = groups.map(group => {
    const tops = group.members.flatMap(id => { const node = byId.get(id)!; return node.parent && byId.has(node.parent) ? [] : [{ node, ring: rings(id) }]; })
      .map(item => ({ ...item, r: item.ring.length ? Math.hypot(item.ring.at(-1)!.x, item.ring.at(-1)!.y) + 7 : 13 }))
      .sort((a, b) => b.r - a.r || (partners.get(b.node.id)?.length ?? 0) - (partners.get(a.node.id)?.length ?? 0) || a.node.id.localeCompare(b.node.id));
    const own = new Map<string, AtlasPlace>(), settle = settler(tops[0]?.r ?? 0, 9, .2);
    for (const { node, r } of tops) {
      const partner = partners.get(node.id)?.map(id => own.get(id)).filter(place => !!place)[0];
      own.set(node.id, settle(partner ?? { x: 0, y: 0 }, r));
    }
    const circles = [...own.values()];
    const middle = (axis: 'x' | 'y') => (Math.min(...circles.map(place => place[axis] - place.r)) + Math.max(...circles.map(place => place[axis] + place.r))) / 2;
    const x = middle('x'), y = middle('y');
    return { group, tops, own, x, y, r: Math.max(...circles.map(place => Math.hypot(place.x - x, place.y - y) + place.r)) + 12 };
  });

  const bySize = [...drawn].sort((a, b) => b.r - a.r || a.group.id.localeCompare(b.group.id)), settle = settler(bySize[0]?.r ?? 0, 34, .05, wide);
  const regions = bySize.map((item): AtlasRegion => ({ group: item.group, ...settle({ x: 0, y: 0 }, item.r) }));
  const left = Math.min(0, ...regions.map(region => region.x - region.r)), top = Math.min(0, ...regions.map(region => region.y - region.r));
  const places = new Map<string, AtlasPlace>();
  for (const region of regions) {
    region.x -= left; region.y -= top;
    const { own, tops, x, y } = drawn.find(item => item.group === region.group)!;
    for (const { node, ring } of tops) {
      const place = own.get(node.id)!, at = { x: region.x + place.x - x, y: region.y + place.y - y };
      places.set(node.id, { ...at, r: sizeOf(node, ring.length) });
      for (const child of ring) places.set(child.node.id, { x: at.x + child.x, y: at.y + child.y, r: child.r });
    }
  }
  return { places, regions, width: Math.max(1, ...regions.map(region => region.x + region.r)), height: Math.max(1, ...regions.map(region => region.y + region.r)) };
}

// ---------------------------------------------------------------- view

export interface AtlasView { x: number; y: number; zoom: number }
export const atlasZoom = (zoom: number) => Math.min(5, Math.max(.15, zoom));

export function fitAtlas({ width, height }: Pick<AtlasLayout, 'width' | 'height'>, room: { width: number; height: number }): AtlasView {
  // The names of the upper regions need a line above them.
  const zoom = atlasZoom(Math.min(2, (room.width - 40) / width, (room.height - 76) / height));
  return { zoom, x: (room.width - width * zoom) / 2, y: (room.height - height * zoom) / 2 + 12 };
}

export const zoomAtlas = (view: AtlasView, factor: number, at: { x: number; y: number }): AtlasView => {
  const zoom = atlasZoom(view.zoom * factor), change = zoom / view.zoom;
  return { zoom, x: at.x - (at.x - view.x) * change, y: at.y - (at.y - view.y) * change };
};

export const shorten = (title: string, most: number) => { const letters = [...title]; return letters.length > most ? letters.slice(0, most - 1).join('').trimEnd() + '…' : title; };
export interface AtlasLabel { id: string; text: string; x: number; y: number }

/** Names never cover each other or a point of another card. Zooming in makes room for more of them. */
export function atlasLabels(nodes: readonly AtlasNode[], { places, regions }: AtlasLayout, zoom: number, chosen: string | null, first: ReadonlySet<string>, all: boolean): AtlasLabel[] {
  const taken = regions.map(({ x, y, r, group }) => { const half = (Math.max(12, group.title.length) * 4 + 14) / zoom; return { left: x - half, right: x + half, top: y - r - 22 / zoom, bottom: y - r - 5 / zoom }; });
  const rank = (node: AtlasNode) => (node.id === chosen ? 1_000 : first.has(node.id) ? 100 : 0) + (places.get(node.id)?.r ?? 0);
  const labels: AtlasLabel[] = [];
  for (const node of [...nodes].sort((a, b) => rank(b) - rank(a) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))) {
    const place = places.get(node.id);
    if (!place || (node.id !== chosen && (node.kind === 'run' || (!all && !first.has(node.id))))) continue;
    const text = shorten(node.kind === 'run' && node.agent?.name ? node.agent.name : node.title, 26);
    const half = ([...text].reduce((sum, letter) => sum + (/\p{Script=Han}/u.test(letter) ? 12 : 6.6), 0) / 2 + 4) / zoom;
    const y = place.y + place.r + 13 / zoom, box = { left: place.x - half, right: place.x + half, top: y - 9 / zoom, bottom: y + 5 / zoom };
    if (node.id !== chosen && taken.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
    taken.push(box); labels.push({ id: node.id, text, x: place.x, y });
  }
  return labels;
}

/** The next point in the direction of an arrow key. */
export function atlasNeighbour(places: ReadonlyMap<string, AtlasPlace>, from: string | null, [dx, dy]: readonly [number, number]): string | null {
  const start = from ? places.get(from) : undefined;
  if (!start) return places.keys().next().value ?? null;
  let best: { id: string; cost: number } | undefined;
  for (const [id, place] of places) {
    const x = place.x - start.x, y = place.y - start.y, along = x * dx + y * dy, aside = Math.abs(x * dy) + Math.abs(y * dx);
    if (id === from || along <= 0 || aside > along * 2) continue;
    const cost = along + aside * 1.6;
    if (!best || cost < best.cost) best = { id, cost };
  }
  return best?.id ?? null;
}
