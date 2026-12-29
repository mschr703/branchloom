// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectGitSetupCall } from '../../src/shared/project-git-setup';
import { ProjectGitSetup } from '../../src/renderer/components/ProjectGitSetup';

const projectId = 'cafe';
const current = { status: 'connected', path: '/example/cafe', root: '/example/cafe' };
const empty = { ...current, missingCommit: true, emptyBranch: 'cafe/start' };
const preview = { ...empty, preview: { kind: 'create', emptyBranch: 'cafe/start', included: [], excluded: [], token: 'once' } };
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());

it('shows the reviewed branch, cancels only this preview and asks before creating the first empty commit', async () => {
  const request = vi.fn(async ({ action }: ProjectGitSetupCall) => action === 'previewEmpty' ? preview : action === 'apply' ? current : empty);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true), change = vi.fn(), read = vi.fn();
  vi.stubGlobal('studio', { projectGitSetup: request });
  vi.stubGlobal('confirm', confirm);
  await act(async () => root.render(<ProjectGitSetup projectId={projectId} language="de" currentOnly onChanged={change} onRead={read} />));
  expect(request).toHaveBeenCalledExactlyOnceWith({ projectId, action: 'inspect' });
  await click('Ersten Stand vorbereiten');
  expect(host.textContent).toContain('cafe/start');
  expect(host.textContent).not.toContain('auf main');
  expect(host.textContent).not.toContain('verschieben');
  expect(host.textContent).toContain('Es wird nichts hochgeladen.');
  expect(host.textContent).toContain('Der erste Commit bleibt leer.');
  await click('Abbrechen');
  expect(request).toHaveBeenLastCalledWith({ projectId, action: 'inspect', discardPreview: 'once' });
  expect(document.activeElement).toBe(button('Ersten Stand vorbereiten'));
  await click('Ersten Stand vorbereiten');
  await click('Ersten Stand speichern');
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/example\/cafe.*cafe\/start/));
  expect(request).toHaveBeenLastCalledWith({ projectId, action: 'previewEmpty' });
  expect(change).not.toHaveBeenCalled();
  await click('Ersten Stand speichern');
  expect(request).toHaveBeenLastCalledWith({ projectId, action: 'apply', token: 'once' });
  expect(host.textContent).toContain('Der erste Stand ist lokal gespeichert.');
  expect(read).toHaveBeenLastCalledWith(current);
  expect(change).toHaveBeenCalledOnce();
});

it('hides an outdated offer after a file appeared and checks the folder again', async () => {
  const request = vi.fn().mockResolvedValueOnce(empty).mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ problem: 'changed' }).mockResolvedValueOnce({ ...current, missingCommit: true });
  vi.stubGlobal('studio', { projectGitSetup: request });
  vi.stubGlobal('confirm', vi.fn(() => true));
  await act(async () => root.render(<ProjectGitSetup projectId={projectId} language="de" currentOnly />));
  await click('Ersten Stand vorbereiten');
  await click('Ersten Stand speichern');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht mehr aktuell');
  expect(host.textContent).not.toContain('Ordner ist leer');
  expect(button('Ersten Stand vorbereiten')).toBeUndefined();
  expect(button('Ersten Stand speichern')).toBeUndefined();
  await click('Noch einmal prüfen');
  expect(request).toHaveBeenLastCalledWith({ projectId, action: 'inspect' });
  expect(host.textContent).toContain('fehlt der erste Commit');
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('does not offer an empty commit in an unreviewed existing folder or a team', async () => {
  const request = vi.fn().mockResolvedValueOnce({ ...current, missingCommit: true }).mockResolvedValueOnce({ status: 'team' });
  vi.stubGlobal('studio', { projectGitSetup: request });
  const render = (id: string) => act(async () => root.render(<ProjectGitSetup projectId={id} language="de" currentOnly />));
  await render(projectId);
  expect(host.textContent).toContain('fehlt der erste Commit');
  expect(button('Ersten Stand vorbereiten')).toBeUndefined();
  expect(button('Noch einmal prüfen')).toBeTruthy();
  await render('team');
  expect(host.textContent).toBe('');
  expect(request).toHaveBeenCalledTimes(2);
});
