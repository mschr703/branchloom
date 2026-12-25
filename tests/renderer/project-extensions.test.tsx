// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectRole, RoleLibrary, RoleRequest } from '../../src/shared/custom-roles';
import { descriptors, type ExtensionChange, type ExtensionState } from '../../src/shared/extensions';
import { builtInReviews, type ReviewSkill, type SkillRequest } from '../../src/shared/review-skills';
import { pinned, type SkillLibraryRequest } from '../../src/shared/skill-library';
import { teamExtensionKey, type PluginDuty, type TeamExtensionEntry, type TeamExtensionItem, type TeamExtensionRequest,
  type TeamExtensionResult } from '../../src/shared/team-extensions';
import { ExtensionCatalog, MissingExtensions } from '../../src/renderer/components/ExtensionCatalog';
import { extensionStatus, noLibrary, useTeamExtensions } from '../../src/renderer/team-extensions';
import { madeUpCatalog, madeUpSkill, skillDevice } from './skill-shelf-device';

const uuid = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const scope = { workspaceId: uuid('1'), projectId: uuid('2'), expectedMemberId: uuid('3') };
const team = { projectId: scope.projectId, team: { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId } };
const plugin: TeamExtensionItem = { kind: 'plugin', id: 'repository-report', name: 'Repository Report', version: '1.0.0' };
const role = { kind: 'role', name: 'Erster Gast', mission: 'Bestelle als neuer Gast etwas zu essen.', mode: 'context' } as const satisfies TeamExtensionItem;
const skill = { kind: 'skill', role: 'qa', criteria: builtInReviews.qa.de.slice(0, 2), source: 'built-in', origin: null } satisfies TeamExtensionItem;
const own: ProjectRole = { id: 'own', name: 'Erster Gast', mission: 'Sieh dir den Eingang an.', agentId: 'claude', mode: 'required', skills: ['qa'], tools: ['proof'], advisor: null };
beforeEach(() => localStorage.clear());

