// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardChecks } from '../../src/renderer/components/CardChecks';
import type { CardSpecialistPreview } from '../../src/shared/card-specialists';
import { specialistErrors } from '../../src/shared/card-specialists';
import type { AgentPreset, Card, StudioAPI } from '../../src/shared/types';

const stamp = '2026-03-25T10:00:00.000Z';
const card: Card = { id: 'abcdef-card', projectId: 'demo', columnId: 'todo', title: 'Artikel', description: 'Private scope',
  priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp,
  archivedAt: null, assigneeMemberId: null };
const scope = { projectId: card.projectId, cardId: card.id };
const disabled: CardSpecialistPreview = { ...scope, roles: [], revision: 0, fingerprint: 'empty', paused: false,
  attempts: 0, limit: 3, reviewers: [], findings: [], opinion: null };
const agents: AgentPreset[] = ['worker', 'reviewer'].map(id =>
  ({ id, name: id, kind: 'codex', command: 'codex', args: [], enabled: true, model: null }));
const finding = { role: 'qa' as const, state: 'attention' as const, observation: 'Ein Fehler bei der Browser-QA.',
  source: 'Browserbericht', question: 'Welche Route meldet den Fehler?' };
const enabled: CardSpecialistPreview = { ...disabled, fingerprint: 'first', revision: 1, roles: ['qa'], findings: [finding],
  reviewers: [{ id: 'reviewer', name: 'Isolated', model: 'test-model', approval: 'first-approval' }] };
const reviewed: CardSpecialistPreview = { ...enabled, attempts: 1, reviewers: [], opinion: { reviewerName: 'Isolated',
  role: 'qa', model: 'test-model', observation: 'Der Stand der Prüfung ist offen.', question: 'Welche Aktion fehlt noch?', finishedAt: stamp } };
const consent = '[data-specialist-consent]';
const start = '[data-specialist-start]';
const open = '.card-check-trigger';
const tab = '[data-check=specialists]';
const draftButton = '.card-check-draft button.primary-button';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function setup(initial = enabled) {
  let snapshot = initial;
  const api = {
    cardProofReview: vi.fn<StudioAPI['cardProofReview']>().mockResolvedValue({
      state: 'missing', observation: 'Ohne Beleg.', question: null, fingerprint: 'proof',
    }),
    cardSpecialists: vi.fn<StudioAPI['cardSpecialists']>().mockImplementation(async () => snapshot),
    setCardSpecialists: vi.fn<StudioAPI['setCardSpecialists']>().mockImplementation(async () => snapshot = enabled),
    startCardSpecialists: vi.fn<StudioAPI['startCardSpecialists']>().mockImplementation(async () => snapshot = reviewed),
    stopCardSpecialists: vi.fn<StudioAPI['stopCardSpecialists']>().mockResolvedValue(undefined),
    startVisualCheck: vi.fn(), startSession: vi.fn(), runCardQa: vi.fn(), checkCardDisclosure: vi.fn(),
    cardQaReports: vi.fn().mockResolvedValue([]), previewVisualCheck: vi.fn(),
    apiContractOverview: vi.fn(), apiContractLiveChecks: vi.fn(), checkApiContractEndpoint: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const prototype = HTMLDialogElement.prototype;
  const stubDialog = !prototype.showModal;
  if (stubDialog) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    if (stubDialog) { Reflect.deleteProperty(prototype, 'showModal'); Reflect.deleteProperty(prototype, 'close'); }
  };
  const draft = vi.fn(), openQa = vi.fn();
  const render = async (paused = false) => act(async () => root.render(<CardChecks key={card.id} card={card} agents={agents}
    agentId="worker" paused={paused} onDraft={draft} onOpenQa={openQa} hasPrompt />));
  await render();
  const node = (selector: string) => {
    const item = host.querySelector<HTMLInputElement>(selector);
    expect(item, selector).not.toBeNull();
    return item!;
  };
  const click = async (selector: string) => act(async () => node(selector).click());
  const change = (next: CardSpecialistPreview) => { snapshot = next; };
  return { api, click, node, change, host, render, draft, openQa };
}

it('opts in locally per project and inspects selected roles on future opens without launching checks', async () => {
  vi.useFakeTimers();
  const { click, host, node, api, change } = await setup(disabled);
  await click(open);
  expect(node(open).textContent).toContain('Fachprüfung');
  expect(node(tab).getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelectorAll('input[data-role]')).toHaveLength(4);
  expect(host.querySelector('input:checked')).toBeNull();
  expect(host.querySelector(start)).toBeNull();
  await click('input[data-role=qa]');
  expect(api.setCardSpecialists).toHaveBeenCalledExactlyOnceWith({ ...scope, roles: ['qa'], expectedRevision: 0 });
  expect(node(consent).checked).toBe(false);
  expect(node(start).disabled).toBe(true);
  await click('.card-check-dialog header button');
  expect(node(open).textContent).toContain('1 offen');
  change({ ...enabled, findings: [{ ...finding, state: 'recorded', question: null }] });
  await act(async () => { vi.advanceTimersByTime(20_000); });
  expect(node(open).textContent).not.toContain('offen');
  await click(open);
  expect(node(tab).getAttribute('aria-pressed')).toBe('true');
  for (const action of [api.startCardSpecialists, api.startSession, api.startVisualCheck, api.runCardQa, api.checkCardDisclosure])
    expect(action).not.toHaveBeenCalled();
});

