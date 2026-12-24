// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardWorkspaceSettings, FlowWorkspaces, WorkspaceMoveHint, useCardWorkspace } from '../../src/renderer/components/CardWorkspace';
import { cardWorkspaceCopy } from '../../src/renderer/components/card-workspace-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { CardWorkspaceView } from '../../src/shared/card-workspace';
import type { Card, ProjectSnapshot, Workflow } from '../../src/shared/types';

const card = { id: 'c1', projectId: 'p1', title: 'Speisewagen', archivedAt: null } as Card;
const view = (more: Partial<CardWorkspaceView> = {}): CardWorkspaceView => ({ cardId: 'c1', repository: true, choice: { folder: null, baseRef: null }, own: false, standardOwn: false, ranBefore: false,
  standardBase: 'main', base: { name: 'main', commit: '1234567890abcdef1234567890abcdef12345678' }, baseMissing: null, checkedOut: 'main', existing: false,
  branches: [{ ref: 'refs/heads/develop', name: 'develop', remote: false }, { ref: 'refs/heads/main', name: 'main', remote: false }], ...more });

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const read = vi.fn<(id: string) => Promise<CardWorkspaceView>>(), save = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => action();
function Probe({ item = card, running = false }: { item?: Card; running?: boolean }) {
  const workspace = useCardWorkspace(item, '');
  return <><output>{`${workspace.ready}:${workspace.own}`}</output><CardWorkspaceSettings key={item.id} language="de" workspace={workspace} card={item} running={running} mutate={mutate} /></>;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  read.mockReset().mockResolvedValue(view());
  save.mockReset().mockImplementation(async ({ choice }) => view({ choice, own: choice.folder === 'own' }));
  vi.stubGlobal('studio', { cardWorkspace: read, setCardWorkspace: save });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = (props: Parameters<typeof Probe>[0] = {}) => act(async () => root.render(<Probe {...props} />));
const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
const pick = (label: string, value: string) => act(async () => { const target = select(label)!; target.value = value; target.dispatchEvent(new Event('change', { bubbles: true })); });
const state = () => host.querySelector('output')!.textContent;

it('says what the project folder means before anything starts', async () => {
  await show();
  expect(state()).toBe('true:false');
  expect(select('Arbeitsordner')!.selectedOptions[0]!.textContent).toBe('Vorgabe (Projektordner)');
  expect(select('Basisbranch')).toBeNull();
  expect(host.textContent).toContain('direkt im Projektordner auf main');
});

it('saves the own folder and then names its start', async () => {
  await show();
  await pick('Arbeitsordner', 'own');
  expect(save).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { folder: 'own', baseRef: null } });
  expect(state()).toBe('true:true');
  expect(host.textContent).toContain('ausgehend von main (1234567)');
  await pick('Basisbranch', 'refs/heads/develop');
  expect(save).toHaveBeenLastCalledWith({ projectId: 'p1', cardId: 'c1', choice: { folder: 'own', baseRef: 'refs/heads/develop' } });
});

it('keeps the field usable while saving, so that the keyboard still reaches the card', async () => {
  let done!: (value: CardWorkspaceView) => void;
  save.mockReturnValueOnce(new Promise(resolve => { done = resolve; }));
  await show();
  await pick('Arbeitsordner', 'own');
  expect(select('Arbeitsordner')!.disabled).toBe(false);
  await pick('Arbeitsordner', 'project');
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => done(view({ own: true, choice: { folder: 'own', baseRef: null } })));
  expect(select('Arbeitsordner')!.value).toBe('own');
});

it('shows the new choice at once and lets nothing start until it is saved', async () => {
  let done!: (value?: CardWorkspaceView) => void;
  const later = () => new Promise(resolve => { done = resolve; });
  save.mockReturnValueOnce(later());
  await show();
  await pick('Arbeitsordner', 'own');
  expect(select('Arbeitsordner')!.value).toBe('own');
  expect(state()).toBe('false:false');
  expect(host.textContent).toContain('Wird gespeichert…');
  expect(host.textContent).not.toContain('direkt im Projektordner');
  await act(async () => done(view({ own: true, choice: { folder: 'own', baseRef: null } })));
  expect(state()).toBe('true:true');
  expect(host.textContent).not.toContain('Wird gespeichert…');

  save.mockReturnValueOnce(later());
  await pick('Basisbranch', 'refs/heads/develop');
  expect(select('Basisbranch')!.value).toBe('refs/heads/develop');
  expect(state()).toBe('false:true');
  await act(async () => done(undefined));
  expect(select('Basisbranch')!.value).toBe('');
  expect(state()).toBe('true:true');
});

