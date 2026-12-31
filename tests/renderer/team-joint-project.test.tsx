// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import * as voice from '../../src/renderer/voice-recorder';
import { TeamJointResults } from '../../src/renderer/components/TeamJointResults';
import type { JointOverview, JointResult } from '../../src/shared/team-joint-result';
import type { JointProjectPreview } from '../../src/shared/team-joint-project';
import type { StudioAPI } from '../../src/shared/types';

const id = (n: number) => n.toString().padStart(6, '0') + '00-0000-4000-8000-000000000001';
const session = { workspaceId: id(1), projectId: id(2), memberId: id(3) };
const scope = { ...session, groupId: id(4), revision: 1 };
const stamp = '2026-03-10T09:00:00Z', commit = 'a'.repeat(40), baseCommit = 'b'.repeat(40), fingerprint = 'c'.repeat(64);
const parts = [5, 6].map(n => ({ cardId: id(n), runId: id(n + 10), actorId: id(n + 20), fileCount: 1,
  generation: 1, digest: 'e'.repeat(64), sharedAt: stamp, canShare: true }));
const status: JointOverview = { ...scope, selection: 'd'.repeat(64), baseCommit, owner: true, noteVersion: 1, fingerprint, parts };
const result: JointResult = { commit, baseCommit, fingerprint, fieldTest: null, builtAt: stamp,
  contributions: parts.map(({ cardId, runId }) => ({ cardId, runId, commit })),
  files: parts.map(({ cardId }, i) => ({ cardId, path: i ? 'menu.html' : 'index.html', bytes: 42, deleted: false,
    excerpt: 'changed file', truncated: false })) };
const group = { groupId: scope.groupId, revision: 1, locked: false, stale: false, state: 'unchecked',
  cardIds: parts.map(p => p.cardId), expectedCards: Object.fromEntries(parts.map(p => [p.cardId, 1])),
  runs: parts.map(({ cardId, runId }) => ({ cardId, runId, state: 'finished' })) };
const board = { projectName: 'Shop', recentMemberRuns: [], projectPauseState: 'active',
  cards: parts.map(({ cardId }, i) => ({ id: cardId, revision: 1, title: i ? 'Menü' : 'Katalog', coordination: { id: scope.groupId } })),
} as unknown as CollaborativeTeamBoard;
const frame = { kind: 'image' as const, width: 1280, height: 800, clipped: false, incomplete: false, links: [] };
const project: JointProjectPreview = { fingerprint, commit, baseCommit, viewport: 'desktop',
  page: 'index.html', pages: ['index.html', 'menu.html'], base: { ...frame, image: 'data:image/png;base64,YQ==' },
  current: { ...frame, image: 'data:image/png;base64,Yg==', links: [{ page: 'menu.html', x: 10, y: 30, width: 80, height: 30 }] },
  changes: [{ path: 'index.html', cardId: id(5), change: 'modified', state: 'complete',
    lines: [{ kind: 'removed', text: 'Old', oldLine: 3, newLine: null },
      { kind: 'added', text: '<script>new</script>', oldLine: null, newLine: 3 }] }] };

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.startsWith(text));
const click = (node: HTMLElement | null | undefined) => act(async () => { expect(node).toBeTruthy(); node!.click(); });
const step = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

async function setup(onCard?: (cardId: string) => void) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamManagerCoordination: vi.fn(async () => ({ ...session, groups: [group] })),
    teamJointOverview: vi.fn<StudioAPI['teamJointOverview']>().mockResolvedValue(status),
    prepareTeamJointResult: vi.fn<StudioAPI['prepareTeamJointResult']>().mockResolvedValue(result),
    previewTeamJointProject: vi.fn<StudioAPI['previewTeamJointProject']>().mockImplementation(async input =>
      ({ ...project, page: input.page ?? project.page, viewport: input.viewport ?? 'desktop' })),
    publishTeamJointReport: vi.fn(), openTeamJointResult: vi.fn(),
    sendTeamJointNote: vi.fn<StudioAPI['sendTeamJointNote']>(),
    prepareTranscription: vi.fn(), transcribe: vi.fn(), cancelTranscription: vi.fn(async () => {}),
    onDeviceLocked: vi.fn(() => () => {}),
  };
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const polyfill = !proto.showModal;
  if (polyfill) {
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
  }
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    if (polyfill) { Reflect.deleteProperty(proto, 'showModal'); Reflect.deleteProperty(proto, 'close'); }
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const render = (value: CollaborativeTeamBoard = board, reader = session, members: object[] | null = null) => act(async () => {
    root.render(<StrictMode><TeamJointResults {...reader} board={value} members={members as never} onCard={onCard} /></StrictMode>);
  });
  await render();
  await click(find('.joint-trigger'));
  await click(find('.joint-build'));
  return { api, render };
}

const writeNote = (selector: 'textarea' | 'select', value: string) => act(async () => {
  const field = find('.joint-observation ' + selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(selector === 'select' ? 'change' : 'input', { bubbles: true }));
});

