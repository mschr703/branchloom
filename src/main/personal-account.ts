import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { betaTeamCode, type AccountAction, type AccountInvitation, type BetaTeamPreview, type EndedAccount, type Membership,
  type OpenMembership, type PersonalAccount } from '../shared/personal-account';
import { validProfileName, validProfilePicture } from '../shared/team-profile';
import { cloudInvitePattern, cloudShortCodePattern } from '../shared/team-invite-code';
import type { TeamConnectionStore, SavedTeamConnection } from './team-connection-store';
import type { TeamSecretStorage } from './team-secret-storage';
import type { CloudAccountClient } from './cloud-account-client';
import { cloudAccountOrigin } from './cloud-account-origin';
import { cloudJson } from './cloud-json';
import { invitationTerms, type CloudSession } from '../shared/cloud-account';
import { validBackupCode, validTotp, type PersonalMfaAction, type PersonalMfaResult } from '../shared/account-security';
import { validAccountPassword, type PersonalPasswordChange, type PersonalSessionRevoke } from '../shared/account-security';
import { githubVerification, validGithubId, validGithubLogin, type PersonalGithub, type PersonalGithubAction,
  type PersonalGithubResult } from '../shared/account-github';

type Session = {
  origin: string; credential: string; accountId: string; expiresAt: string;
  /** Missing in sessions from before the app kept it. */ username?: string;
  opened: Array<{ workspaceId: string; hash: string }>;
};
type Storage = Pick<TeamSecretStorage, 'encryptStringAsync' | 'decryptStringAsync' | 'isAsyncEncryptionAvailable'>;
const id = (v: unknown): v is string => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const token = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
const username = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(v);
const role = (v: unknown): v is Membership['role'] => v === 'owner' || v === 'admin' || v === 'editor' || v === 'viewer' || v === 'developer';
const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const date = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const unavailable = (): never => { throw new Error('CLOUD_UNAVAILABLE'); };
const invalid = (): never => { throw new Error('CLOUD_INVALID'); };
const conflict = (): never => { throw new Error('CLOUD_CONFLICT'); };

function factor(totp: unknown) {
  if (totp === undefined) return {};
  if (!validTotp(totp)) return invalid();
  return { totp };
}

function teamAccess(data: unknown, owner: boolean, projects: number): NonNullable<Membership['access']> {
  if (!record(data) || data.status !== 'active' || !date(data.endsAt)) return unavailable();
  const active = { status: 'active' as const, endsAt: data.endsAt };
  if (!owner) return Object.keys(data).length === 2 ? active : unavailable();
  const { seats, used, projectLimit, kind } = data;
  if (kind !== undefined && (kind !== 'beta' || seats !== 5 || projectLimit !== 3)) return unavailable();
  if (!revision(seats) || seats < 1 || seats > 100 || !revision(used) || used < 1 || used > seats ||
      Object.keys(data).length !== (kind === 'beta' ? 6 : projectLimit === undefined ? 4 : 5)) return unavailable();
  if (projectLimit === undefined) return { ...active, seats, used };
  if (!revision(projectLimit) || projectLimit < 1 || projectLimit > 3 || projectLimit < projects) return unavailable();
  return { ...active, seats, used, projectLimit, ...(kind === 'beta' && { kind:'beta' as const }) };
}

/** An implausible combination must never read as ordinary code access. */
function codeMarks({ role, planningOnly, codePaused }: Record<string, unknown>): Pick<Membership, 'planningOnly' | 'codePaused'> {
  if ((planningOnly !== undefined && (planningOnly !== true || role !== 'developer' || codePaused !== undefined)) ||
      (codePaused !== undefined && (codePaused !== true || role === 'owner'))) return unavailable();
  return { ...(planningOnly && { planningOnly }), ...(codePaused && { codePaused }) };
}

function githubAccount(data: unknown): PersonalGithub {
  if (!record(data) || !validGithubId(data.id) || !validGithubLogin(data.login) || !date(data.connectedAt)) return unavailable();
  return { id: data.id, login: data.login, connectedAt: data.connectedAt };
}

const seconds = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 900;

