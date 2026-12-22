// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { memberGithubDiffers, memberGithubMissing } from '../../src/shared/account-github';
import type { RepoRequest, RepoView } from '../../src/shared/project-repositories';
import { useRepositoryAccess } from '../../src/renderer/components/RepositoryAccess';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'owner' };
const view: RepoView = { owner: true, grants: [], local: {}, repositories: [{ id: '1', fullName: 'team/code', defaultBranch: 'main',
  visibility: 'public', ownerType: 'Organization', rules: '', privatePaths: [], revision: 3 }] };
const github = { id: '101', login: 'bea-example' };
type Person = Parameters<ReturnType<typeof useRepositoryAccess>['editor']>[0];

async function setup(person: Partial<Person>, run: (command: RepoRequest) => Promise<RepoView>) {
  function Rights() {
    const git = useRepositoryAccess(scope, false);
    return <>{git.editor({ id: 'bea', displayName: 'Bea', ...person })}{git.feedback}</>;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { projectRepositories: run });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<Rights />));
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  const click = (label: string) => act(async () => button(label)!.click());
  const select = () => act(async () => {
    const field = host.querySelector('select')!;
    field.value = 'read';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { host, button, click, select, login: () => host.querySelector<HTMLInputElement>('input[placeholder="@username"]') };
}

it('starts with the account the member has confirmed and refuses another one before GitHub hears of it', async () => {
  let answer = { ...github };
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> =>
    ({ ...view, ...(command.action === 'user' && { user: answer }) }));
  const { host, click, select, login } = await setup({ github }, run);
  await click('GitHub-Zugriff');
  expect(login()?.value).toBe('bea-example');
  await select();
  // The name can belong to somebody else by now. The number of the account decides.
  answer = { ...github, id: '202' };
  await click('Einladung prüfen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht das, das die Person im Profil bestätigt hat');
  expect(host.textContent).not.toContain('Auf GitHub einladen');
  answer = { ...github };
  await click('Einladung prüfen');
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.textContent).toContain('Auf GitHub einladen');
  expect(run.mock.calls.some(([command]) => command.action === 'invite')).toBe(false);
});

it('accepts the name of an account that a company manages', async () => {
  const managed = { id: '303', login: 'bea_example' };
  const { host, button, click, select } = await setup({ github: managed }, async command =>
    ({ ...view, ...(command.action === 'user' && { user: managed }) }));
  await click('GitHub-Zugriff');
  await select();
  expect(button('Einladung prüfen')?.disabled).toBe(false);
  await click('Einladung prüfen');
  expect(host.textContent).toContain('@bea_example');
});

it('explains who has to confirm an account first instead of opening the form', async () => {
  const { host, button } = await setup({ needsGithub: true }, async () => view);
  expect(button('GitHub-Zugriff')).toBeUndefined();
  expect(host.textContent).toContain('Bea hat noch kein GitHub-Konto bestätigt');
});

it('never offers a GitHub invitation to a planning member', async () => {
  const { host, button } = await setup({ planningOnly: true, needsGithub: true }, async () => view);
  expect(button('GitHub-Zugriff')).toBeUndefined();
  expect(host.textContent).toBe('');
});

it.each([[memberGithubMissing, 'bestätigtes GitHub-Konto nötig'], [memberGithubDiffers, 'nicht das, das die Person im Profil bestätigt hat']] as const)(
  'names the reason when the service refuses the invitation (%s)', async (reason, words) => {
    const { host, click, select } = await setup({ github }, async command => ({ ...view,
      ...(command.action === 'user' && { user: github }), ...(command.action === 'invite' && { problems: [{ repositoryId: '1', reason }] }) }));
    await click('GitHub-Zugriff');
    await select();
    await click('Einladung prüfen');
    await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await click('Auf GitHub einladen');
    expect(host.querySelector('[role=alert]')?.textContent).toContain(words);
  });