it('lets nothing start while the base for the team is being saved', async () => {
  read.mockResolvedValue(teamView());
  let done!: (value: CardWorkspaceView) => void;
  save.mockReturnValueOnce(new Promise(resolve => { done = resolve; }));
  await show();
  await pick('Basisbranch', JSON.stringify(['release/2', release.commit]));
  expect(state()).toBe('true:false');
  await press('Für alle festlegen');
  expect(state()).toBe('false:false');
  await act(async () => done(pinned()));
  expect(state()).toBe('true:true');
});

it('keeps the base of an existing folder', async () => {
  read.mockResolvedValue(view({ own: true, standardOwn: true, ranBefore: true, existing: true, base: { name: 'develop', commit: 'a'.repeat(40) } }));
  await show();
  expect(select('Arbeitsordner')!.selectedOptions[0]!.textContent).toBe('Wie zuletzt (Eigener Ordner)');
  expect(select('Basisbranch')).toBeNull();
  expect(host.textContent).toContain('Seine Basis bleibt develop.');
});

it('does not let a start pass while the base is missing', async () => {
  read.mockResolvedValue(view({ own: true, base: null, baseMissing: 'release', choice: { folder: 'own', baseRef: 'refs/heads/release' } }));
  await show();
  expect(state()).toBe('false:true');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('„release“');
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('release (fehlt)');
});

it('goes on in an existing folder whose base is gone and offers another one', async () => {
  read.mockResolvedValue(view({ own: true, existing: true, base: null, baseMissing: 'release', choice: { folder: 'own', baseRef: 'refs/heads/release' } }));
  await show();
  expect(state()).toBe('true:true');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Der Ordner bleibt benutzbar');
  await pick('Basisbranch', 'refs/heads/main');
  expect(save).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { folder: 'own', baseRef: 'refs/heads/main' } });
});

it('offers no own folder without Git', async () => {
  read.mockResolvedValue(view({ repository: false, base: null, standardBase: null, checkedOut: null, branches: [] }));
  await show();
  expect(state()).toBe('true:false');
  expect(select('Arbeitsordner')).toBeNull();
  expect(host.textContent).toContain('keinem Git-Repository');
});

const release = { ref: 'refs/heads/release/2', name: 'release/2', remote: false, commit: 'b'.repeat(40) };
const teamView = (more: Partial<CardWorkspaceView> = {}) => view({ inTeam: true, branches: [{ ref: 'refs/heads/main', name: 'main', remote: false, commit: 'a'.repeat(40) }, release], ...more });
const pinned = (more: object = {}) => teamView({ own: true, base: { name: 'release/2', commit: release.commit },
  choice: { folder: 'own', baseRef: null, team: { branch: 'release/2', commit: release.commit, by: 'm2', byName: 'Mia', at: '2028-01-01T00:00:00.000Z' } }, ...more });
const press = (label: string) => act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === label)!.click());
const hasButton = (label: string) => [...host.querySelectorAll('button')].some(item => item.textContent === label);

it('sets a base for the whole team only after a button, even from the project folder', async () => {
  read.mockResolvedValue(teamView());
  save.mockResolvedValue(pinned());
  await show();
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('Vorgabe (main)');
  await pick('Basisbranch', JSON.stringify(['release/2', release.commit]));
  expect(save).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Gilt für alle im Team und startet nichts.');
  await press('Für alle festlegen');
  expect(save).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { folder: null, baseRef: null }, base: { ref: 'refs/heads/release/2', seenAt: null } });
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('release/2 · bbbbbbb');
  expect(host.textContent).toContain('Festgelegt von Mia.');
  expect(host.textContent).toContain('starten von release/2 (bbbbbbb)');
  expect(select('Arbeitsordner')!.disabled).toBe(true);
  expect(hasButton('Für alle festlegen')).toBe(false);
});

it('goes back to the base of the project and names the choice it replaces', async () => {
  read.mockResolvedValue(pinned());
  save.mockResolvedValue(teamView());
  await show();
  await pick('Basisbranch', '');
  await press('Für alle festlegen');
  expect(save.mock.calls[0]![0].base).toEqual({ ref: null, seenAt: '2028-01-01T00:00:00.000Z' });
  expect(select('Arbeitsordner')!.disabled).toBe(false);
});

