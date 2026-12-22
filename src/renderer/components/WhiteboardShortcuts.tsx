import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Keyboard, Scan, SquareDashedMousePointer } from 'lucide-react';
import { useWorkspaceText } from '../workspace-language';

// React Flow interprets numeric padding in pixels. Leave room on every side, even in a narrow pane.
export const whiteboardFit = { padding: '8%', maxZoom: 1 } as const;

type Actions = {
  selectAll?: () => void; fit: () => void; note?: () => void; text?: () => void; column?: () => void;
  list?: () => void; line?: () => void; connect?: () => void; escape?: () => void;
};

export function openWhiteboardKeys(from: Element) {
  from.closest('.wb-view,.team-shared-whiteboard')?.querySelector<HTMLButtonElement>('.wb-key-trigger')?.click();
}

// Scope single-key commands to the focused whiteboard, leaving text, dialogs and the project chat alone.
export function whiteboardKey(event: KeyboardEvent<HTMLElement>, actions: Actions) {
  const target = event.target;
  if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.altKey ||
    !(target instanceof Element) || !event.currentTarget.contains(target) ||
    target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=dialog],.sketch-palette,.wb-inspector,.team-wb-inspector,.wb-board-map')) return;
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  const commands: Record<string, (() => void) | undefined> = {
    n: actions.note, t: actions.text, c: actions.column, l: actions.line, v: actions.connect, f: actions.fit, k: actions.list, escape: actions.escape,
  };
  const action = ctrl ? (key === 'a' && !event.shiftKey ? actions.selectAll : undefined)
    : key === '?' ? () => openWhiteboardKeys(event.currentTarget)
      : !event.shiftKey && Object.hasOwn(commands, key) ? commands[key] : undefined;
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  action();
}

export function WhiteboardShortcuts({ actions, team = false }: { actions: Actions; team?: boolean }) {
  const tx = useWorkspaceText();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const hide = () => setOpen(false);
  useEffect(() => {
    function away(event: PointerEvent) { if (!root.current?.contains(event.target as Node)) hide(); }
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  const rows: Array<[keyof Actions, string, string]> = [
    ['selectAll', 'Ctrl A', tx('Alle Boxen auswählen')], ['fit', 'F', tx('Alles einpassen')],
    ['note', 'N', tx('Notiz hinzufügen')], ['text', 'T', tx('Text hinzufügen')],
    ['column', 'C', tx('Spalte hinzufügen')], ['list', 'K', tx('Aufgabenliste hinzufügen')],
    ['line', 'L', tx('Linie zeichnen')], ['connect', 'V', tx('Verbinden')],
  ];
  return <div ref={root} className="wb-key-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hide();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault(); event.stopPropagation(); hide(); trigger.current?.focus();
    }
  }}>
    <button ref={trigger} className="wb-key-trigger" type="button" aria-expanded={open}
      title={tx('Tastenkürzel') + ' (?)'} aria-label={tx('Tastenkürzel')} onClick={() => {
        trigger.current?.focus({ preventScroll: true });
        setOpen(value => !value);
      }}><Keyboard size={18}/></button>
    <div hidden={!open} className="wb-key-list" role="group" aria-label={tx('Tastenkürzel')}>
      <strong>{tx('Tastenkürzel')}</strong>
      {rows.filter(([id]) => !team || (id !== 'list' && id !== 'line')).map(([id, key, label]) =>
        <button type="button" key={id} disabled={!actions[id]} onClick={() => {
          hide(); trigger.current?.focus({ preventScroll: true }); actions[id]?.();
        }}>{id === 'fit' ? <Scan size={15}/> : id === 'selectAll' ? <SquareDashedMousePointer size={15}/> : null}
          <span>{label}</span><kbd>{key}</kbd></button>)}
    </div>
  </div>;
}
