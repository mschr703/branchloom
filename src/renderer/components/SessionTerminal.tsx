import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Session } from '../../shared/types';
import '@xterm/xterm/css/xterm.css';
import '../session-terminal.css';

interface Props {
  session: Pick<Session, 'id' | 'state' | 'output'>;
  ariaLabel?: string;
  allowInput?: boolean;
  autoFocus?: boolean;
  fontSize?: number;
  onRenderedText?: (text: string) => void;
  onInput?: (id: string, data: string) => Promise<void>;
  onResize?: (id: string, cols: number, rows: number) => Promise<void>;
}

/** A real VT terminal is needed for interactive CLIs and Codex's resume picker. */
export function SessionTerminal({ session, ariaLabel = 'Interaktives Agententerminal', allowInput = true, autoFocus = true, fontSize = 12, onRenderedText, onInput, onResize }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const writtenRef = useRef('');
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
      cursorBlink: true,
      scrollback: 5000,
      screenReaderMode: true,
      disableStdin: !allowInput,
      fontSize,
      fontFamily: 'Cascadia Code, Consolas, monospace',
      // A stable neutral console stays legible in both Branchloom themes.
      theme: { background: '#1b1d1a', foreground: '#f0efe7', cursor: '#d2a574', selectionBackground: '#67543d' },
      // Agent output may contain OSC 8 links. Never open a target supplied by
      // terminal output through the renderer's default browser handler.
      linkHandler: { activate: () => undefined },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    if (autoFocus) terminal.focus();
    terminalRef.current = terminal;
    writtenRef.current = '';
    const fitAndResize = () => {
      if (!container.isConnected || container.clientWidth === 0 || container.clientHeight === 0) return;
      fit.fit();
      const cols = Math.max(20, Math.min(300, terminal.cols));
      const rows = Math.max(5, Math.min(100, terminal.rows));
      if (cols !== terminal.cols || rows !== terminal.rows) terminal.resize(cols, rows);
      if (runningRef.current) void resizeRef.current(session.id, terminal.cols, terminal.rows).catch(() => { /* The process may have exited. */ });
    };
    const observer = new ResizeObserver(fitAndResize);
    observer.observe(container);
    fitAndResize();
    const input = terminal.onData((data) => {
      if (!runningRef.current) return;
      void inputRef.current(session.id, data).catch((reason: unknown) => setInputError(reason instanceof Error ? reason.message : String(reason)));
    });
    return () => {
      input.dispose();
      observer.disconnect();
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [session.id]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const previous = writtenRef.current;
    const written = session.output.startsWith(previous) ? session.output.slice(previous.length) : session.output;
    if (!session.output.startsWith(previous)) terminal.reset();
    terminal.write(written, () => {
      if (terminalRef.current !== terminal || !renderedTextRef.current) return;
      const buffer = terminal.buffer.active;
      const start = Math.max(0, buffer.length - 1_000);
      const lines: string[] = [];
      for (let index = start; index < buffer.length; index += 1) lines.push(buffer.getLine(index)?.translateToString(true) ?? '');
      renderedTextRef.current(`${start ? '[Ältere Terminalzeilen ausgelassen.]\n' : ''}${lines.join('\n').trim()}`);
    });
    writtenRef.current = session.output;
  }, [session.id, session.output]);

  return <>
    <div className="session-terminal" ref={containerRef} aria-label={ariaLabel} />
    {inputError ? <p className="inline-error" role="alert">Terminaleingabe fehlgeschlagen: {inputError}</p> : null}
  </>;
}
