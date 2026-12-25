import { useEffect, useMemo, useRef } from 'react';
import type { AtlasData } from './knowledge-atlas';
import { layoutNet, type NetHub, type NetLayout, type NetLink } from './knowledge-net';

interface Net { data: AtlasData; hubs: readonly NetHub[]; links: readonly NetLink[] }
const shapeOf = ({ data, links }: Net) => [...data.nodes.map(node => `${node.id}<${node.parent ?? ''}`), ...links.map(link => `${link.from}>${link.to}`)].join('\n');

/** Where the points of the net stand. Only what is connected moves them, never a new title or date.
 * The whole project gives every point its place, and a filter only closes the gaps. When the team changes something, the net goes on
 * from where it is, so that it does not turn over while someone looks at it. `kind` names the choices that call for a new one. */
export function useNetLayout(whole: Net | null, shown: Net, { kind, wide, alone }: { kind: string; wide: number; alone: boolean }): NetLayout | null {
  const known = useRef<{ kind: string; layout: NetLayout } | null>(null);
  const wholeShape = useMemo(() => whole && shapeOf(whole), [whole]), shownShape = useMemo(() => whole && shapeOf(shown), [whole, shown]);
  const all = useMemo(() => whole && layoutNet(whole.data, whole.hubs, whole.links, { wide, before: known.current?.kind === kind ? known.current.layout : undefined }), [wholeShape, kind]);
  useEffect(() => { known.current = all && { kind, layout: all }; }, [all, kind]);
  return useMemo(() => !all || shownShape === wholeShape ? all : layoutNet(shown.data, shown.hubs, shown.links, { wide, ...(!alone && { before: all }) }), [all, shownShape, alone]);
}
