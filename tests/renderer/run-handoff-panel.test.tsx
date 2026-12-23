// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunHandoffPanel } from '../../src/renderer/components/RunHandoffPanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { EditRunHandoff, RunHandoff } from '../../src/shared/run-handoff';
import type { SessionEvent } from '../../src/shared/types';

const run = (sessionId: string, more: Partial<RunHandoff> = {}): RunHandoff => ({
  sessionId, projectId: 'garden', cardId: 'bed', agentName: 'Worker', startedAt: '2026-12-23T09:00:00Z', endedAt: '2026-12-23T09:20:00Z', state: 'exited', finished: true,
  notes: { new: 'Beds show their harvest day', use: 'harvestDay(bed) returns YYYY-MM-DD', checked: '14 tests passed', open: '' }, editedAt: null,
  git: { head: 'abcdef1234567890', committed: true, dirty: false, preexisting: false, files: ['src/bed.ts', 'src/day.ts'], fileCount: 3, lines: { added: 40, removed: 2 } }, ...more,
});
let host: HTMLElement, root: Root, saved: RunHandoff[], notify: (event: SessionEvent) => void;
const read = vi.fn(async (_input: { projectId: string; cardId: string }) => saved);
const edit = vi.fn(async ({ sessionId, notes }: EditRunHandoff) =>
  saved = saved.map((item) => item.sessionId === sessionId ? { ...item, notes, editedAt: '2026-12-23T10:00:00Z' } : item));
const remove = vi.fn(async ({ sessionId }: { projectId: string; sessionId: string }) =>
  saved = saved.map((item) => item.sessionId === sessionId ? { ...item, notes: null } : item));

