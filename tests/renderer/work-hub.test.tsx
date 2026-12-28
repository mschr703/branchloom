// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardConversationBlockCodes, type CardConversation, type CardConversationKey, type SendCardMessageInput } from '../../src/shared/card-conversation';
import type { AgentPreset, Card, ProjectSnapshot } from '../../src/shared/types';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import { WorkHub, type WorkTarget } from '../../src/renderer/components/WorkHub';
import { workBlockedText } from '../../src/renderer/components/work-chat-copy';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { briefRequest, searchWorkCards, suggestedCards } from '../../src/renderer/work-target';

const projectId = 'project', stamp = '2026-01-01T10:00:00.000Z';
const card: Card = { id: 'aabbcc-01', projectId, columnId: 'todo', title: 'Konto anlegen', description: 'Existing task',
  priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp,
  archivedAt: null, assigneeMemberId: null };
const second = { ...card, id: 'aabbdd-02', title: 'Konto löschen' };
const agent: AgentPreset = { id: 'agent', name: 'Local agent', enabled: true, model: null, kind: 'codex', command: 'codex', args: [] };
const first: CardConversation = { projectId, cardId: card.id, agentId: agent.id, token: 'first', sessionId: null,
  checkout: 'project', access: 'workspace', route: 'start', blockedCode: null, blockedReason: null, pendingRevisionId: null,
  turns: [], latestReply: null, truncated: false };
const running: CardConversation = { ...first, route: 'prepare', checkout: 'worktree', sessionId: 'latest', token: 'live' };
const event: AgentFeedItem = { id: 'event', projectId, cardId: card.id, cardTitle: card.title, source: 'local',
  state: 'finished', agentName: agent.name, at: stamp, label: 'Finished', sessionId: 'latest', report: 'Saved check', checks: 'QA ok' };
const column = { id: 'todo', projectId, name: 'To Do', autoStart: false, position: 0, agentId: agent.id, model: null, effort: null };
const board: ProjectSnapshot = {
  project: { id: projectId, name: 'Test', createdAt: stamp, path: '.' },
  columns: [{ ...column, id: 'auto', name: 'Auto', autoStart: true }, column],
  cards: [card, second, { ...card, id: 'aabbff', title: 'Old', archivedAt: stamp }, { ...card, id: 'aabbee', title: 'Other', projectId: 'other' }],
  agents: [agent], sessions: [], workflows: [], notes: [],
  queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { projectId, state: 'active', requestedAt: null, running: [] },
};

type Props = ComponentProps<typeof WorkHub>;
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const studio = {
    cardWorkspace: vi.fn(async (cardId: string) => ({ cardId, repository: true, own: true, existing: false, branches: [],
      choice: { folder: null, baseRef: null }, baseMissing: null as string | null })),
    cardConversation: vi.fn(async (key: CardConversationKey) => ({ ...first, cardId: key.cardId, agentId: key.agentId || agent.id })),
    sendCardMessage: vi.fn(async (_input: SendCardMessageInput) => running),
    createConversationCard: vi.fn(), stopSession: vi.fn(async () => undefined),
    teamBoard: vi.fn(), setProjectRunPause: vi.fn(async () => undefined),
  };
  vi.stubGlobal('studio', studio);
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  cleanup.push(async () => { await act(async () => root.unmount()); mount.remove(); });
  const actions = {
    onTarget: vi.fn((target?: WorkTarget) => { props.target = target; render(); }),
    onAsk: vi.fn((_text: string, _run?: { cardId: string; sessionId: string }) => true), onTeam: vi.fn(() => true), onTime: vi.fn(() => true),
    onCard: vi.fn(), onProject: vi.fn(), onRun: vi.fn(), refresh: vi.fn(async () => undefined),
  };
  const props: Props = { ...actions, active: true, snapshot: board, items: [], children: <p>Overview</p> };
  function render() { root.render(<UiLanguageContext.Provider value={language}><WorkHub {...props} /></UiLanguageContext.Provider>); }
  const show = async (update: Partial<Props> = {}) => act(async () => { Object.assign(props, update); render(); });
  const find = (label: string) => [...mount.querySelectorAll('button')]
    .find(node => (node.getAttribute('aria-label') || node.textContent?.trim()) === label);
  const button = (label: string) => {
    const node = find(label);
    if (!node) throw Error('Missing button ' + label + ' in ' + mount.textContent);
    return node;
  };
  const click = async (label: string) => act(async () => button(label).click());
  const field = () => mount.querySelector('textarea')!;
  const enter = async (init: KeyboardEventInit = {}) => act(async () => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
  });
  const type = async (value: string, node: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement = field()) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  const toggle = async (selector = '.work-consent input') => act(async () => mount.querySelector<HTMLInputElement>(selector)!.click());
  return { ...studio, ...actions, show, mount, find, button, click, field, type, enter, toggle };
}

