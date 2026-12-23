import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleHelp, FileText, GitPullRequest, Link2, ListChecks, X } from 'lucide-react';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useWorkspaceText } from '../workspace-language';
import './whiteboard-batch-preview.css';

export interface BatchRow {
  id: string;
  title: string;
  description?: string;
  kind: 'task' | 'linked' | 'question' | 'pending' | 'other';
  detail?: string;
  version: string | number;
}
interface Checked<T> { data: T; title: string; description: string; columnName: string; detail?: string }
interface Entry<T> extends Checked<T> { row: BatchRow; mutationId: string }
interface BatchProps<T> {
  rows: BatchRow[];
  columns: { id: string; name: string }[];
  mode: 'local' | 'admin' | 'request';
  disabled: boolean;
  status?: string;
  onClose: () => void;
  prepare: (id: string, columnId: string) => Promise<Checked<T>>;
  commit: (data: T, mutationId: string) => Promise<void>;
  onSettled: () => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}

const groups = [
  ['task', 'Neue Aufgaben', ListChecks],
  ['linked', 'Bereits verknüpft', Link2],
  ['pending', 'In Prüfung', GitPullRequest],
  ['question', 'Offene Fragen', CircleHelp],
  ['other', 'Weitere Entwürfe', FileText],
] as const;

