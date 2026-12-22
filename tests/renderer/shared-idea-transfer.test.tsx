// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { IdeaTransfer } from '../../src/shared/idea-transfer';
import type { TeamIdeaRow, TeamTransferRequest } from '../../src/shared/team-trello';

vi.mock('../../src/renderer/components/ProjectPlanning', async original => ({ ...await original<object>(),
  ProjectPlanningButton: ({ onApplied }: { onApplied(): void }) => <button type="button" className="plan" onClick={onApplied}>Plan</button> }));

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'lead' };
const row = (id: string, extra: Partial<TeamIdeaRow> = {}): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false, ...extra });
const preview: IdeaTransfer = { at: '2026-03-02T10:00:00Z', by: 'Synthetic lead', stamp: 'one', back: [{ ideaId: 'a', cardId: 'ka', title: 'Idea a' }, { ideaId: 'b', cardId: 'kb', title: 'Idea b' }],
  stay: [{ cardId: 'kc', title: 'Idea c', reason: 'source' }] };

function setup({ role = 'owner', language = 'de' as LanguagePreference, ideas = [row('a', { taken: true, cardId: 'ka' }), row('b', { taken: true, cardId: 'kb' }), row('d')], transfer = preview as IdeaTransfer | null } = {}) {
  const state: { ideas: TeamIdeaRow[]; transfer: IdeaTransfer | null | undefined } = { ideas, transfer };
  const member = { id: 'lead', workspaceId: 'w', role, revokedAt: null };
  const teamTransfer = vi.fn(async (input: TeamTransferRequest) => {
    if (input.action === 'undo') { state.ideas = state.ideas.map(idea => row(idea.id)); state.transfer = null; }
    return state.transfer;
  });
  const api = { teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [{ id: 'p', name: 'Synthetic', canEditDraft: true, canAcceptPlan: true, canManageTask: true }] }),
    agents: vi.fn().mockResolvedValue([]), teamBoard: vi.fn(), teamWhiteboard: vi.fn(async () => ({ projectId: 'p', nodes: [] })),
    teamIdeas: vi.fn(async () => ({ projectId: 'p', texts: true, ideas: state.ideas })), teamIdeaText: vi.fn(), teamTransfer };
  const card = vi.fn(), host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <SharedIdeasView {...scope} onOpenWhiteboard={vi.fn()} onOpenCard={card} /></UiLanguageContext.Provider>));
  const panel = () => host.querySelector<HTMLElement>('.idea-transfer');
  const button = (text: string, inside: ParentNode = host) => [...inside.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent!.trim().startsWith(text))!;
  const click = (element: HTMLElement) => act(async () => { element.focus(); element.click(); });
  const titles = () => [...host.querySelectorAll('.team-ideas li strong')].map(item => item.textContent);
  return { host, state, api, card, render, panel, button, click, titles };
}

it('offers the way back beside the transferred ideas and names everybody involved before anything changes', async () => {
  const f = setup();
  await f.render();
  expect(f.panel()).toBeNull();
  await f.click(f.button('Im Board'));
  expect(f.panel()!.textContent).toMatch(/Zuletzt ins Board übernommen: 3 · 02\.03\.26, .* · Synthetic lead/);
  await f.click(f.button('Zurücknehmen', f.panel()!));
  expect(f.panel()!.textContent).toContain('Diese Karten verschwinden für alle vom Board.');
  expect([...f.panel()!.querySelectorAll('li')].map(item => item.textContent)).toEqual(['Idea a', 'Idea b', 'Idea cBox auf dem Whiteboard fehlt']);
  await f.click(f.button('Idea c', f.panel()!));
  expect(f.card).toHaveBeenCalledExactlyOnceWith('kc');
  expect(f.api.teamTransfer.mock.calls.every(([input]) => input.action === 'read')).toBe(true);

  await f.click(f.button('Zurücknehmen (2)', f.panel()!));
  expect(f.api.teamTransfer).toHaveBeenCalledWith({ ...scope, action: 'undo', stamp: 'one', confirmed: true });
  expect(f.panel()!.querySelector('[role=status]')!.textContent).toBe('Wieder offen: 2');
  expect(f.panel()!.contains(document.activeElement)).toBe(true);
  await f.click(f.button('Offene Ideen zeigen', f.panel()!));
  expect(f.titles()).toEqual(['Idea a', 'Idea b', 'Idea d']);
  expect(f.panel()).toBeNull();
});

it('shows the way back right after a transfer and again after the next one', async () => {
  const f = setup({ transfer: null });
  await f.render();
  f.state.transfer = preview;
  await f.click(f.button('Plan'));
  expect(f.panel()!.textContent).toContain('Zuletzt ins Board übernommen: 3');
  await f.click(f.button('Zurücknehmen', f.panel()!));
  await f.click(f.button('Zurücknehmen (2)', f.panel()!));
  expect(f.panel()!.textContent).toBe('Wieder offen: 2');
  f.state.transfer = { ...preview, stamp: 'two', stay: [] };
  await f.click(f.button('Plan'));
  expect(f.panel()!.textContent).toContain('Zuletzt ins Board übernommen: 2');
});

