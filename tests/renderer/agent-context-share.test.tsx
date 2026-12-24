// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { HeldContext, TransferContext, TransferPreview, TransferredProject } from '../../src/shared/team-plan-transfer';
import { agentContextPhrases } from '../../src/renderer/components/agent-context-language';
import { LocalPlanBackups } from '../../src/renderer/components/LocalPlanBackups';
import { SharePlan } from '../../src/renderer/components/SharePlan';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const git = { head: 'b'.repeat(40), committed: true, dirty: false, files: ['src/stops.ts'], fileCount: 1 };
const run = { cardId: 'a', runId: 'run-a', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:20:00.000Z', finished: true, stopped: false, changed: false, edited: false, git };
const file = (number: number): HeldContext => ({ kind: 'path', name: `docs/${number}.md`, reason: 'uncommitted' });
const rule: HeldContext = { kind: 'rule', name: 'Anmelden mit …', reason: 'private' };
const kept = (part: Element) => [...part.querySelectorAll('.agent-context-kept')].map(box => [...box.querySelectorAll('p, li')].map(item => item.textContent));
const context: TransferContext = { supported: true, held: [], cut: 0, digest: 'd1', titles: { a: 'Route', b: 'Tarife' },
  context: { rules: ['Preise immer in Cent.'], paths: [{ cardId: 'a', entries: ['docs/karte.md', 'src/'] }],
    runs: [{ ...run, notes: { new: 'Haltestellen stehen auf der Route.', use: '', checked: '', open: 'Umlaute fehlen.' } }, { ...run, cardId: 'b', runId: 'run-b', notes: null }] } };
const scope = { projectId: 'plan', workspaceId: 'studio', expectedMemberId: 'owner' };
const preview: TransferPreview = { ...scope, previewId: 'preview-1', name: 'Karte', used: 1, limit: 3, previouslyImported: false, localChanged: false, git: { head: null, remote: false, ahead: null, changes: null, files: [] },
  cards: 2, columns: 4, archived: 0, criteria: 0, ideas: 0, nodes: 0, edges: 0, sections: 0, lines: 0, drafts: 0, dependencies: 0,
  excluded: { notes: 0, images: 0, attachments: 0, references: 0, automation: 0 }, blocked: false, review: [], context };
const receipt = { rules: 1, paths: 2, runs: 2, skipped: 0, at: '2026-12-23T12:00:00.000Z', repeated: false };
const backup: TransferredProject = { ...scope, remoteId: 'shared', name: 'Karte', path: '/local/karte', transferredAt: '2026-12-02T03:04:05Z', contextGiven: null };

function setup(view: 'share' | 'backups', { language = 'de', shown = {}, row = {} }: { language?: LanguagePreference; shown?: Partial<TransferPreview>; row?: Partial<TransferredProject> } = {}) {
  const api = { previewTeamTransfer: vi.fn(async () => ({ ...preview, ...shown })), confirmTeamTransfer: vi.fn(async (): Promise<object> => ({ id: 'shared', name: 'Karte', digest: 'x', context: 'given' })), cancelTeamTransfer: vi.fn(),
    transferredProjects: vi.fn(async () => [{ ...backup, ...row }]), transferContext: vi.fn(async (): Promise<TransferContext | undefined> => context), giveTransferContext: vi.fn(async () => receipt) };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div'), root = createRoot(host), onOpen = vi.fn();
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={language}>{view === 'backups' ? <LocalPlanBackups />
    : <SharePlan team={{ workspaceId: 'studio', memberId: 'owner', role: 'owner', workspaceName: 'North Studio', source: 'personal', displayName: 'Alex', projects: [] }} project={{ id: 'plan', name: 'Karte' }} busy={vi.fn()} onOpen={onOpen} />}</UiLanguageContext.Provider>));
  const click = (element: Element | null | undefined) => act(async () => { (element as HTMLElement).click(); });
  const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === label);
  return { api, host, render, click, button, onOpen, part: () => host.querySelector('.agent-context'), t: agentContextPhrases.speak(language), text: () => host.textContent ?? '' };
}

