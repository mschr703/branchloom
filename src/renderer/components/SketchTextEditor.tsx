import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from 'react';
import type { Node, OnNodesChange, ReactFlowInstance } from '@xyflow/react';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';

type TextFields = { title: string; description: string };
type Editor = HTMLTextAreaElement | HTMLInputElement;

function noteText({ title, description }: TextFields) {
  return description ? title + '\n' + description : title;
}
function noteFields(value: string): TextFields {
  const [first = '', ...rest] = value.replace(/\r\n?/g, '\n').split('\n');
  if (first.length > 120) rest.unshift(first.slice(120));
  return { title: first.slice(0, 120), description: rest.join('\n').slice(0, 2000) };
}

/** React Flow hides unmeasured nodes. The browser ignores focus until
 * measurement completes, which can take more than one frame.
 * Whoever went on to something else meanwhile keeps their focus. */
export function focusWhenShown(field: Editor, focused: () => void) {
  const previous = document.activeElement;
  const box = field.closest('.react-flow__node');
  let frame = 0;
  let attempts = 0;
  function reveal() {
    if (!field.isConnected) return;
    if (document.activeElement !== previous && document.activeElement !== document.body && document.activeElement !== field) return;
    if (box && getComputedStyle(box).visibility === 'hidden' && attempts++ < 15) {
      frame = requestAnimationFrame(reveal);
      return;
    }
    field.focus({ preventScroll: true });
    focused();
  }
  reveal();
  return () => cancelAnimationFrame(frame);
}

// The new box and the confirmed draft have different IDs. Only transfer focus
// if the user was still typing on the canvas when the save finished.
export function useSketchEditor(flow: RefObject<ReactFlowInstance | null>, draftId: string, changeSaved: OnNodesChange) {
  // Temporary nodes are appended to (and deliberately absent from) the
  // persisted list. Retain their measurements or React Flow keeps them hidden.
  const [measured, setMeasured] = useState<Node['measured']>();
  const [moving, setMoving] = useState<Node['position']>();
  const onNodesChange: OnNodesChange = useCallback((changes) => {
    for (const change of changes.getForNode(draftId)) {
      if (change.type === 'dimensions') setMeasured(change.dimensions);
      if (change.type === 'position') setMoving(change.dragging ? change.position : undefined);
    }
    changeSaved(changes);
  }, [draftId, changeSaved]);

  const [editing, setEditing] = useState('');
  const input = useRef<Editor | null>(null);
  const caret = useRef<[number, number] | null>(null);
  const [typed, setTyped] = useState('');
  const continueEditing = (id: string) => {
    const field = input.current;
    if (!field || field !== document.activeElement) return;
    setTyped(field.value);
    caret.current = [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length];
    setEditing(id);
  };
  /** The name a new item came with can be typed over. */
  const editAll = (id: string, text: string) => { caret.current = [0, text.length]; setEditing(id); };
  const focusEditor = useCallback((field: Editor | null) => {
    input.current = field;
    if (!field) return;
    const resume = caret.current;
    caret.current = null;
    const wrap = field.closest('.react-flow');
    const box = field.closest('.react-flow__node');
    const stop = focusWhenShown(field, () => {
      if (resume) field.setSelectionRange(...resume);
      if (!flow.current || !wrap || !box || resume) return;
      // Leave the model coordinates untouched, even when details open.
      const area = wrap.getBoundingClientRect();
      const bounds = box.getBoundingClientRect();
      if (!area.width || !bounds.width) return;
      const view = flow.current.getViewport();
      // Refocusing after autosave must never undo a deliberate zoom-out. Pan
      // an offscreen field into view and shrink only if it cannot otherwise fit.
      const ratio = Math.min(1, (area.width - 32) / bounds.width, (area.height - 32) / bounds.height);
      if (ratio <= 0) return;
      const dx = Math.max(16, Math.min(bounds.left - area.left + (1 - ratio) * bounds.width / 2, area.width - 16 - bounds.width * ratio)) - (bounds.left - area.left);
      const dy = Math.max(16, Math.min(bounds.top - area.top + (1 - ratio) * bounds.height / 2, area.height - 16 - bounds.height * ratio)) - (bounds.top - area.top);
      if (dx || dy || ratio !== 1) void flow.current.setViewport({
        x: view.x + dx + (bounds.left - area.left - view.x) * (1 - ratio),
        y: view.y + dy + (bounds.top - area.top - view.y) * (1 - ratio),
        zoom: view.zoom * ratio,
      });
    });
    return () => {
      if (input.current === field) input.current = null;
      stop();
    };
  }, [flow]);
  return { editing, setEditing, focusEditor, continueEditing, editAll, typed, onNodesChange, measured, moving };
}

/** What stands in a field while it is being written. The canvas draws a box again a moment after each key, and a saved note
 * has no empty last line. Neither may take away what was just typed. A text from elsewhere, such as undo, is shown at once. */
function useTypedText(given: string, kept: (text: string) => string, typed?: string) {
  const [text, setText] = useState(() => typed !== undefined && kept(typed) === given ? typed : given);
  const sent = useRef<string[]>([]);
  const before = useRef(given);
  useLayoutEffect(() => {
    if (before.current === given) return;
    before.current = given;
    const own = sent.current.indexOf(given);
    if (own >= 0) sent.current.splice(0, own + 1);
    else { sent.current = []; setText(given); }
  }, [given]);
  return [text, (next: string) => { setText(next); sent.current.push(kept(next)); }] as const;
}

const keptNote = (text: string) => noteText(noteFields(text));
const keptTitle = (text: string) => text.replace(/[\r\n]+/g, ' ');

/** A note is one text to write in and a title with a description to store. */
export function NoteText({ value, onChange, typed, ...field }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & {
  value: TextFields; onChange: (fields: TextFields) => void; /** What stood in the field this one takes over from. */ typed?: string;
}) {
  const [text, write] = useTypedText(noteText(value), keptNote, typed);
  return <textarea maxLength={2121} {...field} value={text} onChange={event => { write(event.currentTarget.value); onChange(noteFields(event.currentTarget.value)); }} />;
}

function TitleText({ value, onChange, typed, ...field }: ComponentProps<typeof NoteText>) {
  const [text, write] = useTypedText(value.title, keptTitle, typed);
  return <textarea maxLength={120} {...field} value={text} onChange={event => {
    const title = keptTitle(event.currentTarget.value);
    write(title); onChange({ title, description: value.description });
  }} />;
}

export function SketchTextEditor({ value, multiline, readOnly, onChange, onFinish, focusEditor, typed }: {
  value: TextFields; multiline: boolean; readOnly?: boolean; typed?: string; onChange: (fields: TextFields) => void; onFinish: () => void;
  focusEditor: (field: Editor | null) => void;
}) {
  const t = useWhiteboardPhrases();
  const Field = multiline ? NoteText : TitleText;
  return <Field className="sketch-text-editor nodrag nopan nowheel" aria-label={t(multiline ? 'Notiz bearbeiten' : 'Beschriftung bearbeiten')}
    rows={multiline ? 3 : 1} readOnly={readOnly} ref={focusEditor} value={value} typed={typed} onChange={onChange}
    onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (!event.nativeEvent.isComposing && (event.key === 'Escape' || (event.key === 'Enter' && !multiline))) {
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.closest<HTMLElement>('.react-flow__node')?.focus({ preventScroll: true });
      }
    }}
    onBlur={onFinish} />;
}
