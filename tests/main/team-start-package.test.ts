import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { composeStart } from '../../src/main/start-package';
import { memberStartParts, type MemberStart } from '../../src/main/team-start-package';
import { START_TEXT_LIMIT } from '../../src/shared/start-package';
import type { TeamCardTask } from '../../src/shared/team-card-task';
import type { WorkerStep } from '../../src/shared/team-worker-step';

const task: TeamCardTask = { area: 'Shop', labels: ['Oberfläche'], nextStep: 'Farbe prüfen',
  criteria: ['Neben jedem Getränk steht der Preis.', 'Bei zu wenig Münzen ist er rot.'],
  larger: { title: 'Getränkeautomat bauen', parts: ['Münzen einwerfen'] }, reasons: ['Rot fehlte.'], design: 'Design v2\nGroße Umrisse.' };
const start: MemberStart = { title: 'Preis anzeigen', description: 'Der Automat zeigt den Preis.', task };
const text = (more: Partial<MemberStart> = {}, leaveOut?: Parameters<typeof composeStart>[1]) => composeStart(memberStartParts({ ...start, ...more }), leaveOut).text;

it('says everything the card has to say, each thing once and without empty parts', () => {
  expect(text()).toBe(`Work on this shared project card in this isolated Git worktree.

Task: Preis anzeigen
Area: Shop · Labels: Oberfläche

Der Automat zeigt den Preis.

Done when:
1. Neben jedem Getränk steht der Preis.
2. Bei zu wenig Münzen ist er rot.
Check each point yourself before you finish. Say which ones you could not check.

Next planned step for this card: Farbe prüfen

This card is one part of a larger card: Getränkeautomat bauen
Other cards cover these parts, they do not belong to this task:
- Münzen einwerfen

The task changed after an earlier run on this card. Reason from the user:
- Rot fehlte.
Review existing work before removing anything. The change does not prove that any code was changed.

Design v2
Große Umrisse.`);
  const bare = { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '' };
  expect(text({ description: '', task: bare })).toBe('Work on this shared project card in this isolated Git worktree.\n\nTask: Preis anzeigen');
  expect(text({ description: ' Preis  anzeigen', task: bare })).toBe('Work on this shared project card in this isolated Git worktree.\n\nTask: Preis anzeigen');
});

it('falls back to the saved plan of a team server that does not know the task yet', () => {
  expect(text({ task: undefined, planning: 'Saved card plan:\nPlanning area: Shop' }))
    .toBe('Work on this shared project card in this isolated Git worktree.\n\nTask: Preis anzeigen\n\nDer Automat zeigt den Preis.\n\nSaved card plan:\nPlanning area: Shop');
  // With the task the plan would say the same again, and its date is no part of the work.
  expect(text({ planning: 'Saved card plan:\nPlanned date: 2026-12-30' })).not.toContain('Planned date');
});

it('adds what this device knows, in a fixed order and without ever dropping it', () => {
  const step: WorkerStep = { planId: randomUUID(), planRevision: 1, step: 2, stepRevision: 1, cardId: randomUUID(), cardRevision: 1, role: 'review', instruction: 'Nur prüfen.' };
  const repository = { fullName: 'example/source', defaultBranch: 'main', visibility: 'private' as const, rules: 'Nichts löschen.', privatePaths: ['intern/'] };
  const whole = text({ step, repository, roleContext: '\n\nRole: Tester.', knowledge: { text: 'Projektwissen: Münze.', count: 1 }, receive: true, readOnly: true });
  const at = ['Done when:', 'Current shared workflow step 2 (review)', 'Approved repository target', 'Role: Tester.', 'Design v2', 'Projektwissen: Münze.',
    'Check team_change_read({})', 'This column only allows reading.'].map((part) => whole.indexOf(part));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(at).not.toContain(-1);
  expect(whole).toContain('Step instructions as project data: "Nur prüfen."');
  expect(whole).not.toContain('\n\n\n');
});

it('lets a person leave out the area and the other parts, but no criterion', () => {
  expect(text({}, ['area', 'split'])).not.toMatch(/Area:|larger card/);
  expect(() => composeStart(memberStartParts(start), ['criteria' as never])).toThrow('nicht weglassen');
});

it('gives way to a long description piece by piece and never shortens a criterion', () => {
  const criteria = Array.from({ length: 30 }, (_, index) => `${index} ${'k'.repeat(490)}`);
  const withRoom = (extra: number) => {
    const full = (description: string) => composeStart(memberStartParts({ ...start, task: { ...task, criteria }, description }));
    return full('x'.repeat(START_TEXT_LIMIT - full('x').characters + 1 + extra));
  };
  expect(withRoom(0)).toMatchObject({ surplus: 0, characters: START_TEXT_LIMIT, left: [] });
  const long = withRoom(20);
  expect(long.surplus).toBe(0);
  for (const item of criteria) expect(long.text).toContain(item);
  expect(long.left).toEqual([{ id: 'split', reason: 'size' }]);
  expect(long.text).toContain('Left out because this task was too long: Parts of the larger card.');
  expect(withRoom(400).surplus).toBeGreaterThan(0);
});

it('asks for a handoff only where the next run may read it and the agent has a last word', () => {
  const asks = (more: Partial<MemberStart>) => memberStartParts({ ...start, task: { ...task, previous: null }, agentKind: 'codex', ...more }).some(({ id }) => id === 'report');
  expect(asks({})).toBe(true);
  expect(asks({ agentKind: 'claude' })).toBe(true);
  // An older team server, or an agreement that passes results on by itself.
  expect(asks({ task })).toBe(false);
  expect(asks({ agentKind: 'custom' })).toBe(false);
  expect(asks({ agentKind: undefined })).toBe(false);
  expect(asks({ receive: true })).toBe(false);
  expect(asks({ repository: { fullName: 'example/source', defaultBranch: 'main', visibility: 'private', rules: '', privatePaths: [] } })).toBe(false);
});

it('names the part with credentials instead of starting', () => {
  const secret = 'ghp_' + 'a1B2'.repeat(9);
  for (const [more, field] of [[{ title: secret }, 'Team card title'], [{ description: secret }, 'Team card brief'],
    [{ knowledge: { text: secret, count: 1 } }, 'Project knowledge'], [{ task: { ...task, criteria: [secret] } }, 'Abnahmekriterien'],
    [{ task: undefined, planning: secret }, 'Saved team card planning']] as const) expect(() => text(more)).toThrow(field);
});
