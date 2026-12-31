// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';
import { TeamJointResults, TeamShareSwitch } from '../../src/renderer/components/TeamJointResults';
import type { JointOverview, JointResult, JointSharePreview } from '../../src/shared/team-joint-result';
import type { TeamManagerGroupStatus } from '../../src/shared/team-manager-coordination';
import { jointMessage } from '../../src/shared/team-joint-messages';
import type { StudioAPI } from '../../src/shared/types';

const id = (n: number) => n.toString().padStart(8, '0') + '-0000-4000-8000-000000000001';
const project = { workspaceId: id(1), projectId: id(2) };
const developer = id(3), owner = id(4), stamp = '2026-03-10T09:00:00Z';
const member: TeamProjectMember = { id: developer, displayName: 'Ada', role: 'developer', roleRevision: 7,
  projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true, canShareResult: true };
const members: TeamProjectMember[] = [member, { ...member, id: owner, displayName: 'Robin', role: 'owner' }];
const group: TeamManagerGroupStatus = {
  groupId: id(5), revision: 3, cardIds: [id(6), id(7)], expectedCards: { [id(6)]: 2, [id(7)]: 4 },
  agreement: 'Namen der Ziele einheitlich zuordnen.', expectedMessages: 2, state: 'passed',
  detail: 'Die Feldnamen stimmen überein.', locked: false, stale: false,
  check: { kind: 'json-fields', mappingCardId: id(6), mappingFile: 'mapping.json', recordsCardId: id(7), recordsFile: 'routes.json' },
  runs: [{ cardId: id(6), runId: id(8), state: 'finished', at: stamp },
    { cardId: id(7), runId: id(9), state: 'finished', at: stamp }],
};
const other: TeamManagerGroupStatus = { ...group, groupId: id(10), cardIds: [id(11), id(12)],
  expectedCards: { [id(11)]: 1, [id(12)]: 1 }, state: 'unchecked', check: undefined,
  runs: [{ cardId: id(11), runId: id(13), state: 'finished', at: stamp },
    { cardId: id(12), runId: id(14), state: 'finished', at: stamp }] };
const board: CollaborativeTeamBoard = {
  projectName: 'Reiseplan', observedAt: stamp, columns: [{ id: 'review', name: 'Prüfung' }], queueState: 'off',
  projectPauseState: 'active', recentMemberRuns: [], truncated: false,
  cards: [group, other].flatMap(g => g.cardIds.map((cardId, i) => ({
    id: cardId, title: (g === group ? ['Feldzuordnung', 'Routen'] : ['Fahrzeiten', 'Preise'])[i]!,
    columnId: 'review', priority: 'none' as const, planningArea: null, nextStep: null, runningSince: null,
    revision: g.expectedCards[cardId]!, assigneeMemberId: i ? owner : developer, plannedDueDate: null,
    completedAt: null, memberRun: null, coordination: { id: g.groupId, openQuestions: 0 },
  }))),
};
const scope = { ...project, memberId: developer, groupId: group.groupId, revision: group.revision };
const target = { ...scope, cardId: id(6), runId: id(8) };
const selection = 'a'.repeat(64), digest = 'b'.repeat(64), fingerprint = 'c'.repeat(64), baseCommit = '1'.repeat(40);
const mapping = '{"destination":"name"}';
const preview: JointSharePreview = { ...target, selection, digest, generation: 4, approval: id(15), files: [
  { path: 'mapping.json', deleted: false, bytes: mapping.length, text: mapping },
  { path: 'legacy.json', deleted: true, bytes: 0, text: '' },
] };
const draft: JointOverview = { ...scope, selection, baseCommit, owner: false, fingerprint: null, check: group.check,
  parts: [
    { cardId: id(6), runId: id(8), actorId: developer, canShare: true, fileCount: 2, generation: 4, digest: null, sharedAt: null },
    { cardId: id(7), runId: id(9), actorId: owner, canShare: true, fileCount: 1, generation: 0, digest: 'd'.repeat(64), sharedAt: stamp },
  ] };
const shared: JointOverview = { ...draft, fingerprint, parts: [{ ...draft.parts[0]!, digest, sharedAt: stamp }, draft.parts[1]!] };
const complete: JointOverview = { ...shared, owner: true, memberId: owner };
const result: JointResult = { fingerprint, baseCommit, commit: '3'.repeat(40), builtAt: stamp,
  contributions: [{ cardId: id(6), runId: id(8), commit: '2'.repeat(40) }, { cardId: id(7), runId: id(9), commit: '3'.repeat(40) }],
  fieldTest: { passed: true, rows: 2, fields: 1, detail: 'Beide Ziele gefunden.' },
  files: [...preview.files.map(({ text, ...file }) => ({ ...file, cardId: id(6), excerpt: text, truncated: false })),
    { path: 'routes.json', cardId: id(7), bytes: 36, deleted: false, excerpt: '[{"name":"Kiel"},{"name":"Linz"}]', truncated: false }] };

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const text = () => document.querySelector('dialog')?.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
const click = (node: HTMLElement | null | undefined) => act(async () => { expect(node).toBeTruthy(); node!.click(); });
const tick = (ms = 5_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const review = () => click(button('Dateien prüfen'));
const agree = () => click(find('.joint-consent input'));
const send = () => find<HTMLButtonElement>('.joint-share');

async function setup(status = draft, groups = [group]) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamManagerCoordination: vi.fn<StudioAPI['teamManagerCoordination']>().mockResolvedValue({
      ...project, groups, proposals: [], canManage: status.owner, canAnalyze: false, truncated: false,
    }),
    reviewBaseHistory: vi.fn<StudioAPI['reviewBaseHistory']>(),
    teamAgentSetup: vi.fn<StudioAPI['teamAgentSetup']>(),
    teamJointOverview: vi.fn<StudioAPI['teamJointOverview']>().mockResolvedValue(status),
    previewTeamJointShare: vi.fn<StudioAPI['previewTeamJointShare']>().mockResolvedValue(preview),
    confirmTeamJointShare: vi.fn<StudioAPI['confirmTeamJointShare']>().mockResolvedValue(shared),
    withdrawTeamJointShare: vi.fn<StudioAPI['withdrawTeamJointShare']>().mockResolvedValue({
      ...draft, parts: [{ ...draft.parts[0]!, generation: 5 }, draft.parts[1]!],
    }),
    prepareTeamJointResult: vi.fn<StudioAPI['prepareTeamJointResult']>().mockResolvedValue(result),
    setTeamJointCheckStatus: vi.fn<StudioAPI['setTeamJointCheckStatus']>(),
    checkTeamJointResult: vi.fn<StudioAPI['checkTeamJointResult']>(),
    openTeamJointResult: vi.fn<StudioAPI['openTeamJointResult']>().mockResolvedValue(true),
    setTeamResultSharing: vi.fn<StudioAPI['setTeamResultSharing']>().mockResolvedValue(true),
    teamJointWatch: vi.fn<StudioAPI['teamJointWatch']>().mockResolvedValue(null),
    scheduleTeamJointCheck: vi.fn<StudioAPI['scheduleTeamJointCheck']>(),
    cancelTeamJointCheck: vi.fn<StudioAPI['cancelTeamJointCheck']>().mockResolvedValue(undefined),
    publishTeamJointReport: vi.fn<StudioAPI['publishTeamJointReport']>(),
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
  const onCard = vi.fn();
  const render = (overrides: Partial<ComponentProps<typeof TeamJointResults>> = {}) => act(async () => {
    root.render(<TeamJointResults {...project} memberId={status.memberId} board={board} members={members}
      onCard={onCard} {...overrides} />);
  });
  await render();
  return { api, root, render, onCard, open: () => click(find('.joint-trigger')) };
}

