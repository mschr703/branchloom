// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManagerCardNotice } from '../../src/renderer/components/ManagerCardNotice';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { managerWatchText } from '../../src/renderer/components/manager-watch-language';
import { standstillPhrases } from '../../src/renderer/components/standstill-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Standstill } from '../../src/shared/standstill';
import type { WatchAction, WatchCard, WatchHint, WatchOrder, WatchOverview, WatchReport, WatchRequest } from '../../src/shared/manager-watch';
import type { AgentPreset, Card, ProjectSnapshot } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

vi.spyOn(document, 'hasFocus').mockReturnValue(true);
const agents: AgentPreset[] = [{ id: 'agent', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }];
const recipient = { key: 'key-1', name: 'Nora', kind: 'codex', model: null, effort: null };
const snapshot = { project: { id: 'project', name: 'Synthetic', path: '/synthetic', createdAt: '' }, columns: [], cards: [], agents, sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
const card = (cardId: string, title: string, state: WatchCard['state'], more: Partial<WatchCard> = {}): WatchCard => ({ cardId, title, state, reason: '', points: [], testFailed: false, ...more });
const report = (more: Partial<WatchReport> = {}): WatchReport => ({ id: 1, by: 'plan', startedAt: '2028-01-01T10:00:00.000Z', endedAt: '2028-01-01T10:01:00.000Z', state: 'done', cards: [], hints: [], actions: [], kept: {}, note: '', left: 0, withheld: [], problem: null, seen: false, ...more });
const order = (more: Partial<WatchOrder> = {}): WatchOrder => ({ goal: 'Schau, ob alles passt', everyHours: 3, level: 'click', state: 'on', question: null, until: '2028-01-08T10:00:00.000Z', nextAt: '2028-01-01T13:00:00.000Z', ...more });
const gaps = card('till', 'Till', 'gaps', { reason: 'No button on the phone.', points: [
  { criterionId: 'a', text: 'Button is green.', state: 'met', source: 'files', quote: 'color: green' },
  { criterionId: 'b', text: 'Works on the phone.', state: 'open', source: null, quote: '' },
  { criterionId: 'c', text: 'Is fast.', state: 'met', source: 'report', quote: 'It is fast' },
  { criterionId: 'd', text: 'Is loud.', state: 'unproven', source: null, quote: '' }] });

async function shown(first: Partial<WatchOverview> = {}, { language = 'de' as LanguagePreference, team = false, more = {} }: { language?: LanguagePreference; team?: boolean; more?: object } = {}) {
  let current: WatchOverview = { order: null, reports: [], paused: false, shared: false, ...first };
  const api = {
    workflowAgentSettings: vi.fn(async () => ({ agentId: 'agent', model: null, effort: null, recipient, codexStatus: 'found', claudeStatus: 'found' })), codexModels: vi.fn(async () => []),
    discussProject: vi.fn(async () => ({ answer: 'Aha.', sources: [], index: { projectId: 'project', indexedAt: null } })),
    managerWatch: vi.fn(async () => current),
    saveManagerWatch: vi.fn(async ({ goal, everyHours, level }: WatchRequest) => current = { ...current, order: order({ goal, everyHours, level }) }),
    startManagerCard: vi.fn(async () => { current = { ...current, reports: current.reports.map(item => ({ ...item, actions: item.actions.map(action => ({ ...action, state: 'running' as const })) })) }; }),
    stopManagerWatch: vi.fn(async () => current = { ...current, order: order({ state: 'off' }) }),
    lookManagerWatch: vi.fn(async () => current = { ...current, reports: [report({ id: 9, state: 'running', endedAt: null }), ...current.reports] }),
    readManagerWatch: vi.fn(async () => {}), eventNotices: vi.fn(async () => ({ preferences: { events: { report: { notify: false, sound: 'off' } } } })), saveEventNotices: vi.fn(async () => ({})), ...more,
  };
  const opened = vi.fn();
  const host = await show(language, api, <ProjectChat snapshot={team ? { ...snapshot, team: { workspaceId: 'w' } } as ProjectSnapshot : snapshot} onOpenCard={opened} />);
  return { host, api, opened };
}
const write = (host: HTMLElement, text: string) => act(async () => {
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const send = async (host: HTMLElement) => { await act(async () => { host.querySelector('.project-chat-compose')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text)!;

describe('ordering the manager to look', () => {
  it('turns a sentence in the chat into a form and only starts after a click', async () => {
    const { host, api } = await shown();
    await write(host, 'Schau alle 2 Stunden, ob die Kasse läuft');
    await send(host);
    expect(api.discussProject).not.toHaveBeenCalled();
    expect(api.saveManagerWatch).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>('.manager-watch textarea')!.value).toBe('Schau alle 2 Stunden, ob die Kasse läuft');
    expect(host.querySelector<HTMLSelectElement>('.manager-watch select')!.value).toBe('2');
    expect(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!.value).toBe('');
    expect(host.querySelector('.manager-watch')!.textContent).toContain('Nora');
    await act(async () => { button(host, 'Einschalten').click(); });
    expect(api.saveManagerWatch).toHaveBeenCalledWith({ projectId: 'project', goal: 'Schau alle 2 Stunden, ob die Kasse läuft', everyHours: 2, level: 'click', recipientKey: 'key-1', language: 'de' });
    expect(api.saveEventNotices).toHaveBeenCalledWith({ language: 'de', events: { report: { notify: true, sound: 'off' } } });
    expect(host.querySelector('.manager-watch')!.textContent).toContain('Schaut alle 2 Stunden nach');
  });

  it('sends the same sentence as an ordinary message when the person wants that', async () => {
    const { host, api } = await shown();
    await write(host, 'Schau alle 2 Stunden, ob die Kasse läuft');
    await act(async () => { button(host, 'Als normale Nachricht senden').click(); });
    expect(api.discussProject).toHaveBeenCalledOnce();
    expect(host.querySelector('.manager-watch')).toBeNull();
  });

  it('looks once without an order, stops and changes', async () => {
    const { host, api } = await shown();
    await press(host, '.manager-watch-open');
    await act(async () => { button(host, 'Nur jetzt nachschauen').click(); });
    expect(api.lookManagerWatch).toHaveBeenCalledWith({ projectId: 'project', recipientKey: 'key-1', language: 'de' });
    expect(host.querySelector('.manager-watch [role="status"]')!.textContent).toContain('schaut gerade nach');
    await clearShown();
    const on = await shown({ order: order() });
    expect(on.host.querySelector('.manager-watch-open')!.textContent).toBe('Alle 3 Stunden');
    await press(on.host, '.manager-watch-open');
    await act(async () => { button(on.host, 'Ausschalten').click(); });
    expect(on.api.stopManagerWatch).toHaveBeenCalledWith('project');
    expect(on.host.querySelector('.manager-watch-open')!.textContent).toBe('Regelmäßig nachschauen');
  });

  it('starts with a click for every new card, and says what changes when it may do more or less', async () => {
    const { host, api } = await shown();
    await press(host, '.manager-watch-open');
    const [, level] = host.querySelectorAll<HTMLSelectElement>('.manager-watch select');
    const choose = (value: string) => act(async () => { level!.value = value; level!.dispatchEvent(new Event('change', { bubbles: true })); });
    const means = () => host.querySelector('.manager-watch form [role="status"]')!.textContent!;
    expect([...level!.options].map(option => option.textContent)).toEqual(['Nur berichten', 'Karten anlegen, Start nach Klick', 'Völlig autonom']);
    expect(level!.value).toBe('click');
    expect(means()).toContain('Dort startet ein Agent erst nach deinem Klick.');
    await choose('report');
    expect(means()).toBe('Am Board ändert sich nichts.');
    await choose('auto');
    expect(means()).toBe('Er startet auch seine neuen Karten selbst und lässt bis zu dreimal nachbessern. Löschen, ins Projekt übernehmen und hochladen bleibt bei dir.');
    await act(async () => { button(host, 'Einschalten').click(); });
    expect(api.saveManagerWatch).toHaveBeenCalledWith(expect.objectContaining({ level: 'auto' }));
    expect(host.querySelector('.manager-watch-goal')!.textContent).toContain('Völlig autonom');
  });

  it('keeps an order from before to reports, and offers nothing else on a shared board', async () => {
    const { host, api } = await shown({ order: order({ level: 'report' }) });
    await press(host, '.manager-watch-open');
    await act(async () => { button(host, 'Ändern').click(); });
    expect(host.querySelectorAll<HTMLSelectElement>('.manager-watch select')[1]!.value).toBe('report');
    await clearShown();
    const both = await shown({ shared: true });
    await press(both.host, '.manager-watch-open');
    expect(both.host.querySelectorAll('.manager-watch select')).toHaveLength(1);
    expect(both.host.querySelector('.manager-watch')!.textContent).toContain('Hier arbeiten mehrere mit.');
    await act(async () => { button(both.host, 'Einschalten').click(); });
    expect(both.api.saveManagerWatch).toHaveBeenCalledWith(expect.objectContaining({ level: 'report' }));
    expect(api.saveManagerWatch).not.toHaveBeenCalled();
  });

  it('asks whether to go on after it has stopped', async () => {
    const { host, api } = await shown({ order: order({ state: 'asks', question: 'expired' }) });
    expect(host.querySelector('.manager-watch')!.textContent).toContain('Die sieben Tage sind um.');
    await act(async () => { button(host, 'Weiter nachschauen').click(); });
    expect(api.saveManagerWatch).toHaveBeenCalledWith(expect.objectContaining({ goal: 'Schau, ob alles passt', everyHours: 3 }));
  });

  it('shows why it was refused', async () => {
    const { host } = await shown({}, { more: { saveManagerWatch: vi.fn(async () => { throw new Error("Error invoking remote method 'studio:saveManagerWatch': Error: Say what the manager should look for."); }) } });
    await press(host, '.manager-watch-open');
    await act(async () => { button(host, 'Einschalten').click(); });
    expect(host.querySelector('.manager-watch [role="alert"]')!.textContent).toBe('Sag, worauf der Manager achten soll.');
  });

  it('is not offered in a team project yet', async () => {
    const { host, api } = await shown({}, { team: true });
    expect(host.querySelector('.manager-watch-open')).toBeNull();
    await write(host, 'Schau alle 2 Stunden, ob die Kasse läuft');
    await send(host);
    expect(host.querySelector('.manager-watch')).toBeNull();
    expect(api.discussProject).toHaveBeenCalledOnce();
  });
});

describe('what the manager reports', () => {
  it('says it in the chat, names evidence and what is only claimed, and marks it as read', async () => {
    const { host, api, opened } = await shown({ order: order(), reports: [report({ cards: [gaps, card('oven', 'Oven', 'fits', { reason: 'All there.' })],
      hints: [{ key: 'k', kind: 'question', cardId: 'dough', title: 'Dough', at: '' }], note: 'Nothing else.', left: 2, withheld: [{ id: 's', title: 'Secret' }] })] });
    const news = host.querySelector('.project-chat-turn.manager-news')!;
    expect(news.textContent).toContain('1 noch offen');
    expect(news.textContent).toContain('1 passt');
    // It is the beginning of the conversation, and the panel does not repeat it.
    expect(host.querySelector('.project-chat-empty')).toBeNull();
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.manager-watch')!.textContent).not.toContain('No button on the phone.');
    expect(news.textContent).toContain('No button on the phone.');
    expect(news.textContent).toContain('Rückfrage von einem Agenten');
    expect([...news.querySelectorAll('.manager-point')].map(item => item.querySelector('span')!.textContent)).toEqual(['Fehlt', 'Nicht belegt', 'Nur laut Bericht des Agenten', 'Belegt durch die Änderung']);
    expect(news.textContent).toContain('2 weitere Karten kommen beim nächsten Mal dran.');
    expect(news.textContent).toContain('„Secret“');
    expect(api.readManagerWatch).toHaveBeenCalledWith({ projectId: 'project', upTo: 1 });
    await act(async () => { button(news as HTMLElement, 'Till').click(); });
    expect(opened).toHaveBeenCalledWith('till');
  });

  const did = (kind: WatchAction['kind'], state: WatchAction['state'], more: Partial<WatchAction> = {}): WatchAction => ({ kind, state, cardId: 'till', title: 'Till', text: '', ...more });
  it('says what became of the work it sent back, and why it leaves the rest to the person', async () => {
    const said = async (more: Partial<WatchReport>) => {
      await clearShown();
      const { host } = await shown({ reports: [report({ cards: [gaps], ...more })] });
      return host.querySelector('.manager-care')?.textContent;
    };
    expect(await said({ actions: [did('rework', 'waiting')] })).toBe('Wird nachgebessert, sobald ein Platz frei ist.');
    expect(await said({ actions: [did('rework', 'running')] })).toBe('Der Agent bessert gerade nach.');
    expect(await said({ actions: [did('rework', 'dropped', { text: 'changed' })] })).toBe('Die Karte hat sich inzwischen geändert, deshalb ist nichts gestartet.');
    expect(await said({ actions: [did('rework', 'dropped', { text: 'An agent is already running for this card' })] })).toMatch(/^Der Start ging nicht: An dieser Karte läuft schon ein Agent\./);
    expect(await said({ kept: { till: 'rounds' } })).toBe('Schon nachgebessert, jetzt entscheidest du.');
    expect(await said({ kept: { till: 'mixed' } })).toContain('andere Arbeit');
    expect(await said({})).toBeUndefined();
    expect(await said({ cards: [], hints: [{ key: 'k', kind: 'crash', cardId: 'till', title: 'Till', at: '' }], actions: [did('restart', 'running')] })).toBe('Läuft noch einmal.');
  });

  it('shows a new card with its reason and starts it on a click, also in the chat', async () => {
    const { host, api } = await shown({ reports: [report({ actions: [did('card', 'held', { cardId: 'new', title: 'Imprint', description: 'The page has no imprint.', agent: 'Nora' })] })] });
    const news = host.querySelector<HTMLElement>('.manager-news')!;
    expect(news.textContent).toContain('1 neue Karte');
    expect(news.textContent).toContain('The page has no imprint.');
    await act(async () => { button(news, 'Mit Nora starten').click(); });
    expect(api.startManagerCard).toHaveBeenCalledWith('new');
    expect(news.textContent).toContain('Ein Agent arbeitet daran.');
    expect(button(news, 'Mit Nora starten')).toBeUndefined();
  });

  it('says why a new card could not start and keeps the button', async () => {
    const { host } = await shown({ reports: [report({ actions: [did('card', 'held', { cardId: 'new', title: 'Imprint' })] })] }, { more: { startManagerCard: vi.fn(async () => { throw new Error("Error invoking remote method 'studio:startManagerCard': Error: Choose an agent for this card or column"); }) } });
    const news = host.querySelector<HTMLElement>('.manager-news')!;
    await act(async () => { button(news, 'Starten').click(); });
    expect(news.querySelector('[role="alert"]')!.textContent).toMatch(/^Der Agent ist nicht gestartet\. .*Agenten/);
    expect(button(news, 'Starten').disabled).toBe(false);
  });

  it('names the error for which it stopped an agent', async () => {
    const { host } = await shown({ reports: [report({ by: 'stuck', actions: [did('stop', 'done', { text: 'Error: Cannot find module' })] })] });
    const news = host.querySelector('.manager-news')!;
    expect(news.textContent).toContain('1 Agent angehalten');
    expect(news.textContent).toContain('Derselbe Fehler kam sechsmal hintereinander.');
    expect(news.textContent).toContain('Error: Cannot find module');
    expect(news.textContent).not.toContain('Nachgeschaut');
  });

  it('stays where it was said when the person answers', async () => {
    const { host } = await shown({ reports: [report({ cards: [gaps] })] });
    await write(host, 'Danke');
    await send(host);
    expect([...host.querySelectorAll('.project-chat-turn')].map(item => item.classList.contains('manager-news'))).toEqual([true, false, false]);
  });

  it('keeps the newest answer in view when the chat moves to the side', async () => {
    let resized: () => void = () => undefined, width = 900, height = 1_200;
    vi.stubGlobal('ResizeObserver', class { constructor(done: () => void) { resized = done; } observe() {} disconnect() {} });
    const own = HTMLElement.prototype, spies = [vi.spyOn(own, 'clientWidth', 'get').mockImplementation(() => width), vi.spyOn(own, 'clientHeight', 'get').mockReturnValue(400),
      vi.spyOn(own, 'scrollHeight', 'get').mockImplementation(() => height)];
    try {
      const { host } = await shown(), feed = host.querySelector('.project-chat-feed')!;
      await write(host, 'Hallo');
      await send(host);
      expect(feed.scrollTop).toBe(1_200);
      width = 430; height = 1_650; resized();
      expect(feed.scrollTop).toBe(1_650);
    } finally { for (const spy of spies) spy.mockRestore(); }
  });

  it('shows where a report begins, and the end again once the person writes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const spies = [vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(4_000),
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return 300 * ([...this.parentElement!.children].indexOf(this) + 1); })];
    try {
      let reports: WatchReport[] = [];
      const { host } = await shown({}, { more: { managerWatch: vi.fn(async (): Promise<WatchOverview> => ({ order: order(), reports, paused: false, shared: false })) } });
      const feed = host.querySelector('.project-chat-feed')!, next = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      await write(host, 'Hallo');
      await send(host);
      expect(feed.scrollTop).toBe(4_000);
      reports = [report({ cards: [gaps] })];
      await next();
      // Behind a question and its answer. The summary is its first line.
      expect(host.querySelectorAll('.project-chat-turn')[2]!.className).toContain('manager-news');
      expect(feed.scrollTop).toBe(880);
      reports = [report({ id: 2, cards: [gaps] }), ...reports];
      await next();
      expect(feed.scrollTop).toBe(1_180);
      await write(host, 'Danke');
      await send(host);
      expect(feed.scrollTop).toBe(4_000);
    } finally { vi.useRealTimers(); for (const spy of spies) spy.mockRestore(); }
  });

  it('keeps read and quiet looks out of the chat', async () => {
    const { host, api } = await shown({ order: order(), reports: [report({ id: 3, state: 'quiet' }), report({ id: 2, seen: true, cards: [gaps] })] });
    expect(host.querySelector('.manager-news')).toBeNull();
    expect(api.readManagerWatch).not.toHaveBeenCalled();
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.project-chat-empty')).not.toBeNull();
    expect(host.querySelector('.manager-watch')!.textContent).toContain('nichts Neues');
    expect(host.querySelector('.manager-watch')!.textContent).toContain('No button on the phone.');
  });

  it('says plainly that a look has failed', async () => {
    const { host } = await shown({ order: order(), reports: [report({ by: 'person', state: 'failed', problem: 'The project agent returned an invalid answer' })] });
    expect(host.querySelector('.manager-news')!.textContent).toContain('Das Nachschauen hat nicht geklappt.');
    expect(host.querySelector('.manager-news')!.textContent).toContain('Die Antwort des Agenten war nicht verwertbar.');
  });

  it('leaves a planned look that failed to the panel, because the next one makes up for it', async () => {
    const { host } = await shown({ order: order(), reports: [report({ state: 'failed', problem: 'interrupted' })] });
    expect(host.querySelector('.manager-news')).toBeNull();
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.manager-watch')!.textContent).toContain('Die App wurde währenddessen beendet.');
  });

  it('forgets nothing and repeats nothing when another conversation is opened', async () => {
    const { host } = await shown({ reports: [report({ cards: [gaps] })] }, { more: {
      listProjectChatThreads: vi.fn(async () => [{ id: 'old', title: 'Old', updatedAt: '' }, { id: 'older', title: 'Older', updatedAt: '' }]),
      getProjectChatThread: vi.fn(async ({ id }: { id: string }) => ({ id, title: id, turns: [{ role: 'user', text: `Question ${id}` }, { role: 'assistant', text: 'Answer', recipientKey: 'key-1' }] })) } });
    expect([...host.querySelectorAll('.project-chat-turn')].map(item => item.classList.contains('manager-news'))).toEqual([false, false, true]);
    await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('.project-chat-history-controls select')!;
      select.value = 'older'; select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('Question older');
    expect(host.querySelector('.manager-news')).toBeNull();
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.manager-watch')!.textContent).toContain('No button on the phone.');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves nothing in German for %s', async language => {
    const { host } = await shown({ order: order({ state: 'asks', question: 'failed' }), reports: [report({ cards: [gaps, card('oven', 'Oven', 'fits'), card('door', 'Door', 'unproven', { testFailed: true })], left: 2, withheld: [{ id: 's', title: 'Secret' }],
      hints: [{ key: 'k', kind: 'crash', cardId: 'dough', title: 'Dough', at: '' }], kept: { till: 'rounds' }, actions: [did('stop', 'done', { text: 'Error' }), did('restart', 'failed', { cardId: 'dough' }), did('card', 'held', { cardId: 'n1', agent: 'Nora' }), did('card', 'held', { cardId: 'n2' }), did('card', 'waiting', { cardId: 'n3' }), did('card', 'dropped', { cardId: 'n4' })] }), report({ id: 0, state: 'failed', problem: 'interrupted' })] }, { language });
    expect(leftInGerman(host.querySelector('.manager-news')!, language, managerWatchText, ['Nora', 'Schau, ob alles passt'])).toEqual([]);
    expect(leftInGerman(host.querySelector('.manager-watch')!, language, managerWatchText, ['Nora', 'Schau, ob alles passt'])).toEqual([]);
  });
});

describe('an agent that does not get on', () => {
  const since = '2028-01-01T09:40:00.000Z';
  const hint = (key: string, proof: Standstill, more: Partial<WatchHint> = {}): WatchHint => ({ key, kind: 'silent', cardId: key, title: `Karte ${key}`, at: since, proof, ...more });
  const notice = (hints: WatchHint[], more: Partial<WatchReport> = {}) => report({ by: 'notice', hints, ...more });
  const every: WatchHint[] = [hint('a', { kind: 'silent', since, text: '' }), hint('b', { kind: 'command', since, text: 'npm run dev' }), hint('c', { kind: 'repeat', since, text: 'Error: no left-pad', times: 4 }),
    hint('d', { kind: 'question', since, text: 'Left or right?' }, { kind: 'question' }), hint('e', { kind: 'crash', since, text: '' }, { kind: 'crash' }), hint('f', { kind: 'limit', since, text: 'Codex' }, { kind: 'waiting' })];

  it('is named in the chat without an order, with what shows it, and marked as read', async () => {
    const { host, api, opened } = await shown({ reports: [notice([every[1]!])] }), news = host.querySelector('.manager-news')!;
    expect(news.textContent).toContain('1 Agent kommt vielleicht nicht weiter');
    expect(news.textContent).toContain('Befehl dauert lange');
    expect(news.querySelector('code')!.textContent).toBe('npm run dev');
    expect(news.textContent).toContain('Von selbst hält der Manager hier nichts an.');
    expect(news.textContent).not.toContain('Nachgeschaut');
    expect(api.readManagerWatch).toHaveBeenCalledWith({ projectId: 'project', upTo: 1 });
    await act(async () => { button(host, 'Karte öffnen').click(); });
    expect(opened).toHaveBeenCalledWith('b');
    // It is no look that somebody ordered.
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.manager-watch')!.textContent).not.toContain('npm run dev');
  });

  it('says what became of it and then offers nothing more', async () => {
    const { host } = await shown({ reports: [notice([{ ...every[0]!, over: 'moves' }, every[3]!])] }), news = host.querySelector('.manager-news')!;
    expect(news.textContent).toContain('2 Karten warten auf dich');
    expect(news.textContent).toContain('Inzwischen geht es weiter.');
    expect(news.textContent).toContain('Left or right?');
    expect(news.textContent).not.toContain('Von selbst hält der Manager');
    // Two notices that still hold say it once.
    const two = await shown({ reports: [notice([every[1]!], { id: 8 }), notice([every[2]!], { id: 7 })] });
    expect(two.host.querySelectorAll('.manager-news')).toHaveLength(2);
    expect(two.host.textContent!.split('Von selbst hält der Manager')).toHaveLength(2);
    expect([...news.querySelectorAll('button')].filter(item => item.textContent === 'Karte öffnen')).toHaveLength(1);
  });

  it('is said on a shared board too, where the manager takes no orders yet', async () => {
    const { host } = await shown({ shared: true, reports: [notice([every[0]!])] }, { team: true });
    expect(host.querySelector('.manager-news')!.textContent).toContain('Meldet sich nicht mehr');
    expect(host.querySelector('.manager-watch-open')).toBeNull();
  });

  it('is no news once everything goes on again', async () => {
    const { host, api } = await shown({ reports: [notice([{ ...every[0]!, over: 'moves' }])] });
    expect(host.querySelector('.manager-news')).toBeNull();
    expect(api.readManagerWatch).not.toHaveBeenCalled();
  });

  it('does not hide that the manager is looking right now', async () => {
    const { host } = await shown({ order: order(), reports: [notice([every[0]!], { id: 5 }), report({ id: 4, state: 'running', endedAt: null })] });
    await press(host, '.manager-watch-open');
    expect(host.querySelector('.manager-watch [role="status"]')!.textContent).toContain('schaut gerade nach');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('is complete in %s', async language => {
    const overs = (['moves', 'answered', 'again', 'ended', 'done'] as const).map((over, index) => ({ ...every[index]!, key: `over-${over}`, over }));
    const { host } = await shown({ reports: [notice([...every, ...overs]), notice([every[0]!], { id: 2 })] }, { language });
    expect(host.querySelectorAll('.manager-news li')).toHaveLength(12);
    expect(leftInGerman(host.querySelector('.manager-news')!, language, standstillPhrases, ['Karte ', 'npm', 'left-pad', 'Left or', 'Codex'])).toEqual([]);
  });
});

describe('on the card', () => {
  const row = { id: 'till', projectId: 'project', title: 'Till', archivedAt: null } as unknown as Card;
  const criterion = (id: string, text: string) => ({ id, cardId: 'till', text, createdAt: '', updatedAt: '', evidence: [] });
  const panel = (check: object | null, language: LanguagePreference = 'de') => show(language, {
    cardCriteria: vi.fn(async () => [criterion('a', 'Button is green.'), criterion('b', 'Reworded since.'), criterion('z', 'New.')]), cardQaReports: vi.fn(async () => []), listReviewComments: vi.fn(async () => []),
    cardWatchCheck: vi.fn(async () => check) }, <CardAcceptancePanel card={row} agents={agents} onOpenEvidence={() => undefined} />);

  it('says beside each criterion what the manager found and when', async () => {
    const host = await panel({ ...gaps, checkedAt: '2028-01-01T10:01:00.000Z', outdated: false });
    const found = [...host.querySelectorAll('.card-acceptance-item')].map(item => item.querySelector('.manager-check')?.textContent ?? null);
    expect(found[0]).toMatch(/^Manager, .*: Belegt durch die Änderung.*color: green/);
    // The point was about another wording.
    expect(found.slice(1)).toEqual([null, null]);
  });

  it('says that an agent has worked since', async () => {
    expect((await panel({ ...gaps, checkedAt: '2028-01-01T10:01:00.000Z', outdated: true })).querySelector('.manager-check')!.textContent).toContain('vor der letzten Arbeit');
    await clearShown();
    expect((await panel(null)).querySelector('.manager-check')).toBeNull();
  });

  const started = vi.fn();
  const notice = (mark: object | null, more: object = {}, language: LanguagePreference = 'de', blocked = false, api: object = { startManagerCard: vi.fn(async () => undefined) }) => show(language, api,
    <ManagerCardNotice snapshot={{ agents: [{ id: 'nora', name: 'Nora' }], queue: { state: 'off' }, ...(mark && { managerCards: { till: { because: 'Oven', at: '', held: true, agentId: 'nora', ...mark } } }), ...more } as unknown as ProjectSnapshot} card={row} blocked={blocked} onStarted={started} />);

  it('says on a card of the manager where it came from and lets the person start it', async () => {
    const host = await notice({});
    expect(host.querySelector('[role="status"]')!.textContent).toContain('Vom Manager angelegt, aufgefallen bei „Oven“.');
    await act(async () => { button(host, 'Mit Nora starten').click(); });
    expect(window.studio.startManagerCard).toHaveBeenCalledWith('till');
    expect(started).toHaveBeenCalled();
    await clearShown();
    const later = await notice({ held: false });
    expect(later.textContent).toBe('Vom Manager angelegt, aufgefallen bei „Oven“.');
    expect(later.querySelector('button')).toBeNull();
    await clearShown();
    expect((await notice(null)).textContent).toBe('');
  });

  it('only releases it while the queue is running, and needs an agent otherwise', async () => {
    const queued = await notice({ agentId: undefined, because: null }, { queue: { state: 'running' } });
    expect(queued.textContent).toContain('Danach nimmt die Automatik sie in ihrer Reihenfolge.');
    expect(button(queued, 'Freigeben').disabled).toBe(false);
    await clearShown();
    expect(button(await notice({ agentId: undefined }), 'Starten').disabled).toBe(true);
    await clearShown();
    expect(button(await notice({}, {}, 'de', true), 'Mit Nora starten').disabled).toBe(true);
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('shows where a card came from in %s', async language => {
    expect(leftInGerman(await notice({}, { queue: { state: 'running' } }, language), language, managerWatchText, ['Oven'])).toEqual([]);
  });
});
