import type { ChangelogAgentRun, ChangelogCardEvent, ChangelogCommit, ChangelogIntegrationReceipt, ChangelogQaObservation, ChangelogReviewActivity, ProjectChangelog } from '../shared/changelog';

/** A worktree shares its base with HEAD. Only branch-only membership, an exact
 * integration hash, or an observed session end can link this commit to a card. */
export function commitCardSources(result: ProjectChangelog, commit: ChangelogCommit) {
  const branches = result.scope === 'saved-worktrees' && !commit.sources?.some(row => row.kind === 'project-head')
    ? commit.sources?.filter(row => row.kind === 'card-worktree' && !!row.cardId) ?? [] : [];
  const receipts = result.integrationReceipts.filter(row => row.integratedHead === commit.hash);
  return [...branches, ...receipts, ...(commit.linkedRuns ?? [])];
}

export interface ChangelogCardStory {
  cardId: string;
  title: string;
  lastAt: string;
  integration?: ChangelogIntegrationReceipt;
  run?: ChangelogAgentRun;
  runs: ChangelogAgentRun[];
  qa?: ChangelogQaObservation;
  review?: ChangelogReviewActivity;
  cardEvent?: ChangelogCardEvent;
  worktreeCommits: ChangelogCommit[];
}

/** Join only sources that carry the same stored card ID; Git HEAD commits have no implied card owner. */
export function changelogCardStories(result: ProjectChangelog): ChangelogCardStory[] {
  const cards = new Map<string, ChangelogCardStory>();
  function get(cardId: string, title: string, at: string): ChangelogCardStory {
    let card = cards.get(cardId);
    if (!card) {
      card = { cardId, title, lastAt: at, runs: [], worktreeCommits: [] };
      cards.set(cardId, card);
    }
    if (Date.parse(at) > Date.parse(card.lastAt)) { card.lastAt = at; card.title = title; }
    return card;
  }
  for (const receipt of result.integrationReceipts) {
    const card = get(receipt.cardId, receipt.cardTitle, receipt.integratedAt);
    if (!card.integration || Date.parse(receipt.integratedAt) > Date.parse(card.integration.integratedAt)) card.integration = receipt;
  }
  for (const run of result.agentRuns) {
    const at = run.state === 'running' ? run.lastOutputAt ?? run.startedAt : run.endedAt ?? run.startedAt;
    const card = get(run.cardId, run.cardTitle, at);
    card.runs.push(run);
    const previousAt = card.run?.state === 'running' ? card.run.lastOutputAt ?? card.run.startedAt : card.run?.endedAt ?? card.run?.startedAt;
    if (!card.run || Date.parse(at) > Date.parse(previousAt!)) card.run = run;
  }
  for (const qa of result.qaObservations) {
    const card = get(qa.cardId, qa.cardTitle, qa.endedAt);
    if (!card.qa || Date.parse(qa.endedAt) > Date.parse(card.qa.endedAt)) card.qa = qa;
  }
  for (const review of result.reviewActivity) {
    const card = get(review.cardId, review.cardTitle, review.lastAt);
    card.review = review;
  }
  for (const event of result.cardEvents ?? []) {
    const card = get(event.cardId, event.cardTitle, event.occurredAt);
    if (!card.cardEvent || Date.parse(event.occurredAt) > Date.parse(card.cardEvent.occurredAt)) card.cardEvent = event;
  }
  if (result.scope === 'saved-worktrees') for (const commit of result.commits) {
    if (commit.sources?.some((source) => source.kind === 'project-head')) continue;
    for (const source of commit.sources ?? []) {
      if (source.kind !== 'card-worktree' || !source.cardId) continue;
      const card = get(source.cardId, source.cardTitle || source.cardId, commit.committedAt);
      if (!card.worktreeCommits.some((item) => item.hash === commit.hash)) card.worktreeCommits.push(commit);
    }
  }
  for (const card of cards.values()) {
    card.runs.sort((a, b) => Date.parse(b.endedAt ?? b.lastOutputAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.lastOutputAt ?? a.startedAt) || a.id.localeCompare(b.id));
    card.worktreeCommits.sort((a, b) => Date.parse(b.committedAt) - Date.parse(a.committedAt) || a.hash.localeCompare(b.hash));
  }
  return [...cards.values()].sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt) || a.cardId.localeCompare(b.cardId));
}
