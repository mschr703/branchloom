// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  CARD_MEMORY_MAX_CHARACTERS, CARD_MEMORY_MAX_SOURCES, formatCardMemory,
  type CardMemoryItem, type CardMemoryPreview, type CardMemoryRequest,
} from '../../src/shared/card-memory';
import { CardMemoryPicker } from '../../src/renderer/components/CardMemoryPicker';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const request: CardMemoryRequest = { projectId: 'project', cardId: 'card', agentId: 'codex', prompt: 'Testauftrag' };
const item = (id: string, extra: Partial<CardMemoryItem> = {}): CardMemoryItem => ({
  id, kind: 'note', title: 'Notiz ' + id, excerpt: 'Beispiel ' + id, reason: 'Verweis auf die Karte',
  updatedAt: '2026-02-11T12:00:00Z', fingerprint: 'fingerprint-' + id, truncated: false, ...extra,
});
const first = item('one', { kind: 'dependency', title: 'Anmeldung', warning: 'Stand prüfen', truncated: true });
const second = item('two');
const preview = (...items: CardMemoryItem[]): CardMemoryPreview => ({ items, limited: false, blocked: 0 });
const tick = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function delayedPreview() {
  let resolve!: (value: CardMemoryPreview) => void;
  const promise = new Promise<CardMemoryPreview>((done) => { resolve = done; });
  return { promise, resolve };
}

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup(read: ((input: CardMemoryRequest) => Promise<CardMemoryPreview>) | undefined) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { previewCardMemory: read });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (input: CardMemoryRequest, language: LanguagePreference = 'de') => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <CardMemoryPicker request={input} onChange={onChange} />
    </UiLanguageContext.Provider>);
  });
  await render(request);
  const button = (text: string) => [...host.querySelectorAll('button')].find((node) => node.textContent === text)!;
  const click = (element: HTMLElement) => act(async () => { element.click(); });
  const search = (text: string) => act(async () => {
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const source = (index: number) => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!;
  const open = () => click(host.querySelector<HTMLElement>('.card-memory-picker > summary')!);
  return { host, onChange, render, click, search, button, source, open };
}

it('shows Git evidence at the chosen checkout and clears historical consent when the user requests a fresh review', async () => {
  const commit = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  const changed = item('review', { git: { commit, state: 'changed', head } });
  const blocked = item('blocked', { git: { commit, state: 'repository-changed', head: null } });
  const unavailable = item('unavailable', { git: { commit, state: 'unavailable', head: null } });
  const read = vi.fn().mockResolvedValueOnce(preview(changed, blocked, unavailable))
    .mockResolvedValue(preview(item('review', { git: { commit, state: 'missing-files', head: 'c'.repeat(40) } })));
  const view = await setup(read);
  await view.render({ ...request, useWorktree: true });
  await tick();
  expect(view.host.querySelector('summary')?.textContent).toContain('Git-Quelle prüfen');
  await view.open();
  expect(read).toHaveBeenCalledWith({ ...request, useWorktree: true });
  expect(view.host.textContent).toContain('Git aaaaaaaaaa → Karten-Worktree bbbbbbbbbb');
  expect(view.host.textContent).toContain('Betroffene Dateien geändert');
  expect(view.host.textContent).toContain('Als historischen Hinweis verwenden');
  expect(view.source(1).disabled).toBe(true);
  expect(view.source(2).disabled).toBe(true);
  expect(view.onChange).not.toHaveBeenCalled();
  await view.click(view.source(0));
  expect(view.host.querySelector('pre')?.textContent).toBe(formatCardMemory([changed]));
  expect(view.onChange).toHaveBeenLastCalledWith({ query: '', sources: [{ id: changed.id, fingerprint: changed.fingerprint }] });
  await view.click(view.button('Auswahl leeren und Git erneut prüfen'));
  expect(view.onChange).toHaveBeenLastCalledWith(null);
  await tick();
  expect(view.host.textContent).toContain('Mindestens eine Datei fehlt');
  expect(view.source(0).checked).toBe(false);
  expect(view.host.querySelector('pre')).toBeNull();
});

it('identifies out-of-history citations in every supported language without changing the selected prompt', async () => {
  const historical = item('review', { git: { commit: 'a'.repeat(40), state: 'outside-history', head: 'b'.repeat(40) } });
  const view = await setup(vi.fn().mockResolvedValue(preview(historical)));
  await tick(); await view.open(); await view.click(view.source(0));
  for (const [language, phrase] of [['de', 'außerhalb dieses Verlaufs'], ['en', 'outside this history'],
    ['fr', 'hors de cet historique'], ['zh-CN', '提交不在当前历史中'], ['ru', 'Коммита нет в этой истории']] as const) {
    await view.render(request, language);
    expect(view.host.textContent).toContain(phrase);
    expect(view.host.querySelector('pre')?.textContent).toBe(formatCardMemory([historical]));
  }
});

it('debounces automatic suggestions, reports counts while collapsed and never preselects a source', async () => {
  const read = vi.fn().mockResolvedValue({ ...preview(first, second), limited: true, blocked: 2 });
  const { host, onChange, render, open, source } = await setup(read);
  await tick(180);
  await render({ ...request, prompt: 'Aktueller Auftrag' });
  await tick(249);
  expect(read).not.toHaveBeenCalled();
  await tick(1);
  expect(read).toHaveBeenCalledExactlyOnceWith({ ...request, prompt: 'Aktueller Auftrag' });
  expect(host.querySelector('details')?.open).toBe(false);
  expect(host.querySelector('summary')?.textContent).toContain('2 Vorschläge');
  await open();
  expect(source(0).checked).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  const row = host.querySelector('.card-memory-source')!;
  expect(row.textContent).toContain('Voraussetzung');
  expect(row.textContent).toContain(first.reason);
  expect(row.textContent).toContain(first.excerpt);
  expect(row.textContent).toContain(first.warning);
  expect(row.textContent).toContain('gekürzt');
  expect(row.querySelector('time')?.dateTime).toBe(first.updatedAt);
  expect(host.textContent).toContain('2 Quellen ausgeschlossen');
  expect(host.textContent).toContain('Vorschau ist begrenzt');
  expect(host.querySelector('pre')).toBeNull();
  await render({ ...request, prompt: 'Aktueller Auftrag' });
  await tick();
  expect(read).toHaveBeenCalledOnce();
});

it('labels decision provenance and keeps the answer out of the launch until explicitly selected', async () => {
  const decision = item('saved', { kind: 'decision', title: 'Calendar', excerpt: 'Choose Monday',
    reason: 'Beantwortete Agentenfrage dieser Karte' });
  const { host, onChange, click, open, source } = await setup(vi.fn().mockResolvedValue(preview(decision)));
  await tick(); await open();
  expect(host.textContent).toContain('Entscheidung');
  expect(host.textContent).toContain(decision.reason);
  expect(onChange).not.toHaveBeenCalled();
  await click(source(0));
  expect(host.querySelector('pre')?.textContent).toBe(formatCardMemory([decision]));
  expect(onChange).toHaveBeenLastCalledWith({ sources: [{ id: decision.id, fingerprint: decision.fingerprint }], query: '' });
});

it('sends only ordered references, previews the exact text, and allows deselection at the source limit', async () => {
  const third = item('three');
  const read = vi.fn().mockResolvedValue(preview(first, second, third, item('four')));
  const view = await setup(read);
  await tick(); await view.open();
  await view.click(view.source(1)); await view.click(view.source(0)); await view.click(view.source(2));
  const chosen = [second, first, third];
  const text = formatCardMemory(chosen);
  expect(view.onChange).toHaveBeenLastCalledWith({ query: '', sources: chosen.map(({ id, fingerprint }) => ({ id, fingerprint })) });
  expect(view.host.querySelector('pre')?.textContent).toBe(text);
  expect(view.host.querySelector('summary')?.textContent).toContain(text.length.toLocaleString('de-DE') + ' Zeichen');
  expect(view.source(CARD_MEMORY_MAX_SOURCES).disabled).toBe(true);
  expect(view.source(0).disabled).toBe(false);
  await view.click(view.source(0));
  expect(view.source(CARD_MEMORY_MAX_SOURCES).disabled).toBe(false);
  expect(view.host.querySelector('pre')?.textContent).toBe(formatCardMemory([second, third]));
  await view.click(view.button('Auswahl leeren'));
  expect(view.onChange).toHaveBeenLastCalledWith(null);
  expect(view.host.querySelector('pre')).toBeNull();
  expect(read).toHaveBeenCalledOnce();
});

it('applies the character limit to the serialized addition including JSON escapes', async () => {
  const escaped = item('escaped', { excerpt: '\u0001'.repeat(480) });
  const long = item('long', { excerpt: 'a'.repeat(500) });
  expect(formatCardMemory([escaped]).length).toBeLessThan(CARD_MEMORY_MAX_CHARACTERS);
  expect(formatCardMemory([escaped, long]).length).toBeGreaterThan(CARD_MEMORY_MAX_CHARACTERS);
  const view = await setup(vi.fn().mockResolvedValue(preview(escaped, long)));
  await tick(); await view.open();
  await view.click(view.source(0));
  expect(view.source(1).disabled).toBe(true);
  expect(view.host.textContent).toContain(CARD_MEMORY_MAX_CHARACTERS.toLocaleString('de-DE') + ' Zeichen');
  await view.click(view.source(0));
  expect(view.source(1).disabled).toBe(false);
  expect(view.onChange).toHaveBeenLastCalledWith(null);
});

it('searches only on submission and requires explicit discard before replacing selected sources', async () => {
  const read = vi.fn().mockResolvedValueOnce(preview(first)).mockResolvedValueOnce(preview(second)).mockResolvedValue(preview(first));
  const view = await setup(read);
  await tick(); await view.open(); await view.click(view.source(0));
  await view.search('  Anforderung  '); await tick(800);
  expect(read).toHaveBeenCalledOnce();
  await view.click(view.button('Suchen')); await tick();
  expect(view.source(0).checked).toBe(true);
  expect(view.onChange).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  await view.click(view.button('Beibehalten'));
  expect(view.source(0).checked).toBe(true);
  await view.search('  Anforderung  '); await view.click(view.button('Suchen'));
  await view.click(view.button('Auswahl verwerfen und suchen'));
  expect(view.onChange).toHaveBeenLastCalledWith(null);
  await tick();
  expect(read).toHaveBeenLastCalledWith({ ...request, query: 'Anforderung' });
  expect(view.source(0).checked).toBe(false);
  await view.click(view.source(0));
  expect(view.onChange).toHaveBeenLastCalledWith({ query: 'Anforderung', sources: [{ id: second.id, fingerprint: second.fingerprint }] });
  await view.click(view.button('Zurück zu Vorschlägen'));
  await view.click(view.button('Auswahl verwerfen und suchen')); await tick();
  expect(read).toHaveBeenLastCalledWith(request);
  expect(view.source(0).checked).toBe(false);
});

it('ignores late automatic and manual results after another search or a recipient change', async () => {
  const old = delayedPreview();
  const search = delayedPreview();
  const read = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(search.promise).mockResolvedValue(preview(second));
  const view = await setup(read);
  await tick(); await view.open(); await view.search('Entwurf'); await view.click(view.button('Suchen')); await tick();
  await act(async () => { old.resolve(preview(first)); });
  expect(view.host.textContent).not.toContain(first.title);
  await view.render({ ...request, agentId: 'other' }); await tick();
  await act(async () => { search.resolve(preview(first)); });
  expect(view.host.textContent).not.toContain(first.title);
  expect(view.host.textContent).toContain(second.title);
  expect(read).toHaveBeenLastCalledWith({ ...request, agentId: 'other' });
  expect(view.onChange).not.toHaveBeenCalled();
});

it('keeps the submitted search and selection when an earlier lookup finishes late', async () => {
  const slow = delayedPreview();
  const read = vi.fn().mockResolvedValueOnce(preview(first)).mockReturnValueOnce(slow.promise).mockResolvedValue(preview(second));
  const view = await setup(read);
  await tick(); await view.open();
  expect(view.host.querySelector<HTMLInputElement>('input[type="search"]')?.maxLength).toBe(120);
  await view.search('Erster Begriff'); await view.click(view.button('Suchen')); await tick();
  await view.search('Zweiter Begriff'); await view.click(view.button('Suchen')); await tick();
  await view.click(view.source(0));
  await act(async () => { slow.resolve(preview(first)); });
  expect(view.source(0).checked).toBe(true);
  expect(view.host.textContent).not.toContain(first.title);
  expect(view.host.querySelector('pre')?.textContent).toBe(formatCardMemory([second]));
  expect(view.onChange).toHaveBeenCalledExactlyOnceWith({ query: 'Zweiter Begriff',
    sources: [{ id: second.id, fingerprint: second.fingerprint }] });
});

it('retries a failed preview without disclosing error details or selecting sources', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('private data')).mockResolvedValue(preview());
  const view = await setup(read);
  await tick(); await view.open();
  expect(view.host.textContent).not.toContain('private data');
  expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
  await view.click(view.button('Erneut versuchen')); await tick();
  expect(view.host.querySelector('[role="alert"]')).toBeNull();
  expect(view.host.textContent).toContain('Keine passenden Vorschläge');
  expect(view.onChange).not.toHaveBeenCalled();
});

it('renders nothing with an older studio mock', async () => {
  const view = await setup(undefined);
  await tick();
  expect(view.host.childElementCount).toBe(0);
  expect(view.onChange).not.toHaveBeenCalled();
});
