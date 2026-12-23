// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { LocalTaskComposer } from '../../src/renderer/components/LocalTaskComposer';
import type { LanguagePreference } from '../../src/renderer/language';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { CARD_FILE } from '../../src/shared/new-card';
import type { ProjectSnapshot } from '../../src/shared/types';

const column = (id: string, name: string, extra = {}) => ({ id, name, position: 0, projectId: 'p', autoStart: false, agentId: null, model: null, effort: null, ...extra });
const base = { project: { id: 'p', name: 'Synthetic garden', path: '/work/garden' },
  columns: [column('todo', 'To Do'), column('code', 'Code', { position: 1, agentId: 'a', autoStart: true })],
  cards: [], projectLabels: ['Garten', 'UI'].map(name => ({ id: name, name, color: 'default', revision: 1, cards: 1, stored: 0 })),
  agents: [{ id: 'a', name: 'Garden bot', kind: 'codex', role: 'coding' }],
  sessions: [], workflows: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;

let project = 0;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { vi.unstubAllGlobals(); });

function setup(change: Partial<ProjectSnapshot> = {}, start: { columnId?: string; title?: string; language?: LanguagePreference } = {}) {
  // A draft belongs to its project, so every test uses its own.
  const id = 'p' + ++project;
  const snapshot = { ...base, ...change, project: { ...base.project, id } } as ProjectSnapshot;
  const createCard = vi.fn(async (_input: object) => ({ id: 'made', columnId: 'todo' }));
  const stageCardFile = vi.fn(async (file: File) => ({ id: 'id-' + file.name, name: file.name, size: file.size, canOpen: !file.name.endsWith('.cmd') }));
  const releaseCardFiles = vi.fn(async () => undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { createCard, stageCardFile, releaseCardFiles } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn(), onCreated = vi.fn(), refresh = vi.fn(async () => undefined);
  const show = (open = true) => act(async () => {
    root.render(open ? <LocalTaskComposer snapshot={snapshot} language={start.language ?? 'de'} columnId={start.columnId ?? 'todo'} title={start.title}
      refresh={refresh} onClose={onClose} onCreated={onCreated} /> : null);
  });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog.task-composer')!;
  const field = <T extends HTMLElement>(label: string) => [...dialog().querySelectorAll('label')]
    .find(item => item.firstChild?.textContent === label)!.querySelector<HTMLElement>('input, textarea, select') as T;
  const button = (name: string) => [...dialog().querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  const click = (name: string) => act(async () => { button(name).click(); });
  const enter = (target: HTMLElement, value: string) => act(async () => {
    const kind = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement : target instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  /** jsdom has no DataTransfer, so the event carries just what the form reads. */
  const send = (type: 'drop' | 'paste', files: File[], text = '') => act(async () => {
    const data = { files, types: files.length ? ['Files'] : ['text/plain'], getData: () => text };
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), type === 'drop' ? { dataTransfer: data } : { clipboardData: data });
    dialog().querySelector('textarea')!.dispatchEvent(event);
  });
  const submit = () => act(async () => { dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  const text = () => dialog().textContent!;
  return { id, show, dialog, field, button, click, enter, send, submit, text, createCard, stageCardFile, releaseCardFiles, onClose, onCreated, refresh };
}
const image = (name: string) => new File(['synthetic'], name, { type: 'image/png' });

it('starts with title and description and creates everything entered in one step', async () => {
  const f = setup();
  await f.show();
  expect(f.text()).toContain('Synthetic garden');
  expect(document.activeElement).toBe(f.field('Titel'));
  const order = [...f.dialog().querySelectorAll('input:not([type=file]), textarea, select')].map(item => item.closest('label')?.firstChild?.textContent);
  expect(order).toEqual(['Titel', 'Beschreibung', 'Spalte', 'Priorität', 'Labels']);
  await f.enter(f.field('Titel'), '  Plant trees  ');
  await f.enter(f.field('Beschreibung'), 'Ten trees\n');
  await f.enter(f.field('Priorität'), 'high');
  await f.enter(f.field('Labels'), 'garten');
  await act(async () => { f.dialog().querySelector<HTMLElement>('[role=option]')!.click(); });
  await f.send('drop', [image('plan.png')]);
  expect(f.text()).toContain('plan.png');
  await f.submit();
  expect(f.createCard).toHaveBeenCalledExactlyOnceWith({ projectId: f.id, columnId: 'todo', title: 'Plant trees', description: 'Ten trees',
    priority: 'high', labels: ['Garten'], files: ['id-plan.png'] });
  expect(f.refresh).toHaveBeenCalledOnce();
  expect(f.onCreated).toHaveBeenCalledExactlyOnceWith('made', 'todo');
  // The finished task leaves no draft behind.
  await f.show(false);
  await f.show();
  expect(f.field<HTMLInputElement>('Titel').value).toBe('');
});

it('keeps an unfinished draft until it is discarded on purpose', async () => {
  const f = setup();
  await f.show();
  await f.enter(f.field('Titel'), 'Later');
  await f.enter(f.field('Beschreibung'), 'Half a thought');
  await f.send('paste', [image('image.png')]);
  await act(async () => { f.dialog().dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(f.onClose).toHaveBeenCalledOnce();
  expect(f.releaseCardFiles).not.toHaveBeenCalled();
  await f.show(false);
  await f.show();
  expect(f.field<HTMLTextAreaElement>('Beschreibung').value).toBe('Half a thought');
  expect(f.text()).toContain('image.png');
  await f.click('Entwurf verwerfen');
  expect(f.text()).toContain('Entwurf verwerfen?');
  await f.click('Weiter bearbeiten');
  expect(f.field<HTMLInputElement>('Titel').value).toBe('Later');
  await f.click('Entwurf verwerfen');
  await f.click('Verwerfen');
  expect(f.releaseCardFiles).toHaveBeenCalledExactlyOnceWith(['id-image.png']);
  expect(f.onClose).toHaveBeenCalledTimes(2);
  await f.show(false);
  await f.show();
  expect(f.field<HTMLInputElement>('Titel').value).toBe('');
  expect(f.createCard).not.toHaveBeenCalled();
});

it('takes over the title typed in the column, but never replaces an open draft with it', async () => {
  const f = setup({}, { title: 'From the column', columnId: 'code' });
  await f.show();
  expect(f.field<HTMLInputElement>('Titel').value).toBe('From the column');
  expect(f.field<HTMLSelectElement>('Spalte').value).toBe('code');
  await f.enter(f.field('Titel'), 'My own title');
  await f.show(false);
  await f.show();
  expect(f.field<HTMLInputElement>('Titel').value).toBe('My own title');
});

it('previews the text the way the card shows it and keeps markup from the text as text', async () => {
  const f = setup();
  await f.show();
  await f.click('Vorschau');
  expect(f.text()).toContain('Noch keine Beschreibung');
  await f.click('Schreiben');
  await f.enter(f.field('Beschreibung'), '# Goal\n\n- [x] soil\n- [ ] water\n\n<img src=x onerror=alert(1)> **now**');
  await f.click('Vorschau');
  expect(f.button('Vorschau').getAttribute('aria-pressed')).toBe('true');
  expect(f.dialog().querySelector('.card-text h4')?.textContent).toBe('Goal');
  expect([...f.dialog().querySelectorAll<HTMLInputElement>('.card-text input')].map(item => [item.checked, item.disabled])).toEqual([[true, true], [false, true]]);
  expect(f.dialog().querySelector('.card-text img')).toBeNull();
  expect(f.dialog().querySelector('.card-text strong')?.textContent).toBe('now');
  await f.click('Schreiben');
  expect(f.field<HTMLTextAreaElement>('Beschreibung').value).toContain('# Goal');
});

it('says before anything is attached who can see the files and the text', async () => {
  const alone = setup();
  await alone.show();
  expect(alone.text()).toContain('Nur auf diesem Gerät');
  expect(alone.text()).not.toContain('Team');
  await alone.show(false);
  const shared = setup({ team: { workspaceId: 'w', revisions: {} } });
  await shared.show();
  expect(shared.text()).toContain('Nur auf diesem Gerät. Dein Team sieht sie nicht');
  expect(shared.text()).toContain('Mitglieder, die hier Agenten starten dürfen');
});

it('takes a pasted screenshot, but leaves copied text with its picture to the text field', async () => {
  const f = setup();
  await f.show();
  await f.send('paste', [image('image.png')], 'cell A1');
  expect(f.stageCardFile).not.toHaveBeenCalled();
  await f.send('paste', [image('image.png')]);
  expect(f.stageCardFile).toHaveBeenCalledOnce();
  await f.click('„image.png“ entfernen');
  expect(f.releaseCardFiles).toHaveBeenCalledExactlyOnceWith(['id-image.png']);
  expect(f.text()).not.toContain('image.png');
});

it('explains a refused file and a failed creation in the form and keeps everything entered', async () => {
  const f = setup();
  await f.show();
  f.stageCardFile.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:stageCardFile': Error: " + CARD_FILE.kind));
  await f.send('drop', [new File([], 'folder'), image('plan.png')]);
  expect(f.dialog().querySelector('[role=alert]')?.textContent).toContain('„folder“');
  expect(f.text()).toContain('plan.png');
  await f.enter(f.field('Titel'), 'Keep me');
  f.createCard.mockRejectedValueOnce(new Error(CARD_FILE.gone + 'plan.png'));
  await f.submit();
  expect(f.dialog().querySelector('[role=alert]')?.textContent).toContain('„plan.png“ ist nicht mehr da');
  expect(f.onCreated).not.toHaveBeenCalled();
  expect(f.field<HTMLInputElement>('Titel').value).toBe('Keep me');
  await f.click('„plan.png“ entfernen');
  await f.submit();
  expect(f.createCard).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Keep me', files: [] }));
});

it('warns only where the running queue may start an agent with the new task', async () => {
  const f = setup({ queue: { state: 'running' } as ProjectSnapshot['queue'] });
  await f.show();
  expect(f.text()).toContain('Die Warteschlange läuft');
  await f.enter(f.field('Spalte'), 'code');
  expect(f.text()).not.toContain('Die Warteschlange läuft');
});

it('keeps execution folded and says that a planning card needs none of it', async () => {
  const f = setup({}, { columnId: 'code' });
  await f.show();
  const details = f.dialog().querySelector('details')!;
  expect(details.open).toBe(false);
  expect(details.querySelector('summary')?.textContent).toBe('Ausführung');
  expect(details.textContent).toContain('Garden bot');
  expect(details.textContent).toContain('reine Planungskarte');
  await f.enter(f.field('Spalte'), 'todo');
  expect(details.textContent).not.toContain('Garden bot');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('shows no German text in %s', async language => {
  const f = setup({ team: { workspaceId: 'w', revisions: {} }, queue: { state: 'running' } as ProjectSnapshot['queue'] }, { language });
  await f.show();
  expect(f.text() + f.dialog().innerHTML).not.toMatch(/Aufgabe|Titel|Beschreibung|Datei|Gerät|Spalte|Priorität|Ausführung|Warteschlange|Vorschau/);
});

it('creates with the key people chose for sending and names it on the button', async () => {
  onTestFinished(() => { resetAllShortcuts(); });
  const press = (key: string, more: KeyboardEventInit) => act(async () => {
    document.querySelector('dialog.task-composer textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
  });
  const usual = setup();
  await usual.show();
  await usual.enter(usual.field('Titel'), 'Plant trees');
  expect(usual.button('Aufgabe erstellen').title).toBe('Strg+Enter');
  await press('Enter', { ctrlKey: true, isComposing: true });
  expect(usual.createCard).not.toHaveBeenCalled();
  await press('Enter', { ctrlKey: true });
  expect(usual.createCard).toHaveBeenCalledOnce();
  await usual.show(false);

  expect(saveShortcut('send', ['Mod+J'])).toBeNull();
  const changed = setup();
  await changed.show();
  await changed.enter(changed.field('Titel'), 'Water trees');
  expect(changed.button('Aufgabe erstellen').title).toBe('Strg+J');
  expect(changed.button('Aufgabe erstellen').getAttribute('aria-keyshortcuts')).toBe('Control+J Meta+J');
  await press('Enter', { ctrlKey: true });
  expect(changed.createCard).not.toHaveBeenCalled();
  await press('j', { ctrlKey: true });
  expect(changed.createCard).toHaveBeenCalledOnce();
});
