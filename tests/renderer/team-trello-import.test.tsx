// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import type { TrelloImportCard, TrelloImportPreview } from '../../src/shared/types';

const scope = { projectId: 'project', workspaceId: 'team', expectedMemberId: 'person' };
const rights = { id: scope.projectId, name: 'Harbour', canManageTask: true, canEditDraft: true,
  canAcceptPlan: true, canProposePlan: true, canStartAgent: true, archived: false };
const member = { id: scope.expectedMemberId, role: 'owner', workspaceId: scope.workspaceId, revokedAt: null };
const description = 'An example with multiple lines.\n' + 'Include details. '.repeat(11) + 'Last line.';
const example = (i: number, patch: Partial<TrelloImportCard> = {}): TrelloImportCard => ({
  sourceId: 's-' + i, title: 'Source ' + i, description: i === 0 ? description : 'Content ' + i,
  eligible: true, reason: null, archived: false, importedCardId: null, importedIdeaId: null,
  labels: [], labelNote: null, listName: 'Inbox', listId: null, ...patch,
});
const cards = [
  ...Array.from({ length: 41 }, (_, i) => example(i)),
  example(41, { archived: true }), example(42, { importedIdeaId: 'known' }),
  example(43, { eligible: false, reason: 'Sensitive content', title: '…', description: '' }),
  example(44, { listName: 'Later' }),
];
const preview: TrelloImportPreview = { fingerprint: 'reviewed', total: cards.length, boardName: 'Demo Trello',
  duplicates: 1, eligible: 43, cards };
const json = JSON.stringify({ cards: cards.map(c => ({ name: c.title, desc: c.description, id: c.sourceId })), lists: [] });
const teamWorkspace = vi.fn();
const inspect = vi.fn();
const accept = vi.fn();
const plan = vi.fn();
const status = vi.fn();
const boards = vi.fn();
const login = vi.fn();
const cancel = vi.fn();
const available = vi.fn();
const account = { connected: true, memberName: 'Demo Trello User' };
const boardList = [{ id: 'a'.repeat(24), name: 'Board A' }, { id: 'b'.repeat(24), name: 'Board B' }];
const selectBoard = async (id: string) => act(async () => {
  const field = get<HTMLSelectElement>('.tt-intro select');
  field.value = id;
  field.dispatchEvent(new Event('change', { bubbles: true }));
});
let root: Root;

function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);
  if (!node) throw Error('Missing ' + selector);
  return node;
}
const click = (selector: string) => act(async () => get(selector).click());
const primary = '.tt-dialog footer .primary-button';
const picker = '.tt-dialog input[type=file]';
const checked = () => document.querySelectorAll('.tt-dialog .pp-row input:checked').length;
/** Drops the open cards that are chosen from the start and takes only the first one. */
const onlyFirst = async () => { await click('.tt-dialog .pp-actions button'); await click('.tt-dialog .pp-row input'); };
async function choose(file = new File([json], 'export.json', { type: 'application/json' })) {
  const before = inspect.mock.calls.length;
  await act(async () => {
    const field = get<HTMLInputElement>(picker);
    Object.defineProperty(field, 'files', { configurable: true, value: [file] });
    field.dispatchEvent(new Event('change', { bubbles: true }));
    if (file.size <= 8 * 1024 * 1024) await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(before + 1));
  });
}
async function render(role = 'owner', project = rights) {
  teamWorkspace.mockResolvedValue({ member: { ...member, role }, workspaceName: 'Demo', projects: [project] });
  await act(async () => root.render(<SharedIdeasView {...scope} />));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamWorkspace, agents: async () => [], previewTeamTrelloIdeas: inspect,
    acceptTeamTrelloIdeas: accept, projectPlanning: plan, trelloConnectionStatus: status, trelloBoards: boards,
    trelloSignInAvailable: available, signInWithTrello: login, cancelTrelloSignIn: cancel });
  status.mockResolvedValue(account);
  available.mockResolvedValue(true);
  login.mockResolvedValue(account);
  boards.mockResolvedValue(boardList);
  cancel.mockResolvedValue(undefined);
  inspect.mockResolvedValue(preview);
  accept.mockResolvedValue({ created: 41, skipped: 0 });
  root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('opens the saved account, previews the chosen board and shares only after confirmation', async () => {
  await render();
  expect(document.querySelectorAll('.team-trello-trigger')).toHaveLength(1);
  expect(get('.team-trello-trigger').textContent).toBe('Importieren');
  expect(get('.team-trello-trigger').title).toBe('Trello importieren');
  await click('.team-trello-trigger');
  expect(login).not.toHaveBeenCalled();
  expect(boards).toHaveBeenCalledOnce();
  expect(get('.tt-intro').textContent).toContain(account.memberName);
  const boardId = boardList[1].id;
  await selectBoard(boardId);
  expect(inspect).not.toHaveBeenCalled();
  await click(primary);
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ ...scope, boardId });
  // Every open card is chosen from the start, like in the import into an own project.
  expect(get(primary).textContent).toBe('Auswahl prüfen (42)');
  await onlyFirst();
  await click(primary);
  expect(accept).not.toHaveBeenCalled();
  expect(get('.tt-dialog .pp-title p').textContent).toBe(description);
  await click(primary);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ ...scope, boardId, fingerprint: preview.fingerprint,
    confirmed: true, sourceIds: ['s-0'] });
  expect(get('.tt-result .pp-open')).toBeTruthy();
  expect(plan).not.toHaveBeenCalled();
});