/** A device with its own settings, connected to a list that behaves like the team server. */
async function mount(options: { items?: TeamExtensionItem[]; roles?: ProjectRole[]; skills?: ReviewSkill[]; installed?: string[];
  canAdd?: boolean; mine?: boolean; readOnly?: boolean; answer?: (request: TeamExtensionRequest) => TeamExtensionResult | Promise<TeamExtensionResult> | undefined;
  limited?: boolean; preview?: string[]; duty?: (items: TeamExtensionItem[]) => PluginDuty | undefined; library?: Parameters<typeof skillDevice>[0] } = {}) {
  let stamp = 10;
  const entries: TeamExtensionEntry[] = (options.items ?? []).map(item => ({ item, stamp: 'stamp-' + stamp++, addedBy: 'Mira',
    updatedAt: Date.UTC(2026, 11, 24, 12), canEdit: options.mine ?? false }));
  let plugins: ExtensionState[] = descriptors.map(entry => ({ ...entry, installed: !!options.installed?.includes(entry.id),
    enabled: !!options.installed?.includes(entry.id), review: false }));
  const library: RoleLibrary = { revision: 4, available: [], roles: options.roles ?? [], agents: [
    { id: 'claude', name: 'Claude Code', kind: 'claude', model: null }, { id: 'codex', name: 'Codex', kind: 'codex', model: 'model-x' }] };
  let active = options.skills ?? [];
  const list = (): TeamExtensionResult => {
    const items = entries.map(entry => entry.item), duty = options.duty?.(items);
    return { hidden: 0, ...(duty && { duty }), list: { ...scope, canAdd: options.canAdd ?? true, entries: entries.map(entry => ({ ...entry })) },
      skills: items.flatMap(item => item.kind === 'agent-skill' ? [{ ...item, description: 'What it says about itself', state: 'ready' as const }] : []) };
  };
  const api = {
    skillLibrary: skillDevice(options.library),
    extensionCatalog: vi.fn(async () => plugins),
    changeExtension: vi.fn(async (change: ExtensionChange) => plugins = plugins.map(entry => entry.id === change.id
      ? { ...entry, installed: change.action !== 'remove', enabled: change.action !== 'disable' } : entry)),
    customRoles: vi.fn(async (request: RoleRequest): Promise<RoleLibrary> => {
      if (options.limited) throw Error('Project access changed');
      if (request.action === 'save') library.roles = [...library.roles.filter(item => item.id !== request.role.id), { id: 'new', ...request.role }];
      return { ...library, roles: [...library.roles] };
    }),
    reviewSkills: vi.fn(async (request: SkillRequest) => {
      if (options.limited) throw Error('SKILL_ACCESS');
      if (request.action === 'preview') return { revision: 7, active, draft: { role: request.role, criteria: options.preview ?? builtInReviews.qa.de,
        source: 'built-in' as const, digest: '', ticket: 'ticket' } };
      if (request.action === 'activate') active = [{ role: 'qa', criteria: request.selected.map(index => builtInReviews.qa.de[index]!), source: 'built-in', digest: '' }];
      return { revision: 7, active };
    }),
    teamExtensions: vi.fn(async (request: TeamExtensionRequest): Promise<TeamExtensionResult> => {
      const special = await options.answer?.(request);
      if (special) return special;
      const op = request.operation;
      const key = op.action === 'put' ? op.item.kind + teamExtensionKey(op.item) : op.action === 'remove' ? op.kind + op.key : '';
      const index = entries.findIndex(entry => entry.item.kind + teamExtensionKey(entry.item) === key);
      if (op.action !== 'read' && (entries[index]?.stamp ?? null) !== op.expected) return { error: 'changed' };
      if (op.action === 'remove') entries.splice(index, 1);
      if (op.action === 'put') entries.splice(index < 0 ? 0 : index, index < 0 ? 0 : 1, { item: op.item, stamp: 'stamp-' + stamp++, addedBy: 'Jo', updatedAt: 5, canEdit: true });
      return list();
    }),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value() {} });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
  const onManage = vi.fn();
  function Device({ open = true, member = scope.expectedMemberId }: { open?: boolean; member?: string }) {
    const shared = useTeamExtensions({ ...scope, expectedMemberId: member }, team, options.readOnly ?? false);
    return <><output><MissingExtensions shared={shared} language="de" /></output>
      {open && <ExtensionCatalog language="de" project={team} shared={shared} onClose={vi.fn()} onManage={onManage} />}</>;
  }
  const render = (props: Parameters<typeof Device>[0] = {}) => act(async () => root.render(<Device {...props} />));
  await render();
  const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
  const click = (name: string, within?: ParentNode) => act(async () => {
    const found = button(name, within);
    if (!found) throw Error('Missing button: ' + name);
    found.click();
  });
  const row = (id: string) => host.querySelector<HTMLElement>(`[data-extension="${id}"]`)!;
  return { api, host, entries, render, click, button, row, onManage, library, count: () => host.querySelector('output')!.textContent,
    status: (id: string) => row(id).querySelector('.extension-state')?.textContent, alert: () => host.querySelector('[role=alert]')?.textContent,
    tab: () => host.querySelector('.extension-filters [aria-pressed=true]')!.textContent };
}
const changes = (api: { teamExtensions: ReturnType<typeof vi.fn> }) => api.teamExtensions.mock.calls
  .map(([request]) => (request as TeamExtensionRequest).operation).filter(op => op.action !== 'read');

it('opens with what the project uses and only says what is missing here', async () => {
  const { api, host, tab, status, count, row } = await mount({ items: [plugin, role, skill] });
  expect(tab()).toContain('Für alle im Projekt');
  expect(status('plugin:repository-report')).toBe('Fehlt bei dir');
  expect(row('plugin:repository-report').textContent).toContain('Freiwillig · von Mira · 24. Dez.');
  expect(count()).toBe('3');
  expect(host.querySelector('output [role=img]')!.getAttribute('aria-label')).toBe('3 fehlen bei dir');
  expect(api.changeExtension).not.toHaveBeenCalled();
  expect(changes(api)).toEqual([]);
  expect(api.customRoles.mock.calls.every(([request]) => request.action === 'list')).toBe(true);
  expect(api.reviewSkills.mock.calls.every(([request]) => request.action === 'list')).toBe(true);
});

