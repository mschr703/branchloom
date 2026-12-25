// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamMemberProviders } from '../../src/renderer/components/TeamMemberProviders';
import type { MemberProvider, ProviderUsage, UsageSharing } from '../../src/shared/team-providers';

const scope = { workspaceId: 'team', projectId: 'project', expectedMemberId: 'robin' };
const at = '2026-12-23T13:20:00.000Z';
const codex: MemberProvider = { kind: 'codex', setUpAt: at, usedAt: at };
const gemini: MemberProvider = { kind: 'gemini', setUpAt: at, usedAt: null };

const usage: ProviderUsage = { measuredAt: at, windows: [{ leftPercent: 62, minutes: 300, resetsAt: '2026-12-23T16:40:00.000Z' },
  { leftPercent: 81, minutes: 10_080, resetsAt: '2026-12-28T16:40:00.000Z' }] };

let cleanup = async () => {};
afterEach(async () => { await cleanup(); vi.unstubAllGlobals(); });

async function show(member: { providers?: MemberProvider[]; providersHidden?: true }, own?: typeof scope, sharing: UsageSharing = { on: false, now: null }) {
  const save = vi.fn(async ({ shown }: { shown: boolean }) => ({ shown }));
  const saved = vi.fn();
  const share = vi.fn(async ({ on }: { on: boolean }): Promise<UsageSharing> => ({ ...sharing, on }));
  vi.stubGlobal('studio', { setTeamProviderSharing: save, teamUsageSharing: vi.fn(async () => sharing), setTeamUsageSharing: share });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (next = member) => act(async () => root.render(<TeamMemberProviders member={{ displayName: 'Robin', ...next }} scope={own} onSaved={saved} />));
  await render();
  const click = (element: Element | null | undefined) => act(async () => { (element as HTMLElement).click(); });
  const switches = () => [...document.querySelectorAll<HTMLButtonElement>('dialog [role=switch]')];
  return { host, save, share, saved, usage: () => switches()[1]!, render, click, open: () => click(host.querySelector('.team-providers button')),
    dialog: () => document.querySelector<HTMLDialogElement>('dialog'), toggle: () => document.querySelector<HTMLButtonElement>('dialog [role=switch]') };
}

it('names each provider with its proven last use and says when it was never used here', async () => {
  const { host } = await show({ providers: [codex, gemini, { kind: 'custom', setUpAt: null, usedAt: at }] });
  const rows = [...host.querySelectorAll('li')];
  expect(rows.map(row => row.querySelector('strong')!.textContent)).toEqual(['Codex', 'Gemini CLI', 'Eigener CLI-Agent']);
  expect(rows[0]!.textContent).toContain('zuletzt benutzt 23.12.26');
  expect(rows[0]!.querySelector('time')!.dateTime).toBe(at);
  expect(rows[1]!.textContent).toBe('Gemini CLIeingerichtet');
  expect(rows[2]!.title).toContain('kein Gerät');
  // Somebody else has nothing to decide here.
  expect(host.querySelector('button')).toBeNull();
});

it('keeps a row short however many agents a member has set up', async () => {
  const claude: MemberProvider = { kind: 'claude', setUpAt: at, usedAt: '2026-12-22T08:00:00.000Z' };
  const f = await show({ providers: [codex, claude, gemini, { kind: 'antigravity', setUpAt: at, usedAt: null }] });
  const all = f.host.querySelector('details')!;
  expect(all.open).toBe(false);
  const summary = all.querySelector('summary')!;
  expect(summary.textContent).toBe('4 Agenten');
  expect(summary.title).toBe('Codex, Claude Code, Gemini CLI, Antigravity CLI');
  expect(summary.querySelectorAll('.agent-identity__provider')).toHaveLength(4);
  expect(all.querySelectorAll('li')).toHaveLength(4);
  // Beside the count stands only what a run proves: the newest use on a card of this project.
  const last = f.host.querySelector('.team-providers-last')!;
  expect(last.textContent).toBe('zuletzt Codex, 23.12.26');
  expect(last.querySelector('time')!.dateTime).toBe(at);
  expect(all.contains(last)).toBe(false);
  await f.render({ providers: [{ ...codex, usedAt: null }, gemini] });
  expect(f.host.querySelector('summary')!.textContent).toBe('2 Agenten');
  expect(f.host.querySelector('.team-providers-last')).toBeNull();
});

