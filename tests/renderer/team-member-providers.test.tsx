// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamMemberProviders } from '../../src/renderer/components/TeamMemberProviders';
import type { MemberProvider } from '../../src/shared/team-providers';

const scope = { workspaceId: 'team', projectId: 'project', expectedMemberId: 'robin' };
const at = '2026-12-23T13:20:00.000Z';
const codex: MemberProvider = { kind: 'codex', setUpAt: at, usedAt: at };
const gemini: MemberProvider = { kind: 'gemini', setUpAt: at, usedAt: null };

let cleanup = async () => {};
afterEach(async () => { await cleanup(); vi.unstubAllGlobals(); });

async function show(member: { providers?: MemberProvider[]; providersHidden?: true }, own?: typeof scope) {
  const save = vi.fn(async ({ shown }: { shown: boolean }) => ({ shown }));
  const saved = vi.fn();
  vi.stubGlobal('studio', { setTeamProviderSharing: save });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (next = member) => act(async () => root.render(<TeamMemberProviders member={{ displayName: 'Robin', ...next }} scope={own} onSaved={saved} />));
  await render();
  const click = (element: Element | null | undefined) => act(async () => { (element as HTMLElement).click(); });
  return { host, save, saved, render, click, open: () => click(host.querySelector('.team-providers button')),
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