it('shows selections hidden by a new list filter and lets the user keep just those matches', async () => {
  await render();
  await click('.team-trello-trigger');
  await click(primary);
  await act(async () => {
    const list = get<HTMLSelectElement>('.tt-dialog .pp-tools select');
    list.value = 'Later'; list.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(get('.tt-dialog .pp-actions [role="status"]').textContent).toContain('41');
  await click('.tt-dialog .pp-actions button:last-child');
  await click(primary);
  expect(get('.tt-dialog .pp-summary').textContent).toContain('Later');
  expect(get('.tt-dialog .pp-summary').textContent).not.toContain('Inbox');
  expect(accept).not.toHaveBeenCalled();
  await click(primary);
  expect(accept).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceIds: ['s-44'] }));
});

it('disconnects the shared device login only on explicit confirmation and keeps the file picker available', async () => {
  const disconnectTrello = vi.fn().mockResolvedValue(undefined);
  Object.assign(window.studio, { disconnectTrello });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await render();
    await click('.team-trello-trigger');
    await click('.tt-account .text-button');
    expect(disconnectTrello).not.toHaveBeenCalled();
    await click('.tt-account .text-button');
    expect(disconnectTrello).toHaveBeenCalledOnce();
    expect(document.querySelector('.tt-account')).toBeNull();
    expect(get(primary).textContent).toContain('Mit Trello anmelden');
    expect(get<HTMLInputElement>(picker).disabled).toBe(false);
    expect(login).not.toHaveBeenCalled();
  } finally { confirm.mockRestore(); }
});

it('cancels the browser login, ignores a late result and lets an admin try again', async () => {
  status.mockResolvedValue({ connected: false, memberName: null });
  const first = Promise.withResolvers<typeof account>();
  login.mockReturnValueOnce(first.promise);
  await render('admin');
  await click('.team-trello-trigger');
  expect(get(primary).textContent).toContain('Mit Trello anmelden');
  await click(primary);
  expect(get('.tt-intro [role=status]').textContent).toContain('Browser');
  await click('.tt-dialog footer .secondary-button');
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => first.resolve(account));
  expect(boards).not.toHaveBeenCalled();
  await click(primary);
  expect(get<HTMLSelectElement>('.tt-intro select').options).toHaveLength(2);
  expect(inspect).not.toHaveBeenCalled();
});

it('closes an outstanding browser login with the dialog and offers JSON without a browser key', async () => {
  status.mockResolvedValue({ connected: false, memberName: null });
  login.mockReturnValueOnce(new Promise(() => {}));
  await render();
  await click('.team-trello-trigger');
  await click(primary);
  await click('.tt-dialog header button');
  expect(cancel).toHaveBeenCalledOnce();
  available.mockResolvedValue(false);
  await click('.team-trello-trigger');
  // Without a sign-in the file is the way in, so it is the main button.
  expect(get(primary)).toBe(get('.tt-dialog .tt-file'));
  expect(get<HTMLButtonElement>('.tt-dialog .tt-file').disabled).toBe(false);
  // The missing sign-in belongs to this copy of the app. Nobody should look for a fault in the team or in Trello.
  const reason = get('.tt-intro').textContent!;
  expect(reason).toContain('ohne die Anmeldung bei Trello gebaut');
  expect(reason).toContain('Am Team liegt das nicht');
  expect(reason).toContain('Drucken, Exportieren und Teilen');
  await choose();
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ ...scope, json });
});

it('recovers from expired and unavailable board lists without rendering raw errors', async () => {
  boards.mockRejectedValueOnce(new Error('Trello-Zugriff abgelaufen. private data'))
    .mockRejectedValueOnce(new Error('private data'));
  await render();
  await click('.team-trello-trigger');
  expect(get('.tt-dialog [role=alert]').textContent).toContain('erneut an');
  await click(primary);
  expect(login).toHaveBeenCalledOnce();
  expect(get('.tt-dialog [role=alert]').textContent).not.toContain('private data');
  await click(primary);
  expect(get<HTMLSelectElement>('.tt-intro select').options).toHaveLength(2);
  expect(accept).not.toHaveBeenCalled();
});

