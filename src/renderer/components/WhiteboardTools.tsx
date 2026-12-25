import type { ShortcutId } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare2, Columns2, Diamond, Image, Keyboard, Layers2, Minus, Plus, Spline, Square, SquareDashedMousePointer, StickyNote, TextCursorInput, Workflow, X } from 'lucide-react';
import type { WhiteboardNodeShape } from '../../shared/types';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import { useWhiteboardHints } from './whiteboard-tool-language';
import { ShortcutKeys, useKeyHints } from './ShortcutKeys';
import { useShortcuts } from '../shortcuts';
import { comboParts } from '../shortcut-language';
import { openWhiteboardKeys } from './WhiteboardShortcuts';
import './whiteboard-tools.css';

type Tool = 'column' | 'board' | 'note' | 'text' | 'decision' | 'image' | 'checklist' | 'line' | 'card' | 'step';
type Common = {
  dragType: string; disabled: boolean; open: boolean; onOpenChange: (open: boolean) => void;
  onShape: (shape: WhiteboardNodeShape) => void; children: ReactNode;
  connectDisabled: boolean; onConnect: () => void; connecting: boolean;
  selection: ReactNode;
  /** Makes a whiteboard inside this one. Left out where the project cannot hold any. */
  onBoard?: () => void; boardDisabled?: boolean;
};
type ToolProps = Common & ({
  team: true; onColumn?: () => void;
} | {
  team?: false; drawing: boolean; lineDisabled: boolean; onLine: () => void; onChecklist: () => void; onImage: () => void; onColumn?: () => void;
});

/** The key that works right now, drawn beside the name. It is no part of the text of the button. */
function useToolKeys() {
  const language = useUiLanguage();
  const keys = useShortcuts();
  return (id: ShortcutId) => { const [combo] = keys[id]; return combo ? comboParts(combo, language).join(' ') : undefined; };
}

export function WhiteboardSelectAll({ total, selected, onSelect, onClear, team }: {
  total: number; selected: number; onSelect?: () => void; onClear?: () => void; team?: boolean;
}) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const keyOf = useToolKeys();
  const all = total > 0 && selected === total;
  const label = all && onClear ? tx('Auswahl aufheben') : tx('Alle auswählen');
  const title = !total ? hints.empty : label + (all && onClear ? '' : hint('wb:selectAll'));
  const [rail, setRail] = useState<Element | null>(null);
  // An empty board keeps the button reachable and answers with the reason instead of staying silent.
  return <><button type="button" className={team ? 'team-wb-select-all' : 'wb-select-all'}
    disabled={total > 0 && !onSelect} aria-disabled={!total || undefined} title={title} aria-keyshortcuts={aria('wb:selectAll')}
    aria-label={label} aria-description={!total ? hints.empty : selected ? hints.selected + ' · ' + selected : undefined}
    aria-pressed={all} data-key={selected ? undefined : keyOf('wb:selectAll')} data-count={selected || undefined} onBlur={() => setRail(null)}
    onClick={event => { if (!total) setRail(event.currentTarget.closest('.sketch-tools')); else if (all && onClear) onClear(); else onSelect?.(); }}>
    <SquareDashedMousePointer aria-hidden="true" />
    <span className="sketch-name">{selected ? selected + ' / ' + total : label}</span>
  </button>{!total && rail && createPortal(<p className="sketch-rail-hint" role="status">{hints.empty}</p>, rail)}</>;
}

