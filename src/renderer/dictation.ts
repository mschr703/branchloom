import { sendButton, type DictationChat } from './dictation-chat';
import { dictationField, insertDictation, isTerminal, joinWords, type WritingField } from './dictation-field';
import { failureText } from './failure-text';
import { isMouseShortcut, isShortcut } from './shortcuts';
import { openMicrophone, preview, recognize, VoiceError, type VoiceProblem, type VoiceRecording } from './voice-recorder';
import { voiceSettings } from './voice-settings';

export type DictationNote = 'short' | 'noField' | 'secret' | 'locked' | 'notSent';
export type DictationPhase = { kind: 'idle' } | { kind: 'opening' }
  | { kind: 'recording'; microphone: string; startedAt: number }
  | { kind: 'working'; because: 'limit' | 'lost' | null }
  /** The words are in the field of a chat that sends by itself. Anything the person does now stops that. */
  | { kind: 'sending'; chat: DictationChat }
  | { kind: 'note'; note: DictationNote }
  | { kind: 'failed'; problem: VoiceProblem | 'recognition'; detail: string };
export interface DictationView {
  phase: DictationPhase;
  /** Words shown while the person speaks and until the finished text is there. `late`: they come only after the recording. Null when the model has none to show. */
  live: { text: string; late: boolean } | null;
  /** Words that did not go into a field by themselves. They wait until the person places or discards them. In a terminal they always do. */
  held: { text: string; reason: 'moved' | 'full' | 'terminal' } | null;
  /** Where waiting words would go. */
  target: WritingField | null;
}

/** Marks the panel, so that using it does not count as leaving the field. */
export const DICTATION_PANEL = 'data-dictation-panel';
const SHORTEST_MS = 300;
const NOTE_MS = 4000;
const SEND_MS = 3000;
const LIVE_MS = 700;
/** Words that come later than this no longer help while speaking. */
const LIVE_SLOW_MS = 3000;
const inPanel = (element: Element | null) => Boolean(element?.closest(`[${DICTATION_PANEL}]`));
/** A terminal that takes no input keeps the key for itself. */
const keepsKeys = (element: Element | null) => Boolean(element?.closest('.xterm')) && !dictationField(element);
/** Another window may have the focus while the field still counts as the active one in this window. */
const watched = (field: Element) => document.activeElement === field && document.hasFocus();
const writable = (element: Element | null) => { const field = dictationField(element); return field === 'secret' ? null : field; };

