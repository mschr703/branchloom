import { olderWindowsConsole } from '../windows-console';
import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Session } from '../../shared/types';
import { registerTerminal } from '../dictation-field';
import { forgetOutput, rememberOutput, shownOutput } from '../terminal-replay';
import { comboLabel } from '../shortcut-language';
import { isShortcut, useShortcuts } from '../shortcuts';
import { terminalColors, terminalFont, useTerminalLook, type TerminalLook } from '../terminal-look';
import { themeColorScheme, useTheme } from '../theme';
import { useUiLanguage } from '../ui-language';
import { terminalText } from './terminal-language';
import '@xterm/xterm/css/xterm.css';
import '../session-terminal.css';

interface Props {
  session: Pick<Session, 'id' | 'state' | 'output'>;
  ariaLabel?: string;
  allowInput?: boolean;
  autoFocus?: boolean;
  onRenderedText?: (text: string) => void;
  onInput?: (id: string, data: string) => Promise<void>;
  onResize?: (id: string, cols: number, rows: number) => Promise<void>;
}

/** Both texts are shortened at the front, and the database keeps more of a run than the window. So either can begin earlier.
 * Returns only the new end, or null if the texts do not belong together. */
export function newOutput(previous: string, next: string): string | null {
  if (next.startsWith(previous)) return next.slice(previous.length);
  const start = next.slice(0, 256);
  let at = previous.indexOf(start, Math.max(0, previous.length - next.length));
  for (let tries = 0; at >= 0 && tries < 200; tries++, at = previous.indexOf(start, at + 1))
    if (next.startsWith(previous.slice(at))) return next.slice(previous.length - at);
  const shown = previous.slice(0, 256);
  at = shown.length === 256 && previous.length < next.length ? next.lastIndexOf(shown, next.length - previous.length) : -1;
  for (let tries = 0; at > 0 && tries < 200; tries++, at = next.lastIndexOf(shown, at - 1))
    if (next.startsWith(previous, at)) return next.slice(at + previous.length);
  return null;
}

/** The visible control right before the terminal, for example Stop. From there Tab and Shift+Tab work as usual. */
function controlBefore(terminal: HTMLElement) {
  return [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex="0"]')].filter(item =>
    terminal.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING && item.tabIndex >= 0 && !item.matches(':disabled')
    && item.checkVisibility?.() !== false).at(-1);
}

const lookOptions = (look: TerminalLook, app: 'light' | 'dark') => ({ fontSize: look.size, fontFamily: terminalFont(look),
  cursorStyle: look.cursor, cursorBlink: look.blink, scrollback: look.scrollback, ...terminalColors(look.colors, app) });

