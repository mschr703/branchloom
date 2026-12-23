import { useState } from 'react';
import { GripVertical, Pencil, Plus } from 'lucide-react';
import { useWorkspaceText } from '../workspace-language';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import type { WhiteboardNode, WhiteboardSection } from '../../shared/types';
import { whiteboardPhrases, type WhiteboardPhrases } from './whiteboard-phrases-language';
import './whiteboard-section-layer.css';

export type WhiteboardSectionData = {
  section: WhiteboardSection;
  itemCount: number;
  insertAt?: number;
  onRename?: (section: WhiteboardSection, title: string) => void;
  onNote?: (section: WhiteboardSection) => void;
  disabled?: boolean;
  onResize: (sectionId: string, width: number, height: number, x: number, y: number) => void;
};

export type WhiteboardSectionFlowNode = Node<WhiteboardSectionData, 'whiteboardSection'>;

/** Sections mark a place on the board; the store moves members atomically with a section. */
export function createWhiteboardSectionNodes({ sections, nodes, selectedSectionId, onResize, onRename, onNote, disabled, columnLabel, t = whiteboardPhrases.speak('de') }: {
  onRename?: WhiteboardSectionData['onRename'];
  onNote?: WhiteboardSectionData['onNote'];
  disabled?: boolean;
  columnLabel?: string;
  t?: WhiteboardPhrases;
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
      className: section.layout === 'column' ? 'wb-section-node wb-column-node' : 'wb-section-node',
      dragHandle: section.layout === 'column' ? '.wb-column-heading' : undefined,
      ariaLabel: section.layout === 'column' ? `${columnLabel ?? 'Spalte'} ${section.title}, ${itemCount}` : t('Bereich {0}, {1} {1|Element|Elemente}', section.title, itemCount) + (selected ? `, ${t('ausgewählt')}` : ''),
      draggable: true,
      connectable: false,
      selectable: true,
      selected,
      zIndex: -1,
      data: { section, itemCount, onResize, onRename, onNote, disabled },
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

function ColumnSurface({ data }: { data: WhiteboardSectionData }) {
  const tx = useWorkspaceText();
  const { section, itemCount, insertAt, disabled } = data;
  const [editing, setEditing] = useState<WhiteboardSection | null>(null);
  function finishEditing(field: HTMLInputElement, commit: boolean) {
    if (!editing || field.readOnly) return;
    field.readOnly = true;
    setEditing(null);
    const title = field.value.trim();
    if (commit && title && title !== editing.title) data.onRename?.(editing, title);
  }
  return <div className="wb-section-surface wb-column-surface" data-drop={insertAt !== undefined || undefined}>
    <div className="wb-column-heading" title={tx('Spalte verschieben')}>
      <GripVertical size={18} aria-hidden="true" />
      {editing ? <input autoFocus className="wb-column-name nodrag nopan" maxLength={120}
        aria-label={tx('Spalte umbenennen')} defaultValue={editing.title}
        onFocus={event => event.currentTarget.select()}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            finishEditing(event.currentTarget, event.key === 'Enter');
          }
        }}
        onBlur={event => finishEditing(event.currentTarget, true)} /> :
        <strong title={section.title} onDoubleClick={event => {
          event.stopPropagation();
          if (!disabled) setEditing(section);
        }}>{section.title}</strong>}
      <span>{itemCount}</span>
      <button type="button" className="wb-rename-column nodrag nopan" title={tx('Spalte umbenennen')}
        aria-label={tx('Spalte umbenennen')} disabled={disabled || !!editing}
        onClick={event => { event.stopPropagation(); setEditing(section); }}>
        <Pencil size={14} aria-hidden="true" />
      </button>
      <button type="button" className="nodrag nopan" title={tx('Notiz hinzufügen')} aria-label={tx('Notiz hinzufügen')}
        disabled={disabled || !!editing} onClick={event => { event.stopPropagation(); data.onNote?.(section); }}>
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
    {!itemCount && <span className="wb-column-empty">{tx('Elemente hier ablegen')}</span>}
    {insertAt !== undefined && <span className="wb-column-target" style={{ top: insertAt }} aria-hidden="true" />}
  </div>;
}

export function WhiteboardSectionNode({ data, selected }: NodeProps<WhiteboardSectionFlowNode>) {
  if (data.section.layout === 'column') return <ColumnSurface data={data} />;
  return <>
    <NodeResizer isVisible={selected} minWidth={260} minHeight={180} maxWidth={1400} maxHeight={1800}
      onResizeEnd={(_, size) => data.onResize(data.section.id, Math.round(size.width), Math.round(size.height), Math.round(size.x), Math.round(size.y))} />
    <WhiteboardSectionSurface title={data.section.title} itemCount={data.itemCount} />
  </>;
}
