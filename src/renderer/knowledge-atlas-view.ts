import { fold, subjectWords, type AtlasData, type AtlasDetail, type AtlasGroup, type AtlasGrouping, type AtlasNode } from './knowledge-atlas';

export type AtlasColour = 'group' | 'kind' | 'agent' | 'state';
export interface AtlasDisplay { grouping: AtlasGrouping | null; detail: AtlasDetail; colour: AtlasColour; labels: boolean; links: boolean; alike: boolean }
/** Without a chosen grouping the project decides, see `usualGrouping`. */
export const usualDisplay: AtlasDisplay = { grouping: null, detail: 'medium', colour: 'group', labels: true, links: true, alike: false };

const key = (projectId: string) => `branchloom:knowledge-map:v1:${encodeURIComponent(projectId)}`;
const storage = () => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };
const one = <T,>(value: unknown, allowed: readonly T[], usual: T): T => allowed.includes(value as T) ? value as T : usual;

/** How someone likes to see the map of a project on this device. It never changes the project itself. */
export function readAtlasDisplay(projectId: string): AtlasDisplay {
  try {
    const saved = JSON.parse(storage()?.getItem(key(projectId)) ?? 'null') as Partial<Record<keyof AtlasDisplay, unknown>> | null;
    if (!saved || typeof saved !== 'object') return usualDisplay;
    return { grouping: one<AtlasGrouping | null>(saved.grouping, ['topic', 'words', 'column'], null), detail: one(saved.detail, ['coarse', 'medium', 'fine'], usualDisplay.detail),
      colour: one(saved.colour, ['group', 'kind', 'agent', 'state'], usualDisplay.colour), labels: saved.labels !== false, links: saved.links !== false, alike: saved.alike === true };
  } catch { return usualDisplay; }
}
export function saveAtlasDisplay(projectId: string, display: AtlasDisplay) {
  try { storage()?.setItem(key(projectId), JSON.stringify(display)); } catch { /* The open map keeps the choice. */ }
}

/** Colours come in a fixed order. Whatever comes after the eighth is grey, so that no colour ever means two things. */
export const atlasSlots = 8;
export type AtlasTone = `slot-${number}` | 'rest' | 'plain' | 'good' | 'busy' | 'bad' | 'off';

/** `everything` is the project without filters. A filter must not repaint what stays. */
export function groupTones(everything: readonly AtlasGroup[]): Map<string, AtlasTone> {
  const named = everything.filter(group => group.id !== 'rest').sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id));
  return new Map(named.map((group, index) => [group.id, index < atlasSlots ? `slot-${index + 1}` as const : 'rest']));
}

export function agentTones(data: AtlasData): Map<string, { name: string; kind?: NonNullable<AtlasNode['agent']>['kind']; tone: AtlasTone; runs: number }> {
  const agents = new Map<string, { name: string; kind?: NonNullable<AtlasNode['agent']>['kind']; runs: number }>();
  for (const { agent } of data.nodes) if (agent) agents.set(agent.id, { name: agent.name, kind: agent.kind, runs: (agents.get(agent.id)?.runs ?? 0) + 1 });
  return new Map([...agents].sort((a, b) => b[1].runs - a[1].runs || a[0].localeCompare(b[0]))
    .map(([id, agent], index) => [id, { ...agent, tone: index < atlasSlots ? `slot-${index + 1}` as const : 'rest' }]));
}

const kindTones = { task: 'slot-1', run: 'slot-2', note: 'slot-3' } as const;
const stateTones = { running: 'busy', exited: 'good', failed: 'bad', stopped: 'off' } as const;

export function toneOf(node: AtlasNode, colour: AtlasColour, group: AtlasTone | undefined, agents: ReturnType<typeof agentTones>): AtlasTone {
  if (colour === 'kind') return kindTones[node.kind];
  if (colour === 'agent') return node.agent ? agents.get(node.agent.id)?.tone ?? 'rest' : 'plain';
  if (colour === 'state') return node.state ? stateTones[node.state] : 'plain';
  return group ?? 'plain';
}
export const toneOfKind = (kind: AtlasNode['kind']): AtlasTone => kindTones[kind];
export const toneOfState = (state: NonNullable<AtlasNode['state']>): AtlasTone => stateTones[state];

/** Every word has to occur. A whole question rarely does, so its subject words decide then. Titles come before texts, then the newest. */
export function searchAtlas(nodes: readonly AtlasNode[], query: string): AtlasNode[] {
  const texts = nodes.map(node => {
    // The title of a run is the one of its card. Counting it would list each card many times.
    const title = fold(node.kind === 'run' ? node.agent?.name ?? '' : node.title);
    return { node, title, all: `${title}\n${fold([node.area ?? '', ...node.labels, node.text].join('\n'))}` };
  });
  const find = (words: string[], least: number) => words.length ? texts.flatMap(({ node, title, all }) => {
    const found = words.filter(word => all.includes(word)).length;
    return found >= least ? [{ node, score: found + words.filter(word => title.includes(word)).length }] : [];
  }).sort((a, b) => b.score - a.score || b.node.date.localeCompare(a.node.date)).map(({ node }) => node) : [];
  const typed = fold(query).split(/\s+/).filter(Boolean), exact = find(typed, typed.length);
  return exact.length || typed.length < 2 ? exact : find(subjectWords(query), 1);
}
