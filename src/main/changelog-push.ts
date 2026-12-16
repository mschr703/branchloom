import type { ChangelogCommit, ChangelogPushReceipt, ChangelogRunLink, ProjectChangelog } from '../shared/changelog';
import type { StudioStore } from './store';

type Git = (cwd: string, args: string[], timeout: number) => Promise<{ stdout: string; failed: boolean }>;
type Result = Pick<ProjectChangelog, 'commits' | 'pushReceipts'>;
type Change = { commit: ChangelogCommit; parent: string };
type Update = ChangelogRunLink & { at: string; beforeHash: string; afterHash: string };
const hash = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const log = ['--no-replace-objects', 'log', '--no-show-signature', '--no-notes', '--no-decorate', '--no-ext-diff', '--no-textconv', '-z'];
const line = (value: string, length = 120) => value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, length);
const receiptKey = (sha: string, time: string) => sha + ':' + time;

async function changes(cwd: string, tip: string, git: Git) {
  const [history, refs] = await Promise.all([
    git(cwd, [...log, '--first-parent', '--max-count=160', '--format=%H%x09%P%x09%cI%x09%an%x09%s', tip, '--'], 2500),
    git(cwd, [...log, '--walk-reflogs', '--date=unix', '--max-count=240', '--format=%H%x09%gD', 'refs/remotes/origin/main', '--'], 2500),
  ]);
  const chain = new Map<string, Change>();
  const prior = new Map<string, string | null>();
  if (history.failed || !history.stdout.endsWith('\0')) return { chain, prior };
  for (const entry of history.stdout.slice(0, -1).split('\0')) {
    const parts = /^([0-9a-f]+)\t([a-f0-9 ]*)\t([^\t]+)\t([^\t]*)\t(.*)$/s.exec(entry);
    if (!parts || !hash.test(parts[1]!) || !Number.isFinite(Date.parse(parts[3]!))) continue;
    const commit = { hash: parts[1]!, committedAt: parts[3]!, authorName: line(parts[4]!), subject: line(parts[5]!, 240) };
    chain.set(commit.hash, { commit, parent: parts[2]!.split(' ')[0]! });
  }
  if (refs.failed || !refs.stdout.endsWith('\0')) return { chain, prior };
  // Include fetches between pushes. The preceding tracking ref is only a local comparison point.
  let key = '';
  for (const entry of refs.stdout.slice(0, -1).split('\0')) {
    const parts = /^([a-f0-9]+)\trefs\/remotes\/origin\/main@\{(\d{1,11})\}$/.exec(entry);
    if (!parts || !hash.test(parts[1]!)) { key = ''; continue; }
    if (key) prior.set(key, prior.has(key) ? null : parts[1]!);
    key = receiptKey(parts[1]!, new Date(Number(parts[2]) * 1000).toISOString());
  }
  return { chain, prior };
}

const identity = `s.id AS sessionId, s.agent_id AS agentId, l.agent_name AS agentName,
  s.card_id AS cardId, c.title AS cardTitle`;
function runLink(row: ChangelogRunLink): ChangelogRunLink {
  return { sessionId: row.sessionId, agentId: row.agentId, agentName: line(row.agentName),
    cardId: row.cardId, cardTitle: line(row.cardTitle) };
}

function attachResults(store: StudioStore, projectId: string, commits: ChangelogCommit[], until: string) {
  const hashes = [...new Set(commits.map(c => c.hash))];
  if (!hashes.length) return;
  // Do not infer agent ownership from the Git author, a worktree name, elapsed time or card text.
  const rows = store.db.prepare(`SELECT ${identity}, r.git_head AS head FROM session_run_git_result r
    JOIN session_run_evidence l ON l.session_id = r.session_id JOIN sessions s ON s.id = r.session_id
    JOIN cards c ON c.id = s.card_id
    WHERE s.project_id = ? AND c.project_id = ? AND r.git_checked_at <= ?
      AND r.git_scope = l.git_scope AND r.git_head <> l.git_head AND l.git_dirty = 0 AND r.git_dirty = 0
      AND r.git_head IN (${hashes.map(() => '?').join(',')})
    ORDER BY r.git_checked_at DESC, s.id LIMIT 400`).all(projectId, projectId, until, ...hashes) as (ChangelogRunLink & { head: string })[];
  const byHash = new Map<string, ChangelogRunLink[]>();
  for (const row of rows) {
    const runs = byHash.get(row.head) ?? [];
    runs.push(runLink(row));
    byHash.set(row.head, runs);
  }
  for (const commit of commits) {
    const runs = byHash.get(commit.hash);
    if (runs) commit.linkedRuns = runs;
  }
}

function observedPushes(store: StudioStore, projectId: string, since: string, until: string) {
  return store.db.prepare(`SELECT ${identity}, e.observed_at AS at, u.before_hash AS beforeHash, u.after_hash AS afterHash
    FROM codex_main_updates u JOIN codex_observed_events e ON e.id = u.event_id
    JOIN session_run_evidence l ON l.session_id = e.session_id JOIN sessions s ON s.id = e.session_id
    JOIN cards c ON c.id = s.card_id
    WHERE s.project_id = ? AND c.project_id = ? AND l.agent_kind = 'codex' AND l.mode = 'one-shot'
      AND e.observed_at >= ? AND e.observed_at <= ? AND e.observed_at >= s.started_at
      AND e.kind = 'command-finished' AND e.result = 'completed' AND e.exit_code = 0
    ORDER BY e.id DESC LIMIT 501`).all(projectId, projectId, since, until) as Update[];
}

function corresponds(row: Update, receipt: ChangelogPushReceipt, base: string | null | undefined) {
  const elapsed = Date.parse(row.at) - Date.parse(receipt.pushedAt);
  return !!base && elapsed >= 0 && elapsed < 30_000 && receipt.hash.startsWith(row.afterHash) && base.startsWith(row.beforeHash);
}

export async function attachPushContext(store: StudioStore, projectId: string, cwd: string,
  result: Result, since: string, until: string, git: Git): Promise<void> {
  const main = result.pushReceipts?.filter(p => p.targetRef === 'origin/main') ?? [];
  const visible = new Map(result.commits.map(c => [c.hash, c]));
  const tip = main[0]?.hash;
  if (tip && hash.test(tip)) {
    const history = await changes(cwd, tip, git).catch(() => null);
    const updates = observedPushes(store, projectId, since, until);
    const baseFor = (p: ChangelogPushReceipt) => history?.prior.get(receiptKey(p.hash, p.pushedAt));
    for (const push of main) {
      const base = baseFor(push);
      const commits: ChangelogCommit[] = [];
      let current = push.hash;
      while (current && current !== base && commits.length < 60) {
        const change = history?.chain.get(current);
        const commit = visible.get(current) ?? change?.commit;
        if (!commit) break;
        commits.push(commit);
        visible.set(current, commit);
        if (!base || !change) break;
        current = change.parent;
      }
      if (!base || current !== base) commits.splice(1);
      if (!commits.length) continue;
      const candidates = updates.filter(row => corresponds(row, push, base));
      const match = candidates[0];
      // Require a one-to-one pairing even for rapid updates or repeated delivery of the same event.
      const certain = match && candidates.length === 1 && updates.length <= 500 &&
        main.filter(p => corresponds(match, p, baseFor(p))).length === 1;
      push.mainUpdate = { commits, ...(current === base && base ? { baseHash: base } : {}),
        ...(certain ? { pushedBy: runLink(match) } : {}) };
    }
  }
  attachResults(store, projectId, [...visible.values()], until);
}