it('installs a plugin of the project only after the own confirmation', async () => {
  const { api, click, row, status, count, button } = await mount({ items: [plugin] });
  await click('Installieren', row('plugin:repository-report'));
  expect(api.changeExtension).not.toHaveBeenCalled();
  expect(row('plugin:repository-report').textContent).toContain('Dateinamen im lokalen Git-Stand lesen');
  await click('Zulassen und installieren');
  expect(api.changeExtension).toHaveBeenCalledExactlyOnceWith({ id: 'repository-report', version: '1.0.0', action: 'install' });
  expect(status('plugin:repository-report')).toBe('Aktiv bei dir');
  expect(count()).toBe('');
  expect(changes(api)).toEqual([]);
  expect(document.activeElement?.textContent).toBe('Repository Report');
  // Someone else's entry cannot be removed here.
  await click('Repository Report');
  expect(button('Für alle entfernen')).toBeUndefined();
});

it.each([['Für alle im Projekt', true], ['Nur für mich', false]])('installs a plugin of the library with one of two buttons: %s', async (name, share) => {
  const { api, host, click, row } = await mount();
  expect(host.querySelector('.extension-note')!.textContent).toContain('Noch gilt nichts für alle.');
  await click('Plugins');
  const report = [...host.querySelectorAll('article')].find(item => item.textContent!.includes('Repository Report'))!;
  await click('Installieren', report);
  expect(report.textContent).toContain('Jeder im Projekt muss es selbst erlauben.');
  await click(name, report);
  expect(api.changeExtension).toHaveBeenCalledExactlyOnceWith({ id: 'repository-report', version: '1.0.0', action: 'install' });
  // For everybody means that everybody has to allow it.
  expect(changes(api)).toEqual(share ? [{ action: 'put', item: { ...plugin, required: true }, expected: null }] : []);
  await click('Für alle im Projekt', host.querySelector('nav')!);
  expect(!!row('plugin:repository-report')).toBe(share);
  await click('Nur für mich', host.querySelector('nav')!);
  expect(host.querySelector('.extension-content')!.textContent!.includes('Repository Report')).toBe(!share);
});

it('shares the text of a role but neither its agent nor its checks', async () => {
  const { api, host, click, row, status } = await mount({ roles: [own] });
  await click('Nur für mich');
  await click('Erster Gast');
  const mine = [...host.querySelectorAll('article')].find(item => item.textContent!.includes('Erster Gast'))!;
  expect(mine.textContent).toContain('Dein Agent und deine Zugänge bleiben bei dir.');
  expect(changes(api)).toEqual([]);
  await click('Für alle im Projekt', mine);
  expect(changes(api)).toEqual([{ action: 'put', expected: null, item: { kind: 'role', name: own.name, mission: own.mission, mode: 'context' } }]);
  // What counts for everybody no longer stands under what is only here.
  expect(host.querySelector('.extension-content')!.textContent).not.toContain('Erster Gast');
  await click('Für alle im Projekt');
  expect(status('role:erster gast')).toBe('Aktiv bei dir');
});

it('sets up a role with a free agent of this device', async () => {
  const { api, click, row, status } = await mount({ items: [role], roles: [{ ...own, name: 'Prüfer' }] });
  await click('Übernehmen', row('role:erster gast'));
  const options = [...row('role:erster gast').querySelectorAll('option')].map(option => option.textContent);
  expect(options).toEqual(['Codex · model-x']);
  await click('Übernehmen', row('role:erster gast').querySelector('section')!);
  expect(api.customRoles).toHaveBeenCalledWith({ ...team, action: 'save', revision: 4,
    role: { name: role.name, mission: role.mission, mode: 'context', agentId: 'codex', skills: [], tools: [], advisor: null } });
  expect(status('role:erster gast')).toBe('Aktiv bei dir');
});

it('points to the role settings when no agent is free', async () => {
  const { click, row, onManage } = await mount({ items: [role],
    roles: [{ ...own, name: 'A' }, { ...own, id: 'b', name: 'B', agentId: 'codex' }] });
  await click('Übernehmen', row('role:erster gast'));
  expect(row('role:erster gast').textContent).toContain('Dafür fehlt ein freier Agent.');
  await click('Im Projekt öffnen', row('role:erster gast'));
  expect(onManage).toHaveBeenCalledExactlyOnceWith({ panel: 'roles' });
});

