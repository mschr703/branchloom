import type Database from 'better-sqlite3';
import { FIXABLE_KINDS } from '../shared/team-card-agent';
import { PROVIDERS_UNSUPPORTED, type ProviderKind, type ProviderScope, type ProviderSharing, type ProviderUsage, type UsageSharing } from '../shared/team-providers';
import type { AgentDetection } from '../shared/types';
import type { TeamRemoteClient } from './team-remote-client';

const MINUTE = 60_000;
/** Well below the time after which the team server forgets a silent device. */
const REPEAT = 12 * 60 * MINUTE;
const HIDDEN_RETRY = 10 * MINUTE;
const UNSUPPORTED_RETRY = 60 * MINUTE;

/** A profile counts when it is enabled and its program was found. Nothing is started, so a login stays unknown. */
export function setUpProviders(found: AgentDetection[]): ProviderKind[] {
  return FIXABLE_KINDS.filter(kind => found.some(item => item.profileId && item.kind === kind && item.status === 'found'));
}

interface Device { id: () => string; kinds: () => ProviderKind[]; usage: () => Promise<ProviderUsage | null> }
interface TeamState { memberId: string; next: number; sent: string | null; sentAt: number }

/** Tells the team which providers this device has set up. It works while a team project is open and never holds anything up. */
export class TeamProviderReporter {
  private readonly teams = new Map<string, TeamState>();
  private readonly running = new Map<string, Promise<void>>();

  constructor(private readonly remote: Pick<TeamRemoteClient, 'checkoutSession' | 'memberProviders'>,
    private readonly device: Device, private readonly db: Database.Database, private readonly now = Date.now) {
    // The consent never leaves this device. No server can claim one and get a value.
    db.exec(`CREATE TABLE IF NOT EXISTS team_usage_consents (
      workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, PRIMARY KEY (workspace_id, member_id)
    )`);
  }

  async visit(workspaceId: string, projectId: string): Promise<void> {
    const waiting = this.teams.get(workspaceId);
    if (this.running.has(workspaceId) || waiting && this.now() < waiting.next) return;
    const work = (async () => {
      const { memberId } = await this.remote.checkoutSession(workspaceId);
      await this.report({ workspaceId, projectId, expectedMemberId: memberId });
    // Offline, signed out or an older server. The next visit asks again.
    })().catch(() => undefined).finally(() => this.running.delete(workspaceId));
    this.running.set(workspaceId, work);
    await work;
  }

  private async report(scope: ProviderScope): Promise<void> {
    const { workspaceId, expectedMemberId: memberId } = scope;
    const known = this.teams.get(workspaceId);
    const state = known?.memberId === memberId ? known : { memberId, next: 0, sent: null, sentAt: 0 };
    this.teams.set(workspaceId, state);
    state.next = this.now() + MINUTE;
    const kinds = this.device.kinds();
    const usage = this.consent(scope) ? await this.measured(kinds) : null;
    const report = { kinds, ...(usage && { usage: { kind: 'codex' as const, ...usage } }) };
    const content = JSON.stringify(report);
    if (state.sent === content && this.now() - state.sentAt < REPEAT) return;
    state.sent = null;
    try {
      // Ask first. What a member hides is not even sent.
      const shown = (await this.remote.memberProviders(scope)).shown &&
        (await this.remote.memberProviders(scope, { deviceId: this.device.id(), ...report })).shown;
      if (shown) { state.sent = content; state.sentAt = this.now(); }
      else { this.setConsent(scope, false); state.next = this.now() + HIDDEN_RETRY; }
    } catch (error) {
      if (error instanceof Error && error.message === PROVIDERS_UNSUPPORTED) state.next = this.now() + UNSUPPORTED_RETRY;
      throw error;
    }
  }

  /** The decision of the member. The new report follows at once, but only the decision has to succeed. */
  async choose(scope: ProviderScope, shown: boolean): Promise<ProviderSharing> {
    const result = await this.remote.memberProviders(scope, { shown });
    if (!result.shown) this.setConsent(scope, false);
    await this.again(scope).catch(() => undefined);
    return result;
  }

  /** Whether this device shares the rest, and what the team would see right now. */
  async usage(scope: ProviderScope): Promise<UsageSharing> {
    return { on: this.consent(scope), now: await this.measured() };
  }

  /** Ending it counts here at once. The team server deletes the last value with the next report, or when its window ends. */
  async shareUsage(scope: ProviderScope, on: boolean): Promise<UsageSharing> {
    this.setConsent(scope, on);
    try { await this.again(scope); }
    catch (error) {
      this.setConsent(scope, false);
      throw error;
    }
    return this.usage(scope);
  }

  /** Only Codex leaves a value that can be proven. A device without it has nothing to share. */
  private async measured(kinds = this.device.kinds()): Promise<ProviderUsage | null> {
    return kinds.includes('codex') ? this.device.usage().catch(() => null) : null;
  }

  private async again(scope: ProviderScope): Promise<void> {
    await this.running.get(scope.workspaceId);
    this.teams.delete(scope.workspaceId);
    await this.report(scope);
  }

  private consent({ workspaceId, expectedMemberId }: ProviderScope): boolean {
    return !!this.db.prepare('SELECT 1 FROM team_usage_consents WHERE workspace_id = ? AND member_id = ?').get(workspaceId, expectedMemberId);
  }

  private setConsent({ workspaceId, expectedMemberId }: ProviderScope, on: boolean): void {
    this.db.prepare(on ? 'INSERT OR IGNORE INTO team_usage_consents (workspace_id, member_id) VALUES (?, ?)'
      : 'DELETE FROM team_usage_consents WHERE workspace_id = ? AND member_id = ?').run(workspaceId, expectedMemberId);
  }
}
