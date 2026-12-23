// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { SessionRecoveryDetails, SessionRecoveryPanel } from '../../src/renderer/components/SessionRecoveryPanel';
import { recoveryPhrases } from '../../src/renderer/components/session-recovery-phrases-language';
import { languageLocale } from '../../src/renderer/language';
import type { SessionRecoveryState } from '../../src/shared/session-recovery';
import type { Card, Column, Session } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

const stamp = '2026-12-12T18:05:00.000Z';
const others = ['en', 'fr', 'zh-CN', 'ru'] as const;
const card: Card = { id: 'card', projectId: 'garden', columnId: 'beds', title: 'Water', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null };
const session: Session = { id: 'run', projectId: 'garden', cardId: 'card', agentId: 'agent', state: 'stopped', startedAt: stamp, endedAt: stamp, exitCode: null, output: '' };
const column = (id: string, name: string, position: number): Column => ({ id, projectId: 'garden', name, position, autoStart: false, agentId: null, model: null, effort: null });
const columns = [column('beds', 'Beds', 0), column('tasting', 'Tasting', 1), column('done', 'Done', 2)];
const receipt = { stopRequestedAt: stamp, processExitedAt: stamp, processExitCode: 1, gitCapture: 'failed', gitCaptureFinishedAt: stamp, reviewMarkedAt: null, reviewColumnId: null } as const;
const base: SessionRecoveryState = { sessionId: 'run', signal: 'online', checkedAt: stamp, sessionState: 'exited', process: 'ended', events: [] };
const ready: SessionRecoveryState = { ...base, sessionState: 'stopped', finalization: receipt, review: { eligible: true, reason: null, sourceColumnId: 'beds', cardUpdatedAt: stamp } };
const skipped = (reason: NonNullable<SessionRecoveryState['autoReview']>['reason']): SessionRecoveryState => ({ ...base, autoReview: { sessionId: 'run', state: 'skipped', reason, resolvedAt: stamp } });

const states: SessionRecoveryState[] = [base,
  { ...base, signal: 'offline', process: 'attached', sessionState: 'running', events: [{ signal: 'offline', observedAt: stamp }, { signal: 'online', observedAt: stamp }] },
  { ...base, process: 'interrupted' }, { ...base, process: 'unconfirmed', sessionState: 'running' }, { ...base, sessionState: 'failed' }, { ...base, sessionState: 'stopped' },
  { ...base, sessionState: 'stopped', answerPause: { question: 'Which bed first?', pausedAt: stamp, minutes: 5 } },
  { ...base, process: 'attached', finalization: { ...receipt, processExitedAt: null } }, { ...base, finalization: { ...receipt, processExitedAt: null } },
  { ...base, finalization: { ...receipt, reviewMarkedAt: stamp } }, { ...base, finalization: { ...receipt, gitCapture: 'pending' } }, { ...base, finalization: { ...receipt, gitCapture: 'captured' } },
  { ...base, autoReview: { sessionId: 'run', state: 'moved', reason: null, resolvedAt: stamp } }, { ...base, autoReview: { sessionId: 'run', state: 'pending', reason: null, resolvedAt: null } },
  ...(['turn', 'git', 'no-change', 'process', 'revision', 'route', 'session', 'move'] as const).map(skipped)];

const open = (language: 'de' | typeof others[number], state: SessionRecoveryState | null, shown: Partial<{ card: Card; columns: Column[] }> = {}) =>
  show(language, { sessionRecovery: async () => { if (!state) throw new Error('unreadable'); return state; }, markDirectSessionForReview: async () => new Promise(() => undefined) },
    <SessionRecoveryPanel session={session} card={card} columns={columns} mutate={async action => { await action(); return true; }} {...shown} />);

afterEach(clearShown);

it.each(others)('tells the state of a run in %s', async language => {
  for (const state of states) {
    const host = await show(language, {}, <SessionRecoveryDetails state={state} />);
    expect(leftInGerman(host, language, recoveryPhrases, [])).toEqual([]);
    expect(host.textContent).not.toMatch(/undefined|\{\d/);
    await clearShown();
  }
});

it.each(others)('offers the move to the review column in %s', async language => {
  for (const [state, shown] of [[ready, {}], [ready, { card: { ...card, updatedAt: '2026-12-12T18:06:00.000Z' } }], [ready, { columns: columns.slice(0, 1) }], [null, {}],
    [{ ...ready, process: 'attached', finalization: { ...receipt, processExitedAt: null } }, {}]] as const) {
    const host = await open(language, state, shown as object);
    expect(leftInGerman(host, language, recoveryPhrases, [])).toEqual([]);
    await clearShown();
  }
});

it.each(others)('says in %s that the move is on its way', async language => {
  const host = await open(language, ready);
  const choice = host.querySelector('select')!;
  await act(async () => { choice.value = 'tasting'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  await press(host, '.session-recovery-review button');
  expect(host.querySelector('.session-recovery-review button')!.textContent).toBe(recoveryPhrases.text(language, 'Vormerken…'));
  expect(leftInGerman(host, language, recoveryPhrases, [])).toEqual([]);
});

it.each(['de', ...others] as const)('writes the time the way %s does', async language => {
  const host = await show(language, {}, <SessionRecoveryDetails state={{ ...base, finalization: receipt }} />);
  expect(host.querySelector('time')!.textContent).toBe(new Date(stamp).toLocaleString(languageLocale(language)));
});

it('keeps the German wording', async () => {
  const said = (await open('de', { ...ready, signal: 'offline', events: [{ signal: 'offline', observedAt: stamp }] })).textContent;
  for (const wording of ['Verbindung und Wiederaufnahme', 'Gerät meldet offline. Das Signal bestätigt keine Verbindung zum Modellanbieter.',
    'Für diesen Lauf wurde Stoppen angefordert. Prüfe den Terminalbeleg für das Prozessende.', '. Git-Ergebnisaufnahme: fehlgeschlagen.', 'Netzbeobachtungen (1)', 'Zur Prüfung vormerken',
    'Wähle die Zielspalte bewusst. Das verschiebt die Karte; es bestätigt weder das Ergebnis noch startet es einen Agenten.', 'Zielspalte für Review', 'Spalte wählen', 'Für Review vormerken',
    'Automatische Workflow-Schritte und die Warteschlange werden pausiert. Ein bereits laufender PTY wird nicht automatisch gestoppt.']) expect(said).toContain(wording);
});
