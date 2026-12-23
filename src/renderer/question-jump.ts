import { useEffect, useRef, useSyncExternalStore } from 'react';

const KEY = 'branchloom:jump-to-question';
const CHANGED = 'branchloom:jump-to-question-changed';
const CHECK_EVERY = 3_000;
/** The person counts as busy for this long after a key, a click or scrolling. */
const QUIET_FOR = 4_000;

export interface JumpQuestion { id: string; projectId: string; title: string }

/** The choice stays in this window profile and is never part of a project or team. */
function read(): boolean {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}
export function setQuestionJump(enabled: boolean): void {
  try { if (enabled) localStorage.setItem(KEY, 'on'); else localStorage.removeItem(KEY); } catch { return; }
  window.dispatchEvent(new Event(CHANGED));
}
function subscribe(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  return () => window.removeEventListener(CHANGED, changed);
}
export const useQuestionJumpChoice = (): boolean => useSyncExternalStore(subscribe, read, () => false);

/** A field with the focus may hold a half-finished thought, however long ago the last key was. */
function occupied(): boolean {
  const focus = document.activeElement;
  return Boolean(focus?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'))
    || Boolean(document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"]'));
}

/**
 * Goes to an agent whose question is recorded and can still be answered. Each question gets one attempt. The next one
 * follows only after the shown one is settled, and nothing moves while the person types or works in a dialog.
 */
export function useQuestionJump(jump: (question: JumpQuestion) => boolean): void {
  const enabled = useQuestionJumpChoice();
  const latest = useRef(jump);
  latest.current = jump;
  useEffect(() => {
    if (!enabled) return;
    let active = true, shown: string | null = null, seen: Set<string> | null = null, touched = Date.now();
    const touch = () => { touched = Date.now(); };
    const signals = ['keydown', 'input', 'compositionupdate', 'pointerdown', 'pointerup', 'wheel'] as const;
    for (const signal of signals) window.addEventListener(signal, touch, { capture: true, passive: true });
    const check = async () => {
      if (document.hidden) return;
      const overview = await window.studio.deviceRuns().catch(() => null);
      if (!active || !overview) return;
      const open = overview.running.flatMap(run => run.kind === 'session' && run.question && !run.stopping
        ? [{ id: run.question.id, askedAt: run.question.askedAt, projectId: run.projectId, title: run.title ?? '' }] : [])
        .sort((left, right) => left.askedAt.localeCompare(right.askedAt));
      // Whatever was open when this was switched on is already known.
      if (!seen) { seen = new Set(open.map(item => item.id)); return; }
      if (open.some(item => item.id === shown) || occupied() || Date.now() - touched < QUIET_FOR) return;
      const next = open.find(item => !seen!.has(item.id));
      if (!next) return;
      seen.add(next.id);
      if (latest.current({ id: next.id, projectId: next.projectId, title: next.title })) shown = next.id;
    };
    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY);
    return () => {
      active = false;
      window.clearInterval(timer);
      for (const signal of signals) window.removeEventListener(signal, touch, { capture: true });
    };
  }, [enabled]);
}
