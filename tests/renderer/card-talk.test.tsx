// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { CardConversation, SendCardMessageInput } from '../../src/shared/card-conversation';
import type { AgentPreset, Card, ProjectSnapshot, Session } from '../../src/shared/types';
import { CardTalk } from '../../src/renderer/components/CardTalk';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const stamp = '2026-01-01T10:00:00.000Z';
const claude: AgentPreset = { id: 'claude', name: 'Claude Code', enabled: true, model: null, kind: 'claude', command: 'claude', args: [] };
const codex: AgentPreset = { ...claude, id: 'codex', name: 'Codex', kind: 'codex', command: 'codex' };
let number = 0;
const newCard = (): Card => ({ id: `card-${++number}`, projectId: 'garden', columnId: 'todo', title: 'Build a fence', description: 'Around the bed', priority: 'none', labels: [], wireframeRequired: false,
  position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null });
const done = (cardId: string): CardConversation => ({ projectId: 'garden', cardId, agentId: claude.id, token: 'after-first', sessionId: 'first', checkout: 'worktree', access: 'workspace', route: 'continue',
  blockedCode: null, blockedReason: null, pendingRevisionId: null, remembers: true, interrupted: false, waiting: null, turns: [], opening: null, latestReply: 'The fence stands.', truncated: false });
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const step of cleanup.splice(0)) await step(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open(data: Partial<CardConversation> = {}, { card = newCard(), language = 'de' as LanguagePreference, state = 'exited' as Session['state'] } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let now: CardConversation = { ...done(card.id), ...data };
  const studio = {
    cardConversation: vi.fn(async () => now), stopSession: vi.fn(async () => undefined),
    sendCardMessage: vi.fn(async (input: SendCardMessageInput) => now = { ...now, token: 'sent', sessionId: 'second', route: 'wait', turns: [...now.turns,
      { id: 'turn', text: input.text, createdAt: stamp, sessionId: 'second', agentId: claude.id, delivery: 'started', state: 'running', reply: null, revisionId: null }] }),
    takeBackCardMessage: vi.fn(async () => { const text = now.waiting?.text ?? null; now = { ...now, waiting: null }; return { text, conversation: now }; }),
  };
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), onShown = vi.fn(), refresh = vi.fn(async () => undefined);
  const snapshot = { project: { id: 'garden', name: 'Garden', createdAt: stamp, path: '.' }, columns: [], cards: [card], agents: [claude, codex],
    sessions: [{ id: 'first', cardId: card.id, projectId: 'garden', agentId: claude.id, state, exitCode: state === 'exited' ? 0 : null }], workflows: [], notes: [], queue: { state: 'off' }, runPause: { state: 'active' } } as unknown as ProjectSnapshot;
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><CardTalk snapshot={snapshot} card={card} refresh={refresh} onShown={onShown} /></UiLanguageContext.Provider>));
  const close = async () => { await act(async () => root.unmount()); host.remove(); };
  cleanup.push(close);
  const field = () => host.querySelector('textarea');
  return {
    ...studio, card, host, onShown, refresh, close, field, set: (next: Partial<CardConversation>) => { now = { ...now, ...next }; },
    shown: () => !host.querySelector<HTMLElement>(':scope > div')!.hidden,
    type: (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field()!.dispatchEvent(new Event('input', { bubbles: true }));
    }),
    enter: (init: KeyboardEventInit = {}) => act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })); }),
    click: (name: string) => act(async () => { [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === name)!.click(); }),
  };
}

it('appears only where Claude Code has a conversation to go on with', async () => {
  for (const [data, shown] of [[{}, true], [{ route: 'wait', remembers: false }, true], [{ remembers: false }, false], [{ sessionId: null, route: 'start', remembers: false }, false],
    [{ agentId: codex.id }, false], [{ route: 'interactive', access: 'terminal', remembers: false }, false]] as Array<[Partial<CardConversation>, boolean]>) {
    const u = await open(data);
    expect([data, u.shown()]).toEqual([data, shown]);
    expect(u.onShown).toHaveBeenLastCalledWith(shown);
  }
});