const edit = (selector: string, value: string) => act(async () => {
  const input = find<HTMLInputElement | HTMLSelectElement>(selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});

const checkReport = { checkedAt: result.builtAt, sharedAt: stamp, commit: result.commit, outcome: 'fields-passed' as const };
const localChecks = { manualId: 'private-local-id', routeId: 'private-route-id', summary: {
  manual: { checkedAt: stamp, counts: { passed: 1, failed: 1, open: 1 } },
  route: { checkedAt: stamp, desktop: { passed: 2, failed: 0, open: 0 }, mobile: { passed: 0, failed: 1, open: 1 } },
} };
const noChecks = { revision: 0, sharedAt: null, summary: null };
const sharedChecks = { revision: 1, sharedAt: stamp, summary: localChecks.summary };

async function connection() {
  const point = { unit: 'm' as const, x: 100, y: 1, z: 0, heading: 270, width: 4, height: 7 };
  const check = { ...group.check!, kind: 'join-point' as const, point };
  const status = { ...complete, check };
  const ui = await setup(status, [{ ...group, check }]);
  const files = [check.mappingFile, check.recordsFile].map((path, i) => {
    const excerpt = JSON.stringify({ ...point, heading: i ? 90 : 270 });
    return { path, excerpt, truncated: false, deleted: false, cardId: id(6 + i), bytes: excerpt.length };
  });
  const source = { ...result, files, fieldTest: { kind: 'join-point' as const, passed: true, rows: 2, fields: 7, detail: 'OK' } };
  ui.api.prepareTeamJointResult.mockResolvedValue(source);
  const book = { commit: result.commit, fingerprint, history: [], pages: [] };
  ui.api.checkTeamJointResult.mockResolvedValue(book);
  await ui.open(); await click(find('.joint-build'));
  await click(find('.join-variant > summary'));
  return { ...ui, status, book, source, field: (name: string, value: string) => edit('.join-variant [name="' + name + '"]', value),
    inspect: () => click(find('.join-variant button[type=submit]')) };
}

it('keeps moved endpoints local, revalidates the joint copy and removes the variation on a new edit or withdrawal', async () => {
  const { api, source, status, field, inspect } = await connection();
  await inspect();
  expect(text()).toContain('Keine Änderung eingegeben.');
  await field('x', '115');
  await field('heading', '275');
  await inspect();
  expect(api.checkTeamJointResult).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: owner, action: 'list',
    commit: result.commit, fingerprint, confirmed: true });
  expect(text()).toContain('ΔX 15');
  expect(find('.join-answer')?.textContent).toContain('275° ↔ 95°');
  expect(text()).toContain('Ohne festen Punkt bleibt der Verlauf ungeprüft.');
  expect(text()).toContain('Kollisionen und Funktion in der Testkopie prüfen.');
  expect(text()).not.toContain('Längsneigung am neuen Ende');
  expect(find('.join-answer svg')).toBeTruthy();
  expect(JSON.parse(find('.join-answer pre')!.textContent!)).toMatchObject({ x: 115, heading: 95 });
  await field('heading', '270');
  expect(find('.join-answer')).toBeNull();
  await click(find('.join-fixed input'));
  for (const [name, value] of Object.entries({ x: 10, y: 1, z: 0, heading: 90, minRadius: 10, maxGrade: 3 }))
    await field('fixed-' + name, String(value));
  await inspect();
  expect(text()).toContain('Radius und Steigung innerhalb der Vorgaben');
  expect(find('.join-answer')?.textContent).toContain('270° ↔ 90°');
  expect(text()).toMatch(/Längsneigung am neuen Ende ≈ 0\s*%\. Die Neigung dahinter ist unbekannt\./);
  expect(text()).toContain('Bei einem Knick kann ein Fahrzeug aufsetzen. Prüfe Kollisionen und beide Fahrtrichtungen in der Testkopie.');
  expect(find('.join-answer rect')).toBeTruthy();
  expect(source.files[1]?.excerpt).toContain('"x":100');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.setTeamJointCheckStatus).not.toHaveBeenCalled();
  expect(api.prepareTeamJointResult).toHaveBeenCalledTimes(1);
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: null });
  await tick();
  expect(find('.join-variant')).toBeNull();
});

it('distinguishes the signed grade at the connection from the bound for the whole section', async () => {
  const { field, inspect, api } = await connection();
  await click(find('.join-fixed input'));
  for (const [name, value] of Object.entries({ x: 0, y: 1, z: 0, heading: 90, minRadius: 10, maxGrade: 3 }))
    await field('fixed-' + name, String(value));
  for (const [height, grade] of [['4', '+3'], ['-2', '-3']] as const) {
    await field('y', height);
    await inspect();
    const answer = find('.join-answer')!.textContent!.replace(/\s+/g, ' ');
    expect(answer).toContain('Längsneigung am neuen Ende ≈ ' + grade + ' %');
    expect(answer).toContain('Die Neigung dahinter ist unbekannt.');
  }
  await field('y', '2');
  await field('z', '8');
  await inspect();
  const answer = find('.join-answer')!.textContent!.replace(/\s+/g, ' ');
  expect(answer).toContain('Max. Steigung (%) ≤ 1');
  expect(answer).toContain('Längsneigung am neuen Ende ≈ +0,997 %');
  expect(answer).toContain('beide Fahrtrichtungen in der Testkopie.');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it('blocks incompatible dimensions without an IPC call and invalidates a changed checkout before showing a variant', async () => {
  const { api, book, field, inspect } = await connection();
  await field('width', '9'); await inspect();
  expect(text()).toContain('Breite oder Höhe');
  expect(api.checkTeamJointResult).not.toHaveBeenCalled();
  await field('width', '4'); await field('z', '4');
  api.checkTeamJointResult.mockResolvedValueOnce({ ...book, commit: 'e'.repeat(40) });
  await inspect();
  expect(find('.join-answer')).toBeNull();
  expect(find('.join-variant')).toBeNull();
});

it('drops a late verification if another connection measurement replaces the source selection', async () => {
  const { api, book, status, field, inspect } = await connection();
  const waiting = pending<typeof book>();
  api.checkTeamJointResult.mockImplementationOnce(() => waiting.promise);
  await field('x', '110'); await inspect();
  expect(find('.join-variant fieldset:disabled')).toBeTruthy();
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: 'd'.repeat(64) });
  await tick();
  await act(async () => { waiting.resolve(book); await waiting.promise; });
  expect(find('.join-answer')).toBeNull();
  expect(find('.join-variant')).toBeNull();
});

