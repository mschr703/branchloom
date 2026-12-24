// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { MemoryNote, ProjectSnapshot, StudioAPI } from '../../src/shared/types';
import { MemoryView } from '../../src/renderer/components/MemoryView';

const stamp = '2026-01-01T00:00:00Z';
const note = (id: string, title: string, body = ''): MemoryNote =>
  ({ id, title, body, projectId: 'p', tags: [], links: [], createdAt: stamp, updatedAt: stamp });
const stubDialog = !HTMLDialogElement.prototype.showModal;
let dispose: (() => Promise<void>) | undefined;

afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  if (stubDialog) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function workspace(notes: MemoryNote[], pendingDelete?: Promise<void>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  if (stubDialog) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  const snapshot: ProjectSnapshot = {
    project: { id: 'p', name: 'Synthetic', path: '/synthetic', createdAt: stamp },
    notes, cards: [], agents: [], sessions: [], columns: [], workflows: [], interruptedSessions: [],
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null,
      pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: 'p', state: 'active', requestedAt: null, running: [] },
  };
  const saveNote = vi.fn(async (input: Parameters<StudioAPI['saveNote']>[0]) => {
    const saved = { ...input, id: input.id ?? 'new', createdAt: stamp, updatedAt: stamp };
    snapshot.notes = [saved, ...snapshot.notes.filter((item) => item.id !== saved.id)];
    return saved;
  });
  const deleteNote = vi.fn(async (id: string) => {
    await pendingDelete;
    snapshot.notes = snapshot.notes.filter((item) => item.id !== id);
  });
  const status = { projectId: 'p', state: 'git-unavailable', indexedAt: stamp, gitRef: null,
    counts: { task: 0, conversation: 0, code: 0, commit: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null };
  const refresh = vi.fn(async () => status);
  vi.stubGlobal('studio', { saveNote, deleteNote, memoryGitSource: async () => null, refreshProjectMemoryIndex: refresh,
    searchProjectMemoryIndex: async () => ({ status, hits: [] }),
    projectMemoryMapSources: async () => ({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 }) });
  let canLeave = () => true;
  const registerLeaveGuard = (guard: () => boolean) => { canLeave = guard; return () => { canLeave = () => true; }; };
  const render = () => root.render(<MemoryView snapshot={{ ...snapshot }} registerLeaveGuard={registerLeaveGuard}
    mutate={async (action) => { const result = await action(); render(); return result; }} />);
  await act(async () => { render(); });
  const click = async (selector: string) => {
    const button = host.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).not.toBeNull();
    expect(button!.disabled, selector).toBe(false);
    await act(async () => { button!.click(); });
  };
  await click('[data-area="graph"]');
  return { host, click, saveNote, deleteNote, refresh, canLeave: () => canLeave(),
    editor: () => host.querySelector<HTMLTextAreaElement>('.memory-body')! };
}

it('inserts a picked target as a draft and creates the outgoing link and backlink only after saving', async () => {
  const start = note('s', 'Start', 'First line.');
  const { host, click, saveNote, editor, canLeave } = await workspace([start, note('t', 'Target')]);
  expect(host.querySelectorAll('.graph-node')).toHaveLength(2);
  expect(host.querySelectorAll('.graph-edge')).toHaveLength(0);
  await click('.connect-note');
  expect(host.querySelector('dialog[open] .memory-link-options')?.textContent).toBe('Target');
  await click('.memory-link-options button');
  expect(editor().value).toBe('First line.\n\n[[Target]]');
  expect(host.querySelector('dialog')).toBeNull();
  expect(host.querySelector('.memory-modebar')?.textContent).toContain('Ungespeichert');
  await click('[data-area="graph"]');
  expect(host.querySelectorAll('.graph-edge')).toHaveLength(0);
  expect(saveNote).not.toHaveBeenCalled();
  await click('.memory-editor button[type="submit"]');
  expect(saveNote).toHaveBeenCalledTimes(1);
  expect(saveNote).toHaveBeenCalledWith({ id: 's', title: 'Start', projectId: 'p',
    body: 'First line.\n\n[[Target]]', tags: [], links: ['t'] });
  expect(canLeave()).toBe(true);
  const outgoing = '.note-connections section:first-of-type button:not(.connect-note)';
  expect(host.querySelector(outgoing)?.textContent).toBe('Target');
  await click(outgoing);
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('Target');
  expect(host.querySelector('.note-connections section:last-of-type button')?.textContent).toBe('Start');
  await click('[data-area="graph"]');
  expect(host.querySelectorAll('.graph-edge')).toHaveLength(1);
});

