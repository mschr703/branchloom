import { useWorkspaceText } from '../workspace-language';
import { useUiLanguage } from '../ui-language';
import { languageLocale } from '../language';
import { terminalLook } from '../terminal-look';
import { Suspense, useEffect, useRef, useState } from 'react';
import { SessionTerminal } from './LazySessionTerminal';
import { CircleStop, FolderOpen, Play, TerminalSquare } from 'lucide-react';
import type { Card, Column, CommandShell, CommandTerminal, CommandTerminalTarget } from '../../shared/types';
import { OutputErrorPanel } from './OutputErrorPanel';
import { TerminalHeightHandle } from './PanelSizeHandle';
import { localTerminalProblem, terminalText } from './terminal-language';
import '../command-terminal.css';


const stateNames = { running: 'Läuft', exited: 'Beendet', failed: 'Fehlgeschlagen', stopped: 'Gestoppt' } as const;

export function CommandTerminalView({ projectId, projectPath, columns, onOpenCard }: { projectId: string; projectPath?: string; columns: Column[]; onOpenCard: (card: Card) => void | Promise<void> }) {
  const tx = useWorkspaceText();
  const shellName = (shell: CommandShell) => shell === 'powershell' ? 'PowerShell' : tx('Eingabeaufforderung');
  const language = useUiLanguage(), locale = languageLocale(language);
  const t = terminalText(language);
  const [rows, setRows] = useState<CommandTerminal[]>([]);
  const [targets, setTargets] = useState<CommandTerminalTarget[]>([]);
  const [targetCardId, setTargetCardId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shell, setShell] = useState<CommandShell>(() => terminalLook().shell);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<'start' | 'stop' | null>(null);
  const busy = action !== null;
  const [error, setError] = useState('');
  // A delayed IPC response from the previous project must never populate the
  // newly selected project's terminal, even if its process started there.
  const generation = useRef(0);
  const lastRead = useRef(0);
  const selected = rows.find((item) => item.id === selectedId) ?? null;
  const active = rows.find((item) => item.state === 'running') ?? null;
  const waiting = rows.some(item => item.exitPending === true && item.cardId === (targetCardId || null));
  const stateLabel = (item: CommandTerminal) => item.exitPending ? t('stopping') : tx(stateNames[item.state]);
  const selectedTarget = targets.find((item) => item.cardId === targetCardId);
  const targetPath = selectedTarget?.path ?? projectPath ?? tx('Projektordner');

  // The stop receipt and the actual exit each trigger a refresh. Their replies can arrive out of order.
  async function refreshRows(current: number) {
    if (generation.current !== current) return;
    const read = ++lastRead.current;
    const fresh = () => generation.current === current && lastRead.current === read;
    try {
      const items = await window.studio.commandTerminals(projectId);
      if (!fresh()) return;
      setRows(items);
      setSelectedId(id => id ?? items.find(item => item.state === 'running')?.id ?? items[0]?.id ?? null);
    } catch (reason) { if (fresh()) setError(localTerminalProblem(language, reason)); }
    finally { if (fresh()) setLoading(false); }
  }

  useEffect(() => {
    const current = ++generation.current;
    let live = true;
    setRows([]); setAction(null); setLoading(true);
    setTargets([]);
    setTargetCardId('');
    setSelectedId(null);
    setError('');
    void refreshRows(current);
    void window.studio.commandTerminalTargets(projectId).then((items) => { if (live) setTargets(items); }).catch((reason: unknown) => { if (live) setError(localTerminalProblem(language, reason)); });
    const unsubscribe = window.studio.onCommandTerminalEvent((event) => {
      if (!live || event.projectId !== projectId) return;
      setRows((old) => old.map((item) => item.id === event.terminalId
        ? event.type === 'output' ? { ...item, output: (item.output + event.data).slice(-100_000) }
          : { ...item, state: event.state ?? item.state, exitPending: event.exitPending === true, endedAt: event.state === 'running' ? null : new Date().toISOString() }
        : item));
      if (event.type === 'state') void refreshRows(current);
    });
    return () => { live = false; if (generation.current === current) generation.current += 1; unsubscribe(); };
  }, [projectId]);

  async function start() {
    if (busy || active || loading || waiting) return;
    const current = generation.current;
    setAction('start'); setError('');
    try {
      const created = await window.studio.startCommandTerminal({ projectId, shell, cardId: targetCardId || null });
      if (generation.current === current) setSelectedId(created.id);
      await refreshRows(current);
    } catch (reason) { if (generation.current === current) setError(localTerminalProblem(language, reason)); }
    finally { if (generation.current === current) setAction(null); }
  }

  async function stop() {
    if (!selected || selected.state !== 'running' || busy) return;
    const current = generation.current;
    setAction('stop'); setError('');
    try {
      await window.studio.stopCommandTerminal(selected.id);
      await refreshRows(current);
    } catch (reason) { if (generation.current === current) setError(localTerminalProblem(language, reason)); }
    finally { if (generation.current === current) setAction(null); }
  }

  return <div className="standard-page command-terminal-page">
    <div className="view-header"><div><h2>{tx('Projekt-Terminal')}</h2>
      <p>{tx('Führe eigene Git-Befehle oder Tests im Projektordner oder in der Arbeitskopie einer Karte aus.')}</p>
    </div></div>
    <div className="command-terminal-start" hidden={Boolean(active)}>
      <label>{tx('Arbeitsordner')}<select aria-label={tx('Terminal-Arbeitsordner auswählen')} value={targetCardId} disabled={busy || Boolean(active)}
        onChange={(event) => setTargetCardId(event.target.value)}><option value="">{tx('Projektordner')}</option>
        {targets.map((target) => <option key={target.cardId} value={target.cardId}>{target.cardTitle} · {target.branch}</option>)}
      </select></label>
      <label>{t('shell')}<select aria-label={tx('Shell auswählen')} value={shell} disabled={busy} onChange={(event) => setShell(event.target.value as CommandShell)}>
        <option value="powershell">Windows PowerShell</option><option value="cmd">{tx('Eingabeaufforderung (cmd)')}</option>
      </select></label>
      <button className="primary-button" type="button" disabled={busy || loading || Boolean(active) || waiting}
        aria-describedby={waiting ? 'command-terminal-wait' : undefined} onClick={() => void start()}>
        <Play size={15} aria-hidden="true" /> {action === 'start' ? tx('Startet…') : tx('Terminal starten')}
      </button>
      <p className="command-terminal-cwd"><FolderOpen size={16} aria-hidden="true" /><code>{targetPath}</code></p>
    </div>
    {!active && waiting ? <p className="inline-note" id="command-terminal-wait" role="status">{t('waitForExit')}</p> : null}
    {active && selectedId !== active.id ? <button className="secondary-button" type="button" onClick={() => setSelectedId(active.id)}>
      {t('toRunning')}
    </button> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {rows.length ? <div className="command-terminal-layout">
      <section className="panel command-terminal-history" aria-label={tx('Terminalverlauf')}><h3>{tx('Letzte Terminals')}</h3>{rows.map((item) => <button className={item.id === selectedId ? 'command-terminal-history-item selected' : 'command-terminal-history-item'} key={item.id} type="button" onClick={() => setSelectedId(item.id)} aria-current={item.id === selectedId ? 'true' : undefined}><TerminalSquare size={16} /><span><strong>{shellName(item.shell)}</strong><small>{item.cardId ? `${tx('Karte')} · ${targets.find((target) => target.cardId === item.cardId)?.cardTitle ?? item.cardId}` : tx('Projektordner')} · {new Date(item.startedAt).toLocaleString(locale)} · {stateLabel(item)}</small></span></button>)}</section>
      <section className="panel command-terminal-screen" aria-label={tx('Befehlsterminal')}>
        {selected ? <><div className="command-terminal-screen-header"><div><strong>{shellName(selected.shell)}</strong><span>{selected.cardId ? `${tx('Karten-Worktree')} · ${selected.worktreePath ?? tx('Pfad unbekannt')}` : `${tx('Projektordner')} · ${projectPath ?? tx('Pfad nicht angezeigt')}`} · {stateLabel(selected)}{selected.exitCode !== null ? ` · ${t('exitCode')} ${selected.exitCode}` : ''}</span></div>{selected.state === 'running' ? <button className="secondary-button small" type="button" disabled={busy} onClick={() => void stop()}><CircleStop size={15} /> {tx('Stoppen')}</button> : null}</div><Suspense fallback={<p>{tx('Terminal wird geladen…')}</p>}><SessionTerminal session={selected} ariaLabel={tx('Interaktives Befehlsterminal')} onInput={(id, data) => window.studio.writeCommandTerminal({ terminalId: id, data }).catch(reason => { throw Error(localTerminalProblem(language, reason)); })} onResize={(id, cols, rows) => window.studio.resizeCommandTerminal({ terminalId: id, cols, rows })} /></Suspense><TerminalHeightHandle language={language} />{selected.state !== 'running' && !selected.exitPending ? <OutputErrorPanel key={selected.id} projectId={projectId} sourceKind="command" sourceId={selected.id} columns={columns} onCreated={onOpenCard} /> : null}</> : null}
      </section>
    </div> : !error && <section className="command-terminal-intro">
      <TerminalSquare size={22} aria-hidden="true" />
      <div><h3>{tx('Erster Befehl')}</h3>
        <p>{tx('Starte')} {shell === 'powershell' ? 'PowerShell' : tx('die Eingabeaufforderung')}. {tx('Mit')} <code>git status</code> {tx('siehst du in einem Git-Projekt die lokalen Änderungen.')}</p>
        <p>{tx('Du gibst die Befehle selbst ein. Agentenläufe und ihre Ausgaben findest du auf der jeweiligen Karte.')}</p>
      </div>
    </section>}
    <details className="command-terminal-help"><summary>{tx('Wie lange läuft ein Terminal?')}</summary>
      <p>{t('localStays')}</p>
    </details>
  </div>;
}