it('aligns a changed role in both directions and keeps the own agent', async () => {
  const first = await mount({ items: [role], roles: [own], mine: true });
  expect(first.status('role:erster gast')).toBe('Bei dir anders');
  await first.click('Angleichen', first.row('role:erster gast'));
  expect(first.row('role:erster gast').querySelector('.extension-yours')!.textContent).toContain(own.mission);
  await first.click('Angleichen', first.row('role:erster gast').querySelector('.extension-setup')!);
  expect(first.library.roles).toEqual([{ ...own, mission: role.mission }]);
  const second = await mount({ items: [role], roles: [own], mine: true });
  await second.click('Angleichen', second.row('role:erster gast'));
  await second.click('Für alle ersetzen', second.row('role:erster gast'));
  expect(changes(second.api)).toEqual([{ action: 'put', expected: 'stamp-10', item: { ...role, mission: own.mission } }]);
  expect(second.library.roles).toEqual([own]);
});

it('takes over questions only when their source still says the same', async () => {
  const good = await mount({ items: [skill] });
  await good.click('Übernehmen', good.row('skill:qa'));
  await good.click('Übernehmen', good.row('skill:qa').querySelector('section')!);
  expect(good.api.reviewSkills).toHaveBeenCalledWith({ ...team, action: 'preview', role: 'qa', from: { source: 'built-in', language: 'de' } });
  expect(good.api.reviewSkills).toHaveBeenCalledWith({ ...team, action: 'activate', revision: 7, ticket: 'ticket', selected: [0, 1], confirmed: true });
  expect(good.status('skill:qa')).toBe('Aktiv bei dir');
  const origin = 'https://github.com/example-owner/example-skills/blob/' + 'a'.repeat(40) + '/SKILL.md';
  const moved = await mount({ items: [{ ...skill, source: 'github', origin }], preview: ['Something else entirely?'] });
  await moved.click('Übernehmen', moved.row('skill:qa'));
  await moved.click('Übernehmen', moved.row('skill:qa').querySelector('section')!);
  expect(moved.api.reviewSkills).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview', from: { source: 'github', url: origin } }));
  expect(moved.api.reviewSkills.mock.calls.some(([request]) => request.action === 'activate')).toBe(false);
  expect(moved.alert()).toContain('Das hat nicht geklappt');
});

it('removes an entry after a second step and leaves this device alone', async () => {
  const { api, click, row, host } = await mount({ items: [plugin], mine: true, installed: ['repository-report'] });
  await click('Repository Report');
  await click('Für alle entfernen');
  expect(changes(api)).toEqual([]);
  expect(row('plugin:repository-report').textContent).toContain('Wer es schon nutzt, behält es.');
  await click('Abbrechen', row('plugin:repository-report'));
  await click('Für alle entfernen');
  await click('Für alle entfernen');
  expect(changes(api)).toEqual([{ action: 'remove', kind: 'plugin', key: 'repository-report', expected: 'stamp-10' }]);
  expect(api.changeExtension).not.toHaveBeenCalled();
  await click('Nur für mich');
  expect(host.querySelector('.extension-content')!.textContent).toContain('Repository Report');
});

it('keeps the entry and says why when a change fails', async () => {
  let error: 'failed' | 'unsafe' | 'changed' = 'failed';
  const { api, click, row, alert } = await mount({ items: [plugin], mine: true, answer: request => request.operation.action === 'read' ? undefined : { error } });
  await click('Repository Report');
  await click('Für alle entfernen');
  await click('Für alle entfernen');
  expect(alert()).toContain('Das hat nicht geklappt');
  expect(row('plugin:repository-report')).toBeTruthy();
  error = 'changed';
  const reads = api.teamExtensions.mock.calls.length;
  await click('Für alle entfernen');
  expect(alert()).toContain('Jemand hat diesen Eintrag gerade geändert');
  expect(api.teamExtensions.mock.calls.length).toBe(reads + 2);
});

it('skips an entry on this device until someone changes it', async () => {
  const { click, row, count, status, entries, render } = await mount({ items: [plugin] });
  await click('Überspringen', row('plugin:repository-report'));
  expect(status('plugin:repository-report')).toBe('Von dir übersprungen');
  expect(count()).toBe('');
  entries[0]!.stamp = 'stamp-99';
  await render({ open: false });
  await render();
  expect(status('plugin:repository-report')).toBe('Fehlt bei dir');
  expect(count()).toBe('1');
});