it('discards the previous selection when switching boards, retrying a failed preview or using a file', async () => {
  await render();
  await click('.team-trello-trigger');
  await click(primary);
  await onlyFirst();
  await click('.tt-dialog footer .text-button');
  await selectBoard(boardList[1].id);
  inspect.mockRejectedValueOnce(new Error('private data'));
  await click(primary);
  expect(get('.tt-dialog [role=alert]').textContent).not.toContain('private data');
  await click(primary);
  expect(inspect).toHaveBeenLastCalledWith({ ...scope, boardId: boardList[1].id });
  expect(get(primary).textContent).toContain('(42)');
  await onlyFirst();
  await click('.tt-dialog footer .text-button');
  await choose();
  expect(inspect).toHaveBeenLastCalledWith({ ...scope, json });
  expect(get(primary).textContent).toContain('(42)');
  expect(accept).not.toHaveBeenCalled();
});

it('asks for another review after a changed board and starts over after an expired connection', async () => {
  accept.mockRejectedValueOnce(new Error('Review the Trello selection again.'))
    .mockRejectedValueOnce(new Error('Trello-Zugriff abgelaufen'));
  await render();
  await click('.team-trello-trigger');
  await selectBoard(boardList[1].id);
  await click(primary);
  await onlyFirst();
  await click(primary);
  await click(primary);
  expect(get('.tt-dialog [role=alert]').textContent).toContain('nicht mehr aktuell');
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  await click('.tt-dialog .pp-message button');
  expect(inspect).toHaveBeenLastCalledWith({ ...scope, boardId: boardList[1].id });
  // The choice stays, the texts have to be looked at again.
  expect(get(primary).textContent).toBe('Auswahl prüfen (1)');
  await click(primary);
  expect(accept).toHaveBeenCalledOnce();
  await click(primary);
  expect(get('.tt-dialog [role=alert]').textContent).toContain('erneut an');
  expect(document.querySelector('.tt-dialog .pp-row')).toBeNull();
  await click(primary);
  await click(primary);
  expect(get(primary).textContent).toBe('Auswahl prüfen (42)');
  expect(accept).toHaveBeenCalledTimes(2);
});

it('keeps JSON available during a slow board lookup and ignores its late authorization error', async () => {
  const request = Promise.withResolvers<typeof boardList>();
  boards.mockReturnValueOnce(request.promise);
  await render();
  await click('.team-trello-trigger');
  expect(get<HTMLButtonElement>('.tt-dialog .tt-file').disabled).toBe(false);
  await choose();
  await click('.tt-dialog .pp-actions button');
  // Nothing is chosen, so there is nothing to count.
  expect(get(primary).textContent).toBe('Auswahl prüfen');
  await click('.tt-dialog .pp-row input');
  expect(get(primary).textContent).toBe('Auswahl prüfen (1)');
  await act(async () => request.reject(new Error('Trello-Zugriff abgelaufen')));
  expect(document.querySelector('.tt-dialog [role=alert]')).toBeNull();
  await click(primary);
  await click(primary);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ ...scope, json, fingerprint: preview.fingerprint,
    confirmed: true, sourceIds: ['s-0'] });
});

it('reads a file, excludes archived and blocked cards from bulk selection and confirms full descriptions for the intended team', async () => {
  await render();
  await click('.team-trello-trigger');
  expect(get('.tt-dialog').textContent).toContain('Demo · Harbour');
  expect(get('.tt-dialog').textContent).toContain('nur Karten-IDs');
  expect(inspect).not.toHaveBeenCalled();
  await choose();
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ ...scope, json });
  expect(get('.tt-dialog .pp-summary').textContent).toContain('Bereits im Projekt · 1');
  expect(get('.tt-dialog .pp-summary').textContent).toContain('Probleme · 1');
  expect(checked()).toBe(40);
  await click('.tt-dialog .pp-actions button');
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  expect(checked()).toBe(0);
  expect(document.querySelectorAll('.tt-dialog .pp-row')).toHaveLength(40);
  await act(async () => {
    const list = get<HTMLSelectElement>('.tt-dialog .pp-tools select');
    list.value = 'Inbox'; list.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('.tt-dialog .pp-actions input');
  expect(get(primary).textContent).toContain('41');
  await click('.tt-dialog .pp-pages button:last-child');
  const inputs = document.querySelectorAll<HTMLInputElement>('.tt-dialog .pp-row input');
  expect([...inputs].map(field => [field.checked, field.disabled])).toEqual([[true,false],[false,false],[false,true],[false,true]]);
  await click(primary);
  expect(accept).not.toHaveBeenCalled();
  expect(get('.tt-dialog .pp-title p').textContent).toBe(description);
  expect(get('.tt-dialog .pp-summary').textContent).toContain('vollständigen Beschreibungen');
  await click(primary);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ ...scope, json, fingerprint: preview.fingerprint, confirmed: true,
    sourceIds: cards.slice(0, 41).map(c => c.sourceId) });
  expect(document.querySelector('.tt-dialog')).toBeNull();
  expect(get('.tt-result').textContent).toContain('Geteilte Ideen · 41');
  expect(get('.tt-result .pp-open').textContent).toContain('Ideen fürs Board auswählen');
  expect(plan).not.toHaveBeenCalled();
});

