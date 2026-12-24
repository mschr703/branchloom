import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripVertical, Pencil, Plus } from 'lucide-react';
import { useWorkspaceText } from '../workspace-language';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import type { WhiteboardNode, WhiteboardSection } from '../../shared/types';
import type { SectionNames } from '../whiteboard-names';
import { focusWhenShown } from './SketchTextEditor';
import { whiteboardPhrases, type WhiteboardPhrases } from './whiteboard-phrases-language';
import './whiteboard-section-layer.css';

export type WhiteboardSectionData = {
  section: WhiteboardSection;
  itemCount: number;
  insertAt?: number;
  /** A name that is typed, but not saved yet. */
  title?: string;
  /** This one was just made. Its name opens to be typed over. */
  naming?: boolean;
  onNaming?: () => void;
  onRename?: (section: WhiteboardSection, title: string) => void;
  onNote?: (section: WhiteboardSection) => void;
  disabled?: boolean;
  onResize: (sectionId: string, width: number, height: number, x: number, y: number) => void;
};

export type WhiteboardSectionFlowNode = Node<WhiteboardSectionData, 'whiteboardSection'>;

/** What a section needs to show and take its name. */
export const nameData = (id: string, names?: SectionNames) => names && ({ title: names.titles.get(id), naming: names.naming === id,
  onNaming: () => names.startNaming(''), onRename: names.rename });

/** Sections mark a place on the board; the store moves members atomically with a section. */
export function createWhiteboardSectionNodes({ sections, nodes, selectedSectionId, onResize, names, onNote, disabled, columnLabel, t = whiteboardPhrases.speak('de') }: {
  names?: SectionNames;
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
      data: { section, itemCount, onResize, ...nameData(section.id, names), onNote, disabled },
    };
  });
}

/** The name is written where it stands. A new area or column opens it by itself. */
function useNameField({ section, title = section.title, naming, disabled, onNaming, onRename }: WhiteboardSectionData, label: string) {
  const [editing, setEditing] = useState<WhiteboardSection | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const open = () => setEditing({ ...section, title });
  useEffect(() => {
    if (!naming) return;
    open();
    onNaming?.();
  }, [naming]);
  useEffect(() => {
    const input = field.current;
    return editing && input ? focusWhenShown(input, () => input.select()) : undefined;
  }, [editing]);
  function finish(commit: boolean) {
    const input = field.current;
    if (!editing || !input || input.readOnly) return;
    input.readOnly = true;
    setEditing(null);
    const name = input.value.trim();
    if (commit && name && name !== editing.title) onRename?.(editing, name);
  }
  const name = editing ? <input ref={field} className="wb-section-name nodrag nopan" maxLength={120} aria-label={label} defaultValue={editing.title}
    onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      const box = event.currentTarget.closest<HTMLElement>('.react-flow__node');
      finish(event.key === 'Enter');
      box?.focus({ preventScroll: true });
    }}
    onBlur={() => finish(true)} /> :
    <strong title={title} onDoubleClick={event => {
      if (!onRename) return;
      event.stopPropagation();
      if (!disabled) open();
    }}>{title}</strong>;
  return { name, open, editing: !!editing };
}

export function WhiteboardSectionSurface({ title, itemCount, name = <strong>{title}</strong> }: {
  title: string; itemCount: number; name?: ReactNode }) {
  return <div className="wb-section-surface">
    <div className="wb-section-heading">
      {name}
      <span>{itemCount}</span>
    </div>
  </div>;
}

function AreaSurface({ data }: { data: WhiteboardSectionData }) {
  const tx = useWorkspaceText();
  const { name } = useNameField(data, tx('Bereich umbenennen'));
  return <WhiteboardSectionSurface title={data.section.title} itemCount={data.itemCount} name={name} />;
}

function ColumnSurface({ data }: { data: WhiteboardSectionData }) {
  const tx = useWorkspaceText();
  const { section, itemCount, insertAt, disabled } = data;
  const { name, open, editing } = useNameField(data, tx('Spalte umbenennen'));
  return <div className="wb-section-surface wb-column-surface" data-drop={insertAt !== undefined || undefined}>
    <div className="wb-column-heading" title={tx('Spalte verschieben')}>
      <GripVertical size={18} aria-hidden="true" />
      {name}
      <span>{itemCount}</span>
      <button type="button" className="wb-rename-column nodrag nopan" title={tx('Spalte umbenennen')}
        aria-label={tx('Spalte umbenennen')} disabled={disabled || editing}
        onClick={event => { event.stopPropagation(); open(); }}>
        <Pencil size={14} aria-hidden="true" />
      </button>
      <button type="button" className="nodrag nopan" title={tx('Notiz hinzufügen')} aria-label={tx('Notiz hinzufügen')}
        disabled={disabled || editing} onClick={event => { event.stopPropagation(); data.onNote?.(section); }}>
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
    <AreaSurface data={data} />
  </>;
}