it('previews exactly one chosen card note and retries only by an explicit click with the same mutation', async () => {
  const { api } = await setup();
  const noteViewId = 'c'.repeat(64);
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, noteViewId });
  api.sendTeamJointNote.mockRejectedValueOnce(Error('private diagnostics')).mockResolvedValueOnce('sent');
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  await writeNote('textarea', '  Das Menü blieb leer.  ');
  expect(button('Nachricht prüfen')?.disabled).toBe(true);
  await writeNote('select', id(5));
  await click(button('Nachricht prüfen'));
  expect(find('.joint-observation strong')?.textContent).toContain('Katalog');
  await click(button('Bearbeiten'));
  await writeNote('select', id(6));
  await click(button('Nachricht prüfen'));
  expect(find('.joint-observation strong')?.textContent).toContain('Menü');
  expect(find('.joint-note-body')?.textContent).toBe('Beobachtung aus einer früheren Probe · ' + commit + '\nDas Menü blieb leer.');
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
  await click(button('An Kartenchat senden'));
  expect(api.sendTeamJointNote).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: id(6), runId: id(16),
    viewId: noteViewId, commit, fingerprint, language: 'de', text: 'Das Menü blieb leer.', confirmed: true, mutationId: expect.any(String) });
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Versand unbestätigt');
  expect(document.body.textContent).not.toContain('private diagnostics');
  expect(find('.joint-observation select')).toBeNull();
  await step();
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
  await click(button('Versand erneut versuchen'));
  expect(api.sendTeamJointNote.mock.calls[1]).toEqual(api.sendTeamJointNote.mock.calls[0]);
  expect(find('.joint-observation [role=status]')?.textContent).toContain('Im Kartenchat gesendet');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

async function pendingNote() {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'd'.repeat(64) });
  let finish!: (value: Awaited<ReturnType<StudioAPI['sendTeamJointNote']>>) => void;
  api.sendTeamJointNote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Vertraulicher Entwurf');
  await click(button('Nachricht prüfen'));
  const send = button('An Kartenchat senden')!;
  send.focus();
  await click(send);
  expect(document.activeElement).toBe(find('.joint-observation [role=status]'));
  return { api, finish };
}

it('drops the note and its recipient on changed access and starts blank after a verified reopen', async () => {
  const { api, finish } = await pendingNote();
  const ask = vi.fn(() => true);
  vi.stubGlobal('confirm', ask);
  await click(find('.joint-head button'));
  expect(find('.joint-note-body')).toBeTruthy();
  expect(ask).not.toHaveBeenCalled();
  await act(async () => finish('changed'));
  const alert = find('.joint-observation[role=alert]')!;
  expect(alert.textContent).toContain('Öffne den Prüfstand erneut');
  expect(document.activeElement).toBe(alert);
  expect(alert.textContent).not.toContain('Menü');
  expect(find('.joint-note-body')).toBeNull();
  expect(document.body.textContent).not.toContain('Vertraulicher Entwurf');
  await click(button('Zum Prüfbericht'));
  expect(find('.joint-observation[role=alert]')).toBeTruthy();
  await click(button('Projekt öffnen'));
  expect(find('.joint-observation[role=alert]')).toBeNull();
  expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('');
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
});

/** What a person can see in the window. Whatever waits out of sight does not count. */
const seen = (selector: string) => [...document.querySelectorAll('dialog ' + selector)].filter(node => !node.closest('[hidden]'));
const asking = () => seen('[role=status]').filter(line =>
  line.textContent === 'Gerade kommt keine Antwort. Branchloom fragt weiter nach. Angefangenes ist noch da.');
const silence = Error("Error invoking remote method 'studio:teamJointOverview': Error: Coordinator is unavailable.");
/** Opens the prepared copy, writes a note to one card and lets the team server fall silent. */
async function silentNote() {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'd'.repeat(64) });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Vertraulicher Entwurf');
  api.teamJointOverview.mockRejectedValue(silence);
  await step();
  expect(find('.joint-observation')?.closest('[hidden]')).toBeTruthy();
  return api;
}

it('drops a hidden note for good once the team server refuses access', async () => {
  const api = await silentNote();
  api.teamJointOverview.mockRejectedValue(Error('Coordinator request failed (HTTP 403).'));
  await step();
  expect(find('.joint-observation')).toBeNull();
  expect(asking()).toHaveLength(0);
  expect(seen('[role=alert]')[0]?.textContent).toContain('Projektberechtigung');
  api.teamJointOverview.mockResolvedValue(status);
  await step();
  expect(find('.joint-observation')).toBeNull();
  expect(document.body.textContent).not.toContain('Vertraulicher Entwurf');
});

it('drops a hidden note if the first answer shows another shared state', async () => {
  const api = await silentNote();
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: 'f'.repeat(64) });
  await step();
  expect(asking()).toHaveLength(0);
  expect(find('.joint-observation')).toBeNull();
  expect(find('.joint-build')?.closest('[hidden]')).toBeNull();
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('keeps the report in place if the capture of the project got no answer, and captures nothing by itself', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockRejectedValueOnce(silence);
  await click(button('Projekt öffnen'));
  expect(asking()).toHaveLength(1);
  expect((button('Projekt öffnen') as HTMLButtonElement).disabled).toBe(true);
  await step();
  expect(asking()).toHaveLength(0);
  expect(find('.joint-result')?.closest('[hidden]')).toBeNull();
  expect((button('Projekt öffnen') as HTMLButtonElement).disabled).toBe(false);
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  expect(api.prepareTeamJointResult).toHaveBeenCalledOnce();
});

