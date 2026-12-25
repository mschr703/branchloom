import { basename } from 'node:path';
import type Database from 'better-sqlite3';
import { MAX_OWN_POINTS, MAX_PROOF_POINTS, proofCount, proofLine, type CardProof, type ProofClaim, type ProofCount, type ProofPoint } from '../shared/run-proof';
import { cardCriteria } from './card-acceptance';
import { shownFiles } from './design-review-material';
import { finishedWork, type FinishedFile, type FinishedWork } from './finished-work';
import { safeReportText } from './local-session-report';
import { resultPictures } from './result-pictures';
import { studioLine } from './roblox-studio';
import { commandRuns, type CommandRun } from './stuck-runs';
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
export function proofRequest(asked: readonly AskedPoint[], { tool = false, studio = false, pictures = true } = {}): string {
  const own = !asked.length, listed = asked.length && asked[0]!.criterionId === null;
  const lines = own ? example.map(line => line.replace(/^\d/, 'the point in one short sentence')) : example;
  const seen = studio ? 'playtest | what you saw in the play test' : pictures && 'picture | what your screenshot shows';
  const rows = [...lines, ...(seen ? [`${own ? 'another point' : '4'} | shown | ${seen}`] : [])];
  return [own ? `Nobody has written down when this card is done. Before you start, settle on one to ${MAX_OWN_POINTS} points that follow from the task alone and that a person can see or test, in everyday words and in the task's language.`
    : listed ? ['This card is done when:', ...asked.map(({ text }, index) => `${index + 1}. ${compact(text)}`)].join('\n') : '',
  `${own ? 'At the end show' : 'Show'} for ${own ? 'each of them' : `every point ${listed ? 'of this list' : 'under "Done when"'}`} that it is done, one line each${tool ? '. Send the lines as "proof" (a list of texts) beside "handoff" in the same request' : ', right above the handoff'}:`,
  tool ? rows.join('\n') : ['Proof', ...rows].join('\n'),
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
  claims.map(claim => ({ ...claim, point: typeof claim.point === 'string' ? safe(claim.point) : claim.point, where: safe(claim.where), words: safe(claim.words) }));

/** Without a request nobody asked for a proof. A later list replaces an earlier one, an empty one does not. */
export function recordClaims(store: StudioStore, sessionId: string, claims: readonly ProofClaim[]): void {
  const clean = safeClaims(claims);
  if (clean.length) store.db.prepare('UPDATE run_proofs SET claims_json = ? WHERE session_id = ?').run(JSON.stringify(clean), sessionId);
}

const MIN_WORDS = 4, MIN_COMMAND = 3, MAX_CHANGE = 400_000;

export interface Places { files: () => Promise<FinishedWork | null>; /** Null in a terminal, whose text is never read. */ commands: CommandRun[] | null; picture: () => boolean; playtest: boolean }

const pathOf = (where: string) => where.replaceAll('\\', '/').replace(/^\.\//, '').replace(/:\d+(?:[-:]\d+)?$/, '');
function fileAt(work: FinishedWork, where: string): FinishedFile | undefined {
  const path = pathOf(where);
  return path ? work.files.find(file => file.path === path || file.gitPath === path) ?? work.files.find(file => path.endsWith(`/${file.gitPath}`) || file.gitPath.endsWith(`/${path}`)) : undefined;
}
/** Only lines that the work added or took away. What stood there before proves nothing. */
async function inChange(work: FinishedWork, file: FinishedFile, words: string): Promise<boolean> {
  if (words.length < MIN_WORDS) return false;
  const [shown] = await shownFiles(work, [file], undefined, MAX_CHANGE);
  return compact((shown?.text ?? '').split('\n').flatMap(line => /^[+-]/.test(line) ? [line.slice(1)] : []).join('\n')).includes(compact(words).replace(/^[+-]\s*(?=\S)/, ''));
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
  const wanted = compact(where), run = wanted.length < MIN_COMMAND ? undefined : [...places.commands ?? []].reverse().find(({ command }) => compact(command).includes(wanted));
  if (!run) return nowhere;
  // The last try counts. An earlier one may have been about other code.
  return { state: run.good && (!words || compact(run.output.join('\n')).includes(compact(words))) ? 'shown' : 'unproven', source: 'command', where, words, ...(!run.good && { why: 'failed' as const }) };
}

/** Looks up what an ended run said about its points. Its folder must still be as the run left it. */
export async function settleProof(store: StudioStore, sessionId: string): Promise<boolean> {
  const row = store.db.prepare(`SELECT p.asked_json asked, p.required, p.claims_json claims, s.card_id cardId, s.project_id projectId, s.output, s.state, s.exit_code exitCode, e.mode = 'one-shot' AND e.agent_kind IN ('codex', 'claude') AS tells
    FROM run_proofs p JOIN sessions s ON s.id = p.session_id LEFT JOIN session_run_evidence e ON e.session_id = s.id WHERE p.session_id = ? AND p.points_json IS NULL AND s.state <> 'running'`)
    .get(sessionId) as { asked: string; required: number; claims: string | null; cardId: string; projectId: string; output: string; state: string; exitCode: number | null; tells: number | null } | undefined;
  if (!row) return false;
  const asked = JSON.parse(row.asked) as AskedPoint[], claims = JSON.parse(row.claims ?? '[]') as ProofClaim[];
  // Whoever broke off had no chance to say anything.
  if (!claims.length && (!asked.length || !row.required || row.state !== 'exited' || row.exitCode !== 0)) return false;
  let work: Promise<FinishedWork | null> | undefined;
  const places: Places = {
    files: () => work ??= finishedWork(store, row.cardId).then(found => 'missing' in found ? null : found),
    commands: row.tells ? commandRuns(row.output) : null, picture: () => resultPictures(store, { projectId: row.projectId, runs: [{ cardId: row.cardId, runId: sessionId }] }).length > 0,
    playtest: /\d-mal getestet/.test(studioLine(row.output) ?? ''),
  };
  const points = await lookUpPoints(asked, claims, places);
  if (!points.length) return false;
  store.db.prepare('UPDATE run_proofs SET points_json = ? WHERE session_id = ?').run(JSON.stringify(points), sessionId);
  return true;
}

/** Every point that was asked for, or else those that the agent settled on itself. */
export async function lookUpPoints(asked: readonly AskedPoint[], claims: readonly ProofClaim[], places: Places): Promise<ProofPoint[]> {
  const points: ProofPoint[] = [];
  if (asked.length) for (const [index, point] of asked.entries()) {
    const claim = [...claims].reverse().find(item => typeof item.point === 'number' ? item.point === index + 1 : compact(item.point) === compact(point.text));
    points.push({ ...point, ...(claim ? await lookUp(claim, places) : { state: 'silent', source: null, where: '', words: '' }) });
  } else for (const claim of claims) {
    const text = typeof claim.point === 'string' ? claim.point : '';
    if (text && points.length < MAX_OWN_POINTS && !points.some(point => point.text === text)) points.push({ criterionId: null, text, ...await lookUp(claim, places) });
  }
  return points;
}

const latest = `SELECT s.card_id, p.points_json, p.session_id, s.ended_at, a.name agent_name,
    EXISTS (SELECT 1 FROM sessions n LEFT JOIN run_proofs r ON r.session_id = n.id WHERE n.card_id = s.card_id AND (n.started_at, n.rowid) > (s.started_at, s.rowid) AND COALESCE(r.only_reads, 0) = 0) outdated,
    row_number() OVER (PARTITION BY s.card_id ORDER BY s.started_at DESC, s.rowid DESC) place
  FROM run_proofs p JOIN sessions s ON s.id = p.session_id JOIN agents a ON a.id = s.agent_id WHERE p.points_json IS NOT NULL`;
interface Row { card_id: string; points_json: string; session_id: string; ended_at: string; agent_name: string; outdated: number }

export function cardProof(store: StudioStore, cardId: string): CardProof | null {
  const row = store.db.prepare(`SELECT * FROM (${latest} AND s.card_id = ?) WHERE place = 1`).get(cardId) as Row | undefined;
  return row ? { sessionId: row.session_id, agentName: row.agent_name, at: row.ended_at, outdated: row.outdated === 1, points: JSON.parse(row.points_json) as ProofPoint[] } : null;
}

/** For the front of the cards. Only what still belongs to the latest work and to the points as they are now. */
export function proofCounts(db: Database.Database, projectId: string): Record<string, ProofCount> {
  const rows = db.prepare(`SELECT * FROM (${latest} AND s.project_id = ?) WHERE place = 1 AND outdated = 0`).all(projectId) as Row[];
  const criteria = db.prepare('SELECT text FROM card_acceptance_criteria WHERE card_id = ?').pluck();
  return Object.fromEntries(rows.flatMap(({ card_id, points_json }) => {
    const points = JSON.parse(points_json) as ProofPoint[], now = new Set(criteria.all(card_id) as string[]);
    if (!now.size) return [[card_id, proofCount(points)]];
    return points.some(point => now.has(point.text)) ? [[card_id, { shown: points.filter(point => point.state === 'shown' && now.has(point.text)).length, of: now.size }]] : [];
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