function directory(data: unknown, credential: string, expected?: string): PersonalAccount {
  if (!record(data) || !record(data.account) || !Array.isArray(data.teams) || data.teams.length > 100) return unavailable();
  const a = data.account;
  if (!id(a.id) || (expected && a.id !== expected) || !username(a.username) || !validProfileName(a.displayName) ||
      !validProfilePicture(a.picture) || !revision(a.revision)) return unavailable();
  const seen = new Set<string>();
  const teams = data.teams.map((team: unknown): Membership => {
    if (!record(team) || !id(team.workspaceId) || seen.has(team.workspaceId) || !id(team.memberId) ||
        !role(team.role) || !validProfileName(team.workspaceName) || !validProfileName(team.displayName) ||
        !Array.isArray(team.projects) || team.projects.length > 100) return unavailable();
    seen.add(team.workspaceId);
    const ids = new Set<string>();
    const projects = team.projects.map((p: unknown) => {
      if (!record(p) || !id(p.id) || ids.has(p.id) || !validProfileName(p.name)) return unavailable();
      ids.add(p.id);
      return { id: p.id, name: p.name };
    });
    return { workspaceId: team.workspaceId, memberId: team.memberId, role: team.role, ...codeMarks(team), displayName: team.displayName,
      workspaceName: team.workspaceName, projects, ...(team.access !== undefined && {
        access: teamAccess(team.access, team.role === 'owner', projects.length),
      }) };
  });
  const result: PersonalAccount = { account: { id: a.id, displayName: a.displayName, username: a.username,
    revision: a.revision, picture: a.picture }, teams };
  if (data.inactiveOwnedTeams !== undefined) {
    if (!Array.isArray(data.inactiveOwnedTeams) || teams.length + data.inactiveOwnedTeams.length > 100) return unavailable();
    result.inactiveOwnedTeams = data.inactiveOwnedTeams.map((team: unknown): NonNullable<PersonalAccount['inactiveOwnedTeams']>[number] => {
      if (!record(team) || Object.keys(team).length !== 4 || !id(team.workspaceId) || seen.has(team.workspaceId) ||
          !validProfileName(team.workspaceName) || !date(team.endsAt) ||
          (team.status !== 'expired' && team.status !== 'suspended')) return unavailable();
      seen.add(team.workspaceId);
      return { workspaceId: team.workspaceId, workspaceName: team.workspaceName, status: team.status, endsAt: team.endsAt };
    });
  }
  if (JSON.stringify(result).includes(credential)) return unavailable();
  return result;
}

/** One personal session per OS profile. Only the matching team session can reach a project. */
export class PersonalAccountClient {
  private readonly file: string;
  /** Remains after a session that ended by itself, until somebody signs in or puts the notice away. */
  private readonly endedFile: string;
  private preview?: { id: string; account: string; code: string; token: string; expires: number; workspaceId: string;
    role: string; planningOnly?: true; beta?: boolean; attempted?: boolean };
  private pending: Promise<void> = Promise.resolve();
  constructor(userData: string, private readonly storage: Storage, private readonly origin: string | null,
    private readonly connections: TeamConnectionStore, private readonly accounts: CloudAccountClient,
    private readonly request: typeof fetch = fetch) {
    this.file = join(userData, 'personal-account.bin');
    this.endedFile = join(userData, 'personal-account-ended.bin');
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.pending.then(fn);
    this.pending = next.then(() => undefined, () => undefined);
    return next;
  }

  private async session(): Promise<Session | null> {
    let sealed: Buffer;
    try { sealed = await readFile(this.file); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; return unavailable(); }
    try {
      if (sealed.length > 65536 || !await this.storage.isAsyncEncryptionAvailable()) return unavailable();
      const clear = await this.storage.decryptStringAsync(sealed);
      const s: Session = JSON.parse(clear.result);
      if (!id(s.accountId) || !token(s.credential) || !date(s.expiresAt) || !this.origin || s.origin !== this.origin ||
          !Array.isArray(s.opened) || !s.opened.every(o => id(o.workspaceId) && /^[a-f0-9]{64}$/.test(o.hash))) return unavailable();
      if (clear.shouldReEncrypt) await this.persist(s);
      return s;
    } catch { return unavailable(); }
  }

  private persist(session: Session) { return this.seal(this.file, session); }

