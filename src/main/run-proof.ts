import { basename } from 'node:path';
import type Database from 'better-sqlite3';
import { MAX_OWN_POINTS, MAX_PROOF_POINTS, currentProof, proofLine, type CardProof, type ProofClaim, type ProofCount, type ProofPoint } from '../shared/run-proof';
import { cardCriteria } from './card-acceptance';
import { addedLineContains } from './design-review-material';
import { finishedRunWork, type FinishedFile, type FinishedWork } from './finished-work';
import { safeReportText } from './local-session-report';
import { hasRunPicture } from './result-pictures';
import type { CommandRun } from './open-commands';
import type { StudioStore } from './store';

export interface AskedPoint { criterionId: string | null; text: string }

export function installRunProofs(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS run_proofs (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    asked_json TEXT NOT NULL, required INTEGER NOT NULL, only_reads INTEGER NOT NULL DEFAULT 0, claims_json TEXT, points_json TEXT
  )`);
}

/** What a run has to show: the points of the card, or else those that an agent settled on before, so that every run speaks about the same ones. */
export function askedPoints(store: StudioStore, cardId: string): AskedPoint[] {
  const criteria = cardCriteria(store, cardId).map(({ id, text }) => ({ criterionId: id, text }));
  return criteria.length ? criteria : (cardProof(store, cardId)?.points ?? []).map(({ text }) => ({ criterionId: null, text }));
}

const compact = (text: string) => text.replace(/\s+/g, ' ').trim();
/** A text that must not be stored is left out as a whole. */
const safe = (text: string) => { const clean = compact(text); return clean && compact(safeReportText(clean) ?? '') === clean ? clean : ''; };
const example = ['1 | shown | file src/shop.ts | one line of your change, copied exactly', '2 | shown | command npm test | one line it printed, copied exactly', '3 | open | what is missing or could not be checked'];
/** The points have to be settled before the work, so this stands in the task and not only at its end. */
export function proofRequest(asked: readonly AskedPoint[], { tool = false, studio = false, pictures = false, commands = true } = {}): string {
  const own = !asked.length, listed = asked.length && asked[0]!.criterionId === null;
  const formats = commands ? example : example.filter(line => !line.includes('| command '));
  const lines = own ? formats.map(line => line.replace(/^\d/, 'the point in one short sentence')) : formats;
  const seen = studio ? 'playtest | what you saw in the play test' : pictures && 'picture | what the screenshot saved with this run shows';
  const rows = [...lines, ...(seen ? [`${own ? 'another point' : '4'} | shown | ${seen}`] : [])];
  return [own ? `Nobody has written down when this card is done. Before you start, settle on one to ${MAX_OWN_POINTS} points that follow from the task alone and that a person can see or test, in everyday words and in the task's language.`
    : listed ? ['This card is done when:', ...asked.map(({ text }, index) => `${index + 1}. ${compact(text)}`)].join('\n') : '',
  `${own ? 'At the end show' : 'Show'} for ${own ? 'each of them' : `every point ${listed ? 'of this list' : 'under "Done when"'}`} that it is done, one line each${tool ? '. Send the lines as "proof" (a list of texts) beside "handoff" in the same request' : ', right above the handoff'}:`,
  tool ? rows.join('\n') : ['Proof', ...rows].join('\n'),
  'Use the actual point numbers or wording. Choose only one format per point. For file evidence quote an exact line you added and its path relative to the project.',
  commands && 'For a command use its exact name and output from a successful run. Do not copy secrets.',
  !studio && pictures && 'Use picture only after you saved the screenshot through BRANCHLOOM_DESIGN_SCREENSHOT or the approved browser capture for this run. An unrelated local file cannot be verified.',
  'Branchloom looks up every line itself. Write open where nothing shows the point.'].filter(Boolean).join('\n');
}

/** The points as they were at the start. `required`: silence about them means something. It does not after a mere message in a conversation. */
export function rememberAsked(store: StudioStore, sessionId: string, asked: readonly AskedPoint[], required = true): void {
  store.db.prepare('INSERT OR REPLACE INTO run_proofs (session_id, asked_json, required) VALUES (?, ?, ?)').run(sessionId, JSON.stringify(asked), Number(required));
}

/** A run that only reads, like a review, leaves what an earlier one showed as it is. */
export function rememberReader(store: StudioStore, sessionId: string): void {
  store.db.prepare("INSERT OR REPLACE INTO run_proofs (session_id, asked_json, required, only_reads) VALUES (?, '[]', 0, 1)").run(sessionId);
}

/** The lines of an agent that it sends itself. It learns what was wrong with them. */
export function readClaims(value: unknown): ProofClaim[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_PROOF_POINTS || !value.every(line => typeof line === 'string'))
    throw new Error(`"proof" must be a list of 1 to ${MAX_PROOF_POINTS} texts.`);
  return value.map((line: string) => {
    const claim = proofLine(line);
    if (!claim) throw new Error(`This line of "proof" cannot be read: ${JSON.stringify(line.slice(0, 80))}. Write it as: ${example[0]}`);
    return claim;
  });
}