/** Records while the talk key is held and puts the words into the field the person is writing in. It sends only in a chat the person has chosen for that, and never what they typed. */
export function createDictation() {
  let view: DictationView = { phase: { kind: 'idle' }, live: null, held: null, target: null };
  const watchers = new Set<() => void>();
  let field: WritingField | null = null;
  let recording: VoiceRecording | null = null;
  let opening: AbortController | null = null;
  let running: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The key or mouse button that is down. A held key repeats, and none of that may reach the field. */
  let key: { code: string; name: string; modifiers: string[] } | null = null;
  let mouse: number | null = null;
  /** What the field holds when all of it was dictated. */
  let dictated = '';

  const show = (change: Partial<DictationView>) => { view = { ...view, ...change }; watchers.forEach(notify => notify()); };
  function phase(next: DictationPhase) {
    clearTimeout(timer);
    show({ phase: next, live: next.kind === 'working' ? view.live : null });
    if (next.kind === 'note' && next.note !== 'locked') timer = setTimeout(() => show({ phase: { kind: 'idle' } }), NOTE_MS);
  }

  /** Whatever is going on ends without a result. */
  function drop(next: DictationPhase = { kind: 'idle' }) {
    opening?.abort(); opening = null;
    recording?.discard(); recording = null;
    if (running) void window.studio.cancelTranscription(running).catch(() => undefined);
    running = null;
    phase(next);
  }

  async function start() {
    if (['opening', 'working'].includes(view.phase.kind)) return;
    // Speaking on within the run-on continues the same recording.
    if (recording) { clearTimeout(timer); return; }
    const found = dictationField(document.activeElement);
    if (!found || found === 'secret') { phase({ kind: 'note', note: found ?? 'noField' }); return; }
    field = found;
    if (!inPanel(found)) show({ target: found });
    const mine = opening = new AbortController();
    phase({ kind: 'opening' });
    try {
      const opened = await openMicrophone({ signal: mine.signal, onEnd: reason => { if (recording === opened) void finish(reason); } });
      if (!opened) return;
      opening = null;
      recording = opened;
      phase({ kind: 'recording', microphone: opened.microphone, startedAt: opened.startedAt });
      if (opened.live) void follow(opened);
    } catch (reason) {
      if (mine.signal.aborted) return;
      opening = null;
      phase({ kind: 'failed', problem: reason instanceof VoiceError ? reason.problem : 'failed', detail: '' });
    }
  }

  /** Shows what was said so far. It is only to look at: the finished recording is recognized as a whole, and only that text goes into the field. */
  async function follow(mine: VoiceRecording) {
    let settled = '', from = 0, opened = false, pause = LIVE_MS;
    show({ live: { text: '', late: false } });
    for (;;) {
      await new Promise(done => setTimeout(done, pause));
      if (recording !== mine) return;
      const clip = await mine.soFar(from).catch(() => null);
      if (recording !== mine) return;
      pause = LIVE_MS;
      if (!clip) continue;
      const asked = Date.now();
      const heard = await preview(clip).catch(() => null);
      if (recording !== mine) return;
      // The first look also waits for the model to open.
      if (!heard || opened && Date.now() - asked > LIVE_SLOW_MS) { show({ live: { text: '', late: true } }); return; }
      opened = true;
      const text = joinWords([settled, heard.text]);
      if (heard.until) { from += heard.until; settled = text; pause = 0; } else show({ live: { text, late: false } });
    }
  }

  function letGo() {
    if (opening) drop({ kind: 'note', note: 'short' });
    else if (recording && Date.now() - recording.startedAt < SHORTEST_MS) drop({ kind: 'note', note: 'short' });
    else if (recording) { clearTimeout(timer); timer = setTimeout(() => void finish(null, true), voiceSettings().tail); }
  }

  /** The field or the window is no longer the one the person is talking to. */
  function interrupt() {
    if (opening) drop(); else if (recording) void finish();
  }

  /** The words stay in the field and the person sends them, or not. */
  function keep() { if (view.phase.kind === 'sending') phase({ kind: 'idle' }); }

  function send() {
    const found = field && sendButton(field);
    if (!field?.isConnected || !watched(field) || field.value !== dictated) { keep(); return; }
    if (!found || found.button.disabled) { phase({ kind: 'note', note: 'notSent' }); return; }
    phase({ kind: 'idle' });
    found.button.click();
  }

  /** `whole` is false when something other than the person ended the recording. */
  async function finish(because: 'limit' | 'lost' | null = null, whole = false) {
    const { finish: close } = recording!;
    recording = null;
    const id = running = crypto.randomUUID();
    const clip = close();
    phase({ kind: 'working', because });
    let text: string;
    try { text = (await recognize(await clip, id)).trim(); }
    catch (reason) {
      if (running !== id) return;
      running = null;
      phase({ kind: 'failed', ...reason instanceof VoiceError ? { problem: reason.problem, detail: '' } : { problem: 'recognition', detail: failureText(reason) } });
      return;
    }
    if (running !== id) return;
    running = null;
    const here = field?.isConnected && document.activeElement === field && writable(field);
    const asks = isTerminal(field);
    const alone = here && (!field!.value.trim() || field!.value === dictated);
    const placed = here && !asks && insertDictation(field!, text);
    dictated = placed && alone ? field!.value : '';
    if (!placed) show({ held: { text: [view.held?.text, text].filter(Boolean).join(' '), reason: !here ? 'moved' : asks ? 'terminal' : 'full' } });
    const chat = whole && dictated && watched(field!) ? sendButton(field!) : null;
    if (!chat || !voiceSettings().send.includes(chat.chat)) phase({ kind: 'idle' });
    else if (chat.button.disabled) phase({ kind: 'note', note: 'notSent' });
    else { phase({ kind: 'sending', chat: chat.chat }); timer = setTimeout(send, SEND_MS); }
  }

  function consume(event: Event) { event.preventDefault(); event.stopImmediatePropagation(); }
  const isKey = (event: KeyboardEvent) => key !== null && (key.code ? event.code === key.code : event.key === key.name);

  function down(event: KeyboardEvent) {
    if (key && isKey(event)) { consume(event); return; }
    if (view.phase.kind === 'sending') { keep(); if (event.key === 'Escape') { consume(event); return; } }
    if (event.key === 'Escape' && (opening || recording || running)) { consume(event); drop(); return; }
    if (event.repeat || !isShortcut('dictate', event) || keepsKeys(document.activeElement)) return;
    consume(event);
    key = { code: event.code, name: event.key, modifiers: [event.ctrlKey && 'Control', event.metaKey && 'Meta', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(name => name !== false) };
    void start();
  }
  function up(event: KeyboardEvent) {
    if (!key) return;
    if (isKey(event)) { consume(event); key = null; letGo(); }
    // Without its modifier the shortcut is no longer held. Letting go of Alt alone would open the window menu.
    else if (key.modifiers.includes(event.key)) { event.preventDefault(); key.modifiers = []; letGo(); }
  }
  function mouseDown(event: MouseEvent) {
    if (event.button === mouse) { consume(event); return; }
    if (!(event.target instanceof Element && inPanel(event.target))) keep();
    if (mouse !== null || !isMouseShortcut('dictate', event) || keepsKeys(document.activeElement)) return;
    consume(event);
    mouse = event.button;
    void start();
  }
  function mouseUp(event: MouseEvent) {
    if (mouse === null || event.button !== mouse) return;
    consume(event);
    mouse = null;
    letGo();
  }
  /** A middle click would open links, a side button would go back. */
  function mouseClick(event: MouseEvent) { if (isMouseShortcut('dictate', event)) consume(event); }

  function focus() {
    const active = document.activeElement;
    if (inPanel(active)) return;
    if (active !== field) keep();
    if ((opening || recording) && active !== field) interrupt();
    const next = writable(active);
    if (next && next !== view.target) show({ target: next });
  }
  function away() { key = null; mouse = null; keep(); interrupt(); }
  function hidden() { if (document.visibilityState === 'hidden') away(); }
  function locked() {
    key = null; mouse = null; keep();
    if (opening || recording || running) drop({ kind: 'note', note: 'locked' });
  }

  return {
    view: () => view,
    subscribe(notify: () => void) { watchers.add(notify); return () => { watchers.delete(notify); }; },
    /** Listens before anything else in the window does, because many fields keep their keys to themselves. */
    attach() {
      const stop = new AbortController();
      const options = { capture: true, signal: stop.signal };
      window.addEventListener('keydown', down, options);
      window.addEventListener('keyup', up, options);
      window.addEventListener('mousedown', mouseDown, options);
      window.addEventListener('mouseup', mouseUp, options);
      window.addEventListener('auxclick', mouseClick, options);
      window.addEventListener('focusin', focus, options);
      window.addEventListener('input', keep, options);
      window.addEventListener('blur', event => { if (!(event.target instanceof Node)) away(); }, options);
      document.addEventListener('visibilitychange', hidden, options);
      const unlock = window.studio.onDeviceLocked?.(locked);
      return () => { stop.abort(); unlock?.(); key = null; mouse = null; drop(); };
    },
    cancel: () => drop(),
    dismiss() { if (view.phase.kind === 'note' || view.phase.kind === 'failed') phase({ kind: 'idle' }); },
    edit(text: string) { if (view.held) show({ held: { ...view.held, text } }); },
    /** Places the waiting words where the person has put the caret. */
    insert() {
      const { held, target } = view;
      if (!held) return;
      if (!target?.isConnected || !writable(target)) { show({ target: null }); return; }
      target.focus();
      if (insertDictation(target, held.text)) show({ held: null }); else show({ held: { ...held, reason: 'full' } });
    },
    discard() {
      const { target } = view, back = inPanel(document.activeElement);
      show({ held: null });
      if (back) target?.focus();
    },
  };
}
export type DictationControl = ReturnType<typeof createDictation>;
