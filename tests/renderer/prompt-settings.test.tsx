// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DiffSettings } from '../../src/renderer/components/DiffSettings';
import { HostedPromptSettings, PromptSettings } from '../../src/renderer/components/PromptSettings';
import { boardPreferenceStorage } from '../../src/renderer/board-view-preference';
import { readDiffPreferences } from '../../src/renderer/diff-view-model';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';

const own = (name: string, favorite = false) => ({ id: name, name, message: `Text zu ${name}`, favorite, revision: 1, updatedAt: '2026-01-01T10:00:00.000Z' });
const library = (...prompts: ReturnType<typeof own>[]) => ({ library: { prompts } });
const owner = { id: 'm1', workspaceId: 'w1', role: 'owner', revokedAt: null };
const studio = { personalPrompts: vi.fn(), teamPrompts: vi.fn(), hostedTeamProject: vi.fn() };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const render = (node: React.ReactNode) => act(async () => root.render(node));
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.trim() === label)!;
const names = () => [...host.querySelectorAll('li strong')].map(node => node.textContent);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.values(studio).forEach(call => call.mockReset());
  vi.stubGlobal('studio', studio);
  window.localStorage.clear();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); window.localStorage.clear(); vi.unstubAllGlobals(); });

it('lists the own prompts of a local project with favourites first', async () => {
  studio.personalPrompts.mockResolvedValue(library(own('Aufräumen'), own('Tests prüfen', true)));
  await render(<PromptSettings scope={{ projectId: 'p1' }} name="Musterprojekt" language="de" />);
  expect(names()).toEqual(['Tests prüfen', 'Aufräumen']);
  expect(studio.teamPrompts).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Teamprompts');
});

it('says when there are none and reads again after a failure', async () => {
  studio.personalPrompts.mockRejectedValueOnce(new Error('locked')).mockResolvedValue(library());
  await render(<PromptSettings scope={{ projectId: 'p1' }} name="Musterprojekt" language="de" />);
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).not.toContain('locked');
  await act(async () => alert.querySelector('button')!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('.prompt-settings-empty')).not.toBeNull();
});

it('uses the prompts of the owner when the project is hosted here', async () => {
  studio.hostedTeamProject.mockResolvedValue({ projectId: 'p1', workspaceId: 'w1', members: [owner, { ...owner, id: 'm2', role: 'member' }] });
  studio.personalPrompts.mockResolvedValue(library(own('Aufräumen')));
  studio.teamPrompts.mockResolvedValue({ library: { projectId: 'p1', workspaceId: 'w1', memberId: 'm1', entries: [
    { id: 't1', state: 'published', prompt: { name: 'Übergabe', message: 'Fasse zusammen' } }, { id: 't2', state: 'suggested', prompt: { name: 'Entwurf', message: 'Noch offen' } }] } });
  await render(<HostedPromptSettings projectId="p1" name="Musterprojekt" language="de" />);
  expect(names()).toEqual(['Aufräumen', 'Übergabe']);
  expect(studio.personalPrompts).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', team: { workspaceId: 'w1', expectedMemberId: 'm1' } }));
});

it.each([
  ['has no owner', { projectId: 'p1', workspaceId: 'w1', members: [{ ...owner, revokedAt: '2026-01-01T10:00:00.000Z' }] }],
  ['belongs to another project', { projectId: 'p2', workspaceId: 'w1', members: [owner] }],
])('reads no prompts when the hosted team %s', async (_, team) => {
  studio.hostedTeamProject.mockResolvedValue(team);
  await render(<HostedPromptSettings projectId="p1" name="Musterprojekt" language="de" />);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(studio.personalPrompts).not.toHaveBeenCalled();
});

it('keeps the view of changes for the next start', async () => {
  await render(<DiffSettings language="de" />);
  const before = readDiffPreferences(boardPreferenceStorage());
  const [fold] = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  await act(async () => fold!.click());
  const sort = host.querySelector<HTMLSelectElement>('select[name="diff-sort"]')!;
  await act(async () => { sort.value = [...sort.options].at(-1)!.value; sort.dispatchEvent(new Event('change', { bubbles: true })); });
  const after = readDiffPreferences(boardPreferenceStorage());
  expect(after).toEqual({ ...before, fold: !before.fold, sort: sort.value });
  await act(async () => root.unmount()); root = createRoot(host);
  await render(<DiffSettings language="de" />);
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(!before.fold);
});

it('is written in all five languages', async () => {
  studio.personalPrompts.mockResolvedValue(library());
  const texts = new Set<string>();
  for (const { value } of LANGUAGE_OPTIONS) {
    await render(<div key={value}><PromptSettings scope={{ projectId: 'p1' }} name="Musterprojekt" language={value} /><DiffSettings language={value} /></div>);
    texts.add(host.textContent!);
  }
  expect(texts.size).toBe(LANGUAGE_OPTIONS.length);
});
