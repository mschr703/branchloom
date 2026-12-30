// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../../src/shared/team-manager-coordination';
import { TEAM_RUN_READY, TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import { hintText } from '../../src/renderer/components/manager-hint-language';
import { teamRunMessages } from '../../src/renderer/components/team-run-message-language';
import { teamRunText } from '../../src/renderer/components/team-run-phrases-language';
import { TeamManagerAttention } from '../../src/renderer/components/TeamManagerAttention';
import { hintCause, readManagerHints } from '../../src/renderer/manager-hints';
import { managerSignals } from '../../src/renderer/team-manager-attention';
import { clearShown, leftInGerman, press, show } from './shown-language';

// The agreement editor has its own language test. Here it only has to report back.
vi.mock('../../src/renderer/components/TeamManagerCoordination', () => ({ managerAccessDenied: () => false,
  TeamManagerCoordination: ({ onSaved, onAccessDenied }: { onSaved: (id: string) => void; onAccessDenied: () => void }) => <>
    <button type="button" className="fixture-save" onClick={() => onSaved('a')}>ok</button><button type="button" className="fixture-denied" onClick={onAccessDenied}>no</button></> }));

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
const scope = { workspaceId: 'workspace', projectId: 'project', memberId: 'member' };
const stamp = '2026-03-10T09:00:00.000Z', members = ['Größen der Beete zuordnen', 'Übersicht für März'];
type Card = CollaborativeTeamBoard['cards'][number];
const card = (id: string, title: string, extra: Partial<Card> = {}): Card => ({ id, title, columnId: 'todo', nextStep: null, priority: 'none', planningArea: null, plannedDueDate: null, runningSince: null,
  revision: 1, completedAt: null, assigneeMemberId: null, memberRun: null, ...extra });
const board = (cards: Card[]): CollaborativeTeamBoard => ({ projectName: 'Garden', projectPauseState: 'active', queueState: 'off', columns: [{ id: 'todo', name: 'Open' }], recentMemberRuns: [],
  observedAt: stamp, truncated: false, cards });
const link = (more: object = {}) => ({ coordination: { id: 'group', openQuestions: 0, ...more } });
const pair = (more: object = {}, extra: Partial<Card> = {}) => board([card('a', members[0]!, link(more)), card('b', members[1]!, { ...link(more), ...extra })]);
const group = (more: Partial<TeamManagerGroupStatus> = {}, state = 'finished'): TeamManagerGroupStatus => ({ groupId: 'group', revision: 1, cardIds: ['a', 'b'], expectedCards: { a: 1, b: 1 }, agreement: '', expectedMessages: 0,
  locked: false, stale: false, state: 'unchecked', detail: 'Mehrere Karten ändern dieselbe Datei. Prüft die Überschneidung vor dem Zusammenführen.',
  runs: ['a', 'b'].map(cardId => ({ cardId, runId: 'run-' + cardId, state, at: stamp })) as TeamManagerGroupStatus['runs'], ...more });
const report = (groups: TeamManagerGroupStatus[], more: Partial<TeamManagerCoordinationOverview> = {}): TeamManagerCoordinationOverview => ({ workspaceId: 'workspace', projectId: 'project', canManage: true, canAnalyze: true,
  truncated: false, proposals: [], groups, ...more } as TeamManagerCoordinationOverview);
const check = { kind: 'json-fields' as const, mappingCardId: 'a', mappingFile: 'mapping.json', recordsCardId: 'b', recordsFile: 'beds.json' };
const test = { state: 'failed' as const, head: 'a'.repeat(40), at: stamp, detail: 'npm test' };
const twins = board([card('a', members[0]!), card('b', members[0]!), card('c', members[1]!), card('d', members[1]!)]);
const busy = board([card('a', members[0]!, { runningSince: stamp }), card('b', members[0]!)]);
const loose = board([card('a', members[0]!), card('b', members[1]!)]);
const reason = 'Eine gespeicherte Abhängigkeit verbindet diese Karten.';
const proposals = [{ cardIds: ['a', 'b'], expectedCards: { a: 1, b: 1 }, reason, agreement: 'Übersicht für März', source: 'evidence' as const }];
const waits = (status: 'blocked' | 'member', detail: string) => ({ runGate: { cardId: 'b', canStart: status !== 'blocked', dependencies: [{ source: 'manual' as const, prerequisiteCardId: 'a', status, detail, runId: 'run-a' }] } });

/** Every notice the manager can give, by the German title that has always been there. */
const scenes: [string, CollaborativeTeamBoard, TeamManagerCoordinationOverview | null][] = [
  ['Lauf ohne aktuelle Bestätigung', pair(), report([group({}, 'uncertain')])],
  ['Absprache prüfen', pair(), report([group({ stale: true })])],
  ['Zusammenarbeit blockiert', pair(), report([group({ state: 'blocked' })])],
  ['Lauf abgebrochen oder fehlgeschlagen', pair(), report([group({ state: 'failed' }, 'failed')])],
  ['Gemeinsamer Test fehlgeschlagen', pair(), report([group({ state: 'failed', combinedTest: test })])],
  ['Feldprüfung fehlgeschlagen', pair(), report([group({ state: 'failed', check })])],
  ['Ergebnisse passen noch nicht zusammen', pair(), report([group({ state: 'failed' })])],
  ['Prüfnachweis fehlt', pair(), report([group({ check })])],
  ['Prüfbericht geteilt', pair({ reportSharedAt: stamp }), report([group()])],
  ['Felder passen · Funktionstest offen', pair(), report([group({ state: 'passed', check })])],
  ['Gemeinsamer Test nicht belegt', pair(), report([group()])],
  ['Rückfrage offen', pair({ openQuestions: 1 }), null],
  ['3 offene Rückfragen', pair({ openQuestions: 3 }), null],
  ['Mögliche Doppelarbeit', twins, null],
  ['Mögliche Doppelarbeit', busy, null],
  ['Zusammenhang während der Arbeit', board([card('a', members[0]!, { runningSince: stamp }), card('b', members[1]!)]), report([], { proposals })],
  ['Absprache vorgeschlagen', loose, report([], { proposals })],
  ['Absprache vorgeschlagen', loose, report([], { proposals, canManage: false })],
  ['Voraussetzung offen', board([card('a', members[0]!), card('b', members[1]!, waits('blocked', TEAM_RUN_WAITING.failed))]), null],
  ['Vorgängerlauf bestätigt', pair({}, waits('member', TEAM_RUN_READY.member)), report([group({ state: 'waiting', runs: [{ cardId: 'a', runId: 'run-a', state: 'finished', at: stamp }, { cardId: 'b', runId: null, state: 'waiting', at: null }] as TeamManagerGroupStatus['runs'] })])],
];

const dialogs = { showModal: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close };
beforeEach(() => {
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(async () => { await clearShown(); window.localStorage.clear(); Object.assign(HTMLDialogElement.prototype, dialogs); });

it.each(scenes)('names "%s" with its reason and next step in every language', (title, data, overview) => {
  const [german] = managerSignals(data, overview);
  expect(german).toMatchObject({ title });
  for (const language of languages) {
    const [signal] = managerSignals(data, overview, language);
    for (const field of ['title', 'reason', 'next'] as const) {
      expect(signal![field]).not.toBe(german![field]);
      expect(signal![field]).not.toMatch(/[äöüßÄÖÜ„]/);
    }
    // A notice that was set aside must not come back because the language changed.
    expect(hintCause(signal!)).toBe(hintCause(german!));
    expect({ ...signal, title: '', reason: '', next: '' }).toEqual({ ...german, title: '', reason: '', next: '' });
  }
});

it('leads back to a completed prerequisite whose approval no longer applies', () => {
  const done = card('a', members[0]!, { completedAt: stamp });
  const data = board([done, card('b', members[1]!, { runGate: {
    cardId: 'b', canStart: false, dependencies: [{ source: 'manual', prerequisiteCardId: 'a', status: 'blocked',
      detail: TEAM_RUN_WAITING.supplement, runId: null, withdrawn: true }] } })]);
  const cause = 'Die frühere Freigabe gilt nicht mehr.';
  const next = 'Lass eine andere Person die QA „Funktion“ auf der Vorgängerkarte neu bestätigen. Danach wählt der Owner auf der Folgekarte „Aktuellen Stand prüfen“.';
  for (const language of ['de', ...languages] as const) {
    const [signal] = managerSignals(data, null, language);
    expect(signal).toMatchObject({ kind: 'blocked', target: 'a', cause, reason: hintText.message(language, cause),
      next: hintText.message(language, next) });
    if (language !== 'de') {
      expect(signal!.reason).not.toBe(cause);
      expect(signal!.next).not.toBe(next);
    }
  }
});

it('points to the completed prerequisite only when the server flags an overlap', () => {
  const done = card('a', members[0]!, { completedAt: stamp });
  const data = (overlap: boolean) => board([done, card('b', members[1]!, { runGate: {
    cardId: 'b', canStart: false, dependencies: [{ source: 'manual', prerequisiteCardId: 'a', status: 'blocked',
      detail: TEAM_RUN_WAITING.supplement, runId: null, ...(overlap && { overlap: true as const }) }] } })]);
  expect(managerSignals(data(false), null)).toEqual([]);
  const cause = 'Eine spätere Übernahme betrifft dieselben Dateien.';
  for (const language of ['de', ...languages] as const) {
    const [signal] = managerSignals(data(true), null, language);
    expect(signal).toMatchObject({ kind: 'blocked', target: 'a', cause, reason: hintText.message(language, cause),
      next: hintText.speak(language)('Prüfe zuerst die Vorgängerkarte.') });
    if (language !== 'de') expect(signal!.reason).not.toBe(cause);
  }
});

it('knows every reason and every draft the host gives for related cards, in the words of the agreement editor', () => {
  const given = ['team-manager-relations.ts', 'team-manager-proposal.ts'].flatMap(file => {
    const source = readFileSync('src/main/' + file, 'utf8').replaceAll('\r\n', '\n');
    return [...source.matchAll(/^ {2}(?:\w+|'[\w-]+'): \['([^']+)',\s*'([^']+)'\]/gm)].flatMap(match => [match[1]!, match[2]!]);
  });
  expect(given.length).toBeGreaterThan(20);
  for (const text of given) {
    expect(teamRunMessages).toHaveProperty([text]);
    for (const language of languages) expect(hintText.message(language, text)).toBe(teamRunText.message(language, text));
  }
});

const studio = { saveTeamCoordination: async () => null, teamJointOverview: async () => null };
const attention = (data: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview | null) => <TeamManagerAttention {...scope} board={data} offline={false} overview={overview} onOpenCard={() => {}} />;
const open = async (language: typeof languages[number], data: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview | null, ...steps: string[]) => {
  await show(language, studio, attention(data, overview));
  for (const step of ['.manager-signal-summary', ...steps]) await press(document.body, step);
  expect(leftInGerman(document.body, language, hintText, members)).toEqual([]);
  return document.querySelector('.manager-signal-dialog')!;
};

it.each(languages)('shows the notices, a prepared agreement and its result in %s', async language => {
  const t = hintText.speak(language);
  expect((await open(language, twins, null)).textContent).toContain(t('Nur ein Teil des Projekts konnte ausgewertet werden.'));
  await clearShown();
  const results = await open(language, pair(), report([group()]));
  expect(results.querySelector('.manager-signal-results')?.textContent).toBe(t('Ergebnisse ansehen'));
  expect(results.textContent).toContain(t('Lauf #{0}', 'run-a'));
  await clearShown();
  const review = await open(language, loose, report([], { proposals }), '.manager-signal-review');
  expect(review.querySelector('h2')?.textContent).toBe(t('Absprache prüfen'));
  expect(review.querySelector('.icon-button')?.getAttribute('aria-label')).toBe(t('Zurück zu den Hinweisen'));
  await press(document.body, '.fixture-save');
  expect(leftInGerman(document.body, language, hintText, members)).toEqual([]);
  expect(document.querySelector('.manager-signal-saved')?.textContent).toContain(t('Zur Karte'));
  await clearShown();
  expect((await open(language, loose, report([], { proposals }), '.manager-signal-review', '.fixture-denied')).querySelector('[role=alert]')?.textContent)
    .toBe(t('Zugriff nicht bestätigt. Bitte prüfe die Projektfreigabe.'));
});

/** Swaps the board under the open dialog, as the next reading of the team does. */
function Live({ first, next }: { first: ReactNode; next: ReactNode }) {
  const [later, setLater] = useState(false);
  return <><button type="button" className="fixture-next" onClick={() => setLater(true)} />{later ? next : first}</>;
}

it.each(languages)('says in %s that nothing is left once the last notice is gone', async language => {
  const t = hintText.speak(language), empty = report([]);
  await show(language, studio, <Live first={attention(twins, empty)} next={attention(loose, empty)} />);
  await press(document.body, '.manager-signal-summary');
  await press(document.body, '.fixture-next');
  expect(document.querySelector('.manager-signal-dialog')?.textContent).toContain(t('Für den aktuellen Stand liegen keine bestätigten Hinweise vor.'));
  expect(leftInGerman(document.body, language, hintText, members)).toEqual([]);
});

it.each(languages)('offers hidden notices again in %s', async language => {
  await show(language, studio, attention(twins, report([])));
  await press(document.body, '.manager-signal-summary');
  while (document.querySelector('.manager-signal-dialog .manager-signal-group .manager-signal-actions button:last-child'))
    await press(document.body, '.manager-signal-dialog .manager-signal-group .manager-signal-actions button:last-child');
  expect(Object.keys(readManagerHints(window.localStorage, scope, 0))).toHaveLength(2);
  expect(leftInGerman(document.body, language, hintText, members)).toEqual([]);
  expect(document.querySelector('.manager-signal-dialog')?.textContent).not.toContain(members[0]);
});
