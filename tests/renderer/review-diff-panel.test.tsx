// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardDiffFile, CardDiffPreview, CardDiffView, DiffLine, ReviewComment } from '../../src/shared/diff-review';
import { ReviewDiffPanel } from '../../src/renderer/components/ReviewDiffPanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const context = (oldLine: number, newLine = oldLine): DiffLine => ({ kind: 'context', text: `line ${newLine}`, oldLine, newLine });
const removed = (oldLine: number, text: string): DiffLine => ({ kind: 'removed', text, oldLine, newLine: null });
const added = (newLine: number, text: string): DiffLine => ({ kind: 'added', text, oldLine: null, newLine });
const hunk = (text: string): DiffLine => ({ kind: 'hunk', text, oldLine: null, newLine: null });
const file = (path: string, lines: DiffLine[], change: Partial<CardDiffFile> = {}): CardDiffFile => ({ path, lines, status: 'modified', binary: false, hidden: 0,
  added: lines.filter(line => line.kind === 'added').length, removed: lines.filter(line => line.kind === 'removed').length, ...change });

const base = 'b'.repeat(40), head = 'c'.repeat(40);
const long = file('src/app/shop.ts', [hunk('@@ -7,7 +7,7 @@ function buy()'), context(7), context(8), context(9), removed(10, 'const price = 2;'), added(10, 'const price = 1;'), context(11), context(12), context(13)]);
const whole = [hunk('@@ -1,20 +1,20 @@'), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(line => context(line)), removed(10, 'const price = 2;'), added(10, 'const price = 1;'), ...[11, 12, 13, 14, 15].map(line => context(line))];
const created = file('src/new.css', [hunk('@@ -0,0 +1,2 @@'), added(1, 'a {'), added(2, '}')], { status: 'added' });
const gone = file('README.md', [hunk('@@ -1 +0,0 @@'), removed(1, 'Old')], { status: 'deleted' });

function preview(view: CardDiffView = { scope: 'base', ignoreWhitespace: false }, change: Partial<CardDiffPreview> = {}): CardDiffPreview {
  return { ...view, cardId: 'card', sourceHead: head, targetHead: base, targetBranch: 'main', baseHead: base, from: view.scope === 'working' ? head : base,
    head: { commit: head, subject: 'Lower the price', at: '2026-12-22T10:00:00.000Z' }, fingerprint: view.scope.padEnd(64, '0'), open: false,
    files: view.scope === 'base' ? [gone, long, created] : [long], untracked: { count: 0, paths: [] }, ...change };
}

const read = vi.fn(), expand = vi.fn(), comments = vi.fn(), create = vi.fn(), rules = vi.fn(), promote = vi.fn();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, width = 518;
const outerKey = vi.fn();
const render = (language: LanguagePreference = 'de') => act(async () => root.render(
  <UiLanguageContext.Provider value={language}><div onKeyDown={outerKey}><ReviewDiffPanel cardId="card" projectId="project" /></div></UiLanguageContext.Provider>));
