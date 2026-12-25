// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SetupHintNotice } from '../../src/renderer/components/SetupHintNotice';
import type { LanguagePreference } from '../../src/renderer/language';
import { useSetupHint } from '../../src/renderer/use-setup-hint';
import type { SetupHint, SetupHintScope } from '../../src/shared/setup-hints';

const studio: SetupHint = { kind: 'studio', proof: { source: 'cards', count: 4 }, announced: false };
const garden: SetupHintScope = { projectId: 'garden' };

function setup(...first: SetupHint[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let known = first, changed = () => {};
  const api = {
    setupHints: vi.fn(async (_scope: SetupHintScope) => known),
    settleSetupHint: vi.fn(async ({ kind, how }: { kind: string; how: string }) => {
      known = how === 'dismissed' ? known.filter(hint => hint.kind !== kind) : known.map(hint => hint.kind === kind ? { ...hint, announced: true } : hint);
      changed();
    }),
    onSetupHints: vi.fn((callback: () => void) => { changed = callback; return () => { changed = () => {}; }; }),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), open = vi.fn();
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  function App({ scope, chat, hidden, language, shared }: { scope: SetupHintScope | null; chat: boolean; hidden: boolean; language: LanguagePreference; shared: boolean }) {
    const hint = useSetupHint(scope);
    return <><div className="page">{chat && <SetupHintNotice place="chat" setup={hint} language={language} shared={shared} onOpen={open} />}</div>
      <SetupHintNotice place="corner" setup={hint} hidden={hidden || chat} language={language} shared={shared} onOpen={open} /></>;
  }
  return {
    api, host, open, root,
    render: (more: Partial<Parameters<typeof App>[0]> = {}) => act(async () => { root.render(<App scope={garden} chat={false} hidden={false} language="de" shared={false} {...more} />); }),
    change: (...next: SetupHint[]) => act(async () => { known = next; changed(); }),
    corner: () => host.querySelector<HTMLElement>('.setup-hint[data-place="corner"]'), chat: () => host.querySelector<HTMLElement>('.setup-hint[data-place="chat"]'),
    click: (box: HTMLElement | null, name: string) => act(async () => {
      [...box!.querySelectorAll('button')].find(button => button.textContent === name || button.getAttribute('aria-label') === name)!.click();
    }),
  };
}

it('appears once by itself with its proof and leads to the setting without changing it', async () => {
  const f = setup(studio);
  await f.render();
  expect(f.api.setupHints).toHaveBeenCalledWith(garden);
  expect(f.corner()!.textContent).toContain('Roblox Studio ist hier noch nicht verbunden');
  expect(f.corner()!.textContent).toContain('4 Karten nennen Roblox.');
  expect(f.corner()!.getAttribute('role')).toBe('status');
  // It counts as announced from now on, but it does not disappear under the eyes of the person.
  expect(f.api.settleSetupHint.mock.calls).toEqual([[{ projectId: 'garden', kind: 'studio', how: 'announced' }]]);
  await f.click(f.corner(), 'Zur Einstellung');
  expect(f.open).toHaveBeenCalledExactlyOnceWith('studio');
  expect(f.corner()).toBeNull();
  expect(f.api.settleSetupHint).toHaveBeenCalledTimes(1);
});

it('only waits in the chat once it was announced, also after a restart', async () => {
  const f = setup({ ...studio, announced: true });
  await f.render();
  expect(f.corner()).toBeNull();
  await f.render({ chat: true });
  expect(f.chat()!.textContent).toContain('Roblox Studio ist hier noch nicht verbunden');
  expect(f.api.settleSetupHint).not.toHaveBeenCalled();
});

it('does not appear in the corner again after the chat showed it', async () => {
  const f = setup(studio);
  await f.render({ chat: true });
  expect(f.chat()).not.toBeNull();
  expect(f.api.settleSetupHint).toHaveBeenCalledWith(expect.objectContaining({ how: 'announced' }));
  await f.render();
  expect(f.corner()).toBeNull();
});

it('goes away for good when the person dismisses it, in the corner and in the chat', async () => {
  for (const chat of [false, true]) {
    const f = setup(studio);
    await f.render({ chat });
    await f.click(chat ? f.chat() : f.corner(), 'Nicht mehr hinweisen');
    expect(f.api.settleSetupHint).toHaveBeenLastCalledWith({ projectId: 'garden', kind: 'studio', how: 'dismissed' });
    expect(f.host.querySelector('.setup-hint')).toBeNull();
    expect(f.open).not.toHaveBeenCalled();
  }
});

it('stays and can be dismissed again when that could not be saved', async () => {
  const f = setup({ ...studio, announced: true });
  await f.render({ chat: true });
  f.api.settleSetupHint.mockRejectedValueOnce(new Error('synthetic'));
  await f.click(f.chat(), 'Nicht mehr hinweisen');
  expect(f.chat()).not.toBeNull();
  await f.click(f.chat(), 'Nicht mehr hinweisen');
  expect(f.chat()).toBeNull();
});

it('disappears as soon as the setting is made and shows the next case', async () => {
  const f = setup(studio);
  await f.render();
  await f.change({ kind: 'commands', announced: false });
  expect(f.corner()!.textContent).toContain('Claude Code testet hier noch nichts selbst');
  await f.change();
  expect(f.corner()).toBeNull();
});

const repository: SetupHint = { kind: 'repository', announced: false }, signin: SetupHint = { kind: 'signin', announced: false };

it('does not hide a new case behind one that the person already saw', async () => {
  const f = setup({ ...repository, announced: true }, studio);
  await f.render();
  expect(f.corner()!.textContent).toContain('Roblox Studio');
  await f.click(f.corner(), 'Zur Einstellung');
  // The chat still shows the one that the person is working on.
  await f.render({ chat: true });
  expect(f.chat()!.textContent).toContain('Roblox Studio');
  await f.click(f.chat(), 'Nicht mehr hinweisen');
  expect(f.chat()!.textContent).toContain('kein gemeinsames Repository');
});

it('shows two known cases one at a time and keeps the second for the next visit', async () => {
  const f = setup(repository, studio);
  await f.render();
  expect(f.corner()!.textContent).toContain('kein gemeinsames Repository');
  expect(f.api.settleSetupHint.mock.calls).toEqual([[{ projectId: 'garden', kind: 'repository', how: 'announced' }]]);
  await f.click(f.corner(), 'Nicht mehr hinweisen');
  expect(f.corner()).toBeNull();
  await f.render({ scope: { projectId: 'other' }, hidden: true });
  await f.render();
  expect(f.corner()!.textContent).toContain('Roblox Studio');
});

it('says at once what happens later, such as a lost sign-in, and says it again when it is lost again', async () => {
  const f = setup({ ...studio, announced: true });
  await f.render();
  for (let time = 0; time < 2; time++) {
    await f.change(signin, { ...studio, announced: true });
    expect(f.corner()!.textContent).toContain('Claude Code ist nicht angemeldet');
    await f.click(f.corner(), 'Agenten öffnen');
    expect(f.corner()).toBeNull();
    await f.change({ ...studio, announced: true });
    expect(f.corner()).toBeNull();
  }
  // While one is on the screen, another does not take its place.
  await f.change(studio);
  await f.change(signin, { ...studio, announced: true });
  expect(f.corner()!.textContent).toContain('Roblox Studio');
});

it('waits while something else covers the page and never shows the case of another project', async () => {
  const f = setup(studio);
  await f.render({ hidden: true });
  expect(f.corner()).toBeNull();
  expect(f.api.settleSetupHint).not.toHaveBeenCalled();
  let answer = (_hints: SetupHint[]) => {};
  f.api.setupHints.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  await f.render({ scope: { projectId: 'other' } });
  expect(f.corner()).toBeNull();
  await f.render({ scope: null });
  await act(async () => answer([studio]));
  expect(f.corner()).toBeNull();
});

it('looks again when the person comes back to the window, but not at every click between windows', async () => {
  const f = setup();
  const now = vi.spyOn(Date, 'now');
  onTestFinished(() => now.mockRestore());
  await f.render();
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.api.setupHints).toHaveBeenCalledTimes(1);
  now.mockReturnValue(new Date().getTime() + 60_000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.api.setupHints).toHaveBeenCalledTimes(2);
  f.api.setupHints.mockRejectedValueOnce(new Error('offline'));
  await f.change(studio);
  expect(f.corner()).toBeNull();
});

it('names every case in every language and tells a team that only this person sees it', async () => {
  const cases: SetupHint[] = [{ kind: 'signin', announced: true }, { kind: 'repository', announced: true }, { kind: 'commands', announced: true },
    ...([{ source: 'cards', count: 3 }, { source: 'name' }, { source: 'folder' }] as const).map(proof => ({ kind: 'studio' as const, proof, announced: true }))];
  for (const hint of cases) {
    const f = setup(hint), seen = new Set<string>();
    for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
      await f.render({ chat: true, language, shared: true });
      seen.add(f.chat()!.textContent!);
      expect(f.chat()!.textContent).not.toMatch(/\{\d/);
    }
    expect(seen.size).toBe(5);
    await f.render({ chat: true, shared: true });
    expect(f.chat()!.textContent).toContain('Nur du siehst das.');
    await f.render({ chat: true });
    expect(f.chat()!.textContent).not.toContain('Nur du siehst das.');
  }
});
