// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import type { TeamMemberCollisionAssessment } from '../../src/main/team-member-collisions';
import { TeamMemberRunSummary } from '../../src/renderer/components/TeamMemberRunSummary';

const uuid = (tail: string) => `00000000-0000-4000-8000-${tail}`;
const run: Omit<TeamMemberRun, 'cardBrief'> = {
  id: uuid('000000000001'), workspaceId: uuid('000000000002'), projectId: uuid('000000000003'),
  cardId: uuid('000000000004'), actorId: uuid('000000000005'), deviceId: uuid('000000000006'),
  mutationId: uuid('000000000007'), cardRevision: 0, baseCommit: 'a'.repeat(40),
  cardTitle: 'Synthetic task', state: 'succeeded', createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
  exitCode: 0, changedPaths: ['src/view.ts'],
};

it('shows only a confirmed historical review move without implying approval', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const reviewMove = { movedAt: run.updatedAt, committedRevision: 1, afterGroupCheck: true };
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={run} />); });
    expect(host.textContent).not.toContain('automatisch nach');
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, reviewMove }} />); });
    expect(host.textContent).toContain('Nach der gemeinsamen Prüfung automatisch nach „Review“ verschoben');
    expect(host.textContent).toContain('Ob das Ergebnis passt, ist damit noch nicht geprüft.');
    expect(host.textContent).not.toMatch(/freigegeben|übernommen/i);
    expect(host.querySelector('time')?.dateTime).toBe(run.updatedAt);
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, phaseMove: { column: 'Umsetzung', movedAt: run.updatedAt, committedRevision: 1 } }} />); });
    expect(host.textContent).toContain('Nach dem Lauf automatisch nach „Umsetzung“ verschoben');
    expect(host.textContent).not.toContain('Review');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('names only exact reported path overlaps and labels the comparison as incomplete evidence', async () => {
  const assessment: TeamMemberCollisionAssessment = { runId: run.id, source: 'member-reported-paths',
    state: 'reported', comparedRuns: 1, incomplete: true,
    matches: [{ runId: uuid('000000000008'), cardId: uuid('000000000009'), paths: ['src/view.ts'] }] };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={run} actorName="Ada" collisionAssessment={assessment} />); });
    const note = host.querySelector('[aria-label="Dieselben Dateien wie bei einer anderen Karte"]')!;
    expect(note.textContent).toContain('src/view.ts');
    expect(note.textContent).toContain('Karte #000000');
    expect(note.textContent).toContain('Das muss kein Konflikt sein');
    expect(note.textContent).toContain('Weitere Läufe konnten nicht verglichen werden');
    expect(note.textContent).not.toContain('konfliktfrei');
    await act(async () => { root.render(<TeamMemberRunSummary run={run} collisionAssessment={{ ...assessment,
      runId: uuid('000000000010') }} />); });
    expect(host.querySelector('[aria-label="Dieselben Dateien wie bei einer anderen Karte"]')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('says nothing about other cards while their files are not known', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={run} collisionAssessment={{ runId: run.id,
      source: 'member-reported-paths', state: 'pending', comparedRuns: 0, incomplete: true, matches: [] }} />); });
    expect(host.querySelector('.team-member-run-collision-note')).toBeNull();
    expect(host.textContent).not.toMatch(/andere Karte|konfliktfrei/);
    expect(host.querySelector('[aria-label="Dieselben Dateien wie bei einer anderen Karte"]')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('labels an open result from another Git base without claiming an exact file collision', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={run} collisionAssessment={{ runId: run.id,
      source: 'member-reported-paths', state: 'reported', comparedRuns: 0, incomplete: true,
      differentBasePending: true, matches: [] }} />); });
    expect(host.textContent).toContain('Eine andere Karte baut auf einem anderen Stand auf. Ob sie dieselben Dateien ändert, ist noch offen.');
    expect(host.querySelector('[aria-label="Dieselben Dateien wie bei einer anderen Karte"]')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('never presents a withheld file list as a run without changes', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, changedPaths: [], codeHidden: true }} />); });
    expect(host.textContent).not.toContain('Keine geänderten Dateien gemeldet');
    expect(host.textContent).toContain('Geänderte Dateien siehst du mit deinen Rechten nicht.');
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, changedPaths: [] }} />); });
    expect(host.textContent).toContain('Keine geänderten Dateien gemeldet');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('names the project knowledge a run received, with its release, and nothing for other runs', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const knowledge = [{ id: uuid('000000000011'), title: 'Münze', releasedAt: '2026-12-20T09:00:00.000Z' },
    { id: uuid('000000000012'), title: '{0} & <Farben>', releasedAt: '2026-12-21T09:00:00.000Z' }];
  try {
    await act(async () => { root.render(<TeamMemberRunSummary run={run} />); });
    expect(host.textContent).not.toContain('Projektwissen');
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, state: 'running', knowledge }} />); });
    expect(host.textContent).toContain('Mitgegebenes Projektwissen: Münze (Freigabe vom 20.12.2026), {0} & <Farben> (Freigabe vom 21.12.2026)');
    expect([...host.querySelectorAll('bdi')].map(item => item.textContent)).toEqual(['Münze', '{0} & <Farben>']);
    // A member without code access still sees which explanations were used.
    await act(async () => { root.render(<TeamMemberRunSummary run={{ ...run, changedPaths: [], codeHidden: true, knowledge }} />); });
    expect(host.textContent).toContain('Mitgegebenes Projektwissen: Münze');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