it('names a single agent right away and folds only its shared rest', async () => {
  const f = await show({ providers: [gemini] });
  expect(f.host.querySelector('details')).toBeNull();
  expect(f.host.querySelector('li')!.textContent).toBe('Gemini CLIeingerichtet');
  await f.render({ providers: [{ ...codex, usage }] });
  expect(f.host.querySelector('summary')!.textContent).toBe('Codex');
  expect(f.host.querySelector('details .team-provider-usage')).not.toBeNull();
});

it('says that nothing is known instead of guessing, and stays away with an older team server', async () => {
  const f = await show({ providers: [] });
  expect(f.host.textContent).toBe('Anbieter nicht bekannt');
  await f.render({});
  expect(f.host.innerHTML).toBe('');
});

it('lets the member hide the providers and shows what the choice does', async () => {
  const f = await show({ providers: [codex] }, scope);
  await f.open();
  expect(f.dialog()!.textContent).toContain('Konto');
  expect(f.toggle()!.getAttribute('aria-checked')).toBe('true');
  await f.click(f.toggle());
  expect(f.save).toHaveBeenCalledExactlyOnceWith({ ...scope, shown: false });
  expect(f.toggle()!.getAttribute('aria-checked')).toBe('false');
  expect(f.saved).toHaveBeenCalledOnce();
  await f.render({ providers: [], providersHidden: true });
  expect(f.host.querySelector('.team-providers')!.textContent).toContain('Anbieter für das Team ausgeblendet');
  await f.click(f.dialog()!.querySelector('header button'));
  expect(f.dialog()).toBeNull();
});

it('keeps the shown state when the choice could not be saved', async () => {
  const f = await show({ providers: [codex] }, scope);
  f.save.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await f.open();
  await f.click(f.toggle());
  expect(f.toggle()!.getAttribute('aria-checked')).toBe('true');
  expect(f.dialog()!.querySelector('[role=alert]')!.textContent).toContain('Nicht gespeichert');
  expect(f.saved).not.toHaveBeenCalled();
  await f.click(f.toggle());
  expect(f.dialog()!.querySelector('[role=alert]')).toBeNull();
  expect(f.toggle()!.getAttribute('aria-checked')).toBe('false');
});

const plain = (element: Element | null | undefined) => element?.textContent?.replace(/\s/g, ' ');

it('shows a shared rest with its window and the time it was measured', async () => {
  const { host } = await show({ providers: [{ ...codex, usage }, gemini] });
  const rest = host.querySelector<HTMLElement>('.team-provider-usage')!;
  expect(plain(rest)).toMatch(/^62 % \(5 Std\.\), 81 % \(7 Tage\) übrig, Stand 23\.12\.26, \d\d:20$/);
  expect(rest.querySelector('time')!.dateTime).toBe(at);
  expect(rest.title).toMatch(/^5\sStd\.: Reset am 23\.12\.26, .*\n7\sTage: Reset am 28\.12\.26/);
  expect(host.querySelectorAll('.team-provider-usage')).toHaveLength(1);
});

it('shows what would be shared before the member agrees', async () => {
  const f = await show({ providers: [codex] }, scope, { on: false, now: usage });
  await f.open();
  expect(f.usage().getAttribute('aria-checked')).toBe('false');
  expect(plain(f.dialog())).toContain('Das Team würde sehen: 62 % (5 Std.), 81 % (7 Tage) übrig');
  expect(f.share).not.toHaveBeenCalled();
  await f.click(f.usage());
  expect(f.share).toHaveBeenCalledExactlyOnceWith({ ...scope, on: true });
  expect(f.usage().getAttribute('aria-checked')).toBe('true');
  expect(plain(f.dialog())).toContain('Das Team sieht jetzt: 62 %');
  // Without shown providers there is no place for a rest.
  await f.click(f.toggle());
  expect(f.usage().disabled).toBe(true);
  expect(f.usage().getAttribute('aria-checked')).toBe('false');
});

it('says that nothing was measured, and that an ended sharing counts although the server is away', async () => {
  const f = await show({ providers: [codex] }, scope, { on: true, now: null });
  await f.open();
  expect(f.dialog()!.textContent).toContain('noch keinen aktuellen Messwert');
  f.share.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await f.click(f.usage());
  expect(f.usage().getAttribute('aria-checked')).toBe('false');
  expect(f.dialog()!.querySelector('[role=alert]')!.textContent).toContain('Auf diesem Gerät ausgeschaltet');
  f.share.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await f.click(f.usage());
  expect(f.usage().getAttribute('aria-checked')).toBe('false');
  expect(f.dialog()!.querySelector('[role=alert]')!.textContent).toContain('Nicht gespeichert');
});