it.each(['teamJointOverview', 'teamManagerCoordination'] as const)('takes a live presentation off the page while %s gets no answer', async read => {
  const { api } = await setup();
  const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
  Object.assign(api, { livePresentation: vi.fn(async () => ({ ...target, canShare: true, owner: true, presenting: false, stream: null })) });
  await click(button('Projekt öffnen'));
  expect(find('.live-project')).toBeTruthy();
  api[read].mockRejectedValue(silence);
  await step(); await step();
  expect(asking()).toHaveLength(1);
  expect(find('.live-project')).toBeNull();
  expect(find('.joint-project')).toBeTruthy();
  if (read === 'teamJointOverview') api.teamJointOverview.mockResolvedValue(status);
  else api.teamManagerCoordination.mockResolvedValue({ ...session, groups: [group] });
  await step(); await step();
  expect(find('.live-project')?.closest('[hidden]')).toBeNull();
  expect(find('.live-project')).toBeTruthy();
});

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])(
  'keeps the prepared copy and an unsent note out of sight until the team server answers again (%s)', async silence => {
    const { api } = await setup();
    api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'd'.repeat(64) });
    await click(button('Projekt öffnen'));
    await click(find('.joint-observation summary'));
    await writeNote('select', id(6));
    await writeNote('textarea', 'Im Menü fehlt der Weg zurück');
    const outage = Error("Error invoking remote method 'studio:teamJointOverview': Error: " + silence);
    api.teamJointOverview.mockRejectedValue(outage);
    api.teamManagerCoordination.mockRejectedValue(outage);
    await step(); await step();
    const field = () => find('.joint-observation textarea') as HTMLTextAreaElement | null;
    expect(field()?.closest('[hidden]')).toBeTruthy();
    expect(asking()).toHaveLength(1);
    expect(seen('[role=alert]')).toHaveLength(0);
    api.teamJointOverview.mockResolvedValue(status);
    api.teamManagerCoordination.mockResolvedValue({ ...session, groups: [group] });
    await step(); await step();
    expect(field()!.closest('[hidden]')).toBeNull();
    expect(asking()).toHaveLength(0);
    expect(field()!.value).toBe('Im Menü fehlt der Weg zurück');
    expect((find('.joint-observation select') as HTMLSelectElement).value).toBe(id(6));
    expect(api.prepareTeamJointResult).toHaveBeenCalledOnce();
    expect(api.sendTeamJointNote).not.toHaveBeenCalled();
  });

it('keeps an unsent note while only the list of members gets no answer and drops it with a changed role', async () => {
  const { api, render } = await setup();
  const reader = { id: session.memberId, displayName: 'Ada', role: 'developer', roleRevision: 4, canShareResult: true, canStartAgent: false };
  await render(board, session, [reader]);
  await click(find('.joint-build'));
  api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'd'.repeat(64) });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('textarea', 'Im Menü fehlt der Weg zurück');
  const text = () => (find('.joint-observation textarea') as HTMLTextAreaElement | null)?.value;
  await render(board, session, null);
  expect(text()).toBe('Im Menü fehlt der Weg zurück');
  await render(board, session, [reader]);
  expect(text()).toBe('Im Menü fehlt der Weg zurück');
  await render(board, session, [{ ...reader, roleRevision: 5 }]);
  expect(text()).toBeUndefined();
});

it('offers a rejected note for correction only in its original editor', async () => {
  const { finish } = await pendingNote();
  await act(async () => finish('unsafe'));
  const field = find('.joint-observation textarea') as HTMLTextAreaElement;
  expect(field.value).toBe('Vertraulicher Entwurf');
  expect(document.activeElement).toBe(field);
  expect((find('.joint-observation') as HTMLDetailsElement).open).toBe(true);
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Dateipfade');
  await writeNote('textarea', 'Geändert');
  expect(find('.joint-observation [role=alert]')).toBeNull();
});

it('keeps only a rejection notice after leaving the editor without taking focus from the report', async () => {
  const { finish } = await pendingNote();
  await click(button('Zum Prüfbericht'));
  const open = button('Projekt öffnen')!;
  expect(document.activeElement).toBe(open);
  await act(async () => finish('unsafe'));
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Dateipfade');
  expect(document.body.textContent).not.toContain('Vertraulicher Entwurf');
  expect(document.activeElement).toBe(open);
  const done = find('.joint-observation button')!;
  done.focus();
  await click(done);
  expect(document.activeElement).toBe(open);
});

it('keeps the rejection if a new page was requested but its image comes back later', async () => {
  const { api, finish } = await pendingNote();
  let load!: (value: JointProjectPreview) => void;
  api.previewTeamJointProject.mockImplementationOnce(() => new Promise(resolve => { load = resolve; }));
  const link = find('[aria-label="Seite menu.html öffnen"]')!;
  link.focus();
  await click(link);
  await act(async () => finish('unsafe'));
  await act(async () => load({ ...project, page: 'menu.html', noteViewId: 'd'.repeat(64) }));
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Dateipfade');
  expect(document.body.textContent).not.toContain('Vertraulicher Entwurf');
});

it('moves keyboard focus from pending to retry to done and back to the feedback control', async () => {
  const { api, finish } = await pendingNote();
  await act(async () => finish('uncertain'));
  const retry = button('Versand erneut versuchen')!;
  expect(document.activeElement).toBe(retry);
  api.sendTeamJointNote.mockResolvedValueOnce('sent');
  await click(retry);
  const done = find('.joint-observation button')!;
  expect(done.textContent).toBe('Fertig');
  expect(document.activeElement).toBe(done);
  await click(done);
  expect(document.activeElement).toBe(find('.joint-observation summary'));
});

it('keeps the original card and retry ID through comparison, page and report navigation while sending', async () => {
  const { api } = await setup();
  const noteViewId = 'e'.repeat(64);
  api.previewTeamJointProject.mockImplementation(async input => ({
    ...project, noteViewId, page: input.page ?? project.page, viewport: input.viewport ?? 'desktop',
  }));
  let finish!: (value: 'uncertain') => void;
  api.sendTeamJointNote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce('sent');
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Die Liste war leer.');
  await click(button('Nachricht prüfen'));
  await click(button('An Kartenchat senden'));
  await click(button('Git-Basis'));
  expect(find('.joint-observation [role=status]')?.textContent).toContain('Nachricht wird gesendet');
  await click(button('Prüfstand'));
  await click(find('[aria-label="Seite menu.html öffnen"]'));
  expect(api.previewTeamJointProject.mock.calls.at(-1)?.[0].page).toBe('menu.html');
  expect(find('.joint-observation select')).toBeNull();
  await click(button('Zum Prüfbericht'));
  await act(async () => finish('uncertain'));
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Versand unbestätigt');
  expect(find('.joint-observation strong')?.textContent).toContain('Menü');
  await click(button('Projekt öffnen'));
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
  await click(button('Versand erneut versuchen'));
  expect(api.sendTeamJointNote.mock.calls[1]).toEqual(api.sendTeamJointNote.mock.calls[0]);
  await click(button('Zum Prüfbericht'));
  expect(find('.joint-observation [role=status]')?.textContent).toContain('Im Kartenchat gesendet');
  await click(find('.joint-observation button'));
  expect(find('.joint-observation')).toBeNull();
});

