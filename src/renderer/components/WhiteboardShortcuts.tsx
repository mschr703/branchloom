import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Keyboard, Maximize2, Redo2, Scan, SquareDashedMousePointer, Undo2 } from 'lucide-react';
import { isShortcut } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import { ShortcutKeys, useKeyHints } from './ShortcutKeys';
import { useWhiteboardHints } from './whiteboard-tool-language';

// React Flow interprets numeric padding in pixels. Leave room on every side, even in a narrow pane.
// The tools stand on the left edge of the canvas and the zoom controls below.
export const whiteboardFit = { padding: { top: '8%', right: '8%', bottom: '62px', left: '88px' }, maxZoom: 1 } as const;
/** For going to single boxes. The edge of the canvas stays free, and one box does not fill the screen. */
export const whiteboardFocus = { padding: { top: '12%', right: '12%', bottom: '72px', left: '96px' }, maxZoom: 1.15 } as const;

const commands = ['selectAll', 'fit', 'note', 'text', 'column', 'list', 'line', 'connect', 'undo', 'redo', 'full'] as const;
type Actions = { [command in typeof commands[number] | 'escape']?: () => void };

export function openWhiteboardKeys(from: Element) {
  from.closest('.wb-view,.team-shared-whiteboard')?.querySelector<HTMLButtonElement>('.wb-key-trigger')?.click();
}

/** Taking a change back or bringing it again. */
export const isWhiteboardStep = (event: Parameters<typeof isShortcut>[1]) => isShortcut('wb:undo', event) || isShortcut('wb:redo', event);

type KeyPress = Pick<KeyboardEvent, 'target' | 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'
  | 'defaultPrevented' | 'preventDefault' | 'stopPropagation'>;

function runKey(event: KeyPress, view: Element, actions: Actions) {
  const { target } = event;
  if (event.defaultPrevented || event.repeat || !(target instanceof Element) ||
    target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=dialog],.sketch-palette,.wb-inspector,.team-wb-inspector,.wb-board-map')) return;
  const command = commands.find(name => isShortcut(`wb:${name}`, event));
  // From the tray, only the card it has just placed can go back. The other keys mean the canvas.
  if (target.closest(command === 'undo' ? '.wb-inbox:not([data-placed])' : '.wb-inbox')) return;
  const action = command ? actions[command] : isShortcut('wb:help', event) ? () => openWhiteboardKeys(view)
    : event.key === 'Escape' && !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) ? actions.escape : undefined;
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
    // Its conversation stands elsewhere on the page. What was applied there can be taken back from there.
    let inUse: 'canvas' | 'talk' | undefined;
    const talk = (target: EventTarget | null) => target instanceof Element
      && Boolean(target.closest('.wb-chat-private') ?? (target.matches('.project-chat-layer') && target.querySelector('.wb-chat-private')));
    const visit = ({ target }: Event) => { inUse = view.current?.contains(target as Node) ? 'canvas' : talk(target) ? 'talk' : undefined; };
    function key(event: KeyboardEvent) {
      const from = event.target === document.body ? inUse : talk(event.target) ? 'talk' : undefined;
      if (from && (from === 'canvas' || isWhiteboardStep(event)) && latest.current.enabled && view.current && !event.isComposing
        && !document.querySelector('dialog[open]:not(.project-chat-layer),[aria-modal=true]')) runKey(event, view.current, latest.current.actions);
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
  const language = useUiLanguage();
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const hide = () => setOpen(false);
  useEffect(() => {
    function away(event: PointerEvent) { if (!root.current?.contains(event.target as Node)) hide(); }
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  const names: Record<typeof commands[number], string> = {
    selectAll: tx('Alle Boxen auswählen'), fit: tx('Alles einpassen'), note: tx('Notiz hinzufügen'), text: tx('Text hinzufügen'),
    column: tx('Spalte hinzufügen'), list: tx('Aufgabenliste hinzufügen'), line: tx('Linie zeichnen'), connect: tx('Verbinden'),
    undo: hints.undo, redo: hints.redo, full: hints.full,
  };
  return <div ref={root} className="wb-key-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hide();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault(); event.stopPropagation(); hide(); trigger.current?.focus();
    }
  }}>
    <button ref={trigger} className="wb-key-trigger" type="button" aria-expanded={open}
      title={tx('Tastenkürzel') + hint('wb:help')} aria-keyshortcuts={aria('wb:help')} aria-label={tx('Tastenkürzel')} onClick={() => {
        trigger.current?.focus({ preventScroll: true });
        setOpen(value => !value);
      }}><Keyboard size={18}/></button>
    <div hidden={!open} className="wb-key-list" role="group" aria-label={tx('Tastenkürzel')}>
      <strong>{tx('Tastenkürzel')}</strong>
      {commands.filter(id => (!team || !['list', 'line'].includes(id)) && (steps || !['undo', 'redo'].includes(id))).map(id =>
        <button type="button" key={id} disabled={!actions[id]} onClick={() => {
          hide(); trigger.current?.focus({ preventScroll: true }); actions[id]?.();
        }}>{id === 'fit' ? <Scan size={15}/> : id === 'selectAll' ? <SquareDashedMousePointer size={15}/>
          : id === 'undo' ? <Undo2 size={15}/> : id === 'redo' ? <Redo2 size={15}/> : id === 'full' ? <Maximize2 size={15}/> : null}
          <span>{names[id]}</span><ShortcutKeys id={`wb:${id}`} language={language} /></button>)}
    </div>
  </div>;
}