it.each([{ canAdd: false }, { readOnly: true }])('offers no changes to the list with %o', async rights => {
  const { host, click, button } = await mount({ items: [plugin], roles: [own], installed: ['repository-report'], mine: !!rights.readOnly, ...rights });
  await click('Repository Report');
  for (const name of ['Für alle entfernen', 'Zur Pflicht machen']) expect(button(name)).toBeUndefined();
  await click('Rollen');
  await click('Erster Gast');
  expect(button('Für alle im Projekt', host.querySelector('.extension-content')!)).toBeUndefined();
});

it('names what a member cannot set up and does not count it', async () => {
  const unknown: TeamExtensionItem = { kind: 'plugin', id: 'night-theme', name: 'Night Theme', version: '2.0.0' };
  const { status, count, row } = await mount({ items: [role, skill, unknown, { ...plugin, version: '1.1.0' }], limited: true });
  expect(status('role:erster gast')).toBe('Dafür brauchst du das Recht, Agenten zu starten');
  expect(status('skill:qa')).toBe('Gilt beim Team-Manager');
  expect(status('plugin:night-theme')).toBe('Braucht eine neuere App');
  expect(status('plugin:repository-report')).toBe('Braucht eine neuere App');
  expect(row('plugin:night-theme').querySelector('.extension-actions')!.textContent).toBe('');
  expect(count()).toBe('');
});

it('stays as before with an older team server and says so', async () => {
  const { tab, click, host, count } = await mount({ answer: () => ({ error: 'unsupported' }) });
  expect(tab()).toBe('Skills');
  await click('Plugins');
  await click('Installieren');
  expect(host.querySelector('.extension-steps')!.textContent).toBe('Zulassen und installierenAbbrechen');
  await click('Für alle im Projekt');
  expect(host.querySelector('.extension-list')!.textContent).toContain('kommt mit dem nächsten Update des Teamservers');
  expect(count()).toBe('');
});

it('offers a retry when the list cannot be loaded', async () => {
  let down = true;
  const { host, click, row } = await mount({ items: [plugin], answer: () => down ? { error: 'failed' } : undefined });
  expect(host.querySelector('.extension-list [role=alert]')!.textContent).toContain('konnte nicht geladen werden');
  down = false;
  await click('Neu laden');
  expect(row('plugin:repository-report')).toBeTruthy();
});

it('shows the way to the library while nothing counts for everybody', async () => {
  const { host, button, click, tab } = await mount();
  expect(host.querySelector('.extension-note')!.textContent).toContain('Such dir in der Bibliothek etwas aus');
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zzz');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Bibliothek öffnen');
  expect(tab()).toBe('Skills');
  expect(search.value).toBe('');
  expect(host.querySelectorAll('.skill-cell').length).toBeGreaterThan(0);
  expect(document.activeElement).toBe(search);
  expect(button('Bibliothek öffnen')).toBeUndefined();
});

it.each([['may only read', { canAdd: false }], ['looks at an archived project', { readOnly: true }]])('says who decides when somebody %s', async (_, options) => {
  const { host, button } = await mount(options);
  expect(host.querySelector('.extension-note')!.textContent).toBe('Noch gilt nichts für alle.Owner und Admins legen hier fest, was alle nutzen.');
  expect(button('Bibliothek öffnen')).toBeUndefined();
});

it('never shows a late answer for another account', async () => {
  let release!: (result: TeamExtensionResult) => void;
  const late = new Promise<TeamExtensionResult>(resolve => { release = resolve; });
  const other = uuid('4');
  const { host, render } = await mount({ items: [plugin],
    answer: request => request.expectedMemberId === other ? { hidden: 0, list: { ...scope, expectedMemberId: other, canAdd: false, entries: [] } } : late });
  await render({ member: other });
  await act(async () => release({ hidden: 0, list: { ...scope, canAdd: true, entries: [{ item: plugin, stamp: 's', addedBy: null, updatedAt: 1, canEdit: true }] } }));
  expect(host.textContent).not.toContain('Repository Report');
  expect(host.textContent).toContain('Noch gilt nichts für alle.');
});

