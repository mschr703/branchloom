// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectCardScripts } from '../../src/renderer/components/ProjectCardScripts';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ApproveCardScript, CardScriptsView, ReviewCardScript, ScriptReview } from '../../src/shared/card-scripts';

const view = (change: Partial<CardScriptsView> = {}): CardScriptsView => ({ projectId: 'p1', repositoryId: 'r1', prepare: null, stop: null, waiting: [], ...change });
const review = (change: Partial<ScriptReview> = {}): ScriptReview => ({ kind: 'prepare', steps: ['npm ci', 'node tools/setup.js'], token: 'token-1', files: [
  { path: 'package.json', part: 'scripts', content: '{ "prepare": "synthetic" }' }, { path: 'tools/setup.js', part: 'file', content: 'console.log("synthetic")' }], ...change });
const approved = { text: 'npm ci', approvedAt: '2026-03-01T10:00:00.000Z' };
const read = vi.fn<(projectId: string) => Promise<CardScriptsView>>(), look = vi.fn<(input: ReviewCardScript) => Promise<ScriptReview>>();
const approve = vi.fn<(input: ApproveCardScript) => Promise<CardScriptsView>>(), remove = vi.fn<(input: unknown) => Promise<CardScriptsView>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  read.mockReset().mockResolvedValue(view()); look.mockReset().mockResolvedValue(review());
  approve.mockReset().mockResolvedValue(view({ prepare: approved })); remove.mockReset().mockResolvedValue(view());
  Object.assign(window, { studio: { cardScripts: read, reviewCardScript: look, approveCardScript: approve, removeCardScript: remove } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (language: LanguagePreference = 'de') => act(async () => root.render(<ProjectCardScripts projectId="p1" language={language} />));
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent === name || item.getAttribute('aria-label') === name)!;
const click = (name: string) => act(async () => button(name).click());
const type = (text: string) => act(async () => {
  const field = host.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const base = { projectId: 'p1', repositoryId: 'r1', kind: 'prepare', text: 'npm ci\nnode tools/setup.js' } as const;

describe('own scripts in the project settings', () => {
  it('approves only after it showed every command and every file', async () => {
    await render(); await click('Vorbereiten: Skript hinzufügen'); await type(base.text); await click('Fassung prüfen');
    expect(look).toHaveBeenCalledExactlyOnceWith(base);
    expect(approve).not.toHaveBeenCalled();
    expect([...host.querySelectorAll('ol li')].map(item => item.textContent)).toEqual(['npm ci', 'node tools/setup.js']);
    expect([...host.querySelectorAll('details')].map(item => item.textContent)).toEqual(['package.json, nur die Skripte{ "prepare": "synthetic" }', 'tools/setup.jsconsole.log("synthetic")']);
    expect(host.textContent).toContain('Was sie selbst aufrufen, prüft Branchloom nicht.');
    await click('Genau diese Fassung freigeben');
    expect(approve).toHaveBeenCalledExactlyOnceWith({ ...base, token: 'token-1', confirmed: true });
    expect(host.textContent).toContain('Freigegeben am 1. März 2026');
  });

  it('goes back to the text without saving and can be left at any time', async () => {
    await render(); await click('Vorbereiten: Skript hinzufügen'); await type(base.text); await click('Fassung prüfen'); await click('Ändern');
    expect(host.querySelector('textarea')!.value).toBe(base.text);
    await click('Abbrechen');
    expect(host.querySelector('textarea')).toBeNull();
    expect(approve).not.toHaveBeenCalled();
  });

  it('asks for another look if the version changed meanwhile', async () => {
    approve.mockRejectedValue(new Error("Error invoking remote method 'studio:approveCardScript': Error: Das Skript oder eine Datei daraus hat sich seit der Prüfung geändert. Bitte noch einmal prüfen."));
    await render(); await click('Vorbereiten: Skript hinzufügen'); await type(base.text); await click('Fassung prüfen'); await click('Genau diese Fassung freigeben');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Das Skript oder eine Datei daraus hat sich seit der Prüfung geändert. Bitte noch einmal prüfen.');
    expect(button('Genau diese Fassung freigeben')).toBeUndefined();
    expect(host.querySelector('textarea')!.value).toBe(base.text);
  });

  it('names the card whose folder holds another version and reviews exactly that one', async () => {
    read.mockResolvedValue(view({ prepare: approved, waiting: [{ cardId: 'c1', title: 'Task', kind: 'prepare', files: ['package.json'] }] }));
    await render();
    expect(host.textContent).toContain('In „Task“ ist package.json anders als in der freigegebenen Fassung. Das Skript startet dort nicht.');
    await click('Fassung prüfen: Task');
    expect(look).toHaveBeenCalledExactlyOnceWith({ ...base, text: 'npm ci', cardId: 'c1' });
    expect(host.textContent).toContain('Diese Fassung aus „Task“ freigeben?');
    await click('Genau diese Fassung freigeben');
    expect(approve).toHaveBeenCalledExactlyOnceWith({ ...base, text: 'npm ci', cardId: 'c1', token: 'token-1', confirmed: true });
  });

  it('removes a script at once', async () => {
    read.mockResolvedValue(view({ prepare: approved }));
    await render(); await click('Vorbereiten: Entfernen');
    expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', repositoryId: 'r1', kind: 'prepare' });
    expect(button('Vorbereiten: Skript hinzufügen')).toBeTruthy();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('has no German left in %s', async language => {
    read.mockResolvedValue(view({ prepare: approved, waiting: [{ cardId: 'c1', title: 'Task', kind: 'prepare', files: ['package.json'] }] }));
    await render(language);
    await act(async () => host.querySelector<HTMLButtonElement>('.project-card-scripts-waiting button')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-script=stop] button')!.click());
    expect(host.textContent).not.toMatch(/Skript|Fassung|Ordner|Karte|Befehl|freig|\{\d\}|undefined/);
  });
});
