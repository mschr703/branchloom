import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Keyboard, Redo2, Scan, SquareDashedMousePointer, Undo2 } from 'lucide-react';
import { useWorkspaceText } from '../workspace-language';
import { useWhiteboardHints } from './whiteboard-tool-language';

// React Flow interprets numeric padding in pixels. Leave room on every side, even in a narrow pane.
export const whiteboardFit = { padding: '8%', maxZoom: 1 } as const;

type Actions = {
  selectAll?: () => void; fit: () => void; note?: () => void; text?: () => void; column?: () => void;
  list?: () => void; line?: () => void; connect?: () => void; escape?: () => void; undo?: () => void; redo?: () => void;
};

export function openWhiteboardKeys(from: Element) {
  from.closest('.wb-view,.team-shared-whiteboard')?.querySelector<HTMLButtonElement>('.wb-key-trigger')?.click();
}

type KeyPress = Pick<KeyboardEvent, 'target' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'
  | 'defaultPrevented' | 'preventDefault' | 'stopPropagation'>;

function runKey(event: KeyPress, view: Element, actions: Actions) {
  const { target } = event;
  if (event.defaultPrevented || event.repeat || event.altKey || !(target instanceof Element) ||
    target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=dialog],.sketch-palette,.wb-inspector,.team-wb-inspector,.wb-board-map')) return;
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  const commands: Record<string, (() => void) | undefined> = {
    n: actions.note, t: actions.text, c: actions.column, l: actions.line, v: actions.connect, f: actions.fit, k: actions.list, escape: actions.escape,
  };
  const action = ctrl ? (key === 'z' ? event.shiftKey ? actions.redo : actions.undo
    : event.shiftKey ? undefined : key === 'a' ? actions.selectAll : key === 'y' ? actions.redo : undefined)
    : key === '?' ? () => openWhiteboardKeys(view)
      : !event.shiftKey && Object.hasOwn(commands, key) ? commands[key] : undefined;
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  action();
}

/** Scope the keys to the whiteboard used last, leaving text, dialogs and the project chat alone. */
export function useWhiteboardKeys(actions: Actions, enabled = true) {
  const view = useRef<HTMLElement | null>(null);
  const latest = useRef({ actions, enabled });
  useLayoutEffect(() => { latest.current = { actions, enabled }; });
  useEffect(() => {
    // Removing or dragging a box drops the focus to the page. The whiteboard is then still the place in use.
    let inUse = false;
    const visit = (event: Event) => { inUse = Boolean(view.current?.contains(event.target as Node)); };
    function key(event: KeyboardEvent) {
      if (inUse && latest.current.enabled && view.current && event.target === document.body && !event.isComposing
        && !document.querySelector('dialog[open],[aria-modal=true]')) runKey(event, view.current, latest.current.actions);
    }
    document.addEventListener('pointerdown', visit, true);
    document.addEventListener('focusin', visit, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', visit, true);
      document.removeEventListener('focusin', visit, true);
      document.removeEventListener('keydown', key);
    };
  }, []);
  return {
    ref: useCallback((element: HTMLElement | null) => { view.current = element; }, []),
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (enabled && !event.nativeEvent.isComposing && event.currentTarget.contains(event.target as Node)) runKey(event, event.currentTarget, actions);
    },
  };
}

export function WhiteboardShortcuts({ actions, team = false, steps = !team }: { actions: Actions; team?: boolean; steps?: boolean }) {
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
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
    ['undo', 'Ctrl Z', hints.undo], ['redo', 'Ctrl Shift Z', hints.redo],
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
      {rows.filter(([id]) => (!team || !['list', 'line'].includes(id)) && (steps || !['undo', 'redo'].includes(id))).map(([id, key, label]) =>
        <button type="button" key={id} disabled={!actions[id]} onClick={() => {
          hide(); trigger.current?.focus({ preventScroll: true }); actions[id]?.();
        }}>{id === 'fit' ? <Scan size={15}/> : id === 'selectAll' ? <SquareDashedMousePointer size={15}/>
          : id === 'undo' ? <Undo2 size={15}/> : id === 'redo' ? <Redo2 size={15}/> : null}
          <span>{label}</span><kbd>{key}</kbd></button>)}
    </div>
  </div>;
}