it('completes an unfinished wiki link from the keyboard without overwriting surrounding text', async () => {
  const { host, click, editor, saveNote } = await workspace([note('s', 'Start', 'See [[Ta]] here.'), note('t', 'Target')]);
  await click('.memory-modebar button.secondary-button');
  editor().setSelectionRange(8, 8);
  const shortcut = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 'k' });
  await act(async () => { editor().dispatchEvent(shortcut); });
  expect(shortcut.defaultPrevented).toBe(true);
  const search = host.querySelector<HTMLInputElement>('.memory-link-picker input')!;
  expect(search.value).toBe('Ta');
  expect(document.activeElement).toBe(search);
  await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(editor().value).toBe('See [[Target]] here.');
  expect(saveNote).not.toHaveBeenCalled();
});

it('replaces the full existing wiki link when Ctrl+K is used in the middle of its title', async () => {
  const { host, click, editor, saveNote } = await workspace([
    note('s', 'Start', 'See [[Plan]] and [[Next]].'), note('p', 'Plan'), note('n', 'Next'),
  ]);
  await click('.memory-modebar button.secondary-button');
  editor().setSelectionRange(8, 8);
  await act(async () => {
    editor().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, key: 'k' }));
  });
  expect(host.querySelector<HTMLInputElement>('.memory-link-picker input')?.value).toBe('Plan');
  await click('.memory-link-options button');
  expect(editor().value).toBe('See [[Plan]] and [[Next]].');
  expect(saveNote).not.toHaveBeenCalled();
});

it('puts an exact title ahead of newer partial matches before the 40-result cap and selects it on Enter', async () => {
  const { host, click, editor, saveNote } = await workspace([
    note('s', 'Start'), note('long', 'Planung'),
    ...Array.from({ length: 40 }, (_, index) => note('other-' + index, 'Plan ' + index)),
    note('exact', 'Plan'),
  ]);
  await click('.connect-note');
  const search = host.querySelector<HTMLInputElement>('.memory-link-picker input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Plan');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('.memory-link-options button')).toHaveLength(40);
  expect(host.querySelector('.memory-link-options button')?.textContent).toBe('Plan');
  await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(editor().value).toBe('[[Plan]]');
  expect(saveNote).not.toHaveBeenCalled();
});

it('opens an unresolved title as an unsaved note and waits for explicit creation', async () => {
  const { host, click, editor, saveNote } = await workspace([note('s', 'Start', 'See [[Open question]].')]);
  expect(host.querySelectorAll('.graph-edge')).toHaveLength(0);
  await click('button.memory-wikilink.missing');
  expect(host.querySelector<HTMLInputElement>('.memory-title')?.value).toBe('Open question');
  expect(editor().value).toBe('');
  expect(host.querySelectorAll('.memory-item')).toHaveLength(1);
  expect(saveNote).not.toHaveBeenCalled();
});

it('returns from a cancelled new note to B with its history back to A intact', async () => {
  const { host, click, saveNote } = await workspace([note('a', 'A', '[[B]]'), note('b', 'B')]);
  await click('.memory-preview button.memory-wikilink');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('B');
  await click('.memory-header-actions .primary-button');
  expect(host.querySelector<HTMLInputElement>('.memory-title')?.value).toBe('');
  await click('.memory-editor-actions .text-button');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('B');
  expect(host.querySelector('[data-area="graph"]')?.getAttribute('aria-current')).toBe('page');
  await click('[aria-label="Vorherige Notiz"]');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('A');
  expect(saveNote).not.toHaveBeenCalled();
});