it('does not attach a late delivery receipt or its retry to a replacement checkout', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, noteViewId: 'd'.repeat(64) });
  let finish!: (value: 'uncertain') => void;
  api.sendTeamJointNote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(5));
  await writeNote('textarea', 'Beobachtung zur früheren Fassung');
  await click(button('Nachricht prüfen'));
  await click(button('An Kartenchat senden'));
  const next = { fingerprint: 'f'.repeat(64), commit: 'e'.repeat(40) };
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: next.fingerprint });
  await step();
  api.prepareTeamJointResult.mockResolvedValueOnce({ ...result, ...next });
  await click(find('.joint-build'));
  await act(async () => finish('uncertain'));
  expect(document.body.textContent).not.toContain('Beobachtung zur früheren Fassung');
  expect(button('Versand erneut versuchen')).toBeUndefined();
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
});

it('retains the unsent note on cancelled close or navigation, then discards only after confirmation', async () => {
  const open = vi.fn(), ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  const { api } = await setup(open);
  api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'd'.repeat(64) });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(5));
  await writeNote('textarea', 'Die Liste war leer.');
  await click(button('Nachricht prüfen'));
  expect(button('An Kartenchat senden')).toBeTruthy();
  await act(async () => { find('dialog.joint-sheet')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await click(find('.joint-head button'));
  await click(find('.joint-link'));
  await click(button('Zum Prüfbericht'));
  await click(find('.joint-web-link'));
  await click(button('Git-Basis'));
  expect(ask).toHaveBeenCalledTimes(6);
  expect(open).not.toHaveBeenCalled();
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  expect(find('.joint-note-body')?.textContent).toContain('Die Liste war leer.');
  ask.mockReturnValueOnce(true);
  await click(button('Git-Basis'));
  expect(find('.joint-observation')).toBeNull();
  await click(button('Prüfstand'));
  expect(button('An Kartenchat senden')).toBeUndefined();
  expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('opens only on demand and binds local links, widths and the plain-text comparison to one owner receipt', async () => {
  const { api } = await setup();
  expect(api.previewTeamJointProject).not.toHaveBeenCalled();
  await click(button('Projekt öffnen'));
  const input = { ...scope, commit, fingerprint, viewport: 'desktop', confirmed: true };
  expect(api.previewTeamJointProject).toHaveBeenCalledExactlyOnceWith(input);
  expect(find('iframe,webview')).toBeNull();
  expect(find('.joint-web-page img')?.getAttribute('src')).toBe('data:image/png;base64,Yg==');
  expect(find('.joint-project')?.textContent).toContain('Dokumentiere deine Probe lokal im Prüfbericht');
  expect(find('.trial-feedback-start')).toBeNull();
  await click(button('Git-Basis'));
  expect(find('.joint-web-page img')?.getAttribute('src')).toBe('data:image/png;base64,YQ==');
  await click(button('Änderungen'));
  expect(find('[data-kind=removed] code')?.textContent).toBe('Old');
  expect(find('[data-kind=added] code')?.textContent).toBe('<script>new</script>');
  expect(find('.joint-project script')).toBeNull();
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  await click(button('Prüfstand'));
  await click(find('[aria-label="Seite menu.html öffnen"]'));
  expect(api.previewTeamJointProject).toHaveBeenLastCalledWith({ ...input, page: 'menu.html' });
  await click(find('[aria-label="Mobil · 390 px"]'));
  expect(api.previewTeamJointProject).toHaveBeenLastCalledWith({ ...input, page: 'menu.html', viewport: 'mobile' });
  await click(button('Zum Prüfbericht'));
  expect(document.activeElement).toBe(button('Projekt öffnen'));
  expect(find('.joint-web-page')).toBeNull();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

const inspected = { ...frame, image: 'data:image/png;base64,Yg==',
  links: [{ page: 'menu.html', x: 10, y: 30, width: 80, height: 30 }],
  linkCheck: { present: ['menu.html'], missing: ['retired.html', 'other.html'], limited: false } };
const previous = { ...frame, image: 'data:image/png;base64,YQ==',
  linkCheck: { present: ['retired.html'], missing: ['menu.html'], limited: false } };

it('shows only this page and revision below the image, comparing just the same linked targets on both sides', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, pages: [...project.pages, 'retired.html', 'other.html'],
    current: inspected, base: previous });
  await click(button('Projekt öffnen'));
  const details = find('.joint-web-scroll + details.joint-page-links');
  expect(details?.hasAttribute('open')).toBe(false);
  expect(find('.joint-page-links summary')?.textContent).toContain('Prüfstand');
  expect(find('.joint-page-links summary')?.textContent).toContain('1 vorhanden · 2 Ziele fehlen');
  await click(find('.joint-page-links summary'));
  expect(details?.hasAttribute('open')).toBe(true);
  expect(details?.querySelector('button, a')).toBeNull();
  expect(details?.textContent).toContain('Zielseiten wurden nicht geöffnet');
  const rows = () => [...document.querySelectorAll('.joint-page-links li')].map(li =>
    [li.querySelector('bdi')?.textContent, li.querySelector('span')?.textContent]);
  // The selector includes other.html, but no visible link to that page was verified in the base.
  expect(rows()).toEqual([['retired.html', 'Fehlt · In der Git-Basis vorhanden'], ['other.html', 'Fehlt'],
    ['menu.html', 'Vorhanden']]);
  expect(document.querySelectorAll('.joint-web-link')).toHaveLength(1);
  await click(button('Git-Basis'));
  expect(find('.joint-page-links')?.hasAttribute('open')).toBe(false);
  expect(find('.joint-page-links summary')?.textContent).toContain('Git-Basis');
  expect(find('.joint-page-links summary')?.textContent).toContain('1 vorhanden · 1 Ziel fehlt');
  expect(rows()).toEqual([['menu.html', 'Fehlt · Im Prüfstand vorhanden'], ['retired.html', 'Vorhanden']]);
  await click(button('Änderungen'));
  expect(find('.joint-page-links')).toBeNull();
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

it('withholds partial evidence and avoids comparisons across limited, blocked or mismatched captures', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project,
    current: { ...inspected, incomplete: true }, base: { ...previous, clipped: true } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-web-surface')?.textContent).toContain('unvollständig');
  expect(find('.joint-page-links')).toBeNull();
  await click(button('Git-Basis'));
  expect(find('.joint-web-surface')?.textContent).toContain('Ausschnitt');
  expect(find('.joint-page-links')).toBeNull();
  await click(button('Zum Prüfbericht'));
  for (const base of [{ ...previous, linkCheck: { ...previous.linkCheck, limited: true } },
    { ...previous, width: 390 }, { ...previous, incomplete: true }, { kind: 'script-shell' as const }]) {
    api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: inspected, base });
    await click(button('Projekt öffnen'));
    expect(find('.joint-page-links li span')?.textContent).toBe('Fehlt');
    await click(button('Zum Prüfbericht'));
  }
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project,
    current: { ...inspected, linkCheck: { ...inspected.linkCheck, limited: true } },
    base: { ...previous, linkCheck: { present: [], missing: [], limited: false } } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-page-links summary')?.textContent).toContain('Auswahl');
  expect(find('.joint-page-links p')?.textContent).toContain('ersten 64');
  await click(button('Git-Basis'));
  expect(find('.joint-web-surface')?.textContent).toContain('Keine sichtbaren lokalen HTML-Verweise erkannt');
});

