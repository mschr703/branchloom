import type { CloudSession, CloudPasswordChange, CloudSessionRevoke, CloudCapacity, CloudInvitationPreview, CloudRecoveryIssue, CloudRecoveryReset } from '../shared/cloud-account';
import type { SavedTeamConnection } from './team-connection-store';
import { TeamConnectionStore } from './team-connection-store';
import { cloudAccountOrigin } from './cloud-account-origin';
import { CloudDesktopClient } from './cloud-desktop-client';
import { cloudJson } from './cloud-json';
import { cloudInvitePattern, cloudShortCodePattern } from '../shared/team-invite-code';

export { cloudAccountOrigin };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const recoveryCode = /^BLS1\.[a-zA-Z0-9_-]{43}$/;
export const cloudCode = cloudInvitePattern;
export interface CloudAccountInput { username: string; password: string; inviteCode?: string; rejoin?: boolean }

const validPassword = (value: unknown) => typeof value === 'string' && value.trim().length > 0 &&
  [...value].length >= 15 && [...value].length <= 128 && !/[\uD800-\uDFFF]/u.test(value);
const isoTime = (value: unknown): value is string => typeof value === 'string' &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function echoesInvitation(name: string, code: string): boolean {
  if (cloudShortCodePattern.test(code))
    return name.replace(/[\s-]/gu, '').toUpperCase().includes(code.replaceAll('-', ''));
  return name.includes(code.slice('BLC1.'.length));
}

export class CloudAccountClient {
  private busy = false;
  readonly updates: CloudDesktopClient;
  constructor(private readonly connections: TeamConnectionStore, private readonly origin: string | null,
    private readonly request: typeof fetch = fetch,
    private readonly hasWorker: (workspaceId: string) => boolean = () => false) {
    this.updates = new CloudDesktopClient(connections, origin, request, () => this.busy);
  }

  get changingSession(): boolean { return this.busy; }

  private async call(route: 'invitations/preview' | 'register' | 'rejoin' | 'capacity' | 'login' | 'logout' | 'sessions' | 'password' | 'sessions/revoke' | 'recovery/issue' | 'recovery/reset', body: object | null, bearer?: string): Promise<Response> {
    if (!this.origin || this.origin !== cloudAccountOrigin(this.origin)) throw new Error('CLOUD_UNAVAILABLE');
    let response: Response;
    try {
      response = await this.request(this.origin + '/cloud/' + route, {
        method: body === null ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw new Error('CLOUD_UNAVAILABLE'); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401 && bearer) throw new Error('CLOUD_EXPIRED');
      if (response.status === 422 && (route === 'password' || route === 'recovery/issue')) throw new Error('CLOUD_PASSWORD');
      if (route === 'recovery/issue' && response.status === 409) throw new Error('CLOUD_RECOVERY_CHANGED');
      if (route === 'sessions/revoke' && [404, 409].includes(response.status)) throw new Error('CLOUD_DEVICE');
      if (['capacity', 'sessions', 'rejoin', 'invitations/preview', 'recovery/issue', 'recovery/reset'].includes(route) && response.status === 404) throw new Error('CLOUD_UPDATE');
      throw new Error(response.status === 429 ? 'CLOUD_LIMIT' : response.status === 409 ? 'CLOUD_FULL' :
        response.status === 403 ? 'CLOUD_LOCKED' : [400, 401].includes(response.status) ? 'CLOUD_INVALID' : 'CLOUD_UNAVAILABLE');
    }
    return response;
  }

  async previewInvitation(inviteCode: string): Promise<CloudInvitationPreview> {
    if (typeof inviteCode !== 'string' || !cloudCode.test(inviteCode)) throw new Error('CLOUD_INVALID');
    const data = await cloudJson(await this.call('invitations/preview', { inviteCode }));
    const name = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 200 &&
      !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value) && !echoesInvitation(value, inviteCode);
    if (!data || !name(data.workspaceName) || !name(data.projectName) ||
        !['owner', 'admin', 'developer', 'editor', 'viewer'].includes(data.role) ||
        (data.role === 'owner' && cloudShortCodePattern.test(inviteCode)) ||
        !isoTime(data.expiresAt)) throw new Error('CLOUD_UNAVAILABLE');
    if (Date.parse(data.expiresAt) <= Date.now()) throw new Error('CLOUD_INVALID');
    return { workspaceName: data.workspaceName, projectName: data.projectName, role: data.role, expiresAt: data.expiresAt };
  }

