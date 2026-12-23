import { setTimeout as sleep } from 'node:timers/promises';
import type { CardPullRequest, CardPullRequestReading, LinkCardPullRequest, LocalState, OpenCardPullRequest, PullRequestHeadline, PullRequestStatus } from '../shared/card-pull-request';
import { cardBase, defaultsOf, git as gitNow, readSetting, repositoryOf, writeSetting } from './git-defaults';
import { githubCliTransport, type GitHubTransport } from './project-github-transport';
import { validSlug } from './project-repository-data';
import type { StudioStore } from './store';
import { standingExtras, withoutLinks } from './worktree-extras';
import { CHECK_BUDGET_MS, checkDrivers, git, head } from './worktree-inspection';
import { removedFolder } from './worktree-removal';

type Fields = Record<string, unknown>;
const invalid = 'GitHub hat unerwartet geantwortet. Bitte dort nachsehen.';
const fields = (value: unknown): Fields => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(invalid); return value as Fields; };
const maybe = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
const word = (value: unknown): string => typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').slice(0, 300) : '';
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

// Which repository and which pull request

/** A repository on github.com, never the sign-in that an address may contain. */
function slugOf(address: string): string | null {
  const name = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(address.trim())?.[1];
  return validSlug(name) ? name : null;
}
interface Place { root: string; repositoryId: string; repository: string | null; /** Every GitHub repository this checkout works with, for example an own fork. */ known: string[] }
function placeOf(store: StudioStore, projectId: string, cardId: string): Place {
  const { root, id } = repositoryOf(store.project(projectId).path), remotes = new Map<string, string | null>();
  let config = '';
  try { config = gitNow(root, 'config', '--get-regexp', '^remote\\..*\\.url$'); } catch { /* No server at all. */ }
  for (const line of config.split('\n')) {
    const [, name, address] = /^remote\.(.+)\.url (.+)$/.exec(line) ?? [];
    if (name && address && !remotes.has(name)) remotes.set(name, slugOf(address));
  }
  const chosen = /^refs\/remotes\/([^/]+)\//.exec(cardBase(store, projectId, cardId)?.ref ?? '')?.[1] ?? (remotes.has('origin') || remotes.size !== 1 ? 'origin' : [...remotes.keys()][0]!);
  return { root, repositoryId: id, repository: remotes.get(chosen) ?? null, known: [...remotes.values()].filter(name => name !== null) };
}

/** Bound to the repository it was chosen in. Another one at the same place, or another project, does not inherit it. */
interface Link { repositoryId: string; repository: string; number: number }
const key = (cardId: string) => `card_pull_request:${cardId}`;
function find(store: StudioStore, cardId: string): { card: CardPullRequest; place: Place } {
  const { projectId } = store.card(cardId), place = placeOf(store, projectId, cardId), record = store.cardWorktree(cardId), link = readSetting(store, key(cardId)) as Link | null;
  const valid = link && link.repositoryId === place.repositoryId && place.repository && same(link.repository, place.repository) && isNumber(link.number);
  return { place, card: { cardId, repository: place.repository, branch: record?.projectId === projectId ? record.branch : null, linked: valid ? link.number : null, refresh: defaultsOf(store, place.repositoryId).prRefresh } };
}
/** Without asking GitHub. */
export const cardPullRequest = (store: StudioStore, cardId: string): CardPullRequest => find(store, cardId).card;

const noRepository = 'Der Projektordner hat kein eindeutiges Repository auf GitHub.';
/** Only where the shown state came from. The base branch or the server may have changed since then. */
export function pullRequestUrl(store: StudioStore, { cardId, repository: shown, number }: OpenCardPullRequest): string {
  const { repository } = cardPullRequest(store, cardId);
  if (!repository) throw new Error(noRepository);
  if (typeof shown !== 'string' || !same(shown, repository)) throw new Error(`Diese Karte arbeitet inzwischen mit ${repository}. Bitte den Stand neu abrufen.`);
  if (!isNumber(number)) throw new Error('Das ist keine Nummer eines Pull Requests.');
  return `https://github.com/${repository}/pull/${number}`;
}

// Reading only. Every reading starts from nothing, so a right that was withdrawn does not live on.

class Reader {
  constructor(private readonly request: GitHubTransport, readonly repository: string) {}

