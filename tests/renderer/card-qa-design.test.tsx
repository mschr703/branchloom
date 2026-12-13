// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Card, CardQaReport, StudioAPI } from '../../src/shared/types';
import { CardQaPanel } from '../../src/renderer/components/CardQaPanel';

const card = { id: 'card', projectId: 'project', archivedAt: null } as Card;
const routes = ['http://127.0.0.1:5173/', 'http://127.0.0.1:5173/shop', 'http://127.0.0.1:5173/play'];
function report(id: string, url: string, screenshotAvailable: boolean): CardQaReport {
  return { id, cardId: card.id, projectId: card.projectId, requestedUrl: url, finalUrl: url,
    startedAt: '2026-01-01T10:00:00Z', endedAt: '2026-01-01T10:00:01Z', status: 'passed',
    diagnostics: [], pageCheck: 'complete', pageObservations: [], note: null,
    screenshotAvailable, viewportWidth: 1280, viewportHeight: 800, gitEvidence: null };
}

const oldImage = report('previous', routes[0]!, true);
const cardQaReports = vi.fn<StudioAPI['cardQaReports']>();
const runCardQa = vi.fn<StudioAPI['runCardQa']>();
const runCardQaBatch = vi.fn<StudioAPI['runCardQaBatch']>();
const openDesign = vi.fn();
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  vi.clearAllMocks();
  cardQaReports.mockResolvedValue([oldImage]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { cardQaReports, runCardQa, runCardQaBatch, teamReviewRooms: async () => [] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<CardQaPanel card={card} onOpenDesignOverview={openDesign} />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

function result() {
  const messages = host.querySelectorAll<HTMLElement>('.card-qa > [role="status"]');
  expect(messages).toHaveLength(1);
  return messages[0]!;
}

function designButton() {
  return [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'In Design ansehen');
}

async function submit() {
  await act(async () => { host.querySelector<HTMLButtonElement>('.card-qa-form button[type="submit"]')!.click(); });
}

async function submitBatch(reports: CardQaReport[], error: string | null = null) {
  runCardQaBatch.mockResolvedValueOnce({ requested: routes.length, reports, error });
  cardQaReports.mockResolvedValueOnce([...reports].reverse().concat(oldImage));
  await act(async () => {
    const field = host.querySelector<HTMLTextAreaElement>('.card-qa-form textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, routes.slice(1).join('\n'));
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await submit();
  expect(runCardQaBatch).toHaveBeenCalledWith({ cardId: card.id, urls: routes, viewport: 'desktop' });
}

it('opens Design explicitly after a new capture, never on loading an older report', async () => {
  expect(designButton()).toBeUndefined();
  runCardQa.mockResolvedValueOnce(report('single', routes[0]!, true));
  await submit();
  expect(runCardQa).toHaveBeenCalledWith({ cardId: card.id, url: routes[0], viewport: 'desktop' });
  expect(result().textContent).toContain('In Design ansehen');
  expect(openDesign).not.toHaveBeenCalled();
  await act(async () => { designButton()!.click(); });
  expect(openDesign).toHaveBeenCalledTimes(1);
  expect(runCardQa).toHaveBeenCalledTimes(1);
});

it('does not offer an older screenshot after a single check without an image', async () => {
  runCardQa.mockResolvedValueOnce(report('single', routes[0]!, false));
  await submit();
  expect(result().textContent).toContain('kein Screenshot');
  expect(designButton()).toBeUndefined();
});

it('keeps the batch counts and the Design action in one status when only the middle route has an image', async () => {
  await submitBatch(routes.map((url, i) => report(String(i), url, i === 1)));
  const status = result();
  expect(status.textContent).toContain('3 von 3 Routen gespeichert');
  expect(status.textContent).toContain('In Design ansehen');
  expect(openDesign).not.toHaveBeenCalled();
  await act(async () => { designButton()!.click(); });
  expect(openDesign).toHaveBeenCalledTimes(1);
  expect(runCardQaBatch).toHaveBeenCalledTimes(1);
});

it('does not use past captures to advertise a batch without any screenshot', async () => {
  await submitBatch(routes.map((url, i) => report(String(i), url, false)));
  expect(result().textContent).toContain('3 von 3 Routen gespeichert');
  expect(result().textContent).toContain('kein Screenshot');
  expect(designButton()).toBeUndefined();
});

it('replaces a successful single result with only the batch notice when no new report was saved', async () => {
  runCardQa.mockResolvedValueOnce(report('single', routes[0]!, true));
  await submit();
  expect(designButton()).toBeDefined();
  await submitBatch([], 'Preview unavailable');
  const status = result();
  expect(status.textContent).toContain('0 von 3 Routen gespeichert');
  expect(status.textContent).toContain('Preview unavailable');
  expect(status.textContent).not.toMatch(/Aufnahme gespeichert|Prüfbericht gespeichert|Screenshot/);
  expect(designButton()).toBeUndefined();
  expect(openDesign).not.toHaveBeenCalled();
});
