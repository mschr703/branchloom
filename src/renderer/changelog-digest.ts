import { agentCaption, type AgentCaption } from './agent-caption';
import type { ChangelogCommit, ChangelogPushReceipt, ProjectChangelog } from '../shared/changelog';
import type { ProjectMilestone } from '../shared/milestones';
import { commitCardSources } from './changelog-card-stories';

export type HistoryMilestone = Pick<ProjectMilestone, 'id' | 'projectId' | 'createdAt' | 'label' | 'commit'>;

export type DigestEntry = {
  id: string;
  kind: 'head' | 'worktree' | 'qa' | 'review' | 'integration' | 'run' | 'card' | 'codex' | 'push' | 'milestone';
  push?: ChangelogPushReceipt;
  at: string;
  title: string;
  detail: string;
  source: string;
  authorName?: string;
  agentName?: string;
  agentCaption?: AgentCaption;
  cardId?: string;
  qaReportId?: string;
  sessionId?: string;
  commitHash?: string;
  status?: 'passed' | 'failed' | 'error';
};

export type DigestDay = { day: string; entries: DigestEntry[] };
export type ChangelogDigest = { days: DigestDay[]; hidden: number; visible: number };
export type ChangelogEventFilter = 'all' | 'code' | 'integration' | 'qa' | 'review' | 'run' | 'card' | 'codex' | 'push' | 'milestone';

function inProjectHead(commit: ChangelogCommit, scope: ProjectChangelog['scope']): boolean {
  return scope === 'head' || commit.sources?.some((source) => source.kind === 'project-head') === true;
}

/** A person confirmed the column with a passage of the card. That must never read like a run or a check. */
export const confirmedState = (passage?: string) => passage
  ? ` · von einer Person nach dem Kartentext bestätigt: „${passage}“ · kein Agentenlauf, keine Prüfung` : '';

/** A new card has no earlier column. Its confirmed state names the same column twice. */
export const columnChange = (from = 'unbekannt', to = 'unbekannt', passage?: string) =>
  (passage && from === to ? `in „${to}“ angelegt` : `von „${from}“ nach „${to}“ verschoben`) + confirmedState(passage);

