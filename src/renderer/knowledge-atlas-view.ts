import { netHubKinds, type NetHubKind } from './knowledge-net';
import type { AtlasData, AtlasDetail, AtlasGroup, AtlasGrouping, AtlasNode } from './knowledge-atlas';

export type AtlasColour = 'group' | 'kind' | 'agent' | 'state';
export interface AtlasDisplay { grouping: AtlasGrouping | null; detail: AtlasDetail; colour: AtlasColour; labels: boolean; links: boolean; alike: boolean;
  /** What connects the cards in the net. Without a choice the project decides, see `usualHubs`. */
  hubs: NetHubKind[] | null }
/** Without a chosen grouping the project decides, see `usualGrouping`. */
export const usualDisplay: AtlasDisplay = { grouping: null, detail: 'medium', colour: 'group', labels: true, links: true, alike: false, hubs: null };

const key = (projectId: string) => `branchloom:knowledge-map:v1:${encodeURIComponent(projectId)}`;
const storage = () => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };
const one = <T,>(value: unknown, allowed: readonly T[], usual: T): T => allowed.includes(value as T) ? value as T : usual;

/** How someone likes to see the map of a project on this device. It never changes the project itself. */
export function readAtlasDisplay(projectId: string): AtlasDisplay {
  try {
    const saved = JSON.parse(storage()?.getItem(key(projectId)) ?? 'null') as Partial<Record<keyof AtlasDisplay, unknown>> | null;
    if (!saved || typeof saved !== 'object') return usualDisplay;
    return { grouping: one<AtlasGrouping | null>(saved.grouping, ['topic', 'words', 'column'], null), detail: one(saved.detail, ['coarse', 'medium', 'fine'], usualDisplay.detail),
      colour: one(saved.colour, ['group', 'kind', 'agent', 'state'], usualDisplay.colour), labels: saved.labels !== false, links: saved.links !== false, alike: saved.alike === true,
      hubs: Array.isArray(saved.hubs) ? netHubKinds.filter(kind => (saved.hubs as unknown[]).includes(kind)) : null };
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