it.each(LANGUAGE_OPTIONS)('shows every word the agents of the team would get before it leaves the device, in $value', async ({ value }) => {
  const f = setup('share', { language: value });
  await f.render();
  const part = f.part()!;
  for (const said of ['Preise immer in Cent.', 'docs/karte.md', 'src/', 'Haltestellen stehen auf der Route.', 'Umlaute fehlen.', 'Route', 'Tarife', 'src/stops.ts']) expect(part.textContent).toContain(said);
  expect([...part.querySelectorAll('.transfer-stat b')].map((item) => item.textContent)).toEqual(['1', '2', '2']);
  expect(part.textContent).toContain(f.t('Lesen können das nur Mitglieder, die im Projekt Agenten starten dürfen. Von Dateien geht nur der Pfad mit. Deine Antworten an Agenten bleiben auf diesem Gerät.'));
  expect(f.api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('hands it over with the project, and only the plan if the person does not want that', async () => {
  const f = setup('share');
  await f.render();
  const box = f.part()!.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(box.checked).toBe(true);
  await f.click(f.host.querySelector('.primary-button'));
  expect(f.api.confirmTeamTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ previewId: 'preview-1', shareContext: true }));
  expect(f.onOpen).toHaveBeenCalledOnce();
  await f.click(box);
  await f.click(f.host.querySelector('.primary-button'));
  expect(f.api.confirmTeamTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ shareContext: false }));
});

it('counts the paths among what stays here as soon as they are not handed over', async () => {
  const f = setup('share', { shown: { excluded: { ...preview.excluded, references: 1 } } });
  const stay = () => [...f.host.querySelectorAll('.transfer-stat')].find((item) => item.textContent!.startsWith('Datei- und Quellenverweise'))!.textContent;
  await f.render();
  expect(stay()).toBe('Datei- und Quellenverweise1');
  await f.click(f.part()!.querySelector('input[type=checkbox]'));
  expect(stay()).toBe('Datei- und Quellenverweise3');
});

it('stays and says so when the project moved but the rest did not arrive', async () => {
  const f = setup('share');
  f.api.confirmTeamTransfer.mockResolvedValueOnce({ id: 'shared', name: 'Karte', digest: 'x', context: 'open' });
  await f.render();
  await f.click(f.host.querySelector('.primary-button'));
  expect(f.onOpen).not.toHaveBeenCalled();
  expect(f.host.querySelector('[role=alert]')!.textContent).toBe('Das Projekt ist beim Team. Projektregeln, Dateipfade und Laufberichte sind noch auf diesem Gerät. Unter „Lokale Sicherungen“ kannst du sie nachreichen.');
  await f.click(f.button('Projekt öffnen'));
  expect(f.api.confirmTeamTransfer).toHaveBeenCalledOnce();
  expect(f.onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId: 'shared' }), false);
});

