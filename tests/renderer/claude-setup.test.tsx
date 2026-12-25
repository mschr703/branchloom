import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { sessionStatus } from '../../src/renderer/activity-data';
import { displayActivity } from '../../src/renderer/components/activity-language';
import { BoardSessionDock } from '../../src/renderer/components/BoardSessionDock';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { PlannerTableView } from '../../src/renderer/components/PlannerTableView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

vi.mock('../../src/renderer/session-input-mode', () => ({ useSessionInputMode: () => 'interactive' }));

const at = '2026-01-01T10:00:00.000Z';
const session: Session = { id: 'run', projectId: 'p', cardId: 'card', agentId: 'agent', state: 'running', startedAt: at, endedAt: null, exitCode: null, output: '', claudeTerminal: true };
const board = (output: string, claudeTerminal = true): ProjectSnapshot => ({
  project: { id: 'p', name: 'Synthetic', path: 'fixture', createdAt: at },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'p', columnId: 'todo', title: 'Fence', description: '', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Synthetic Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true }],
  sessions: [{ ...session, output, claudeTerminal }], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
});
const card = (output: string, language: 'de' | 'en' = 'de', claudeTerminal = true) => {
  const snapshot = board(output, claudeTerminal);
  return renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <CardPanel card={snapshot.cards[0]!} snapshot={snapshot} mutate={async () => null} onClose={() => undefined} onOpenCard={() => undefined} /></UiLanguageContext.Provider>);
};
const setup = '\x1b[2GChoose\x1b[9Gthe\x1b[13Gtext\x1b[18Gstyle', trust = 'Trust this folder?', work = '\x1b]0;Claude Code\x07';

it('says on the card that Claude Code waits for the person and offers no field whose Enter would answer for them', () => {
  const first = card(setup);
  expect(first).toContain('Claude Code wartet im Terminal auf dich');
  expect(first).toContain('Schließ dort die Einrichtung und Anmeldung ab.');
  expect(first).toContain('<dt>Stand</dt><dd>To Do · Wartet auf dich</dd>');
  expect(first).not.toContain('Agent arbeitet');
  expect(first).not.toContain('Nachricht an Agent');
  expect(first.match(/> Stoppen<\/button>/g)).toHaveLength(1);
  const folder = card(setup + trust);
  expect(folder).toContain('„Yes, I trust this folder“');
  expect(folder).not.toContain('Schließ dort die Einrichtung');
  expect(card(trust, 'en')).toContain('Claude Code is waiting for you in the terminal');
});

it('goes back to a running agent as soon as the work begins', () => {
  const working = card(setup + trust + work);
  expect(working).not.toContain('wartet im Terminal');
  expect(working).toContain('<dt>Stand</dt><dd>To Do · Agent läuft</dd>');
  expect(working).toContain('Agent arbeitet');
  expect(working).toContain('Nachricht an Agent');
});

it('leaves an agent alone that only prints these words', () => {
  const printing = card(setup + trust, 'de', false);
  expect(printing).not.toContain('wartet im Terminal');
  expect(printing).toContain('<dt>Stand</dt><dd>To Do · Agent läuft</dd>');
  expect(printing).toContain('Nachricht an Agent');
  expect(sessionStatus({ ...session, claudeTerminal: undefined, output: trust })).toEqual({ status: 'running', label: 'Läuft' });
});

it('does not call the run working on the board, in the table or in the history either', () => {
  const places = (output: string) => {
    const snapshot = board(output);
    return [renderToStaticMarkup(<BoardSessionDock startOpen snapshot={snapshot} onOpenSession={() => undefined} />),
      renderToStaticMarkup(<BoardView snapshot={snapshot} mutate={async () => null} language="de" />).match(/<span class="task-card-agent-state".*?<\/button>/s)![0],
      renderToStaticMarkup(<PlannerTableView cards={snapshot.cards} columns={snapshot.columns} sessions={snapshot.sessions} projectMembers={null} groupBy="stage" language="de" onOpenCard={() => undefined} onSavePlanning={async () => true} onSavePriority={async () => true} />)];
  };
  for (const html of places(trust)) expect(html).toContain('Wartet auf dich');
  for (const html of places(work)) expect(html).not.toContain('Wartet auf dich');
  expect(sessionStatus({ ...session, output: trust })).toEqual({ status: 'running', label: 'Wartet auf dich' });
  expect(sessionStatus({ ...session, output: trust + work })).toEqual({ status: 'running', label: 'Läuft' });
  // A run that is over does not wait any more.
  expect(sessionStatus({ ...session, state: 'failed', exitCode: 1, output: trust })).toEqual({ status: 'attention', label: 'Fehlgeschlagen' });
});
