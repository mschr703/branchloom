import type { TeamConnectionStore } from './team-connection-store';
import type { PendingTeamMemberReport, TeamMemberReportOutboxStore } from './team-member-report-outbox';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRun } from './team-workspace';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ATTEMPTS_PER_REPLAY = 10;

export interface TeamMemberReportRecoveryResult {
  attempted: number;
  confirmed: number;
  retained: number;
}

function confirmsExactReport(run: TeamMemberRun, report: PendingTeamMemberReport): boolean {
  return run.id === report.runId && run.workspaceId === report.workspaceId &&
    run.projectId === report.projectId && run.cardId === report.cardId &&
    run.actorId === report.actorId && run.deviceId === report.deviceId &&
    run.state === report.state && run.exitCode === report.exitCode &&
    run.changedPaths.length === report.changedPaths.length &&
    run.changedPaths.every((path, index) => path === report.changedPaths[index]);
}

/**
 * Replays only saved terminal reports for the current connection and device.
 * This path has no reservation, claim, worktree or CLI-launch capability.
 */
export async function recoverTeamMemberReports(input: {
  workspaceId: string;
  projectId: string;
  deviceId: string;
  connections: Pick<TeamConnectionStore, 'get'>;
  outbox: Pick<TeamMemberReportOutboxStore, 'list' | 'acknowledge'>;
  remote: Pick<TeamRemoteClient, 'reportMemberRun'>;
}): Promise<TeamMemberReportRecoveryResult> {
  if (![input.workspaceId, input.projectId, input.deviceId].every((id) => UUID.test(id)))
    throw new Error('Invalid member report recovery target.');
  const reports = (await input.outbox.list()).filter((item) => item.workspaceId === input.workspaceId &&
    item.projectId === input.projectId);
  const connection = await input.connections.get(input.workspaceId);
  if (!connection || connection.workspaceId !== input.workspaceId || !UUID.test(connection.memberId))
    return { attempted: 0, confirmed: 0, retained: reports.length };
  let attempted = 0;
  let confirmed = 0;
  for (const report of reports) {
    if (report.actorId !== connection.memberId || report.deviceId !== input.deviceId) continue;
    if (attempted >= MAX_ATTEMPTS_PER_REPLAY) break;
    attempted++;
    try {
      const run = await input.remote.reportMemberRun({ workspaceId: report.workspaceId,
        projectId: report.projectId, runId: report.runId, deviceId: report.deviceId,
        expectedMemberId: report.actorId, state: report.state, exitCode: report.exitCode, changedPaths: report.changedPaths,
        ...(report.managerProof ? { managerProof: report.managerProof } : {}), ...(report.handoff && { handoff: report.handoff }), ...(report.stopped && { stopped: report.stopped }) });
      if (!confirmsExactReport(run, report)) continue;
      await input.outbox.acknowledge(report);
      confirmed++;
    } catch {
      // Offline, revoked or conflicting reports remain available for an explicit review.
    }
  }
  return { attempted, confirmed, retained: reports.length - confirmed };
}