it('shares a separate preview only on confirmation and allows withdrawal during a pause without opening files', async () => {
  const overview = { ...complete, report: checkReport };
  const { api, open, render } = await setup({ ...overview, checkStatus: noChecks });
  api.prepareTeamJointResult.mockResolvedValue({ ...result, localChecks });
  api.setTeamJointCheckStatus.mockResolvedValueOnce({ ...overview, checkStatus: sharedChecks })
    .mockResolvedValueOnce({ ...overview, checkStatus: { ...noChecks, revision: 2 } });
  await open();
  await click(find('.joint-build'));
  expect(text()).toContain('Letzte lokale Proben');
  expect(text()).toContain('1 abweichend');
  expect(text()).not.toContain('private-local-id');
  await click(button('Prüfstatus teilen …'));
  expect(text()).toContain('Notizen, Bilder und Pfade bleiben lokal');
  expect(api.setTeamJointCheckStatus).not.toHaveBeenCalled();
  await click(button('Jetzt teilen'));
  expect(api.setTeamJointCheckStatus).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: owner, fingerprint,
    commit: result.commit, confirmed: true, expectedRevision: 0, action: 'share-checks', reviewed: localChecks });
  expect(text()).toContain('Vom Owner gemeldete Proben');
  expect(text()).not.toContain('Letzte lokale Proben');
  expect(text()).toContain('JSON-Test bestanden');
  await render({ board: { ...board, projectPauseState: 'paused' } });
  await click(button('Prüfstatus zurückziehen …'));
  expect(api.setTeamJointCheckStatus).toHaveBeenCalledTimes(1);
  await click(button('Prüfstatus zurückziehen'));
  expect(api.setTeamJointCheckStatus).toHaveBeenLastCalledWith({ ...scope, memberId: owner, fingerprint,
    commit: result.commit, confirmed: true, expectedRevision: 1, action: 'withdraw-checks' });
  expect(text()).not.toContain('Vom Owner gemeldete Proben');
  expect(text()).toContain('Letzte lokale Proben');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it('limits a second member to the shared status and removes it when the source becomes stale', async () => {
  const { api, open } = await setup({ ...shared, report: checkReport, checkStatus: sharedChecks });
  await open();
  expect(text()).toContain('Vom Owner gemeldete Proben');
  expect(text()).toContain('Mobil · statische Seiten');
  expect(text()).toContain('1 abweichend');
  expect(text()).not.toContain('private-route-id');
  expect(text()).not.toContain('routes.json');
  expect(button('Prüfstatus zurückziehen …')).toBeUndefined();
  expect(button('Prüfstatus teilen …')).toBeUndefined();
  api.teamJointOverview.mockResolvedValue(draft);
  await tick();
  expect(text()).not.toContain('Vom Owner gemeldete Proben');
  expect(api.setTeamJointCheckStatus).not.toHaveBeenCalled();
});

it('keeps observations private on legacy coordinators and closes a stale confirmation when the status changes', async () => {
  const overview = { ...complete, report: checkReport };
  const { api, open } = await setup(overview);
  api.prepareTeamJointResult.mockResolvedValue({ ...result, localChecks });
  await open();
  await click(find('.joint-build'));
  expect(text()).toContain('Auf diesem Server bleiben die Proben lokal.');
  expect(button('Prüfstatus teilen …')).toBeUndefined();
  api.teamJointOverview.mockResolvedValue({ ...overview, checkStatus: noChecks });
  await tick();
  await click(button('Prüfstatus teilen …'));
  expect(button('Jetzt teilen')).toBeTruthy();
  api.teamJointOverview.mockResolvedValue({ ...overview, checkStatus: { ...noChecks, revision: 2 } });
  await tick();
  expect(button('Jetzt teilen')).toBeUndefined();
  expect(api.setTeamJointCheckStatus).not.toHaveBeenCalled();
});