it('forgets a late image after live withdrawal and drops the open page on a pause', async () => {
  const { api, render } = await setup();
  await click(button('Projekt öffnen'));
  await render({ ...board, projectPauseState: 'paused' });
  expect(find('.joint-project')).toBeNull();
  expect(button('Projekt öffnen')?.disabled).toBe(true);
  await render();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: inspected });
  await click(button('Projekt öffnen'));
  expect(find('.joint-page-links')).toBeTruthy();
  let release!: (value: JointProjectPreview) => void;
  api.previewTeamJointProject.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await click(find('.joint-web-link'));
  expect(find('.joint-web-surface')?.getAttribute('aria-busy')).toBe('true');
  expect(find('.joint-page-links')).toBeNull();
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: null,
    parts: parts.map(p => ({ ...p, generation: 2, digest: null, sharedAt: null })) });
  await step();
  expect(find('.joint-project')).toBeNull();
  await act(async () => release({ ...project, current: inspected, page: 'menu.html' }));
  expect(document.body.textContent).not.toContain('retired.html');
  expect(find('dialog img, .joint-files, .joint-project, .joint-open')).toBeNull();
  expect(document.body.textContent).not.toContain('changed file');
});

it('rejects another receipt, unsupported image sources and untrusted error details', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: { ...frame, image: 'https://other.invalid/private.png' } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-project img')).toBeNull();
  expect(find('[role=alert]')?.textContent).toContain('fehlgeschlagen');
  await click(button('Zum Prüfbericht'));
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, commit: 'e'.repeat(40) });
  await click(button('Projekt öffnen'));
  expect(find('.joint-project,.joint-result')).toBeNull();
  expect(find('[role=alert]')?.textContent).toContain('geändert');
  await click(button('Neu laden'));
  await click(find('.joint-build'));
  api.previewTeamJointProject.mockRejectedValueOnce(Error('private diagnostics'));
  await click(button('Projekt öffnen'));
  expect(document.body.textContent).not.toContain('private diagnostics');
  expect(find('.joint-project,.joint-result')).toBeNull();
});

const diffPreview: JointProjectPreview = {
  ...project, page: null, pages: [], current: { kind: 'missing' }, base: { kind: 'missing' },
  changes: [
    { ...project.changes[0]!, path: 'Stock.json', noteViewId: 'd'.repeat(64) },
    { path: 'Shared/Stock.luau', cardId: id(6), change: 'added', state: 'complete', noteViewId: 'e'.repeat(64),
      lines: [{ kind: 'added', text: 'return 7', oldLine: null, newLine: 1 }] },
  ],
};

const noteLink = () => find('.joint-observation button[aria-label^="Karte öffnen"]');

async function sendComparison(onCard: (cardId: string) => void, outcome: 'sent' | 'uncertain') {
  const view = await setup(onCard);
  view.api.previewTeamJointProject.mockResolvedValue(diffPreview);
  view.api.sendTeamJointNote.mockResolvedValueOnce(outcome);
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Der Anfangswert fehlt.');
  await click(button('Nachricht prüfen'));
  expect(noteLink()).toBeNull();
  await click(button('An Kartenchat senden'));
  return view;
}

