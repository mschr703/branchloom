import { createHash, randomUUID } from 'node:crypto';
import type { LocalCalendarEvent, LocalCalendarRequest, LocalCalendarSnapshot } from '../shared/local-calendar';
import { canonicalInstant } from '../shared/team-reminder-rules';
import { localProject } from './worktree-basis';
import type { StudioStore } from './store';

const uuid = (value: unknown) => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const invalid = 'Invalid local appointment.';
const changed = 'Local appointment changed.';
const clean = (value: string, limit: number) => typeof value === 'string' && value.length <= limit &&
  !/[\x00-\x1f\x7f]/.test(value);

function install(store: StudioStore) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS local_calendar_events (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, time_zone TEXT NOT NULL,
    location TEXT NOT NULL, agenda TEXT NOT NULL, card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS local_calendar_project ON local_calendar_events(project_id, starts_at, id);
  CREATE TABLE IF NOT EXISTS local_calendar_commands (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    mutation_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL
  );`);
}

function snapshot(store: StudioStore, projectId: string): LocalCalendarSnapshot {
  const events = store.db.prepare(`SELECT id, project_id AS projectId, title, starts_at AS startsAt, ends_at AS endsAt,
    time_zone AS timeZone, location, agenda, card_id AS cardId, revision FROM local_calendar_events
    WHERE project_id=? ORDER BY starts_at, id`).all(projectId) as LocalCalendarEvent[];
  return { projectId, events };
}

function details(input: Extract<LocalCalendarRequest, { action: 'save' }>) {
  if (!clean(input.title, 160) || !input.title.trim() || !clean(input.location, 500) ||
    !clean(input.timeZone, 80) || typeof input.agenda !== 'string' || input.agenda.length > 4_000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input.agenda) || input.cardId !== null && !uuid(input.cardId) ||
    !canonicalInstant(input.startsAt) || !canonicalInstant(input.endsAt) || input.endsAt <= input.startsAt ||
    Date.parse(input.endsAt) - Date.parse(input.startsAt) > 86_400_000) throw Error(invalid);
  let zone: string;
  try { zone = new Intl.DateTimeFormat('en', { timeZone: input.timeZone }).resolvedOptions().timeZone; }
  catch { throw Error(invalid); }
  return [input.title.trim(), input.startsAt, input.endsAt, zone, input.location.trim(), input.agenda.trim(), input.cardId];
}

/** Private appointments have no coordinator identity, sharing path, participant list or Google projection. */
export function localCalendar(store: StudioStore, input: LocalCalendarRequest): LocalCalendarSnapshot {
  if (!input || !uuid(input.projectId) || !['read', 'save', 'cancel'].includes(input.action) ||
    'workspaceId' in input || 'expectedMemberId' in input || 'participantIds' in input || 'managerLeadMinutes' in input)
    throw Error(invalid);
  const { projectId } = input;
  // Check ownership locally. Looking up the hosted workspace would start a stopped coordinator.
  if (!localProject(store, projectId) || !store.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId))
    throw Error('Local calendar unavailable.');
  install(store);
  if (input.action === 'read') return snapshot(store, projectId);
  const { action, eventId, mutationId, expectedRevision } = input;
  if (!uuid(mutationId) || !Number.isSafeInteger(expectedRevision) ||
    (eventId === null ? action !== 'save' || expectedRevision !== 0 : !uuid(eventId) || expectedRevision < 1))
    throw Error(invalid);
  const values = input.action === 'save' ? details(input) : [];
  const hash = createHash('sha256').update(JSON.stringify([projectId, action, eventId, expectedRevision, values])).digest('hex');
  return store.db.transaction((): LocalCalendarSnapshot => {
    if (!localProject(store, projectId)) throw Error('Local calendar unavailable.');
    const prior = store.db.prepare('SELECT payload_hash FROM local_calendar_commands WHERE mutation_id=?').pluck().get(mutationId);
    if (prior) {
      if (hash !== prior) throw Error(changed);
      return { ...snapshot(store, projectId), repeated: true };
    }
    if (input.action === 'save' && input.cardId !== null &&
      !store.db.prepare(`SELECT 1 FROM cards WHERE id=? AND project_id=? AND (archived_at IS NULL OR
        EXISTS (SELECT 1 FROM local_calendar_events WHERE id=? AND project_id=? AND card_id=cards.id))`)
        .get(input.cardId, projectId, eventId, projectId)) throw Error('Local appointment card unavailable.');
    if (eventId === null) {
      if (store.db.prepare('SELECT 1 FROM local_calendar_events WHERE project_id=? LIMIT 1 OFFSET 499').get(projectId))
        throw Error('Local calendar full.');
      store.db.prepare(`INSERT INTO local_calendar_events
        (id, project_id, title, starts_at, ends_at, time_zone, location, agenda, card_id, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`).run(randomUUID(), projectId, ...values);
    } else {
      const operation = input.action === 'cancel' ? 'DELETE FROM local_calendar_events' :
        `UPDATE local_calendar_events SET title=?, starts_at=?, ends_at=?, time_zone=?, location=?, agenda=?,
        card_id=?, revision=revision+1`;
      if (!store.db.prepare(operation + ' WHERE project_id=? AND id=? AND revision=?')
        .run(...values, projectId, eventId, expectedRevision).changes) throw Error(changed);
    }
    store.db.prepare('INSERT INTO local_calendar_commands (project_id, mutation_id, payload_hash) VALUES (?, ?, ?)')
      .run(projectId, mutationId, hash);
    return snapshot(store, projectId);
  }).immediate();
}