  private async seal(file: string, content: object) {
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      if (!await this.storage.isAsyncEncryptionAvailable()) return unavailable();
      await writeFile(tmp, await this.storage.encryptStringAsync(JSON.stringify(content)), { flag: 'wx', mode: 0o600 });
      await rename(tmp, file);
    } catch { return unavailable(); }
    finally { await rm(tmp, { force: true }).catch(() => undefined); }
  }

  /** The session that ended without a sign-out here. The team is still there, only the sign-in is gone. */
  ended(): Promise<EndedAccount | null> {
    return this.serial(async () => {
      let sealed: Buffer;
      try { sealed = await readFile(this.endedFile); } catch { return null; }
      try {
        const saved = JSON.parse((await this.storage.decryptStringAsync(sealed)).result);
        return { username: username(saved?.username) ? saved.username : null };
      } catch { return { username: null }; }
    });
  }

  dismissEnded(): Promise<void> { return this.serial(() => rm(this.endedFile, { force: true })); }

  async supported() {
    if (!this.origin || this.origin !== cloudAccountOrigin(this.origin)) return false;
    let response: Response;
    try {
      response = await this.request(this.origin + '/cloud/identity/info', {
        method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
    } catch { return unavailable(); }
    if (!response.redirected && response.status === 200) {
      // Only a missing endpoint denotes a legacy service. Sending credentials
      // to another sign-in flow on an unsupported version would be ambiguous.
      if ((await cloudJson(response))?.version !== 1) throw new Error('CLOUD_VERSION');
      return true;
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 404 || response.status === 405) return false;
    return unavailable();
  }

  private async call(route: 'register' | 'login' | 'me' | 'profile' | 'share' | 'preview' | 'accept' | 'open' | 'logout' |
    'sessions' | 'sessions/revoke' | 'password' | 'mfa' | 'mfa/setup' | 'mfa/confirm' | 'mfa/disable' | 'mfa/reset' |
    'github' | 'github/start' | 'github/check' | 'github/cancel' | 'github/disconnect' | 'beta/preview' | 'beta/accept',
    body: object | null, credential?: string) {
    if (!this.origin || this.origin !== cloudAccountOrigin(this.origin)) return unavailable();
    let response: Response;
    try {
      response = await this.request(this.origin + '/cloud/identity/' + route, {
        method: body === null ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json',
          ...(['login', 'register', 'me', 'profile', 'share', 'preview', 'accept'].includes(route) && {
            'X-Branchloom-Team-Status': '1', 'X-Branchloom-Beta': '1',
          }),
          ...(credential ? { Authorization: 'Bearer ' + credential } : {}) },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
    } catch { return unavailable(); }
    if (response.status !== 200 || response.redirected) {
      const status = response.status;
      if (!response.redirected && status === 401 && (route === 'login' || route === 'password')) {
        const challenge = await cloudJson(response, 1024).catch(() => null);
        if (challenge?.mfaRequired === true) throw new Error('CLOUD_MFA');
      } else if (!response.redirected && credential && status === 409 &&
          (route === 'preview' || route === 'accept' || route.startsWith('github/'))) {
        const detail = await cloudJson(response, 512).catch(() => null);
        if (detail?.error === 'Access denied' && Object.keys(detail).length === 2) {
          if (route === 'preview' && detail.inviteIssue === 'full') throw new Error('CLOUD_INVITE_FULL');
          if (route === 'preview' && detail.inviteIssue === 'alreadyMember') throw new Error('CLOUD_INVITE_MEMBER');
          if (route === 'accept' && detail.inviteIssue === 'githubRequired') throw new Error('CLOUD_INVITE_GITHUB');
          if (detail.githubIssue === 'githubConnected') throw new Error('CLOUD_GITHUB_CONNECTED');
          if (detail.githubIssue === 'githubInUse') throw new Error('CLOUD_GITHUB_TAKEN');
        }
      } else await response.body?.cancel().catch(() => undefined);
      if (response.redirected) return unavailable();
      if (status === 401 && (route === 'mfa/confirm' || route === 'mfa/disable' ||
        (route === 'password' && body && 'totp' in body))) throw new Error('CLOUD_FACTOR');
      if ((route === 'mfa' || route.startsWith('github')) && status === 404) throw new Error('CLOUD_UPDATE');
      if ((route === 'password' || route.startsWith('mfa/')) && status === 422) throw new Error('CLOUD_PASSWORD');
      if (route === 'sessions/revoke' && (status === 404 || status === 409)) throw new Error('CLOUD_DEVICE');
      if ((route === 'sessions' || route === 'password') && status === 404) throw new Error('CLOUD_UPDATE');
      throw new Error(status === 401 && credential ? 'CLOUD_EXPIRED' : status === 429 ? 'CLOUD_LIMIT' :
        status === 403 ? 'CLOUD_LOCKED' : status === 409 ? 'CLOUD_CONFLICT' : status === 422 ? 'CLOUD_NAME' :
        status === 404 && (route === 'register' || route === 'login') ? 'CLOUD_UPDATE' :
        [400, 401, 404].includes(status) ? 'CLOUD_INVALID' : 'CLOUD_UNAVAILABLE');
    }
    return cloudJson(response, route.startsWith('mfa') || route.startsWith('github') || route === 'sessions' || route === 'sessions/revoke' || route === 'password' ? 16_384 : 512 * 1024);
  }

  private async securitySession(accountId: string) {
    const saved = await this.session();
    if (!saved || saved.accountId !== accountId) return conflict();
    if (Date.parse(saved.expiresAt) <= Date.now()) throw new Error('CLOUD_EXPIRED');
    return saved;
  }

  sessions(accountId: string): Promise<CloudSession[]> {
    return this.serial(async () => {
      const saved = await this.securitySession(accountId);
      const value = await this.call('sessions', null, saved.credential);
      if (!record(value) || !Array.isArray(value.sessions) || !value.sessions.length || value.sessions.length > 8)
        return unavailable();
      const seen = new Set<string>();
      const result = value.sessions.map((row: unknown): CloudSession => {
        if (!record(row) || !id(row.id) || seen.has(row.id.toLowerCase()) || typeof row.current !== 'boolean' ||
          !date(row.lastUsedAt) || !date(row.expiresAt) || (row.createdAt !== null && !date(row.createdAt)))
          return unavailable();
        seen.add(row.id.toLowerCase());
        // Only public session handles and dates cross IPC. Never forward provider response objects.
        return { id: row.id, current: row.current, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt, expiresAt: row.expiresAt };
      });
      if (result.filter(row => row.current).length !== 1) return unavailable();
      return result;
    });
  }

  revoke(input: PersonalSessionRevoke): Promise<void> {
    return this.serial(async () => {
      const saved = await this.securitySession(input?.accountId);
      if (!id(input.sessionId)) return invalid();
      const result = await this.call('sessions/revoke', { sessionId: input.sessionId }, saved.credential);
      if (result?.ok !== true) return unavailable();
    });
  }

  mfa(input: PersonalMfaAction): Promise<PersonalMfaResult> {
    return this.serial<PersonalMfaResult>(async () => {
      if (input?.action === 'reset') {
        if (await this.session()) return conflict();
        const { username: name, password, backupCode } = input;
        if (!username(name) || !validAccountPassword(password) || !validBackupCode(backupCode)) return invalid();
        const result = await this.call('mfa/reset', { username: name, password, backupCode });
        if (result?.ok !== true) return unavailable();
        return { action: 'reset' };
      }

      const saved = await this.securitySession(input?.accountId);
      if (input.action === 'status') {
        const status = await this.call('mfa', null, saved.credential);
        if (typeof status?.enabled !== 'boolean' || typeof status.setupAvailable !== 'boolean') return unavailable();
        return { action: 'status', enabled: status.enabled, setupAvailable: status.setupAvailable };
      }
      const { action, currentPassword } = input;
      if (!validAccountPassword(currentPassword)) return invalid();
      if (action === 'setup') {
        const result = await this.call('mfa/setup', { currentPassword }, saved.credential);
        if (typeof result?.secret !== 'string' || !/^[A-Z2-7]{32}$/.test(result.secret) ||
          !date(result.expiresAt) || Date.parse(result.expiresAt) <= Date.now()) return unavailable();
        return { action, secret: result.secret, expiresAt: result.expiresAt };
      }
      if ((action !== 'confirm' && action !== 'disable') || !validTotp(input.totp)) return invalid();
      const result = await this.call(action === 'confirm' ? 'mfa/confirm' : 'mfa/disable',
        { currentPassword, totp: input.totp }, saved.credential);
      if (result?.ok !== true) return unavailable();
      if (action === 'disable') return { action };
      if (!validBackupCode(result.backupCode)) return unavailable();
      return { action, backupCode: result.backupCode };
    });
  }

  /** Confirms who the person is on GitHub. Neither the app nor the service keeps an access token. */
  github(input: PersonalGithubAction): Promise<PersonalGithubResult> {
    return this.serial<PersonalGithubResult>(async () => {
      const { credential } = await this.securitySession(input?.accountId);
      const status = (value: unknown) => {
        if (!record(value) || typeof value.available !== 'boolean' || value.connection === undefined) return unavailable();
        return { available: value.available, connection: value.connection === null ? null : githubAccount(value.connection) };
      };
      switch (input.action) {
        case 'status':
          try { return { action: 'status', ...status(await this.call('github', null, credential)) }; }
          catch (e) {
            if (!(e instanceof Error && e.message === 'CLOUD_UPDATE')) throw e;
            return { action: 'status', available: false, connection: null };
          }
        case 'start': {
          const value = await this.call('github/start', {}, credential);
          if (!id(value?.attemptId) || value.verificationUri !== githubVerification || !seconds(value.interval) ||
              typeof value.userCode !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value.userCode) ||
              !date(value.expiresAt) || Date.parse(value.expiresAt) <= Date.now()) return unavailable();
          return { action: 'start', attemptId: value.attemptId, userCode: value.userCode, expiresAt: value.expiresAt, interval: value.interval };
        }
        case 'check': {
          if (!id(input.attemptId)) return invalid();
          const value = await this.call('github/check', { attemptId: input.attemptId }, credential);
          if (value?.state === 'connected') return { action: 'check', state: 'connected', connection: githubAccount(value.connection) };
          if (value?.state === 'denied' || value?.state === 'expired') return { action: 'check', state: value.state };
          if (value?.state !== 'pending' || !seconds(value.retryAfter)) return unavailable();
          return { action: 'check', state: 'pending', retryAfter: value.retryAfter };
        }
        case 'cancel':
          if (!id(input.attemptId)) return invalid();
          if ((await this.call('github/cancel', { attemptId: input.attemptId }, credential))?.ok !== true) return unavailable();
          return { action: 'cancel' };
        case 'disconnect': {
          if (!validGithubId(input.githubId)) return invalid();
          const value = status(await this.call('github/disconnect', { githubId: input.githubId }, credential));
          if (value.connection) return unavailable();
          return { action: 'disconnect', ...value };
        }
        default: return invalid();
      }
    });
  }

  password(input: PersonalPasswordChange): Promise<void> {
    return this.serial(async () => {
      const saved = await this.securitySession(input?.accountId);
      const { currentPassword, newPassword } = input;
      if (!validAccountPassword(currentPassword) || !validAccountPassword(newPassword) || currentPassword === newPassword)
        return invalid();
      const result = await this.call('password', { currentPassword, newPassword, ...factor(input.totp) }, saved.credential);
      if (result?.ok !== true) return unavailable();
    });
  }

  private async forget(s: Session) {
    this.preview = undefined;
    for (const o of s.opened) {
      const row = await this.connections.get(o.workspaceId);
      if (row && hash(row.credential) === o.hash && row.coordinatorUrl === s.origin + '/cloud')
        await this.connections.remove(row.workspaceId, row.credential);
    }
    await rm(this.file, { force: true });
  }

  account(data: AccountAction): Promise<PersonalAccount | null> {
    return this.serial(async () => {
      const s = await this.session();
      if (data?.action === 'current') {
        if (!s) return null;
        try { return directory(await this.call('me', null, s.credential), s.credential, s.accountId); }
        catch (e) {
          if (!(e instanceof Error && e.message === 'CLOUD_EXPIRED')) throw e;
          await this.forget(s);
          await this.seal(this.endedFile, { username: s.username }).catch(() => undefined);
          return null;
        }
      }
      if (data?.action === 'register' || data?.action === 'login') {
        if (s) return conflict();
        if (!username(data.username) || typeof data.password !== 'string' || !data.password.trim() ||
            [...data.password].length < 15 || [...data.password].length > 128 || /[\uD800-\uDFFF]/u.test(data.password) ||
            (data.action === 'register' && !validProfileName(data.displayName))) return invalid();
        if (!await this.storage.isAsyncEncryptionAvailable()) return unavailable();
        const value = await this.call(data.action, { username: data.username, password: data.password,
          ...(data.action === 'register' ? { displayName: data.displayName } : factor(data.totp)) });
        if (!token(value?.credential) || !date(value.expiresAt) || Date.parse(value.expiresAt) <= Date.now()) return unavailable();
        try {
          const result = directory(value, value.credential);
          if (result.account.username.toLowerCase() !== data.username.toLowerCase()) return unavailable();
          await this.persist({ credential: value.credential, expiresAt: value.expiresAt, origin: this.origin!,
            accountId: result.account.id, username: result.account.username, opened: [] });
          await rm(this.endedFile, { force: true }).catch(() => undefined);
          return result;
        } catch (e) { await this.call('logout', {}, value.credential).catch(() => undefined); throw e; }
      }
      if (!s || !data || !('accountId' in data) || data.accountId !== s.accountId) return conflict();
      const update = async (route: 'profile' | 'share' | 'accept' | 'beta/accept', input: object) =>
        directory(await this.call(route, input, s.credential), s.credential, s.accountId);
      switch (data.action) {
        case 'logout':
          return this.accounts.withSessionChange(s.opened.map(o => o.workspaceId), async () => {
            try { if ((await this.call('logout', {}, s.credential))?.ok !== true) return unavailable(); }
            catch (e) { if (!(e instanceof Error && e.message === 'CLOUD_EXPIRED')) throw e; }
            await this.forget(s);
            return null;
          });
        case 'profile':
          if (!revision(data.expectedRevision) || !validProfileName(data.displayName) || !validProfilePicture(data.picture)) return invalid();
          return update('profile', { displayName: data.displayName, picture: data.picture, expectedRevision: data.expectedRevision });
        case 'share':
          if (!revision(data.expectedRevision) || !id(data.workspaceId)) return invalid();
          return update('share', { workspaceId: data.workspaceId, expectedRevision: data.expectedRevision });
        case 'activateBeta': {
          const p = this.preview;
          if (!p?.beta || p.account !== s.accountId || p.id !== data.previewId || data.confirmed !== true ||
              Object.keys(data).length !== 4 || (!p.attempted && p.expires <= Date.now())) return invalid();
          // On transport failure the identical, account-bound operation can be retried without another claim.
          p.attempted = true;
          const result = await update('beta/accept', { code:p.code, previewToken:p.token, confirmed:true });
          if (!result.teams.some(team => team.workspaceId === p.workspaceId && team.role === 'owner' &&
              team.access?.kind === 'beta') || [p.code.slice(5),p.token].some(value => JSON.stringify(result).includes(value)))
            return unavailable();
          this.preview = undefined;
          return result;
        }
        case 'accept': {
          const p = this.preview;
          if (!p || p.beta || p.account !== s.accountId || p.id !== data.previewId || p.expires <= Date.now() ||
              !validProfileName(data.displayName) || typeof data.sharePicture !== 'boolean') return invalid();
          this.preview = undefined;
          const result = await update('accept', { inviteCode: p.code, previewToken: p.token, displayName: data.displayName,
            sharePicture: data.sharePicture });
          if (!result.teams.some(t => t.workspaceId === p.workspaceId && t.role === p.role && t.planningOnly === p.planningOnly))
            return unavailable();
          return result;
        }
        default: return invalid();
      }
    });
  }

  inspect(accountId: string, code: string): Promise<AccountInvitation> {
    return this.serial(async () => {
      this.preview = undefined;
      const s = await this.session();
      if (!s || accountId !== s.accountId || typeof code !== 'string') return invalid();
      if (betaTeamCode(code)) {
        const view = await this.call('beta/preview', { code }, s.credential);
        if (!record(view) || Object.keys(view).length !== 9 || view.kind !== 'beta' || !id(view.workspaceId) ||
            !validProfileName(view.workspaceName) || !validProfileName(view.projectName) || !token(view.previewToken) ||
            !date(view.redeemBy) || Date.parse(view.redeemBy) <= Date.now() ||
            view.days !== 30 || view.seats !== 5 || view.projectLimit !== 3) return invalid();
        const result: BetaTeamPreview = { kind:'beta', workspaceId:view.workspaceId, workspaceName:view.workspaceName,
          projectName:view.projectName, days:view.days, seats:view.seats, projectLimit:view.projectLimit,
          redeemBy:view.redeemBy, previewId:randomUUID() };
        if ([s.credential,code.slice(5),view.previewToken].some(value => JSON.stringify(result).includes(value))) return unavailable();
        this.preview = { id:result.previewId, code, token:view.previewToken, expires:Date.parse(view.redeemBy),
          account:accountId, workspaceId:view.workspaceId, role:'owner', beta:true };
        return result;
      }
      if (!cloudInvitePattern.test(code)) return invalid();
      const v = await this.call('preview', { inviteCode: code }, s.credential);
      if (!id(v?.workspaceId) || !validProfileName(v.workspaceName) || !validProfileName(v.projectName) ||
          !role(v.role) || (v.role === 'owner' && cloudShortCodePattern.test(code)) || !token(v.previewToken) ||
          !date(v.expiresAt) || Date.parse(v.expiresAt) <= Date.now()) return invalid();
      const terms = invitationTerms(v);
      if (!terms) return invalid();
      const previewId = randomUUID();
      const result = { workspaceId: v.workspaceId, workspaceName: v.workspaceName, projectName: v.projectName,
        expiresAt: v.expiresAt, role: v.role, ...terms, previewId };
      if ([s.credential, code.replace(/^BLC1\./, ''), v.previewToken].some(secret => JSON.stringify(result).includes(secret))) return unavailable();
      this.preview = { id: previewId, code, token: v.previewToken, expires: Date.parse(v.expiresAt), account: accountId,
        workspaceId: v.workspaceId, role: v.role, planningOnly: terms.planningOnly };
      return result;
    });
  }

  open(input: OpenMembership): Promise<SavedTeamConnection> {
    return this.serial(async () => {
      const s = await this.session();
      if (!s || input?.accountId !== s.accountId || !id(input.workspaceId) || !id(input.expectedMemberId)) return conflict();
      const workspaceId = input.workspaceId;
      return this.accounts.withSessionChange([workspaceId], async () => {
        const old = await this.connections.get(workspaceId);
        const coordinatorUrl = s.origin + '/cloud';
        // A re-invitation issues a fresh member id. Only replace a grant bound to this exact account session.
        if (old && (old.coordinatorUrl !== coordinatorUrl || !old.personal ||
            !s.opened.some(o => o.workspaceId === workspaceId && o.hash === hash(old.credential)))) return conflict();
        const v = await this.call('open', { workspaceId }, s.credential);
        const m = v?.member;
        if (m?.workspaceId !== workspaceId || m.id !== input.expectedMemberId || !validProfileName(m.displayName) ||
            !role(m.role) || m.revokedAt !== null || !id(v.accountId) || !token(v.credential) || v.credential === s.credential ||
            !date(v.expiresAt) || Date.parse(v.expiresAt) <= Date.now() ||
            m.displayName.includes(v.credential) || m.displayName.includes(s.credential)) return unavailable();
        // Remember session ownership before saving the connection so a crash cannot leave it behind after logout.
        const entry = { workspaceId, hash: hash(v.credential) };
        const rest = s.opened.filter(o => o.workspaceId !== workspaceId);
        const previous = old && hash(old.credential) !== entry.hash ? [{ workspaceId, hash: hash(old.credential) }] : [];
        await this.persist({ ...s, opened: [...rest, ...previous, entry] });
        return this.connections.save({ workspaceId, coordinatorUrl, memberId: m.id,
          displayName: m.displayName, credential: v.credential, role: m.role, personal: true }, old?.credential ?? null);
      });
    });
  }
}