it('requires a new deliberate approval for changed facts, sends no source text and keeps model advice display-only', async () => {
  const { host, api, node, click, change, draft } = await setup();
  await click(open);
  expect(host.textContent).toContain('Kosten');
  expect(node(start).disabled).toBe(true);
  await click(consent);
  expect(node(start).disabled).toBe(false);
  change({ ...enabled, fingerprint: 'second', reviewers: [{ ...enabled.reviewers[0]!, approval: 'new-approval' }] });
  await click('[aria-label="Prüfstand aktualisieren"]');
  expect(node(consent).checked).toBe(false);
  expect(node(start).disabled).toBe(true);
  await click(consent);
  await click(start);
  expect(api.startCardSpecialists).toHaveBeenCalledExactlyOnceWith({ ...scope, reviewerId: 'reviewer', approval: 'new-approval', confirmed: true });
  expect(host.textContent).toContain(reviewed.opinion!.question);
  expect(host.querySelector(start)).toBeNull();
  expect(draft).not.toHaveBeenCalled();
  await click('[data-question=qa]');
  expect(document.activeElement).toBe(node('.card-check-draft select'));
  expect(node('.card-check-draft').textContent).toContain(finding.question);
  await click(draftButton);
  expect(draft).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(finding.observation + '\n' + finding.question), 'worker');
  expect(draft.mock.calls[0]![0]).not.toContain(reviewed.opinion!.question);
  expect(api.startSession).not.toHaveBeenCalled();
});

it('rechecks the selected source on draft transfer, rejects changed facts and hides findings during a pause', async () => {
  const { node, click, draft, host, render, change } = await setup();
  await click(open);
  await click('[data-question=qa]');
  change({ ...enabled, fingerprint: 'new' });
  await click(draftButton);
  expect(draft).not.toHaveBeenCalled();
  expect(node('[role=alert]').textContent).toContain('nicht bestätigt');
  expect(host.querySelector(draftButton)).toBeNull();
  await render(true);
  expect(host.textContent).not.toContain(finding.observation);
  expect(host.querySelector(start)).toBeNull();
  expect(host.textContent).toContain('angehalten');
});

it('keeps stop reachable during a model request and never shows CLI failure text', async () => {
  const { node, click, host, api } = await setup();
  let reject!: (error: Error) => void;
  api.startCardSpecialists.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  await click(open);
  await click(consent);
  await click(start);
  expect(document.activeElement).toBe(node('.card-check-working button'));
  expect(node('[data-check=design]').disabled).toBe(true);
  await click('.card-check-working button');
  expect(api.stopCardSpecialists).toHaveBeenCalledExactlyOnceWith(card.id);
  await act(async () => reject(new Error('private-error ' + specialistErrors.cancelled)));
  expect(host.textContent).toContain(specialistErrors.cancelled);
  expect(document.activeElement).toBe(node('[role=alert]'));
  expect(host.textContent).not.toContain('private-error');
  expect(node(consent).checked).toBe(false);
  expect(node('[data-check=design]').disabled).toBe(false);
});

it('revokes consent across pauses and focuses the resulting advice after a real asynchronous transition', async () => {
  const { click, node, render, api } = await setup();
  await click(open);
  await click(consent);
  await render(true);
  await render(false);
  expect(node(consent).checked).toBe(false);
  let resolve!: (value: CardSpecialistPreview) => void;
  api.startCardSpecialists.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
  await click(consent);
  await click(start);
  await act(async () => resolve(reviewed));
  expect(document.activeElement).toBe(node('.specialist-opinion'));
});

it('keeps the paid action separate from preparing a local follow-up', async () => {
  const { node, click, host, api } = await setup();
  await click(open);
  await click(consent);
  await click('[data-question=qa]');
  expect(host.querySelector(start)).toBeNull();
  expect(node('[data-question=qa]').getAttribute('aria-expanded')).toBe('true');
  await click('[data-question=qa]');
  expect(host.querySelector(draftButton)).toBeNull();
  expect(node(consent).checked).toBe(false);
  expect(api.startCardSpecialists).not.toHaveBeenCalled();
});

