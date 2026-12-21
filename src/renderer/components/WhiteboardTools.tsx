import { useWorkspaceText } from '../workspace-language';
import { useEffect, useRef, type ReactNode } from 'react';
import { CheckSquare2, Columns2, Diamond, Image, Link2, Minus, Plus, Square, StickyNote, TextCursorInput, Workflow, X } from 'lucide-react';
import type { WhiteboardNodeShape } from '../../shared/types';
import './whiteboard-tools.css';

type Tool = 'column' | 'note' | 'text' | 'decision' | 'image' | 'checklist' | 'line' | 'card' | 'step';
type Common = {
  dragType: string; disabled: boolean; open: boolean; onOpenChange: (open: boolean) => void;
  onShape: (shape: WhiteboardNodeShape) => void; children: ReactNode;
  connectDisabled: boolean; onConnect: () => void; connecting: boolean;
};
type ToolProps = Common & ({
  team: true; onColumn?: () => void;
} | {
  team?: false; drawing: boolean; lineDisabled: boolean; onLine: () => void; onChecklist: () => void; onImage: () => void; onColumn?: () => void;
});

export function WhiteboardTools(props: ToolProps) {
  const tx = useWorkspaceText();
  const { team, open, onOpenChange, disabled, dragType, onShape } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const prefix = team ? 'team-wb' : 'wb';
  const keys: Partial<Record<Tool, string>> = { note: 'N', text: 'T', column: 'C', checklist: 'K', line: 'L' };
  const adding = !disabled && (team || !props.drawing);
  const paletteId = prefix + '-tool-palette';

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !palette.current?.contains(event.target) && !trigger.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open, onOpenChange]);

  function close() {
    onOpenChange(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function tool(id: Tool, name: string, label: string, icon: ReactNode, onClick: () => void, enabled = adding) {
    return <button key={id} type="button" className={prefix + '-tool-shortcut'} data-tool={id} disabled={!enabled}
      title={name + (keys[id] ? ' (' + keys[id] + ')' : '') + tx(' · klicken oder ziehen')} aria-keyshortcuts={keys[id]} aria-label={name} aria-pressed={id === 'line' && !team ? props.drawing : undefined}
      draggable={enabled} onDragStart={(event) => { event.dataTransfer.setData(dragType, id); event.dataTransfer.effectAllowed = 'copy'; }}
      onClick={onClick}>{icon}<span>{label}</span></button>;
  }
  return <div className={team ? 'sketch-tools team-wb-toolbar' : 'sketch-tools wb-shape-rail'} role="group"
    aria-label={team ? tx('Whiteboard-Werkzeuge') : tx('Formenbibliothek')}
    onKeyDown={(event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.target === trigger.current && event.key === 'ArrowDown' && open) {
        event.preventDefault(); palette.current?.querySelector<HTMLButtonElement>('button[draggable="true"]')?.focus();
      }
    }}>
    <div className="sketch-shortcuts">
      {tool('note', tx('Notiz hinzufügen'), tx('Notiz'), <StickyNote />, () => onShape('note'))}
      {tool('text', tx('Text hinzufügen'), tx('Text'), <TextCursorInput />, () => onShape('text'))}
      {team ? tool('card', tx('Bereich hinzufügen'), tx('Bereich'), <Square />, () => onShape('card'))
        : tool('checklist', tx('Aufgabenliste hinzufügen'), tx('Liste'), <CheckSquare2 />, props.onChecklist)}
      {team ? tool('step', tx('Schritt hinzufügen'), tx('Schritt'), <Workflow />, () => onShape('step'))
        : tool('image', tx('Bild hinzufügen'), tx('Bild'), <Image />, props.onImage)}
      {props.onColumn && tool('column', tx('Spalte hinzufügen'), tx('Spalte'), <Columns2 />, props.onColumn)}
      <hr />
      {tool('decision', tx('Entscheidung hinzufügen'), tx('Raute'), <Diamond />, () => onShape('decision'))}
      {!team && tool('line', tx('Linie zeichnen'), tx('Linie'), <Minus />, props.onLine, !props.lineDisabled)}
      <button className={prefix + '-tool-connect'} type="button" aria-pressed={props.connecting} disabled={props.connectDisabled} onClick={props.onConnect}
        title={tx('Zwei Elemente verbinden')}><Link2 /><span>{tx('Verbinden')}</span></button>
      <hr />
      <button ref={trigger} className={prefix + '-tool-add'} type="button" disabled={!adding} aria-label={tx('Elemente hinzufügen')}
        aria-expanded={open} aria-controls={paletteId} title={tx('Alle Elemente')} onClick={() => onOpenChange(!open)}><Plus /><span>{tx('Mehr')}</span></button>
    </div>
    {open && <div ref={palette} id={paletteId} className={'sketch-palette ' + paletteId} role="group" aria-label={tx('Weitere Whiteboard-Elemente')}
      onDragStart={(event) => { event.currentTarget.classList.add('is-dragging'); }}
      onDragEnd={(event) => { event.currentTarget.classList.remove('is-dragging'); }}>
      <div className="sketch-palette-heading"><strong>{tx('Elemente')}</strong><button type="button" aria-label={tx('Elementauswahl schließen')} onClick={close}><X size={16} /></button></div>
      <p>{tx('Per Klick in die Mitte setzen oder direkt auf die Fläche ziehen.')}</p>
      {props.children}
    </div>}
  </div>;
}
