import { useState } from 'react';
import { ArrowUpRight, FileCode2, GitCommitHorizontal } from 'lucide-react';
import type { TeamMemberResultPreview } from '../../main/team-member-result-preview';
import { fullTime, shortDay } from '../changelog-layout';
import { historyAccess, type TeamHistory, type TeamHistoryRun } from '../team-changelog';
import { validOid } from '../team-project-activity';
import { ChangelogDrawer, ChangelogRevision } from './ChangelogInspector';

type Props = Pick<TeamHistory, 'scope' | 'runs'> & {
  onDenied: () => void;
  onOpenCard: (id: string) => void;
};

function matches(preview: TeamMemberResultPreview, run: TeamHistoryRun) {
  return preview.runId === run.runId && preview.cardId === run.cardId &&
    preview.branch === 'branchloom/member-' + run.runId &&
    validOid(preview.baseCommit) && validOid(preview.headCommit) &&
    preview.commits.every(commit => validOid(commit.hash)) &&
    (preview.headCommit === preview.baseCommit ? preview.commitCount === 0 :
      preview.commitCount >= preview.commits.length && preview.commits[0]?.hash === preview.headCommit);
}

function Worktree({ preview }: { preview: TeamMemberResultPreview }) {
  return <>
    <dl>
      <dt>Ausgangsstand</dt><dd><ChangelogRevision hash={preview.baseCommit} /></dd>
      <dt>Lokaler HEAD</dt><dd><ChangelogRevision hash={preview.headCommit} /></dd>
    </dl>
    <p>Aktueller Stand im Worktree dieses Laufs. Er kann sich nach Laufende geändert haben.</p>
    {preview.commitCount ? <>
      <h4>Commits seit der Basis · {preview.commitCount}</h4>
      {preview.commits.map(commit => <div key={commit.hash} className="team-history-commit">
        <bdi>{commit.subject || 'Ohne Betreff'}</bdi><ChangelogRevision hash={commit.hash} />
      </div>)}
      {preview.commitsTruncated && <p>Nur die ersten {preview.commits.length} Commits sind geladen.</p>}
      {preview.eligibleForContentReview && <>
        <h4>Geänderte Dateien · {preview.changedPaths.length}</h4>
        {preview.changedPaths.map(path => <div className="cl-file" key={path}>
          <FileCode2 size={15} aria-hidden="true" /><code>{path}</code>
        </div>)}
      </>}
    </> : <p>Keine Commits seit dem Startstand.</p>}
    <p>Die Vorschau bleibt auf diesem Gerät. Sie bestätigt weder eine Übernahme noch einen Push.</p>
  </>;
}

function Run({ scope, run, onOpenCard, onDenied }: Omit<Props, 'runs'> & { run: TeamHistoryRun }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<TeamMemberResultPreview | null>(null);
  const close = () => setOpen(false);
  async function inspect() {
    if (busy) return;
    setOpen(true); setBusy(true); setPreview(null);
    try {
      const { workspaceId, projectId } = scope;
      const { cardId, runId } = run;
      // The main process also verifies the active device and owner of this exact worktree.
      const result = await window.studio.previewTeamMemberResult({ workspaceId, projectId, cardId, runId })
        .catch(() => null);
      const access = await historyAccess(scope);
      if (!access.canStartAgent) throw Error();
      if (result && matches(result, run)) setPreview(result);
    } catch { onDenied(); }
    finally { setBusy(false); }
  }
  return <li>
    <button className="cl-event-row" type="button" disabled={busy} aria-haspopup="dialog" onClick={() => void inspect()}>
      <GitCommitHorizontal size={17} aria-hidden="true" />
      <span className="cl-event-copy"><strong><bdi>{run.title}</bdi></strong>
        <small>{run.label} · {busy ? 'Wird geprüft…' : 'Lokale Commits ansehen'}</small>
      </span>
      <time dateTime={run.at} title={fullTime(run.at)}>{shortDay(Date.parse(run.at))}</time>
    </button>
    {open && <ChangelogDrawer title="Auf diesem Gerät" onClose={close}>
      <h3 tabIndex={-1}>{run.title}</h3>
      <button type="button" className="cl-link" onClick={() => { close(); onOpenCard(run.cardId); }}>
        Karte {run.label} öffnen <ArrowUpRight size={14} aria-hidden="true" />
      </button>
      <p title={run.runId}>Lauf {run.runId.slice(0, 8)} · Erfolg gemeldet am {fullTime(run.at)}</p>
      {busy ? <p role="status">Die lokale Git-Kopie wird geprüft…</p>
        : preview ? <Worktree preview={preview} /> :
          <p role="alert">Der Worktree dieses Laufs ist auf diesem Gerät nicht verfügbar oder hat sich geändert.</p>}
    </ChangelogDrawer>}
  </li>;
}

export function TeamChangelogRuns({ runs, ...props }: Props) {
  return <aside className="cl-feed cl-events" aria-label="Eigene Läufe">
    <header><h3>Eigene Läufe</h3></header>
    <p>Aus den letzten fünf abgeschlossenen Teamläufen. Nur deine erfolgreich gemeldeten Läufe lassen sich hier lokal prüfen.</p>
    <ol>{runs.map(run => <Run key={run.runId} run={run} {...props} />)}</ol>
  </aside>;
}