it('asks before Enter can send a draft to another running session', async () => {
  const u = await open();
  expect(u.host.textContent).toContain('The fence stands.');
  await u.type('Paint it green');
  await u.enter({ shiftKey: true });
  await u.enter({ isComposing: true });
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  // Meanwhile somebody moved the card and its next run began.
  u.set({ token: 'moved', route: 'wait', sessionId: 'other' });
  await u.enter();
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  expect(u.field()!.value).toBe('Paint it green');
  await u.click('Weiter');
  await u.enter();
  expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', cardId: u.card.id, agentId: claude.id, token: 'moved', route: 'wait', useWorktree: true, text: 'Paint it green' });
  expect(u.field()!.value).toBe('');
  expect(u.refresh).toHaveBeenCalledOnce();
});

it.each([{ destinationToken: 'changed-profile' }, { route: 'continue' as const }])(
  'refuses a silent change of recipient or restart even for the same session (%j)', async next => {
    const u = await open({ route: 'wait', destinationToken: 'accepted' }, { state: 'running' });
    await u.type('Keep this idea');
    u.set({ token: 'updated', ...next });
    await u.enter();
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    expect(u.field()!.value).toBe('Keep this idea');
    expect(u.host.textContent).toContain('Weiter');
  });

it('asks again before a message reaches other rights or another folder', async () => {
  const u = await open();
  await u.type('Paint it green');
  u.set({ token: 'new-rights', access: 'read-only' });
  await u.enter();
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  expect(u.field()!.value).toBe('Paint it green');
  await u.click('Weiter');
  await u.enter();
  expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ token: 'new-rights' }));
});

it('keeps stop available for the same running session even when the thread cannot send', async () => {
  const u = await open({ route: 'blocked', blockedCode: 'workflow-required', remembers: false }, { state: 'running' });
  expect(u.shown()).toBe(true);
  expect(u.field()).toBeNull();
  await u.click('Diesen Lauf stoppen');
  expect(u.stopSession).toHaveBeenCalledExactlyOnceWith('first');
});

it('does not present an older run’s correction as queued for the current agent', async () => {
  const u = await open({ route: 'wait', waiting: { createdAt: stamp, text: 'Earlier', sessionId: 'old', matches: false } }, { state: 'running' });
  expect(u.host.textContent).toContain('Nicht gesendet');
  expect(u.host.textContent).not.toContain('Geht raus');
  await u.type('Later');
  await u.enter();
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  await u.click('Zurückholen');
  expect(u.field()!.value).toBe('Earlier\n\nLater');
});

it('cancels a pending status check on stop without starting a new run or losing the draft', async () => {
  const u = await open({ route: 'wait', remembers: false }, { state: 'running' });
  await u.type('Keep this idea');
  let doneReading!: (data: CardConversation) => void;
  u.cardConversation.mockImplementationOnce(() => new Promise(resolve => { doneReading = resolve; }));
  await u.enter();
  expect(doneReading).toBeTypeOf('function');
  await u.click('Diesen Lauf stoppen');
  expect(u.stopSession).toHaveBeenCalledExactlyOnceWith('first');
  await act(async () => doneReading(done(u.card.id)));
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  expect(u.field()!.value).toBe('Keep this idea');
});

it('keeps both messages when taking one back would truncate the current draft', async () => {
  const u = await open({ route: 'wait', waiting: { text: 'a'.repeat(3990), createdAt: stamp } }, { state: 'running' });
  await u.type('Keep this sentence');
  await u.click('Zurückholen');
  expect(u.takeBackCardMessage).not.toHaveBeenCalled();
  expect(u.host.textContent).toContain('Beide Texte passen nicht');
  expect(u.field()!.value).toBe('Keep this sentence');
});