it.each(['sent', 'uncertain'] as const)('opens only the recipient of a %s comparison note', async outcome => {
  const open = vi.fn();
  const { api } = await sendComparison(open, outcome);
  if (outcome === 'uncertain') {
    expect(find('.joint-observation [role=alert]')?.textContent).toContain('Prüfe vor dem erneuten Senden den Kartenchat');
    await click(button('Zum Prüfbericht'));
  }
  expect(open).not.toHaveBeenCalled();
  const target = noteLink();
  expect(target?.getAttribute('aria-label')).toContain('#000006 · Menü');
  await click(target);
  expect(open).toHaveBeenCalledExactlyOnceWith(id(6));
  expect(find('dialog.joint-sheet')).toBeNull();
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
});

it.each(['rights', 'member', 'card'])('drops the note link on a %s change', async change => {
  const open = vi.fn();
  const { render, api } = await sendComparison(open, 'uncertain');
  expect(noteLink()).toBeTruthy();
  if (change === 'rights') {
    api.teamJointOverview.mockResolvedValue({ ...status, owner: false });
    await step();
  } else if (change === 'member') await render(board, { ...session, memberId: id(99) });
  else await render({ ...board, cards: board.cards.filter(card => card.id !== id(6)) });
  expect(noteLink()).toBeNull();
  expect(find('.joint-note-body')).toBeNull();
  expect(open).not.toHaveBeenCalled();
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
});

function microphone() {
  const discard = vi.fn();
  const open = vi.spyOn(voice, 'openMicrophone').mockResolvedValue({
    microphone: 'Synthetic', startedAt: 0, live: false, finish: async () => Uint8Array.of(1), soFar: async () => null, discard,
  });
  const recognize = vi.spyOn(voice, 'recognize');
  onTestFinished(() => { open.mockRestore(); recognize.mockRestore(); });
  return { open, discard, recognize };
}

it('names only the verified contributor and sends the reviewed transcript as plain text to that card', async () => {
  const { open, recognize } = microphone();
  recognize.mockResolvedValue('Der Preis fehlt.');
  const { api, render } = await setup(vi.fn());
  const run = { runId: id(16), actorId: id(26), actorName: 'Alex', cardId: id(6),
    state: 'succeeded' as const, updatedAt: stamp, exitCode: 0 };
  const duplicate = { ...board.cards[1]!, id: '00000601-0000-4000-8000-000000000001' };
  const cards = [...board.cards, duplicate].map(card => ({ ...card, title: 'Menü' }));
  await render({ ...board, cards, recentMemberRuns: [
    { ...run, actorId: id(27), actorName: 'Wrong person' },
    { ...run, cardId: id(5), actorName: 'Wrong card' },
    { ...run, state: 'failed', exitCode: 1, actorName: 'Failed' },
    { ...run, runId: id(17), actorName: 'Wrong run' }, run,
  ] });
  api.previewTeamJointProject.mockResolvedValueOnce(diffPreview);
  api.sendTeamJointNote.mockResolvedValueOnce('sent');
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  const label = '#00000600 · Menü · Beitrag von Alex';
  const select = find('.joint-observation select') as HTMLSelectElement;
  expect([...select.options].slice(1).map(o => o.textContent)).toEqual(['#000005 · Menü', label]);
  expect(button('Diktieren')?.disabled).toBe(true);
  await writeNote('select', id(6));
  await writeNote('textarea', 'Im Menü');
  // A name can fall out of the activity list. It does not own the draft.
  await render({ ...board, cards });
  expect(select.selectedOptions[0]?.textContent).toBe('#00000600 · Menü');
  await render({ ...board, cards, recentMemberRuns: [run] });
  expect(open).not.toHaveBeenCalled();
  await click(button('Diktieren'));
  expect(select.disabled).toBe(true);
  expect(button('Nachricht prüfen')?.disabled).toBe(true);
  await click(button('Aufnahme beenden'));
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('Im Menü\nDer Preis fehlt.');
  await click(button('Nachricht prüfen'));
  expect(find('.joint-observation strong')?.textContent).toBe(label);
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
  await click(button('An Kartenchat senden'));
  expect(api.sendTeamJointNote).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: id(6), runId: id(16),
    viewId: 'e'.repeat(64), commit, fingerprint, language: 'de', text: 'Dateivergleich\nIm Menü\nDer Preis fehlt.',
    mutationId: expect.any(String), confirmed: true });
  expect(noteLink()?.getAttribute('aria-label')).toContain(label);
  await render({ ...board, cards });
  expect(find('.joint-observation strong')?.textContent).toBe('#00000600 · Menü');
});