/** Shows the summary once and hands back what a person reads. */
async function read(node: React.ReactElement): Promise<string> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { root.render(node); }); return host.textContent!; }
  finally { await act(async () => { root.unmount(); }); host.remove(); }
}

it('says in plain words how a run ended and leaves codes and identifiers out', async () => {
  const technical = /Koordinator|Exit-Code|Kartenrevision|Gerät 0|Konfliktfreiheit|Git-Diff|Pfad|Laufstatus|gemeldet|Reserv/;
  const finished = await read(<TeamMemberRunSummary run={run} actorName="Nino" collisionAssessment={{ runId: run.id,
    source: 'member-reported-paths', state: 'pending', comparedRuns: 0, incomplete: true, matches: [] }} />);
  expect(finished).toContain('Fertig');
  expect(finished).toContain('Nino');
  expect(finished).toContain('1 geänderte Datei');
  expect(finished).not.toMatch(technical);
  for (const [state, label] of [['reserved', 'Start wird vorbereitet'], ['dispatching', 'Startet gerade'], ['running', 'Läuft'],
    ['cancelled', 'Start abgebrochen'], ['expired', 'Nicht gestartet']] as const) {
    const text = await read(<TeamMemberRunSummary run={{ ...run, state, exitCode: null, changedPaths: [] }} actorName="Nino" />);
    expect(text).toContain(label);
    expect(text).not.toMatch(technical);
  }
  expect(await read(<TeamMemberRunSummary run={{ ...run, state: 'running', exitCode: null, stopRequestedAt: run.updatedAt }} actorName="Nino" />))
    .toContain('Bis der Agent wirklich anhält, bleibt die Karte belegt.');
});

it('keeps the code of a failed run, because it helps to find the reason', async () => {
  const text = await read(<TeamMemberRunSummary run={{ ...run, state: 'failed', exitCode: 3 }} actorName="Nino" />);
  expect(text).toContain('Fehlgeschlagen');
  expect(text).toContain('Fehlercode 3');
});

it('does not wonder about other cards while the agent is still working', async () => {
  const text = await read(<TeamMemberRunSummary run={{ ...run, state: 'running', exitCode: null, changedPaths: [] }} collisionAssessment={{ runId: run.id,
    source: 'member-reported-paths', state: 'pending', comparedRuns: 0, incomplete: true, matches: [] }} />);
  expect(text).not.toContain('noch nicht bekannt');
});

it('names the other card by its title where the board knows it', async () => {
  const other = uuid('000000000009');
  const text = await read(<TeamMemberRunSummary run={run} cardTitle={id => id === other ? 'Farben der Karte' : undefined} collisionAssessment={{ runId: run.id,
    source: 'member-reported-paths', state: 'reported', comparedRuns: 1, incomplete: false, matches: [{ runId: uuid('000000000008'), cardId: other, paths: ['src/view.ts'] }] }} />);
  expect(text).toContain('Farben der Karte: src/view.ts');
  expect(text).not.toContain('#');
});

it('calls a run stopped when somebody asked for it, not failed', async () => {
  const text = await read(<TeamMemberRunSummary run={{ ...run, state: 'failed', exitCode: 1, stopRequestedAt: run.updatedAt }} actorName="Nino" />);
  expect(text).toContain('Gestoppt');
  expect(text).toContain('Der Agent wurde auf Wunsch angehalten.');
  expect(text).not.toMatch(/Fehl|fehl/);
  // It had already finished when the request arrived.
  expect(await read(<TeamMemberRunSummary run={{ ...run, stopRequestedAt: run.updatedAt }} actorName="Nino" />)).toContain('Fertig');
});