/** Only explicit choices become requests. Each acknowledgement is independent and survives a later failure. */
export function WhiteboardBatchPreview<T>(props: BatchProps<T>) {
  const { rows, columns, mode, disabled, onClose } = props;
  const tx = useWorkspaceText();
  const language = useUiLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const running = useRef(false);
  const stop = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [verified, setVerified] = useState(0);
  const current = useRef(props);
  const [initialMode] = useState(mode);
  const [checked, setChecked] = useState<string[]>([]);
  const [columnId, setColumnId] = useState('');
  const [preview, setPreview] = useState<Entry<T>[]>([]);
  const [completed, setCompleted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; reason: string } | 'reopen' | null>(null);
  const [attempted, setAttempted] = useState(false);
  const candidates = rows.filter(row => row.kind === 'task');
  const chosen = candidates.filter(row => checked.includes(row.id));
  const column = columns.find(item => item.id === columnId);
  const reviewing = preview.length > 0;
  const done = reviewing && completed === preview.length;
  const request = mode === 'request';

  useLayoutEffect(() => { current.current = props; });
  useLayoutEffect(() => {
    const element = dialog.current!;
    active.current = true;
    element.showModal();
    return () => { active.current = false; element.close(); };
  }, []);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [reviewing]);

  const unchanged = (row: BatchRow, name: string, latest = current.current) => {
    return active.current && !latest.disabled && latest.mode === initialMode &&
      latest.columns.some(item => item.id === columnId && item.name === name) &&
      latest.rows.some(item => item.id === row.id && item.version === row.version && item.kind === 'task' && item.title === row.title);
  };
  const failure = error === 'reopen' ? tx('Bitte das Whiteboard neu öffnen.') : error && error.title + ' · ' + shownFailure(language, error.reason);
  const changedText = tx('Die Auswahl hat sich geändert. Bitte erneut prüfen.');
  const stale = mode !== initialMode || (reviewing && !done && !disabled &&
    preview.slice(completed).some(item => !unchanged(item.row, item.columnName, props)));
  const toggle = (id: string) => setChecked(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);

  async function run(confirm: boolean) {
    if (running.current || disabled || done || stale || !column || confirm !== reviewing || (!confirm && !chosen.length)) return;
    running.current = true;
    stop.current = false; setStopping(false); setVerified(0);
    setBusy(true); props.onBusyChange?.(true); setError(null);
    let working = '';
    let failed = false;
    try {
      if (!confirm) {
        const entries: Entry<T>[] = [];
        for (const row of chosen) {
          working = row.title;
          if (!unchanged(row, column.name)) throw new Error(changedText);
          const result = await current.current.prepare(row.id, columnId);
          if (stop.current || !active.current) return;
          if (!unchanged(row, result.columnName) || result.columnName !== column.name) throw new Error(changedText);
          entries.push({ ...result, row, mutationId: crypto.randomUUID() });
          setVerified(entries.length);
        }
        setPreview(entries);
      } else {
        setAttempted(true);
        for (let index = completed; index < preview.length; index++) {
          const entry = preview[index]!;
          working = entry.title;
          if (!unchanged(entry.row, entry.columnName)) throw new Error(changedText);
          await current.current.commit(entry.data, entry.mutationId);
          if (!active.current) return;
          setCompleted(index + 1);
          if (stop.current) return;
        }
      }
    } catch (reason) {
      failed = true;
      if (active.current) setError({ title: working, reason: failureText(reason) });
    } finally {
      if ((confirm || failed) && active.current) {
        try { await current.current.onSettled(); }
        catch { if (active.current) setError('reopen'); }
      }
      running.current = false;
      if (active.current) { setBusy(false); current.current.onBusyChange?.(false); }
    }
  }

  return createPortal(<dialog className="wb-batch" ref={dialog} aria-labelledby="wb-batch-title"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!running.current) onClose(); }}>
    <header>
      <h3 id="wb-batch-title">{tx('Sammelvorschau')}</h3>
      <button type="button" aria-label={tx('Schließen')} data-wb-batch="close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="wb-batch-scroll" ref={list} aria-busy={busy}>
      {reviewing ? <>
        <p>{request ? tx('Jede Aufgabe wird einzeln zur Admin-Prüfung eingereicht.')
          : mode === 'local' ? tx('Ausgewählte Entwürfe werden mit ihren neuen Karten in den Plan übernommen.')
          : tx('Jede Aufgabe wird einzeln angelegt und mit ihrer Box verknüpft.')}</p>
        <p>{tx('Keine Abhängigkeiten oder Agentenstarts.')}</p>
        <h4>{tx('Zielspalte')} · <bdi>{preview[0]!.columnName}</bdi></h4>
        {preview.map(({ row, title, description, detail }, index) =>
          <div className="wb-batch-row" key={row.id} data-completed={index < completed}>
            <span className="wb-batch-index">{index < completed ? <Check size={16} aria-label={tx('Bestätigt')} /> : index + 1}</span>
            <div><bdi>{title}</bdi>{description && <p dir="auto">{description}</p>}{detail && <small>{detail}</small>}</div>
          </div>)}
      </> : <>
        {candidates.length > 0 && <label className="wb-batch-target">{tx('Zielspalte')}
          <select data-wb-batch="column" disabled={busy || !columns.length} value={column?.id ?? ''}
            onChange={event => { setColumnId(event.target.value); setError(null); }}>
            <option value="">{columns.length ? tx('Spalte wählen') : tx('Keine Spalte ohne Autostart verfügbar')}</option>
            {columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
        {groups.map(([kind, title, Icon]) => {
          const items = rows.filter(item => item.kind === kind);
          if (!items.length) return null;
          return <section key={kind} data-batch-group={kind}>
            <h4><Icon size={16} aria-hidden />{tx(title)} · {items.length}
              {kind === 'task' && <button type="button" disabled={busy}
                onClick={() => setChecked(chosen.length === candidates.length ? [] : candidates.map(item => item.id))}>
                {chosen.length === candidates.length ? tx('Auswahl aufheben') : tx('Alle auswählen')}</button>}
            </h4>
            {items.map(row => {
              const content = <span><bdi>{row.title}</bdi>{row.detail && <small>{row.detail}</small>}</span>;
              return kind === 'task' ? <label className="wb-batch-row" key={row.id}>
                <input type="checkbox" data-wb-batch="choose" checked={checked.includes(row.id)} disabled={busy}
                  onChange={() => { toggle(row.id); setError(null); }} />{content}
              </label> : <div className="wb-batch-row" key={row.id}>{content}</div>;
            })}
          </section>;
        })}
        {!candidates.length && !disabled && <p>{mode === 'local' ? tx('Für neue Aufgaben wähle freie Boxen oder Prozesse.')
          : tx('Für neue Aufgaben wähle freie Bereiche oder Schritte.')}</p>}
      </>}
    </div>
    {error || stale || (disabled && !done) ? <p role="alert">{stale ? changedText : failure || props.status || tx('Vorschau derzeit nicht verfügbar.')}</p> : null}
    <footer>
      {busy && <button type="button" className="text-button" disabled={stopping} data-wb-batch="stop"
        onClick={() => { stop.current = true; setStopping(true); }}>{tx('Nach diesem Eintrag anhalten')}</button>}
      {reviewing && !busy && !attempted && <button className="text-button" type="button" disabled={busy}
        onClick={() => { setPreview([]); setError(null); }}>{tx('Auswahl ändern')}</button>}
      {attempted && <span role="status">{!done && (error || stale) ? tx('Bestätigt') : request ? tx('Eingereicht') : tx('Erstellt')} · {completed}/{preview.length}</span>}
      {done || !reviewing && !candidates.length || stale && attempted ?
        <button type="button" className="primary-button" disabled={busy} onClick={onClose}>{tx('Schließen')}</button>
        : <button type="button" className="primary-button" data-wb-batch={reviewing ? 'confirm' : 'prepare'}
          disabled={busy || disabled || stale || !column || (!reviewing && !chosen.length)}
          onClick={() => void run(reviewing)}>
          {busy ? reviewing ? tx('Speichert…') : tx('Prüft…') : !reviewing ? tx('Vorschau prüfen')
            : attempted ? tx('Erneut versuchen') : request ? tx('Zur Prüfung einreichen') : tx('Karten erstellen')}
          {' · '}{reviewing ? preview.length - completed : busy ? verified + '/' + chosen.length : chosen.length}</button>}
    </footer>
  </dialog>, document.body);
}