const page = () => document.querySelector('dialog') ?? host;
const text = () => page().textContent ?? '';
const button = (name: string) => [...page().querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent ?? '').includes(name))!;
const click = (element: HTMLElement) => act(async () => element.click());
const box = (name: string) => [...page().querySelectorAll('label')].find(item => item.textContent?.includes(name))!.querySelector<HTMLInputElement>('input')!;
const choose = (select: HTMLSelectElement, value: string) => act(async () => {
  select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }));
});
const scope = () => page().querySelector<HTMLSelectElement>('.review-diff-scope select')!;
const sections = () => [...page().querySelectorAll('.review-diff-file summary')].map(item => item.querySelector('bdi')!.textContent);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear(); width = 518; outerKey.mockReset();
  read.mockReset().mockImplementation(async (_card: string, view: CardDiffView) => preview(view));
  expand.mockReset().mockImplementation(async ({ paths }) => ({ files: paths.map((path: string) => ({ path, lines: whole })), tooLarge: [] }));
  comments.mockReset().mockResolvedValue([]); create.mockReset().mockResolvedValue(undefined);
  rules.mockReset().mockResolvedValue([]); promote.mockReset().mockResolvedValue(undefined);
  Object.assign(window, { studio: { previewCardDiff: read, expandCardDiff: expand, listReviewComments: comments, createReviewComment: create, reviewRules: rules, createReviewRuleFromComment: promote } });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width }) as DOMRect);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('chosen comparison', () => {
  it('leaves the arrangement out where there is no file, unless hidden spaces could be the reason', async () => {
    width = 1200;
    read.mockImplementation(async (_card: string, view: CardDiffView) => preview(view, view.scope === 'base' ? { files: [] } : {}));
    await render();
    expect(text()).toContain('Seit dem Basisbranch hat sich noch nichts geändert.');
    expect([page().querySelector('.review-diff-checks'), page().querySelector('.review-diff-choice')]).toEqual([null, null]);
    await choose(scope(), 'working');
    expect(page().querySelector('.review-diff-choice')).not.toBeNull();
    await click(box('Leerraum ausblenden'));
    await choose(scope(), 'base');
    expect(box('Leerraum ausblenden').checked).toBe(true);
  });

  it('starts with everything since the base branch and names both sides', async () => {
    await render();
    expect(read).toHaveBeenCalledExactlyOnceWith('card', { scope: 'base', ignoreWhitespace: false });
    expect(page().querySelector('.review-diff-meta')!.textContent).toMatch(/main.*bbbbbbbb/);
    expect(text()).not.toContain('Nur ein Teil');
  });

  it('switches to uncommitted work and says that this is only a part', async () => {
    await render();
    await choose(scope(), 'working');
    expect(read).toHaveBeenLastCalledWith('card', { scope: 'working', ignoreWhitespace: false });
    expect(page().querySelector('.review-diff-meta')!.textContent).toContain('cccccccc');
    expect(text()).toContain('Nur ein Teil');
    expect(text()).not.toContain('Git-Stand hat sich geändert');
  });

  it('says when the last commit is not work of this card', async () => {
    read.mockImplementation(async (_card, view) => preview(view, { baseHead: head }));
    await render();
    await choose(scope(), 'commit');
    expect(text()).toContain('Lower the price');
    expect(text()).toContain('noch keinen eigenen Commit');
  });

  it('keeps the choice available when a comparison is too large', async () => {
    read.mockRejectedValueOnce(new Error('Diff enthält mehr als 1.200 Zeilen. Bitte direkt in Git prüfen.'));
    await render();
    expect(page().querySelector('[role="alert"]')!.textContent).toContain('zu groß');
    await choose(scope(), 'working');
    expect(page().querySelector('[role="alert"]')).toBeNull();
    expect(sections()).toEqual(['src/app/shop.ts']);
  });

  it('ignores the late answer of a comparison that is no longer chosen', async () => {
    let late!: (value: CardDiffPreview) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
    await render();
    await choose(scope(), 'commit');
    await act(async () => late(preview()));
    expect(sections()).toEqual(['src/app/shop.ts']);
  });

  it('reads again when it is opened from elsewhere, also for a card without changes so far', async () => {
    const panel = createRef<{ showAll: () => void }>();
    read.mockResolvedValueOnce(null);
    await act(async () => root.render(<ReviewDiffPanel ref={panel} cardId="card" projectId="project" />));
    expect(text()).toContain('noch keine Änderungen');
    expect(scope()).toBeNull();
    await act(async () => panel.current!.showAll());
    expect(read).toHaveBeenCalledTimes(2);
    expect(sections()).toContain('src/app/shop.ts');
    expect(document.activeElement?.textContent).toBe('Änderungen');
  });

  it('notices a changed state only within the same comparison', async () => {
    await render();
    read.mockImplementation(async (_card, view) => preview(view, { fingerprint: 'f'.repeat(64) }));
    await click(button('Aktualisieren'));
    expect(text()).toContain('Git-Stand hat sich geändert');
  });

  it('lists new files that cannot be compared', async () => {
    read.mockResolvedValue(preview(undefined, { untracked: { count: 60, paths: ['notes/plan.md'] } }));
    await render();
    expect(text()).toContain('60 neue Dateien');
    expect(text()).toContain('notes/plan.md');
    expect(text()).toContain('59 weitere');
  });
});

