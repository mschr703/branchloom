// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardOverview } from '../../src/renderer/components/CardOverview';
import { standstillPhrases } from '../../src/renderer/components/standstill-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

const at = '2026-01-01T10:00:00Z';
const running = { id: 'run', projectId: 'p', cardId: 'c', agentId: 'a', state: 'running', exitCode: null, startedAt: at, endedAt: null, output: '' } as Session;
const stuck: Session = { ...running, standstill: { kind: 'repeat', since: at, text: 'Error: no left-pad', times: 4 } };
const snapshot = (session: Session) => ({ project: { id: 'p', name: 'Synthetic', path: '/synthetic', createdAt: at }, workflows: [], notes: [], sessions: [session],
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }], agents: [{ id: 'a', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  cards: [{ id: 'c', projectId: 'p', columnId: 'todo', title: 'Till', description: 'Build it.', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { projectId: 'p', state: 'active', requestedAt: null, running: [] } }) as unknown as ProjectSnapshot;

it.each(LANGUAGE_OPTIONS.map(option => option.value))('says on the board and on the card that the agent does not get on, in %s', language => {
  const show = (session: Session) => {
    const data = snapshot(session);
    return { board: renderToStaticMarkup(<BoardView snapshot={data} language={language} mutate={async <T,>(action: () => Promise<T>) => action()} />),
      card: renderToStaticMarkup(<UiLanguageContext.Provider value={language}><CardOverview card={data.cards[0]!} column={data.columns[0]} columnAgent={undefined} latestSession={session} assigneeContent={null} /></UiLanguageContext.Provider>) };
  };
  const name = standstillPhrases.text(language, 'Immer derselbe Fehler'), told = show(stuck), usual = show(running);
  expect(told.board).toContain(name);
  expect(told.board).toContain('data-standstill="repeat"');
  expect(told.card).toContain(name);
  expect(told.card).toContain('Error: no left-pad');
  for (const text of [usual.board, usual.card]) { expect(text).not.toContain(name); expect(text).not.toContain('data-standstill'); }
});
