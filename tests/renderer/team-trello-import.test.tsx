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
let root: Root;

function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);
  if (!node) throw Error('Missing ' + selector);
  return node;
}
const click = (selector: string) => act(async () => get(selector).click());
const primary = '.tt-dialog footer .primary-button';
const picker = '.tt-dialog input[type=file]';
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
    acceptTeamTrelloIdeas: accept, projectPlanning: plan });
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
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  expect(document.querySelectorAll('.tt-dialog .pp-row input:checked')).toHaveLength(0);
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
  expect(get('.tt-result .pp-open').textContent).toContain('Ideen durchplanen');
  expect(plan).not.toHaveBeenCalled();
});

it('permits archived cards only by hand and does not share if the preview is closed', async () => {
  await render('admin');
  await click('.team-trello-trigger');
  await choose();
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

it('requires a new duplicate check after an uncertain result and prevents re-submission', async () => {
  await render();
  await click('.team-trello-trigger');
  await choose();
  await click('.tt-dialog .pp-row input');
  await click(primary);
  const job = Promise.withResolvers<{ created: number; skipped: number }>();
  accept.mockImplementationOnce(() => job.promise);
  await click(primary);
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  expect(get<HTMLButtonElement>('.tt-dialog header button').disabled).toBe(true);
  await act(async () => job.reject(new Error('private data')));
  expect(get('.tt-dialog [role=alert]').textContent).not.toContain('private data');
  expect(get<HTMLButtonElement>(primary).disabled).toBe(true);
  await click('.tt-dialog .pp-message button');
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(document.querySelectorAll('.tt-dialog .pp-row input:checked')).toHaveLength(0);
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
