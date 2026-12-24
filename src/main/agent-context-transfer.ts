import { AGENT_CONTEXT_BYTES, validProjectPath, type AgentContext, type AgentContextRun } from '../shared/team-agent-context';
import type { HeldContext } from '../shared/team-plan-transfer';
import { pathsInCommit } from './git-paths';
import { changedSince } from './predecessor-results';
import { listReviewRules } from './review-rules';
import type { StudioStore } from './store';
import { sensitivePath } from './team-member-content-scan';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { sharedGit, sharedRuns } from './team-shared-runs';

export interface LocalAgentContext {
  context: AgentContext;
  held: HeldContext[];
  /** More than fits into one request. The oldest reports stay here. */
  cut: number;
}

/** A name the person who shares recognises. It ends before the first word or folder that looks private, so that this part never reaches the window. */
function heldName(text: string, parts: RegExp, most = Infinity): string {
  let name = '';
  for (const part of text.split(parts)) {
    if (name.length + part.length > most || suspiciousTeamPlanText(name + part)) return `${name}…`;
    name += part;
  }
  return name;
}

function cardPaths(store: StudioStore, projectId: string): Pick<AgentContext, 'paths'> & Pick<LocalAgentContext, 'held'> {
  // The project folder itself tells an agent nothing.
  const refs = (store.db.prepare(`SELECT r.card_id AS cardId, r.kind, r.target FROM card_context_refs r JOIN cards c ON c.id = r.card_id
    WHERE c.project_id = ? AND r.kind IN ('file', 'folder') AND r.target <> '.' ORDER BY c.position, r.card_id, r.added_at, r.rowid`).all(projectId) as { cardId: string; kind: string; target: string }[])
    .map(({ cardId, kind, target }) => ({ cardId, entry: kind === 'folder' ? `${target}/` : target }));
  const entries = [...new Set(refs.map(({ entry }) => entry))];
  const safe = new Set(entries.filter((entry) => validProjectPath(entry) && !sensitivePath(entry) && !suspiciousTeamPlanText(entry)));
  const known = new Set(safe.size ? pathsInCommit(store.project(projectId).path, 'HEAD', [...safe]) : []);
  const cards = new Map<string, string[]>();
  for (const { cardId, entry } of refs) if (known.has(entry)) cards.set(cardId, [...cards.get(cardId) ?? [], entry]);
  const paths = [...cards].map(([cardId, entries]) => ({ cardId, entries }));
  return { paths, held: entries.filter((entry) => !known.has(entry)).map((entry) =>
    ({ kind: 'path', ...(safe.has(entry) ? { name: entry, reason: 'uncommitted' } : { name: heldName(entry, /(?<=[\s/])/), reason: 'private' }) })) };
}

/** The last run of a card, and the one that built what it left. The next run and the cards behind it ask for no other. */
function cardRuns(store: StudioStore, cardId: string, revision: number): AgentContextRun[] {
  const [last, ...earlier] = sharedRuns(store, cardId, 5);
  if (!last) return [];
  const built = [last, ...earlier.filter(({ finished }) => finished)].find(({ git }) => git && (git.committed || git.fileCount > 0)) ?? last;
  return [...new Set([last, built])].map((run) => ({ cardId, runId: run.sessionId, startedAt: run.startedAt, endedAt: run.endedAt ?? run.startedAt, finished: run.finished, stopped: run.state === 'stopped',
    changed: changedSince(store, run, revision), edited: run.editedAt !== null, notes: run.notes, git: sharedGit(run.git) }));
}

/** What agents get here for the cards of this project and a hosted team server cannot find itself. The person's answers to agents are not part of it. */
export function localAgentContext(store: StudioStore, projectId: string): LocalAgentContext {
  const enabled = listReviewRules(store, projectId).filter((rule) => rule.enabled).map(({ body }) => body);
  const rules = enabled.filter((body) => !suspiciousTeamPlanText(body));
  const keptRules = enabled.filter((body) => !rules.includes(body)).map((body): HeldContext =>
    ({ kind: 'rule', name: heldName(body.trim().replace(/\s+/g, ' '), /(?<=\s)/, 80), reason: 'private' }));
  const { paths, held } = cardPaths(store, projectId);
  const cards = store.db.prepare('SELECT DISTINCT c.id, c.content_revision AS revision FROM cards c JOIN sessions s ON s.card_id = c.id WHERE c.project_id = ?').all(projectId) as { id: string; revision: number }[];
  const runs = cards.flatMap(({ id, revision }) => cardRuns(store, id, revision)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  let room = AGENT_CONTEXT_BYTES - Buffer.byteLength(JSON.stringify({ rules, paths: [], runs: [] }));
  // One that does not fit ends the list, so that no older one takes the place of a newer one.
  const fitting = <T>(items: T[]): T[] => { const at = items.findIndex((item) => (room -= Buffer.byteLength(JSON.stringify(item)) + 1) < 0); return at < 0 ? items : items.slice(0, at); };
  const context = { rules, paths: fitting(paths), runs: fitting(runs) };
  return { context, held: [...keptRules, ...held], cut: paths.length - context.paths.length + runs.length - context.runs.length };
}
