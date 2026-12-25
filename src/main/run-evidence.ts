import type { CardDiffFile, DiffPreview } from '../shared/diff-review';
import type { ExplanationSource, RunExplanationScope } from '../shared/run-explanation';
import { handoffFields, type HandoffNotes } from '../shared/run-handoff';
import { previewCardDiff } from './diff-review';
import { localRunEvidence } from './local-session-report';
import type { OwnResultDiff, OwnResultTarget } from './own-result-diff';
import { cut, modelText, openingTexts } from './project-board-context';
import { runHandoffs } from './run-handoff';
import { previewRunDiff, runResults } from './run-results';
import { redactSensitiveText } from './sensitive-content';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

/** Characters an agent gets of each part. An explanation is short, so its question stays small. */
const ROOM = { card: 3_000, messages: 2_400, report: 5_000, code: 9_000, file: 2_500, files: 25, commits: 12 };

/** One thing that is on record about a run. `reasons`: somebody may have written down there why. `work`: it tells what was done. */
export interface RunEvidence { source: ExplanationSource; reasons?: true; work?: true; value: object }

/** Secrets never leave. A text that holds one is left out as a whole. */
const safe = (text: string | null | undefined, most: number) => { const known = text?.trim() ? modelText(text.trim()) : null; return known ? cut(known, most) : undefined; };

const words = (notes: HandoffNotes | null | undefined) => {
  const told = handoffFields.flatMap(field => { const text = safe(notes?.[field], ROOM.report); return text ? [[field, text]] : []; });
  return told.length ? Object.fromEntries(told) as Partial<HandoffNotes> : undefined;
};

/** Written by programs or too dense to tell anything. */
const unreadable = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|[^/]+\.(?:lock|map|svg|min\.\w+))$/i;
/** Its changed lines, or nothing when a secret is in them. */
function code({ lines }: CardDiffFile): string | null {
  const text = lines.flatMap(({ kind, text }) => kind === 'added' ? [`+${text}`] : kind === 'removed' ? [`-${text}`] : kind === 'hunk' ? ['…'] : []).join('\n');
  // Lines have to stay lines here.
  return modelText(text) && redactSensitiveText(text).text.replace(/[^\P{C}\n\t]/gu, '');
}

/** What Git knows about the work: every file by name, and as many of its changed lines as fit. */
function changes(diff: Pick<DiffPreview, 'files'>, mixed = false): RunEvidence[] {
  if (!diff.files.length) return [];
  const named = diff.files.flatMap(file => { const path = safe(file.path, 300); return path ? [{ ...file, path }] : []; });
  const readable = named.filter(file => file.lines.length && !file.binary && !unreadable.test(file.path)).slice(0, ROOM.files);
  const texts = openingTexts(readable.map(file => ({ id: file.path, text: code(file) })), ROOM.code, ROOM.file);
  return [{ source: 'changes', work: true, value: { files: named.slice(0, ROOM.files).map(({ path, status, added, removed }) => ({ path, status, added, removed })),
    ...(named.length > ROOM.files && { moreFiles: named.length - ROOM.files }), ...(mixed && { mixed: true }) } },
  ...(readable.length ? [{ source: 'changes' as const, work: true as const, value: { lines: readable.flatMap(({ path }) => { const text = texts.get(path); return text ? [{ path, text }] : []; }) } }] : [])];
}

const quietly = <T>(read: () => T): T | null => { try { return read(); } catch { return null; } };
const report = (value: object): RunEvidence => ({ source: 'report', reasons: true, work: true, value });

/** What the person wrote to the agent on this card up to this run, and what they answered to it. */
function messages({ db }: StudioStore, cardId: string, runId: string, started: string, ended: string): RunEvidence[] {
  const sent = db.prepare(`SELECT body FROM card_conversation_turns WHERE card_id = ? AND delivery IN ('started', 'submitted') AND (session_id = ? OR created_at < ?) ORDER BY rowid DESC LIMIT 4`)
    .pluck().all(cardId, runId, started) as string[];
  const answers = db.prepare(`SELECT q.question, a.answer FROM agent_questions q JOIN agent_question_answers a ON a.id = q.answer_id WHERE q.card_id = ? AND q.delivery = 'delivered' AND q.asked_at < ? ORDER BY q.asked_at DESC LIMIT 4`)
    .all(cardId, ended) as Array<{ question: string; answer: string }>;
  const each = ROOM.messages / 4;
  const wrote = sent.reverse().flatMap(body => safe(body, each) ?? []);
  const answered = answers.reverse().flatMap(({ question, answer }) => { const asked = safe(question, each), said = safe(answer, each); return asked && said ? [{ asked, said }] : []; });
  return wrote.length || answered.length ? [{ source: 'messages', reasons: true, value: { ...(wrote.length && { wrote }), ...(answered.length && { answered }) } }] : [];
}

/** What Branchloom itself wrote behind a run in Studio, at the very end. Its other lines name the place of the copy of the game, which stays here. */
const studioEnd = /\n\[(Roblox Studio, „[^\r\n]+)(?:\r?\n[^\r\n]+){1,3}\]\s*$/;
const studio = (output: string): RunEvidence[] => {
  const line = safe(studioEnd.exec(output)?.[1], 1_200);
  return line ? [{ source: 'studio', work: true, value: { summary: line } }] : [];
};

const cardText = (title: string, description: string | null | undefined): RunEvidence =>
  ({ source: 'card', reasons: true, value: { title: safe(title, 300) ?? '', description: safe(description, ROOM.card) ?? '' } });