it('keeps individual observations local, explicitly confirmed, and clears prior outcomes before repeating', async () => {
  const { api, open } = await setup(complete);
  const list = { commit: result.commit, fingerprint, pages: [], history: [] };
  const steps = [{ state: 'failed' as const, expected: 'Spieler öffnet Shop', observed: 'Menü fehlt' }];
  api.checkTeamJointResult.mockResolvedValueOnce(list).mockResolvedValueOnce({ ...list, history: [{
    ...result, source: 'manual', revision: 3, steps, id: 'check', checkedAt: stamp,
  }] });
  await open();
  await click(find('.joint-build'));
  expect(api.checkTeamJointResult).not.toHaveBeenCalled();
  await click(button('Linkfolge prüfen oder eigene Probe dokumentieren'));
  expect(text()).toContain('Branchloom startet kein Spiel');
  await edit('.joint-manual-step input', steps[0]!.expected);
  await edit('.joint-manual-step select', 'failed');
  await edit('.joint-manual-step label:nth-child(3) input', steps[0]!.observed);
  expect(button('Eigene Probe speichern')?.disabled).toBe(true);
  await click(find('.joint-checks .joint-consent input'));
  await click(button('Eigene Probe speichern'));
  expect(api.checkTeamJointResult).toHaveBeenLastCalledWith({ ...scope, memberId: owner, commit: result.commit,
    fingerprint, confirmed: true, action: 'manual', witnessed: true, steps });
  expect(text()).toContain('Abweichung beobachtet');
  await click(button('Für neuen Versuch übernehmen'));
  expect(find<HTMLInputElement>('.joint-manual-step input')?.value).toBe(steps[0]!.expected);
  expect(find<HTMLSelectElement>('.joint-manual-step select')?.value).toBe('open');
  expect(find<HTMLInputElement>('.joint-manual-step label:nth-child(3) input')?.value).toBe('');
  expect(button('Eigene Probe speichern')?.disabled).toBe(true);
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it('requires a chosen route, shows a distinct mobile break and keeps an earlier result tied to its source', async () => {
  const { api, open } = await setup(complete);
  const pages = ['login.html', 'menu.html'];
  const list = { commit: result.commit, fingerprint, pages, history: [] };
  const evidence = { ...result, source: 'route' as const, revision: 3, pages, id: 'check', checkedAt: stamp,
    desktop: ['visible' as const, 'visible' as const], mobile: ['missing-link' as const, 'skipped' as const] };
  api.checkTeamJointResult.mockResolvedValueOnce(list).mockResolvedValueOnce({ ...list, history: [
    evidence, { ...evidence, id: 'old', commit: 'a'.repeat(40) },
  ] });
  await open();
  await click(find('.joint-build'));
  await click(button('Linkfolge prüfen oder eigene Probe dokumentieren'));
  expect(button('Linkfolge prüfen')?.disabled).toBe(true);
  await edit('.joint-checks fieldset label:nth-of-type(2) select', pages[0]!);
  await edit('.joint-checks fieldset label:nth-of-type(3) select', pages[1]!);
  await click(button('Linkfolge prüfen'));
  expect(api.checkTeamJointResult).toHaveBeenLastCalledWith({ ...scope, memberId: owner, commit: result.commit,
    fingerprint, confirmed: true, action: 'route', pages });
  expect(text()).toContain('Mobil · Kein sichtbarer Link');
  expect(text()).toContain('Früherer Stand');
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

it('opens only on request, previews only the local contribution and binds explicit consent to one review', async () => {
  const { api, open } = await setup();
  expect(api.teamManagerCoordination).not.toHaveBeenCalled();
  await open();
  expect(api.teamManagerCoordination).toHaveBeenCalledExactlyOnceWith({ ...project, expectedMemberId: developer });
  expect(api.teamJointOverview).toHaveBeenCalledExactlyOnceWith(scope);
  expect(text()).toContain('1 von 2 Ergebnissen geteilt');
  expect(text()).toContain('Ada');
  expect(text()).toContain('Robin');
  expect(button('Zurückziehen')).toBeUndefined();
  expect(api.previewTeamJointShare).not.toHaveBeenCalled();
  await review();
  expect(api.previewTeamJointShare).toHaveBeenCalledExactlyOnceWith(target);
  expect(document.activeElement).toBe(find('.joint-focus'));
  expect(text()).toContain(mapping);
  expect(text()).toContain('legacy.json');
  expect(text()).toContain('Diese Datei wird in der Vorschau entfernt');
  expect(text()).toContain('24 Stunden');
  expect(send()?.disabled).toBe(true);
  await click(send());
  await agree();
  await click(button('Abbrechen'));
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
  api.previewTeamJointShare.mockResolvedValueOnce({ ...preview, approval: id(16) });
  await review();
  expect(send()?.disabled).toBe(true);
  await agree();
  const confirmation = pending<JointOverview>();
  api.confirmTeamJointShare.mockReturnValueOnce(confirmation.promise);
  await click(send());
  expect(send()?.disabled).toBe(true);
  await click(send());
  await tick();
  expect(api.confirmTeamJointShare).toHaveBeenCalledExactlyOnceWith({ ...target, selection, digest, approval: id(16), confirmed: true });
  await act(async () => confirmation.resolve(shared));
  expect(text()).not.toContain(mapping);
  expect(button('Zurückziehen')).toBeTruthy();
  expect(find('.joint-build')).toBeNull();
});

it('withdraws only the signed-in member’s exact contribution after confirmation, even during a project pause', async () => {
  const { api, open, render } = await setup(shared);
  await render({ board: { ...board, projectPauseState: 'paused' } });
  await open();
  expect(text()).toContain('Projekt pausiert');
  expect(document.querySelectorAll('.joint-part-status button')).toHaveLength(1);
  await click(button('Zurückziehen'));
  expect(text()).toContain('Bereits erstellte Kopien bleiben bestehen');
  await click(button('Abbrechen'));
  expect(api.withdrawTeamJointShare).not.toHaveBeenCalled();
  await click(button('Zurückziehen'));
  await click(button('Freigabe zurückziehen'));
  expect(api.withdrawTeamJointShare).toHaveBeenCalledExactlyOnceWith({ ...target, digest, selection, generation: 4, confirmed: true });
  expect(button('Dateien prüfen')?.disabled).toBe(true);
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it('lets only the owner prepare a separate checkout and opens exactly the displayed commit', async () => {
  const { api, open, render, onCard } = await setup(complete);
  await open();
  expect(api.prepareTeamJointResult).not.toHaveBeenCalled();
  await render({ board: { ...board, projectPauseState: 'requested' } });
  expect(button('Zusammenführen und prüfen')?.disabled).toBe(true);
  await render();
  await click(find('.joint-build'));
  const build = { ...scope, memberId: owner, fingerprint, confirmed: true };
  expect(api.prepareTeamJointResult).toHaveBeenCalledExactlyOnceWith(build);
  expect(text()).toContain('Keine Übernahme ins Projekt');
  expect(text()).toContain('JSON-Test bestanden');
  expect(text()).toContain('routes.json');
  expect(find('.joint-proof code:last-child')?.title).toBe(result.commit);
  expect(find('.joint-rows code')?.title).toBe(result.contributions[0]!.commit);
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  await render({ board: { ...board, projectPauseState: 'paused' } });
  expect(button('Ordner öffnen')?.disabled).toBe(true);
  await render();
  await click(button('Ordner öffnen'));
  expect(api.openTeamJointResult).toHaveBeenCalledExactlyOnceWith({ ...build, commit: result.commit });
  await click(button('Routen'));
  expect(onCard).toHaveBeenCalledExactlyOnceWith(id(7));
  expect(find('dialog')).toBeNull();
});

it('shows a failed combined test separately from verified file contents and hides the result after rights change', async () => {
  const { api, open } = await setup(complete);
  const detail = 'Ein Datensatz enthält kein Reiseziel.';
  api.prepareTeamJointResult.mockResolvedValueOnce({ ...result, fieldTest: { passed: false, rows: 2, fields: 1, detail } });
  await open();
  await click(find('.joint-build'));
  expect(text()).toContain(detail);
  expect(text()).not.toContain('JSON-Test bestanden');
  api.teamJointOverview.mockResolvedValue({ ...complete, owner: false });
  await tick();
  expect(find('.joint-result')).toBeNull();
  expect(find('.joint-build')).toBeNull();
  expect(text()).not.toContain('routes.json');
});

it('clears consent immediately when the signed-in member changes while a refresh is outstanding', async () => {
  const { api, open, render } = await setup();
  await open();
  await review();
  await agree();
  expect(send()?.disabled).toBe(false);
  const former = pending<JointOverview>(), current = pending<JointOverview>();
  api.teamJointOverview.mockReturnValueOnce(former.promise).mockReturnValueOnce(current.promise);
  await tick();
  await render({ memberId: owner });
  expect(api.teamJointOverview).toHaveBeenLastCalledWith({ ...scope, memberId: owner });
  expect(text()).not.toContain(mapping);
  expect(send()).toBeNull();
  await act(async () => current.resolve({ ...draft, memberId: owner, owner: true }));
  await act(async () => former.resolve(draft));
  expect(text()).toContain('Freigabe offen');
  expect(button('Dateien prüfen')).toBeUndefined();
  expect(button('Zurückziehen')).toBeTruthy();
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it('ignores a late file preview when switching groups and follows an updated direct group target', async () => {
  const { api, open, render } = await setup(draft, [group, other]);
  const late = pending<JointSharePreview>();
  api.previewTeamJointShare.mockReturnValueOnce(late.promise);
  await open();
  await review();
  const next = { ...draft, groupId: other.groupId, selection: 'f'.repeat(64), check: undefined,
    parts: draft.parts.map((part, i) => ({ ...part, runId: other.runs[i]!.runId!, cardId: other.cardIds[i]! })) };
  api.teamJointOverview.mockResolvedValue(next);
  await act(async () => {
    const field = find<HTMLSelectElement>('.joint-choice select')!;
    field.value = other.groupId;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => late.resolve(preview));
  expect(api.teamJointOverview).toHaveBeenLastCalledWith({ ...scope, groupId: other.groupId });
  expect(find('.joint-rows')?.textContent).toContain('Fahrzeiten');
  expect(text()).not.toContain(mapping);
  expect(send()).toBeNull();
  api.teamJointOverview.mockResolvedValue(draft);
  await render({ groupId: group.groupId });
  expect(api.teamJointOverview).toHaveBeenLastCalledWith(scope);
  expect(find('.joint-rows')?.textContent).toContain('Feldzuordnung');
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it.each([{ workspaceId: id(21) }, { projectId: id(22) }, { generation: 3 }, { selection: 'b'.repeat(64) }])(
  'never displays a mismatched preview %o and requires fresh consent after retry', async mismatch => {
    const { api, open } = await setup();
    api.previewTeamJointShare.mockResolvedValueOnce({ ...preview, ...mismatch });
    await open();
    await review();
    expect(find('[role=alert]')).toBeTruthy();
    expect(text()).not.toContain(mapping);
    expect(send()).toBeNull();
    await click(button('Neu laden'));
    await review();
    expect(send()?.disabled).toBe(true);
    expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
  });

it.each([{ canShare: false }, { generation: 5 }])('drops consent after a change to the local grant %o', async update => {
  const { api, open } = await setup();
  await open();
  await review();
  await agree();
  api.teamJointOverview.mockResolvedValue({ ...draft, parts: [{ ...draft.parts[0]!, ...update }, draft.parts[1]!] });
  await tick();
  expect(text()).not.toContain(mapping);
  expect(send()).toBeNull();
  if ('canShare' in update) {
    expect(text()).toContain('Recht fehlt');
    expect(button('Dateien prüfen')).toBeUndefined();
  }
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it('drops earlier consent on pause, requires a new decision after resuming and still allows cancellation', async () => {
  const { api, open, render } = await setup();
  await open();
  await review();
  await agree();
  await render({ board: { ...board, projectPauseState: 'paused' } });
  expect(send()?.disabled).toBe(true);
  await click(send());
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
  await render();
  expect(send()?.disabled).toBe(true);
  expect(find<HTMLInputElement>('.joint-consent input')?.checked).toBe(false);
  await agree();
  expect(send()?.disabled).toBe(false);
  await render({ board: { ...board, projectPauseState: 'requested' } });
  expect(button('Abbrechen')?.disabled).toBe(false);
  await click(button('Abbrechen'));
  expect(text()).not.toContain(mapping);
  expect(button('Dateien prüfen')?.disabled).toBe(true);
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it('clears a failed upload without surfacing private error details or retrying', async () => {
  const { api, open } = await setup();
  await open();
  await review();
  await agree();
  api.confirmTeamJointShare.mockRejectedValueOnce(new Error('HTTP 403 /private/fixture'));
  await click(send());
  expect(find('[role=alert]')?.textContent).toContain('Projektberechtigung');
  expect(text()).not.toContain('/private/fixture');
  expect(text()).not.toContain(mapping);
  await tick();
  expect(api.confirmTeamJointShare).toHaveBeenCalledOnce();
  expect(send()).toBeNull();
});

const silence = Error("Error invoking remote method 'studio:teamJointOverview': Error: Coordinator is unavailable.");
/** What a person can see in the window. Whatever waits out of sight does not count. */
const seen = (selector: string) => [...document.querySelectorAll('dialog ' + selector)].filter(node => !node.closest('[hidden]'));
const asking = () => seen('[role=status]').filter(line =>
  line.textContent === 'Gerade kommt keine Antwort. Branchloom fragt weiter nach. Angefangenes ist noch da.');

it.each(['teamManagerCoordination', 'teamJointOverview', 'neither'] as const)(
  'keeps the checked files and the consent out of sight until the team server answers again and sends nothing by itself (%s)', async silent => {
    const { api, open } = await setup();
    await open();
    await review();
    await agree();
    if (silent !== 'teamJointOverview') api.teamManagerCoordination.mockRejectedValue(silence);
    if (silent !== 'teamManagerCoordination') api.teamJointOverview.mockRejectedValue(silence);
    await tick(8_000);
    expect(asking()).toHaveLength(1);
    expect(seen('.joint-share, [role=alert]')).toHaveLength(0);
    expect(send()?.closest('[inert]')).toBeTruthy();
    api.teamManagerCoordination.mockResolvedValue({ ...project, groups: [group], proposals: [], canManage: false, canAnalyze: false, truncated: false });
    api.teamJointOverview.mockResolvedValue(draft);
    await tick(8_000);
    expect(asking()).toHaveLength(0);
    expect(seen('.joint-share')).toHaveLength(1);
    expect(send()?.closest('[inert]')).toBeNull();
    expect(find<HTMLInputElement>('.joint-consent input')?.checked).toBe(true);
    expect(send()?.disabled).toBe(false);
    expect(api.previewTeamJointShare).toHaveBeenCalledOnce();
    expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
  });

it.each([['arrived', shared], ['got lost', draft]] as const)('shows what the team server knows after a share that %s without an answer', async (outcome, known) => {
  const { api, open } = await setup();
  await open();
  await review();
  await agree();
  api.confirmTeamJointShare.mockRejectedValueOnce(silence);
  api.teamJointOverview.mockResolvedValue(known);
  await click(send());
  expect(asking()).toHaveLength(1);
  expect(seen('[role=alert]')).toHaveLength(0);
  await tick();
  expect(asking()).toHaveLength(0);
  expect(Boolean(send())).toBe(outcome === 'got lost');
  expect(Boolean(button('Zurückziehen'))).toBe(outcome === 'arrived');
  await tick(10_000);
  expect(api.confirmTeamJointShare).toHaveBeenCalledOnce();
});

it('keeps an earlier failure of the person in sight after the team server answers again', async () => {
  const { api, open } = await setup();
  api.previewTeamJointShare.mockRejectedValueOnce(Error(jointMessage.changed));
  await open();
  await review();
  await tick();
  expect(find('dialog [role=alert]')?.textContent).toContain(jointMessage.changed);
  api.teamJointOverview.mockRejectedValue(silence);
  await tick();
  expect(asking()).toHaveLength(1);
  expect(seen('[role=alert]')).toHaveLength(0);
  api.teamJointOverview.mockResolvedValue(draft);
  await tick();
  expect(asking()).toHaveLength(0);
  expect(seen('[role=alert]')[0]?.textContent).toContain(jointMessage.changed);
});

it.each(['teamManagerCoordination', 'teamJointOverview'] as const)('names the problem if %s never answered and shows the results once it does', async read => {
  const { api, open } = await setup();
  api[read].mockRejectedValue(silence);
  await open();
  await tick(8_000);
  expect(asking()).toHaveLength(0);
  expect(seen('[role=alert]')[0]?.textContent).toContain('Prüfe deine Verbindung und die Projektberechtigung.');
  expect(button('Neu laden')).toBeTruthy();
  if (read === 'teamJointOverview') api.teamJointOverview.mockResolvedValue(draft);
  else api.teamManagerCoordination.mockResolvedValue({ ...project, groups: [group], proposals: [], canManage: false, canAnalyze: false, truncated: false });
  await tick(8_000);
  expect(seen('[role=alert]')).toHaveLength(0);
  expect(seen('.joint-review')).toHaveLength(1);
});

it('clears the hidden files at once when the team server refuses the agreements', async () => {
  const { api, open } = await setup();
  await open();
  await review();
  api.teamManagerCoordination.mockRejectedValue(silence);
  await tick(8_000);
  expect(asking()).toHaveLength(1);
  api.teamManagerCoordination.mockRejectedValue(Error('Coordinator request failed (HTTP 403).'));
  await tick(8_000);
  expect(asking()).toHaveLength(0);
  expect(text()).not.toContain(mapping);
  expect(seen('[role=alert]')[0]?.textContent).toContain('Projektberechtigung');
  // A silence after the refusal brings nothing of it back, not even out of sight.
  api.teamManagerCoordination.mockRejectedValue(silence);
  await tick(8_000);
  expect(asking()).toHaveLength(0);
  expect(find('.joint-review')).toBeNull();
});

it.each(['selection', 'generation'])('drops withdrawal confirmation after a change of %s', async changed => {
  const { api, open } = await setup(shared);
  await open();
  await click(button('Zurückziehen'));
  api.teamJointOverview.mockResolvedValue({ ...shared, fingerprint: 'f'.repeat(64), ...(changed === 'selection'
    ? { selection: '7'.repeat(64) }
    : { parts: [{ ...shared.parts[0]!, generation: 5 }, shared.parts[1]!] }) });
  await tick();
  expect(button('Freigabe zurückziehen')).toBeUndefined();
  expect(button('Zurückziehen')).toBeTruthy();
  expect(api.withdrawTeamJointShare).not.toHaveBeenCalled();
});

it('discards the previous project while checking access and rejects a report for the wrong project', async () => {
  const { api, open, render } = await setup(complete);
  await open();
  await click(find('.joint-build'));
  expect(text()).toContain('routes.json');
  const incoming = pending<Awaited<ReturnType<StudioAPI['teamManagerCoordination']>>>();
  api.teamManagerCoordination.mockReturnValueOnce(incoming.promise);
  await render({ projectId: id(23), board: { ...board, projectName: 'Anderes Projekt' } });
  expect(text()).toContain('Anderes Projekt');
  expect(text()).not.toContain('routes.json');
  expect(find('.joint-open')).toBeNull();
  await act(async () => incoming.resolve({ ...project, groups: [group], canManage: true,
    canAnalyze: false, truncated: false, proposals: [] }));
  expect(find('[role=alert]')).toBeTruthy();
  expect(api.teamJointOverview).toHaveBeenCalledOnce();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it('does not silently replace a missing direct group with the first available group', async () => {
  const { api, open, render } = await setup();
  await render({ groupId: other.groupId });
  expect(button('Ergebnis öffnen')).toBeTruthy();
  await open();
  expect(text()).toContain('Absprache nicht mehr verfügbar');
  expect(api.teamJointOverview).not.toHaveBeenCalled();
  expect(find('.joint-review')).toBeNull();
});

it('takes an unconfirmed run back to its own card without fetching files or starting another run', async () => {
  const { api, open, onCard } = await setup(draft, [{ ...group, locked: true, state: 'blocked',
    detail: 'Rückmeldung fehlt.', runs: [group.runs[0]!, { ...group.runs[1]!, state: 'uncertain' }] }]);
  await open();
  expect(text()).toContain('Rückmeldung fehlt.');
  expect(find('.manager-next-step')?.textContent).toContain('Routen');
  await click(find('.manager-next-step button'));
  expect(onCard).toHaveBeenCalledExactlyOnceWith(id(7));
  expect(find('dialog')).toBeNull();
  expect(api.teamJointOverview).not.toHaveBeenCalled();
  expect(api.previewTeamJointShare).not.toHaveBeenCalled();
});

it('does not open a stale checkout and clears a displayed result when a contribution is withdrawn', async () => {
  const { api, open } = await setup(complete);
  await open();
  api.prepareTeamJointResult.mockResolvedValueOnce({ ...result, baseCommit: '9'.repeat(40) });
  await click(find('.joint-build'));
  expect(find('[role=alert]')).toBeTruthy();
  expect(find('.joint-open')).toBeNull();
  await click(button('Neu laden'));
  await click(find('.joint-build'));
  expect(find('.joint-open')).toBeTruthy();
  api.teamJointOverview.mockResolvedValue({ ...draft, memberId: owner, owner: true });
  await tick();
  expect(find('.joint-open')).toBeNull();
  expect(find('.joint-build')).toBeNull();
  expect(text()).not.toContain(mapping);
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
});

it.each([{ stale: true }, { locked: true }, { state: 'failed' as const }, { state: 'unchecked' as const }])(
  'keeps unready groups read-only %o', async update => {
    const { api, open } = await setup(draft, [{ ...group, ...update }]);
    await open();
    expect(find('.joint-wait')).toBeTruthy();
    expect(api.teamJointOverview).not.toHaveBeenCalled();
    expect(button('Dateien prüfen')).toBeUndefined();
    expect(find('.joint-build')).toBeNull();
  });

it('explains unavailable mixed results without requesting any member files', async () => {
  const detail = 'Lokale Projektläufe und Mitgliedsläufe lassen sich hier nicht gemeinsam prüfen.';
  const { api, open } = await setup(draft, [{ ...group, state: 'blocked', detail }]);
  await open();
  expect(text()).toContain(detail);
  expect(text()).not.toContain('bestanden');
  expect(api.teamJointOverview).not.toHaveBeenCalled();
  expect(api.previewTeamJointShare).not.toHaveBeenCalled();
});

it('shows the recorded local npm test with its commit instead of requesting member contributions', async () => {
  const detail = 'Der npm-Test am gemeinsamen Commit aller Karten war erfolgreich.';
  const combinedTest = { state: 'passed' as const, detail, head: 'a'.repeat(40), at: stamp };
  const { api, open } = await setup(draft, [{ ...group, check: undefined, detail, combinedTest }]);
  await open();
  expect(text()).toContain('npm-Test');
  expect(text()).not.toContain('Feldprüfung bestanden');
  expect(find('.joint-wait code')?.title).toBe(combinedTest.head);
  expect(api.teamJointOverview).not.toHaveBeenCalled();
});

it('keeps a legacy conflict neutral when there is no adoption or authority to retrieve files', async () => {
  const { api, open } = await setup(draft, [group, other]);
  api.teamJointOverview.mockRejectedValue(Error(jointMessage.conflict));
  api.reviewBaseHistory.mockResolvedValue({ projectId: project.projectId, entries: [], truncated: false });
  await open();
  expect(text()).toContain('Mitgliedsläufe');
  expect(text()).not.toContain('bestanden');
  expect(find('.joint-build, .joint-review')).toBeNull();
});

it('keeps the permission switch separate from file consent and guards it with the member role revision', async () => {
  const { api, root } = await setup();
  const saved = vi.fn();
  const render = (canShareResult: boolean, roleRevision = member.roleRevision) =>
    act(async () => root.render(<TeamShareSwitch {...project} memberId={owner}
      member={{ ...member, canShareResult, roleRevision }} onSaved={saved} />));
  await render(false);
  const control = find<HTMLButtonElement>('[role=switch]')!;
  expect(control.getAttribute('aria-checked')).toBe('false');
  const pendingGrant = pending<boolean>();
  api.setTeamResultSharing.mockReturnValueOnce(pendingGrant.promise);
  await click(control);
  expect(control.disabled).toBe(true);
  await click(control);
  const request = { ...project, memberId: owner, targetId: developer, expectedRoleRevision: member.roleRevision };
  expect(api.setTeamResultSharing).toHaveBeenCalledExactlyOnceWith({ ...request, grant: true });
  await act(async () => pendingGrant.resolve(true));
  expect(saved).toHaveBeenCalledOnce();
  await render(true, 8);
  expect(control.getAttribute('aria-checked')).toBe('true');
  api.setTeamResultSharing.mockRejectedValueOnce(new Error('private-error'));
  await click(control);
  expect(api.setTeamResultSharing).toHaveBeenLastCalledWith({ ...request, expectedRoleRevision: 8, grant: false });
  expect(find('[role=alert]')?.textContent).toContain('Freigabe nicht bestätigt');
  expect(control.getAttribute('aria-checked')).toBe('true');
  expect(saved).toHaveBeenCalledTimes(2);
  expect(api.previewTeamJointShare).not.toHaveBeenCalled();
  expect(api.confirmTeamJointShare).not.toHaveBeenCalled();
});

it('keeps actionable, safe Electron errors through background refresh without rendering arbitrary exception text', async () => {
  const { api, open } = await setup();
  const safe = 'Die Läufe oder Freigaben haben sich geändert. Bitte neu laden.';
  const ipc = "Error invoking remote method 'studio:previewTeamJointShare': Error: ";
  api.previewTeamJointShare.mockRejectedValueOnce(Error(ipc + safe)).mockRejectedValueOnce(Error(ipc + safe + ' Vorschau privat'));
  await open();
  await review();
  expect(find('[role=alert]')?.textContent).toContain(safe);
  await tick(10_000);
  expect(find('[role=alert]')?.textContent).toContain(safe);
  expect(api.previewTeamJointShare).toHaveBeenCalledOnce();
  await click(button('Neu laden'));
  await review();
  expect(text()).not.toContain('privat');
  expect(text()).not.toContain('studio:');
  expect(text()).toContain('konnte nicht bestätigt werden');
});

const notice = { id: id(22), groupId: group.groupId, revision: group.revision, selection, expiresAt: stamp };
it('allows cancelling the device check even after the selected agreement disappears', async () => {
  const { api, open } = await setup(complete, []);
  api.teamJointWatch.mockResolvedValue({ ...notice, state: 'waiting' });
  await tick();
  await open();
  expect(text()).toContain('keine bestätigte Absprache');
  api.teamJointWatch.mockResolvedValue(null);
  await click(button('Prüfung abbrechen'));
  expect(api.cancelTeamJointCheck).toHaveBeenCalledExactlyOnceWith({ ...project, memberId: owner, id: notice.id });
  expect(button('Prüfung abbrechen')).toBeUndefined();
  expect(api.prepareTeamJointResult).not.toHaveBeenCalled();
});

it('requires a new opt-in after a changed generation or a pause and never schedules a second time on refresh', async () => {
  const earlier = { ...draft, owner: true, memberId: owner };
  const { api, open, render } = await setup(earlier);
  await open();
  await click(button('Bei letzter Freigabe prüfen …'));
  const ready = () => button('Einmalige Prüfung erlauben');
  expect(ready()).toBeTruthy();
  api.teamJointOverview.mockResolvedValue({ ...earlier, parts: [{ ...earlier.parts[0]!, generation: 7 }, earlier.parts[1]!] });
  await tick();
  expect(ready()).toBeUndefined();
  await click(button('Bei letzter Freigabe prüfen …'));
  await render({ board: { ...board, projectPauseState: 'paused' } });
  await render();
  expect(ready()).toBeUndefined();
  expect(api.scheduleTeamJointCheck).not.toHaveBeenCalled();
  await click(button('Bei letzter Freigabe prüfen …'));
  api.teamJointWatch.mockResolvedValue({ ...notice, state: 'waiting' });
  await click(ready());
  await tick();
  expect(api.scheduleTeamJointCheck).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: owner,
    selection, generations: [7, 0], confirmed: true });
  expect(text()).toContain('Prüfung vorgemerkt');
});

it('reads an automatic check locally and shares its receipt only after a separate confirmation', async () => {
  const { api, open } = await setup(complete);
  const report = { outcome: 'fields-passed' as const, commit: result.commit, sharedAt: stamp, checkedAt: stamp };
  api.teamJointWatch.mockResolvedValue({ ...notice, state: 'completed', fingerprint });
  api.publishTeamJointReport.mockResolvedValue({ ...complete, report });
  await tick();
  await open();
  await click(button('Prüfbericht ansehen'));
  const request = { ...scope, memberId: owner, fingerprint, confirmed: true };
  expect(api.prepareTeamJointResult).toHaveBeenCalledExactlyOnceWith({ ...request, localOnly: true });
  await click(button('Prüfbericht teilen …'));
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
  await click(button('Mit Team teilen'));
  expect(api.publishTeamJointReport).toHaveBeenCalledExactlyOnceWith({ ...request, commit: result.commit });
  expect(text()).toContain('Prüfbericht mit dem Team geteilt');
  expect(text().match(/JSON-Test bestanden/g)).toHaveLength(1);
  expect(find('.joint-shared-report')).toBeNull();
  expect(button('Prüfbericht teilen …')).toBeUndefined();
  api.teamJointOverview.mockResolvedValue({ ...complete, report: { ...report, commit: 'e'.repeat(40) } });
  await tick();
  expect(find('.joint-receipt')).toBeNull();
  expect(find('.joint-shared-report')?.textContent).toContain('eeeeeeee');
});

it('shows a reported outcome to the second person without fetching or opening any files', async () => {
  const report = { outcome: 'fields-failed' as const, commit: result.commit, sharedAt: stamp, checkedAt: stamp };
  const { api, open } = await setup({ ...shared, report });
  await open();
  expect(text()).toContain('Vom Owner gemeldet · JSON-Test fehlgeschlagen');
  expect(text()).not.toContain(mapping);
  expect(find('.joint-files')).toBeNull();
  expect(find('.joint-build')).toBeNull();
  expect(api.prepareTeamJointResult).not.toHaveBeenCalled();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  api.teamJointOverview.mockResolvedValue(draft);
  await tick();
  expect(text()).not.toContain('Vom Owner gemeldet');
});

it('counts each reported agreement once and opens the newest reported pair, rechecking it before display', async () => {
  const { api, render, open } = await setup(draft, [other, group]);
  const updated = { ...board, cards: board.cards.map(card => ({ ...card, coordination: { ...card.coordination!,
    reportSharedAt: card.coordination?.id === group.groupId ? stamp : '2026-03-10T08:00:00Z' } })) };
  await render({ board: updated });
  expect(find('.joint-watch-label')?.textContent).toContain('2 Prüfberichte');
  expect(api.teamJointOverview).not.toHaveBeenCalled();
  await open();
  expect(api.teamJointOverview).toHaveBeenCalledExactlyOnceWith(scope);
  expect(find('.joint-shared-report')).toBeNull();
  expect(text()).not.toContain('Vom Owner gemeldet');
  expect(text()).toContain('Feldzuordnung');
  // Both source IDs share seven leading characters. The two visible numbers must still identify different cards.
  const rows = [...document.querySelectorAll('.joint-rows li')];
  expect(rows.map(row => row.querySelector('span[title]')?.textContent)).toEqual(['#00000006', '#00000007']);
  expect(rows.map(row => row.querySelector('span[title]')?.getAttribute('title'))).toEqual(group.cardIds);
});

const adopted = {
  revision: 3, commit: 'e'.repeat(40), adoptedAt: stamp, groupId: group.groupId, groupRevision: group.revision,
  sources: group.runs.map(run => ({ cardId: run.cardId, runId: run.runId! })),
};

it('shows the exact historical receipt when a switch retired this selection and keeps the current base separate', async () => {
  const { api, open, onCard } = await setup();
  api.teamJointOverview.mockRejectedValue(Error(jointMessage.conflict));
  api.reviewBaseHistory.mockResolvedValue({ projectId: project.projectId, entries: [adopted], truncated: false });
  api.teamAgentSetup.mockResolvedValue({ kind: 'commit', revision: 4, localCommit: baseCommit, commit: baseCommit,
    ready: true, checkoutPath: '/fixture/current', canManage: false });
  await open();
  expect(api.reviewBaseHistory).toHaveBeenCalledExactlyOnceWith({ ...project, expectedMemberId: developer });
  expect(text()).toContain('Als Projektstand übernommen');
  expect(text()).toContain(adopted.commit.slice(0, 12));
  expect(text()).toContain(baseCommit.slice(0, 10));
  expect(find('.joint-review, .joint-branch, .joint-build, .joint-error')).toBeNull();
  await tick(16_000);
  expect(api.teamJointOverview).toHaveBeenCalledOnce();
  await click(find('.review-base-accepted .joint-actions button'));
  expect(onCard).toHaveBeenCalledWith(adopted.sources[0]!.cardId);
});

it.each([
  { groupId: id(90) }, { groupRevision: 9 },
  { sources: adopted.sources.map(s => ({ ...s, runId: id(88) })) },
  { sources: adopted.sources.map((s, i) => ({ ...s, runId: adopted.sources[1 - i]!.runId })) },
])('never matches a different agreement or a reused card by title or id alone (%j)', async mismatch => {
  const { api, open } = await setup();
  api.teamJointOverview.mockRejectedValue(Error(jointMessage.conflict));
  api.reviewBaseHistory.mockResolvedValue({ projectId: project.projectId, entries: [{ ...adopted, ...mismatch }], truncated: false });
  await open();
  expect(text()).not.toContain('Als Projektstand übernommen');
  expect(text()).toContain(jointMessage.conflict);
  expect(api.teamAgentSetup).not.toHaveBeenCalled();
});

it('does not request past switches to recover a revoked membership', async () => {
  const { api, open } = await setup();
  api.teamJointOverview.mockRejectedValue(Error('HTTP 403'));
  await open();
  expect(api.reviewBaseHistory).not.toHaveBeenCalled();
  expect(text()).toContain('Projektberechtigung');
});

it('retains the open peer confirmation if the adoption receipt arrives before the setup poll', async () => {
  const { api, open } = await setup({
    ...shared, report: { outcome: 'fields-passed', checkedAt: stamp, sharedAt: stamp, commit: adopted.commit },
    parts: shared.parts.map(p => ({ ...p, branchConsent: { granted: true, revision: 1 } })),
  });
  const oldSetup = { kind: 'commit' as const, revision: 2, localCommit: baseCommit, commit: baseCommit,
    ready: true, checkoutPath: '/fixture/old', canManage: false };
  const switched = { ...oldSetup, revision: 3, commit: adopted.commit, ready: false };
  const late = pending<typeof switched>();
  const useLocalReviewBase = vi.fn().mockResolvedValue({ ...switched, ready: true, checkoutPath: '/fixture/new',
    localCommit: adopted.commit });
  Object.assign(api, {
    setJointBranchConsent: vi.fn(), prepareReviewBase: vi.fn(), stageReviewBase: vi.fn(),
    promoteReviewBase: vi.fn(), setReviewBaseSharing: vi.fn(), useLocalReviewBase,
    reviewBaseSharing: vi.fn().mockResolvedValue({ commit: adopted.commit, baseCommit, baseRevision: 2,
      peerId: owner, mine: true, peer: true, staged: true, revision: 1, seal: 'd'.repeat(64), expiresAt: stamp }),
  });
  api.teamAgentSetup.mockReturnValueOnce(late.promise).mockResolvedValue(switched);
  api.reviewBaseHistory.mockResolvedValue({ projectId: project.projectId, entries: [adopted], truncated: false });
  await open();
  expect(api.teamAgentSetup).toHaveBeenCalledExactlyOnceWith({ ...project, expectedMemberId: developer });
  api.teamJointOverview.mockRejectedValue(Error(jointMessage.conflict));
  await tick();
  await click(find('.team-setup-local'));
  expect(find('.team-setup-confirm-local')).not.toBeNull();
  await act(async () => late.resolve(switched));
  await tick();
  expect(find('.team-setup-confirm-local')).not.toBeNull();
  await click(find('.team-setup-confirm-local'));
  expect(useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({
    ...project, memberId: developer, confirmed: true, commit: adopted.commit, expectedRevision: 3,
  });
  expect(text()).toContain('Arbeitskopie bereit');
});
