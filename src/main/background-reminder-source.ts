import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import type { ReminderAccount, ReminderRead } from './background-reminders';
import { listTeamCalendarEvents } from './team-calendar';
import { teamCoordinatorTransport, type TeamConnectionStore } from './team-connection-store';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import { authenticateTeamMember } from './team-workspace';

const MAX_PROJECTS = 60;

// These are answers about access. Every other failure proves nothing about the events.
const denied = (error: unknown) => error instanceof TeamRemoteAccessDeniedError ||
  /^Team (?:access was revoked|credential is unavailable|member is not permitted)/.test(error instanceof Error ? error.message : '');

/**
 * Reads the calendars this account may see right now. A team hosted on this device is read from its own
 * database: its coordinator closes together with Branchloom, and nobody else can change it meanwhile.
 */
export function reminderReader(connections: Pick<TeamConnectionStore, 'get'>,
  remote: Pick<TeamRemoteClient, 'workspace' | 'calendarEvents'>, database: () => Database.Database | null) {
  return async (account: ReminderAccount): Promise<ReminderRead> => {
    const { workspaceId, memberId } = account;
    const connection = await connections.get(workspaceId);
    if (!connection || connection.memberId !== memberId) return { state: 'denied' };
    if (teamCoordinatorTransport(connection.coordinatorUrl) === 'loopback') {
      const db = database();
      if (db?.prepare('SELECT 1 FROM team_workspaces WHERE id = ?').get(workspaceId))
        return hosted(db, account, connection.credential);
    }
    try {
      const workspace = await remote.workspace(workspaceId);
      if (workspace.member.id !== memberId) return { state: 'denied' };
      const projects = workspace.projects.filter((project) => !project.archived).slice(0, MAX_PROJECTS);
      const read: Extract<ReminderRead, { state: 'confirmed' }>['projects'] = [];
      // One after the other: a regular check must not look like a burst to the coordinator.
      for (const { id: projectId } of projects) {
        read.push({ projectId, events: await remote.calendarEvents({ workspaceId, projectId, expectedMemberId: memberId })
          .then((snapshot) => snapshot.events, (error: unknown) => denied(error) ? 'denied' as const : 'offline' as const) });
      }
      return { state: 'confirmed', projects: read };
    } catch (error) { return { state: denied(error) ? 'denied' : 'offline' }; }
  };
}

function hosted(db: Database.Database, { workspaceId, memberId }: ReminderAccount, credential: string): ReminderRead {
  try {
    if (authenticateTeamMember(db, credential).id !== memberId) return { state: 'denied' };
    const projects = db.prepare('SELECT project_id AS projectId FROM team_projects WHERE workspace_id = ? ORDER BY project_id LIMIT ?')
      .all(workspaceId, MAX_PROJECTS) as Array<{ projectId: string }>;
    return { state: 'confirmed', projects: projects.map(({ projectId }) => {
      // The calendar needs only the database. Opening the desktop store would migrate it and recover sessions.
      try { return { projectId, events: listTeamCalendarEvents({ db } as StudioStore, { credential, projectId }).events }; }
      catch (error) { return { projectId, events: denied(error) ? 'denied' as const : 'offline' as const }; }
    }) };
  } catch (error) { return { state: denied(error) ? 'denied' : 'offline' }; }
}