it('discards the microphone on cancellation and ignores a late transcript after loss of access', async () => {
  const { discard, recognize } = microphone();
  let arrived!: (words: string) => void;
  recognize.mockImplementation(() => new Promise(resolve => { arrived = resolve; }));
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, noteViewId: 'c'.repeat(64) });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(5));
  await click(button('Diktieren'));
  await click(button('Aufnahme verwerfen'));
  expect(discard).toHaveBeenCalledOnce();
  expect(recognize).not.toHaveBeenCalled();
  await click(button('Diktieren'));
  await click(button('Aufnahme beenden'));
  api.teamJointOverview.mockResolvedValue({ ...status, owner: false });
  await step();
  expect(api.cancelTranscription).toHaveBeenCalledOnce();
  await act(async () => arrived('Private words'));
  expect(find('.joint-observation')).toBeNull();
  expect(document.body.textContent).not.toContain('Private words');
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it.each(['teamJointOverview', 'teamManagerCoordination'] as const)('ends the dictation but keeps the text while %s gets no answer', async read => {
  const { discard, recognize } = microphone();
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, noteViewId: 'c'.repeat(64) });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Alter Hinweis');
  await click(button('Diktieren'));
  api[read].mockRejectedValue(silence);
  await step(); await step();
  expect(asking()).toHaveLength(1);
  expect(discard).toHaveBeenCalledOnce();
  expect(recognize).not.toHaveBeenCalled();
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('Alter Hinweis');
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it.each(['revision', 'legacy', 'view'] as const)('ends the dictation when its %s context is lost', async change => {
  const { open, discard, recognize } = microphone();
  const { api, render } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, noteViewId: 'c'.repeat(64), changes: diffPreview.changes });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Alter Hinweis');
  await click(button('Diktieren'));
  expect(open).toHaveBeenCalledOnce();
  if (change === 'revision') {
    await render({ ...board, cards: board.cards.map(card => card.id === id(6) ? { ...card, revision: 2 } : card) });
    expect(find('.joint-observation option[value="' + id(6) + '"]')).toBeNull();
  } else if (change === 'legacy') {
    api.teamJointOverview.mockResolvedValue({ ...status, noteVersion: undefined });
    await step();
    expect(find('.joint-observation')).toBeNull();
  } else {
    vi.stubGlobal('confirm', () => true);
    await click(button('Änderungen'));
  }
  expect(discard).toHaveBeenCalledOnce();
  expect(recognize).not.toHaveBeenCalled();
  if (change !== 'legacy') {
    expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('');
    expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  }
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('withdraws the retry when a card revision changes and keeps the remaining comparison local', async () => {
  const { render, api } = await sendComparison(vi.fn(), 'uncertain');
  expect(button('Versand erneut versuchen')).toBeTruthy();
  await render({ ...board, cards: board.cards.map(card => card.id === id(6) ? { ...card, revision: 2 } : card) });
  expect(noteLink()).toBeNull();
  expect(button('Versand erneut versuchen')).toBeUndefined();
  expect(find('.joint-note-body')).toBeNull();
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

it('never silently shortens a long transcript to make it fit the comparison note', async () => {
  const { recognize } = microphone();
  const text = 'A'.repeat(1200);
  recognize.mockResolvedValue(text);
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce(diffPreview);
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await click(button('Diktieren'));
  await click(button('Aufnahme beenden'));
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe(text);
  expect(find('.joint-observation [role=alert]')?.textContent).toContain('Kürze die Nachricht');
  expect(button('Nachricht prüfen')?.disabled).toBe(true);
  await writeNote('textarea', 'Kurz');
  expect(button('Nachricht prüfen')?.disabled).toBe(false);
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('uses the exact recipient label in both file lists even when card titles and short numbers collide', async () => {
  const { api, render } = await setup();
  const other = { ...board.cards[0]!, id: '00000510-0000-4000-8000-000000000001' };
  await render({ ...board, cards: [other, ...board.cards] });
  const label = '#0000050 · Katalog';
  expect(find('.joint-result .joint-files summary bdi')?.textContent).toBe(label);
  api.previewTeamJointProject.mockResolvedValueOnce({ ...diffPreview, changes: [
    diffPreview.changes[0]!, { ...diffPreview.changes[1]!, cardId: other.id },
  ] });
  await click(button('Projekt öffnen'));
  expect(find('.joint-diff summary bdi')?.textContent).toBe(label);
  expect(find('.joint-observation option[value="' + id(5) + '"]')?.textContent).toBe(label);
  expect(find('.joint-diff details:last-child summary')?.textContent).not.toContain('Katalog');
  expect(find('.joint-observation option[value="' + other.id + '"]')).toBeNull();
});

it('separates the draft for the web image from the file comparison in a mixed project', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValue({ ...project, noteViewId: 'c'.repeat(64), changes: diffPreview.changes });
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(5));
  await writeNote('textarea', 'Webentwurf');
  vi.stubGlobal('confirm', () => true);
  await click(button('Änderungen'));
  expect(find('.joint-observation summary')?.textContent).toBe('Hinweis zum Dateivergleich');
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('');
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Die Anzahl fehlt.');
  await click(button('Nachricht prüfen'));
  expect(find('.joint-note-body')?.textContent).toContain('Dateivergleich\nDie Anzahl fehlt.');
  expect(find('.joint-note-body')?.textContent).not.toContain('Webentwurf');
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('limits feedback to visible contributing cards and preserves the exact confirmed text on retry', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValue(diffPreview);
  api.sendTeamJointNote.mockRejectedValueOnce(Error('lost receipt')).mockResolvedValueOnce('sent');
  await click(button('Projekt öffnen'));
  expect(find('.live-project,.joint-web-page')).toBeNull();
  expect(find('.joint-observation summary')?.textContent).toBe('Hinweis zum Dateivergleich');
  const filter = find('.joint-web-bar input[type=checkbox]');
  await click(find('.joint-observation summary'));
  await writeNote('select', id(5));
  await writeNote('textarea', 'Alter Hinweis');
  await click(button('Nachricht prüfen'));
  expect(find('.joint-note-body')?.textContent).toContain('\nDateivergleich\nAlter Hinweis');
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  await click(filter);
  expect(find('.joint-note-body')?.textContent).toContain('Alter Hinweis');
  ask.mockReturnValueOnce(true);
  await click(filter);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(button('An Kartenchat senden')).toBeUndefined();
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).value).toBe('');
  expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  expect(find('.joint-observation select')?.textContent).not.toContain('Katalog');
  expect(find('.joint-observation select')?.textContent).toContain('Menü');
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', '  Der Anfangswert fehlt.  ');
  const prefix = 'Dateivergleich · Nur Skripte\n';
  expect((find('.joint-observation textarea') as HTMLTextAreaElement).maxLength).toBe(1200 - prefix.length);
  await click(button('Nachricht prüfen'));
  const text = prefix + 'Der Anfangswert fehlt.';
  const body = 'Beobachtung aus einer früheren Probe · ' + commit + '\n' + text;
  expect(find('.joint-note-body')?.textContent).toBe(body);
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
  await click(button('An Kartenchat senden'));
  expect(api.sendTeamJointNote).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: id(6), runId: id(16),
    viewId: 'e'.repeat(64), commit, fingerprint, language: 'de', text, mutationId: expect.any(String), confirmed: true });
  await click(filter);
  expect(find('.joint-note-body')?.textContent).toBe(body);
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
  await click(button('Versand erneut versuchen'));
  expect(api.sendTeamJointNote.mock.calls[1]).toEqual(api.sendTeamJointNote.mock.calls[0]);
  expect(find('.joint-observation [role=status]')?.textContent).toContain('Im Kartenchat gesendet');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it('does not borrow a note proof from a hidden file, an unavailable comparison or the web view', async () => {
  const { api } = await setup();
  const file = diffPreview.changes[1]!;
  api.previewTeamJointProject.mockResolvedValueOnce({ ...diffPreview, noteViewId: 'f'.repeat(64), changes: [
    diffPreview.changes[0]!, { ...file, state: 'truncated' }, { ...file, path: 'old.lua', state: 'legacy' },
    { ...file, path: 'binary.lua', state: 'unavailable' }, { ...file, path: 'empty.lua', lines: [] },
    { ...file, path: 'unsigned.lua', noteViewId: undefined },
  ] });
  await click(button('Projekt öffnen'));
  expect(find('.joint-observation select')?.textContent).toContain('Katalog');
  expect(find('.joint-observation select')?.textContent).not.toContain('Menü');
  await click(find('.joint-web-bar input[type=checkbox]'));
  expect(find('.joint-observation')).toBeNull();
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
});

it('forgets a rejected comparison draft and enables a fresh note only after reopening the verified copy', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValue(diffPreview);
  api.sendTeamJointNote.mockResolvedValueOnce('changed');
  await click(button('Projekt öffnen'));
  await click(find('.joint-observation summary'));
  await writeNote('select', id(6));
  await writeNote('textarea', 'Alter Hinweis');
  await click(button('Nachricht prüfen'));
  await click(button('An Kartenchat senden'));
  expect(find('.joint-observation[role=alert]')?.textContent).toContain('Öffne den Prüfstand erneut');
  expect(document.body.textContent).not.toContain('Alter Hinweis');
  await click(find('.joint-web-bar input[type=checkbox]'));
  expect(find('.joint-observation select')).toBeNull();
  await click(button('Zum Prüfbericht'));
  await click(button('Projekt öffnen'));
  expect((find('.joint-observation select') as HTMLSelectElement).value).toBe('');
  expect(api.sendTeamJointNote).toHaveBeenCalledOnce();
});

