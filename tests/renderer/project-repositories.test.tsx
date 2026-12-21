// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectRepository, RepoRequest, RepoView } from '../../src/shared/project-repositories';
import { ProjectRepositories } from '../../src/renderer/components/ProjectRepositories';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'owner' };
const info = { id: '1', fullName: 'team/code', defaultBranch: 'main', visibility: 'public', ownerType: 'Organization' } as const;
const source: ProjectRepository = { ...info, rules: 'Test every build', privatePaths: ['*.md'], revision: 3 };
const second: ProjectRepository = { ...source, fullName: 'team/docs', id: '2', visibility: 'private' };
const view: RepoView = { owner: true, grants: [], repositories: [source, second], local: {} };
const identity = { login: 'example-user', id: '341' };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(run: (command: RepoRequest) => Promise<RepoView>, expectedMemberId = 'owner', language: LanguagePreference = 'de') {
  vi.stubGlobal('studio', { projectRepositories: run });
  await act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <ProjectRepositories {...scope} expectedMemberId={expectedMemberId} />
    </UiLanguageContext.Provider>);
  });
}
async function tap(selector: string, index = 0) {
  const button = host.querySelectorAll<HTMLButtonElement>(selector)[index]!;
  expect(button, selector).toBeDefined();
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
}
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  expect(button!.disabled).toBe(false);
  await act(async () => button!.click());
}
async function enter(selector: string, value: string, index = 0) {
  const field = host.querySelectorAll(selector)[index]!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
it('checks canonical GitHub metadata first and saves only a reviewed, scoped rule set', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({
    ...view, repositories: command.action === 'save' ? [source, second] : [second],
    inspected: command.action === 'inspect' ? info : undefined,
  }));
  await render(run);
  await click('Repository verbinden');
  await enter('.repo-form input', 'https://github.com/team/code.git');
  await click('Auf GitHub prüfen');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'inspect', fullName: info.fullName });
  expect(host.querySelector('.repo-form')!.textContent).toContain('Öffentlich');
  await enter('textarea', 'Only publish source code.');
  await enter('textarea', 'internal/**\n../bad', 1);
  expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);
  await enter('textarea', 'internal/**\n*.md', 1);
  await click('Speichern');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'save', expectedRevision: 0, repo: info,
    rules: 'Only publish source code.', privatePaths: ['internal/**', '*.md'] });
  expect(host.querySelectorAll('.repo-row')).toHaveLength(2);
  await tap('.repo-expand');
  await click('Regeln bearbeiten');
  await enter('textarea', 'New rules');
  await click('Speichern');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'save', expectedRevision: 3, repo: info,
    rules: 'New rules', privatePaths: ['*.md'] });
});
it('requires explicit sign-in, acceptance, and selection of the repositories to download', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => {
    if (command.action === 'list' || command.action === 'login') {
      return { owner: false, connectRequired: true, repositories: [], grants: [], local: {} };
    }
    return { ...view, owner: false, identity, grants: [
      { repositoryId: '2', login: identity.login, access: 'write', status: 'invited', accepted: command.action !== 'identity' },
    ], local: command.action === 'setup' ? { '2': { path: 'example/docs', commit: 'abcd1234' } } : {} };
  });
  await render(run, 'member');
  expect(run).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain('team/docs');
  await click('Bei GitHub anmelden');
  await click('GitHub-Konto prüfen');
  await click('Einladung annehmen');
  expect(run).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'member', action: 'accept', repositoryIds: ['2'] });
  expect(host.textContent).not.toContain('Einladung annehmen');
  expect(host.textContent).not.toContain('Repository verbinden');
  await tap('.repo-entry input', 1);
  await click('Ordner wählen und herunterladen · 1');
  expect(run).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'member', action: 'setup', repositoryIds: ['2'] });
  await tap('.repo-expand', 1);
  expect(host.textContent).toContain('example/docs');
  expect(host.textContent).not.toContain('Regeln bearbeiten');
  expect(host.textContent).not.toContain('Veröffentlichung prüfen');
});

it('shows public preflight evidence for the selected repository only and performs no upload', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({ ...view, local: { '1': { path: 'example/code', commit: 'ef001' } },
    preview: command.action === 'preview' ? { allowed: false, reason: 'private', base: 'a', commit: 'b', commits: 1, files: ['private.md'] } : undefined,
  }));
  await render(run);
  await tap('.repo-title');
  await tap('.repo-expand');
  await click('Veröffentlichung prüfen');
  expect(host.textContent).toContain('Privater Pfad enthalten');
  expect(host.textContent).toContain('private.md');
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'preview', repositoryId: '1' });
});

it.each(['pending', 'manual', 'untracked', 'failed', 'existing'] as const)('forgets a %s grant without revoking GitHub rights', async status => {
  const run = vi.fn(async (): Promise<RepoView> => ({ ...view, grants: [
    { repositoryId: '2', login: identity.login, access: 'write', status, inviteId: 'orphan' },
  ] }));
  await render(run);
  await tap('.repo-title');
  await tap('.repo-expand', 1);
  await click('Zuordnung entfernen');
  expect(host.textContent).toContain('Nur die Zuordnung');
  expect(run).toHaveBeenCalledTimes(1);
  await click('Zuordnung entfernen');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'forget', target: { inviteId: 'orphan' }, repositoryIds: ['2'] });
});

it('only enables an explicit run target at the recorded commit and notifies the other setup controls', async () => {
  const commit = 'a'.repeat(40);
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({
    ...view, repositories: [{ ...source, commit }, { ...second, commit: 'b'.repeat(40) }],
    local: { '1': { path: 'example/code', commit }, '2': { path: 'example/docs', commit } },
    activeId: command.action === 'use' ? '1' : undefined,
  }));
  const changed = vi.fn();
  window.addEventListener('branchloom:team-base-changed', changed);
  try {
    await render(run);
    await tap('.repo-title');
    expect(host.querySelectorAll('.repo-row > .secondary-button')).toHaveLength(1);
    expect(host.textContent).toContain('weicht vom gemeinsamen Stand ab');
    expect(host.textContent).toContain(commit.slice(0, 8));
    await click('Für Kartenläufe verwenden');
    expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'use', repositoryId: '1', expectedRevision: 3 });
    expect(host.textContent).toContain('Für Kartenläufe ausgewählt');
    expect(changed).toHaveBeenCalledOnce();
    await click('Auswahl aufheben');
    expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'unselect', repositoryId: '1', expectedRevision: 3 });
    expect(changed).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener('branchloom:team-base-changed', changed); }
});

it('discards late results after another team member opens the project', async () => {
  let complete!: (result: RepoView) => void;
  await render(() => new Promise(resolve => { complete = resolve; }));
  await render(async () => ({ ...view, owner: false, repositories: [] }), 'reader');
  await act(async () => complete(view));
  expect(host.textContent).toBe('');
});

it.each(LANGUAGE_OPTIONS)('offers a localized setup entry in $label', async ({ value }) => {
  await render(async () => view, 'owner', value);
  expect(host.querySelector('.repo-title')?.textContent).toContain('GitHub');
  expect(host.querySelector('.repo-head .text-button')?.textContent).toBeTruthy();
});
