import { createHash, randomUUID } from 'node:crypto';
import type { StudioStore } from './store';
import { validReminderLead } from '../shared/team-reminder-rules';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { MAX_EVENT_MS, MAX_EVENT_PEOPLE, type TeamCalendarEvent, type TeamCalendarMutationInput,
  type TeamCalendarMutationResult, type TeamCalendarSnapshot } from '../shared/team-calendar';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type EventRow = { id: string; project_id: string; kind: TeamCalendarEvent['kind']; title: string;
  starts_at: string; ends_at: string; time_zone: string; agenda: string;
  participant_ids_json: string; card_id: string | null; revision: number; manager_lead_minutes: number | null;
  cancelled_at: string | null; created_by: string; created_at: string; updated_at: string };

function event(row: EventRow, activeParticipants?: ReadonlyMap<string, string>): TeamCalendarEvent {
  const ids = JSON.parse(row.participant_ids_json) as string[];
  return { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title,
    startsAt: row.starts_at, endsAt: row.ends_at, timeZone: row.time_zone, agenda: row.agenda,
    participantIds: activeParticipants ? ids.filter((id) => activeParticipants.has(id)) : ids,
    ...(validReminderLead(row.manager_lead_minutes) && { managerLeadMinutes: row.manager_lead_minutes }),
    cardId: row.card_id, revision: row.revision, cancelledAt: row.cancelled_at,
    createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at };
}

/** Coordinator-owned records. The project roster is checked again on every read. */
export function listTeamCalendarEvents(store: StudioStore, input: { credential: string; projectId: string }): TeamCalendarSnapshot {
  requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
  return hostedCalendar(store.db, input.projectId).calendar;
}

/** Checks no access. Only for whoever has done so, or for the person whose device keeps this team. */
export function hostedCalendar(db: StudioStore['db'], projectId: string): { calendar: TeamCalendarSnapshot; /** Who may read this project. */ names: Map<string, string> } {
  const rows = db.prepare(`SELECT * FROM team_calendar_events WHERE project_id = ?
    ORDER BY starts_at, id LIMIT 501`).all(projectId) as EventRow[];
  const memberRows = db.prepare(`SELECT member.id, member.display_name AS name FROM team_members member
    JOIN team_projects linked ON linked.workspace_id = member.workspace_id
    WHERE linked.project_id = ? AND member.revoked_at IS NULL`).all(projectId) as Array<{ id: string; name: string }>;
  const names = new Map(memberRows.filter((member) =>
    teamMemberHasProjectCapability(db, member.id, projectId, 'read')).map((member) => [member.id, member.name]));
  return { names, calendar: { projectId, observedAt: new Date().toISOString(), supportsManagerLead: true,
    events: rows.slice(0, 500).map((row) => event(row, names)), truncated: rows.length > 500 } };
}

function validated(input: TeamCalendarMutationInput): Omit<TeamCalendarMutationInput, 'mutationId' | 'expectedRevision' | 'eventId'> {
  if (!input || typeof input !== 'object' ||
    (input.eventId !== null && (typeof input.eventId !== 'string' || !UUID.test(input.eventId))) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    (input.eventId === null ? input.expectedRevision !== 0 : input.expectedRevision < 1) ||
    typeof input.mutationId !== 'string' || !UUID.test(input.mutationId) ||
    !['meeting', 'review'].includes(input.kind) ||
    (input.managerLeadMinutes != null && !validReminderLead(input.managerLeadMinutes)) ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 160 ||
    /[\x00-\x1f\x7f]/.test(input.title) ||
    typeof input.agenda !== 'string' || input.agenda.length > 4_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input.agenda) ||
    typeof input.timeZone !== 'string' || input.timeZone.length > 80 ||
    typeof input.startsAt !== 'string' || typeof input.endsAt !== 'string' ||
    !Array.isArray(input.participantIds) || input.participantIds.length > MAX_EVENT_PEOPLE ||
    (input.managerLeadMinutes != null && !input.participantIds.length) ||
    input.participantIds.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
    new Set(input.participantIds).size !== input.participantIds.length ||
    (input.cardId !== null && (typeof input.cardId !== 'string' || !UUID.test(input.cardId))) ||
    typeof input.cancelled !== 'boolean') throw new Error('Invalid team calendar event.');
  let timeZone: string;
  try { timeZone = new Intl.DateTimeFormat('en', { timeZone: input.timeZone }).resolvedOptions().timeZone; }
  catch { throw new Error('Invalid team calendar event.'); }
  const start = new Date(input.startsAt);
  const end = new Date(input.endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
    start.toISOString() !== input.startsAt || end.toISOString() !== input.endsAt ||
    end.getTime() <= start.getTime() || end.getTime() - start.getTime() > MAX_EVENT_MS ||
    (input.eventId === null && input.cancelled)) throw new Error('Invalid team calendar event.');
  return { kind: input.kind, title: input.title.trim(), startsAt: input.startsAt,
    endsAt: input.endsAt, timeZone, agenda: input.agenda.trim(),
    participantIds: [...input.participantIds].sort(), cardId: input.cardId, cancelled: input.cancelled,
    ...(input.managerLeadMinutes !== undefined && { managerLeadMinutes: input.managerLeadMinutes }) };
}

