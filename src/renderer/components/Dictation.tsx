import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { createDictation, type DictationControl, type DictationView } from '../dictation';
import { fieldLabel, isTerminal } from '../dictation-field';
import type { LanguagePreference } from '../language';
import { fill } from '../shortcut-language';
import { voiceProblem, voiceText } from '../voice-language';
import { MAX_RECORDING_MS } from '../voice-recorder';
import './dictation.css';

/** An open dialog makes everything outside it unusable, so the panel has to live inside. */
function openDialog(): Element {
  const dialogs = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')];
  return document.activeElement?.closest('dialog[open], [aria-modal="true"]') ?? dialogs.at(-1) ?? document.body;
}
/** Distance of the panel from the edge of the window, as in dictation.css. */
const EDGE = 20;
const clock = (ms: number) => { const seconds = Math.floor(ms / 1000); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
/** Buttons in the panel must not take the caret out of the text field. */
const keepCaret = (event: MouseEvent) => event.preventDefault();

/** Listens for the talk key everywhere in the window and shows what the microphone is doing. */
export function Dictation({ language }: { language: LanguagePreference }) {
  const [dictation] = useState(createDictation);
  const view = useSyncExternalStore(dictation.subscribe, dictation.view, dictation.view);
  useEffect(() => dictation.attach(), [dictation]);
  return view.phase.kind === 'idle' && !view.held ? null : <DictationPanel dictation={dictation} view={view} language={language} />;
}

function DictationPanel({ dictation, view, language }: { dictation: DictationControl; view: DictationView; language: LanguagePreference }) {
  const [, look] = useReducer((count: number) => count + 1, 0);
  const place = openDialog();
  useEffect(() => {
    document.addEventListener('close', look, true);
    document.addEventListener('focusin', look, true);
    return () => { document.removeEventListener('close', look, true); document.removeEventListener('focusin', look, true); };
  }, []);
  return createPortal(<Panel dictation={dictation} view={view} language={language} />, place);
}

function Panel({ dictation, view: { phase, live, held, target }, language }: { dictation: DictationControl; view: DictationView; language: LanguagePreference }) {
  const t = voiceText(language);
  const panel = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState('');
  // The top layer keeps it above every dialog and out of their scrolling areas.
  useLayoutEffect(() => { panel.current?.showPopover?.(); }, []);
  // The field stays in sight, also when it sits at the lower edge like the one of a chat.
  useLayoutEffect(() => {
    const element = panel.current!, field = (target?.closest('.xterm') ?? target)?.getBoundingClientRect(), own = element.getBoundingClientRect();
    const covers = field && field.bottom > window.innerHeight - own.height - 2 * EDGE && field.top < window.innerHeight
      && field.right > (window.innerWidth - own.width) / 2 && field.left < (window.innerWidth + own.width) / 2;
    element.dataset.place = covers ? 'top' : 'bottom';
  }, [target, held?.reason, phase.kind, live !== null]);
  const words = useRef<HTMLTextAreaElement>(null);
  // The terminal keeps Tab for itself, so the way to the button starts here.
  useEffect(() => { if (held?.reason === 'terminal') words.current?.focus(); }, [held?.reason, held?.text]);
  const active = phase.kind === 'opening' || phase.kind === 'recording' || phase.kind === 'working';
  const name = target?.isConnected ? fieldLabel(target) : '';

  return <div ref={panel} popover="manual" className="dictation-panel" data-dictation-panel="" lang={language}>
    {active && <div className="dictation-state">
      <span className="dictation-dot" data-on={phase.kind === 'recording' || undefined} aria-hidden="true" />
      <p role="status">{t[phase.kind]}{phase.kind === 'working' && phase.because && <small>{t[phase.because]}</small>}
        {phase.kind === 'recording' && phase.microphone && <small>{phase.microphone}</small>}</p>
      {phase.kind === 'recording' && <Elapsed since={phase.startedAt} />}
      <button type="button" className="secondary-button" aria-label={t.cancelRecording} title="Esc" onMouseDown={keepCaret} onClick={dictation.cancel}>{t.cancel}</button>
    </div>}
    {active && live && <p className="dictation-live" data-empty={!live.text || undefined}><span>{live.text || (live.late ? t.liveLate : t.liveWait)}</span></p>}
    {phase.kind === 'sending' && <div className="dictation-state">
      <p role="status">{t[phase.chat]}<small>{t.sendingStops}</small></p>
      <button type="button" className="secondary-button" title="Esc" onMouseDown={keepCaret} onClick={dictation.cancel}>{t.dontSend}</button>
    </div>}
    {(phase.kind === 'note' || phase.kind === 'failed') && <div className="dictation-state">
      {phase.kind === 'note' ? <p role="status">{t[phase.note]}</p>
        : <p role="alert">{[voiceProblem(phase.problem, language), phase.detail].filter(Boolean).join(' ')}</p>}
      <button type="button" className="secondary-button" onMouseDown={keepCaret} onClick={dictation.dismiss}>{t.close}</button>
    </div>}
    {held && <div className="dictation-held">
      <p role="status">{t[held.reason]}</p>
      <textarea ref={words} aria-label={t.heldLabel} rows={3} value={held.text} onChange={event => dictation.edit(event.currentTarget.value)} />
      {!target ? <small>{t.pickField}</small> : isTerminal(target) && <small>{t.terminalEnter}</small>}
      <div className="dictation-actions">
        <button type="button" className="primary-button" disabled={!target || !held.text.trim()} onMouseDown={keepCaret} onClick={dictation.insert}>
          {name ? fill(t.insertInto, { field: name }) : t.insert}</button>
        <button type="button" className="secondary-button" onMouseDown={keepCaret}
          onClick={() => { void navigator.clipboard.writeText(held.text).then(() => setCopied(held.text)).catch(() => undefined); }}>{copied === held.text ? t.copied : t.copy}</button>
        <button type="button" className="secondary-button" onMouseDown={keepCaret} onClick={dictation.discard}>{t.discard}</button>
      </div>
    </div>}
  </div>;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  const spent = Math.max(0, now - since);
  return <time className="dictation-time" data-ending={spent >= MAX_RECORDING_MS - 10_000 || undefined}>{clock(spent)} / {clock(MAX_RECORDING_MS)}</time>;
}