it('filters only the verified Lua and Luau changes without opening a folder or requesting another copy', async () => {
  const { api } = await setup();
  const file = project.changes[0]!;
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, page: null, pages: [],
    current: { kind: 'missing' }, base: { kind: 'missing' }, changes: [
      { ...file, path: 'Stock.lua.bak' },
      { ...file, path: 'Shared/Stock.LuAu', state: 'truncated' },
      { ...file, path: 'old/Price.lua', change: 'deleted', cardId: id(6), lines: [file.lines[0]!] },
      { ...file, path: 'folder.luau/notes.txt' },
    ] });
  await click(button('Projekt öffnen'));
  const paths = () => [...document.querySelectorAll('.joint-diff summary span')].map(node => node.textContent);
  const all = ['Stock.lua.bak', 'Shared/Stock.LuAu', 'old/Price.lua', 'folder.luau/notes.txt'];
  const filter = document.querySelector<HTMLInputElement>('.joint-web-bar input[type=checkbox]')!;
  expect(filter.labels?.[0]?.textContent).toContain('Nur Skripte (2)');
  expect(find('.joint-web-hint')?.textContent).toContain('keine Skripte aus');
  expect(filter.checked).toBe(false);
  expect(paths()).toEqual(all);
  filter.focus();
  await click(filter);
  expect(document.activeElement).toBe(filter);
  expect(filter.checked).toBe(true);
  expect(paths()).toEqual(['Shared/Stock.LuAu', 'old/Price.lua']);
  expect(find('.joint-diff')?.textContent).toContain('Gekürzte Ansicht');
  expect(find('.joint-diff')?.textContent).toContain('Gelöscht · #000006');
  expect(find('.joint-diff script')).toBeNull();
  await click(filter);
  expect(paths()).toEqual(all);
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.sendTeamJointNote).not.toHaveBeenCalled();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

it('shows all changes without a redundant filter for a script-only copy', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, page: null, pages: [],
    current: { kind: 'missing' }, base: { kind: 'missing' },
    changes: ['Shop.lua', 'Shared/Stock.luau'].map(path => ({ ...project.changes[0]!, path })) });
  await click(button('Projekt öffnen'));
  expect(find('.joint-web-bar input[type=checkbox]')).toBeNull();
  expect(find('.joint-web-hint')?.textContent).toContain('keine Skripte aus');
  expect(document.querySelectorAll('.joint-diff details')).toHaveLength(2);
  expect(find('.joint-diff script')).toBeNull();
});

it('opens the actual file comparison when static HTML is unavailable and identifies partial evidence', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, page: null, pages: [],
    current: { kind: 'missing' }, base: { kind: 'legacy' },
    changes: [{ ...project.changes[0]!, state: 'truncated' }] });
  await click(button('Projekt öffnen'));
  expect(button('Prüfstand')?.disabled).toBe(true);
  expect(find('.joint-web-bar input[type=checkbox]')).toBeNull();
  expect(find('.joint-web-hint')?.textContent).toContain('statische HTML-Datei');
  expect(find('.joint-diff')?.textContent).toContain('Gekürzte Ansicht');
  expect(find('.joint-diff-text')).toBeTruthy();
  expect(find('.joint-web-page')).toBeNull();
});
