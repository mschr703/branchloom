// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardOverview } from '../../src/renderer/components/CardOverview';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { answerPauseCopy } from '../../src/renderer/components/answer-pause-language';
import { usageLimitCopy } from '../../src/renderer/components/usage-limit-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

const at = '2026-01-01T10:00:00.000Z', later = '2026-01-01T10:10:00.000Z';
const run: Session = { id: 's', projectId: 'p', cardId: 'c', agentId: 'a', state: 'stopped', startedAt: at, endedAt: later, exitCode: null, output: '', codexThreadId: 'thread', answerPausedAt: later };
const snapshot = (session: Session) => ({
  project: { id: 'p', name: 'Synthetic', path: '/work/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'c', projectId: 'p', columnId: 'todo', title: 'Menu', description: 'Colours', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  agents: [{ id: 'a', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }], sessions: [session], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot);
const { answerPausedAt: _paused, ...stopped } = run;
const atLimit: Session = { ...stopped, limitWait: { program: 'Codex', reachedAt: later, resetsAt: null, resumeAt: null, ask: 'time', detail: null, waitsForSlot: false } };
const mutate = async <T,>(action: () => Promise<T>) => action();
const panel = (session: Session) => {
  const data = snapshot(session), host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<CardPanel card={data.cards[0]!} snapshot={data} mutate={mutate} onClose={() => undefined} onOpenCard={() => undefined} />);
  return host;
};

it.each(LANGUAGE_OPTIONS.map(option => option.value))('calls a run that waits for an answer paused on the board tile in %s', language => {
  const t = answerPauseCopy(language), host = document.createElement('div');
  const tile = (session: Session) => {
    host.innerHTML = renderToStaticMarkup(<BoardView snapshot={snapshot(session)} mutate={mutate} language={language} />);
    return host.querySelector('.task-card-agent-state')!;
  };
  expect(tile(run).textContent).toContain(`${t.paused} · ${t.openQuestion}`);
  expect(tile(run).getAttribute('title')).toBe(t.saved);
  expect(tile(stopped).textContent).not.toContain(t.paused);
});

it.each(LANGUAGE_OPTIONS.map(option => option.value))('gives the reason and continues the run from the card in %s', async language => {
  const t = answerPauseCopy(language), resumeCodexSession = vi.fn().mockResolvedValue({}), onResumed = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { resumeCodexSession });
  const host = document.createElement('div'), root = createRoot(host), data = snapshot(run);
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><CardOverview card={data.cards[0]!} column={data.columns[0]} columnAgent={undefined}
    latestSession={run} assigneeContent={null} onResumed={onResumed} /></UiLanguageContext.Provider>));
  expect(host.textContent).toContain(`To Do · ${t.paused}`);
  expect(host.textContent).toContain(t.openQuestion);
  expect(host.textContent).toContain(t.saved);
  expect(host.textContent).not.toContain('gestoppt');
  expect(resumeCodexSession).not.toHaveBeenCalled();
  await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
  expect(resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 's' });
  expect(onResumed).toHaveBeenCalledOnce();
});

it('offers one way to continue a paused run and leaves an archived card alone', () => {
  const t = answerPauseCopy('de');
  expect(panel(run).querySelector('.session-state')!.textContent).toBe(t.paused);
  expect(panel(run).querySelector('.resume-controls')).toBeNull();
  expect(panel(stopped).querySelector('.session-state')!.textContent).toBe('Gestoppt');
  expect(panel(stopped).querySelector('.resume-controls')).not.toBeNull();
  const data = snapshot(run);
  expect(renderToStaticMarkup(<CardOverview card={{ ...data.cards[0]!, archivedAt: later }} column={data.columns[0]} columnAgent={undefined}
    latestSession={run} assigneeContent={null} />)).not.toContain(t.resume);
});

it.each(LANGUAGE_OPTIONS.map(option => option.value))('names the usage limit on the board tile in %s', language => {
  const t = usageLimitCopy(language), host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<BoardView snapshot={snapshot(atLimit)} mutate={mutate} language={language} />);
  const tile = host.querySelector('.task-card-agent-state')!;
  expect(tile.textContent).toBe(t.needsYou);
  expect(tile.getAttribute('title')).toBe(t.asks.time.replace('{program}', 'Codex'));
});

it('offers one way to continue after a usage limit', () => {
  const t = usageLimitCopy('de');
  expect(panel(atLimit).querySelector('.session-state')!.textContent).toBe(t.reached);
  expect(panel(atLimit).querySelector('.resume-controls')).toBeNull();
  expect(panel(atLimit).textContent).toContain(t.now);
});

it.each([['de', 'Stoppen angefordert', 'Gestoppt'], ['en', 'Stop requested', 'Stopped']] as const)('says that a stop is asked for only until the agent has ended (%s)', async (language, asked, ended) => {
  let ends = false;
  const data = snapshot(stopped), host = document.createElement('div'), root = createRoot(host);
  const gate = async () => ({ cardId: 'c', projectId: 'p', capacity: 2, runningCount: ends ? 0 : 1, running: ends ? [] : [{ cardId: 'c', title: 'Menu', sessionId: 's', worktreePath: null }], dependency: null, dependencies: [], blockers: [], canStart: ends });
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => name === 'cardRunGate' ? gate : String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined) }));
  onTestFinished(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const show = () => act(async () => root.render(<UiLanguageContext.Provider value={language}><CardPanel card={data.cards[0]!} snapshot={{ ...data }} mutate={mutate} onClose={() => undefined} onOpenCard={() => undefined} /></UiLanguageContext.Provider>));
  const label = () => host.querySelector('.session-state')!.textContent;
  await show();
  await vi.waitFor(async () => { await act(async () => { await vi.advanceTimersByTimeAsync(500); }); expect(label()).toBe(asked); });
  ends = true;
  await vi.waitFor(async () => { await act(async () => { await vi.advanceTimersByTimeAsync(2_000); }); expect(label()).toBe(ended); });
});
