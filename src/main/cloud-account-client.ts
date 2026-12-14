import type { SavedTeamConnection } from './team-connection-store';
import { TeamConnectionStore } from './team-connection-store';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const cloudCode = /^BLC1\.[a-zA-Z0-9_-]{43}$/;
export interface CloudAccountInput { username: string; password: string; inviteCode?: string }

// Distribution setting only. An invitation, renderer message or self-hosted server cannot select a password destination.
export function cloudAccountOrigin(value = process.env.BRANCHLOOM_CLOUD_ORIGIN): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? url.origin : null;
  } catch { return null; }
}

export class CloudAccountClient {
  private busy = false;
  constructor(private readonly connections: TeamConnectionStore, private readonly origin = cloudAccountOrigin(),
    private readonly request: typeof fetch = fetch) {}

  private async post(route: string, body: object, bearer?: string): Promise<Response> {
    if (!this.origin || this.origin !== cloudAccountOrigin(this.origin)) throw new Error('CLOUD_UNAVAILABLE');
    let response: Response;
    try {
      response = await this.request(this.origin + '/cloud/' + route, {
        method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
        body: JSON.stringify(body),
      });
    } catch { throw new Error('CLOUD_UNAVAILABLE'); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(response.status === 429 ? 'CLOUD_LIMIT' : response.status === 409 ? 'CLOUD_FULL' :
        response.status === 403 ? 'CLOUD_LOCKED' : [400, 401].includes(response.status) ? 'CLOUD_INVALID' : 'CLOUD_UNAVAILABLE');
    }
    return response;
  }

  async connect(input: CloudAccountInput): Promise<SavedTeamConnection> {
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    const { username, password, inviteCode } = input;
    if (typeof username !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(username) ||
      typeof password !== 'string' || !password.trim() || [...password].length < 15 || [...password].length > 128 ||
      (inviteCode !== undefined && (typeof inviteCode !== 'string' || !cloudCode.test(inviteCode)))) throw new Error('CLOUD_INVALID');
    this.busy = true;
    try {
      const coordinatorUrl = this.origin + '/cloud';
      const saved = await this.connections.list();
      if (inviteCode && saved.some(c => c.coordinatorUrl === coordinatorUrl)) throw new Error('CLOUD_CONFLICT');
      const response = await this.post(inviteCode ? 'register' : 'login', { username, password, inviteCode });
      const value = await response.json().catch(() => null);
      const member = value?.member;
      if (!member || typeof member.id !== 'string' || !uuid.test(member.id) || typeof member.workspaceId !== 'string' ||
        !uuid.test(member.workspaceId) || typeof value.accountId !== 'string' || !uuid.test(value.accountId) ||
        typeof value.credential !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(value.credential) ||
        typeof member.displayName !== 'string' || member.displayName.toLowerCase() !== username.toLowerCase() ||
        !['owner', 'admin', 'developer', 'editor', 'viewer'].includes(member.role) || member.revokedAt !== null ||
        !(Date.parse(value.expiresAt) > Date.now())) throw new Error('CLOUD_UNAVAILABLE');
      const old = await this.connections.get(member.workspaceId);
      const conflict = old && (old.memberId !== member.id || old.coordinatorUrl !== coordinatorUrl);
      let result: SavedTeamConnection;
      try {
        if (conflict) throw new Error('CLOUD_CONFLICT');
        result = await this.connections.save({ workspaceId: member.workspaceId, memberId: member.id,
          displayName: member.displayName, role: member.role, coordinatorUrl, credential: value.credential });
      } catch {
        await this.post('logout', {}, value.credential).catch(() => undefined);
        throw new Error(conflict ? 'CLOUD_CONFLICT' : 'CLOUD_UNAVAILABLE');
      }
      if (old && old.credential !== value.credential) await this.post('logout', {}, old.credential).catch(() => undefined);
      return result;
    } finally { this.busy = false; }
  }

  async disconnect(workspaceId: string): Promise<void> {
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    this.busy = true;
    try {
      const old = await this.connections.get(workspaceId);
      if (!this.origin || old?.coordinatorUrl !== this.origin + '/cloud') throw new Error('CLOUD_CONFLICT');
      await this.post('logout', {}, old.credential);
      await this.connections.remove(workspaceId);
    } finally { this.busy = false; }
  }
}