it('offers the newer commit of the same branch without taking it by itself', async () => {
  const next = { ...release, commit: 'c'.repeat(40) };
  read.mockResolvedValue(pinned({ moved: next, branches: [next] }));
  await show();
  expect(host.textContent).toContain('„release/2“ steht hier inzwischen auf ccccccc.');
  await press('Neuen Stand wählen');
  expect(save).not.toHaveBeenCalled();
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('release/2 · ccccccc');
  await press('Für alle festlegen');
  expect(save.mock.calls[0]![0].base).toMatchObject({ ref: 'refs/heads/release/2' });
});

it('names a base from before the project was shared and one that is missing on this device', async () => {
  read.mockResolvedValue(teamView({ earlierBase: 'refs/heads/release/2' }));
  await show();
  expect(host.textContent).toContain('Vor dem Teilen war hier release/2 gewählt. Das Team weiß davon nichts.');
  await press('Diesen Branch wählen');
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('release/2 · bbbbbbb');
  read.mockResolvedValue(pinned({ cardId: 'c2', base: null, baseMissing: 'release/2', branches: [] }));
  await show({ item: { ...card, id: 'c2' } });
  expect(state()).toBe('false:true');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Der Stand bbbbbbb von „release/2“ fehlt in diesem Projektordner.');
});

it('keeps the choice when it was not saved, and offers none where connected repositories decide', async () => {
  read.mockResolvedValue(teamView());
  save.mockResolvedValue(undefined);
  await show();
  await pick('Basisbranch', JSON.stringify(['release/2', release.commit]));
  await press('Für alle festlegen');
  expect(select('Basisbranch')!.selectedOptions[0]!.textContent).toBe('release/2 · bbbbbbb');
  expect(hasButton('Für alle festlegen')).toBe(true);
  read.mockResolvedValue(teamView({ cardId: 'c2', repositoryBases: true }));
  await show({ item: { ...card, id: 'c2' } });
  expect(select('Basisbranch')).toBeNull();
});

it('waits for a new look after an error and never takes the answer of another card', async () => {
  read.mockRejectedValueOnce(new Error('busy'));
  await show();
  expect(state()).toBe('false:false');
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Erneut lesen')!.click());
  expect(state()).toBe('true:false');
  let late!: (value: CardWorkspaceView) => void;
  read.mockReturnValueOnce(new Promise(resolve => { late = resolve; })).mockResolvedValue(view({ cardId: 'c3' }));
  await show({ item: { ...card, id: 'c2' } });
  expect(state()).toBe('false:false');
  await show({ item: { ...card, id: 'c3' } });
  await act(async () => late(view({ cardId: 'c2', own: true })));
  expect(state()).toBe('true:false');
});

it('keeps the next card readable when the choice of the previous one is saved late', async () => {
  let saved!: (value: CardWorkspaceView) => void, answer!: (value: CardWorkspaceView) => void;
  save.mockReturnValueOnce(new Promise(resolve => { saved = resolve; }));
  await show();
  await pick('Arbeitsordner', 'own');
  read.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  await show({ item: { ...card, id: 'c2' } });
  await act(async () => saved(view({ own: true, choice: { folder: 'own', baseRef: null } })));
  await act(async () => answer(view({ cardId: 'c2' })));
  expect(state()).toBe('true:false');
  expect(select('Arbeitsordner')!.value).toBe('');
});

it('says in the move dialog and in the workflow where a card with its own choice works', async () => {
  const snapshot = { cardWorkspaces: { c1: { folder: 'own', baseRef: null } }, cards: [card] } as unknown as ProjectSnapshot;
  await act(async () => root.render(<WorkspaceMoveHint language="de" snapshot={snapshot} card={card} />));
  expect(host.textContent).toBe('Der Lauf arbeitet im eigenen Ordner dieser Karte.');
  await act(async () => root.render(<WorkspaceMoveHint language="de" snapshot={{ ...snapshot, cardWorkspaces: undefined }} card={card} />));
  expect(host.textContent).toBe('');
  const flow = { cardIds: ['c1'], state: 'paused', currentStep: 0, steps: [{ agentId: 'a', useWorktree: true }, { agentId: 'a' }] } as unknown as Workflow;
  await act(async () => root.render(<FlowWorkspaces language="de" snapshot={snapshot} workflow={flow} />));
  expect(host.textContent).toBe('In Schritt 2 im eigenen Ordner: Speisewagen');
  await act(async () => root.render(<FlowWorkspaces language="de" snapshot={snapshot} workflow={{ ...flow, plan: {} as Workflow['plan'] }} />));
  expect(host.textContent).toBe('');
});

it('has every text in every language', () => {
  for (const { value } of LANGUAGE_OPTIONS) expect(cardWorkspaceCopy(value)('startsNew', { base: 'main', commit: 'abc' })).toMatch(/main.*abc/);
});