it('permits archived cards only by hand and does not share if the preview is closed', async () => {
  await render('admin');
  await click('.team-trello-trigger');
  await choose();
  await click('.tt-dialog .pp-actions button');
  await act(async () => {
    const filter = get<HTMLSelectElement>('.tt-dialog .pp-tools select:last-child');
    filter.value = 'archived'; filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(get<HTMLInputElement>('.tt-dialog .pp-actions input').disabled).toBe(true);
  await click('.tt-dialog .pp-row input');
  await click(primary);
  expect(get('.tt-dialog .pp-summary').textContent).toContain('Archiviert · 1');
  await click('.tt-dialog header button');
  expect(accept).not.toHaveBeenCalled();
  await click('.team-trello-trigger');
  expect(document.querySelector('.tt-dialog .pp-row')).toBeNull();
});

it('explains a rejected selection with long descriptions and keeps the reload path', async () => {
  await render();
  await click('.team-trello-trigger');
  await click(primary);
  await click('.tt-dialog .pp-row input');
  await click(primary);
  accept.mockRejectedValueOnce(Error('The team server rejected the selection with long descriptions.'));
  await click(primary);
  expect(get('.tt-dialog [role="alert"]').textContent).toContain('8.000 Zeichen');
  expect(get('.tt-dialog [role="alert"] button')).toBeTruthy();
  expect(accept).toHaveBeenCalledOnce();
});

it('requires a new duplicate check after an uncertain result and prevents re-submission', async () => {
  await render();
  await click('.team-trello-trigger');
  await choose();
  await onlyFirst();
  await click(primary);
  const job = Promise.withResolvers<{ created: number; skipped: number }>();
  accept.mockImplementationOnce(() => job.promise);
  await click(primary);
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  expect(get<HTMLButtonElement>('.tt-dialog header button').disabled).toBe(true);
  await act(async () => job.reject(new Error('private data')));
  expect(get('.tt-dialog [role=alert]').textContent).not.toContain('private data');
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  inspect.mockResolvedValueOnce({ ...preview, cards: cards.map(card => card.sourceId === 's-0' ? { ...card, importedIdeaId: 's-0' } : card) });
  await click('.tt-dialog .pp-message button');
  expect(inspect).toHaveBeenCalledTimes(2);
  // It did arrive. The card is not offered a second time, and nothing else slips in.
  expect(checked()).toBe(0);
  expect(accept).toHaveBeenCalledOnce();
});

it('rejects oversized files before reading and lets the user retry a failed preview', async () => {
  await render();
  await click('.team-trello-trigger');
  const file = new File([''], 'large.json');
  Object.defineProperty(file, 'size', { value: 8 * 1024 * 1024 + 1 });
  await choose(file);
  expect(inspect).not.toHaveBeenCalled();
  expect(get('.tt-dialog [role=alert]').textContent).toContain('8 MiB');
  inspect.mockRejectedValueOnce(new Error('private data'));
  await choose();
  expect(get('.tt-dialog [role=alert]').textContent).not.toContain('private data');
  await choose();
  expect(get('.tt-dialog .pp-row')).toBeTruthy();
  expect(accept).not.toHaveBeenCalled();
});

it.each([
  ['developer', {}], ['owner', { archived: true }], ['admin', { canManageTask: false }],
  ['admin', { canEditDraft: false }], ['owner', { canAcceptPlan: false }],
] as const)('stays unavailable without all permissions for %s with %j', async (role, patch) => {
  await render(role, { ...rights, ...patch });
  expect(document.querySelector('.team-trello-trigger')).toBeNull();
  expect(inspect).not.toHaveBeenCalled();
  expect(accept).not.toHaveBeenCalled();
});
