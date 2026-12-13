// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DesignProjectOverview } from '../../src/renderer/components/DesignProjectOverview';
import type { CardWireframe } from '../../src/shared/card-wireframe';
import type { Card, ProjectQaCapture } from '../../src/shared/types';

const card = { id: 'card-1', title: 'Account screen', projectId: 'project', columnId: 'column', description: '',
  priority: 'none', labels: [], wireframeRequired: false, position: 0, archivedAt: null, createdAt: '', updatedAt: '' } as Card;
const capture: ProjectQaCapture = { id: 'report-1', cardId: card.id, requestedUrl: 'http://127.0.0.1:5173/account',
  endedAt: '2026-11-26T10:00:00Z', status: 'passed', viewportWidth: 1280, viewportHeight: 800 };
const image = 'data:image/png;base64,c3ludGhldGlj';

afterEach(() => { vi.unstubAllGlobals(); });

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const screenshot = vi.fn(async () => image);
  vi.stubGlobal('studio', { cardQaScreenshot: screenshot });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const actions = { onRefresh: vi.fn(), onOpenDraft: vi.fn(), onOpenQaSetup: vi.fn(), onOpenQaReport: vi.fn(),
    onOpenReference: vi.fn(), onOpenPreview: vi.fn() };
  const render = async (cards: Card[], captures: ProjectQaCapture[] = [], drafts: CardWireframe[] = []) => {
    await act(async () => { root.render(<DesignProjectOverview {...actions} cards={cards}
      index={{ items: drafts, moreAvailable: false }} captures={{ items: captures, moreAvailable: false }}
      selections={[]} selectionLoading={false} selectionError="" loading={false} error="" captureLoading={false} captureError="" />); });
  };
  return { host, render, screenshot, ...actions,
    close: async () => { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('shows only persisted designs and opens the matching task editor', async () => {
  const view = await setup();
  const wireframe: CardWireframe = { projectId: 'project', cardId: 'card-1', title: 'Account layout',
    elements: [{ id: 'heading', kind: 'text', x: 30, y: 30, width: 300, height: 40, text: 'Account', tone: 'plain' }],
    artboards: {}, interactions: [], interaction: null, revision: 2, approvedRevision: null, updatedAt: '2026-11-26T10:00:00Z' };
  try {
    await view.render([card], [], [wireframe]);
    expect(view.host.textContent).toContain('Account layout');
    expect(view.host.textContent).toContain('Gespeichert, nicht freigegeben');
    expect(view.host.querySelector('.design-overview-capture')).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.design-overview-document')!.click(); });
    expect(view.onOpenDraft).toHaveBeenCalledWith('card-1');
  } finally { await view.close(); }
});

it('opens the exact dated report from two browser checks of one card and keeps reference import separate', async () => {
  const view = await setup();
  const recent = { ...capture, id: 'report-2', endedAt: '2026-11-26T11:00:00Z', status: 'failed' as const };
  try {
    await view.render([card], [recent, capture]);
    expect(view.screenshot).toHaveBeenCalledWith({ cardId: 'card-1', reportId: 'report-1' });
    expect(view.host.querySelector<HTMLImageElement>('.design-overview-capture img')?.src).toBe(image);
    expect(view.host.textContent).toContain('/account · 1280 × 800');
    expect(view.host.textContent).toContain('damaligen Stand');
    expect(view.host.textContent).toContain('QA mit Befunden');
    expect(view.host.querySelector('.design-overview-primary.has-captures')).not.toBeNull();
    const older = view.host.querySelector<HTMLButtonElement>('.design-overview-capture[data-report-id="report-1"]')!;
    await act(async () => { older.click(); });
    expect(view.onOpenQaReport).toHaveBeenCalledWith('card-1', 'report-1');
    expect(view.onOpenReference).not.toHaveBeenCalled();
    await act(async () => { older.parentElement!.querySelector<HTMLButtonElement>('.design-overview-reference-action')!.click(); });
    expect(view.onOpenReference).toHaveBeenCalledWith(capture, image);
  } finally { await view.close(); }
});

it('explains why a finished run is insufficient and offers a local browser check without fabricating a result', async () => {
  const view = await setup();
  try {
    await view.render([card]);
    expect(view.host.textContent).toContain('Ein Agentenlauf allein');
    expect(view.host.textContent).toContain('Website oder dein Browserspiel lokal');
    expect(view.host.textContent).toContain('CSS-Werte');
    expect(view.host.querySelector('.design-overview-capture, .design-overview-document')).toBeNull();
    expect(view.screenshot).not.toHaveBeenCalled();
    expect(view.host.querySelector<HTMLSelectElement>('.design-overview-qa select')?.value).toBe(card.id);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.design-overview-qa button')!.click(); });
    expect(view.onOpenQaSetup).toHaveBeenCalledWith(card.id);
    expect(view.onOpenQaReport).not.toHaveBeenCalled();
    expect(view.onOpenDraft).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.design-overview-start-cards button')!.click(); });
    expect(view.onOpenDraft).toHaveBeenCalledWith(card.id);
  } finally { await view.close(); }
});

it('requires a choice for multiple cards and never redirects a removed choice to another card', async () => {
  const view = await setup();
  const other = { ...card, id: 'card-2' };
  const archived = { ...card, id: 'card-3', archivedAt: '2026-11-26T10:00:00Z' };
  try {
    await view.render([card, other, archived]);
    const select = view.host.querySelector<HTMLSelectElement>('.design-overview-qa select')!;
    const open = view.host.querySelector<HTMLButtonElement>('.design-overview-qa button')!;
    expect([...select.options].map((item) => item.value)).toEqual(['', card.id, other.id]);
    expect(open.disabled).toBe(true);
    await act(async () => { select.value = other.id; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.onOpenQaSetup).not.toHaveBeenCalled();
    await act(async () => { open.click(); });
    expect(view.onOpenQaSetup).toHaveBeenCalledWith(other.id);
    await view.render([card, archived]);
    expect(open.disabled).toBe(true);
    await view.render([archived]);
    expect(view.host.querySelector('.design-overview-qa')).toBeNull();
    expect(view.host.textContent).toContain('Lege im Board eine Karte an');
    expect(view.onOpenQaSetup).toHaveBeenCalledTimes(1);
  } finally { await view.close(); }
});