it('offers nothing an older team server cannot take, and says what stays here', async () => {
  const f = setup('share', { shown: { context: { ...context, supported: false, held: [rule, file(1)], cut: 3 } } });
  await f.render();
  expect(f.part()!.querySelector('input')).toBeNull();
  expect(f.part()!.textContent).toContain('Dieser Team-Server nimmt das noch nicht auf. Es bleibt auf diesem Gerät, du kannst es später unter „Lokale Sicherungen“ nachreichen.');
  expect(kept(f.part()!)).toEqual([['Bleibt hier, weil es im letzten Commit fehlt:', 'docs/1.md'],
    ['Bleibt hier, weil es nach Zugangsdaten oder einem privaten Pfad aussieht:', 'Regel „Anmelden mit …“']]);
  expect(f.part()!.textContent).toContain('3 ältere Einträge bleiben hier, weil sie nicht mehr in die Übertragung passen.');
  await f.click(f.host.querySelector('.primary-button'));
  expect(f.api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith(expect.not.objectContaining({ shareContext: expect.anything() }));
});

it('shows the first five paths that stay here and the others on request', async () => {
  const f = setup('share', { shown: { context: { ...context, held: Array.from({ length: 7 }, (_, index) => file(index + 1)) } } });
  await f.render();
  const box = f.part()!.querySelector('.agent-context-kept')!;
  expect([...box.children].map(item => item.tagName)).toEqual(['P', 'UL', 'DETAILS']);
  expect(box.querySelectorAll(':scope > ul > li')).toHaveLength(5);
  expect(box.querySelector('details')!.open).toBe(false);
  expect(box.querySelector('summary')!.textContent).toBe('2 weitere');
  expect([...box.querySelectorAll('details li')].map(item => item.textContent)).toEqual(['docs/6.md', 'docs/7.md']);
  const six = setup('share', { shown: { context: { ...context, held: Array.from({ length: 6 }, (_, index) => file(index + 1)) } } });
  await six.render();
  expect(six.part()!.querySelectorAll('.agent-context-kept > ul > li')).toHaveLength(6);
  expect(six.part()!.querySelector('.agent-context-kept details')).toBeNull();
});

it('says nothing about it for a project that has none of it', async () => {
  const f = setup('share', { shown: { context: undefined } });
  await f.render();
  expect(f.part()).toBeNull();
});

it('hands it over later from the backup of a project that moved before', async () => {
  const f = setup('backups');
  await f.render();
  expect(f.api.transferContext).not.toHaveBeenCalled();
  await f.click(f.button('Für Agenten des Teams'));
  expect(f.api.transferContext).toHaveBeenCalledExactlyOnceWith('plan');
  expect(f.part()!.textContent).toContain('Preise immer in Cent.');
  expect(f.part()!.textContent).not.toMatch(/bleib(t|en) hier/);
  f.api.transferredProjects.mockResolvedValue([{ ...backup, contextGiven: receipt }]);
  await f.click(f.button('Ans Team geben'));
  expect(f.api.giveTransferContext).toHaveBeenCalledExactlyOnceWith({ projectId: 'plan', digest: 'd1' });
  expect(f.part()!.textContent).toContain('1 Projektregel, 2 Dateipfade und 2 Laufberichte');
  expect(f.button('Ans Team geben')).toBeUndefined();
});

it('shows it again when something changed meanwhile, and explains a failure', async () => {
  const f = setup('backups');
  await f.render();
  await f.click(f.button('Für Agenten des Teams'));
  f.api.giveTransferContext.mockRejectedValueOnce(Error("Error invoking remote method 'giveTransferContext': Error: PLAN_CHANGED"));
  f.api.transferContext.mockResolvedValue({ ...context, digest: 'd2', context: { ...context.context, rules: ['Neue Regel.'] } });
  await f.click(f.button('Ans Team geben'));
  expect(f.text()).toContain('Neue Regel.');
  expect(f.host.querySelector('[role=alert]')!.textContent).toBe('Der Inhalt hat sich geändert. Bitte noch einmal ansehen.');
  f.api.giveTransferContext.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  await f.click(f.button('Ans Team geben'));
  expect(f.host.querySelector('[role=alert]')!.textContent).not.toMatch(/Coordinator|invoking/);
  expect(f.button('Ans Team geben')).toBeDefined();
});

it('says what the team got, also when the backup has nothing left to give', async () => {
  const f = setup('backups', { row: { contextGiven: { ...receipt, skipped: 2 } } });
  await f.render();
  await f.click(f.button('Für Agenten des Teams'));
  expect(f.api.transferContext).not.toHaveBeenCalled();
  expect(f.part()!.textContent).toContain('2 Einträge hat der Team-Server nicht übernommen');
  // Only what must not leave the device is left.
  const left = setup('backups');
  left.api.transferContext.mockResolvedValue({ ...context, held: [file(1), file(2)], titles: {}, context: { rules: [], paths: [], runs: [] } });
  await left.render();
  await left.click(left.button('Für Agenten des Teams'));
  expect(kept(left.part()!)).toEqual([['Bleibt hier, weil es im letzten Commit fehlt:', 'docs/1.md', 'docs/2.md']]);
  expect(left.part()!.textContent).not.toContain('Lesen können das nur');
  expect(left.button('Ans Team geben')).toBeUndefined();
  const empty = setup('backups');
  empty.api.transferContext.mockResolvedValue(undefined);
  await empty.render();
  await empty.click(empty.button('Für Agenten des Teams'));
  expect(empty.text()).toContain('Für diese Karten gibt es hier keine Projektregeln, Dateipfade oder Laufberichte.');
});