describe('choosing where to work', () => {
  it('drops the previous status filter when a notice reopens chat but keeps unsent text', async () => {
    const hub = fixture();
    await hub.show({ children: request => <output>{request?.kind ?? 'all'}</output> });
    await hub.type('Was läuft gerade?'); await hub.enter();
    expect(hub.mount.querySelector('output')!.textContent).toBe('active');
    await hub.type('Keep this draft.');
    await hub.show({ active: false });
    await hub.show({ active: true, items: [event] });
    expect(hub.mount.querySelector('output')!.textContent).toBe('all');
    expect(hub.field().value).toBe('Keep this draft.');
  });

  it('opens a factual brief without spending a model call or starting work', async () => {
    const hub = fixture();
    await hub.show({ children: request => <output>{request?.kind}</output> });
    for (const [text, kind] of [['Was hab ich verpasst?', 'missed'], ['What’s running?', 'active'],
      ['Was ist blockiert?', 'attention'], ['我错过了什么？', 'missed'], ['Qu’ai-je manqué ?', 'missed'],
      ['Кто сейчас работает?', 'active']] as const) {
      await hub.type(text); await hub.enter();
      expect(hub.mount.querySelector('output')!.textContent).toBe(kind);
      expect(hub.field().value).toBe('');
    }
    expect(hub.onAsk).not.toHaveBeenCalled();
    expect(hub.onTeam).not.toHaveBeenCalled();
    expect(hub.sendCardMessage).not.toHaveBeenCalled();
    expect(hub.createConversationCard).not.toHaveBeenCalled();
    expect(briefRequest('Was läuft gerade bei #aabbcc?')).toBeUndefined();
    expect(briefRequest('Was habe ich verpasst? Starte jetzt die Korrektur.')).toBeUndefined();
  });
  it('prefers explicit IDs and exact titles, keeping ambiguous matches for selection', () => {
    const cards = [card, second];
    expect(suggestedCards(cards, 'Bitte KONTO ANLEGEN!')).toEqual([card]);
    expect(suggestedCards(cards, '#AABBDD: Konto anlegen')).toEqual([second]);
    expect(suggestedCards(cards, 'Konto anlegen #ffff')).toEqual([]);
    expect(suggestedCards(cards, 'Ändere #aabb.')).toEqual(cards);
    expect(suggestedCards(cards, 'Konto ändern')).toEqual(cards);
    expect(suggestedCards(cards, 'Unterkonten ändern')).toEqual([]);
    expect(searchWorkCards(cards, '＃ＡＡＢＢＣＣ')).toEqual([card]);
    expect(searchWorkCards(cards, 'LÖSCH')).toEqual([second]);
  });

  it('opens a unique task as an editable draft and never starts work on routing, plain Enter or IME input', async () => {
    const u = fixture();
    await u.show();
    const text = 'Konto anlegen vereinfachen';
    await u.type(text);
    await u.enter({ shiftKey: true });
    await u.enter({ isComposing: true });
    expect(u.cardConversation).not.toHaveBeenCalled();
    await u.enter();
    expect(u.onTarget).toHaveBeenCalledExactlyOnceWith({ cardId: card.id, text });
    expect(u.cardConversation).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: card.id, agentId: '' });
    expect(u.field().value).toBe(text);
    await u.enter();
    await u.enter({ ctrlKey: true, isComposing: true });
    await u.enter({ ctrlKey: true, repeat: true });
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.enter({ ctrlKey: true });
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: card.id, agentId: agent.id,
      token: first.token, route: 'start', text, useWorktree: true });
    expect(u.refresh).toHaveBeenCalledOnce();
    expect(u.field().value).toBe('');
  });

  it('separates questions, queue-time requests and ambiguous cards, excluding archived and foreign rows', async () => {
    const u = fixture();
    await u.show();
    await u.type('Was ist mit #aabbcc?');
    await u.click('Weiter');
    expect(u.mount.querySelectorAll('.work-results button')).toHaveLength(1);
    expect(u.onTarget).not.toHaveBeenCalled();
    u.onAsk.mockReturnValueOnce(false);
    await u.click('Privat fragen');
    expect(u.field().value).toBe('Was ist mit #aabbcc?');
    await u.click('Privat fragen');
    expect(u.onAsk).toHaveBeenLastCalledWith('Was ist mit #aabbcc?');
    await u.type('Arbeite bis 20 Uhr');
    await u.enter();
    expect(u.onTime).toHaveBeenCalledExactlyOnceWith('Arbeite bis 20 Uhr');
    await u.type('Bitte #aabb ändern');
    await u.enter();
    expect([...u.mount.querySelectorAll('.work-results bdi')].map(e => e.textContent)).toEqual([card.title, second.title]);
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    expect(u.createConversationCard).not.toHaveBeenCalled();
  });

  it('creates only after explicit preview, reuses the request after a failed reply and excludes automatic columns', async () => {
    const u = fixture();
    const created = { ...card, id: 'ff0000', title: 'Footer gestalten' };
    const delayed = deferred<Card>();
    u.createConversationCard.mockRejectedValueOnce(Error('lost receipt')).mockReturnValueOnce(delayed.promise);
    await u.show();
    await u.type(created.title);
    await u.enter();
    await u.click('Neue Aufgabe');
    expect([...u.mount.querySelectorAll('option')].map(o => o.value)).toEqual(['todo']);
    await u.enter();
    expect(u.createConversationCard).not.toHaveBeenCalled();
    await u.click('Karte anlegen');
    expect(u.field().value).toBe(created.title);
    const request = u.createConversationCard.mock.calls[0]![0];
    expect(request).toEqual({ projectId, columnId: column.id, requestId: expect.any(String), text: created.title });
    await act(async () => { u.button('Karte anlegen').click(); u.button('Karte anlegen').click(); });
    expect(u.createConversationCard).toHaveBeenCalledTimes(2);
    expect(u.createConversationCard).toHaveBeenLastCalledWith(request);
    await u.show({ snapshot: { ...board, cards: [created, ...board.cards] } });
    await act(async () => delayed.resolve(created));
    expect(u.onTarget).toHaveBeenCalledExactlyOnceWith({ cardId: created.id, text: created.title });
    expect(u.field().value).toBe(created.title);
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('disables new tasks for an active queue and requests a safe project pause separately', async () => {
    const u = fixture();
    await u.show({ snapshot: { ...board, queue: { ...board.queue, state: 'running' } } });
    await u.type('Footer gestalten');
    await u.enter();
    await u.click('Neue Aufgabe');
    expect(u.button('Karte anlegen').disabled).toBe(true);
    await u.click('Projekt sicher anhalten');
    expect(u.setProjectRunPause).toHaveBeenCalledExactlyOnceWith({ projectId, paused: true });
    expect(u.stopSession).not.toHaveBeenCalled();
    expect(u.createConversationCard).not.toHaveBeenCalled();
  });

  it('moves a private cloud question only to the private composer and keeps it when navigation fails', async () => {
    const u = fixture();
    const onPrivate = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    u.teamBoard.mockResolvedValue({ cards: [] });
    await u.show({ snapshot: null, team: { workspaceId: 'team', projectId, expectedMemberId: 'member' }, onPrivate });
    await u.type('Synthetic private question?');
    await u.enter();
    expect(u.find('Im Team besprechen')).toBeTruthy();
    await u.click('Privat fragen');
    expect(u.field().value).toBe('Synthetic private question?');
    await u.click('Privat fragen');
    expect(u.field().value).toBe('');
    expect(onPrivate).toHaveBeenLastCalledWith('Synthetic private question?');
    expect(u.onAsk).not.toHaveBeenCalled();
    expect(u.onTeam).not.toHaveBeenCalled();
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('requires an authorized team board, keeps rejected drafts and routes only to the current team run', async () => {
    const u = fixture();
    const team = { workspaceId: 'team', projectId, expectedMemberId: 'member' };
    const current: AgentFeedItem = { ...event, source: 'team', runId: 'team-run' };
    u.teamBoard.mockRejectedValueOnce(Error('access denied')).mockResolvedValue({ cards: [card] });
    await u.show({ snapshot: null, team, items: [event, { ...current, projectId: 'other', runId: 'wrong-project' },
      { ...current, superseded: true, runId: 'older' }, current] });
    await u.type('Konto anlegen');
    await u.enter();
    expect(u.teamBoard).toHaveBeenCalledExactlyOnceWith(team);
    expect(u.mount.querySelector('.work-results button')).toBeNull();
    expect(u.mount.querySelector('[role=alert]')?.textContent).toContain('Zugriff');
    expect(u.find('Neue Aufgabe')).toBeUndefined();
    await u.click('Karte wählen');
    expect(u.mount.querySelector('.work-results bdi')?.textContent).toBe(card.title);
    u.onTeam.mockReturnValueOnce(false);
    await act(async () => u.mount.querySelector<HTMLButtonElement>('.work-results button')!.click());
    expect(u.onTeam).toHaveBeenLastCalledWith(card.id, card.title, 'team-run');
    expect(u.field().value).toBe(card.title);
    await act(async () => u.mount.querySelector<HTMLButtonElement>('.work-results button')!.click());
    expect(u.field().value).toBe('');
    expect(u.cardConversation).not.toHaveBeenCalled();
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('does not navigate away from a newer target when the previous card creation finishes late', async () => {
    const u = fixture();
    const delayed = deferred<Card>();
    u.createConversationCard.mockReturnValueOnce(delayed.promise);
    await u.show();
    await u.type('Footer gestalten');
    await u.enter();
    await u.click('Neue Aufgabe');
    await u.click('Karte anlegen');
    await u.show({ target: { cardId: second.id, text: 'Keep my new draft' } });
    await act(async () => delayed.resolve({ ...card, id: 'ccffff', title: 'Footer gestalten' }));
    expect(u.onTarget).not.toHaveBeenCalled();
    expect(u.field().value).toBe('Keep my new draft');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });
});

describe('card thread scope and delivery', () => {
  it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('shows a distinct localized explanation in %s for every blocked route', async language => {
    vi.useFakeTimers();
    const u = fixture(language);
    const messages = new Set<string>();
    for (const blockedCode of cardConversationBlockCodes) {
      u.cardConversation.mockResolvedValueOnce({ ...running, route: 'blocked', blockedCode, blockedReason: 'Internal diagnostic' });
      await u.show({ target: { cardId: card.id }, items: [{ ...event, id: blockedCode }] });
      const message = workBlockedText(language, blockedCode);
      expect(message).not.toBe(workBlockedText(language, null));
      expect(u.mount.querySelector('[role=status]')?.textContent).toContain(message);
      expect(u.mount.textContent).not.toContain('Internal diagnostic');
      expect(u.field()).toBeNull();
      messages.add(message);
    }
    expect(messages.size).toBe(cardConversationBlockCodes.length);
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('only polls temporary blocked codes, ignoring diagnostic wording and never sending a draft on recovery', async () => {
    vi.useFakeTimers();
    const u = fixture('en');
    u.cardConversation.mockResolvedValueOnce({ ...running, route: 'blocked', blockedCode: 'process-stopping', blockedReason: null })
      .mockResolvedValueOnce({ ...running, route: 'blocked', blockedCode: 'git-recording', blockedReason: 'Changed diagnostic' })
      .mockResolvedValueOnce({ ...running, route: 'blocked', blockedCode: 'run-unverified', blockedReason: 'Recording the Git result.' })
      .mockResolvedValue({ ...running, route: 'continue' });
    await u.show({ target: { cardId: card.id, text: 'Keep my draft' } });
    expect(u.mount.textContent).toContain('Waiting for the local process to stop');
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.mount.textContent).toContain('Recording Git state');
    await act(async () => { await vi.advanceTimersByTimeAsync(8800); });
    expect(u.cardConversation).toHaveBeenCalledTimes(3);
    expect(u.mount.textContent).toContain('The last run could not be verified');
    await u.click('Reload');
    expect(u.field().value).toBe('Keep my draft');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('keeps the project guard dirty across hidden hub and card drafts, clearing it on unmount', async () => {
    const u = fixture();
    const onDraftChange = vi.fn();
    await u.show({ onDraftChange });
    expect(onDraftChange).toHaveBeenLastCalledWith(false);
    await u.type('A question');
    await u.show({ active: false });
    expect(onDraftChange).toHaveBeenLastCalledWith(true);
    await u.show({ active: true });
    await u.type('');
    expect(onDraftChange).toHaveBeenLastCalledWith(false);
    await u.show({ target: { cardId: card.id, text: 'Keep this' } });
    await u.show({ target: { cardId: second.id } });
    await u.show({ active: false });
    expect(onDraftChange).toHaveBeenLastCalledWith(true);
    await cleanup.pop()!();
    expect(onDraftChange).toHaveBeenLastCalledWith(false);
  });

  it.each(['prepare', 'interactive'] as const)('does not turn a %s draft into a new start when the same run finishes', async route => {
    vi.useFakeTimers();
    const u = fixture();
    const finished: CardConversation = { ...running, route: 'continue', token: 'finished' };
    u.cardConversation.mockResolvedValueOnce({ ...running, route, access: route === 'interactive' ? 'terminal' : 'workspace' })
      .mockResolvedValue(finished);
    await u.show({ target: { cardId: card.id } });
    await u.type('Change heading');
    await u.toggle();
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.button('Folgeauftrag starten').disabled).toBe(true);
    await u.type('Change heading again');
    await u.enter({ ctrlKey: true });
    await u.show({ active: false });
    await u.show({ active: true });
    expect(u.field().value).toBe('Change heading again');
    expect(u.button('Folgeauftrag starten').disabled).toBe(true);
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Weiter');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Folgeauftrag starten');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      route: 'continue', text: 'Change heading again', token: finished.token,
    }));
  });

  it('requires review when another run replaces the first one seen on a board target', async () => {
    vi.useFakeTimers();
    const u = fixture();
    u.cardConversation.mockResolvedValueOnce(running)
      .mockResolvedValue({ ...running, sessionId: 'replacement', token: 'replacement-token' });
    await u.show({ target: { cardId: card.id } });
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.button('Diesen Lauf stoppen').disabled).toBe(true);
    await u.type('Edit this card');
    await u.toggle();
    await u.enter({ ctrlKey: true });
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Weiter');
    expect(u.button('Diesen Lauf stoppen').disabled).toBe(false);
    expect(u.button('Änderung vormerken').disabled).toBe(false);
    u.cardConversation.mockResolvedValue({ ...running, sessionId: 'replacement', token: 'new-title' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.button('Diesen Lauf stoppen').disabled).toBe(false);
    expect(u.button('Änderung vormerken').disabled).toBe(true);
    await u.click('Diesen Lauf stoppen');
    expect(u.stopSession).toHaveBeenCalledExactlyOnceWith('replacement');
  });

  it('retains the original agent binding on reopening a draft for a card without a run', async () => {
    const u = fixture();
    const another = { ...agent, id: 'another', name: 'Another agent' };
    const target = { cardId: card.id, text: 'Check the dialog' };
    await u.show({ target });
    await u.show({ target: { cardId: second.id } });
    u.cardConversation.mockResolvedValue({ ...first, agentId: another.id, token: 'changed-agent' });
    await u.show({ target: { cardId: card.id }, snapshot: { ...board, agents: [another] } });
    expect(u.field().value).toBe(target.text);
    await u.enter({ ctrlKey: true });
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Weiter');
    await u.click('Auftrag starten');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      agentId: another.id, token: 'changed-agent', text: target.text,
    }));
  });

  it('offers the saved task in a project without Git, starting only on an explicit click', async () => {
    const u = fixture();
    u.cardWorkspace.mockResolvedValue({ cardId: card.id, own: false, repository: false, existing: false, branches: [],
      baseMissing: null, choice: { folder: null, baseRef: null } });
    await u.show({ target: { cardId: card.id } });
    expect(u.mount.textContent).toContain('Ohne Git ist nur der Projektordner verfügbar.');
    expect(u.mount.querySelector<HTMLInputElement>('.work-agent input')?.checked).toBe(false);
    await u.enter({ ctrlKey: true });
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await act(async () => { u.button('Auftrag starten').click(); u.button('Auftrag starten').click(); });
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      useWorktree: false, cardId: card.id, text: 'Führe die gespeicherte Aufgabe dieser Karte aus.',
    }));
  });

  it('keeps an unavailable worktree selected until the user chooses the project folder', async () => {
    const u = fixture();
    u.cardWorkspace.mockResolvedValue({ cardId: card.id, repository: true, own: true, existing: false,
      baseMissing: 'HEAD', choice: { folder: null, baseRef: null }, branches: [] });
    await u.show({ target: { cardId: card.id, text: 'Build the shop' } });
    expect(u.mount.textContent).toContain('fehlt der erste Commit');
    expect(u.button('Auftrag starten').disabled).toBe(true);
    await u.click('Direkt im Projektordner arbeiten');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Auftrag starten');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ useWorktree: false, text: 'Build the shop' }));
  });

  it('checks Studio permissions and the game before sending without changing the agent or losing the draft', async () => {
    const u = fixture();
    const studio = { projectId, open: [{ key: 'other', name: 'Elsewhere', saved: true }], state: 'elsewhere', codex: false,
      place: { key: 'island', name: 'Island' } };
    Object.assign(window.studio, { cardStudio: async (scope: object) => ({ ...scope, uses: true }), projectStudio: async () => ({ ...studio }) });
    await u.show({ target: { cardId: card.id, text: 'Build the shop' } });
    expect(u.mount.textContent).toContain('Freigabe von Codex');
    expect(u.button('Auftrag starten').disabled).toBe(true);
    studio.codex = true;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(u.mount.textContent).toContain('Erwartet wird „Island“. In Studio ist „Elsewhere“ geöffnet.');
    expect(u.button('Auftrag starten').disabled).toBe(true);
    studio.state = 'ready';
    await u.click('Erneut prüfen');
    expect(u.field().value).toBe('Build the shop');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
    await u.click('Mit Local agent in Studio starten');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: agent.id, expectedStudioKey: 'island' }));
  });

  it('clears only a confirmed send after closing the thread, without navigating away from a newer draft', async () => {
    const u = fixture();
    const delayed = deferred<CardConversation>();
    u.sendCardMessage.mockReturnValueOnce(delayed.promise);
    await u.show({ target: { cardId: card.id, text: 'Start once' } });
    await u.click('Auftrag starten');
    await u.show({ active: false });
    await u.show({ active: true });
    expect(u.find('Auftrag starten')).toBeUndefined();
    await u.show({ target: { cardId: second.id, text: 'Keep this instead' } });
    await act(async () => delayed.resolve(running));
    expect(u.onTarget).not.toHaveBeenCalled();
    expect(u.field().value).toBe('Keep this instead');
    u.cardConversation.mockResolvedValueOnce(running);
    await u.show({ target: { cardId: card.id } });
    expect(u.field().value).toBe('');
    expect(u.sendCardMessage).toHaveBeenCalledOnce();
    expect(u.refresh).toHaveBeenCalledOnce();
  });

  it('keeps the draft when the reply does not confirm a session', async () => {
    const u = fixture();
    u.sendCardMessage.mockResolvedValueOnce(first);
    await u.show({ target: { cardId: card.id, text: 'Keep until confirmed' } });
    await u.click('Auftrag starten');
    expect(u.field().value).toBe('Keep until confirmed');
    expect(u.mount.textContent).toContain('Der Start ist unbestätigt');
    await u.click('Neu laden');
    expect(u.sendCardMessage).toHaveBeenCalledOnce();
    expect(u.field().value).toBe('Keep until confirmed');
  });

  it('keeps a hidden draft if a late receipt belongs to a different card', async () => {
    const u = fixture();
    const delayed = deferred<CardConversation>();
    u.sendCardMessage.mockReturnValueOnce(delayed.promise);
    await u.show({ target: { cardId: card.id, text: 'Keep until confirmed' } });
    await u.click('Auftrag starten');
    await u.show({ active: false });
    await act(async () => delayed.resolve({ ...running, cardId: second.id }));
    await u.show({ active: true });
    expect(u.field().value).toBe('Keep until confirmed');
    expect(u.refresh).not.toHaveBeenCalled();
  });

  it('guards a pending change sent without a typed draft until the receipt arrives while hidden', async () => {
    const u = fixture();
    const onDraftChange = vi.fn();
    const delayed = deferred<CardConversation>();
    u.cardConversation.mockResolvedValueOnce({ ...running, route: 'continue', token: 'finished', pendingRevisionId: 'revision' });
    u.sendCardMessage.mockReturnValueOnce(delayed.promise);
    await u.show({ target: { cardId: card.id }, onDraftChange });
    expect(onDraftChange).toHaveBeenLastCalledWith(false);
    await u.click('Folgeauftrag starten');
    await u.show({ active: false });
    expect(onDraftChange).toHaveBeenLastCalledWith(true);
    await act(async () => delayed.resolve(running));
    expect(onDraftChange).toHaveBeenLastCalledWith(false);
    expect(u.onTarget).not.toHaveBeenCalled();
  });

  it('keeps unsent drafts on their own cards and prevents a new message from replacing one', async () => {
    const u = fixture();
    await u.show({ target: { cardId: card.id, text: 'Draft one' } });
    await u.type('Edited draft');
    await u.show({ target: { cardId: second.id, text: 'Draft two' } });
    expect(u.field().value).toBe('Draft two');
    await u.click('Zurück zum Überblick');
    await u.type('Bitte #aabbcc ändern');
    await u.enter();
    expect(u.mount.querySelector('[role=alert]')?.textContent).toContain('Entwurf');
    expect(u.field().value).toBe('Bitte #aabbcc ändern');
    await u.type('');
    await u.click('Karte wählen');
    await u.type('#aabbcc', u.mount.querySelector('input')!);
    await act(async () => u.mount.querySelector<HTMLButtonElement>('.work-results button')!.click());
    expect(u.field().value).toBe('Edited draft');
    await u.show({ target: { cardId: second.id } });
    expect(u.field().value).toBe('Draft two');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('drops late reads across card switches and denies mismatched responses, archived or foreign targets', async () => {
    const u = fixture();
    const delayed = deferred<CardConversation>();
    u.cardConversation.mockReturnValueOnce(delayed.promise);
    await u.show({ target: { cardId: card.id, text: 'A' } });
    await u.show({ target: { cardId: second.id, text: 'B' } });
    await act(async () => delayed.resolve({ ...running, latestReply: 'Unrelated report' }));
    expect(u.mount.textContent).not.toContain('Unrelated report');
    expect(u.field().value).toBe('B');
    u.cardConversation.mockResolvedValueOnce({ ...first, projectId: 'other', latestReply: 'Foreign report' });
    await u.show({ target: { cardId: card.id } });
    expect(u.mount.textContent).not.toContain('Foreign report');
    expect(u.mount.querySelector('[role=alert]')).toBeTruthy();
    expect(u.field()).toBeNull();
    for (const cardId of ['aabbff', 'aabbee']) {
      await u.show({ target: { cardId } });
      expect(u.field()).toBeNull();
    }
    expect(u.cardConversation).toHaveBeenCalledTimes(3);
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('offers the only eligible Codex explicitly and reconfirms full rights after changing checkout or text', async () => {
    const u = fixture();
    u.cardConversation.mockResolvedValueOnce({ ...first, route: 'blocked', agentId: 'other', blockedCode: 'agent-unavailable', blockedReason: 'Choose Codex.' })
      .mockResolvedValue({ ...first, access: 'full', token: 'full' });
    await u.show({ target: { cardId: card.id, text: 'Requested change' } });
    expect(u.field()).toBeNull();
    await u.type(agent.id, u.mount.querySelector('select')!);
    expect(u.cardConversation).toHaveBeenLastCalledWith({ projectId, cardId: card.id, agentId: agent.id });
    expect(u.button('Auftrag starten').disabled).toBe(true);
    expect(u.mount.textContent).toContain('Vollzugriff');
    await u.toggle();
    expect(u.button('Auftrag starten').disabled).toBe(false);
    await u.toggle('.work-agent input');
    expect(u.button('Auftrag starten').disabled).toBe(true);
    await u.toggle();
    await u.type('Edited request');
    expect(u.button('Auftrag starten').disabled).toBe(true);
    const delayed = deferred<CardConversation>();
    u.sendCardMessage.mockReturnValueOnce(delayed.promise);
    await u.toggle();
    await act(async () => { u.button('Auftrag starten').click(); u.button('Auftrag starten').click(); });
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: card.id, agentId: agent.id, token: 'full',
      text: 'Edited request', useWorktree: false, route: 'start' });
    await act(async () => delayed.resolve({ ...running, cardId: second.id }));
    expect(u.field().value).toBe('Edited request');
    expect(u.mount.querySelector('[role=alert]')).toBeTruthy();
    expect(u.refresh).not.toHaveBeenCalled();
  });

  it('adds only the visible card reference to private questions without a run', async () => {
    const u = fixture();
    await u.show({ target: { cardId: card.id, text: 'Which change?' }, items: [event] });
    await u.click('Privat fragen');
    expect(u.onAsk).toHaveBeenCalledExactlyOnceWith('Which change?\n#aabbcc · Konto anlegen');
  });

  it('defers stop and send for a stale feed target and passes the verified run separately from the question', async () => {
    const u = fixture();
    u.cardConversation.mockResolvedValue(running);
    await u.show({ target: { cardId: card.id, sessionId: 'previous', text: 'Review heading' },
      items: [{ ...event, sessionId: 'previous', checks: 'Old checks', report: 'Old report' }] });
    expect(u.mount.textContent).toContain('Lauf hat sich geändert');
    expect(u.mount.textContent).not.toContain('Old checks');
    await u.click('Warum?');
    expect(u.onAsk.mock.calls[0]![0]).not.toMatch(/Old checks|Old report/);
    await u.toggle();
    expect(u.button('Änderung vormerken').disabled).toBe(true);
    expect(u.button('Diesen Lauf stoppen').disabled).toBe(true);
    expect(u.stopSession).not.toHaveBeenCalled();
    await u.click('Weiter');
    await u.show({ items: [{ ...event, projectId: 'other', report: 'Wrong project' }, event] });
    await u.click('Privat fragen');
    expect(u.onAsk).toHaveBeenLastCalledWith('Review heading', { cardId: card.id, sessionId: 'latest' });
    await u.click('Lauf ansehen');
    expect(u.onRun).toHaveBeenCalledExactlyOnceWith('latest');
    await u.click('Diesen Lauf stoppen');
    expect(u.stopSession).toHaveBeenCalledExactlyOnceWith('latest');
    expect(u.sendCardMessage).not.toHaveBeenCalled();
  });

  it('confirms one-shot changes separately and starts a pending revision only on explicit follow-up after Git capture', async () => {
    vi.useFakeTimers();
    const u = fixture();
    const text = 'Use a smaller heading';
    const prepared: CardConversation = { ...running, token: 'saved', pendingRevisionId: 'revision', turns: [
      { id: 'entry', delivery: 'prepared', state: null, text, createdAt: stamp, sessionId: null, revisionId: 'revision', reply: null },
    ] };
    u.cardConversation.mockResolvedValueOnce(running).mockResolvedValue(prepared);
    u.sendCardMessage.mockResolvedValueOnce(prepared);
    await u.show({ target: { cardId: card.id, text } });
    expect(u.find('An Terminal senden')).toBeUndefined();
    expect(u.button('Änderung vormerken').disabled).toBe(true);
    expect(u.mount.textContent).toContain('Kartenbeschreibung');
    await u.toggle();
    await u.click('Änderung vormerken');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: card.id, agentId: agent.id, token: 'live',
      route: 'prepare', text, useWorktree: true });
    expect(u.mount.querySelector('[role=log]')?.textContent).toContain('Für den nächsten Start vorgemerkt');
    u.cardConversation.mockResolvedValueOnce({ ...prepared, route: 'blocked', blockedCode: 'git-recording', blockedReason: 'Recording the Git result. Refresh in a few seconds.' })
      .mockResolvedValue({ ...prepared, route: 'continue', token: 'finished' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.field()).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.field().value).toBe('');
    expect(u.button('Folgeauftrag starten').disabled).toBe(false);
    expect(u.sendCardMessage).toHaveBeenCalledOnce();
    await u.click('Folgeauftrag starten');
    expect(u.sendCardMessage).toHaveBeenLastCalledWith({ projectId, cardId: card.id, agentId: agent.id, token: 'finished',
      route: 'continue', useWorktree: true, text: 'Vorgemerkte Änderung jetzt umsetzen und prüfen.' });
  });

  it('requires fresh terminal readiness for one line and suppresses commands, duplicate reports and hidden polling', async () => {
    vi.useFakeTimers();
    const u = fixture();
    const reply = JSON.stringify({ summary: 'Synthetic result', tests: ['green'] });
    const terminal: CardConversation = { ...running, access: 'terminal', route: 'interactive', checkout: 'project', turns: [
      { id: 'entry', delivery: 'started', state: 'exited', text: 'Original request', createdAt: stamp, sessionId: 'latest', revisionId: null, reply },
    ], latestReply: reply, truncated: true };
    u.cardConversation.mockResolvedValue(terminal);
    await u.show({ target: { cardId: card.id, text: '/permissions' } });
    const log = u.mount.querySelector('[role=log]')!;
    expect(log.textContent?.match(/Synthetic result/g)).toHaveLength(1);
    expect(log.textContent).toContain('Tests — green');
    expect(log.textContent).toContain('Nur die letzten Nachrichten');
    expect(u.find('Änderung vormerken')).toBeUndefined();
    await u.toggle();
    expect(u.button('An Terminal senden').disabled).toBe(true);
    await u.type('Two\nlines');
    await u.toggle();
    expect(u.button('An Terminal senden').disabled).toBe(true);
    await u.type('One safe line');
    expect(u.button('An Terminal senden').disabled).toBe(true);
    await u.toggle();
    u.cardConversation.mockResolvedValue({ ...terminal, token: 'new-token' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(u.button('An Terminal senden').disabled).toBe(true);
    await u.toggle();
    await u.click('An Terminal senden');
    expect(u.sendCardMessage).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: card.id, agentId: agent.id,
      route: 'interactive', useWorktree: false, text: 'One safe line', token: 'new-token' });
    await u.show({ active: false });
    u.cardConversation.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(u.cardConversation).not.toHaveBeenCalled();
  });
});