describe('a change that is too long to show at once', () => {
  const big = file('src/data.ts', [], { added: 2_400, removed: 100, left: true });
  beforeEach(() => read.mockImplementation(async (_card: string, view: CardDiffView) => preview(view, { files: [big, long] })));

  it('shows the others at once and this one on request', async () => {
    await render();
    expect(sections()).toEqual(['src/app/shop.ts', 'src/data.ts']);
    expect(text()).toContain('const price = 1;');
    expect(expand).not.toHaveBeenCalled();
    await click(button('2.500 Zeilen zeigen'));
    expect(expand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'card', paths: ['src/data.ts'] }));
    expect(button('Zeilen zeigen')).toBeUndefined();
    expect(page().querySelector('[data-path="src/data.ts"] .review-diff-line.added code')!.textContent).toBe('const price = 1;');
  });

  it('says so when it is too long for that as well', async () => {
    expand.mockResolvedValue({ files: [], tooLarge: ['src/data.ts'] });
    await render(); await click(button('2.500 Zeilen zeigen'));
    expect(page().querySelector('[data-path="src/data.ts"] .review-diff-empty')!.textContent).toBe('Zu lang für die Ansicht. Öffne die Datei im Ordner der Karte.');
  });
});

describe('a comment as a rule of the project', () => {
  const note = (id: string, line: number): ReviewComment => ({ id, cardId: 'card', fingerprint: 'base'.padEnd(64, '0'), filePath: 'src/new.css', side: 'new', line, body: `Note ${id}`, createdAt: '2026-12-22T10:00:00.000Z' });
  const place = (id: string) => document.getElementById(`review-comment-${id}`)!;

  it('says at the comment that it is one now, and still knows it later', async () => {
    comments.mockResolvedValue([note('one', 1), note('two', 2)]);
    rules.mockResolvedValue([{ sourceKind: 'diff', sourceId: 'two' }, { sourceKind: 'plan', sourceId: 'one' }]);
    await render();
    expect(place('two').querySelector('button')).toBeNull();
    expect(place('two').textContent).toContain('Projektregel, änderbar unter „Workflows“');
    await click(place('one').querySelector('button')!);
    // First it asks what the rule is for.
    expect(promote).not.toHaveBeenCalled();
    await click(place('one').querySelectorAll<HTMLElement>('input[type=radio]')[1]!);
    await click(button('Übernehmen'));
    expect(promote).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', sourceKind: 'diff', sourceId: 'one', talkOnly: true });
    expect(place('one').querySelector('button')).toBeNull();
    expect(place('one').textContent).toContain('Projektregel');
    expect(document.activeElement).toBe(place('one'));
  });

  it('keeps the button when that did not work', async () => {
    comments.mockResolvedValue([note('one', 1)]); rules.mockRejectedValue(new Error('no rules'));
    promote.mockRejectedValue(new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.'));
    await render(); await click(place('one').querySelector('button')!); await click(button('Übernehmen'));
    expect(page().querySelector('[role=alert]')!.textContent).toContain('Maximal 30 Projektregeln');
    await click(button('Abbrechen'));
    expect(place('one').querySelector('button')!.textContent).toBe('Als Projektregel übernehmen');
  });
});

describe('white space', () => {
  it('hides it on request, counts what is missing and remembers the choice on this device', async () => {
    await render();
    read.mockImplementation(async (_card, view) => preview(view, { files: [file('indent.ts', [], { added: 3, removed: 3, hidden: 6 }), long] }));
    await click(box('Leerraum'));
    expect(read).toHaveBeenLastCalledWith('card', { scope: 'base', ignoreWhitespace: true });
    expect(page().querySelector('.review-diff-hidden')!.textContent).toContain('6 geänderte Zeilen');
    expect(text()).toContain('Nur Leerraum geändert');
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(box('Leerraum').checked).toBe(true);
    await click(button('Wieder anzeigen'));
    expect(read).toHaveBeenLastCalledWith('card', { scope: 'base', ignoreWhitespace: false });
  });
});

describe('unchanged passages', () => {
  it('opens one passage and moves the focus to its first line', async () => {
    await render();
    expect(text()).not.toContain('line 2');
    await click(button('6 unveränderte Zeilen'));
    expect(expand).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', scope: 'base', ignoreWhitespace: false, fingerprint: preview().fingerprint, paths: ['src/app/shop.ts'] });
    expect(text()).toContain('line 2');
    expect(text()).not.toContain('line 15');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Zeile 1');
    await click(button('2 unveränderte Zeilen'));
    expect(expand).toHaveBeenCalledOnce();
    expect(text()).toContain('line 15');
  });

  it('shows complete files without folding, but only asks for files that have a rest', async () => {
    await render();
    await click(box('Unverändertes'));
    expect(expand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paths: ['src/app/shop.ts'] }));
    expect(page().querySelector('.review-diff-fold')).toBeNull();
    await click(box('Unverändertes'));
    expect(button('6 unveränderte Zeilen')).toBeTruthy();
  });

  it('says that a file is too long instead of pretending to show it completely', async () => {
    expand.mockResolvedValue({ files: [], tooLarge: ['src/app/shop.ts'] });
    await render();
    await click(box('Unverändertes'));
    expect(text()).toContain('zu lang');
    expect(text()).toContain('6 unveränderte Zeilen');
  });

  it('keeps the changes readable when the rest cannot be loaded', async () => {
    expand.mockRejectedValue(new Error('Der Diff hat sich seit der Vorschau geändert. Bitte neu laden.'));
    await render();
    await click(button('6 unveränderte Zeilen'));
    expect(page().querySelector('[role="alert"]')!.textContent).toContain('geändert');
    expect(text()).toContain('const price = 1;');
    expect(button('6 unveränderte Zeilen')).toHaveProperty('disabled', false);
  });
});

