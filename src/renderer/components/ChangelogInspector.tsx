import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, FileCode2, X } from 'lucide-react';
import type { ProjectChangelog } from '../../shared/changelog';
import { cardLabel, fullTime, type HistoryDetail } from '../changelog-layout';

type Props = {
  result: ProjectChangelog;
  detail: HistoryDetail;
  onClose: () => void;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
};

export function ChangelogInspector({ result, detail, onClose, onOpenCard, onOpenSession }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [trail, setTrail] = useState<HistoryDetail[]>([]);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const selected = trail.at(-1) ?? detail;
  useEffect(() => {
    const node = ref.current!;
    node.scrollTop = 0;
    node.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  }, [selected]);
  function next(value: HistoryDetail) { setTrail((items) => [...items, value]); }
  function card(id: string, title: string) {
    return <button type="button" className="cl-link" key={id} disabled={!onOpenCard} title={id}
      onClick={() => { onClose(); onOpenCard?.(id); }}>{cardLabel(id)} · {title} <ArrowUpRight size={14} /></button>;
  }
  function content(value: HistoryDetail) {
    if (value.kind === 'run') {
      const current = result.agentRuns.find((run) => run.id === value.run.id);
      const run = current ?? value.run;
      const status = !current ? 'Nicht mehr im aktuellen Abruf' : run.state === 'running' ? 'Läuft' : run.state === 'stopped' ? 'Gestoppt'
        : run.state === 'failed' || (run.exitCode ?? 0) !== 0 ? 'Fehlgeschlagen' : 'Beendet';
      return <>
        <h3 tabIndex={-1}><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /></h3>
        <dl><dt>Karte</dt><dd title={run.cardId}>{cardLabel(run.cardId)} · {run.cardTitle}</dd>
          <dt>Lauf</dt><dd>{status}{run.exitCode !== null && ' · Exit ' + run.exitCode}</dd>
          <dt>Beginn</dt><dd>{fullTime(run.startedAt)}</dd>
          {run.lastOutputAt && <><dt>Letzte Ausgabe</dt><dd>{fullTime(run.lastOutputAt)}</dd></>}
          {run.endedAt && <><dt>Ende</dt><dd>{fullTime(run.endedAt)}</dd></>}
          <dt>Quelle</dt><dd>{run.origin === 'queue' ? 'Projekt-Queue' : run.origin === 'workflow' ? 'Workflow' : 'Direkter Lauf'}</dd>
        </dl>
        {onOpenSession && <button className="cl-link" type="button" onClick={() => { onClose(); onOpenSession(run.id); }}>Sitzung öffnen <ArrowUpRight size={14} /></button>}
        {onOpenCard && <button className="cl-link" type="button" onClick={() => { onClose(); onOpenCard(run.cardId); }}>Karte öffnen <ArrowUpRight size={14} /></button>}
      </>;
    }
    if (value.kind === 'group') return <>
      <h3 tabIndex={-1}>{value.points.length} Git-Ereignisse</h3>
      {value.points.map(({ at, push, commit }, index) => <button key={index} type="button" className="cl-link"
        onClick={() => next(push ? { kind: 'push', push } : { kind: 'commit', commit })}>
        <small>{fullTime(at)}</small> {push ? 'Push auf ' + push.targetRef : commit.subject}</button>)}
    </>;
    if (value.kind === 'push') {
      const { push } = value;
      const commit = result.commits.find((c) => c.hash === push.hash);
      return <>
        <h3 tabIndex={-1}>Push auf {push.targetRef}</h3>
        <dl><dt>Zeitpunkt</dt><dd>{fullTime(push.pushedAt)}</dd>
          <dt>Zielstand</dt><dd><code>{push.hash}</code></dd></dl>
        {commit ? <button className="cl-link" type="button" onClick={() => next({ kind: 'commit', commit })}>{commit.subject} <ArrowUpRight size={14} /></button>
          : <p>Der Zielcommit liegt außerhalb der geladenen Historie.</p>}
        <p>Der Zeitpunkt stammt aus dem lokalen Git-Reflog. Es zeigt den damaligen Zielstand.</p>
      </>;
    }
    const { commit } = value;
    const cards = new Map<string, string>();
    const branchOnly = result.scope === 'saved-worktrees' && !commit.sources?.some((source) => source.kind === 'project-head');
    if (branchOnly) for (const source of commit.sources ?? []) {
      if (source.cardId) cards.set(source.cardId, source.cardTitle || source.branch || 'Karte');
    }
    for (const item of result.integrationReceipts) if (item.integratedHead === commit.hash) cards.set(item.cardId, item.cardTitle);
    return <>
      <h3 tabIndex={-1}>{commit.subject}</h3>
      <dl>
        {commit.authorName && <><dt>Git-Autor</dt><dd>{commit.authorName}</dd></>}
        <dt>Zeitpunkt</dt><dd>{fullTime(commit.committedAt)}</dd>
        <dt>Commit</dt><dd><code>{commit.hash}</code></dd>
        <dt>Quelle</dt><dd>{branchOnly ? 'Karten-Worktree' : 'Projekt-HEAD'}</dd>
      </dl>
      {result.pushReceipts?.filter((p) => p.hash === commit.hash).map((push, i) =>
        <button key={i} className="cl-link" type="button" onClick={() => next({ kind: 'push', push })}>
          Push auf {push.targetRef} · {fullTime(push.pushedAt)}</button>)}
      {[...cards].map(([id, title]) => card(id, title))}
      <h4>Geänderte Dateien {commit.fileCount !== undefined && '· ' + commit.fileCount}</h4>
      {commit.files ? commit.files.map((file, i) => <div className="cl-file" key={i}>
        <FileCode2 size={15} aria-hidden="true" /><code>{file.path}</code>
        {file.additions === null || file.deletions === null ? <small>Binärdatei</small>
          : <><span>+{file.additions}</span><span>−{file.deletions}</span></>}
      </div>) : <p>Für diesen Commit sind keine Dateidetails verfügbar.</p>}
      {commit.fileCount !== undefined && commit.files && commit.fileCount > commit.files.length &&
        <p>{commit.fileCount - commit.files.length} weitere Dateien wurden nicht geladen.</p>}
    </>;
  }
  return <dialog ref={ref} className="cl-inspector" aria-label="Details zum Verlauf"
    onCancel={onClose} onClick={(event) => {
      if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <header>{trail.length > 0 && <button type="button" aria-label="Zurück" onClick={() => setTrail(trail.slice(0, -1))}><ArrowLeft size={17} /></button>}
      {selected.kind === 'run' ? 'Agentenlauf' : selected.kind === 'commit' ? 'Commit' : 'Git'}
      <button aria-label="Schließen" type="button" onClick={onClose}><X size={18} /></button>
    </header>
    <div>{content(selected)}</div>
  </dialog>;
}