export function WhiteboardTools(props: ToolProps) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const levels = useWhiteboardLevelText();
  const { team, open, onOpenChange, disabled, dragType, onShape } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const prefix = team ? 'team-wb' : 'wb';
  const language = useUiLanguage();
  const { hint, aria } = useKeyHints();
  const keyOf = useToolKeys();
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
      data-key={key && keyOf(key)} title={name + (key ? hint(key) : '') + tx(' · klicken oder ziehen')} aria-keyshortcuts={key && aria(key)} aria-label={name} aria-pressed={id === 'line' && !team ? props.drawing : undefined}
      draggable={enabled} onDragStart={(event) => { event.dataTransfer.setData(dragType, id); event.dataTransfer.effectAllowed = 'copy'; }}
      onClick={onClick}>{icon}<span className="sketch-name">{label}</span></button>;
  }
  return <div className={team ? 'sketch-tools team-wb-toolbar' : 'sketch-tools wb-shape-rail'} role="group"
    aria-label={team ? tx('Whiteboard-Werkzeuge') : tx('Formenbibliothek')}
    // An open rail or palette would lie over the place the tool is on its way to.
    onDragStart={event => event.currentTarget.classList.add('is-dragging')} onDragEnd={event => event.currentTarget.classList.remove('is-dragging')}
    onKeyDown={(event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.target === trigger.current && event.key === 'ArrowDown' && open) {
        event.preventDefault(); palette.current?.querySelector<HTMLButtonElement>('button[draggable="true"]')?.focus();
      }
    }}>
    <div className="sketch-rail"><div className="sketch-shortcuts"
      // The next stroke often begins right beside the symbols, so the names step aside. A key press has no pointer in the way.
      onClick={event => { if (event.detail) event.currentTarget.classList.add('is-chosen'); }}
      onPointerLeave={event => event.currentTarget.classList.remove('is-chosen')}>
      {props.selection}
      <button className={prefix + '-tool-connect'} type="button" aria-pressed={props.connecting} disabled={props.connectDisabled} onClick={props.onConnect}
        data-key={keyOf('wb:connect')} aria-keyshortcuts={aria('wb:connect')} aria-label={tx('Verbinden')}
        title={tx('Verbinden') + hint('wb:connect') + ' · ' + hints.connect}><Spline /><span className="sketch-name">{tx('Verbinden')}</span></button>
      <hr />
      {tool('note', tx('Notiz hinzufügen'), tx('Notiz'), <StickyNote />, () => onShape('note'))}
      {tool('text', tx('Text hinzufügen'), tx('Text'), <TextCursorInput />, () => onShape('text'))}
      {team ? tool('card', tx('Box hinzufügen'), tx('Box'), <Square />, () => onShape('card'))
        : tool('checklist', tx('Aufgabenliste hinzufügen'), tx('Liste'), <CheckSquare2 />, props.onChecklist)}
      {team ? tool('step', tx('Schritt hinzufügen'), tx('Schritt'), <Workflow />, () => onShape('step'))
        : tool('image', tx('Bild hinzufügen'), tx('Bild'), <Image />, props.onImage)}
      {props.onColumn && tool('column', tx('Spalte hinzufügen'), tx('Spalte'), <Columns2 />, props.onColumn)}
      {props.onBoard && tool('board', levels.add, levels.board, <Layers2 />, props.onBoard, adding && !props.boardDisabled)}
      {tool('decision', tx('Entscheidung hinzufügen'), tx('Raute'), <Diamond />, () => onShape('decision'))}
      {!team && tool('line', tx('Linie zeichnen'), tx('Linie'), <Minus />, props.onLine, !props.lineDisabled && !props.connecting)}
      <hr />
      <button ref={trigger} className={prefix + '-tool-add'} type="button" disabled={!adding} aria-label={tx('Elemente hinzufügen')}
        aria-expanded={open} aria-controls={paletteId} title={tx('Elemente hinzufügen')} onClick={() => onOpenChange(!open)}><Plus /><span className="sketch-name">{tx('Mehr')}</span></button>
    </div></div>
    {open && <div ref={palette} id={paletteId} className={'sketch-palette ' + paletteId} role="group" aria-label={tx('Weitere Whiteboard-Elemente')}>
      <div className="sketch-palette-heading"><strong>{tx('Elemente')}</strong><button type="button" aria-label={tx('Elementauswahl schließen')} onClick={close}><X size={16} /></button></div>
      <p>{tx('Per Klick in die Mitte setzen oder direkt auf die Fläche ziehen.')}</p>
      {props.children}
      <button type="button" className="sketch-key-help" onClick={event => {
        close(); openWhiteboardKeys(event.currentTarget);
      }}><Keyboard size={16} aria-hidden="true" />{tx('Tastenkürzel')}<ShortcutKeys id="wb:help" language={language} /></button>
    </div>}
  </div>;
}
