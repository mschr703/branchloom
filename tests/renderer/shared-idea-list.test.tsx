// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { teamKnowledgeText } from '../../src/renderer/components/team-knowledge-language';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'reader' };
const member = { id: 'reader', workspaceId: 'w', role: 'viewer', revokedAt: null };
const access = { member, projects: [{ id: 'p', canEditDraft: false }] };
const entry = { projectId: 'p', id: 'first', title: 'Interface', description: 'Make a list', revision: 1,
  updatedAt: '2026-03-01T10:00:00Z', planState: 'draft', reference: null };
const linked = { ...entry, id: 'second', title: 'Outdated', description: 'Published', planState: 'accepted',
  reference: { kind: 'card', cardId: 'team-card' } };
const snapshot = { projectId: 'p', nodes: [entry, linked] };
const board = { cards: [{ id: 'team-card', title: 'Current title' }] };

function setup(language: LanguagePreference = 'de') {
  const api = { teamWorkspace: vi.fn().mockResolvedValue(access), agents: vi.fn().mockResolvedValue([]),
    teamBoard: vi.fn().mockResolvedValue(board), teamWhiteboard: vi.fn().mockResolvedValue(snapshot),
    ideas: vi.fn(), snapshot: vi.fn(), shareBrainstormFeature: vi.fn(), brainstormIdeas: vi.fn(), searchSessionTranscripts: vi.fn() };
  const open = vi.fn(), card = vi.fn();
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = (identity = scope) => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <SharedIdeasView {...identity} onOpenWhiteboard={open} onOpenCard={card} />
  </UiLanguageContext.Provider>));
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const type = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, api, card, open, render, click, type };
}

it.each(LANGUAGE_OPTIONS)('uses only shared text and validated links for read-only readers in $value', async ({ value }) => {
  const f = setup(value);
  f.api.teamWhiteboard.mockResolvedValue({ ...snapshot, nodes: [entry, linked,
    { ...entry, id: 'attachment', title: 'Sensitive caption', localAttachment: true },
    { ...entry, id: 'file', title: 'Sensitive location', reference: { kind: 'file', path: 'example.ini' } },
    { ...entry, id: 'image', title: 'Sensitive image', contentKind: 'image' },
    { ...entry, id: 'url', title: 'Sensitive link', materialUrl: 'https://example.invalid' },
    { ...linked, id: 'invisible', title: 'Sensitive card', reference: { kind: 'card', cardId: 'another' } },
    { ...linked, id: 'archived', title: 'Sensitive old card', linkedTask: { cardId: 'team-card', archived: true } },
  ] });
  await f.render();
  const t = teamKnowledgeText(value);
  expect(f.host.textContent).toContain(t('whiteboard'));
  expect(f.host.textContent).toContain(t('draft'));
  expect(f.host.textContent).toContain('Current title');
  expect(f.host.textContent).not.toContain('Outdated');
  expect(f.host.textContent).not.toContain('Sensitive');
  expect(f.host.querySelectorAll('.shared-boxes li')).toHaveLength(2);
  expect(f.host.querySelector('.shared-idea-new')).toBeNull();
  expect(f.api.teamBoard).toHaveBeenCalledWith(scope);
  await f.type('.shared-boxes input', 'make A liSt');
  expect(f.host.querySelectorAll('.shared-boxes li')).toHaveLength(1);
  expect(f.api.teamWhiteboard).toHaveBeenCalledTimes(1);
  await f.click('.shared-box-title');
  expect(f.open).toHaveBeenCalledWith('first');
  await f.type('.shared-boxes input', '');
  await f.click('.shared-box-origin button');
  expect(f.card).toHaveBeenCalledExactlyOnceWith('team-card');
  for (const method of [f.api.ideas, f.api.snapshot, f.api.shareBrainstormFeature, f.api.brainstormIdeas, f.api.searchSessionTranscripts])
    expect(method).not.toHaveBeenCalled();
});

