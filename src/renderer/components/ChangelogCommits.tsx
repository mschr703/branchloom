import { AgentIdentity } from './AgentIdentity';
import { CloudCheck, GitBranch } from 'lucide-react';
import type { ChangelogCommit, ProjectChangelog } from '../../shared/changelog';
import { ChangelogList, type ChangelogRow } from './ChangelogList';
import { commitCardSources } from '../changelog-card-stories';

type Props = {
  result: ProjectChangelog;
  gitAuthor: string;
  cardId?: string;
  onOpenCommit: (commit: ChangelogCommit) => void;
  cardLabel: (cardId: string) => string;
};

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

function emptyMessage(result: ProjectChangelog, filtered: boolean) {
  if (result.state === 'no-repository') return 'Der Projektordner ist kein Git-Repository.';
  if (result.state === 'no-commits') return 'Dieses Git-Repository hat noch keinen Commit.';
  return filtered ? 'Keine passenden Commits in den geladenen Daten.' : 'Keine Commits im gewählten Zeitraum.';
}

export function ChangelogCommits({ result, gitAuthor, onOpenCommit, cardLabel, cardId }: Props) {
  const items = result.commits.filter(commit => (!gitAuthor || commit.authorName === gitAuthor) &&
    (!cardId || commitCardSources(result, commit).some(source => source.cardId === cardId))).map((commit): ChangelogRow => {
    const cards = commitCardSources(result, commit);
    const worktrees = cards.filter(item => 'kind' in item && item.kind === 'card-worktree');
    const labels = [...new Set(cards.map((card) => card.cardId ? cardLabel(card.cardId) : card.cardTitle).filter(Boolean))];
    const push = result.pushReceipts?.find((receipt) => receipt.hash === commit.hash);
    return {
      id: commit.hash, hash: commit.hash, at: commit.committedAt, title: commit.subject,
      terms: [commit.authorName, ...labels, ...commit.linkedRuns?.map(run => run.agentName) ?? [],
        ...cards.flatMap(card => [card.cardId, card.cardTitle]), ...commit.files?.map(file => file.path) ?? []],
      summary: <>
        {commit.authorName && <span title={commit.authorName}><span className="sr-only">Git-Autor </span>{commit.authorName}</span>}
        {(worktrees.length > 0 || labels.length > 0) && <span>{worktrees.length ? 'Worktree' : commit.linkedRuns?.length ? 'Karte' : 'Übernahme'} {labels.join(', ')}</span>}
        {commit.linkedRuns?.slice(0, 2).map(run => <span key={run.sessionId} title="Lauf mit diesem Endstand">
          <AgentIdentity agentId={run.agentId} sessionId={run.sessionId} name={run.agentName} /></span>)}
        {commit.fileCount !== undefined && <span>{commit.fileCount} {commit.fileCount === 1 ? 'Datei' : 'Dateien'}</span>}
        <LineChanges {...commit} />
      </>,
      badge: push && <span className="changelog-commits-push" title={'Push nach ' + push.targetRef + ' · ' + timestamp.format(new Date(push.pushedAt))}>
        <CloudCheck size={15} aria-hidden="true" /><span>Gepusht</span>
      </span>,
      open: () => onOpenCommit(commit),
    };
  });
  const partialFiles = result.commits.some((commit) => commit.files?.length !== commit.fileCount || !commit.files);
  return <ChangelogList key={result.projectId} items={items} title="Commits" singular="Commit"
    scope={result.head && <><GitBranch size={14} aria-hidden="true" />HEAD{result.scope === 'saved-worktrees' && ' + Worktrees'}</>}
    checkedAt={result.checkedAt} filter={JSON.stringify([result.scope, result.period, gitAuthor])}
    searchHint="Nach Betreff, Git-Autor, Agent, Hash, Karte oder Dateipfad suchen"
    empty={searching => emptyMessage(result, searching || Boolean(gitAuthor || cardId))}
    searchNote={partialFiles ? 'Die Dateisuche berücksichtigt nur geladene Pfade.' : undefined}>
    {result.moreAvailable && <p>Weitere Commits wurden nicht geladen.</p>}
  </ChangelogList>;
}
