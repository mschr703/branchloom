// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardChecks } from '../../src/renderer/components/CardChecks';
import type { CardProofCheck, VisualCheckPreview } from '../../src/shared/card-checks';
import type { AgentPreset, Card, CardQaReport, StudioAPI } from '../../src/shared/types';

const stamp = '2026-01-02T10:00:00.000Z';
const card: Card = { id: 'abcdef-card', projectId: 'demo', columnId: 'todo', title: 'Navigation', description: '',
  priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp,
  archivedAt: null, assigneeMemberId: null };
const agents: AgentPreset[] = ['first', 'second', 'author'].map(id =>
  ({ id, name: id, kind: 'codex', command: 'codex', args: [], enabled: true, model: 'test-model' }));
const proof: CardProofCheck = { state: 'missing', observation: 'Ein Prüfbericht fehlt.', question: 'Welches Ergebnis liegt vor?',
  fingerprint: 'a'.repeat(64) };
const source = { cardId: card.id, reportId: '12345678-report' };
const report: CardQaReport = { id: source.reportId, cardId: card.id, projectId: card.projectId,
  requestedUrl: 'http://localhost/private', finalUrl: null, startedAt: stamp, endedAt: stamp, status: 'passed',
  diagnostics: [], pageCheck: 'complete', pageObservations: [], note: null, screenshotAvailable: true,
  viewportWidth: 390, viewportHeight: 844, gitEvidence: null };
const preview: VisualCheckPreview = { ...source, image: 'data:image/png;base64,QQ==', width: 390, height: 844,
  endedAt: stamp, stale: false, paused: false, attempts: 0, limit: 3, result: null, linkedAgentId: 'author',
  reviewers: [{ id: 'first', name: 'Current profile', model: 'review-v2', approval: 'approval-1' },
    { id: 'second', name: 'second', model: 'test-model', approval: 'approval-2' }] };
const result = { reviewerId: 'second', reviewerName: 'second', model: 'test-model', finishedAt: stamp,
  observation: 'Die Überschrift ist abgeschnitten.', question: 'Wie soll der Titel auf kleinen Geräten umbrechen?' };
const reviewed = { ...preview, result, attempts: 1 };

