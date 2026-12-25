// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { managerWatchText } from '../../src/renderer/components/manager-watch-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { WatchCard, WatchOrder, WatchOverview, WatchReport } from '../../src/shared/manager-watch';
import type { AgentPreset, Card, ProjectSnapshot } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

vi.spyOn(document, 'hasFocus').mockReturnValue(true);
const agents: AgentPreset[] = [{ id: 'agent', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }];
const recipient = { key: 'key-1', name: 'Nora', kind: 'codex', model: null, effort: null };
const snapshot = { project: { id: 'project', name: 'Synthetic', path: '/synthetic', createdAt: '' }, columns: [], cards: [], agents, sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
const card = (cardId: string, title: string, state: WatchCard['state'], more: Partial<WatchCard> = {}): WatchCard => ({ cardId, title, state, reason: '', points: [], testFailed: false, ...more });
const report = (more: Partial<WatchReport> = {}): WatchReport => ({ id: 1, by: 'plan', startedAt: '2028-01-01T10:00:00.000Z', endedAt: '2028-01-01T10:01:00.000Z', state: 'done', cards: [], hints: [], note: '', left: 0, withheld: [], problem: null, seen: false, ...more });
const order = (more: Partial<WatchOrder> = {}): WatchOrder => ({ goal: 'Schau, ob alles passt', everyHours: 3, state: 'on', question: null, until: '2028-01-08T10:00:00.000Z', nextAt: '2028-01-01T13:00:00.000Z', ...more });
const gaps = card('till', 'Till', 'gaps', { reason: 'No button on the phone.', points: [
  { criterionId: 'a', text: 'Button is green.', state: 'met', source: 'files', quote: 'color: green' },
  { criterionId: 'b', text: 'Works on the phone.', state: 'open', source: null, quote: '' },
  { criterionId: 'c', text: 'Is fast.', state: 'met', source: 'report', quote: 'It is fast' },
  { criterionId: 'd', text: 'Is loud.', state: 'unproven', source: null, quote: '' }] });

async function shown(first: Partial<WatchOverview> = {}, { language = 'de' as LanguagePreference, team = false, more = {} }: { language?: LanguagePreference; team?: boolean; more?: object } = {}) {
  let current: WatchOverview = { order: null, reports: [], paused: false, ...first };
  const api = {
    workflowAgentSettings: vi.fn(async () => ({ agentId: 'agent', model: null, effort: null, recipient, codexStatus: 'found', claudeStatus: 'found' })), codexModels: vi.fn(async () => []),
    discussProject: vi.fn(async () => ({ answer: 'Aha.', sources: [], index: { projectId: 'project', indexedAt: null } })),
    managerWatch: vi.fn(async () => current),
    saveManagerWatch: vi.fn(async (input: { goal: string; everyHours: number }) => current = { ...current, order: order({ goal: input.goal, everyHours: input.everyHours }) }),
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
    expect(api.saveManagerWatch).toHaveBeenCalledWith({ projectId: 'project', goal: 'Schau alle 2 Stunden, ob die Kasse läuft', everyHours: 2, recipientKey: 'key-1', language: 'de' });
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
    expect(api.managerWatch).not.toHaveBeenCalled();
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

  it('stays where it was said when the person answers', async () => {
    const { host } = await shown({ reports: [report({ cards: [gaps] })] });
    await write(host, 'Danke');
    await send(host);
    expect([...host.querySelectorAll('.project-chat-turn')].map(item => item.classList.contains('manager-news'))).toEqual([true, false, false]);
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
      hints: [{ key: 'k', kind: 'crash', cardId: 'dough', title: 'Dough', at: '' }] }), report({ id: 0, state: 'failed', problem: 'interrupted' })] }, { language });
    expect(leftInGerman(host.querySelector('.manager-news')!, language, managerWatchText, ['Nora', 'Schau, ob alles passt'])).toEqual([]);
    expect(leftInGerman(host.querySelector('.manager-watch')!, language, managerWatchText, ['Nora', 'Schau, ob alles passt'])).toEqual([]);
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
});
