import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CloudCheck, GitBranch, Search } from 'lucide-react';
import type { ChangelogCommit, ProjectChangelog } from '../../shared/changelog';
import './changelog-commits.css';

type Props = {
  result: ProjectChangelog;
  gitAuthor: string;
  onOpenCommit: (commit: ChangelogCommit) => void;
  cardLabel: (cardId: string) => string;
};

const pageSize = 10;
const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const timestamp = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

function LineChanges({ files, fileCount }: ChangelogCommit) {
  if (!files?.length || files.length !== fileCount) return null;
  let added = 0;
  let removed = 0;
  for (const file of files) {
    if (file.additions === null || file.deletions === null) return null;
    added += file.additions;
    removed += file.deletions;
  }
  return <span className="changelog-commits-changes">
    <span>+{added}</span> <span>−{removed}</span>
  </span>;
}

function commitRows({ result, gitAuthor, cardLabel }: Props, query: string) {
  const search = query.trim().toLowerCase().replaceAll('\\', '/');
  return result.commits.filter((commit) => !gitAuthor || commit.authorName === gitAuthor).map((commit) => {
    // A worktree shares its base history with HEAD. That history is not linked to its card.
    const worktrees = result.scope === 'saved-worktrees' && !commit.sources?.some((source) => source.kind === 'project-head')
      ? commit.sources?.filter((source) => source.kind === 'card-worktree') ?? [] : [];
    const attached = worktrees.length ? worktrees : result.integrationReceipts.filter((entry) => entry.integratedHead === commit.hash);
    const cards = [...attached, ...(commit.linkedRuns ?? [])];
    const labels = [...new Set(cards.map((card) => card.cardId ? cardLabel(card.cardId) : card.cardTitle).filter(Boolean))];
    return { commit, cards, labels, worktree: worktrees.length > 0 };
  }).filter(({ commit, cards, labels }) => !search
    || [commit.subject, commit.hash, commit.authorName, ...labels, ...commit.linkedRuns?.map(run => run.agentName) ?? [], ...cards.flatMap((card) => [card.cardId, card.cardTitle])]
      .some((value) => value?.toLowerCase().includes(search))
    || commit.files?.some((file) => file.path.toLowerCase().includes(search)));
}

function emptyMessage(result: ProjectChangelog, filtered: boolean) {
  if (result.state === 'no-repository') return 'Der Projektordner ist kein Git-Repository.';
  if (result.state === 'no-commits') return 'Dieses Git-Repository hat noch keinen Commit.';
  return filtered ? 'Keine passenden Commits in den geladenen Daten.' : 'Keine Commits im gewählten Zeitraum.';
}

export function ChangelogCommits(props: Props) {
  const { result, gitAuthor, onOpenCommit } = props;
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const focusHash = useRef<string | undefined>(undefined);
  useEffect(() => { setQuery(''); setLimit(pageSize); }, [result.projectId]);
  useEffect(() => { setLimit(pageSize); }, [result.scope, result.period, gitAuthor]);
  const rows = commitRows(props, query);
  const checkedDay = day.format(new Date(result.checkedAt));
  const remaining = rows.length - limit;
  const partialFiles = query.trim() && result.commits.some((commit) => commit.files?.length !== commit.fileCount || !commit.files);

  return <section className="changelog-commits" aria-label="Commits">
    <header className="changelog-commits-header">
      <h3>Commits</h3>
      {result.head && <span className="changelog-commits-scope">
        <GitBranch size={14} aria-hidden="true" />HEAD{result.scope === 'saved-worktrees' && ' + Worktrees'}
      </span>}
      <label className="changelog-commits-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="Commits suchen" placeholder="Commits suchen" value={query}
          title="Nach Betreff, Git-Autor, Agent, Hash, Karte oder Dateipfad suchen"
          onChange={(event) => { setQuery(event.target.value); setLimit(pageSize); }} />
      </label>
    </header>
    {rows.length ? <>
      <span className="sr-only" role="status">{rows.length} {rows.length === 1 ? 'Commit' : 'Commits'}</span>
      <ol>{rows.slice(0, limit).map(({ commit, labels, worktree }) => {
        const date = new Date(commit.committedAt);
        const push = result.pushReceipts?.find((receipt) => receipt.hash === commit.hash);
        return <li key={commit.hash}>
          <button type="button" className="changelog-commits-row" data-commit={commit.hash}
            ref={(button) => {
              if (button && focusHash.current === commit.hash) { focusHash.current = undefined; button.focus(); }
            }}
            onClick={() => onOpenCommit(commit)}>
            <time dateTime={commit.committedAt} title={timestamp.format(date)}>
              {day.format(date) !== checkedDay && <span>{day.format(date)}</span>}
              {time.format(date)}
            </time>
            <span className="changelog-commits-rail" aria-hidden="true" />
            <span className="changelog-commits-message">
              <strong title={commit.subject}>{commit.subject}</strong>
              <small>
                {commit.authorName && <span title={commit.authorName}><span className="sr-only">Git-Autor </span>{commit.authorName}</span>}
                {(worktree || labels.length > 0) && <span>{worktree ? 'Worktree' : commit.linkedRuns?.length ? 'Karte' : 'Übernahme'} {labels.join(', ')}</span>}
                {commit.linkedRuns?.slice(0, 2).map(run => <span key={run.sessionId} title="Lauf mit diesem Endstand">
                  <AgentIdentity agentId={run.agentId} sessionId={run.sessionId} name={run.agentName} /></span>)}
                {commit.fileCount !== undefined && <span>{commit.fileCount} {commit.fileCount === 1 ? 'Datei' : 'Dateien'}</span>}
                <LineChanges {...commit} />
              </small>
            </span>
            {push && <span className="changelog-commits-push" title={'Push nach ' + push.targetRef + ' · ' + timestamp.format(new Date(push.pushedAt))}>
              <CloudCheck size={15} aria-hidden="true" /><span>Gepusht</span>
            </span>}
            <code title={commit.hash}>{commit.hash.slice(0, 7)}</code>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </li>;
      })}</ol>
      {remaining > 0 && <button type="button" className="changelog-commits-more" onClick={() => {
        focusHash.current = rows[limit]?.commit.hash;
        setLimit(limit + pageSize);
      }}><ChevronDown size={14} aria-hidden="true" />Weitere Commits anzeigen ({remaining})</button>}
    </> : <p role="status">{emptyMessage(result, Boolean(query.trim() || gitAuthor))}</p>}
    {partialFiles && <p>Die Dateisuche berücksichtigt nur geladene Pfade.</p>}
    {result.moreAvailable && <p>Weitere Commits wurden nicht geladen.</p>}
  </section>;
}