describe('one or two columns', () => {
  it('uses one column in the narrow card and two in the large window', async () => {
    await render();
    expect(page().querySelector('.review-diff-pair')).toBeNull();
    expect(button('Nebeneinander')).toBeUndefined();
    width = 1300;
    await click(button('Groß öffnen'));
    expect(document.querySelector('dialog')!.open).toBe(true);
    const pair = [...page().querySelectorAll('.review-diff-pair')].find(item => item.textContent?.includes('price'))!;
    expect(pair.children[0]!.textContent).toContain('const price = 2;');
    expect(pair.children[1]!.textContent).toContain('const price = 1;');
    await click(button('Im Text'));
    expect(page().querySelector('.review-diff-pair')).toBeNull();
    expect(JSON.parse(localStorage.getItem('branchloom:diff-view:v1')!)).toMatchObject({ layout: 'unified' });
  });

  it('falls back to one column in a narrow large window', async () => {
    width = 600;
    await render(); await click(button('Groß öffnen'));
    expect(page().querySelector('.review-diff-pair')).toBeNull();
  });

  it('closes only the large window with Escape', async () => {
    await render(); await click(button('Groß öffnen'));
    const dialog = document.querySelector('dialog')!;
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(document.querySelector('dialog')).toBeNull();
    expect(outerKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Groß öffnen'));
    expect(read).toHaveBeenCalledOnce();
  });

  it('wraps long lines on request', async () => {
    await render();
    expect(page().querySelector('.review-diff-files-body')!.getAttribute('data-wrap')).toBeNull();
    await click(box('umbrechen'));
    expect(page().querySelector('.review-diff-files-body')!.getAttribute('data-wrap')).toBe('true');
  });
});

describe('file list', () => {
  it('sorts the list and the files below it in the same way', async () => {
    await render();
    expect(sections()).toEqual(['README.md', 'src/app/shop.ts', 'src/new.css']);
    await choose(page().querySelector<HTMLSelectElement>('.review-diff-list select')!, 'status');
    expect(sections()).toEqual(['src/new.css', 'src/app/shop.ts', 'README.md']);
    expect([...page().querySelectorAll('.review-diff-list [data-path]')].map(item => item.getAttribute('data-path'))).toEqual(sections());
  });

  it('groups by folder', async () => {
    await render();
    await click(button('Ordner'));
    expect([...page().querySelectorAll('.review-diff-folder > summary')].map(item => item.textContent)).toEqual(['src', 'app']);
    expect(sections()).toEqual(['src/app/shop.ts', 'src/new.css', 'README.md']);
    expect(button('Ordner').getAttribute('aria-pressed')).toBe('true');
  });

  it('opens a closed file and moves the focus there', async () => {
    await render();
    const details = page().querySelectorAll<HTMLDetailsElement>('.review-diff-file')[1]!;
    await act(async () => { details.open = false; details.dispatchEvent(new Event('toggle')); });
    await click(page().querySelector<HTMLElement>('.review-diff-list [data-path="src/app/shop.ts"]')!);
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });
});

describe('comments', () => {
  const saved = (change: Partial<ReviewComment> = {}): ReviewComment => ({ id: 'one', cardId: 'card', fingerprint: preview().fingerprint, filePath: 'src/app/shop.ts',
    side: 'new', line: 10, body: 'Why one?', createdAt: '2026-12-22T11:00:00.000Z', ...change });
  const type = (value: string) => act(async () => {
    const area = page().querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('writes below the chosen line and saves the comparison with it', async () => {
    await render();
    await choose(scope(), 'working');
    await click(button('neuer Zeile 10'));
    expect(document.activeElement).toBe(page().querySelector('textarea'));
    await type('  Too cheap?  ');
    comments.mockResolvedValue([saved({ fingerprint: preview({ scope: 'working', ignoreWhitespace: false }).fingerprint, body: 'Too cheap?' })]);
    await click(button('Kommentar speichern'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', fingerprint: 'working'.padEnd(64, '0'), filePath: 'src/app/shop.ts', side: 'new', line: 10,
      body: 'Too cheap?', view: { scope: 'working', ignoreWhitespace: false } });
    expect(page().querySelector('.review-diff-file .review-diff-comment')!.textContent).toContain('Too cheap?');
    expect(page().querySelector('textarea')).toBeNull();
  });

  it('keeps an unfinished comment when the large window opens and closes', async () => {
    await render();
    await click(button('neuer Zeile 10')); await type('Half a thought');
    await click(button('Groß öffnen'));
    expect(page().querySelector('textarea')!.value).toBe('Half a thought');
  });

  it('keeps comments of another comparison readable', async () => {
    comments.mockResolvedValue([saved()]);
    await render();
    expect(page().querySelector('.review-diff-file .review-diff-comment')).not.toBeNull();
    await choose(scope(), 'working');
    expect(page().querySelector('.review-diff-file .review-diff-comment')).toBeNull();
    expect(page().querySelector('.review-diff-history')!.textContent).toContain('Why one?');
  });

  it('keeps the guard active while the editor moves or a save fails, then clears it on save or cancel', async () => {
    const changed = vi.fn();
    await act(async () => root.render(<ReviewDiffPanel cardId="card" projectId="project" onDraftChange={changed} />));
    await click(button('neuer Zeile 10'));
    await type('  ');
    expect(changed).not.toHaveBeenCalledWith(true);
    await type('First');
    await type('First question');
    expect(changed).toHaveBeenLastCalledWith(true);
    changed.mockClear();
    await click(button('Groß öffnen'));
    create.mockRejectedValueOnce(new Error('Try again'));
    await click(button('Kommentar speichern'));
    expect(changed).not.toHaveBeenCalledWith(false);
    expect(page().querySelector('textarea')!.value).toBe('First question');
    await click(button('Kommentar speichern'));
    expect(changed).toHaveBeenLastCalledWith(false);
    await click(button('neuer Zeile 10'));
    await type('Second question');
    expect(changed).toHaveBeenLastCalledWith(true);
    await click(button('Abbrechen'));
    expect(changed).toHaveBeenLastCalledWith(false);
  });

  it('distinguishes a saved comment from a failed refresh without inviting another insert', async () => {
    const changed = vi.fn(), note = saved();
    await act(async () => root.render(<ReviewDiffPanel cardId="card" projectId="project" onDraftChange={changed} />));
    await click(button('neuer Zeile 10')); await type(note.body);
    expect(changed).toHaveBeenLastCalledWith(true);
    create.mockResolvedValueOnce(note);
    comments.mockRejectedValueOnce(new Error('Offline'));
    await click(button('Kommentar speichern'));
    expect(page().querySelector('[role="alert"]')?.textContent).toMatch(/Kommentar|geladen|Aktualisier/i);
    expect(page().querySelector('textarea')).toBeNull();
    expect(changed).toHaveBeenLastCalledWith(false);
    comments.mockResolvedValue([note]);
    await click(button('Aktualisieren'));
    expect(page().querySelectorAll('.review-diff-comment')).toHaveLength(1);
    expect(page().querySelector('.review-diff-comment')?.textContent).toContain(note.body);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('lets an empty editor move but saves a draft only against its original file and line', async () => {
    await render();
    await click(button('neuer Zeile 2')); await type('  ');
    await click(button('neuer Zeile 10')); await type('Check the price');
    await click(button('neuer Zeile 2'));
    expect(page().querySelector('.review-diff-form label')?.textContent).toContain('src/app/shop.ts, neuer Zeile 10');
    expect(page().querySelector('textarea')?.value).toBe('Check the price');
    await click(button('Kommentar speichern'));
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'card',
      fingerprint: preview().fingerprint, filePath: 'src/app/shop.ts', side: 'new', line: 10, body: 'Check the price' }));
    await click(button('neuer Zeile 2'));
    expect(page().querySelector('textarea')?.value).toBe('');
  });

  it('keeps the original anchor and the copyable draft when the source file disappears until explicitly cancelled', async () => {
    const changed = vi.fn();
    await act(async () => root.render(<ReviewDiffPanel cardId="card" projectId="project" onDraftChange={changed} />));
    await click(button('neuer Zeile 10')); await type('Keep these details');
    read.mockResolvedValueOnce(preview(undefined, { fingerprint: 'f'.repeat(64), files: [created] }));
    await click(button('Aktualisieren'));
    expect(sections()).toEqual(['src/new.css']);
    await click(button('neuer Zeile 2'));
    const area = page().querySelector('textarea')!;
    expect(area.value).toBe('Keep these details');
    expect(area.disabled).toBe(false);
    expect(text()).toContain('src/app/shop.ts');
    expect(text()).toContain('neuer Zeile 10');
    expect(changed).toHaveBeenLastCalledWith(true);
    expect(page().querySelector('.review-diff-form button[type=submit]:enabled')).toBeNull();
    await act(async () => { area.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(create).not.toHaveBeenCalled();
    await click(button('Abbrechen'));
    expect(changed).toHaveBeenLastCalledWith(false);
    await click(button('neuer Zeile 2'));
    expect(page().querySelector('textarea')?.value).toBe('');
  });

  it('keeps the active guard when a save from the previous card completes', async () => {
    const changed = vi.fn();
    let finish!: (note: ReviewComment) => void;
    create.mockImplementationOnce(() => new Promise<ReviewComment>(resolve => { finish = resolve; }));
    read.mockImplementation(async (cardId: string, view: CardDiffView) => preview(view, { cardId }));
    const show = (cardId: string) => act(async () => root.render(
      <ReviewDiffPanel key={cardId} cardId={cardId} projectId="project" onDraftChange={changed} />));
    await show('card');
    await click(button('neuer Zeile 10')); await type('First card');
    await click(button('Kommentar speichern'));
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'card', body: 'First card' }));
    await show('other');
    await click(button('neuer Zeile 10')); await type('Second card');
    expect(changed).toHaveBeenLastCalledWith(true);
    changed.mockClear();
    await act(async () => finish(saved({ body: 'First card' })));
    expect(changed).not.toHaveBeenCalledWith(false);
    expect(page().querySelector('textarea')?.value).toBe('Second card');
    await click(button('Abbrechen'));
    expect(changed).toHaveBeenLastCalledWith(false);
  });

  it('lets the author return to the exact comparison and finish the original line comment', async () => {
    await render();
    await click(button('neuer Zeile 10'));
    await type('Which price is correct?');
    await choose(scope(), 'working');
    const area = () => page().querySelector('textarea')!;
    expect(area().value).toBe('Which price is correct?');
    expect(area().readOnly).toBe(true);
    await click(button('Kommentar speichern'));
    expect(create).not.toHaveBeenCalled();
    await choose(scope(), 'base');
    expect(area().readOnly).toBe(false);
    expect(area().value).toBe('Which price is correct?');
    await click(button('Kommentar speichern'));
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      fingerprint: preview().fingerprint, filePath: long.path, side: 'new', line: 10, body: 'Which price is correct?',
    }));
  });

  it('only disables the save action while the current comparison is being checked', async () => {
    await render();
    await click(button('neuer Zeile 10'));
    await type('Keep the comment');
    let complete!: (result: CardDiffPreview) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    await click(button('Aktualisieren'));
    expect(button('Kommentar speichern').disabled).toBe(true);
    expect(page().querySelector('textarea')!.disabled).toBe(false);
    expect(button('Abbrechen').disabled).toBe(false);
    await type('Keep the edited comment');
    await act(async () => complete(preview()));
    expect(button('Kommentar speichern').disabled).toBe(false);
    await click(button('Kommentar speichern'));
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Keep the edited comment' }));
  });

  it('keeps the text after a failed save', async () => {
    create.mockRejectedValue(new Error('Der Diff hat sich seit der Vorschau geändert. Bitte neu laden.'));
    await render();
    await click(button('neuer Zeile 10')); await type('Keep me');
    await click(button('Kommentar speichern'));
    expect(page().querySelector('[role="alert"]')).not.toBeNull();
    expect(page().querySelector('textarea')!.value).toBe('Keep me');
  });
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('is complete in %s', async language => {
  read.mockImplementation(async (_card, view) => preview(view, { untracked: { count: 2, paths: ['x'] }, files: [file('indent.ts', [], { hidden: 2, added: 1, removed: 1 }), file('data.ts', [], { added: 2_000, left: true }), long] }));
  localStorage.setItem('branchloom:diff-view:v1', JSON.stringify({ ignoreWhitespace: true }));
  await render(language);
  await choose(scope(), 'commit');
  expect(text()).not.toMatch(/Leerraum|Dateien|Vergleich|Zeile|Kommentar|Groß|\{\d\}/);
  expect([...page().querySelectorAll('[aria-label]')].map(item => item.getAttribute('aria-label')).join(' ')).not.toMatch(/Zeile|Datei|Kommentar/);
});

