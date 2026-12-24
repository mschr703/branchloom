import { useEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Node, ReactFlowInstance } from '@xyflow/react';
import { motionTime } from './whiteboard-motion';

type Look = Record<string, string | number>;
interface Part { element: HTMLElement; look: () => Look }
interface Motion { progress: number; travel: number; animations: Animation[]; frame: number }
type Flow = RefObject<Pick<ReactFlowInstance<Node>, 'getViewport' | 'setViewport'> | null>;

const LONGEST = 240;
/** The animations are only a ruler for the progress, so their length is free. */
const RULER = 1000;
/** Pixels per millisecond from which a pull counts as a flick. */
const FLICK = .4;
/** An own key press inside these belongs to them. */
const KEEPS_ESCAPE = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[role=menu],.project-chat-layer,'
  + '.react-flow__node.selected,.react-flow__edge.selected';

const px = (value: number) => value + 'px';
const paddings = (element: HTMLElement): Look => {
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(element);
  return { paddingTop, paddingRight, paddingBottom, paddingLeft };
};

/** The whiteboard takes the place of the navigation around it. The page itself stays, so a draft, the chat and every
 * dialog go on working. `data-wb-full` on the app shell is the state, whiteboard-full.css says what it looks like. */
function createFull(canvas: RefObject<HTMLElement | null>, flow: Flow) {
  const watchers = new Set<() => void>();
  let on = false;
  let motion: Motion | null = null;

  const shell = () => canvas.current?.closest<HTMLElement>('.app-shell');
  function show(app: HTMLElement, full: boolean) {
    if (full) app.dataset.wbFull = 'on'; else delete app.dataset.wbFull;
  }

  /** What changes its size or place, read from the page. So nothing here repeats a number from the styles. */
  function parts(app: HTMLElement): { all: Part[]; workspace: HTMLElement } | null {
    const view = canvas.current?.closest<HTMLElement>('.wb-view,.team-shared-whiteboard');
    const area = view?.parentElement, heading = view?.querySelector<HTMLElement>('.wb-heading,.team-wb-heading');
    const workspace = canvas.current?.closest<HTMLElement>('.wb-workspace,.team-wb-workspace');
    if (!view || !area || !heading || !workspace) return null;
    const gone = () => app.dataset.wbFull === 'on', rect = (element: Element) => element.getBoundingClientRect();
    const away = (element: HTMLElement, side: 'marginLeft' | 'marginTop'): Part => {
      const size = side === 'marginLeft' ? element.offsetWidth : element.offsetHeight;
      return { element, look: () => ({ [side]: px(gone() ? -size : 0) }) };
    };
    const beside = getComputedStyle(app).flexDirection !== 'column';
    // Texts for screen readers stand between, but take no room.
    let above: Element = workspace.previousElementSibling ?? heading;
    while (above !== heading && getComputedStyle(above).position === 'absolute') above = above.previousElementSibling ?? heading;
    const names = heading.querySelectorAll<HTMLElement>(':scope > div:first-child:not(.wb-path-head),:scope > div > p');
    return { workspace, all: [
      ...[...app.querySelectorAll<HTMLElement>(':scope > .sidebar')].map(item => away(item, beside ? 'marginLeft' : 'marginTop')),
      ...[...app.querySelectorAll<HTMLElement>(':scope > .main-area > :is(.topbar,.mobile-workspace)')].map(item => away(item, 'marginTop')),
      { element: view, look: () => ({ paddingLeft: px(rect(workspace).left - rect(area).left), paddingRight: px(rect(area).right - rect(workspace).right) }) },
      { element: heading, look: () => ({ ...paddings(heading), rowGap: getComputedStyle(heading).rowGap, marginTop: px(rect(heading).top - rect(area).top), height: px(rect(heading).height) }) },
      ...[...names].map(element => ({ element, look: () => ({ height: px(element.offsetHeight), opacity: element.offsetHeight ? 1 : 0 }) })),
      { element: workspace, look: () => ({ marginTop: px(rect(workspace).top - rect(above).bottom),
        marginBottom: px(rect(area).bottom - rect(workspace).bottom) }) },
    ] };
  }

  /** Runs a change of the size. What lies in the middle of the canvas stays there. */
  function centred(change: () => void) {
    const surface = canvas.current, width = surface?.clientWidth ?? 0, height = surface?.clientHeight ?? 0;
    change();
    const wider = (surface?.clientWidth ?? 0) - width, higher = (surface?.clientHeight ?? 0) - height;
    if (!flow.current || !surface || !wider && !higher) return;
    const { x, y, zoom } = flow.current.getViewport();
    // In the same frame as the new size, or the boxes would tremble.
    flushSync(() => { void flow.current!.setViewport({ x: x + wider / 2, y: y + higher / 2, zoom }); });
  }

  /** Reads both ends within one frame and holds the page at the one it is on. */
  function begin(app: HTMLElement): Motion {
    if (motion) { cancelAnimationFrame(motion.frame); return motion; }
    const full = app.dataset.wbFull === 'on';
    show(app, false);
    const around = parts(app);
    const read = (state: boolean) => { show(app, state); return { looks: around?.all.map(part => part.look()) ?? [], top: around?.workspace.getBoundingClientRect().top ?? 0 }; };
    // The normal page first, while it is still scrolled to where the person left it.
    const small = read(false), large = read(true);
    show(app, full);
    motion = { progress: full ? 1 : 0, travel: Math.max(60, small.top - large.top), animations: [], frame: 0 };
    if (around && motionTime(LONGEST) && typeof app.animate === 'function') centred(() => {
      show(app, true);
      app.dataset.wbMoving = '';
      motion!.animations = around.all.map(({ element }, index) => {
        const animation = element.animate([small.looks[index]!, large.looks[index]!] as Keyframe[], { duration: RULER, fill: 'both' });
        animation.pause();
        animation.currentTime = full ? RULER : 0;
        return animation;
      });
    });
    return motion;
  }

  function moveTo(progress: number) {
    if (!motion) return;
    const { animations } = motion;
    motion.progress = progress;
    if (animations.length) centred(() => animations.forEach(animation => { animation.currentTime = progress * RULER; }));
  }

  function finish(app: HTMLElement) {
    const ended = motion;
    motion = null;
    if (ended) cancelAnimationFrame(ended.frame);
    centred(() => {
      ended?.animations.forEach(animation => animation.cancel());
      delete app.dataset.wbMoving;
      show(app, on);
    });
  }

  function settle(app: HTMLElement, full: boolean) {
    const from = begin(app), start = from.progress, way = (full ? 1 : 0) - start;
    if (on !== full) { on = full; watchers.forEach(notify => notify()); }
    // A short rest of the way takes less time, but is never a jump.
    const time = from.animations.length && way ? 90 + (LONGEST - 90) * Math.abs(way) : 0;
    if (!time) { finish(app); return; }
    let began: number | undefined;
    const step = (now: number) => {
      began ??= now;
      const part = Math.min(1, (now - began) / time);
      if (part === 1) { finish(app); return; }
      moveTo(start + way * (1 - (1 - part) ** 3));
      from.frame = requestAnimationFrame(step);
    };
    from.frame = requestAnimationFrame(step);
  }

  function toggle() {
    const app = shell();
    if (app) settle(app, !on);
  }

  /** One finger or the mouse holds the upper edge of the whiteboard. */
  function pull(event: { button: number; pointerId: number; clientY: number; currentTarget: HTMLElement; preventDefault: () => void }) {
    const app = shell(), handle = event.currentTarget, { pointerId } = event;
    if (!app || event.button) return;
    event.preventDefault();
    handle.setPointerCapture?.(pointerId);
    const origin = on, trail = [{ y: event.clientY, at: -Infinity }];
    let start: { y: number; progress: number; travel: number } | null = null, progress = 0;
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (!start) {
        if (Math.abs(next.clientY - event.clientY) < 4) return;
        const { travel, progress: at } = begin(app);
        start = { y: event.clientY, progress: at, travel };
        handle.dataset.pulling = '';
      }
      trail.push({ y: next.clientY, at: next.timeStamp });
      progress = Math.min(1, Math.max(0, start.progress + (start.y - next.clientY) / start.travel));
      moveTo(progress);
    };
    const end = (last: PointerEvent) => {
      if (last.pointerId !== pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      delete handle.dataset.pulling;
      if (last.type === 'pointercancel') { if (start) settle(app, origin); return; }
      if (!start) { toggle(); return; }
      const recent = trail.find(point => last.timeStamp - point.at < 80);
      const speed = recent ? (recent.y - last.clientY) / Math.max(1, last.timeStamp - recent.at) : 0;
      settle(app, Math.abs(speed) > FLICK ? speed > 0 : origin ? progress > .65 : progress > .35);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /** Escape leaves the full screen last, after everything on the whiteboard that also uses it. */
  function mounted() {
    let taken = false;
    const before = (event: KeyboardEvent) => {
      taken = !(event.target instanceof Element) || Boolean(event.target.closest(KEEPS_ESCAPE)) || Boolean(document.querySelector('dialog[open],[aria-modal=true]'));
    };
    const after = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !on || taken || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', after);
    const app = shell();
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', after);
      on = false;
      if (!app) return;
      motion?.animations.forEach(animation => animation.cancel());
      if (motion) cancelAnimationFrame(motion.frame);
      motion = null;
      delete app.dataset.wbMoving;
      show(app, false);
    };
  }

  return { toggle, pull, mounted, isOn: () => on, watch: (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; } };
}
export type WhiteboardFull = ReturnType<typeof createFull>;

/** Only the button and the handle render again when the state changes, not the whole whiteboard. */
export function useWhiteboardFull<Box extends Node>(canvas: RefObject<HTMLElement | null>, flow: RefObject<ReactFlowInstance<Box> | null>) {
  const [full] = useState(() => createFull(canvas, flow as unknown as Flow));
  useEffect(() => full.mounted(), [full]);
  return full;
}
