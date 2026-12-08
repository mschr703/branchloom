import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import type { WhiteboardNode, WhiteboardSection } from '../../shared/types';
import './whiteboard-section-layer.css';

export type WhiteboardSectionData = {
  section: WhiteboardSection;
  itemCount: number;
  onResize: (sectionId: string, width: number, height: number, x: number, y: number) => void;
};

export type WhiteboardSectionFlowNode = Node<WhiteboardSectionData, 'whiteboardSection'>;

/** Sections mark a place on the board; the store moves members atomically with a section. */
export function createWhiteboardSectionNodes({ sections, nodes, selectedSectionId, onResize }: {
  sections: WhiteboardSection[];
  nodes: WhiteboardNode[];
  selectedSectionId: string | null;
  onResize: WhiteboardSectionData['onResize'];
}): WhiteboardSectionFlowNode[] {
  return sections.map((section) => {
    const itemCount = nodes.filter((node) => node.sectionId === section.id).length;
    const selected = selectedSectionId === section.id;
    return {
      id: `whiteboard-section:${section.id}`,
      type: 'whiteboardSection',
      position: { x: section.x, y: section.y },
      style: { width: section.width, height: section.height },
      className: 'wb-section-node',
      ariaLabel: `Bereich ${section.title}, ${itemCount} ${itemCount === 1 ? 'Element' : 'Elemente'}${selected ? ', ausgewählt' : ''}`,
      draggable: true,
      connectable: false,
      selectable: true,
      selected,
      zIndex: -1,
      data: { section, itemCount, onResize },
    };
  });
}

export function WhiteboardSectionSurface({ title, itemCount }: { title: string; itemCount: number }) {
  return <div className="wb-section-surface">
    <div className="wb-section-heading">
      <strong>{title}</strong>
      <span>{itemCount}</span>
    </div>
  </div>;
}

export function WhiteboardSectionNode({ data, selected }: NodeProps<WhiteboardSectionFlowNode>) {
  return <>
    <NodeResizer isVisible={selected} minWidth={260} minHeight={180} maxWidth={1400} maxHeight={1800}
      onResizeEnd={(_, size) => data.onResize(data.section.id, Math.round(size.width), Math.round(size.height), Math.round(size.x), Math.round(size.y))} />
    <WhiteboardSectionSurface title={data.section.title} itemCount={data.itemCount} />
  </>;
}