function pending<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let cleanup: () => Promise<void>;
afterEach(async () => {
  await cleanup?.();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(options: { focusReportId?: string; hasPrompt?: boolean } = {}) {
  const api = {
    cardProofReview: vi.fn<StudioAPI['cardProofReview']>().mockResolvedValue(proof),
    cardQaReports: vi.fn<StudioAPI['cardQaReports']>().mockResolvedValue([report]),
    previewVisualCheck: vi.fn<StudioAPI['previewVisualCheck']>().mockResolvedValue(preview),
    startVisualCheck: vi.fn<StudioAPI['startVisualCheck']>().mockResolvedValue(reviewed),
    stopVisualCheck: vi.fn<StudioAPI['stopVisualCheck']>().mockResolvedValue(undefined),
    startSession: vi.fn(), runCardQa: vi.fn(),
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
  const render = async (item = card) => act(async () => root.render(<CardChecks {...options} key={item.id} card={item}
    agents={agents} agentId="first" paused={false} onDraft={draft} onOpenQa={openQa} />));
  const click = async (selector: string) => {
    const node = host.querySelector<HTMLElement>(selector);
    expect(node, selector).not.toBeNull();
    await act(async () => node!.click());
  };
  const choose = async (value: string) => {
    const select = host.querySelector<HTMLOptionElement>(`select option[value="${value}"]`)!.parentElement as HTMLSelectElement;
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const open = () => click('[aria-haspopup="dialog"]');
  const design = async () => { await open(); await click('[data-check="design"]'); };
  const consent = () => host.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!;
  const start = () => host.querySelector<HTMLButtonElement>('.card-check-start')!;
  const begin = async () => { await design(); await choose('second'); await click('dialog input'); await click('.card-check-start'); };
  await render();
  return { host, api, draft, openQa, click, choose, render, open, design, consent, start, begin };
}

it('inspects the full image locally without granting consent or running a model', async () => {
  const { api, design, click, host, consent, start } = await setup();
  await design();
  await click('[aria-label="Bild vergrößern"]');
  expect(host.querySelector('[data-zoomed=true]')?.getAttribute('tabindex')).toBe('0');
  await click('[aria-label="Ganzes Bild anzeigen"]');
  expect(host.querySelector('[data-zoomed=true]')).toBeNull();
  expect(consent().checked).toBe(false);
  expect(start().disabled).toBe(true);
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('reads evidence locally, rechecks it and copies the question only to the selected draft', async () => {
  const { host, api, open, click, choose, draft } = await setup();
  expect(api.cardProofReview).not.toHaveBeenCalled();
  await open();
  expect(api.cardProofReview).toHaveBeenCalledExactlyOnceWith(card.id);
  expect(host.querySelector('[role="status"]')?.textContent).toContain(proof.observation);
  expect(host.textContent).toContain(proof.question);
  expect(draft).not.toHaveBeenCalled();
  await choose('author');
  await click('.card-check-draft button');
  expect(api.cardProofReview).toHaveBeenCalledTimes(2);
  expect(draft).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`#abcdef\n${proof.observation}\n${proof.question}`), 'author');
  expect(host.querySelector('dialog')).toBeNull();
  for (const fn of [api.cardQaReports, api.previewVisualCheck, api.startVisualCheck, api.startSession, api.runCardQa])
    expect(fn).not.toHaveBeenCalled();
});

it('limits automatic refresh to local evidence and ignores a late reply from an earlier read', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const { api, host, click, open } = await setup();
  const earlier = pending<CardProofCheck>();
  api.cardProofReview.mockReturnValueOnce(earlier.promise);
  await open();
  await click('dialog input');
  await act(async () => earlier.resolve({ ...proof, observation: 'Obsolete', fingerprint: 'old' }));
  expect(host.textContent).toContain(proof.observation);
  expect(host.textContent).not.toContain('Obsolete');
  await click('dialog header button');
  const reads = api.cardProofReview.mock.calls.length;
  await act(async () => { vi.advanceTimersByTime(8_000); });
  expect(api.cardProofReview.mock.calls.length).toBeGreaterThan(reads);
  expect(api.cardQaReports).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('declines to draft a local question if the fingerprint changed while the dialog was open', async () => {
  const { api, host, open, click, draft } = await setup();
  await open();
  api.cardProofReview.mockResolvedValue({ ...proof, state: 'documented', question: null, fingerprint: 'b'.repeat(64) });
  await click('.card-check-draft button');
  expect(draft).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelector('.card-check-draft')).toBeNull();
});

it('shows the profile name and model bound to consent even when the board snapshot is out of date', async () => {
  const { host, design } = await setup();
  await design();
  const label = host.querySelector('option[value="first"]')!.textContent;
  expect(label).toContain('Current profile');
  expect(label).toContain('review-v2');
  expect(label).not.toContain('test-model');
});

it('opens Browser QA only on request when no saved image exists', async () => {
  const { api, design, click, openQa, host } = await setup();
  api.cardQaReports.mockResolvedValue([]);
  await design();
  expect(openQa).not.toHaveBeenCalled();
  await click('.card-check-answer button');
  expect(openQa).toHaveBeenCalledTimes(1);
  expect(host.querySelector('dialog')).toBeNull();
  expect(api.runCardQa).not.toHaveBeenCalled();
  expect(api.previewVisualCheck).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('requires a separate click for the chosen profile and discards consent on profile changes', async () => {
  const { api, host, design, choose, click, consent, start, draft } = await setup();
  await design();
  expect(api.previewVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  expect(host.querySelector<HTMLImageElement>('dialog img')?.src).toBe(preview.image);
  expect(host.textContent).not.toContain(report.requestedUrl);
  expect(consent().disabled).toBe(true);
  await choose('first');
  expect(start().disabled).toBe(true);
  await click('dialog input');
  expect(start().disabled).toBe(false);
  await choose('second');
  expect(consent().checked).toBe(false);
  expect(start().disabled).toBe(true);
  await click('.card-check-start');
  await click('dialog input');
  expect(api.startVisualCheck).not.toHaveBeenCalled();
  await click('.card-check-start');
  expect(api.startVisualCheck).toHaveBeenCalledExactlyOnceWith({ ...source, reviewerId: 'second', approval: 'approval-2', confirmed: true });
  expect(host.textContent).toContain(result.observation);
  expect(host.querySelector<HTMLSelectElement>('.card-check-draft select')?.value).toBe('author');
  expect(draft).not.toHaveBeenCalled();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  await click('.card-check-draft button');
  expect(draft).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`#12345678 · Karte #abcdef\n${result.observation}\n${result.question}`), 'author');
  expect(api.startSession).not.toHaveBeenCalled();
});

it('offers only saved images for this card and clears consent when selecting another report', async () => {
  const { api, design, choose, click, consent, start, host } = await setup();
  api.cardQaReports.mockResolvedValue([report, { ...report, id: 'other' }, { ...report, id: 'no-image', screenshotAvailable: false },
    { ...report, id: 'foreign', cardId: 'foreign' }, { ...report, id: 'other-project', projectId: 'other' }]);
  await design();
  expect(Array.from(host.querySelector('select')!.options, item => item.value)).toEqual([report.id, 'other']);
  await choose('first');
  await click('dialog input');
  api.previewVisualCheck.mockResolvedValue({ ...preview, reportId: 'other' });
  await choose('other');
  expect(api.previewVisualCheck).toHaveBeenLastCalledWith({ cardId: card.id, reportId: 'other' });
  expect(consent().checked).toBe(false);
  expect(start().disabled).toBe(true);
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('keeps the focused report selected and never substitutes another image if it disappears', async () => {
  const { api, design, click, host } = await setup({ focusReportId: source.reportId });
  const other = { ...report, id: 'alternative' };
  api.cardQaReports.mockResolvedValueOnce([other, report]).mockResolvedValue([other]);
  await design();
  expect(api.previewVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  await click('.card-check-tabs button[aria-label]');
  expect(host.querySelector('select')?.value).toBe('');
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(api.previewVisualCheck).toHaveBeenCalledTimes(1);
});

it.each([{ stale: true }, { paused: true }, { attempts: 3 }])('prevents asking for an image review with %o', async state => {
  const { api, host, design } = await setup();
  api.previewVisualCheck.mockResolvedValue({ ...preview, ...state });
  await design();
  expect(host.querySelector('img')).not.toBeNull();
  expect(host.querySelector('.card-check-start')).toBeNull();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('never drafts a saved design question after its linked author changes', async () => {
  const { api, design, click, host, draft } = await setup();
  api.previewVisualCheck.mockResolvedValueOnce(reviewed).mockResolvedValue({ ...reviewed, linkedAgentId: null });
  await design();
  await click('.card-check-draft button');
  expect(draft).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('keeps the agent of an existing draft until an explicit change and warns about switching it', async () => {
  const { api, design, choose, click, host, draft } = await setup({ hasPrompt: true });
  api.previewVisualCheck.mockResolvedValue(reviewed);
  await design();
  expect(host.querySelector<HTMLSelectElement>('.card-check-draft select')?.value).toBe('first');
  await choose('author');
  expect(host.querySelector('.card-check-draft [role="status"]')?.textContent).toContain('Entwurf');
  expect(draft).not.toHaveBeenCalled();
  await click('.card-check-draft button');
  expect(draft).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(result.question), 'author');
});

it('keeps the active check open until stopped, then requires fresh consent', async () => {
  const { api, begin, host, click, consent, draft } = await setup();
  const running = pending<VisualCheckPreview>();
  api.startVisualCheck.mockReturnValue(running.promise);
  await begin();
  const dialog = host.querySelector('dialog')!;
  await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(dialog.open).toBe(true);
  await click('.card-check-working button');
  expect(api.stopVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  await act(async () => running.reject(new Error('Error invoking remote method: Prüfung gestoppt.')));
  expect(host.querySelector('dialog [role="status"]')?.textContent).toContain('gestoppt');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(consent().checked).toBe(false);
  expect(draft).not.toHaveBeenCalled();
  await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(host.querySelector('dialog')).toBeNull();
  expect(api.stopVisualCheck).toHaveBeenCalledTimes(1);
});

it('refreshes the saved attempt count after an error without exposing raw output or retrying', async () => {
  const { api, host, begin, consent, start } = await setup();
  api.previewVisualCheck.mockResolvedValueOnce(preview).mockResolvedValue({ ...preview, attempts: 1 });
  api.startVisualCheck.mockRejectedValue(new Error('private-cli-diagnostic'));
  await begin();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain('private-cli-diagnostic');
  expect(host.querySelector('.card-check-balance')?.textContent).toContain('1 von 3');
  expect(consent().checked).toBe(false);
  expect(start().disabled).toBe(true);
  expect(api.startVisualCheck).toHaveBeenCalledTimes(1);
});

it('stops the old card on unmount and discards its late answer', async () => {
  const { api, begin, render, host, open, draft } = await setup();
  const running = pending<VisualCheckPreview>();
  api.startVisualCheck.mockReturnValue(running.promise);
  await begin();
  await render({ ...card, id: 'other-card' });
  expect(api.stopVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  await open();
  await act(async () => running.resolve(reviewed));
  expect(host.textContent).not.toContain(result.observation);
  expect(host.querySelector('img')).toBeNull();
  expect(draft).not.toHaveBeenCalled();
});

it('does not replace a new image with a late preview after switching tabs', async () => {
  const { api, design, host, click } = await setup();
  const earlier = pending<VisualCheckPreview>();
  api.previewVisualCheck.mockReturnValueOnce(earlier.promise);
  await design();
  await click('[data-check="proof"]');
  await click('[data-check="design"]');
  await act(async () => earlier.resolve({ ...reviewed, image: 'data:image/png;base64,Qg==' }));
  expect(host.querySelector('img')?.src).toBe(preview.image);
  expect(host.textContent).not.toContain(result.observation);
});
