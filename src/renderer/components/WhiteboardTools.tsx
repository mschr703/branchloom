import type { ShortcutId } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare2, Columns2, Diamond, Image, Keyboard, Minus, Plus, Spline, Square, SquareDashedMousePointer, StickyNote, TextCursorInput, Workflow, X } from 'lucide-react';
import type { WhiteboardNodeShape } from '../../shared/types';
import { useWhiteboardHints } from './whiteboard-tool-language';
import { ShortcutKeys, useKeyHints } from './ShortcutKeys';
import { openWhiteboardKeys } from './WhiteboardShortcuts';
import './whiteboard-tools.css';

type Tool = 'column' | 'note' | 'text' | 'decision' | 'image' | 'checklist' | 'line' | 'card' | 'step';
type Common = {
  dragType: string; disabled: boolean; open: boolean; onOpenChange: (open: boolean) => void;
  onShape: (shape: WhiteboardNodeShape) => void; children: ReactNode;
  connectDisabled: boolean; onConnect: () => void; connecting: boolean;
  selection: ReactNode;
};
type ToolProps = Common & ({
  team: true; onColumn?: () => void;
} | {
  team?: false; drawing: boolean; lineDisabled: boolean; onLine: () => void; onChecklist: () => void; onImage: () => void; onColumn?: () => void;
});

export function WhiteboardSelectAll({ total, selected, onSelect, onClear, team }: {
  total: number; selected: number; onSelect?: () => void; onClear?: () => void; team?: boolean;
}) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const all = total > 0 && selected === total;
  const label = all && onClear ? tx('Auswahl aufheben') : tx('Alle auswählen');
  const title = !total ? hints.empty : label + (all && onClear ? '' : hint('wb:selectAll'));
  const [rail, setRail] = useState<Element | null>(null);
  // An empty board keeps the button reachable and answers with the reason instead of staying silent.
  return <><button type="button" className={team ? 'team-wb-select-all' : 'wb-select-all'}
    disabled={total > 0 && !onSelect} aria-disabled={!total || undefined} title={title} aria-keyshortcuts={aria('wb:selectAll')}
    aria-label={label} aria-description={!total ? hints.empty : selected ? hints.selected + ' · ' + selected : undefined}
    aria-pressed={all} onBlur={() => setRail(null)}
    onClick={event => { if (!total) setRail(event.currentTarget.closest('.sketch-tools')); else if (all && onClear) onClear(); else onSelect?.(); }}>
    <SquareDashedMousePointer aria-hidden="true" />
    {selected ? <span>{selected + ' / ' + total}</span>
      : <><span className="sketch-select-name">{label}</span><span className="sketch-select-short" aria-hidden="true">{hints.all}</span></>}
  </button>{!total && rail && createPortal(<p className="sketch-rail-hint" role="status">{hints.empty}</p>, rail)}</>;
}

export function WhiteboardTools(props: ToolProps) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const { team, open, onOpenChange, disabled, dragType, onShape } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const prefix = team ? 'team-wb' : 'wb';
  const language = useUiLanguage();
  const { hint, aria } = useKeyHints();
  const keys: Partial<Record<Tool, ShortcutId>> = { note: 'wb:note', text: 'wb:text', column: 'wb:column', checklist: 'wb:list', line: 'wb:line' };
  const adding = !disabled && !props.connecting && (team || !props.drawing);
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
    const key = keys[id];
    return <button key={id} type="button" className={prefix + '-tool-shortcut'} data-tool={id} disabled={!enabled}
      title={name + (key ? hint(key) : '') + tx(' · klicken oder ziehen')} aria-keyshortcuts={key && aria(key)} aria-label={name} aria-pressed={id === 'line' && !team ? props.drawing : undefined}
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
      {props.selection}
      <button className={prefix + '-tool-connect'} type="button" aria-pressed={props.connecting} disabled={props.connectDisabled} onClick={props.onConnect}
        aria-keyshortcuts={aria('wb:connect')} aria-label={tx('Verbinden')} title={tx('Verbinden') + hint('wb:connect') + ' · ' + hints.connect}><Spline /><span>{tx('Verbinden')}</span></button>
      <button ref={trigger} className={prefix + '-tool-add'} type="button" disabled={!adding} aria-label={tx('Elemente hinzufügen')}
        aria-expanded={open} aria-controls={paletteId} title={tx('Elemente hinzufügen')} onClick={() => onOpenChange(!open)}><Plus /><span>{tx('Mehr')}</span></button>
      <hr />
      {tool('note', tx('Notiz hinzufügen'), tx('Notiz'), <StickyNote />, () => onShape('note'))}
      {tool('text', tx('Text hinzufügen'), tx('Text'), <TextCursorInput />, () => onShape('text'))}
      {team ? tool('card', tx('Bereich hinzufügen'), tx('Bereich'), <Square />, () => onShape('card'))
        : tool('checklist', tx('Aufgabenliste hinzufügen'), tx('Liste'), <CheckSquare2 />, props.onChecklist)}
      {team ? tool('step', tx('Schritt hinzufügen'), tx('Schritt'), <Workflow />, () => onShape('step'))
        : tool('image', tx('Bild hinzufügen'), tx('Bild'), <Image />, props.onImage)}
      {props.onColumn && tool('column', tx('Spalte hinzufügen'), tx('Spalte'), <Columns2 />, props.onColumn)}
      {tool('decision', tx('Entscheidung hinzufügen'), tx('Raute'), <Diamond />, () => onShape('decision'))}
      {!team && tool('line', tx('Linie zeichnen'), tx('Linie'), <Minus />, props.onLine, !props.lineDisabled && !props.connecting)}
    </div>
    {open && <div ref={palette} id={paletteId} className={'sketch-palette ' + paletteId} role="group" aria-label={tx('Weitere Whiteboard-Elemente')}
      onDragStart={(event) => { event.currentTarget.classList.add('is-dragging'); }}
      onDragEnd={(event) => { event.currentTarget.classList.remove('is-dragging'); }}>
      <div className="sketch-palette-heading"><strong>{tx('Elemente')}</strong><button type="button" aria-label={tx('Elementauswahl schließen')} onClick={close}><X size={16} /></button></div>
      <p>{tx('Per Klick in die Mitte setzen oder direkt auf die Fläche ziehen.')}</p>
      {props.children}
      <button type="button" className="sketch-key-help" onClick={event => {
        close(); openWhiteboardKeys(event.currentTarget);
      }}><Keyboard size={16} aria-hidden="true" />{tx('Tastenkürzel')}<ShortcutKeys id="wb:help" language={language} /></button>
    </div>}
  </div>;
}