it('maintains private text across list refresh and handles filtered and empty lists without opening anything', async () => {
  const f = setup();
  await f.render();
  await f.type('.ideas-ask textarea', 'An unsent question');
  const select = f.host.querySelector<HTMLSelectElement>('.shared-boxes select')!;
  await act(async () => { select.value = 'accepted'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(f.host.querySelectorAll('.shared-boxes li')).toHaveLength(1);
  await f.type('.shared-boxes input', 'no-match');
  expect(f.host.textContent).toContain('Keine passenden Einträge');
  await f.click('.shared-boxes p button');
  expect(f.host.querySelectorAll('.shared-boxes li')).toHaveLength(2);
  f.api.teamWhiteboard.mockResolvedValue({ ...snapshot, nodes: [] });
  await f.click('.shared-boxes header button');
  expect(f.host.textContent).toContain('Hier erscheinen geteilte Entwürfe');
  expect(f.host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')?.value).toBe('An unsent question');
  expect(f.open).not.toHaveBeenCalled();
  expect(f.card).not.toHaveBeenCalled();
  await f.type('.ideas-ask textarea', '');
});

it.each(['account', 'scope', 'revision', 'link'])('rejects a changed %s at the time of navigation', async change => {
  const f = setup();
  await f.render();
  if (change === 'account') f.api.teamWorkspace.mockResolvedValue({ ...access, member: { ...member, id: 'other' } });
  else if (change === 'scope') f.api.teamWhiteboard.mockResolvedValue({ ...snapshot, nodes: [{ ...linked, projectId: 'other' }] });
  else if (change === 'revision') f.api.teamWhiteboard.mockResolvedValue({ ...snapshot, nodes: [{ ...linked, revision: 2 }] });
  else f.api.teamBoard.mockResolvedValue({ cards: [] });
  await f.click('.shared-box-origin button');
  expect(f.card).not.toHaveBeenCalled();
  expect(f.host.querySelector('.shared-boxes [role=alert]')).toBeTruthy();
  expect(f.host.textContent).not.toContain('Current title');
});

it('discards an in-flight reply when project membership changes and never reads a denied project', async () => {
  const f = setup();
  let resolve!: (value: typeof snapshot) => void;
  f.api.teamWhiteboard.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await f.render();
  f.api.teamWorkspace.mockResolvedValue({ ...access, projects: [] });
  await act(async () => resolve(snapshot));
  expect(f.host.textContent).not.toContain('Interface');
  expect(f.host.querySelector('.shared-boxes [role=alert]')).toBeTruthy();
  await f.render({ ...scope, projectId: 'other' });
  expect(f.api.teamWhiteboard).toHaveBeenCalledTimes(1);
});

it('keeps identical titles separate, opens the exact source and rejects an unversioned change to its text', async () => {
  const f = setup();
  const newer = { ...entry, id: 'later', description: 'Second version', updatedAt: '2026-03-02T10:00:00Z' };
  const duplicate = { ...snapshot, nodes: [entry, newer] };
  f.api.teamWhiteboard.mockResolvedValue(duplicate);
  await f.render();
  expect(f.host.querySelector('.shared-boxes li time')?.getAttribute('datetime')).toBe('2026-03-02T10:00:00.000Z');
  await f.click('.shared-box-title');
  expect(f.open).toHaveBeenCalledExactlyOnceWith('later');
  f.api.teamWhiteboard.mockResolvedValue({ ...duplicate, nodes: [entry, { ...newer, description: 'Edited' }] });
  await f.click('.shared-box-title');
  expect(f.open).toHaveBeenCalledTimes(1);
  expect(f.host.querySelector('.shared-boxes [role=alert]')).toBeTruthy();
  expect(f.api.teamBoard).not.toHaveBeenCalled();
});

it('lists boxes on sub-boards, but not the sub-boards themselves', async () => {
  const f = setup();
  f.api.teamWhiteboard.mockResolvedValue({ ...snapshot, nodes: [
    { ...entry, id: 'board', title: 'Konzept', planState: 'accepted', subBoard: true },
    { ...entry, id: 'nested', title: 'Farbwelt', boardId: 'board' },
  ] });
  await f.render();
  expect(f.api.teamWhiteboard).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', levels: true });
  expect([...f.host.querySelectorAll('.shared-box-title bdi')].map(title => title.textContent)).toEqual(['Farbwelt']);
  await f.click('.shared-box-title');
  expect(f.open).toHaveBeenCalledWith('nested');
});
