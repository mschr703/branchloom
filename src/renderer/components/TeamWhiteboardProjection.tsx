import type { Node, NodeProps } from '@xyflow/react';
import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import type { WhiteboardChecklistItem } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { WhiteboardSectionSurface } from './WhiteboardSectionLayer';

const copy = {
  de: { list: 'Aufgabenliste', invalid: 'Liste nicht lesbar', empty: 'Leere Liste', local: 'Lokaler Anhang' },
  en: { list: 'Checklist', invalid: 'Checklist unavailable', empty: 'Empty checklist', local: 'Local attachment' },
  fr: { list: 'Liste de tâches', invalid: 'Liste illisible', empty: 'Liste vide', local: 'Pièce jointe locale' },
  'zh-CN': { list: '任务清单', invalid: '无法读取清单', empty: '清单为空', local: '本地附件' },
  ru: { list: 'Список задач', invalid: 'Список недоступен', empty: 'Пустой список', local: 'Локальное вложение' },
};

export function TeamWhiteboardChecklist({ items, error, compact = false }: {
  items?: WhiteboardChecklistItem[]; error?: boolean; compact?: boolean;
}) {
  const t = copy[useUiLanguage()];
  if (error || !items?.length) return <small>{error ? t.invalid : t.empty}</small>;
  const visible = compact ? items.slice(0, 4) : items;
  return <ul className="team-wb-checklist" aria-label={t.list}>
    {visible.map(item => <li key={item.id}>
      <input type="checkbox" checked={item.done} disabled aria-label={item.text} /><bdi>{item.text}</bdi>
    </li>)}
    {visible.length < items.length && <li>+{items.length - visible.length}</li>}
  </ul>;
}

export function LocalAttachmentLabel() {
  return <>{copy[useUiLanguage()].local}</>;
}

function Section({ data }: NodeProps<Node<{ title: string; itemCount: number }>>) {
  return <WhiteboardSectionSurface title={data.title} itemCount={data.itemCount} />;
}

export const sharedGeometryTypes = { sharedSection: Section, lineBounds: () => null };
const passive = { draggable: false, connectable: false, selectable: false, focusable: false, deletable: false, zIndex: -1 };

/** Coordinates on the host are absolute. A section never reparents or translates its boxes. */
export function sharedGeometry(snapshot: TeamWhiteboardSnapshot): Node[] {
  const counts = new Map<string, number>();
  for (const node of snapshot.nodes) if (node.sectionId) counts.set(node.sectionId, (counts.get(node.sectionId) ?? 0) + 1);
  const geometry: Node[] = (snapshot.sections ?? []).map(section => ({
    ...passive, id: 'section:' + section.id, type: 'sharedSection', className: 'team-wb-section',
    width: section.width, height: section.height, position: { x: section.x, y: section.y },
    data: { title: section.title, itemCount: counts.get(section.id) ?? 0 },
  }));
  // React Flow only considers nodes when fitting. Two inert points include free lines,
  // even when a board has no boxes. Neither point can enter the selection or outbox.
  if (snapshot.lines?.length) {
    const xs = snapshot.lines.flatMap(line => [line.x1, line.x2]);
    const ys = snapshot.lines.flatMap(line => [line.y1, line.y2]);
    for (const [id, x, y] of [['start', Math.min(...xs), Math.min(...ys)], ['end', Math.max(...xs), Math.max(...ys)]] as const) {
      geometry.push({ ...passive, id: 'line-bounds:' + id, type: 'lineBounds', className: 'team-wb-line-bounds',
        width: 1, height: 1, position: { x, y }, data: {} });
    }
  }
  return geometry;
}

export function sharedBoxGeometry(node: TeamWhiteboardNode) {
  return {
    ...(node.width != null && { width: node.width }),
    ...(node.height != null && { height: node.height }),
    className: ['team-wb-node', 'shape-' + node.shape, 'state-' + node.planState,
      node.width != null && 'has-width', node.height != null && 'has-height'].filter(Boolean).join(' '),
  };
}