it('blocks changing notes and starting drafts until deletion finishes', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const { host, click, deleteNote, canLeave } = await workspace([note('a', 'A', '[[B]]'), note('b', 'B')], pending);
  await click('[aria-label="Notiz löschen"]');
  expect(deleteNote).toHaveBeenCalledWith('a');
  expect(canLeave()).toBe(false);
  expect(host.querySelector<HTMLButtonElement>('.memory-header-actions .primary-button')?.disabled).toBe(true);
  await click('.memory-preview button.memory-wikilink');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('A');
  await act(async () => { finish(); });
  expect(canLeave()).toBe(true);
  expect(host.querySelectorAll('.memory-item')).toHaveLength(1);
  await click('.memory-item');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('B');
});

it('locks the current note while reading Markdown, then opens the imported draft without saving', async () => {
  const { host, click, editor, saveNote, canLeave } = await workspace([note('a', 'A', '[[B]]'), note('b', 'B')]);
  let finish!: (text: string) => void;
  const pending = new Promise<string>((resolve) => { finish = resolve; });
  const file = new File([], 'import.md', { type: 'text/markdown' });
  Object.defineProperty(file, 'text', { value: () => pending });
  const input = host.querySelector<HTMLInputElement>('[aria-label="Markdown-Datei auswählen"]')!;
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(canLeave()).toBe(false);
  expect(host.querySelector<HTMLButtonElement>('.memory-header-actions .primary-button')?.disabled).toBe(true);
  await click('.memory-preview button.memory-wikilink');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('A');
  await act(async () => { finish('# Imported\n\nText'); });
  expect(host.querySelector<HTMLInputElement>('.memory-title')?.value).toBe('Imported');
  expect(editor().value).toBe('Text');
  expect(editor().disabled).toBe(false);
  expect(saveNote).not.toHaveBeenCalled();
});

it('guards a dirty draft on a graph node change and exposes the same guard to project navigation', async () => {
  const discard = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { host, click, editor, canLeave, saveNote } = await workspace([note('s', 'Start'), note('t', 'Target')]);
  await click('.connect-note');
  await click('.memory-link-options button');
  await click('[data-area="graph"]');
  expect(canLeave()).toBe(false);
  const select = () => act(async () => {
    host.querySelector('[aria-label="Notiz Target öffnen"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
  });
  await select();
  expect(discard).toHaveBeenCalledTimes(2);
  expect(editor().value).toBe('[[Target]]');
  discard.mockReturnValue(true);
  await select();
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('Target');
  expect(canLeave()).toBe(true);
  expect(saveNote).not.toHaveBeenCalled();
});

it('keeps duplicate names and code examples out of both the picker actions and the graph', async () => {
  const { host, click, refresh, saveNote } = await workspace([
    note('s', 'Start', '[[Duplicate]] and `[[Code]]`'), note('a', 'Duplicate'), note('b', 'DUPLICATE'), note('c', 'Code'),
  ]);
  expect(host.querySelectorAll('.graph-edge')).toHaveLength(0);
  expect(host.querySelector('.memory-preview button.memory-wikilink')).toBeNull();
  await click('.connect-note');
  expect(host.querySelectorAll('.memory-link-options button:disabled')).toHaveLength(2);
  expect(host.querySelector('.memory-link-options button:enabled')?.textContent).toBe('Code');
  await click('.memory-link-picker [aria-label="Schließen"]');
  expect(refresh).not.toHaveBeenCalled();
  await click('[data-area="sources"]');
  expect(refresh).toHaveBeenCalledWith('p');
  expect(host.querySelector('.knowledge-map-view')).not.toBeNull();
  expect(host.querySelector('.graph-panel')).toBeNull();
  expect(host.querySelector('.knowledge-map-view')?.textContent).not.toContain('Duplicate');
  expect(saveNote).not.toHaveBeenCalled();
});