  /** Optional answers are null when there is nothing and undefined when this sign-in may not look. */
  async get(path: string, optional = false): Promise<unknown> {
    const { status, body } = await this.request('GET', path);
    if (status === 200) return body;
    if (optional && (status === 403 || status === 404)) return status === 404 ? null : undefined;
    if (status === 401) throw new Error('Bitte zuerst bei GitHub anmelden.');
    if (status === 403 || status === 404) throw new Error('Kein Zugriff bei GitHub, oder der Pull Request wurde dort nicht gefunden.');
    if (status === 429) throw new Error('Zu viele GitHub-Anfragen. Bitte später erneut versuchen.');
    throw new Error(invalid);
  }
  of(path: string, optional = false) { return this.get(`repos/${this.repository}${path && `/${path}`}`, optional); }

  async all(path: string, list: (body: unknown) => unknown = body => body): Promise<Fields[]> {
    const found: Fields[] = [];
    for (let page = 1; page <= 10; page++) {
      const items = list(await this.of(`${path}?per_page=50&page=${page}`));
      if (!Array.isArray(items)) throw new Error(invalid);
      found.push(...items.map(fields));
      if (items.length < 50) return found;
    }
    throw new Error('Zu viele Einträge für eine sichere Prüfung. Bitte direkt auf GitHub nachsehen.');
  }
}

/** The name of a branch is not enough. Anyone can open a pull request from a fork with the same one. */
async function numberFor(hub: Reader, branch: string, known: string[]): Promise<number | null> {
  let closed: number | null = null;
  for (let page = 1; page <= 4; page++) {
    const items = await hub.of(`pulls?state=all&sort=updated&direction=desc&per_page=30&page=${page}`);
    if (!Array.isArray(items)) throw new Error(invalid);
    for (const item of items.map(fields)) {
      const source = fields(item.head), from = maybe(source.repo).full_name;
      if (source.ref !== branch || typeof from !== 'string' || !known.some(name => same(name, from)) || !isNumber(item.number)) continue;
      if (item.state === 'open') return item.number;
      closed ??= item.number;
    }
    if (items.length < 30) break;
  }
  return closed;
}

const encoded = (ref: string) => encodeURIComponent(ref);
const passed = ['success', 'neutral', 'skipped'];
interface Check { name: string; state: 'passed' | 'running' | 'failed' }
async function checksOf(hub: Reader, sha: string): Promise<Check[]> {
  const [runs, statuses] = await Promise.all([hub.all(`commits/${sha}/check-runs`, body => fields(body).check_runs), hub.all(`commits/${sha}/status`, body => fields(body).statuses)]);
  const latest = new Map<string, { at: string; check: Check }>();
  for (const run of runs) {
    const name = word(run.name), id = JSON.stringify([maybe(run.app).id, name]), at = word(run.started_at) || '9';
    if ((latest.get(id)?.at ?? '') < at) latest.set(id, { at, check: { name, state: run.status !== 'completed' ? 'running' : passed.includes(String(run.conclusion)) ? 'passed' : 'failed' } });
  }
  return [...latest.values()].map(item => item.check).concat(statuses.map(status => ({ name: word(status.context), state: status.state === 'success' ? 'passed' : status.state === 'pending' ? 'running' : 'failed' })));
}