it('judges an entry only by what this device really has', () => {
  const [, report] = descriptors.map(entry => ({ ...entry, installed: true, enabled: true, review: false }));
  const check = (change: Partial<ExtensionState>) => extensionStatus(plugin, [{ ...report!, ...change }], noLibrary);
  expect(check({})).toBe('active');
  expect(check({ enabled: false })).toBe('off');
  expect(check({ enabled: false, installed: false })).toBe('missing');
  expect(check({ enabled: false, review: true })).toBe('differs');
  expect(check({ enabled: false, blocked: true })).toBe('blocked');
  expect(extensionStatus(role, [], { ...noLibrary, roles: [{ ...own, name: 'ERSTER  gast', mission: role.mission }] })).toBe('active');
  expect(extensionStatus(role, [], { ...noLibrary, roles: [{ ...own, mission: role.mission, mode: 'manual' }] })).toBe('differs');
  // A failed look at this device is neither missing rights nor a missing entry.
  expect(extensionStatus(role, [], { ...noLibrary, problems: { roles: 'limited' } })).toBe('limited');
  expect(extensionStatus(role, [], { ...noLibrary, problems: { roles: 'failed' } })).toBe('unknown');
});

const required = { ...plugin, required: true } as const satisfies TeamExtensionItem;
const waitingFor = (...waiting: string[]) => (items: TeamExtensionItem[]): PluginDuty | undefined => items.some(item => item.kind === 'plugin' && item.required)
  ? { exempt: true, plugins: [{ id: 'repository-report', version: '1.0.0', given: true, here: true, waiting }] } : undefined;

it('shows the owner who still has to allow a plugin and takes the duty back', async () => {
  const { api, click, row } = await mount({ items: [required], mine: true, installed: ['repository-report'], duty: waitingFor('Ben', 'Cem') });
  const entry = () => row('plugin:repository-report');
  expect(entry().textContent).toContain('Pflicht · von Mira');
  expect(entry().textContent).toContain('Fehlt noch bei: Ben, Cem');
  await click('Repository Report');
  await click('Pflicht zurücknehmen');
  expect(changes(api)).toEqual([{ action: 'put', item: plugin, expected: 'stamp-10' }]);
  expect(entry().textContent).toContain('Freiwillig');
  expect(entry().textContent).not.toContain('Fehlt noch bei');
  await click('Repository Report');
  await click('Zur Pflicht machen');
  expect(changes(api).at(-1)).toEqual({ action: 'put', item: required, expected: 'stamp-11' });
});

it('asks a member to allow a required plugin and never offers to skip it', async () => {
  const { host, row, status, button } = await mount({ items: [required], canAdd: false,
    duty: () => ({ exempt: false, plugins: [{ id: 'repository-report', version: '1.0.0', given: false, here: false, waiting: [] }] }) });
  expect(status('plugin:repository-report')).toBe('Du musst es noch erlauben');
  expect(button('Installieren', row('plugin:repository-report'))!.className).toBe('primary-button');
  expect(button('Überspringen')).toBeUndefined();
  // Names of others are nobody's business but the owner's.
  expect(host.textContent).not.toContain('Fehlt noch bei');
});

const [colour, copy] = madeUpCatalog().skills as [ReturnType<typeof madeUpSkill>, ReturnType<typeof madeUpSkill>];
const shareable = (skill: Parameters<typeof pinned>[0]) => ({ kind: 'agent-skill' as const, ...pinned(skill) });
const asked = (api: { skillLibrary: ReturnType<typeof skillDevice> }, action: SkillLibraryRequest['action']) => api.skillLibrary.mock.calls.map(([request]) => request).filter(request => request.action === action);

it('puts a skill in for everybody after showing its text, source, version and licence', async () => {
  const { api, host, click } = await mount();
  await click('Skills');
  await act(async () => host.querySelector<HTMLButtonElement>('.skill-cell')!.click());
  const review = host.querySelector('.skill-review')!;
  for (const text of ['Read this about Colour', 'example/skills/skills/colour', 'aaaaaaaa, fest', 'MIT', 'Für alle gilt sofort bei jedem Mitglied.']) expect(review.textContent).toContain(text);
  expect(changes(api)).toEqual([]);
  await click('Für alle im Projekt', review);
  expect(changes(api)).toEqual([{ action: 'put', item: shareable(colour), expected: null }]);
  expect(asked(api, 'install')).toEqual([]);
  expect(host.querySelector('.skill-review')).toBeNull();
  expect(host.querySelector('.skill-cell')!.textContent).toContain('Für alle');
  await click('Für alle im Projekt');
  expect(host.querySelector('.extension-kind')!.textContent).toBe('SkillsColourKurz: colour');
});

