import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { calendarPrompt, managerCalendar } from '../../src/main/manager-calendar';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import { saveTeamCalendarEvent } from '../../src/main/team-calendar';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { TeamCalendarEvent, TeamCalendarMutationInput } from '../../src/shared/team-calendar';
import { teamManagerFixture } from './team-manager-fixture';

const now = new Date(2026, 11, 29, 9, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const event = (title: string, more: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({ id: title, projectId: 'p', kind: 'meeting', title, startsAt: at(30, 14), endsAt: at(30, 14, 30), timeZone: 'UTC', agenda: '',
  participantIds: ['mara'], managerLeadMinutes: 15, cardId: null, revision: 1, cancelledAt: null, createdBy: 'mara', createdAt: at(1, 8), updatedAt: at(1, 8), ...more });
const calendar = (events: TeamCalendarEvent[]) => ({ projectId: 'p', supportsManagerLead: true as const, observedAt: now.toISOString(), truncated: false, events });
const told = (events: TeamCalendarEvent[], me?: string) => calendarPrompt(managerCalendar(calendar(events), now), { names: new Map([['mara', 'Mara'], ['ben', 'Ben']]), numbers: new Map([['card-1', 'C1']]), me, now }).join('\n');
const rows = (prompt: string) => (JSON.parse(/^Appointments: (.*)$/mu.exec(prompt)?.[1] ?? '{}') as { coming?: unknown[]; notListed?: number });

it('knows only the appointments it was brought into, running or still to come, the next one first', () => {
  const prompt = told([event('Later', { startsAt: at(31, 23), endsAt: at(32, 1), managerLeadMinutes: 0 }),
    event('Running', { startsAt: at(29, 8, 45), endsAt: at(29, 9, 15), agenda: 'Check the prices', cardId: 'card-1', participantIds: ['mara', 'ben', 'gone'] }),
    event('Without the manager', { managerLeadMinutes: undefined }), event('Cancelled', { cancelledAt: at(28, 8) }), event('Over', { startsAt: at(28, 9), endsAt: at(28, 10) }), event('Nobody left', { participantIds: [] })]);
  expect(rows(prompt)).toEqual({ coming: [
    { kind: 'meeting', title: 'Running', from: 'Tuesday 2026-12-29 08:45', until: '09:15', running: true, people: ['Mara', 'Ben'], remindsMinutesBefore: 15, agenda: 'Check the prices', card: 'C1' },
    { kind: 'meeting', title: 'Later', from: 'Thursday 2026-12-31 23:00', until: 'Friday 2027-01-01 01:00', people: ['Mara'], remindsMinutesBefore: 0 }] });
  expect(prompt).toContain('it is 09:00 now');
  expect(prompt).toContain('Cite "calendar"');
  expect(prompt).not.toMatch(/Without the manager|Cancelled|Over|Nobody left|You are talking/u);
  expect(told([event('Later')], 'mara')).toContain('You are talking with "Mara"');
  // Somebody who is not in any of them stays unnamed.
  expect(told([event('Later')], 'ben')).not.toContain('Ben');
});

it('names the next ones and how many more there are', () => {
  const { coming, notListed } = rows(told(Array.from({ length: 10 }, (_, index) => event(`Meeting ${index}`, { startsAt: at(30, 8 + index), endsAt: at(30, 9 + index) }))));
  expect(coming).toHaveLength(8);
  expect(notListed).toBe(2);
});

it('keeps an access key in an appointment on this device', () => {
  const key = 'ghp_' + 'a1B2'.repeat(9), prompt = told([event(`Key ${key}`, { agenda: `Use ${key}` })]);
  expect(prompt).not.toContain(key);
  expect(rows(prompt).coming).toEqual([{ kind: 'meeting', title: '', from: 'Wednesday 2026-12-30 14:00', until: '14:30', people: ['Mara'], remindsMinutesBefore: 15, note: 'withheld' }]);
});

it('says that there can be others, and stays silent where the calendar cannot tell', () => {
  const none = told([event('Without the manager', { managerLeadMinutes: undefined })]);
  expect(none).toMatch(/^You are in no coming appointment/u);
  expect(none).toContain('Cite "calendar"');
  expect(none).not.toContain('Without the manager');
  // An older team server cannot say whether the manager is in it, and a list that was cut short may lack the next ones.
  expect(managerCalendar({ ...calendar([event('Old')]), supportsManagerLead: undefined }, now)).toBeUndefined();
  expect(managerCalendar({ ...calendar([event('Cut')]), truncated: true }, now)).toBeUndefined();
  expect(calendarPrompt(undefined, { names: new Map(), numbers: new Map() })).toEqual([]);
});

const hour = 3_600_000;
const meeting = (participantIds: string[], more: Partial<TeamCalendarMutationInput> = {}): TeamCalendarMutationInput => ({ eventId: null, expectedRevision: 0, mutationId: randomUUID(), kind: 'meeting', title: 'Talk about the machine',
  startsAt: new Date(Date.now() + 24 * hour).toISOString(), endsAt: new Date(Date.now() + 25 * hour).toISOString(), timeZone: 'Europe/Berlin', agenda: 'What does a can cost?', participantIds, managerLeadMinutes: 15, cardId: null, cancelled: false, ...more });

it('tells a team on this device about them and looks again when one moves meanwhile', async () => {
  const f = await teamManagerFixture(), own = { credential: f.owner.credential, projectId: f.projectId };
  const { event: saved } = saveTeamCalendarEvent(f.store, { ...own, ...meeting([f.owner.owner.id], { cardId: f.card.id }) });
  saveTeamCalendarEvent(f.store, { ...own, ...meeting([f.owner.owner.id], { title: 'Lunch without the manager', managerLeadMinutes: null }) });
  const cite = { answer: 'Morgen sprechen wir über den Automaten.', citedCards: [{ id: 'calendar', quote: '' }] };
  const reply = await f.ask('Was steht im Projekt an?', [cite]);
  expect(reply).toMatchObject({ body: cite.answer, basis: 'project', citedCards: [] });
  expect(reply).not.toHaveProperty('unproven');
  expect(rows(f.prompts[0]!).coming).toMatchObject([{ title: 'Talk about the machine', people: [f.owner.owner.displayName], agenda: 'What does a can cost?', card: 'C1' }]);
  expect(f.prompts[0]).not.toContain('Lunch without the manager');
  const moved = { startsAt: new Date(Date.now() + 48 * hour).toISOString(), endsAt: new Date(Date.now() + 49 * hour).toISOString() };
  await f.ask('Und wann genau?', [() => { saveTeamCalendarEvent(f.store, { ...own, ...meeting(saved.participantIds, { ...moved, eventId: saved.id, expectedRevision: 1 }) }); return cite; }, cite]);
  expect(f.prompts).toHaveLength(3);
  expect(rows(f.prompts[2]!).coming).not.toEqual(rows(f.prompts[1]!).coming);
});

it('knows them in the private chat of the owner, but not in a project without a team', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-calendar-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  store.saveWorkflowAgentSettings({ agentId: store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }).id, model: null, effort: null });
  const project = store.createProject({ name: 'Synthetic kiosk', path: root }), prompts: string[] = [];
  store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show the price' });
  const ask = (cite: string[]) => discussProject(store, { projectId: project.id, language: 'de', turns: [{ role: 'user', text: 'Was steht in unserem Projekt an?' }] }, async call => {
    prompts.push(call.stdin!);
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Morgen ist ein Termin.', basis: cite.length ? 'project' : 'missing', citedSourceIds: cite, organizeGoal: '', suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [] }));
  });
  await ask([]);
  expect(prompts[0]).not.toMatch(/coming appointment/u);
  const team = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Mara' });
  saveTeamCalendarEvent(store, { credential: team.credential, projectId: project.id, ...meeting([team.owner.id]) });
  expect(await ask(['calendar'])).toMatchObject({ answer: 'Morgen ist ein Termin.', basis: 'project', overview: ['calendar'] });
  expect(rows(prompts[1]!).coming).toMatchObject([{ title: 'Talk about the machine', people: ['Mara'] }]);
});
