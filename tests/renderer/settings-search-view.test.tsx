// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountActions } from '../../src/renderer/components/AccountEntry';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import type { ProjectStudio } from '../../src/shared/roblox-studio';
import { settingTargets } from '../../src/renderer/settings-search';

const project = { id: 'p', name: 'Sample project', path: 'C:\\Samples\\project', createdAt: '' };
const sharedProject = { workspaceId: 'w', projectId: 's', expectedMemberId: 'm', projectName: 'Shared sample' };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const input = () => host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
const panel = () => host.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
const active = () => host.querySelector('#' + input().getAttribute('aria-activedescendant'));
const search = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const key = (name: string, init: KeyboardEventInit = {}) => act(async () => {
  input().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
});
const render = (props: ComponentProps<typeof ProjectSettingsView> = {}, open?: ReturnType<typeof vi.fn>) =>
  act(async () => root.render(<AccountActions.Provider value={open ? { open, personal: null } : null}>
    <ProjectSettingsView onThemeChange={() => undefined} {...props} /></AccountActions.Provider>));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('studio', {
    projectCodexWorkflowAccess: vi.fn().mockResolvedValue({ mode: 'workspace' }),
    directReviewRoute: vi.fn().mockResolvedValue({ enabled: false, targetColumnId: null, revision: 0 }),
    designCheck: vi.fn().mockResolvedValue({ projectId: 'p', revision: 0, mode: 'suggest', reviewer: null, reviewers: [],
      settings: { mode: null, rules: { also: [], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null }, pages: { state: 'none', preview: null }, tests: { state: 'off', script: null, command: null, scripts: ['test'] } }),
    gitDefaults: vi.fn().mockResolvedValue({ projectId: 'p', repositoryId: 'r', repositoryPath: 'C:\\Samples\\project', checkedOut: 'main', baseMissing: false,
      defaults: { baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false }, branches: [{ ref: 'refs/heads/main', name: 'main', remote: false }],
      fetch: { remote: null, lastSuccessAt: null, lastAttemptAt: null, problem: null, nextAt: null } }),
    snapshot: vi.fn().mockResolvedValue({ columns: [], agents: [], workflows: [] }),
    agentBrowserPolicy: vi.fn().mockResolvedValue({ projectId: 'p', enabled: false, origin: '' }),
    agentBrowserAvailable: vi.fn().mockResolvedValue(true),
    teamBoardInvites: vi.fn().mockResolvedValue([]), teamBoardComments: vi.fn().mockResolvedValue([]),
    teamWorkspace: vi.fn().mockRejectedValue(new Error('offline')),
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

it('jumps from another section straight to the matching control', async () => {
  await render({ project, initialSection: 'updates', theme: 'stone' });
  await search('Nachtmodus');
  expect(options()[0]?.textContent).toContain('Dieses Gerät');
  await key('Enter');
  expect(panel().id).toBe('settings-panel-app');
  expect(document.activeElement).toBe(host.querySelector('input[name="app-theme"][value="stone"]'));
  expect(input().value).toBe('');
  expect(options()).toHaveLength(0);
});

it('opens a hit by mouse and focuses its first usable control', async () => {
  await render({ project });
  await search('Gastlink');
  await act(async () => options()[0]!.click());
  expect(panel().id).toBe('settings-panel-team');
  expect(document.activeElement).toBe(host.querySelector('#team-board-guest-p'));
});

it('finds the Git defaults and focuses the base branch', async () => {
  await render({ project, initialSection: 'git' });
  await search('Basisbranch');
  await act(async () => options()[0]!.click());
  expect(panel().id).toBe('settings-panel-git');
  expect(document.activeElement).toBe(host.querySelector('#git-base-p'));
});

it('finds the test after the work and the design review in the same panel', async () => {
  await render({ project, initialSection: 'checks' });
  await search('Testbefehl');
  await act(async () => options()[0]!.click());
  expect(document.activeElement).toBe(host.querySelector('.card-test-settings select[name=script]'));
  await search('Designprüfung');
  await act(async () => options()[0]!.click());
  expect(host.querySelector('.project-design-check')!.contains(document.activeElement)).toBe(true);
});

it('still lands on the section when its controls cannot be used yet', async () => {
  vi.mocked(window.studio.projectCodexWorkflowAccess).mockReturnValue(new Promise(() => undefined));
  await render({ project });
  await search('Sandbox');
  await key('Enter');
  expect(document.activeElement).toBe(host.querySelector('.project-agent-rights h4'));
});

it('moves through the hits with the arrow keys and clears with Escape', async () => {
  await render({ project });
  await search('Codex');
  expect(input().getAttribute('aria-expanded')).toBe('true');
  expect(active()).toBe(options()[0]);
  await key('ArrowDown');
  expect(active()).toBe(options()[1]);
  await key('ArrowUp'); await key('ArrowUp');
  expect(active()).toBe(options().at(-1));
  await key('Escape');
  expect(input().value).toBe('');
  expect(input().getAttribute('aria-expanded')).toBe('false');
  expect(panel().id).toBe('settings-panel-app');
});

it('does not open a hit while an input method is still composing', async () => {
  await render({ project, language: 'zh-CN', initialSection: 'updates' });
  await search('语言');
  await key('Enter', { isComposing: true });
  expect(panel().id).toBe('settings-panel-updates');
});

it('leads to settings that live in another view or in the account', async () => {
  const onNavigate = vi.fn(); const open = vi.fn();
  await render({ project, onNavigate }, open);
  await search('Denkstufe'); await key('Enter');
  expect(onNavigate).toHaveBeenLastCalledWith('board');
  await search('Profilbild'); await key('Enter');
  expect(open).toHaveBeenCalledWith({ page: 'teams' });
});

it('shows that columns of a connected local project belong to the team', async () => {
  await render({ project, teamLinked: true, onNavigate: vi.fn() });
  await search('Spaltenfarbe');
  expect(options()[0]?.textContent).toContain('Gemeinsam im Team');
});

it('hides hits it cannot open', async () => {
  await render({ project });
  await search('Denkstufe');
  expect(options()).toHaveLength(0);
  await search('Profilbild');
  expect(options()).toHaveLength(0);
});

it('announces when nothing matches', async () => {
  await render({ project });
  await search('xyzxyz');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Keine passende Einstellung');
  expect(input().getAttribute('aria-expanded')).toBe('false');
});

it('separates device, project folder and team rules in the panels', async () => {
  await render({ project });
  const scope = (section: string) => host.querySelector(`#settings-panel-${section} .settings-scope`)?.textContent;
  expect(scope('app')).toBe('Dieses Gerät');
  for (const section of ['rights', 'browser', 'checks', 'git']) expect(scope(section)).toBe('Dieses Projekt auf diesem Gerät · ' + project.path);
  expect(scope('agents')).toBe('Dieses Gerät');
  await render({ sharedProject, project });
  await act(async () => host.querySelector<HTMLButtonElement>('#settings-tab-team')!.click());
  expect(scope('team')).toBe('Gemeinsam im Team');
  expect(host.textContent).not.toContain(project.path);
});

it('finds shared rules in a team project and drops the search when the project changes', async () => {
  await render({ sharedProject });
  await search('Projektpause'); await key('Enter');
  expect(panel().id).toBe('settings-panel-workflows');
  expect(document.activeElement).toBe(panel().querySelector('h3'));
  await search('Mitglieder');
  expect(options().length).toBeGreaterThan(0);
  await render({ project });
  expect(input().value).toBe('');
});

describe('a setting that is only there after a moment', () => {
  const studio: ProjectStudio = { projectId: 'p', shared: false, state: 'closed', place: null, open: [{ key: 'one', name: 'Beispielspiel', saved: true }] };
  /** The page asks twice: first what the project allows, then what Studio says. */
  async function slowly(props: ComponentProps<typeof ProjectSettingsView> = {}) {
    let allow: (value: object) => void = () => undefined, answer: (value: object) => void = () => undefined;
    // What a shared project reads for this section.
    const member = { id: 'm', role: 'editor', displayName: 'Ada', workspaceId: 'w', revokedAt: null };
    Object.assign(window.studio, { teamWorkspace: async () => ({ member, projects: [{ id: 's', name: 'Shared sample' }] }), teamProjectMembers: async () => [{ ...member, projectAccess: 'edit' }],
      teamManagerSettings: async () => ({ workspaceId: 'w', agentId: null }) });
    Object.assign(window.studio, { claudeCommands: () => new Promise(resolve => { allow = resolve; }), projectStudio: () => new Promise(resolve => { answer = resolve; }) });
    await render({ project, initialSection: 'rights', initialTarget: settingTargets.studio, ...props });
    return { allow: () => act(async () => allow({ projectId: 'p', allowed: true, shared: false, revision: 0 })), answer: () => act(async () => answer(studio)) };
  }
  const block = () => host.querySelector('.roblox-studio-settings');
  const scrolled = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1) as unknown as Element;

  it('is brought into view as soon as it appears, and stays there while more loads around it', async () => {
    const { allow, answer } = await slowly();
    expect(panel().id).toBe('settings-panel-rights');
    await allow();
    expect(block()).toBeNull();
    await answer();
    expect(block()!.contains(document.activeElement)).toBe(true);
    expect(block()!.contains(scrolled())).toBe(true);
    // Something above it grows. Nobody has touched the page, so the setting keeps its place.
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await act(async () => { panel().prepend(document.createElement('p')); });
    expect(block()!.contains(scrolled())).toBe(true);
  });

  it.each([['scrolls', 'wheel'], ['clicks', 'pointerdown'], ['uses the keyboard', 'keydown']])('leaves the page alone once the person %s', async (_, event) => {
    const { allow, answer } = await slowly();
    await allow();
    const focus = document.activeElement;
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await act(async () => { panel().dispatchEvent(new Event(event, { bubbles: true })); });
    await answer();
    expect(block()).not.toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(focus);
  });

  it('is found by the search in a shared project too, where the section opens only then', async () => {
    const { allow, answer } = await slowly({ project: undefined, sharedProject, initialSection: 'team', initialTarget: undefined });
    await search('Roblox');
    await act(async () => options()[0]!.click());
    expect(panel().id).toBe('settings-panel-agents');
    await allow(); await answer();
    expect(block()!.contains(document.activeElement)).toBe(true);
  });

  it('opens at its section alone when nothing in it is meant', async () => {
    const { allow, answer } = await slowly({ initialTarget: undefined });
    await allow(); await answer();
    expect(panel().id).toBe('settings-panel-rights');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});
