export type TeamConnection = { origin: string; workspaceId: string; memberId: string;
  displayName: string; credential: string };
export type TeamProject = { id: string; name: string };
export type BoardCard = { id: string; columnId: string; title: string;
  priority: 'none' | 'low' | 'medium' | 'high' | 'urgent'; runningSince: string | null;
  memberRun: null | { actorName: string; state: 'reserved' | 'dispatching' | 'running'; updatedAt: string } };
export type TeamBoard = { projectName: string; observedAt: string;
  columns: { id: string; name: string }[];
  cards: BoardCard[]; truncated: boolean;
  recentMemberRuns: { cardId: string; actorName: string; state: 'succeeded' | 'failed'; updatedAt: string }[] };

const SECRET = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RESPONSE = 768 * 1024;

function item(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid team response.');
  return value as Record<string, unknown>;
}

function string(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || value.length > maximum || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    throw new Error('Invalid team response.');
  return value;
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Error('Invalid team response.');
  return value;
}

/** Phone credentials use HTTPS. Loopback HTTP exists only for local integration checks. */
export function coordinatorOrigin(input: string): string {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('Enter a valid coordinator address.'); }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    !(url.protocol === 'https:' || url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' && Boolean(url.port))) {
    throw new Error('Use a trusted HTTPS team address.');
  }
  return url.origin;
}

async function request(origin: string, route: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`${coordinatorOrigin(origin)}${route}`, {
    ...init, headers: { Accept: 'application/json', ...init.headers }, redirect: 'error',
  });
  if (response.status === 401 || response.status === 403) throw new Error('Team access was revoked or denied.');
  if (!response.ok) throw new Error(`Coordinator returned HTTP ${response.status}.`);
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE) throw new Error('Team response is too large.');
  try { return JSON.parse(raw) as unknown; } catch { throw new Error('Invalid team response.'); }
}

export function validInvite(secret: string, displayName: string): void {
  if (!SECRET.test(secret.trim()) || !displayName.trim() || displayName.trim().length > 80 ||
    /[\x00-\x1f\x7f]/.test(displayName)) throw new Error('Check the invitation and your name.');
}

/** The caller must persist credential and requestId before this request. A lost reply is retried exactly. */
export async function acceptInvite(pending: { origin: string; secret: string; displayName: string;
  credential: string; requestId: string }): Promise<TeamConnection> {
  validInvite(pending.secret, pending.displayName);
  if (!SECRET.test(pending.credential) || !UUID.test(pending.requestId)) throw new Error('Invalid local join attempt.');
  const response = item(await request(pending.origin, '/v1/invitations/accept', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: pending.secret.trim(), displayName: pending.displayName.trim(),
      credential: pending.credential, requestId: pending.requestId }),
  }));
  const member = item(response.member);
  if (member.revokedAt !== null || !['owner', 'admin', 'editor', 'developer', 'viewer'].includes(String(member.role)))
    throw new Error('Invalid team member.');
  return { origin: coordinatorOrigin(pending.origin), workspaceId: uuid(member.workspaceId),
    memberId: uuid(member.id), displayName: string(member.displayName, 80), credential: pending.credential };
}

export async function projects(connection: TeamConnection): Promise<TeamProject[]> {
  const response = item(await request(connection.origin, '/v1/workspace', {
    headers: { Authorization: `Bearer ${connection.credential}` },
  }));
  const member = item(response.member);
  if (uuid(member.id) !== connection.memberId || uuid(member.workspaceId) !== connection.workspaceId ||
    !Array.isArray(response.projects) || response.projects.length > 500) throw new Error('Invalid team workspace.');
  return response.projects.map((value) => { const project = item(value);
    return { id: uuid(project.id), name: string(project.name, 200) }; });
}

export async function board(connection: TeamConnection, projectId: string): Promise<TeamBoard> {
  if (!UUID.test(projectId)) throw new Error('Invalid project.');
  const response = item(await request(connection.origin, `/v1/projects/${projectId}/board`, {
    headers: { Authorization: `Bearer ${connection.credential}` },
  }));
  if (!Array.isArray(response.columns) || response.columns.length > 100 ||
    !Array.isArray(response.cards) || response.cards.length > 200 ||
    !Array.isArray(response.recentMemberRuns) || response.recentMemberRuns.length > 5 ||
    typeof response.truncated !== 'boolean') throw new Error('Invalid team board.');
  const columns = response.columns.map((value) => { const column = item(value);
    return { id: uuid(column.id), name: string(column.name, 160) }; });
  const columnIds = new Set(columns.map((column) => column.id));
  const cards = response.cards.map((value) => {
    const card = item(value);
    const columnId = uuid(card.columnId);
    if (!columnIds.has(columnId) || !['none', 'low', 'medium', 'high', 'urgent'].includes(String(card.priority)) ||
      card.runningSince !== null && (typeof card.runningSince !== 'string' || !Number.isFinite(Date.parse(card.runningSince))))
      throw new Error('Invalid team board.');
    let memberRun: BoardCard['memberRun'] = null;
    if (card.memberRun !== null) {
      const run = item(card.memberRun);
      if (!['reserved', 'dispatching', 'running'].includes(String(run.state))) throw new Error('Invalid team board.');
      memberRun = { actorName: string(run.actorName, 200), state: run.state as NonNullable<BoardCard['memberRun']>['state'],
        updatedAt: string(run.updatedAt, 40) };
    }
    return { id: uuid(card.id), columnId, title: string(card.title, 160),
      priority: card.priority as BoardCard['priority'], runningSince: card.runningSince as string | null, memberRun };
  });
  const cardIds = new Set(cards.map((card) => card.id));
  const recentMemberRuns = response.recentMemberRuns.map((value) => {
    const run = item(value);
    const cardId = uuid(run.cardId);
    if (!cardIds.has(cardId) || !['succeeded', 'failed'].includes(String(run.state))) throw new Error('Invalid team board.');
    return { cardId, actorName: string(run.actorName, 200), state: run.state as 'succeeded' | 'failed',
      updatedAt: string(run.updatedAt, 40) };
  });
  return { projectName: string(response.projectName, 160), observedAt: string(response.observedAt, 40),
    columns, cards, recentMemberRuns, truncated: response.truncated };
}
