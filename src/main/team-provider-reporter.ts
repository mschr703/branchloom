import { FIXABLE_KINDS } from '../shared/team-card-agent';
import { PROVIDERS_UNSUPPORTED, type ProviderKind, type ProviderScope, type ProviderSharing } from '../shared/team-providers';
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

interface TeamState { memberId: string; next: number; sent: string | null; sentAt: number }

/** Tells the team which providers this device has set up. It works while a team project is open and never holds anything up. */
export class TeamProviderReporter {
  private readonly teams = new Map<string, TeamState>();
  private readonly busy = new Set<string>();

  constructor(private readonly remote: Pick<TeamRemoteClient, 'checkoutSession' | 'memberProviders'>,
    private readonly device: { id: () => string; kinds: () => ProviderKind[] }, private readonly now = Date.now) {}

  async visit(workspaceId: string, projectId: string): Promise<void> {
    const waiting = this.teams.get(workspaceId);
    if (this.busy.has(workspaceId) || waiting && this.now() < waiting.next) return;
    this.busy.add(workspaceId);
    try {
      const { memberId } = await this.remote.checkoutSession(workspaceId);
      const state = waiting?.memberId === memberId ? waiting : { memberId, next: 0, sent: null, sentAt: 0 };
      this.teams.set(workspaceId, state);
      state.next = this.now() + MINUTE;
      const kinds = this.device.kinds();
      if (state.sent === kinds.join() && this.now() - state.sentAt < REPEAT) return;
      const scope = { workspaceId, projectId, expectedMemberId: memberId };
      try {
        // Ask first. What a member hides is not even sent.
        const { shown } = await this.remote.memberProviders(scope);
        if (shown && (await this.remote.memberProviders(scope, { deviceId: this.device.id(), kinds })).shown) {
          state.sent = kinds.join(); state.sentAt = this.now();
        } else { state.sent = null; state.next = this.now() + HIDDEN_RETRY; }
      } catch (error) {
        if (error instanceof Error && error.message === PROVIDERS_UNSUPPORTED) state.next = this.now() + UNSUPPORTED_RETRY;
      }
    } catch { /* The team is no longer connected on this device. */ }
    finally { this.busy.delete(workspaceId); }
  }

  /** The decision of the member. The new report follows at once, but only the decision has to succeed. */
  async choose(scope: ProviderScope, shown: boolean): Promise<ProviderSharing> {
    const result = await this.remote.memberProviders(scope, { shown });
    this.teams.delete(scope.workspaceId);
    await this.visit(scope.workspaceId, scope.projectId);
    return result;
  }
}