it('keeps a skill to oneself and removes it again', async () => {
  const { api, host, click } = await mount({ canAdd: false });
  await click('Skills');
  const first = () => act(async () => host.querySelector<HTMLButtonElement>('.skill-cell')!.click());
  await first();
  const review = () => host.querySelector('.skill-review')!;
  expect(review().querySelector('footer')!.textContent).toContain('Für alle legen es Owner und Admins fest.');
  expect([...review().querySelectorAll('footer button')].map(item => item.textContent)).toEqual(['Nur für mich']);
  await click('Nur für mich', review());
  expect(asked(api, 'install')).toEqual([{ action: 'install', scope: team, tickets: ['ticket-1'] }]);
  expect(changes(api)).toEqual([]);
  await click('Nur für mich');
  await first();
  await click('Entfernen', review());
  expect(asked(api, 'remove')).toEqual([{ action: 'remove', scope: team, key: 'example/skills/skills/colour' }]);
  expect(host.querySelector('.extension-content')!.textContent).toContain('Noch nichts installiert.');
});

it('puts a whole pack in for everybody but leaves out what may not be passed on', async () => {
  const closed = { ...copy, license: 'own-terms' };
  const { api, host, click } = await mount({ items: [shareable(colour)], library: { catalog: madeUpCatalog({ skills: [colour, closed, madeUpSkill('layout', 'design')],
    packs: [{ ...madeUpCatalog().packs[0]!, skills: ['colour', 'copy', 'layout'] }] }) } });
  await click('Skills');
  await act(async () => host.querySelector<HTMLButtonElement>('.skill-packs button')!.click());
  const review = host.querySelector('.skill-review')!;
  expect([...review.querySelectorAll('.skill-reviewed strong')].map(item => item.textContent)).toEqual(['Colour', 'Copy', 'Layout']);
  expect(review.querySelector('footer')!.textContent).toContain('Ohne freie Lizenz nur für dich: Copy');
  await click('Für alle im Projekt', review);
  expect(changes(api).map(change => change.action === 'put' && change.item.kind === 'agent-skill' && change.item.title)).toEqual(['Layout']);
});

it('shows what is new before a newer version counts for everybody', async () => {
  const older = { ...colour, revision: 'c'.repeat(40), digest: 'f'.repeat(64) };
  const { api, host, click } = await mount({ items: [shareable(older)], mine: true,
    library: { preview: () => ({ changed: [{ path: 'SKILL.md', before: 'Same\nOld rule\n', after: 'Same\nNew rule\n' }] }) } });
  const cell = host.querySelector<HTMLButtonElement>('.skill-cell')!;
  expect(cell.textContent).toContain('Neue Fassung');
  // Nothing changes on its own.
  expect(changes(api)).toEqual([]);
  await act(async () => cell.click());
  const review = host.querySelector('.skill-review')!;
  expect([...review.querySelectorAll('.skill-changes [data-kind=added], .skill-changes [data-kind=removed]')].map(item => item.textContent)).toEqual(['−Old rule', '+New rule']);
  await click('Neue Fassung für alle', review);
  expect(changes(api)).toEqual([{ action: 'put', item: shareable(colour), expected: 'stamp-10' }]);
});

it('says why nothing was installed and only offers another try where it can help', async () => {
  let error: 'network' | 'changed' | 'withdrawn' | undefined = 'network';
  const { host, click, button } = await mount({ library: { answer: request => request.action === 'preview' && error ? { error } : undefined } });
  await click('Skills');
  const cell = host.querySelector<HTMLButtonElement>('.skill-cell')!;
  cell.focus();
  await act(async () => cell.click());
  const review = () => host.querySelector('.skill-review')!;
  expect(review().querySelector('[role=alert]')!.textContent).toContain('GitHub ist gerade nicht erreichbar.');
  expect(review().querySelector('footer')).toBeNull();
  error = 'changed';
  await click('Noch einmal', review());
  expect(review().querySelector('[role=alert]')!.textContent).toContain('Es wurde nichts installiert.');
  error = 'withdrawn';
  await click('Noch einmal', review());
  expect(review().querySelector('[role=alert]')!.textContent).toContain('Diese Fassung wurde zurückgezogen.');
  expect(button('Noch einmal')).toBeUndefined();
  await click('Zurück', review());
  expect(document.activeElement).toBe(cell);
});