/** A chronology of recorded sources, not an inferred story of completed work. */
export function changelogDigest(result: ProjectChangelog, limit = 18,
  filter: { kind?: ChangelogEventFilter; gitAuthor?: string; agentName?: string; cardId?: string;
    milestones?: HistoryMilestone[]; milestoneLabel?: string } = {}): ChangelogDigest {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Digest limit must be a positive integer.');
  const entries: DigestEntry[] = result.commits.map((commit) => {
    const head = inProjectHead(commit, result.scope);
    const cards = [...new Set((commit.sources ?? []).filter((source) => source.kind === 'card-worktree')
      .map((source) => source.cardTitle || source.cardId || 'Karte'))];
    return { id: `commit:${commit.hash}`, kind: head ? 'head' : 'worktree', at: commit.committedAt,
      title: commit.subject, detail: head ? 'Im aktuellen Projekt-HEAD erreichbar' : 'Nur in geprüftem Karten-Worktree',
      source: cards.length && !head ? cards.slice(0, 2).join(', ') + (cards.length > 2 ? ` und ${cards.length - 2} weitere` : '') : commit.hash.slice(0, 8),
      authorName: commit.authorName, commitHash: commit.hash };
  });
  for (const mark of filter.milestones ?? []) {
    const at = Date.parse(mark.createdAt);
    if (mark.projectId !== result.projectId || !(at >= Date.parse(result.since) && at <= Date.parse(result.until)) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(mark.commit)) continue;
    const source = filter.milestoneLabel ?? 'Meilenstein';
    entries.push({ id: 'milestone:' + mark.id, kind: 'milestone', at: mark.createdAt, title: mark.label,
      source, detail: source + ' · ' + mark.commit.slice(0, 12), commitHash: mark.commit });
  }
  result.pushReceipts?.forEach((push, index) => {
    const update = push.mainUpdate;
    const run = update?.pushedBy;
    const overview = update?.commits[0]?.subject;
    const count = update && update.commits.length > 1 ? ' · +' + (update.commits.length - 1) : '';
    entries.push({
      id: 'push:' + index + ':' + push.hash, kind: 'push', at: push.pushedAt,
      title: 'Push auf ' + push.targetRef, detail: overview ? overview + count : 'Zielstand ' + push.hash.slice(0, 7),
      source: 'Lokales Git-Reflog', push, ...(run && { cardId: run.cardId }),
    });
  });
  for (const qa of result.qaObservations) entries.push({
    id: `qa:${qa.id}`, kind: 'qa', at: qa.endedAt, title: qa.cardTitle,
    detail: qa.status === 'passed' ? 'Lokale Browser-QA bestanden' : qa.status === 'failed' ? 'Lokale Browser-QA mit Fehlern' : 'Lokale Browser-QA mit Prüffehler',
    source: `Bericht ${qa.id} · Vorschau nicht an Commit gebunden`, status: qa.status,
    cardId: qa.cardId, qaReportId: qa.id,
  });
  for (const review of result.reviewActivity) entries.push({
    id: `review:${review.cardId}`, kind: 'review', at: review.lastAt, title: review.cardTitle,
    detail: `${review.count} Diff-Kommentar${review.count === 1 ? '' : 'e'} · keine Freigabe`, source: 'Gespeicherte Review-Aktivität',
    cardId: review.cardId,
  });
  for (const card of result.cardEvents ?? []) entries.push({
    id: `card:${card.id}`, kind: 'card', at: card.occurredAt, title: card.cardTitle,
    detail: card.kind === 'completed' ? 'Karte als abgeschlossen markiert'
      : card.kind === 'reopened' ? 'Karte wieder geöffnet'
        : columnChange(card.fromColumnName ?? undefined, card.toColumnName ?? undefined, card.passage).replace(/^./, letter => letter.toUpperCase()),
    source: 'Gespeicherte Kartenänderung', cardId: card.cardId,
  });
  for (const codex of result.codexEvents ?? []) {
    const detail = codex.kind === 'turn-started' ? 'Codex-Turn gestartet'
      : codex.kind === 'turn-completed' ? 'Codex-Turn beendet · Karte damit nicht abgeschlossen'
        : codex.kind === 'command-started' ? 'Befehl gestartet'
          : codex.kind === 'command-finished' ? `Befehl beendet${codex.exitCode === undefined ? ' · Exit unbekannt' : ` · Exit ${codex.exitCode}`}`
            : codex.kind === 'file-change' ? `Dateiänderung gemeldet${codex.fileCount === undefined ? '' : ` · ${codex.fileCount} Pfade`}`
              : 'Fehler gemeldet · Einzelheiten im Laufverlauf';
    const caption = agentCaption({ name: codex.agentName, sessionId: codex.sessionId, kind: 'codex' }, '', ': ' + detail);
    entries.push({
      id: `codex:${codex.id}`, kind: 'codex', at: codex.observedAt, title: codex.cardTitle,
      detail: caption.text, source: 'Codex-CLI-Ereignis · kein geprüfter Gitstand',
      agentName: codex.agentName, agentCaption: caption, cardId: codex.cardId, sessionId: codex.sessionId,
      ...(codex.result === 'failed' ? { status: 'failed' as const } : {}),
    });
  }
  for (const run of result.agentRuns) {
    // An active process is a current state, not a fresh timeline event on
    // every refresh. Keep its actual start time; older starts stay in the
    // separate live summary and outside this period's chronology.
    if (run.state === 'running' && run.startedAt < result.since) continue;
    entries.push({
      id: `run:${run.id}`, kind: 'run', at: run.state === 'running' ? run.startedAt : run.endedAt ?? run.startedAt,
      title: run.cardTitle,
      detail: run.state === 'running' ? `${run.agentName} arbeitet noch`
        : run.state === 'exited' && run.exitCode === 0 ? `${run.agentName} hat den Lauf beendet (Exit 0)`
          : run.state === 'stopped' ? `${run.agentName} wurde gestoppt`
            : `${run.agentName} endete ohne erfolgreichen Exit${run.exitCode === null ? '' : ` (Exit ${run.exitCode})`}`,
      source: run.origin === 'queue' ? 'Projekt-Queue' : run.origin === 'workflow' ? 'Workflow' : 'Direkter Kartenlauf',
      cardId: run.cardId, sessionId: run.id, agentName: run.agentName,
    });
  }
  for (const receipt of result.integrationReceipts) entries.push({
    id: `integration:${receipt.cardId}:${receipt.integratedAt}`, kind: 'integration', at: receipt.integratedAt,
    title: receipt.cardTitle,
    detail: receipt.headPresence === 'present' ? 'Übernahmebeleg · im aktuellen Projekt-HEAD erreichbar'
      : receipt.headPresence === 'missing' ? 'Übernahmebeleg · nicht mehr im aktuellen Projekt-HEAD'
        : 'Übernahmebeleg · aktueller Git-Stand nicht prüfbar',
    source: `${receipt.targetBranch} · ${receipt.integratedHead?.slice(0, 8) ?? 'Gitstand unbekannt'}`,
    cardId: receipt.cardId,
  });
  const linked = filter.cardId && new Set(result.commits.filter(commit =>
    commitCardSources(result, commit).some(link => link.cardId === filter.cardId)).map(commit => commit.hash));
  const selected = entries.filter((entry) => {
    if (linked && entry.cardId !== filter.cardId && (!entry.commitHash || !linked.has(entry.commitHash))) return false;
    if (filter.gitAuthor && (entry.kind !== 'head' && entry.kind !== 'worktree' || entry.authorName !== filter.gitAuthor)) return false;
    if (filter.agentName && (entry.kind !== 'run' && entry.kind !== 'codex' || entry.agentName !== filter.agentName)) return false;
    if (!filter.kind || filter.kind === 'all') return true;
    return filter.kind === 'code' ? entry.kind === 'head' || entry.kind === 'worktree' : entry.kind === filter.kind;
  });
  selected.sort((left, right) => Date.parse(right.at) - Date.parse(left.at) || left.id.localeCompare(right.id));
  const shown = selected.slice(0, limit);
  const days: DigestDay[] = [];
  for (const entry of shown) {
    const day = new Date(entry.at).toLocaleDateString('de-DE', { dateStyle: 'full' });
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return { days, hidden: selected.length - shown.length, visible: shown.length };
}