/** A real VT terminal is needed for interactive CLIs and Codex's resume picker. */
export function SessionTerminal({ session, ariaLabel, allowInput = true, autoFocus = true, onRenderedText, onInput, onResize }: Props) {
  const language = useUiLanguage();
  const t = terminalText(language);
  const [leaveKey = ''] = useShortcuts().leaveTerminal;
  const look = useTerminalLook(), scheme = themeColorScheme(useTheme()[0]);
  const options = useRef(lookOptions(look, scheme));
  const fitRef = useRef<(() => void) | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const writtenRef = useRef('');
  /** Programs ask the terminal for its type or cursor. Replaying an old question must not type the answer into the shell again. */
  const replayRef = useRef({ fresh: true, active: 0 });
  const runningRef = useRef(session.state === 'running' && allowInput);
  const inputRef = useRef(onInput ?? ((id: string, data: string) => window.studio.writeSessionInput({ sessionId: id, data })));
  const resizeRef = useRef(onResize ?? ((id: string, cols: number, rows: number) => window.studio.resizeSession({ sessionId: id, cols, rows })));
  const renderedTextRef = useRef(onRenderedText);
  const [inputError, setInputError] = useState('');

  useEffect(() => {
    runningRef.current = session.state === 'running' && allowInput;
    if (terminalRef.current) terminalRef.current.options.disableStdin = !allowInput;
  }, [session.state, allowInput]);
  inputRef.current = onInput ?? ((id, data) => window.studio.writeSessionInput({ sessionId: id, data }));
  resizeRef.current = onResize ?? ((id, cols, rows) => window.studio.resizeSession({ sessionId: id, cols, rows }));
  renderedTextRef.current = onRenderedText;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const terminal = new Terminal({
      cols: 100,
      rows: 30,
      ...options.current,
      screenReaderMode: true,
      disableStdin: !allowInput,
      // Agent output may contain OSC 8 links. Never open a target supplied by
      // terminal output through the renderer's default browser handler.
      linkHandler: { activate: () => undefined },
      ...olderWindowsConsole(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    // The shell needs Tab for itself. Without another key, nobody could leave a running terminal with the keyboard.
    terminal.attachCustomKeyEventHandler(event => {
      if (event.key === 'Tab') return runningRef.current;
      if (!runningRef.current || !isShortcut('leaveTerminal', event)) return true;
      if (event.type === 'keydown') { event.preventDefault(); controlBefore(container)?.focus(); }
      return false;
    });
    if (autoFocus) terminal.focus();
    terminalRef.current = terminal;
    writtenRef.current = '';
    const replay = replayRef.current = { fresh: true, active: 0 };
    if (terminal.textarea) registerTerminal(terminal.textarea, {
      label: () => container.getAttribute('aria-label') ?? '', ready: () => runningRef.current && !replay.active, insert: text => terminal.paste(text),
    });
    const fitAndResize = () => {
      if (!container.isConnected || container.clientWidth === 0 || container.clientHeight === 0) return;
      fit.fit();
      const cols = Math.max(20, Math.min(300, terminal.cols));
      const rows = Math.max(5, Math.min(100, terminal.rows));
      if (cols !== terminal.cols || rows !== terminal.rows) terminal.resize(cols, rows);
      if (runningRef.current) void resizeRef.current(session.id, terminal.cols, terminal.rows).catch(() => { /* The process may have exited. */ });
    };
    fitRef.current = fitAndResize;
    const observer = new ResizeObserver(fitAndResize);
    observer.observe(container);
    fitAndResize();
    const input = terminal.onData((data) => {
      if (!runningRef.current || replay.active) return;
      void inputRef.current(session.id, data).catch((reason: unknown) => setInputError(reason instanceof Error ? reason.message : String(reason)));
    });
    return () => {
      input.dispose();
      observer.disconnect();
      terminalRef.current = null;
      fitRef.current = null;
      terminal.dispose();
    };
  }, [session.id]);

  useEffect(() => {
    options.current = lookOptions(look, scheme);
    if (!terminalRef.current) return;
    Object.assign(terminalRef.current.options, options.current);
    // Another font changes how many characters fit.
    fitRef.current?.();
  }, [look, scheme]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const replay = replayRef.current;
    let written = replay.fresh ? null : newOutput(writtenRef.current, session.output);
    if (written === null) {
      if (!replay.fresh) terminal.reset();
      replay.fresh = false;
      written = newOutput(shownOutput(session.id), session.output) ?? session.output;
      const old = session.output.slice(0, session.output.length - written.length);
      if (old) { replay.active++; terminal.write(old, () => { replay.active--; }); }
    }
    terminal.write(written, () => {
      if (terminalRef.current !== terminal) return;
      if (session.state === 'running') rememberOutput(session.id, session.output); else forgetOutput(session.id);
      if (!renderedTextRef.current) return;
      const buffer = terminal.buffer.active;
      const start = Math.max(0, buffer.length - 1_000);
      const lines: string[] = [];
      for (let index = start; index < buffer.length; index += 1) lines.push(buffer.getLine(index)?.translateToString(true) ?? '');
      renderedTextRef.current(`${start ? '[Ältere Terminalzeilen ausgelassen.]\n' : ''}${lines.join('\n').trim()}`);
    });
    writtenRef.current = session.output;
  }, [session.id, session.output, session.state]);

  const leave = session.state === 'running' && allowInput ? t('leave').replace('F6', () => comboLabel(leaveKey, language)) : '';
  useEffect(() => {
    if (leave) terminalRef.current?.textarea?.setAttribute('aria-description', leave);
    else terminalRef.current?.textarea?.removeAttribute('aria-description');
  }, [session.id, leave]);

  return <>
    <div className="session-terminal" ref={containerRef} style={{ background: terminalColors(look.colors, scheme).theme.background }} aria-label={ariaLabel ?? t('agentTerminal')} />
    {leave && <small className="session-terminal-leave">{leave}</small>}
    {inputError ? <p className="inline-error" role="alert">{t('inputFailed')}: {inputError}</p> : null}
  </>;
}