const show = (archived = false, revision = '1', language: LanguagePreference = 'de', team = false) => act(async () => root.render(
  <UiLanguageContext.Provider value={language}><RunHandoffPanel projectId="garden" cardId="bed" archived={archived} revision={revision} team={team} /></UiLanguageContext.Provider>));
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const fields = () => [...host.querySelectorAll('textarea')];
const type = (field: HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const facts = () => Object.fromEntries([...host.querySelectorAll('dl > div')].map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { runHandoffs: read, editRunHandoff: edit, deleteRunHandoff: remove,
    onSessionEvent: (listener: typeof notify) => { notify = listener; return () => undefined; } });
  vi.stubGlobal('confirm', vi.fn(() => true));
  for (const call of [read, edit, remove]) call.mockClear();
  saved = [run('last')];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('handoff of a run on its card', () => {
  it('stays away until a run left something', async () => {
    saved = [];
    await show();
    expect(host.innerHTML).toBe('');
  });

  it('shows the notes of the agent apart from the facts of Git', async () => {
    await show();
    expect(facts()).toEqual({ Neu: 'Beds show their harvest day', 'Beim Weiterbauen wichtig': 'harvestDay(bed) returns YYYY-MM-DD', 'Geprüft, laut Agent': '14 tests passed',
      Git: 'Commit abcdef1234 · 3 Dateien geändert (+40 −2)src/bed.tssrc/day.tsund 1 weitere' });
    expect(host.textContent).toContain('Worker');
    expect(host.textContent).toContain('Der nächste Lauf dieser Karte bekommt diese Übergabe als ungeprüfte Angabe mit.');
    expect(host.textContent).not.toMatch(/Kein Bericht|Nicht abgeschlossen|Von dir geändert/);
  });

  it('invents nothing when the agent stayed silent or did not finish', async () => {
    saved = [run('last', { notes: null, finished: false, state: 'failed',
      git: { head: 'abcdef1234567890', committed: false, dirty: true, preexisting: true, files: ['src/bed.ts'], fileCount: 1, lines: null } })];
    await show();
    expect(facts()).toEqual({ Git: 'Kein neuer Commit · Änderungen ohne Commit · 1 Datei geändert · Im Ordner lagen schon vorher Änderungensrc/bed.ts' });
    expect(host.textContent).toContain('Kein Bericht vom Agenten');
    expect(host.textContent).toContain('Nicht abgeschlossen');
    expect(button('Ändern')).toBeUndefined();
    expect(button('Löschen')).toBeUndefined();
  });

  it('lets the person correct the notes and marks them', async () => {
    await show();
    await press('Ändern');
    expect(fields().map((field) => field.value)).toEqual(['Beds show their harvest day', 'harvestDay(bed) returns YYYY-MM-DD', '14 tests passed', '']);
    await type(fields()[3]!, 'x'.repeat(1_600));
    expect(button('Speichern')!.disabled).toBe(true);
    await type(fields()[3]!, 'Leap years');
    // News about the run must not take away what someone is writing.
    await act(async () => notify({ sessionId: 'last', cardId: 'bed', type: 'evidence', data: '' }));
    expect(fields()[3]!.value).toBe('Leap years');
    await press('Speichern');
    expect(edit).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', sessionId: 'last', notes: { ...run('last').notes!, open: 'Leap years' } });
    expect(facts().Offen).toBe('Leap years');
    expect(host.textContent).toContain('Von dir geändert');
    await press('Ändern');
    await press('Abbrechen');
    expect(fields()).toHaveLength(0);
    expect(edit).toHaveBeenCalledOnce();
  });

  it('keeps the text and says why when saving fails', async () => {
    await show();
    await press('Ändern');
    await type(fields()[0]!, 'New text');
    edit.mockRejectedValueOnce(new Error('Die Übergabe ist zu lang.'));
    await press('Speichern');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Die Übergabe ist zu lang.');
    expect(fields()[0]!.value).toBe('New text');
  });

  it('deletes the notes only after a question and keeps the facts of Git', async () => {
    await show();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await press('Löschen');
    expect(remove).not.toHaveBeenCalled();
    await press('Löschen');
    expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', sessionId: 'last' });
    expect(Object.keys(facts())).toEqual(['Git']);
  });

  it('offers earlier runs, of which the next one gets nothing', async () => {
    saved = [run('last'), run('first', { notes: { new: 'First version', use: '', checked: '', open: '' }, startedAt: '2026-12-22T09:00:00Z' })];
    await show();
    const choice = host.querySelector('select')!;
    expect(choice.options).toHaveLength(2);
    await act(async () => { choice.value = 'first'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(facts().Neu).toBe('First version');
    expect(host.textContent).not.toContain('Der nächste Lauf dieser Karte');
    saved = [run('newest', { notes: { new: 'Third version', use: '', checked: '', open: '' } }), ...saved];
    await show(false, '2');
    expect(facts().Neu).toBe('Third version');
  });

  it('follows a run that is still working and leaves its notes alone', async () => {
    saved = [];
    await show();
    saved = [run('last', { state: 'running', finished: false, endedAt: null, git: null })];
    await act(async () => notify({ sessionId: 'last', cardId: 'other', type: 'state', data: '' }));
    expect(host.innerHTML).toBe('');
    await act(async () => notify({ sessionId: 'last', cardId: 'bed', type: 'state', data: '' }));
    expect(facts().Neu).toBe('Beds show their harvest day');
    expect(host.textContent).toContain('Lauf ist noch nicht beendet');
    expect(host.textContent).not.toContain('Nicht abgeschlossen');
    expect(button('Ändern')).toBeUndefined();
  });

  it('says in a team project who else can read the reports of the card', async () => {
    const others = 'Berichte dieser Karte können im Team alle lesen, die im Projekt Agenten starten dürfen.', kept = 'Das ist die letzte Nachricht des Agenten. Sie bleibt auf diesem Gerät, solange du sie nicht änderst.';
    await show(false, '1', 'de', true);
    expect(host.textContent).toContain(others);
    expect(host.textContent).not.toContain(kept);
    saved = [run('last', { bare: true })];
    await show(false, '2', 'de', true);
    expect(host.textContent).toContain(kept);
    expect(host.textContent).not.toContain(others);
    await show(false, '3');
    expect(host.textContent).not.toMatch(/im Team|auf diesem Gerät/);
    saved = [run('last', { notes: null })];
    await show(false, '4', 'de', true);
    expect(host.textContent).not.toContain(others);
  });

  it('stays readable on an archived card', async () => {
    await show(true);
    expect(facts().Neu).toBe('Beds show their harvest day');
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(host.textContent).not.toContain('Der nächste Lauf dieser Karte');
  });

  it.each([['en', 'Checked, according to the agent', '3 files changed'], ['fr', 'Vérifié, selon l’agent', '3 fichiers modifiés'],
    ['zh-CN', '已检查（智能体自述）', '更改了 3 个文件'], ['ru', 'Проверено, со слов агента', 'изменено 3 файла']] as const)('speaks %s and leaves the notes as they are', async (language, label, files) => {
    await show(false, '1', language);
    expect(facts()[label]).toBe('14 tests passed');
    expect(facts().Git).toContain(files);
  });
});