/** A run on this computer, or one of a member that reported to it. */
export async function ownRunEvidence(store: StudioStore, { projectId, cardId, runId }: RunExplanationScope): Promise<RunEvidence[]> {
  const card = store.card(cardId), left = runHandoffs(store, { projectId, cardId }), task = cardText(card.title, card.description);
  const row = store.db.prepare('SELECT state, exit_code AS exitCode, started_at AS startedAt, ended_at AS endedAt, worktree_path AS worktree, substr(output, -6000) AS output FROM sessions WHERE id = ? AND card_id = ? AND project_id = ?')
    .get(runId, cardId, projectId) as { state: string; exitCode: number | null; startedAt: string; endedAt: string | null; worktree: string | null; output: string } | undefined;
  const own = left.find(({ sessionId }) => sessionId === runId);
  if (!row) return own ? [task, ...teamWork(own.notes, own.git?.files, own.git?.fileCount, own.editedAt !== null), { source: 'end', value: { finished: own.finished } }] : [];
  if (row.state === 'running') throw new Error('Der Lauf ist noch nicht beendet.');
  const said = words(own?.notes), message = safe(localRunEvidence(store, { projectId, sessionId: runId }).finalMessage, ROOM.report);
  // Older runs left their notes only at the end of the message.
  const final = said?.new && message?.includes(said.new) ? undefined : message;
  const before = left.filter(({ startedAt, notes }) => startedAt < row.startedAt && notes?.new).slice(0, 3).reverse()
    .flatMap(({ endedAt, startedAt, notes }) => { const text = safe(notes!.new, 500); return text ? [{ day: (endedAt ?? startedAt).slice(0, 10), new: text }] : []; });
  // Commits that only Branchloom made have no words of anybody.
  const saves = new Set(store.db.prepare('SELECT head FROM session_run_saves WHERE session_id = ?').pluck().all(runId) as string[]);
  const commits = (await runResults(store, { projectId, sessionIds: [runId] }).catch(() => []))[0]?.commits?.filter(({ commit }) => !saves.has(commit)).slice(0, ROOM.commits)
    .flatMap(({ subject }) => safe(subject, 200) ?? []) ?? [];
  const run = quietly(() => previewRunDiff(store, { projectId, sessionId: runId, ignoreWhitespace: true }));
  const latest = store.db.prepare('SELECT id FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').pluck().get(cardId) === runId;
  // Without a commit the work is only in the folder of the card, and only the last run may point to it.
  const diff = run ?? (row.worktree && latest ? quietly(() => previewCardDiff(store, cardId, { scope: 'base', ignoreWhitespace: true })) : null);
  return [task, ...messages(store, cardId, runId, row.startedAt, row.endedAt ?? new Date().toISOString()),
    ...(said || final ? [report({ ...said, ...(final && { message: final }), ...(own?.editedAt && { edited: true }) })] : []),
    ...(before.length ? [{ source: 'report', reasons: true, value: { earlierRuns: before } } satisfies RunEvidence] : []),
    ...(diff ? changes(diff, run?.mixed) : own?.git ? files(own.git.files, own.git.fileCount) : []),
    ...(commits.length ? [{ source: 'changes', reasons: true, work: true, value: { commits } } satisfies RunEvidence] : []), ...studio(row.output),
    { source: 'end', value: { finished: row.state === 'exited' && row.exitCode === 0, state: row.state } }];
}

function files(names: readonly string[] = [], count = names.length): RunEvidence[] {
  const paths = names.flatMap(name => safe(name, 300) ?? []);
  return count ? [{ source: 'changes', work: true, value: { files: paths, ...(count > paths.length && { moreFiles: count - paths.length }) } }] : [];
}
function teamWork(notes: HandoffNotes | null, names: readonly string[] | undefined, count: number | undefined, edited: boolean): RunEvidence[] {
  const said = words(notes);
  return [...(said ? [report({ ...said, ...(edited && { edited: true }) })] : []), ...files(names, count)];
}

export interface TeamRunSources {
  remote: Pick<TeamRemoteClient, 'cardBrief'>;
  /** What the folder of an own team run on this computer holds. */
  ownDiff(target: OwnResultTarget): Promise<OwnResultDiff>;
}

/** The team server hands out what this member may read, and only about the last run of a card. */
export async function teamRunEvidence({ remote, ownDiff }: TeamRunSources, { projectId, team, cardId, runId }: RunExplanationScope, revision: number): Promise<RunEvidence[]> {
  const target = { workspaceId: team!.workspaceId, projectId, cardId, expectedMemberId: team!.memberId };
  const brief = await remote.cardBrief({ ...target, expectedRevision: revision, withTask: true }), previous = brief?.task?.previous;
  const run = previous?.runId === runId ? previous : null, diff = await ownDiff({ ...target, runId }).catch(() => null);
  const own = diff ? changes(diff) : [], reasons = brief?.task?.reasons.slice(-4).flatMap(reason => safe(reason, 600) ?? []) ?? [];
  if (!run && !own.length) return [];
  return [...(brief?.task ? [cardText(brief.task.title, brief.description)] : []), ...(reasons.length ? [{ source: 'messages', reasons: true, value: { changedTask: reasons } } satisfies RunEvidence] : []),
    ...(run ? teamWork(run.notes, own.length ? [] : run.git?.files, own.length ? 0 : run.git?.fileCount, run.edited) : []), ...own, ...(run ? [{ source: 'end', value: { finished: run.finished } } satisfies RunEvidence] : [])];
}