export const safeClaims = (claims: readonly ProofClaim[]): ProofClaim[] =>
  claims.map(claim => ({ ...claim, point: typeof claim.point === 'string' ? safe(claim.point) : claim.point, where: safe(claim.where) && !/[\r\n]/.test(claim.where) ? claim.where.trim() : '',
    words: /[\r\n]/.test(claim.words) ? '' : safe(claim.words) }));

/** Without a request nobody asked for a proof. A later list replaces an earlier one, an empty one does not. */
export function recordClaims(store: StudioStore, sessionId: string, claims: readonly ProofClaim[]): void {
  const clean = safeClaims(claims);
  if (clean.length) store.db.prepare('UPDATE run_proofs SET claims_json = ? WHERE session_id = ? AND only_reads = 0 AND points_json IS NULL').run(JSON.stringify(clean), sessionId);
}

const MIN_WORDS = 4, MIN_COMMAND = 3;

export interface Places { files: () => Promise<FinishedWork | null>; /** Null in a terminal, whose text is never read. */ commands: CommandRun[] | null; picture: () => boolean; playtest: boolean }

const pathOf = (where: string) => where.replaceAll('\\', '/').replace(/^\.\//, '').replace(/:\d+(?:[-:]\d+)?$/, '');
function fileAt(work: FinishedWork, where: string): FinishedFile | undefined {
  const path = pathOf(where);
  if (!path) return undefined;
  const exact = work.files.find(file => file.path === path || file.gitPath === path);
  if (exact) return exact;
  const matches = work.files.filter(file => path.endsWith(`/${file.gitPath}`) || file.gitPath.endsWith(`/${path}`));
  return matches.length === 1 ? matches[0] : undefined;
}

/** A deleted line, unchanged context or two unrelated fragments cannot show a new statement. */
async function inChange(work: FinishedWork, file: FinishedFile, words: string): Promise<boolean> {
  const quote = compact(words).replace(/^\+\s*(?=\S)/, '');
  return quote.length >= MIN_WORDS && addedLineContains(work, file, quote);
}

type Found = Pick<ProofPoint, 'state' | 'source' | 'where' | 'words' | 'why'>;
async function lookUp({ state, source, where, words }: ProofClaim, places: Places): Promise<Found> {
  if (state === 'open') return { state: 'open', source: null, where: '', words };
  const nowhere: Found = { state: 'unproven', source, where: source === 'command' ? where : basename(pathOf(where)), words };
  if (source === 'picture' || source === 'playtest') return { ...nowhere, where: '', state: (source === 'picture' ? places.picture() : places.playtest) ? 'shown' : 'unproven' };
  if (source !== 'command') {
    const work = await places.files(), file = work && fileAt(work, where);
    if (file) return { state: await inChange(work, file, words) ? 'shown' : 'unproven', source: 'file', where: file.path, words };
    if (source === 'file') return nowhere;
  }
  if (source === 'command' && !places.commands) return { ...nowhere, why: 'unseen' };
  const wanted = where.trim(), quote = compact(words);
  const run = wanted.length < MIN_COMMAND || /[\r\n]/.test(where) ? undefined
    : [...places.commands ?? []].reverse().find(({ command }) => command.trim() === wanted);
  if (!run) return nowhere;
  // The last try counts. An earlier one may have been about other code.
  return { state: run.good && quote && !/[\r\n]/.test(words) && run.output.some(line => compact(line).includes(quote)) ? 'shown' : 'unproven', source: 'command', where, words, ...(!run.good && { why: 'failed' as const }) };
}

/** Looks up what an ended run said about its points. Its folder must still be as the run left it. */
export async function settleProof(store: StudioStore, sessionId: string, commands: CommandRun[] | null = null, playtest = false): Promise<boolean> {
  const row = store.db.prepare(`SELECT p.asked_json asked, p.required, p.claims_json claims, s.card_id cardId, s.project_id projectId, e.mode = 'one-shot' AND e.agent_kind IN ('codex', 'claude') AS tells
    FROM run_proofs p JOIN sessions s ON s.id = p.session_id LEFT JOIN session_run_evidence e ON e.session_id = s.id WHERE p.session_id = ? AND p.only_reads = 0 AND p.points_json IS NULL AND s.state = 'exited' AND s.exit_code = 0`)
    .get(sessionId) as { asked: string; required: number; claims: string | null; cardId: string; projectId: string; tells: number | null } | undefined;
  if (!row) return false;
  const asked = JSON.parse(row.asked) as AskedPoint[], claims = JSON.parse(row.claims ?? '[]') as ProofClaim[];
  if (!claims.length && (!asked.length || !row.required)) return false;
  let work: Promise<FinishedWork | null> | undefined;
  const places: Places = {
    files: () => work ??= finishedRunWork(store, sessionId),
    commands: row.tells ? commands : null, picture: () => hasRunPicture(store, row.projectId, row.cardId, sessionId), playtest,
  };
  const points = await lookUpPoints(asked, claims, places);
  if (!points.length) return false;
  // A second runner could have changed the same uncommitted file while Git was reading it.
  // Recheck ownership after the last await, immediately before saving the result.
  if (work && (await work)?.open && store.db.prepare(`SELECT 1 FROM sessions s JOIN sessions newer
      ON newer.project_id = s.project_id AND newer.worktree_path IS s.worktree_path AND newer.rowid > s.rowid
      WHERE s.id = ? LIMIT 1`).get(sessionId)) {
    for (const point of points) if (point.source === 'file' && point.state === 'shown') point.state = 'unproven';
  }
  return store.db.prepare('UPDATE run_proofs SET points_json = ? WHERE session_id = ? AND only_reads = 0 AND points_json IS NULL')
    .run(JSON.stringify(points), sessionId).changes === 1;
}

/** Every point that was asked for, or else those that the agent settled on itself. */
export async function lookUpPoints(asked: readonly AskedPoint[], claims: readonly ProofClaim[], places: Places): Promise<ProofPoint[]> {
  const points: ProofPoint[] = [];
  if (asked.length) for (const [index, point] of asked.entries()) {
    const text = compact(point.text);
    const unique = !asked.some((other, at) => at !== index && compact(other.text) === text);
    const claim = [...claims].reverse().find(item => typeof item.point === 'number' ? item.point === index + 1 : unique && compact(item.point) === text);
    points.push({ ...point, ...(claim ? await lookUp(claim, places) : { state: 'silent', source: null, where: '', words: '' }) });
  } else for (const claim of claims) {
    const text = typeof claim.point === 'string' ? claim.point : '';
    if (text && points.length < MAX_OWN_POINTS && !points.some(point => point.text === text)) points.push({ criterionId: null, text, ...await lookUp(claim, places) });
  }
  return points;
}

const latest = `SELECT s.card_id, p.points_json, p.session_id, s.ended_at, COALESCE(e.agent_name, a.name) agent_name,
    EXISTS (SELECT 1 FROM sessions n LEFT JOIN run_proofs r ON r.session_id = n.id WHERE n.card_id = s.card_id AND (n.started_at, n.rowid) > (s.started_at, s.rowid) AND COALESCE(r.only_reads, 0) = 0) outdated,
    row_number() OVER (PARTITION BY s.card_id ORDER BY s.started_at DESC, s.rowid DESC) place
  FROM run_proofs p JOIN sessions s ON s.id = p.session_id JOIN agents a ON a.id = s.agent_id
  LEFT JOIN session_run_evidence e ON e.session_id = s.id
  WHERE p.only_reads = 0 AND p.points_json IS NOT NULL AND s.state = 'exited' AND s.exit_code = 0`;
interface Row { card_id: string; points_json: string; session_id: string; ended_at: string; agent_name: string; outdated: number }

const criteriaSql = 'SELECT id, text FROM card_acceptance_criteria WHERE card_id = ? ORDER BY position';
type Criterion = { id: string; text: string };

export function cardProof(store: StudioStore, cardId: string): CardProof | null {
  const row = store.db.prepare(`SELECT * FROM (${latest} AND s.card_id = ?) WHERE place = 1`).get(cardId) as Row | undefined;
  if (!row) return null;
  const criteria = store.db.prepare(criteriaSql).all(cardId) as Criterion[];
  const { points } = currentProof(JSON.parse(row.points_json) as ProofPoint[], criteria);
  return points.length ? { sessionId: row.session_id, agentName: row.agent_name, at: row.ended_at, outdated: row.outdated === 1, points } : null;
}

/** For the front of the cards. Only what still belongs to the latest work and to the points as they are now. */
export function proofCounts(db: Database.Database, projectId: string): Record<string, ProofCount> {
  const rows = db.prepare(`SELECT * FROM (${latest} AND s.project_id = ?) WHERE place = 1 AND outdated = 0`).all(projectId) as Row[];
  const criteria = db.prepare(criteriaSql);
  return Object.fromEntries(rows.flatMap(({ card_id, points_json, session_id }) => {
    const { points, count } = currentProof(JSON.parse(points_json) as ProofPoint[], criteria.all(card_id) as Criterion[]);
    return points.length ? [[card_id, { ...count, sessionId: session_id }]] : [];
  }));
}

/** For the manager, who reads and does not open anything itself. Only what still belongs to the work, or to this very run. */
export function proofLines(store: StudioStore, cardId: string, sessionId?: string): string[] {
  const proof = cardProof(store, cardId);
  if (!proof || (sessionId ? proof.sessionId !== sessionId : proof.outdated)) return [];
  const from = { file: 'in the change', command: 'in its output', picture: 'as a picture', playtest: 'in a play test' };
  return proof.points.map(({ text, state, source, where, words, why }) => `${compact(text)}: ${state === 'silent' ? 'the agent says nothing about it' : state === 'open' ? 'open, says the agent' : why ? why === 'failed' ? 'the command ended with an error' : 'a command, not looked up'
    : `${state === 'shown' ? 'found' : 'not found'} ${source ? from[source] : ''}`.trim()}${where && ` (${where})`}${words && `: ${words}`}`);
}
