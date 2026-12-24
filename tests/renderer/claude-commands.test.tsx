// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClaudeCommandChoice, ClaudeCommandSettings } from '../../src/renderer/components/ClaudeCommands';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ClaudeCommands } from '../../src/shared/project-agent-rights';

let host: HTMLDivElement, root: Root, save: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  save = vi.fn(async (input: ClaudeCommands) => input);
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const render = (node: ReactNode, kept: Partial<ClaudeCommands> = {}, language: LanguagePreference = 'de') => {
  vi.stubGlobal('studio', { claudeCommands: async (projectId: string) => ({ projectId, shared: false, allowed: true, ...kept }), setClaudeCommands: save });
  return act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
};
const choice = (value: 'commands' | 'files') => host.querySelector<HTMLInputElement>(`input[type=radio][value=${value}]`)!;
const box = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
const click = (item: HTMLElement) => act(async () => item.click());

it('shows what Claude Code may do in the project and keeps a new choice at once', async () => {
  await render(<ClaudeCommandSettings projectId="garden" language="de" />);
  expect(choice('commands').checked).toBe(true);
  expect(host.textContent).toContain('Push und Veröffentlichen bleiben gesperrt');
  expect(host.textContent).not.toContain('Team');
  await click(choice('files'));
  expect(save).toHaveBeenCalledWith({ projectId: 'garden', shared: false, allowed: false });
  expect(choice('files').checked).toBe(true);
  expect(host.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
});

it('says in a team that others write the tasks and that it is only about this computer', async () => {
  await render(<ClaudeCommandSettings projectId="garden" language="de" />, { shared: true, allowed: false });
  expect(choice('files').checked).toBe(true);
  expect(host.textContent).toContain('nur auf diesem Computer');
  expect(host.textContent).toContain('auch andere');
  await click(choice('commands'));
  expect(save).toHaveBeenCalledWith({ projectId: 'garden', shared: true, allowed: true });
});

it('keeps the old choice when the new one is refused, in the language of the reader', async () => {
  save.mockRejectedValueOnce(new Error('Das Projekt gehört inzwischen zu einem Team oder nicht mehr dazu. Bitte neu öffnen und noch einmal wählen.'));
  await render(<ClaudeCommandSettings projectId="garden" language="en" />, {}, 'en');
  await click(choice('files'));
  expect(choice('commands').checked).toBe(true);
  expect(host.querySelector('[role=alert]')!.textContent).toBe('The project now belongs to a team or no longer does. Open it again and choose once more.');
  expect(host.querySelector('[role=status]')!.textContent).toBe('');
});

it('is turned on at a team card, for every card of the project on this computer', async () => {
  const changed = vi.fn();
  await render(<ClaudeCommandChoice projectId="garden" language="de" disabled={false} onChange={changed} />, { shared: true, allowed: false });
  expect(box().checked).toBe(false);
  expect(changed).toHaveBeenLastCalledWith(false);
  expect(host.textContent).toContain('für alle Karten dieses Projekts');
  await click(box());
  expect(save).toHaveBeenCalledWith({ projectId: 'garden', shared: true, allowed: true });
  expect(box().checked).toBe(true);
  expect(changed).toHaveBeenLastCalledWith(true);
});

it('cannot be changed while the agent works', async () => {
  await render(<ClaudeCommandChoice projectId="garden" language="de" disabled onChange={() => undefined} />, { shared: true, allowed: true });
  expect(box().disabled).toBe(true);
  expect(box().checked).toBe(true);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async (language) => {
  await render(<><ClaudeCommandSettings projectId="garden" language={language} /><ClaudeCommandChoice projectId="garden" language={language} disabled={false} onChange={() => undefined} /></>, { shared: true, allowed: true }, language);
  expect(host.textContent).not.toMatch(/Befehle|Dateien|Aufträge|Computer aus/);
  expect(host.textContent!.length).toBeGreaterThan(60);
});