it('is there for a transfer from the Whiteboard alone, where no Trello idea was ever collected', async () => {
  const f = setup({ ideas: [] });
  await f.render();
  expect(f.host.querySelector('.team-ideas')).toBeNull();
  expect(f.panel()).not.toBeNull();
});

it('explains a refusal and shows the current state without claiming a result', async () => {
  const f = setup();
  await f.render();
  await f.click(f.button('Im Board'));
  await f.click(f.button('Zurücknehmen', f.panel()!));
  const attempt = async (message: string, next: IdeaTransfer | null = { ...preview, stamp: 'two', back: preview.back.slice(0, 1) }) => {
    f.api.teamTransfer.mockImplementationOnce(async () => { f.state.transfer = next; throw Error("Error invoking remote method 'teamTransfer': Error: " + message); });
    await f.click([...f.panel()!.querySelectorAll('button')].at(-1)!);
    return (f.panel() ?? f.host).querySelector('.idea-transfer [role=alert], .idea-transfer-lost')!.textContent;
  };
  expect(await attempt('Team data changed. Reload before retrying.')).toBe('An den Karten hat sich etwas geändert. Bitte erneut prüfen.');
  expect(f.button('Zurücknehmen (1)', f.panel()!).disabled).toBe(false);
  expect(await attempt('Team run order is locked by an active run.')).toBe('Im Projekt läuft gerade etwas oder es ist angehalten. Es wurde nichts zurückgenommen.');
  expect(await attempt('Team action is not permitted for this project.')).toBe('Dafür fehlt dir das Recht. Es wurde nichts zurückgenommen.');
  const lists = f.api.teamIdeas.mock.calls.length;
  expect(await attempt('Coordinator is unavailable.', null)).toBe('Der Teamserver hat nicht bestätigt. Die Liste zeigt den aktuellen Stand.');
  expect(f.api.teamIdeas.mock.calls.length).toBeGreaterThan(lists);
  expect(f.host.textContent).not.toContain('Wieder offen');
});

it('stays away without the right, on an older team server and when the question fails', async () => {
  const member = setup({ role: 'editor' });
  await member.render();
  await member.click(member.button('Im Board'));
  expect(member.panel()).toBeNull();
  expect(member.api.teamTransfer).not.toHaveBeenCalled();
  const older = setup();
  older.state.transfer = undefined;
  await older.render();
  await older.click(older.button('Im Board'));
  expect(older.panel()).toBeNull();
  older.api.teamTransfer.mockRejectedValue(Error('offline'));
  await older.click(older.button('Alle'));
  await older.click(older.button('Im Board'));
  expect(older.panel()).toBeNull();
  expect(older.host.querySelector('.idea-transfer-lost')).toBeNull();
});

it('filters by type, topic and open decision and says who can see this', async () => {
  const f = setup({ transfer: null, ideas: [row('a', { review: { kind: 'task', area: 'World', priority: 'high' } }), row('b', { review: { kind: 'unclear' } }),
    row('c', { review: { kind: 'concept', area: 'Money' } }), row('d'), row('e', { taken: true })] });
  await f.render();
  const field = () => f.host.querySelector<HTMLSelectElement>('.team-ideas select[aria-label="Einordnung"]')!;
  const choose = (value: string) => act(async () => { field().value = value; field().dispatchEvent(new Event('change', { bubbles: true })); });
  expect([...field().options].map(item => item.textContent)).toEqual(['Alle', 'Entscheidung offen (1)', 'Aufgabe (1)', 'Konzept (1)', 'Noch nicht eingeordnet (1)', 'Money (1)', 'World (1)']);
  expect(f.host.querySelector('.team-ideas li')!.textContent).toContain('Aufgabe · World · Hoch');
  expect(f.host.querySelector('.team-ideas')!.textContent).toContain('Die Einordnung siehst nur du.');
  await choose('area:Money');
  expect(f.titles()).toEqual(['Idea c']);
  await choose('decision');
  expect(f.titles()).toEqual(['Idea b']);
  await choose('none');
  expect(f.titles()).toEqual(['Idea d']);
  // Ideas on the board carry no private choice, so the filter steps aside without hiding them.
  await f.click(f.button('Im Board'));
  expect(field()).toBeNull();
  expect(f.titles()).toEqual(['Idea e']);
  const plain = setup({ transfer: null });
  await plain.render();
  expect(plain.host.querySelector('.team-ideas select[aria-label="Einordnung"]')).toBeNull();
  expect(plain.host.textContent).not.toContain('Die Einordnung siehst nur du.');
});

it('explains the shared undo in every language', async () => {
  const seen = new Set<string>();
  for (const { value: language } of LANGUAGE_OPTIONS) {
    const f = setup({ language, ideas: [], transfer: preview });
    await f.render();
    await f.click(f.panel()!.querySelector('button')!);
    f.api.teamTransfer.mockImplementationOnce(async () => { throw Error('Team data changed. Reload before retrying.'); });
    await f.click([...f.panel()!.querySelectorAll('button')].at(-1)!);
    const text = f.panel()!.textContent!;
    expect(seen.has(text)).toBe(false);
    if (language !== 'de') expect(text).not.toMatch(/Karten|Zurück|Bitte|Team data/);
    seen.add(text);
  }
  expect(seen.size).toBe(LANGUAGE_OPTIONS.length);
});
