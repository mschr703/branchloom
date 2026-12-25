import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, FileCode2, GitCommitHorizontal } from 'lucide-react';
import type { TeamMemberResultPreview } from '../../main/team-member-result-preview';
import { MEMBER_RUN_STALE_AFTER_MS } from '../../shared/member-run-freshness';
import { historyAccess, historyAccessDenied, type TeamHistory, type TeamHistoryRun } from '../team-changelog';
import { currentRead, validOid } from '../team-project-activity';
import { useUiLanguage } from '../ui-language';
import { projectActivityText } from '../team-project-language';
import { ChangelogDrawer, ChangelogRevision } from './ChangelogInspector';
import './changelog.css';
import './team-changelog.css';

type Props = Pick<TeamHistory, 'scope' | 'runs'> & {
  onDenied: () => void;
  onOpenCard: (id: string) => void;
};

function matches(preview: TeamMemberResultPreview, run: TeamHistoryRun) {
  return preview.runId === run.runId && preview.cardId === run.cardId &&
    preview.branch === 'branchloom/member-' + run.runId &&
    validOid(preview.baseCommit) && validOid(preview.headCommit) &&
    Number.isSafeInteger(preview.commitCount) && Array.isArray(preview.commits) &&
    preview.commits.every(commit => validOid(commit.hash) && typeof commit.subject === 'string') &&
    Array.isArray(preview.changedPaths) && (preview.eligibleForContentReview !== true ||
      !preview.pathsTruncated && !preview.blockers?.length && preview.changedPaths.every(path =>
        typeof path === 'string' && !/[\\:\x00-\x1f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..'))) &&
    (preview.headCommit === preview.baseCommit ? preview.commitCount === 0 && !preview.commits.length :
      preview.commitCount >= preview.commits.length && preview.commits[0]?.hash === preview.headCommit);
}

function Worktree({ preview }: { preview: TeamMemberResultPreview }) {
  const t = projectActivityText[useUiLanguage()];
  return <>
    <dl>
      <dt>{t.initial}</dt><dd><ChangelogRevision hash={preview.baseCommit} /></dd>
      <dt>{t.head}</dt><dd><ChangelogRevision hash={preview.headCommit} /></dd>
    </dl>
    <p>{t.snapshot}</p>
    {preview.commitCount ? <>
      <h4>{t.commits} · {preview.commitCount}</h4>
      {preview.commits.map(commit => <div key={commit.hash} className="team-history-commit">
        <bdi>{commit.subject || t.noSubject}</bdi><ChangelogRevision hash={commit.hash} />
      </div>)}
      {preview.commitsTruncated && <p>{t.loaded} · {preview.commits.length}</p>}
    </> : !preview.open && <p>{t.noCommits}</p>}
    {preview.eligibleForContentReview === true && <>
      <h4>{t.files} · {preview.changedPaths.length}</h4>
      {preview.open && <p>{t.openFiles}</p>}
      {preview.changedPaths.map(path => <div className="cl-file" key={path}>
        <FileCode2 size={15} aria-hidden="true" /><code>{path}</code>
      </div>)}
    </>}
    <p>{t.private}</p>
  </>;
}

type InspectionProps = Omit<Props, 'runs'> & { run: TeamHistoryRun; compact?: boolean };
type Inspection = 'loading' | 'expired' | 'unavailable' | TeamMemberResultPreview;

/** One explicit, read-only inspection. Neither the activity list nor the changelog prefetch local Git data. */
export function TeamRunInspection(props: InspectionProps) {
  const { scope, run } = props;
  return <Run key={JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId, run.cardId, run.runId, run.at])}
    {...props} />;
}

function Run({ scope, run, onOpenCard, onDenied, compact }: InspectionProps) {
  const t = projectActivityText[useUiLanguage()];
  const [preview, setPreview] = useState<Inspection | null>(null);
  const request = useRef<number | null>(null);
  function invalidate() {
    if (request.current !== null) window.clearTimeout(request.current);
    request.current = null;
  }
  function close() { invalidate(); setPreview(null); }
  useLayoutEffect(() => {
    document.addEventListener('visibilitychange', close);
    return () => { invalidate(); document.removeEventListener('visibilitychange', close); };
  }, []);
  async function inspect() {
    if (request.current !== null || document.hidden || !scope.expectedMemberId) return;
    const started = Date.now();
    const timeout = window.setTimeout(() => { invalidate(); setPreview('expired'); }, MEMBER_RUN_STALE_AFTER_MS);
    request.current = timeout;
    setPreview('loading');
    const current = () => request.current === timeout && !document.hidden && currentRead(started, Date.now());
    try {
      // Main checks the coordinator's current run, authenticated member and local device before reading Git.
      const result = await window.studio.previewTeamMemberResult({ ...scope, cardId: run.cardId, runId: run.runId })
        .catch(reason => {
          if (historyAccessDenied(reason)) throw reason;
          return null;
        });
      if (!current()) return;
      const access = await historyAccess(scope);
      if (!current()) return;
      if (access.canStartAgent !== true) { onDenied(); return; }
      setPreview(result && matches(result, run) ? result : 'unavailable');
    } catch { if (current()) onDenied(); }
  }
  const busy = preview === 'loading';
  const date = Date.parse(run.at);
  return <>
    <button className={compact ? 'tpa-inspect' : 'cl-event-row'} type="button" disabled={busy}
      aria-haspopup="dialog" onClick={() => void inspect()}>
      <GitCommitHorizontal size={17} aria-hidden="true" />
      {compact ? (busy ? t.checking : t.localResult) : <>
        <span className="cl-event-copy"><strong><bdi>{run.title}</bdi></strong>
          <small>{run.label} · {busy ? t.checking : t.localCommits}</small>
        </span>
        <time dateTime={run.at} title={t.longDate.format(date)}>{t.shortDate.format(date)}</time>
      </>}
    </button>
    {preview && <ChangelogDrawer title={t.here} onClose={close}>
      <h3 tabIndex={-1}>{run.title}</h3>
      <button type="button" className="cl-link" onClick={() => { close(); onOpenCard(run.cardId); }}>
        {t.openCard} · {run.label} <ArrowUpRight size={14} aria-hidden="true" />
      </button>
      <p title={run.runId}>{t.run} {run.runId.slice(0, 8)} · {t.succeeded} · {t.longDate.format(date)}</p>
      {busy ? <p role="status">{t.checkGit}</p>
        : typeof preview === 'object' ? <Worktree preview={preview} /> :
          <p role="alert">{preview === 'expired' ? t.expiredResult : t.noResult}</p>}
    </ChangelogDrawer>}
  </>;
}

export function TeamChangelogRuns({ runs, ...props }: Props) {
  const t = projectActivityText[useUiLanguage()];
  return <aside className="cl-feed cl-events" aria-label={t.ownRuns}>
    <header><h3>{t.ownRuns}</h3></header>
    <p>{t.latest}</p>
    <ol>{runs.map(run => <li key={run.runId}><TeamRunInspection run={run} {...props} /></li>)}</ol>
  </aside>;
}