it('names a single changed line in the singular', async () => {
  read.mockImplementation(async (_card, view) => preview(view, { files: [long] }));
  await render();
  expect(page().querySelector('.review-diff-total')!.textContent).toContain('1 Zeile neu, 1 entfernt');
});

it('asks for another look only while there is something to look at', async () => {
  await render();
  const next = async (fingerprint: string, change: Partial<CardDiffPreview>) => {
    read.mockResolvedValue(preview(undefined, { fingerprint: fingerprint.repeat(64), ...change }));
    await click(button('Aktualisieren'));
    return text().includes('Der Git-Stand hat sich geändert');
  };
  // The work went into the project, for example by the own click right above.
  expect(await next('d', { files: [] })).toBe(false);
  expect(await next('e', { files: [], untracked: { count: 1, paths: ['new.ts'] } })).toBe(true);
  expect(await next('f', { files: [long] })).toBe(true);
});

it('explains a failed read without internal words or a stale notice', async () => {
  await render();
  read.mockResolvedValue({ ...await preview({ scope: 'base', ignoreWhitespace: false }), fingerprint: 'f'.repeat(64) });
  await click(button('Aktualisieren'));
  expect(text()).toContain('Der Git-Stand hat sich geändert');
  read.mockRejectedValue(new Error("Error invoking remote method 'studio:previewCardDiff': Error: Der gespeicherte Worktree fehlt."));
  await click(button('Aktualisieren'));
  expect(page().querySelector('[role="alert"]')!.textContent).toBe('Die Änderungen konnten nicht gelesen werden: Der gespeicherte Worktree fehlt.');
  expect(text()).not.toContain('Der Git-Stand hat sich geändert');
});

describe('a refused request', () => {
  const missing = new Error("Error invoking remote method 'studio:any': Error: Für diese Karte gibt es keinen Git-Worktree.");
  const words = [['en', 'This card has no Git worktree.'], ['fr', 'Cette carte n’a pas de worktree Git.'],
    ['zh-CN', '此卡片没有 Git 工作树。'], ['ru', 'У этой карточки нет рабочего дерева Git.']] as const;

  it.each(words)('gives the reason in %s when the changes or the comments cannot be read', async (language, reason) => {
    read.mockRejectedValue(missing); await render(language);
    expect(text()).toContain(reason);
    read.mockImplementation(async (_card: string, view: CardDiffView) => preview(view)); comments.mockRejectedValue(missing);
    await choose(scope(), 'working');
    expect(text()).toContain(reason);
    expect(text()).not.toContain('Für diese Karte');
  });

  it.each(words)('gives the reason in %s when a passage cannot be opened', async (language, reason) => {
    expand.mockRejectedValue(missing); await render(language);
    await click(page().querySelector<HTMLButtonElement>('.review-diff-fold')!);
    expect(text()).toContain(reason);
  });
});