const insiders = ['OWNER', 'MEMBER', 'COLLABORATOR'];
function reviewsOf(rows: Fields[], sha: string) {
  const last = new Map<string, { approved: boolean; latest: boolean }>();
  for (const row of rows) {
    const login = word(maybe(row.user).login);
    // A comment does not take back what someone decided before.
    if (!login || !insiders.includes(String(row.author_association)) || !['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(String(row.state))) continue;
    last.delete(login);
    if (row.state !== 'DISMISSED') last.set(login, { approved: row.state === 'APPROVED', latest: row.commit_id === sha });
  }
  const names = (approved: boolean) => [...last].filter(([, item]) => item.approved === approved).map(([login]) => login);
  return { approvals: names(true), changesRequested: names(false), approvedLatest: [...last.values()].some(item => item.approved && item.latest) };
}

interface Rules { required: number | null; latest: boolean; contexts: string[]; reviewRulesets: number[]; /** Undefined when this account may not see it. */ classic: Fields | null | undefined; canWrite: boolean }
async function rulesOf(hub: Reader, base: string): Promise<Rules> {
  const [rules, branch, repository] = await Promise.all([hub.of(`rules/branches/${encoded(base)}?per_page=100`, true), hub.of(`branches/${encoded(base)}`, true), hub.of('')]);
  const rights = maybe(fields(repository).permissions), about = maybe(branch), old = maybe(maybe(about.protection).required_status_checks);
  // Only admins see a classic protection. For them "not found" means that there is none, for all others it means nothing.
  const classic = about.protected === false ? null : rights.admin === true ? await hub.of(`branches/${encoded(base)}/protection`, true) as Fields | null | undefined : undefined;
  const list = Array.isArray(rules) ? rules.map(fields) : [], reviews = list.filter(rule => rule.type === 'pull_request');
  const counts = [...reviews.map(rule => maybe(rule.parameters)), maybe(maybe(classic).required_pull_request_reviews)].map(rule => Number(rule.required_approving_review_count) || 0);
  const contexts = list.filter(rule => rule.type === 'required_status_checks').flatMap(rule => maybe(rule.parameters).required_status_checks as unknown[] ?? []).map(item => word(maybe(item).context))
    .concat(old.enforcement_level === 'off' || !Array.isArray(old.contexts) ? [] : old.contexts.map(word));
  const most = Math.max(...counts), known = Array.isArray(rules) && classic !== undefined;
  return { classic, contexts: [...new Set(contexts)].filter(Boolean), required: known || most > 0 ? most : null, canWrite: rights.push === true,
    latest: reviews.some(rule => maybe(rule.parameters).require_last_push_approval === true) || maybe(maybe(classic).required_pull_request_reviews).require_last_push_approval === true,
    reviewRulesets: [...new Set(reviews.map(rule => rule.ruleset_id).filter(isNumber))] };
}

/** Whether this account may pass over the missing review. Anything that GitHub does not clearly allow is not claimed. */
async function exceptionOf(hub: Reader, rules: Rules): Promise<'possible' | 'no' | 'unknown'> {
  if (!rules.canWrite) return 'no';
  const answers = await Promise.all(rules.reviewRulesets.map(async id => {
    const ruleset = await hub.of(`rulesets/${id}`, true);
    return ruleset === null || ruleset === undefined ? 'unknown' : ['always', 'pull_requests_only', 'exempt'].includes(String(maybe(ruleset).current_user_can_bypass)) ? 'possible' : 'no';
  }));
  if (rules.classic?.required_pull_request_reviews && maybe(rules.classic.enforce_admins).enabled !== false) answers.push('no');
  if (rules.classic === undefined) answers.push('unknown');
  return answers.includes('no') ? 'no' : answers.includes('unknown') ? 'unknown' : 'possible';
}

async function localOf(store: StudioStore, cardId: string, sha: string): Promise<{ local: LocalState | null; unsaved: boolean }> {
  const record = store.cardWorktree(cardId);
  if (!record || removedFolder(store, record)) return { local: null, unsaved: false };
  try {
    const deadline = Date.now() + CHECK_BUDGET_MS, own = await head(record.path, deadline);
    await checkDrivers(record.path, deadline);
    const unsaved = Boolean(await git(record.path, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', ...withoutLinks(standingExtras(store, cardId, record.path).links)], deadline));
    if (own === sha) return { local: 'same', unsaved };
    const missing = async (from: string, to: string) => Boolean((await git(record.path, ['rev-list', '--max-count=1', from, `^${to}`, '--'], deadline)).trim());
    try {
      const [mine, theirs] = [await missing(own, sha), await missing(sha, own)];
      return { local: mine && theirs ? 'different' : mine ? 'ahead' : 'behind', unsaved };
    } catch { return { local: 'unknown', unsaved }; }
  } catch { return { local: null, unsaved: false }; }
}

async function statusOf(store: StudioStore, cardId: string, hub: Reader, number: number, withException: boolean): Promise<PullRequestStatus> {
  let pull = fields(await hub.of(`pulls/${number}`));
  // GitHub calculates this only when someone asks.
  if (pull.state === 'open' && pull.mergeable === null) { await sleep(1_500); pull = fields(await hub.of(`pulls/${number}`)); }
  const source = fields(pull.head), target = fields(pull.base), sha = source.sha, base = target.ref, from = maybe(source.repo).full_name;
  if (pull.number !== number || typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) || typeof base !== 'string' || !same(String(maybe(target.repo).full_name), hub.repository)) throw new Error(invalid);
  const [rows, checks, rules, local] = await Promise.all([hub.all(`pulls/${number}/reviews`), checksOf(hub, sha), rulesOf(hub, base), localOf(store, cardId, sha)]);
  const { approvals, changesRequested, approvedLatest } = reviewsOf(rows, sha), required = rules.contexts.length > 0, needed = (check: Check) => !required || rules.contexts.includes(check.name);
  const named = (state: Check['state'], which: (check: Check) => boolean) => [...new Set(checks.filter(check => check.state === state && which(check)).map(check => check.name))];
  const failed = named('failed', needed), waiting = rules.contexts.filter(context => !checks.some(check => check.name === context)), running = [...named('running', needed), ...waiting];
  const latestMissing = rules.latest && approvals.length > 0 && !approvedLatest, reviewMissing = approvals.length < Math.max(1, rules.required ?? 1) || latestMissing;

  const state = String(pull.mergeable_state);
  const headline: PullRequestHeadline = pull.merged_at ? 'merged' : pull.state !== 'open' ? 'closed' : pull.mergeable === false ? 'conflict' : failed.length ? 'checksFailed' : changesRequested.length ? 'changesRequested'
    : pull.draft === true ? 'draft' : reviewMissing ? 'reviewMissing' : running.length ? 'checksRunning' : pull.mergeable !== true ? 'checking' : state === 'behind' ? 'behind'
    // GitHub has the last word. It also knows rules that this reading does not see.
    : ['clean', 'has_hooks', 'unstable'].includes(state) ? 'ready' : 'blocked';
  const asks = withException && headline === 'reviewMissing' && rules.required !== 0 && pull.mergeable === true && !running.length;
  const [exception, account] = asks ? await Promise.all([exceptionOf(hub, rules), hub.get('user')]) : [null, null];
  return { number, title: word(pull.title), author: word(maybe(pull.user).login), branch: word(source.ref), base: word(base), fork: typeof from === 'string' && same(from, hub.repository) ? null : word(from) || '?',
    headline, approvals, changesRequested, required: rules.required, latestMissing, exception, account: account ? word(fields(account).login) : null, ...local, readAt: new Date().toISOString(),
    checks: { passed: named('passed', () => true).length, running, failed, optionalFailed: required ? named('failed', check => !needed(check)) : [] } };
}

async function read(store: StudioStore, cardId: string, request: GitHubTransport, chosen?: number): Promise<CardPullRequestReading> {
  const { card, place } = find(store, cardId);
  if (!card.repository) throw new Error(noRepository);
  const hub = new Reader(request, card.repository), number = chosen ?? card.linked ?? (card.branch ? await numberFor(hub, card.branch, place.known) : null);
  return { card, status: number ? await statusOf(store, cardId, hub, number, defaultsOf(store, place.repositoryId).prException) : null };
}
export const readCardPullRequest = (store: StudioStore, cardId: string, request: GitHubTransport = githubCliTransport) => read(store, cardId, request);

/** Remembers a pull request for this card on this device, after it was found there. */
export async function linkCardPullRequest(store: StudioStore, input: LinkCardPullRequest, request: GitHubTransport = githubCliTransport): Promise<CardPullRequestReading> {
  const { card, place } = find(store, input.cardId);
  if (input.pull === null) {
    store.db.prepare('DELETE FROM settings WHERE key=?').run(key(input.cardId));
    return read(store, input.cardId, request);
  }
  if (!card.repository) throw new Error(noRepository);
  const [, plain, repository, inAddress] = /^(?:#?([1-9]\d{0,8})|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})(?:[/?#]\S*)?)$/i.exec(String(input.pull).trim()) ?? [];
  const number = Number(plain ?? inAddress);
  if (!isNumber(number)) throw new Error('Bitte die Nummer oder die Adresse eines Pull Requests auf GitHub angeben.');
  if (repository && !same(repository, card.repository)) throw new Error(`Dieser Pull Request gehört zu einem anderen Repository als ${card.repository}.`);
  const reading = await read(store, input.cardId, request, number);
  writeSetting(store, key(input.cardId), { repositoryId: place.repositoryId, repository: card.repository, number } satisfies Link);
  return { ...reading, card: cardPullRequest(store, input.cardId) };
}
