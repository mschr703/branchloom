import type { Node, NodeProps } from '@xyflow/react';
import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import type { WhiteboardChecklistItem, WhiteboardNode } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { whiteboardColumnNodeSize } from '../../shared/whiteboard-geometry';
import type { SectionNames } from '../whiteboard-names';
import { nameData, WhiteboardSectionNode, WhiteboardSectionSurface, type WhiteboardSectionData } from './WhiteboardSectionLayer';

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

export const sharedGeometryTypes = { sharedSection: Section, whiteboardSection: WhiteboardSectionNode, lineBounds: () => null };
const passive = { draggable: false, connectable: false, selectable: false, focusable: false, deletable: false, zIndex: -1 };

type ColumnControls = Pick<WhiteboardSectionData, 'onNote' | 'disabled'> & {
  names?: SectionNames; label: string; selectedId: string; locked: Set<string>;
};

/** Coordinates on the host are absolute. Columns have a separate selection so
 * their synthetic React Flow IDs never become presence, plan or AI sources. */
export function sharedGeometry(snapshot: Pick<TeamWhiteboardSnapshot, 'sections' | 'lines' | 'columnsEnabled'> & { nodes: readonly Pick<WhiteboardNode, 'sectionId'>[] }, columns?: ColumnControls): Node[] {
  const counts = new Map<string, number>();
  for (const node of snapshot.nodes) if (node.sectionId) counts.set(node.sectionId, (counts.get(node.sectionId) ?? 0) + 1);
  const geometry: Node[] = (snapshot.sections ?? []).map(section => {
    const itemCount = counts.get(section.id) ?? 0;
    const base = { ...passive, width: section.width, height: section.height, position: { x: section.x, y: section.y } };
    if (section.layout !== 'column') return { ...base, id: 'section:' + section.id, type: 'sharedSection',
      className: 'team-wb-section', data: { title: section.title, itemCount } };
    const disabled = !snapshot.columnsEnabled || !columns || !!columns.disabled;
    return {
      ...base, id: 'whiteboard-section:' + section.id, type: 'whiteboardSection',
      className: 'team-wb-section team-wb-column' + (columns?.selectedId === section.id ? ' is-selected' : ''),
      ariaLabel: `${columns?.label ?? 'Spalte'} ${section.title}, ${itemCount}`,
      focusable: true, dragHandle: '.wb-column-heading', draggable: !disabled && !columns?.locked.has(section.id),
      data: { section, itemCount, disabled, onNote: columns?.onNote, ...nameData(section.id, columns?.names), onResize: () => {} },
    };
  });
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
  // Their size is known. Without it here, React Flow measures them again after every change and "show everything" waits for that.
  return geometry.map(node => ({ ...node, measured: { width: node.width!, height: node.height! } }));
}

export function sharedBoxGeometry(node: TeamWhiteboardNode, inColumn = false) {
  const { width, height } = inColumn ? whiteboardColumnNodeSize(node) : node;
  return {
    ...(width != null && { width }),
    ...(height != null && { height }),
    className: ['team-wb-node', 'shape-' + node.shape, node.subBoard ? 'team-wb-sub-board' : 'state-' + node.planState,
      inColumn && 'team-wb-column-member', width != null && 'has-width', height != null && 'has-height'].filter(Boolean).join(' '),
  };
}