/** A mutation ID survives ambiguous network replies; a stale revision never overwrites another member. */
export function saveTeamCalendarEvent(store: StudioStore, input: { credential: string; projectId: string } &
  TeamCalendarMutationInput): TeamCalendarMutationResult {
  const data = validated(input);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'manage_task');
    if (actor.role !== 'owner' && actor.role !== 'admin')
      throw new Error('Team member is not permitted to change team calendar events.');
    const hash = createHash('sha256').update(JSON.stringify({ projectId: input.projectId,
      eventId: input.eventId, expectedRevision: input.expectedRevision, ...data })).digest('hex');
    const prior = store.db.prepare(`SELECT actor_id, payload_hash, result_json FROM team_calendar_commands
      WHERE workspace_id = ? AND mutation_id = ?`).get(actor.workspaceId, input.mutationId) as
      { actor_id: string; payload_hash: string; result_json: string } | undefined;
    if (prior) {
      if (prior.actor_id !== actor.id || prior.payload_hash !== hash)
        throw new Error('Team calendar mutation already used for another command.');
      return { event: JSON.parse(prior.result_json) as TeamCalendarEvent, repeated: true };
    }
    const old = input.eventId ? store.db.prepare('SELECT * FROM team_calendar_events WHERE id = ? AND project_id = ?')
      .get(input.eventId, input.projectId) as EventRow | undefined : undefined;
    if (input.eventId && !old) throw new Error('Team calendar event is unavailable.');
    if (old && (old.revision !== input.expectedRevision || old.cancelled_at))
      throw new Error('Team calendar event changed. Reload before saving.');
    if (!old && (store.db.prepare('SELECT COUNT(*) AS count FROM team_calendar_events WHERE project_id = ?')
      .get(input.projectId) as { count: number }).count >= 500) throw new Error('Team calendar is full.');
    if (data.cardId) {
      const linkedCard = store.db.prepare('SELECT archived_at FROM cards WHERE id = ? AND project_id = ?')
        .get(data.cardId, input.projectId) as { archived_at: string | null } | undefined;
      // An already linked card may be archived later; an edit must not erase that provenance.
      if (!linkedCard || (linkedCard.archived_at && data.cardId !== old?.card_id))
        throw new Error('Invalid team calendar card.');
    }
    const invited = old ? JSON.parse(old.participant_ids_json) as string[] : [];
    const participantIds = data.participantIds.filter((id) => {
      if (teamMemberHasProjectCapability(store.db, id, input.projectId, 'read')) return true;
      // An invited person can leave while this form is open. Like in every read, they are left out then.
      if (invited.includes(id)) return false;
      throw new Error('Invalid team calendar participant.');
    });
    const now = new Date().toISOString();
    const id = old?.id ?? randomUUID();
    const revision = (old?.revision ?? 0) + 1;
    const cancelledAt = data.cancelled ? now : null;
    if (old) store.db.prepare(`UPDATE team_calendar_events SET kind = ?, title = ?, starts_at = ?, ends_at = ?,
      time_zone = ?, agenda = ?, participant_ids_json = ?, card_id = ?, revision = ?, cancelled_at = ?,
      updated_at = ? WHERE id = ?`).run(data.kind, data.title, data.startsAt, data.endsAt, data.timeZone,
      data.agenda, JSON.stringify(participantIds), data.cardId, revision, cancelledAt, now, id);
    else store.db.prepare(`INSERT INTO team_calendar_events (id, workspace_id, project_id, kind, title,
      starts_at, ends_at, time_zone, agenda, participant_ids_json, card_id, revision, cancelled_at,
      created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
      .run(id, actor.workspaceId, input.projectId, data.kind, data.title, data.startsAt, data.endsAt,
        data.timeZone, data.agenda, JSON.stringify(participantIds), data.cardId, revision, actor.id, now, now);
    if (data.managerLeadMinutes !== undefined) store.db.prepare('UPDATE team_calendar_events SET manager_lead_minutes=? WHERE id=?')
      .run(data.managerLeadMinutes, id);
    const saved = event(store.db.prepare('SELECT * FROM team_calendar_events WHERE id = ?').get(id) as EventRow);
    store.db.prepare(`INSERT INTO team_calendar_commands (workspace_id, mutation_id, actor_id, payload_hash,
      result_json) VALUES (?, ?, ?, ?, ?)`).run(actor.workspaceId, input.mutationId, actor.id, hash, JSON.stringify(saved));
    return { event: saved, repeated: false };
  })();
}
