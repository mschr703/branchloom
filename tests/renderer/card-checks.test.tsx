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
    previewDesignDelivery: vi.fn<StudioAPI['previewDesignDelivery']>().mockResolvedValue(null),
    submitDesignDelivery: vi.fn<StudioAPI['submitDesignDelivery']>(),
    cancelDesignDelivery: vi.fn<StudioAPI['cancelDesignDelivery']>(),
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
  const render = async (item = card, target?: { id: string; token: number }, disclosure?: { id: string; token: number }, paused = false) =>
    act(async () => root.render(<CardChecks {...options} key={item.id} card={item} focusDesignReview={target}
      focusDisclosureReview={disclosure} agents={agents} agentId="first" paused={paused} onDraft={draft} onOpenQa={openQa} />));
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

it('opens the image check directly and gives the focus back to that button', async () => {
  const { host, api, click } = await setup();
  const [first, image] = [...host.querySelectorAll<HTMLButtonElement>('.card-check-trigger')];
  expect([first, image].map(button => button?.textContent)).toEqual(['Zweitmeinung', 'Bildprüfung']);
  image!.focus();
  await act(async () => image!.click());
  expect(host.querySelector('[data-check="design"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('.card-check-preview')?.getAttribute('src')).toBe(preview.image);
  expect(api.startVisualCheck).not.toHaveBeenCalled();
  (document.activeElement as HTMLElement).blur();
  await click('[aria-label="Zweitmeinung schließen"]');
  expect(document.activeElement).toBe(image);
  // The other button still begins with the evidence.
  await act(async () => first!.click());
  expect(host.querySelector('[data-check="proof"]')?.getAttribute('aria-pressed')).toBe('true');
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
  expect(host.textContent).toContain('Browser-QA-Bericht mit Screenshot erforderlich');
  expect(host.textContent).toContain('Bilder aus Kartenläufen');
  expect(host.textContent).not.toContain('Eine Aufnahme fehlt');
  expect(openQa).not.toHaveBeenCalled();
  await click('.card-check-answer button');
  expect(openQa).toHaveBeenCalledTimes(1);
  expect(host.querySelector('dialog')).toBeNull();
  expect(api.runCardQa).not.toHaveBeenCalled();
  expect(api.previewVisualCheck).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('identifies a browser test without an image and never loads a design proof to replace it', async () => {
  const { api, design, host } = await setup();
  const localImages = vi.fn();
  Object.assign(api, { designProofs: localImages });
  api.cardQaReports.mockResolvedValue([{ ...report, screenshotAvailable: false }]);
  await design();
  expect(host.textContent).toContain('Der letzte Browser-Test');
  expect(host.textContent).toContain('enthält keinen Screenshot');
  expect(localImages).not.toHaveBeenCalled();
  expect(api.previewVisualCheck).not.toHaveBeenCalled();
});

it('distinguishes an earlier stale browser screenshot from a newer report without a usable image', async () => {
  const { api, design, click, host, openQa } = await setup();
  api.cardQaReports.mockResolvedValue([{ ...report, id: 'foreign', cardId: 'other-card' },
    { ...report, id: 'later', screenshotAvailable: false }, report]);
  api.previewVisualCheck.mockResolvedValue({ ...reviewed, stale: true });
  await design();
  expect(api.previewVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  expect(host.textContent).toContain('früheren Browser-Test');
  expect(host.textContent).toContain('enthält keinen Screenshot');
  expect(host.textContent).toContain('Browser-QA-Aufnahme ist veraltet');
  expect(host.textContent).toContain(result.observation);
  expect(host.querySelector('.card-check-start')).toBeNull();
  expect(host.querySelector('.card-check-draft')).toBeNull();
  expect(openQa).not.toHaveBeenCalled();
  await click('.card-check-answer button');
  expect(openQa).toHaveBeenCalledOnce();
  expect(api.runCardQa).not.toHaveBeenCalled();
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
  expect(api.startVisualCheck).toHaveBeenCalledExactlyOnceWith({ ...source, reviewerId: 'second', approval: 'approval-2', confirmed: true, language: 'de' });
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

it('preserves a specific older capture across tab changes and clears consent without substituting a newer one', async () => {
  const { api, click, render, host, choose, consent } = await setup();
  const next = { ...report, id: 'later' };
  api.cardQaReports.mockResolvedValue([next, report]);
  await render(card, {id: source.reportId, token: 1});
  await choose('second');
  await click('dialog input');
  expect(consent().checked).toBe(true);
  await click('[data-check="disclosure"]');
  await click('[data-check="design"]');
  expect(api.previewVisualCheck).toHaveBeenLastCalledWith(source);
  expect(host.querySelector('select')?.value).toBe(source.reportId);
  expect(consent().checked).toBe(false);
  api.cardQaReports.mockResolvedValue([next]);
  for (let i=0; i<2; i++) {
    await click('[data-check="proof"]');
    await click('[data-check="design"]');
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('select')?.value).toBe('');
  }
  expect(api.previewVisualCheck).toHaveBeenCalledTimes(2);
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

const recipient = { ...source, sessionId: 'running-id', agentName: 'Ada', agentKind: 'codex' as const,
  approval: 'single-question', question: result.question, finishedAt: stamp, receipt: null };
const prepared = { ...source, sessionId: recipient.sessionId, agentName: recipient.agentName, id: 'notice-1',
  state: 'pending' as const, createdAt: stamp, updatedAt: stamp };
const deliveryButton = '.card-question-delivery button';

it('requires explicit delivery and shows only a fetch receipt even after polling', async () => {
  vi.useFakeTimers();
  const { host, api, design, click, draft } = await setup();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValueOnce(recipient)
    .mockResolvedValueOnce({ ...recipient, approval: null, receipt: prepared })
    .mockResolvedValue({ ...recipient, approval: null, receipt: { ...prepared, state: 'fetched' } });
  api.submitDesignDelivery.mockResolvedValue(prepared);
  await design();
  expect(api.previewDesignDelivery).toHaveBeenCalledExactlyOnceWith(source);
  expect(host.querySelector('.card-question-delivery')?.textContent).toContain('Ada');
  expect(api.submitDesignDelivery).not.toHaveBeenCalled();
  await click(deliveryButton);
  expect(api.submitDesignDelivery).toHaveBeenCalledExactlyOnceWith({ ...source,
    sessionId: recipient.sessionId, approval: recipient.approval, confirmed: true });
  expect(host.textContent).toContain('Bereit zum Abruf');
  await act(async () => { vi.advanceTimersByTime(3100); });
  expect(host.textContent).toContain('Abruf registriert');
  expect(host.textContent).toContain('verarbeitet hat, ist offen');
  expect(host.querySelector(deliveryButton)).toBeNull();
  const count = api.previewDesignDelivery.mock.calls.length;
  await act(async () => { vi.advanceTimersByTime(10_000); });
  expect(api.previewDesignDelivery).toHaveBeenCalledTimes(count);
  expect(api.startSession).not.toHaveBeenCalled();
  expect(draft).not.toHaveBeenCalled();
});

it('withdraws a pending question without letting an older read overwrite its final state', async () => {
  vi.useFakeTimers();
  const { host, api, design, click } = await setup();
  const offered = { ...recipient, approval: null, receipt: prepared };
  const old = pending<typeof offered>();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValueOnce(offered).mockReturnValueOnce(old.promise);
  api.cancelDesignDelivery.mockResolvedValue({ ...prepared, state: 'cancelled' });
  await design();
  await act(async () => { vi.advanceTimersByTime(3100); });
  await click(deliveryButton);
  await act(async () => old.resolve(offered));
  expect(api.cancelDesignDelivery).toHaveBeenCalledExactlyOnceWith({ ...source, sessionId: recipient.sessionId, id: prepared.id });
  expect(host.textContent).toContain('Zurückgezogen');
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(api.submitDesignDelivery).not.toHaveBeenCalled();
});

it('never offers an unrelated target or silently retargets a pending question to a new run', async () => {
  vi.useFakeTimers();
  const { host, api, design, click } = await setup();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValueOnce({ ...recipient, question: 'Different question?' })
    .mockResolvedValueOnce({ ...recipient, approval: null, receipt: prepared })
    .mockResolvedValue({ ...recipient, sessionId: 'later-run', agentName: 'Grace' });
  await design();
  expect(host.querySelector(deliveryButton)).toBeNull();
  await click('.card-check-tabs button[aria-label]');
  expect(host.textContent).toContain('Bereit zum Abruf');
  await act(async () => { vi.advanceTimersByTime(3100); });
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(host.textContent).not.toContain('Grace');
  expect(host.textContent).toContain('Status der Rückfrage unklar');
});

it('never forwards raw delivery errors and keeps a separate manual draft option', async () => {
  const { host, api, design, click } = await setup();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValue(recipient);
  api.submitDesignDelivery.mockRejectedValue(new Error('private-error'));
  await design();
  await click(deliveryButton);
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(host.textContent).not.toContain('private-error');
  expect(host.querySelector('.card-check-draft .primary-button')).not.toBeNull();
  expect(api.startSession).not.toHaveBeenCalled();
});

const consentReport = { state: 'warning' as const, fingerprint: 'digest', cardId: card.id, targetHead: '1'.repeat(40),
  sourceHead: '2'.repeat(40), scannedBlobs: 3, checkedAt: stamp,
  findings: [{ category: 'credential' as const, count: 2 }] };

it('checks only after a click and hides a superseded local report without a second scan', async () => {
  vi.useFakeTimers();
  const { host, api, open, click } = await setup();
  const checkCardDisclosure = vi.fn().mockResolvedValue(consentReport);
  const cardDisclosureCurrent = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  Object.assign(api, { checkCardDisclosure, cardDisclosureCurrent });
  await open();
  await click('[data-check=disclosure]');
  expect(checkCardDisclosure).not.toHaveBeenCalled();
  await click('.card-disclosure-panel button');
  expect(checkCardDisclosure).toHaveBeenCalledExactlyOnceWith(card.id);
  expect(cardDisclosureCurrent).toHaveBeenCalledExactlyOnceWith({ cardId: card.id, fingerprint: consentReport.fingerprint });
  expect(host.textContent).toContain('Mögliche Zugangsdaten');
  expect(host.textContent).toContain('3 Dateiversionen');
  await act(async () => { vi.advanceTimersByTime(20_001); });
  expect(host.textContent).toContain('haben sich geändert');
  expect(host.querySelector('.card-disclosure-report')).toBeNull();
  expect(checkCardDisclosure).toHaveBeenCalledTimes(1);
  expect(api.startSession).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('cancels the local scan on demand and again when leaving a running scan', async () => {
  const { host, api, open, click } = await setup();
  const first = pending<{state:'cancelled'}>();
  const checkCardDisclosure = vi.fn().mockReturnValueOnce(first.promise).mockReturnValue(new Promise(()=>{}));
  const stopCardDisclosure = vi.fn().mockResolvedValue(undefined);
  Object.assign(api, { checkCardDisclosure, stopCardDisclosure });
  await open();
  await click('[data-check=disclosure]');
  await click('.card-disclosure-panel .primary-button');
  await click('.card-disclosure-panel .secondary-button');
  expect(stopCardDisclosure).toHaveBeenCalledExactlyOnceWith(card.id);
  await act(async () => first.resolve({ state: 'cancelled' }));
  expect(host.textContent).toContain('Prüfung abgebrochen');
  await click('.card-disclosure-panel .primary-button');
  await click('[data-check=proof]');
  expect(stopCardDisclosure).toHaveBeenCalledTimes(2);
});

it.each(['unavailable','failed','busy','stale'] as const)('never displays a positive result on %s', async state => {
  const { host, api, open, click } = await setup();
  Object.assign(api, { checkCardDisclosure: vi.fn().mockResolvedValue({ state }) });
  await open();
  await click('[data-check=disclosure]');
  await click('.card-disclosure-panel .primary-button');
  expect(host.querySelector('.card-disclosure-panel [role=status]')).not.toBeNull();
  expect(host.querySelector('.card-disclosure-report')).toBeNull();
});

it('opts in per project, reflects a pending check and can turn it off during pause', async () => {
  const { host, api, open, click, render } = await setup();
  let enabled = false;
  const cardDisclosureMonitor = vi.fn(async () => ({ enabled, pending: enabled }));
  const setDisclosureMonitorEnabled = vi.fn(async input => { enabled = input.enabled; return enabled; });
  const checkCardDisclosure = vi.fn();
  Object.assign(api, { cardDisclosureMonitor, setDisclosureMonitorEnabled, checkCardDisclosure });
  await open();
  await click('[data-check=disclosure]');
  const option = '.card-disclosure-panel input[type=checkbox]';
  expect(host.querySelector<HTMLInputElement>(option)?.checked).toBe(false);
  await click(option);
  expect(setDisclosureMonitorEnabled).toHaveBeenCalledExactlyOnceWith({ projectId: card.projectId, enabled: true });
  expect(host.textContent).toContain('Lokale Prüfung vorgemerkt');
  expect(host.querySelector('.card-disclosure-panel .primary-button')).toBeNull();
  await render(card, undefined, undefined, true);
  expect(host.textContent).toContain('Projekt ist angehalten');
  await click(option);
  expect(setDisclosureMonitorEnabled).toHaveBeenLastCalledWith({ projectId: card.projectId, enabled: false });
  expect(host.querySelector<HTMLInputElement>(option)?.checked).toBe(false);
  expect(checkCardDisclosure).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
  expect(api.startSession).not.toHaveBeenCalled();
});

it('opens an exact local notice without scanning, loading images or authorizing a model, and expires it on change', async () => {
  vi.useFakeTimers();
  const { host, api, click, render, open } = await setup();
  const checkCardDisclosure = vi.fn();
  const cardDisclosureMonitor = vi.fn()
    .mockResolvedValueOnce({ enabled: true, pending: false, result: consentReport })
    .mockResolvedValue({ enabled: true, pending: false, result: { ...consentReport, fingerprint: 'different' } });
  Object.assign(api, { cardDisclosureMonitor, checkCardDisclosure });
  const target = { id: consentReport.fingerprint, token: 22 };
  await render(card, undefined, target);
  expect(cardDisclosureMonitor).toHaveBeenCalledExactlyOnceWith({ cardId: card.id, reviewId: target.id });
  expect(host.querySelector('[data-check=disclosure]')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.textContent).toContain('Automatisch lokal geprüft');
  expect(host.textContent).toContain('Mögliche Zugangsdaten');
  await act(async () => { vi.advanceTimersByTime(20_001); });
  expect(host.textContent).toContain('haben sich geändert');
  expect(host.querySelector('.card-disclosure-report')).toBeNull();
  await click('[aria-label="Zweitmeinung schließen"]');
  await open();
  expect(host.querySelector('[data-check=proof]')?.getAttribute('aria-pressed')).toBe('true');
  expect(api.cardQaReports).not.toHaveBeenCalled();
  expect(api.previewVisualCheck).not.toHaveBeenCalled();
  expect(api.startVisualCheck).not.toHaveBeenCalled();
  expect(checkCardDisclosure).not.toHaveBeenCalled();
});

it('lets a failed preference save stay off without exposing private error details', async () => {
  const { host, api, open, click } = await setup();
  Object.assign(api, { cardDisclosureMonitor: vi.fn().mockResolvedValue({ enabled: false, pending: false }),
    setDisclosureMonitorEnabled: vi.fn().mockRejectedValue(new Error('private-error')) });
  await open();
  await click('[data-check=disclosure]');
  const option = '.card-disclosure-panel input[type=checkbox]';
  await click(option);
  expect(host.querySelector<HTMLInputElement>(option)?.checked).toBe(false);
  expect(host.textContent).toContain('Einstellung konnte nicht gespeichert werden');
  expect(host.textContent).not.toContain('private-error');
});

it('persists new screenshot notices separately from model consent', async () => {
  const { api, click, host, design, consent, start } = await setup();
  const setDesignInvitationsEnabled = vi.fn().mockResolvedValue(true);
  Object.assign(api, { designInvitationsEnabled: vi.fn().mockResolvedValue(false), setDesignInvitationsEnabled });
  await design();
  const option = '.card-design-notices input';
  expect(host.querySelector<HTMLInputElement>(option)?.checked).toBe(false);
  await click(option);
  expect(setDesignInvitationsEnabled).toHaveBeenCalledExactlyOnceWith({ projectId: card.projectId, enabled: true });
  expect(host.querySelector<HTMLInputElement>(option)?.checked).toBe(true);
  expect(consent().checked).toBe(false);
  expect(start().disabled).toBe(true);
  expect(api.startVisualCheck).not.toHaveBeenCalled();
});

it('opens an exact capture from a design notice, without sending it or falling back to the latest screenshot', async () => {
  const { api, host, render, click, open } = await setup();
  api.cardQaReports.mockResolvedValue([{ ...report, id: 'later' }, report]);
  const target = { id: report.id, token: 173 };
  await render(card, target);
  expect(host.querySelector('[data-check=design]')?.getAttribute('aria-pressed')).toBe('true');
  expect(api.previewVisualCheck).toHaveBeenCalledExactlyOnceWith(source);
  expect(api.startVisualCheck).not.toHaveBeenCalled();
  await click('dialog header button');
  await open();
  expect(host.querySelector('[data-check=proof]')?.getAttribute('aria-pressed')).toBe('true');
  await click('dialog header button');
  await render(card, { id:'removed', token:174 });
  expect(host.textContent).toContain('Die gewählte Aufnahme fehlt');
  expect(api.previewVisualCheck).toHaveBeenCalledTimes(1);
});

function listenForRuns(api: object) {
  const unsubscribe = vi.fn();
  const subscribe = vi.fn<StudioAPI['onSessionEvent']>().mockReturnValue(unsubscribe);
  Object.assign(api, { onSessionEvent: subscribe });
  const state = { type: 'state' as const, sessionId: recipient.sessionId, cardId: card.id, data: 'Private session output' };
  return { unsubscribe, subscribe, state };
}

it.each(['stopped', 'exited', 'failed'] as const)('removes just the unused offer for the exact %s session without retargeting', async state => {
  vi.useFakeTimers();
  const { host, api, design, click } = await setup();
  const events = listenForRuns(api);
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValueOnce(recipient).mockResolvedValue({ ...recipient, sessionId: 'later-run', agentName: 'Grace' });
  await design();
  const emit = events.subscribe.mock.calls[0]![0];
  const button = host.querySelector<HTMLButtonElement>(deliveryButton)!;
  await act(async () => {
    emit({ ...events.state, type: 'output' });
    emit({ ...events.state, state: 'running' });
    emit({ ...events.state, state, sessionId: 'another-run' });
    emit({ ...events.state, state, cardId: 'another-card' });
    vi.advanceTimersByTime(60_000);
  });
  expect(host.querySelector(deliveryButton)).toBe(button);
  expect(events.unsubscribe).not.toHaveBeenCalled();
  await act(async () => {
    emit({ ...events.state, state });
    button.click(); // A queued click before React removes the old button must also be harmless.
    emit({ ...events.state, state: 'running', sessionId: 'later-run' });
    vi.advanceTimersByTime(60_000);
  });
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(host.textContent).not.toContain('Grace');
  expect(host.textContent).not.toContain(events.state.data);
  expect(host.textContent).toContain('In Auftrag übernehmen');
  expect(events.unsubscribe).toHaveBeenCalledOnce();
  expect(api.previewDesignDelivery).toHaveBeenCalledExactlyOnceWith(source);
  expect(api.submitDesignDelivery).not.toHaveBeenCalled();
  await click('[data-check=proof]');
  expect(events.unsubscribe).toHaveBeenCalledOnce();
});

it('ignores a late offer after the process has exited during the preview read', async () => {
  const { host, api, design } = await setup();
  const events = listenForRuns(api);
  const old = pending<typeof recipient>();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockReturnValueOnce(old.promise);
  await design();
  await act(async () => {
    events.subscribe.mock.calls[0]![0]({ ...events.state, state: 'exited' });
    old.resolve(recipient);
  });
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(api.previewDesignDelivery).toHaveBeenCalledOnce();
  expect(events.unsubscribe).toHaveBeenCalledOnce();
  expect(api.submitDesignDelivery).not.toHaveBeenCalled();
});

it('keeps a confirmed receipt when the run finishes and releases the listener on ordinary navigation', async () => {
  const { host, api, design, click } = await setup();
  const events = listenForRuns(api);
  const fetched = { ...recipient, approval: null, receipt: { ...prepared, state: 'fetched' as const } };
  const old = pending<typeof fetched>();
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockReturnValueOnce(old.promise).mockResolvedValueOnce(recipient);
  await design();
  await act(async () => {
    events.subscribe.mock.calls[0]![0]({ ...events.state, state: 'exited' });
    old.resolve(fetched);
  });
  expect(host.textContent).toContain('Abruf registriert');
  expect(events.unsubscribe).toHaveBeenCalledOnce();
  await click('[data-check=proof]');
  await click('[data-check=design]');
  expect(host.querySelector(deliveryButton)).not.toBeNull();
  await click('dialog header button');
  expect(events.unsubscribe).toHaveBeenCalledTimes(2);
  expect(api.submitDesignDelivery).not.toHaveBeenCalled();
});

it('stops listening as soon as the offer is submitted, even if the acknowledgement is lost', async () => {
  const { api, design, click, host } = await setup();
  const events = listenForRuns(api);
  api.previewVisualCheck.mockResolvedValue(reviewed);
  api.previewDesignDelivery.mockResolvedValue(recipient);
  const request = pending<typeof prepared>();
  api.submitDesignDelivery.mockReturnValueOnce(request.promise);
  await design();
  await click(deliveryButton);
  expect(events.unsubscribe).toHaveBeenCalledOnce();
  await act(async () => request.reject(new Error('private-error')));
  expect(host.querySelector(deliveryButton)).toBeNull();
  expect(api.submitDesignDelivery).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('Status der Rückfrage unklar');
});