it('returns keyboard focus to the card action when the modal is dismissed', async () => {
  const { click, node, host } = await setup();
  await click(open);
  node('[data-role=qa]').focus();
  await act(async () => { node('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(host.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(node(open));
});

it('stops a pending request on card unmount and discards a late answer', async () => {
  const { api, click } = await setup();
  let resolve!: (value: CardSpecialistPreview) => void;
  api.startCardSpecialists.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
  await click(open);
  await click(consent);
  await click(start);
  await cleanup!();
  cleanup = undefined;
  expect(api.stopCardSpecialists).toHaveBeenCalledExactlyOnceWith(card.id);
  await act(async () => resolve(reviewed));
});

it('opens the exact design source and refuses to fall through to an unrelated image', async () => {
  const design: CardSpecialistPreview = { ...enabled, roles: ['design'], findings: [
    { ...finding, role: 'design', reportId: 'missing-capture' },
  ] };
  const { api, click, host, node } = await setup(design);
  api.cardQaReports.mockResolvedValue([{ ...scope, id: 'other', screenshotAvailable: true }]);
  await click(open);
  await click('.specialist-actions button');
  expect(node('[data-check=design]').getAttribute('aria-pressed')).toBe('true');
  expect(host.textContent).toContain('Die gewählte Aufnahme fehlt');
  expect(api.previewVisualCheck).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

async function contractFixture(url = 'http://127.0.0.1:4123/api/stock') {
  const active: CardSpecialistPreview = { ...enabled, roles: ['architecture'], findings: [
    { ...finding, role: 'architecture', observation: 'Text statt Zahl', contract: { revision: 3, checkId: 'original' } },
  ] };
  const view = await setup(active);
  const { api, click, node } = view;
  const report = { id: 'original', projectId: scope.projectId, revision: 3, fingerprint: 'version', current: true, url };
  api.apiContractOverview.mockResolvedValue({
    bindings: [{ cardId: scope.cardId, revision: 3, current: true, fingerprint: 'version' }],
    versions: [{ projectId: scope.projectId, revision: 3, fingerprint: 'version', draft: {
      path: '/api/stock', response: 'object', fields: [{ name: 'stock', type: 'number', required: true }], error: { status: 404 },
    } }],
  });
  api.apiContractLiveChecks.mockResolvedValue([report]);
  await click(open);
  expect(api.apiContractOverview).not.toHaveBeenCalled();
  await click('.specialist-contract summary');
  await act(async () => { node('.specialist-contract').dispatchEvent(new Event('toggle')); });
  return { ...view, active, report };
}

it('opens the bound contract in place and updates the current finding only after an explicit local recheck', async () => {
  const { api, node, click, active, report, change, host } = await contractFixture();
  expect(node('.specialist-contract').textContent).toContain('Zahl · Pflichtfeld');
  expect(node('.specialist-contract').textContent).toContain(report.url);
  expect(api.checkApiContractEndpoint).not.toHaveBeenCalled();
  await click(consent);
  api.checkApiContractEndpoint.mockImplementationOnce(async () => {
    api.apiContractLiveChecks.mockResolvedValue([{ ...report, id: 'corrected' }]);
    change({ ...active, fingerprint: 'new', findings: [{ ...active.findings[0]!, state: 'recorded',
      contract: { revision: 3, checkId: 'corrected' }, observation: 'Die lokale Antwort passt.', question: null }] });
  });
  await click('.specialist-contract button');
  expect(document.activeElement).toBe(node('.specialist-contract summary'));
  expect(api.checkApiContractEndpoint).toHaveBeenCalledExactlyOnceWith({
    projectId: scope.projectId, revision: 3, baseUrl: 'http://127.0.0.1:4123',
  });
  expect(host.textContent).toContain('Die lokale Antwort passt.');
  expect(node(consent).checked).toBe(false);
  expect(host.querySelector('[data-question=architecture]')).toBeNull();
  expect(api.startCardSpecialists).not.toHaveBeenCalled();
});

it('does not re-target a newer report while the local endpoint address is open', async () => {
  const { api, click, report, host } = await contractFixture();
  api.apiContractLiveChecks.mockResolvedValue([{ ...report, id: 'other', url: 'http://127.0.0.1:9999/api/stock' }]);
  await click('.specialist-contract button');
  expect(api.checkApiContractEndpoint).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Aktualisiere die Fachprüfung');
  expect(host.textContent).not.toContain('9999');
});

it.each(['https://outside.invalid/api/stock', 'http://127.0.0.1:1234/api/other', 'http://127.0.0.1:1234/api/stock?secret=value'])(
  'hides addresses outside the saved scope and never calls %s', async url => {
    const { api, host } = await contractFixture(url);
    expect(api.checkApiContractEndpoint).not.toHaveBeenCalled();
    expect(host.querySelector('.specialist-contract button')).toBeNull();
    expect(host.textContent).not.toContain(url);
    expect(host.textContent).toContain('Aktualisiere die Fachprüfung');
  });