  async connect(input: CloudAccountInput): Promise<SavedTeamConnection> {
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    const { username, password, inviteCode, rejoin } = input;
    if (typeof username !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(username) ||
      !validPassword(password) || (rejoin !== undefined && typeof rejoin !== 'boolean') || (rejoin && !inviteCode) ||
      (inviteCode !== undefined && (typeof inviteCode !== 'string' || !cloudCode.test(inviteCode) ||
        echoesInvitation(username, inviteCode)))) throw new Error('CLOUD_INVALID');
    this.busy = true;
    try {
      const coordinatorUrl = this.origin + '/cloud';
      const saved = await this.connections.list();
      if (saved.some(c => c.coordinatorUrl === coordinatorUrl && this.hasWorker(c.workspaceId))) throw new Error('CLOUD_ACTIVE');
      if (inviteCode && saved.some(c => c.coordinatorUrl === coordinatorUrl)) throw new Error('CLOUD_CONFLICT');
      const response = await this.call(rejoin ? 'rejoin' : inviteCode ? 'register' : 'login', { username, password, inviteCode });
      const value = await cloudJson(response);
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
        // A compact invitation is member-only. Discard any unexpected owner session via the logout path below.
        if (member.role === 'owner' && inviteCode && cloudShortCodePattern.test(inviteCode))
          throw new Error('CLOUD_UNAVAILABLE');
        result = await this.connections.save({ workspaceId: member.workspaceId, memberId: member.id,
          displayName: member.displayName, role: member.role, coordinatorUrl, credential: value.credential });
      } catch {
        await this.call('logout', {}, value.credential).catch(() => undefined);
        throw new Error(conflict ? 'CLOUD_CONFLICT' : 'CLOUD_UNAVAILABLE');
      }
      if (old && old.credential !== value.credential) await this.call('logout', {}, old.credential).catch(() => undefined);
      return result;
    } finally { this.busy = false; }
  }

  private async connection(workspaceId: string) {
    if (typeof workspaceId !== 'string' || !uuid.test(workspaceId)) throw new Error('CLOUD_CONFLICT');
    const entry = await this.connections.get(workspaceId);
    if (!this.origin || entry?.coordinatorUrl !== this.origin + '/cloud') throw new Error('CLOUD_CONFLICT');
    return entry;
  }

  async capacity(workspaceId: string): Promise<CloudCapacity | null> {
    if (!this.origin) return null;
    const entry = await this.connections.get(workspaceId);
    if (!entry || entry.coordinatorUrl !== this.origin + '/cloud') return null;
    const value = await cloudJson(await this.call('capacity', null, entry.credential));
    if (!Number.isSafeInteger(value?.seats) || value.seats < 1 || !Number.isSafeInteger(value.used) || value.used < 1 ||
      !isoTime(value.endsAt)) throw new Error('CLOUD_UNAVAILABLE');
    if ((await this.connection(workspaceId)).credential !== entry.credential) throw new Error('CLOUD_CONFLICT');
    // Never let an invitation or a gateway response choose a different site for account creation.
    const joinUrl = this.origin + '/cloud/join';
    return { seats: value.seats, used: value.used, endsAt: value.endsAt,
      ...(value.joinUrl === joinUrl ? { joinUrl } : {}) };
  }

  async sessions(workspaceId: string): Promise<CloudSession[]> {
    const current = await this.connection(workspaceId);
    const response = await this.call('sessions', null, current.credential);
    const value = await cloudJson(response);
    if (!Array.isArray(value?.sessions) || !value.sessions.length || value.sessions.length > 8)
      throw new Error('CLOUD_UNAVAILABLE');
    const ids = new Set<string>();
    const sessions = value.sessions.map((session: Partial<CloudSession>) => {
      if (!session || typeof session.id !== 'string' || !uuid.test(session.id) || ids.has(session.id) ||
        typeof session.current !== 'boolean' || !isoTime(session.lastUsedAt) || !isoTime(session.expiresAt) ||
        (session.createdAt !== null && !isoTime(session.createdAt))) throw new Error('CLOUD_UNAVAILABLE');
      ids.add(session.id);
      // The session handle is separate from the login credential. Never pass extra server fields through IPC.
      return { id: session.id, current: session.current, createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt, expiresAt: session.expiresAt };
    });
    if (sessions.filter((session: CloudSession) => session.current).length !== 1) throw new Error('CLOUD_UNAVAILABLE');
    if ((await this.connection(workspaceId)).credential !== current.credential) throw new Error('CLOUD_CONFLICT');
    return sessions;
  }

  async revoke({ workspaceId, sessionId }: CloudSessionRevoke): Promise<void> {
    if (typeof sessionId !== 'string' || !uuid.test(sessionId)) throw new Error('CLOUD_INVALID');
    return this.update(workspaceId, 'sessions/revoke', { sessionId });
  }

  async issueRecovery({ workspaceId, currentPassword }: CloudRecoveryIssue): Promise<{ code: string }> {
    if (!validPassword(currentPassword)) throw new Error('CLOUD_INVALID');
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    this.busy = true;
    try {
      const current = await this.connection(workspaceId);
      const value = await cloudJson(await this.call('recovery/issue', { currentPassword }, current.credential));
      if (typeof value?.code !== 'string' || !recoveryCode.test(value.code)) throw new Error('CLOUD_UNAVAILABLE');
      if ((await this.connection(workspaceId)).credential !== current.credential) throw new Error('CLOUD_CONFLICT');
      return { code: value.code };
    } finally { this.busy = false; }
  }

  async recover({ username, code, newPassword }: CloudRecoveryReset): Promise<void> {
    if (typeof username !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(username) ||
      typeof code !== 'string' || !recoveryCode.test(code) || !validPassword(newPassword) || code === newPassword)
      throw new Error('CLOUD_INVALID');
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    this.busy = true;
    try {
      const saved = await this.connections.list();
      if (saved.some(c => c.coordinatorUrl === this.origin + '/cloud' && this.hasWorker(c.workspaceId))) throw new Error('CLOUD_ACTIVE');
      // Recovery never logs a user in, binds a workspace or silently discards a saved account.
      const confirmation = await cloudJson(await this.call('recovery/reset', { username, code, newPassword }));
      if (confirmation?.ok !== true) throw new Error('CLOUD_UNAVAILABLE');
    } finally { this.busy = false; }
  }

  async password({ workspaceId, currentPassword, newPassword }: CloudPasswordChange): Promise<void> {
    if (!validPassword(currentPassword) || !validPassword(newPassword) || currentPassword === newPassword)
      throw new Error('CLOUD_INVALID');
    return this.update(workspaceId, 'password', { currentPassword, newPassword });
  }

  private async update(workspaceId: string, route: 'password' | 'sessions/revoke', body: object) {
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    this.busy = true;
    try {
      const current = await this.connection(workspaceId);
      const confirmation = await cloudJson(await this.call(route, body, current.credential));
      if (confirmation?.ok !== true) throw new Error('CLOUD_UNAVAILABLE');
    } finally { this.busy = false; }
  }

  async disconnect(workspaceId: string): Promise<void> {
    if (this.busy) throw new Error('CLOUD_CONFLICT');
    this.busy = true;
    try {
      const old = await this.connections.get(workspaceId);
      if (!this.origin || old?.coordinatorUrl !== this.origin + '/cloud') throw new Error('CLOUD_CONFLICT');
      if (this.hasWorker(workspaceId)) throw new Error('CLOUD_ACTIVE');
      const confirmation = await cloudJson(await this.call('logout', {}, old.credential));
      if (confirmation?.ok !== true) throw new Error('CLOUD_UNAVAILABLE');
      await this.connections.remove(workspaceId, old.credential);
    } finally { this.busy = false; }
  }
}
