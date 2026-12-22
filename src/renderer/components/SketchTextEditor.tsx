import { useCallback, useRef, useState, type RefObject } from 'react';
import type { Node, OnNodesChange, ReactFlowInstance } from '@xyflow/react';

type TextFields = { title: string; description: string };
type Editor = HTMLTextAreaElement | HTMLInputElement;

export function noteText({ title, description }: TextFields) {
  return description ? title + '\n' + description : title;
}
export function noteFields(value: string): TextFields {
  const [first = '', ...rest] = value.replace(/\r\n?/g, '\n').split('\n');
  if (first.length > 120) rest.unshift(first.slice(120));
  return { title: first.slice(0, 120), description: rest.join('\n').slice(0, 2000) };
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
  const continueEditing = (id: string) => {
    const field = input.current;
    if (!field || field !== document.activeElement) return;
    caret.current = [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length];
    setEditing(id);
  };
  const focusEditor = useCallback((field: Editor | null) => {
    input.current = field;
    if (!field) return;
    const resume = caret.current;
    caret.current = null;
    const previous = document.activeElement;
    const wrap = field.closest('.react-flow');
    const box = field.closest('.react-flow__node');
    let frame = 0;
    let attempts = 0;
    function reveal() {
      if (!field?.isConnected) return;
      if (document.activeElement !== previous && document.activeElement !== document.body && document.activeElement !== field) return;
      // React Flow hides unmeasured nodes. The browser ignores focus until
      // measurement completes, which can take more than one frame.
      if (box && getComputedStyle(box).visibility === 'hidden' && attempts++ < 15) {
        frame = requestAnimationFrame(reveal);
        return;
      }
      field.focus({ preventScroll: true });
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
    }
    reveal();
    return () => {
      if (input.current === field) input.current = null;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [flow]);
  return { editing, setEditing, focusEditor, continueEditing, onNodesChange, measured, moving };
}

export function SketchTextEditor({ value, multiline, readOnly, onChange, onFinish, focusEditor }: {
  value: TextFields; multiline: boolean; readOnly?: boolean; onChange: (fields: TextFields) => void; onFinish: () => void;
  focusEditor: (field: Editor | null) => void;
}) {
  return <textarea className="sketch-text-editor nodrag nopan nowheel" aria-label={multiline ? 'Notiz bearbeiten' : 'Beschriftung bearbeiten'}
    rows={multiline ? 3 : 1} maxLength={multiline ? 2121 : 120} readOnly={readOnly} ref={focusEditor}
    value={multiline ? noteText(value) : value.title}
    onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (!event.nativeEvent.isComposing && (event.key === 'Escape' || (event.key === 'Enter' && !multiline))) {
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.closest<HTMLElement>('.react-flow__node')?.focus({ preventScroll: true });
      }
    }}
    onBlur={onFinish}
    onChange={(event) => onChange(multiline ? noteFields(event.currentTarget.value)
      : { title: event.currentTarget.value.replace(/[\r\n]+/g, ' '), description: value.description })} />;
}