it('shows a waiting message, gives it back into the field and stops the run', async () => {
  const u = await open({ route: 'wait', remembers: false, waiting: { text: 'Paint it green', createdAt: stamp } }, { state: 'running' });
  expect(u.host.textContent).toContain('Geht raus, sobald der Agent fertig ist');
  await u.type('and the gate');
  expect([...u.host.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['Zurückholen', 'Diesen Lauf stoppen', 'Nach dem Lauf senden']);
  await u.click('Diesen Lauf stoppen');
  expect(u.stopSession).toHaveBeenCalledExactlyOnceWith('first');
  await u.click('Zurückholen');
  expect(u.field()!.value).toBe('Paint it green\n\nand the gate');
  expect(u.host.querySelector('.work-waiting')).toBeNull();
});

it('says that a message was not sent after a stop, and keeps the field while the run is being saved', async () => {
  const waiting = { text: 'Paint it green', createdAt: stamp };
  const saving = await open({ route: 'blocked', blockedCode: 'git-recording', remembers: false, waiting });
  expect(saving.field()).not.toBeNull();
  expect(saving.host.textContent).toContain('Geht raus, sobald der Agent fertig ist');
  expect(saving.host.textContent).not.toContain('Git-Stand');
  const stopped = await open({ route: 'blocked', blockedCode: 'process-stopping', remembers: false, waiting }, { state: 'stopped' });
  expect(stopped.host.textContent).toContain('Nicht gesendet');
});

it('waits with a message until the ended run is saved', async () => {
  vi.useFakeTimers();
  const u = await open({ route: 'blocked', blockedCode: 'git-recording', remembers: false, turns: [{ id: 'old', text: 'Before', createdAt: stamp, sessionId: 'first', agentId: claude.id, delivery: 'started', state: 'exited', reply: 'Done.', revisionId: null }] });
  await u.type('Paint it green');
  await u.enter();
  expect(u.sendCardMessage).not.toHaveBeenCalled();
  u.set({ route: 'continue', blockedCode: null, remembers: true, token: 'saved' });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ token: 'saved', route: 'continue' }));
});

it('keeps an unsent text when the card is closed or sending fails', async () => {
  const u = await open();
  await u.type('Paint it green');
  u.sendCardMessage.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:sendCardMessage': Error: Projektkapazität erreicht: 2 von 2 Plätzen belegt."));
  await u.enter();
  expect(u.host.querySelector('[role=alert]')?.textContent).toContain('Projektkapazität erreicht');
  await u.close();
  const again = await open({}, { card: u.card });
  expect(again.field()!.value).toBe('Paint it green');
});

it('shows the first answer above the messages, and says when the conversation is gone', async () => {
  const u = await open({ remembers: false, opening: { text: 'The fence stands.', sessionId: 'first', agentId: claude.id }, latestReply: 'It is green.',
    turns: [{ id: 'turn', text: 'Paint it green', createdAt: stamp, sessionId: 'second', agentId: claude.id, delivery: 'started', state: 'exited', reply: 'It is green.', revisionId: null }], sessionId: 'second' }, { language: 'en' });
  const words = u.host.querySelector('.work-thread-log')!.textContent!;
  expect(words.indexOf('The fence stands.')).toBeLessThan(words.indexOf('Paint it green'));
  expect(words.match(/It is green\./g)).toHaveLength(1);
  expect(words).not.toContain('Run ended');
  expect(u.host.textContent).toContain('Claude Code no longer has the earlier conversation.');
});

it('shows the newest message as soon as the log can be seen, also when the card opens on another tab', async () => {
  let height = 0, resized = () => undefined as void;
  vi.stubGlobal('ResizeObserver', class { constructor(call: () => void) { resized = call; } observe() { /* Called by hand. */ } disconnect() { /* Nothing to end. */ } });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height && 420);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
  cleanup.push(async () => { vi.restoreAllMocks(); });
  const u = await open(), log = u.host.querySelector('[role="log"]')!;
  expect(log.scrollTop).toBe(0);
  height = 900;
  resized();
  expect(log.scrollTop).toBe(900);
  // From then on the person decides what to look at.
  log.scrollTop = 100;
  resized();
  expect(log.scrollTop).toBe(100);
});

it('says that a run was cut off because the app was closed, and lets the person write on', async () => {
  const u = await open({ interrupted: true, turns: [{ id: 'a', text: 'Paint it green', createdAt: stamp, sessionId: 'first', agentId: claude.id, delivery: 'started', state: 'interrupted', reply: null, revisionId: null }] }, { state: 'failed' });
  expect(u.host.textContent).toContain('Unterbrochen');
  expect(u.host.querySelector('[role="status"]')!.textContent).toBe('Branchloom wurde geschlossen, bevor der Agent fertig war.');
  await u.type('Go on');
  await u.enter();
  expect(u.sendCardMessage).toHaveBeenCalledOnce();
});
