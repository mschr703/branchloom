// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDevEnvironmentPanel } from '../../src/renderer/components/CardDevEnvironmentPanel';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import type { ProjectSnapshot } from '../../src/shared/types';

const at = '2026-01-01T00:00:00.000Z';
const card = { id: 'synthetic-card', projectId: 'project', columnId: 'todo', title: 'Kasse prüfen', description: '', priority: 'none' as const, labels: [], wireframeRequired: false, assigneeMemberId: null, position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const snapshot = { project: { id: 'project', name: 'Beispielprojekt', path: '/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
const url = 'http://127.0.0.1:4310/';
const run = { id: 'run-1', cardId: card.id, state: 'ready', managed: true, url, port: 4310, error: null, output: '' };
const browser = { tabs: [{ id: 'tab', url, title: 'Kasse', loading: false, canGoBack: false, canGoForward: false, error: null, card: { id: card.id, title: card.title } }], activeTabId: 'tab', url, title: 'Kasse', loading: false, canGoBack: false, canGoForward: false, error: null, diagnostics: [], space: { key: 'project:project', showsEarlier: false, earlier: null } };
const agent = { id: 'worker', kind: 'claude' as const, name: 'Beispielagent', command: 'claude', args: [], model: null, enabled: true };
const session = { id: 'session', projectId: 'project', cardId: card.id, agentId: 'worker', command: 'claude', cwd: '/synthetic', worktreePath: null, state: 'running', output: '', exitCode: null, startedAt: at, endedAt: null };
let mode = 'interactive';
const sendSession = vi.fn(), close = vi.fn(), openBrowser = vi.fn(), cardRun = vi.fn();
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const call of [close, openBrowser, cardRun, sendSession]) call.mockReset();
  cardRun.mockResolvedValue(null);
  const known: Record<string, unknown> = { cardPage: async () => ({ next: { source: 'preview', url }, run, canStart: false, home: null }), browserState: async () => browser, cardDevEnvironment: cardRun,
    markCardPage: async () => ({ cardId: card.id, url, element: { kind: 'button', name: 'Kaufen', selector: 'button' }, width: 800, height: 600, version: null }), sendSession, sessionRunEvidence: async () => ({ launch: { mode, agentKind: 'claude' } }),
    taskRevisionHistory: async () => ({ contentRevision: 1, total: 0, revisions: [] }),
    devEnvironmentProfile: async () => null, devEnvironmentAudit: async () => [] };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  // The terminal of the running agent asks for the screen density.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined }));
  document.elementFromPoint = () => null;
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === name)!;
const click = (name: string) => act(async () => { button(name).click(); });

it('shows the page next to the open card, reachable for keyboard and screen reader, and leads to the full web preview', async () => {
  await act(async () => { root.render(<CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={close} onOpenCard={() => undefined} onOpenBrowser={openBrowser} />); });
  const drawer = mount.querySelector<HTMLElement>('.card-drawer')!;
  expect(drawer.getAttribute('aria-modal')).toBe('true');
  expect(button('Vorschau').closest('.drawer-header')).not.toBeNull();
  await click('Vorschau');
  expect(mount.querySelector('.drawer-backdrop')!.firstElementChild).toBe(mount.querySelector('.card-preview-pane'));
  expect(mount.querySelector('.card-preview-pane')!.nextElementSibling).toBe(drawer);
  expect(drawer.hasAttribute('aria-modal')).toBe(false);
  expect(close).not.toHaveBeenCalled();
  await click('In der Webvorschau öffnen');
  expect(close).toHaveBeenCalledOnce(); expect(openBrowser).toHaveBeenCalledOnce();
});

it('asks once for the preview note and the revision on a card link, without carrying the guard to the next card', async () => {
  const next = { ...card, id: 'previous', title: 'Artikel' };
  const board: ProjectSnapshot = { ...snapshot, cards: [card, next],
    cardWaits: { [card.id]: [{ cardId: next.id, title: next.title, source: 'plan', state: 'done', revision: 1 }] },
    agents: [{ id: 'worker', kind: 'claude', name: 'Beispielagent', command: 'claude', args: [], model: null, enabled: true }],
    sessions: [{ id: 'session', projectId: card.projectId, cardId: card.id, agentId: 'worker', state: 'exited',
      output: '', exitCode: 0, startedAt: at, endedAt: at }] };
  const active: { guard?: (next?: string) => boolean } = {};
  const register = (guard: (next?: string) => boolean) => {
    active.guard = guard;
    return () => { if (active.guard === guard) delete active.guard; };
  };
  const ask = vi.fn((_question: string) => false), opened = vi.fn();
  vi.stubGlobal('confirm', ask);
  const show = (current: typeof card) => act(async () => {
    root.render(<CardPanel card={current} snapshot={board} mutate={action => action()} onClose={close}
      registerRevisionGuard={register} onOpenCard={id => { if (active.guard?.(id) !== false) opened(id); }} />);
  });
  const press = (selector: string) => act(async () => { mount.querySelector<HTMLElement>(selector)!.click(); });
  const write = async (selector: string, value: string) => {
    const field = mount.querySelector<HTMLTextAreaElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe(value);
    return field;
  };
  await show(card);
  await click('Vorschau'); await click('Stelle markieren');
  const note = await write('.card-mark textarea', 'Preis fehlt');
  expect(active.guard?.(card.id)).toBe(true);
  expect(ask).not.toHaveBeenCalled();
  expect(active.guard?.()).toBe(false);
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Notiz zur Vorschau'));
  await press('.card-tabs-bar [role=tab][id$=agent]');
  await act(async () => {
    mount.querySelector<HTMLElement>('.task-revisions summary')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const scope = await write('.task-revisions textarea', 'Preis und Menge prüfen');
  await press('.card-tabs-bar [role=tab][id$=details]');
  const link = '.card-waits-list .text-button';
  await press(link);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask.mock.calls[1]![0]).toContain('Notiz zur Vorschau');
  expect(ask.mock.calls[1]![0]).toContain('Änderungen am Auftrag');
  expect(opened).not.toHaveBeenCalled();
  expect([note.value, scope.value]).toEqual(['Preis fehlt', 'Preis und Menge prüfen']);
  ask.mockReturnValueOnce(true);
  await press(link);
  expect(opened).toHaveBeenCalledExactlyOnceWith(next.id);
  await show(next);
  expect(active.guard).toBeUndefined();
  expect(ask).toHaveBeenCalledTimes(3);
  expect(sendSession).not.toHaveBeenCalled();
});

it('sends a message to the running agent once, keeps what is typed next and gives a refused one back', async () => {
  const answers: Array<(sent: boolean) => void> = [];
  sendSession.mockImplementation(() => new Promise<void>((resolve, reject) => { answers.push(sent => sent ? resolve() : reject(Error('Session is not running'))); }));
  const show = (state: string) => act(async () => { root.render(<CardPanel card={card} snapshot={{ ...snapshot, agents: [agent], sessions: [{ ...session, state }] } as unknown as ProjectSnapshot}
    mutate={async <T,>(action: () => Promise<T>) => action().catch(() => null)} onClose={close} onOpenCard={() => undefined} />); });
  await show('running');
  await act(async () => { await Promise.resolve(); });
  const field = mount.querySelector<HTMLInputElement>('.terminal-controls input')!;
  const write = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
  const enter = () => act(async () => { field.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await write('Nimm bitte Blau.');
  await enter(); await enter();
  expect(sendSession.mock.calls).toEqual([[{ sessionId: 'session', text: 'Nimm bitte Blau.' }]]);
  await write('Und einen');
  await act(async () => { answers[0]!(true); });
  expect(field.value).toBe('Und einen');
  await enter();
  await write('Schatten.');
  await act(async () => { answers[1]!(false); });
  expect(field.value).toBe('Und einen Schatten.');
  // Not sent yet, so the card does not take it along silently.
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await click('Karte schließen');
  expect(ask).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled();
  await enter();
  await click('Karte schließen');
  expect(ask).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
  // The field goes with the run, so nobody is asked about a text that is not to be seen.
  await write('Zu spät'); await show('exited');
  await click('Karte schließen');
  expect(ask).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledTimes(2);
});

it('hands a note on a marked spot to the running agent or to the instructions, and asks before an unsent one is lost', async () => {
  const show = (sessions: unknown[]) => act(async () => { root.render(<CardPanel card={card} snapshot={{ ...snapshot, agents: [agent], sessions } as unknown as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={close} onOpenCard={() => undefined} />); });
  const mark = async (note: string) => {
    await click('Stelle markieren');
    const field = mount.querySelector<HTMLTextAreaElement>('.card-mark textarea')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, note); field.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  // A one-shot run takes no messages, so nobody is offered as recipient.
  mode = 'one-shot'; await show([session]); await click('Vorschau'); await mark('Zu früh.'); expect(button('An Beispielagent senden')).toBeUndefined(); await click('Verwerfen'); mode = 'interactive';
  await show([]); await mark('Zu klein.');
  const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await click('Karte schließen'); expect(asked).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled();
  await click('In den Auftrag übernehmen');
  const prompt = [...mount.querySelectorAll<HTMLTextAreaElement>('label.field-label > textarea')].find(item => item.value.includes('Zu klein.'))!;
  expect(prompt.value).toContain('Rückmeldung zur Vorschau dieser Karte:\nZu klein.'); expect(document.activeElement).toBe(prompt); expect(sendSession).not.toHaveBeenCalled();
  await show([session]); await act(async () => { await Promise.resolve(); }); await mark('Zu groß.'); await click('An Beispielagent senden');
  expect(sendSession.mock.calls).toEqual([[{ sessionId: 'session', text: expect.stringContaining('Zu groß.') as string }]]);
  // The sent note is through. The one in the instructions has not gone to an agent yet.
  await click('Karte schließen'); expect(close).not.toHaveBeenCalled();
  expect(asked).toHaveBeenCalledTimes(2); expect(asked).toHaveBeenLastCalledWith('Ungespeicherte Änderungen an dieser Karte verwerfen?');
  asked.mockReturnValue(true); await click('Karte schließen'); expect(close).toHaveBeenCalledOnce();
});

it('notices a preview that was started next to the card', async () => {
  const render = (startedRunId: string | null) => act(async () => { root.render(<CardDevEnvironmentPanel cardId={card.id} projectId="project" archived={false} startedRunId={startedRunId} />); });
  await render(null);
  expect(cardRun).toHaveBeenCalledTimes(1); expect(mount.textContent).not.toContain('4310');
  cardRun.mockResolvedValue(run);
  await render('run-1');
  expect(cardRun).toHaveBeenCalledTimes(2); expect(mount.querySelector('.card-dev-env-state')).not.toBeNull();
});
