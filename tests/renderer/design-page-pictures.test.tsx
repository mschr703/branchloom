// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardDesignCheck } from '../../src/renderer/components/CardDesignCheck';
import { DesignCheckSettings } from '../../src/renderer/components/DesignCheckSettings';
import type { CardDesignCheck as Check, DesignCheckRequest, DesignCheckSettingsView } from '../../src/shared/design-check';
import type { DesignReview, PageProblem, PreviewApproval, ReviewedImage } from '../../src/shared/design-review';

const projectId = 'project', cardId = 'card', png = 'data:image/png;base64,c3ludGhldGlj';
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: null, effort: null };
const image = (width: number, height: number, from: ReviewedImage['from'] = 'page'): ReviewedImage => ({ name: `${from}-${width}x${height}.png`, from, width, height, takenAt: '2026-12-23T10:00:00.000Z', ...(from === 'page' && { report: `shot-${width}` }) });
const three = [image(390, 844), image(768, 1024), image(1280, 800)];
const review = (change: Partial<DesignReview> = {}): DesignReview => ({ kind: 'design', test: null, id: 'r', origin: 'person', follows: false, rework: null, state: 'done', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z',
  reviewer: codex, files: [{ path: 'page.css', seen: 'whole' }], images: [], page: null, answer: { verdict: 'fits', reason: 'Alles passt.', points: [] }, problem: null, current: true, ...change });
const running = review({ state: 'running', answer: null, finishedAt: null });
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'a', review: null, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [], test: null, testable: null,
  reviewer: codex, reviewers: [codex], decision: { action: 'image', reason: 'small' }, surface: { size: 'small', files: 1, lines: 3, models: 0, paths: ['page.css'] }, ...change });
let root: Root, api: ReturnType<typeof vi.fn>, shot: ReturnType<typeof vi.fn>, answer: Check, marks: unknown[];
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const sent = (action: string) => api.mock.calls.map(([input]) => input as DesignCheckRequest).filter(input => input.action === action);
const fresh = async () => { await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!); };
const show = async (next: Check, stamp = '1') => {
  answer = next;
  await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId={cardId} stamp={stamp} assigned={false} writable onPlan={vi.fn()} />));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  marks = [];
  api = vi.fn(async (input: DesignCheckRequest) => input.action === 'reviews' ? marks : answer);
  shot = vi.fn(async () => png);
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api, cardQaScreenshot: shot } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('while the page is called', () => {
  it('says so instead of naming a reviewer who has not begun, and shows the pictures once they are there', async () => {
    vi.useFakeTimers();
    marks = [{ cardId, state: 'running', verdict: null, points: 0, pages: true }];
    await show(check({ pages: 'running', review: running }));
    expect(document.querySelector('.design-review[role=status]')!.textContent).toContain('Die Seite wird in drei Fenstergrößen aufgerufen …');
    expect(text()).not.toContain('Codex prüft seit');
    expect(button('Prüfung stoppen')).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(sent('card')).toHaveLength(1);
    marks = [{ cardId, state: 'running', verdict: null, points: 0 }]; answer = check({ review: running, images: three });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(text()).toContain('Codex prüft seit');
    expect(document.querySelectorAll('.design-pictures img')).toHaveLength(3);
    // From here on only the end is of interest.
    await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
    expect(sent('card')).toHaveLength(2);
  });

  it('says the same after small work that no agent looks at, and reads again until the pictures are there', async () => {
    vi.useFakeTimers();
    await show(check({ pages: 'running', next: 'review' }));
    expect(text()).toContain('Die Seite wird in drei Fenstergrößen aufgerufen …');
    expect(text()).not.toContain('Die Prüfung startet von selbst');
    await show(check({ pages: 'running' }), '2');
    answer = check({ images: three });
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(document.querySelectorAll('.design-pictures img')).toHaveLength(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sent('card')).toHaveLength(3);
  });
});

describe('the pictures at the card', () => {
  it('stand from wide to narrow, and a click shows one of them larger', async () => {
    await show(check({ images: three }));
    expect(shot.mock.calls).toEqual([[{ cardId, reportId: 'shot-1280' }], [{ cardId, reportId: 'shot-768' }], [{ cardId, reportId: 'shot-390' }]]);
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('.design-pictures button')];
    expect(tiles.map(tile => tile.textContent)).toEqual(['1280 × 800', '768 × 1024', '390 × 844']);
    expect(tiles.map(tile => tile.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    expect(tiles[0]!.querySelector('img')!.alt).toBe('Bild der Seite, 1280 × 800');
    expect(document.querySelector('.design-picture-large')).toBeNull();
    await act(async () => tiles[2]!.click());
    expect(tiles[2]!.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector<HTMLImageElement>('.design-picture-large')!.alt).toBe('Bild der Seite, 390 × 844');
    await act(async () => tiles[2]!.click());
    expect(document.querySelector('.design-picture-large')).toBeNull();
  });

  it('are asked for once, and again only when there are others', async () => {
    await show(check({ images: three }));
    await show(check({ images: three.map(item => ({ ...item })) }), '2');
    expect(shot).toHaveBeenCalledTimes(3);
    await show(check({ images: [{ ...three[0]!, report: 'newer' }] }), '3');
    expect(shot).toHaveBeenCalledTimes(4);
    expect(document.querySelectorAll('.design-pictures img')).toHaveLength(1);
  });

  it('say when one is gone, take nothing but a picture, and leave out what the agent sent', async () => {
    shot.mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce('https://example.invalid/a.png');
    await show(check({ images: three }));
    expect(document.querySelectorAll('.design-pictures img')).toHaveLength(1);
    expect(text().match(/Nicht mehr gespeichert/g)).toHaveLength(2);
    expect([...document.querySelectorAll<HTMLButtonElement>('.design-pictures button')].map(tile => tile.disabled)).toEqual([true, true, false]);
    await fresh();
    await show(check({ images: [image(800, 600, 'agent')] }));
    expect(document.querySelector('.design-pictures')).toBeNull();
  });
});

describe('why pictures are missing', () => {
  const reasons: [PageProblem, string][] = [
    ['approval', 'Die Vorschau wurde seit deiner Freigabe geändert. Gib sie in den Projekteinstellungen unter „Designprüfung“ neu frei.'],
    ['folder', 'Die Seite wird nur für Karten mit eigenem Arbeitsordner aufgerufen.'],
    ['preview', 'Die Seite ließ sich nicht in jeder Fenstergröße aufrufen. Prüfe an der Karte, ob die Karten-Vorschau startet.'],
  ];

  it.each(reasons)('names %s at the review and after small work', async (page, wording) => {
    await show(check({ review: review({ page }) }));
    expect(document.querySelector('.design-review')!.textContent).toContain(wording);
    await fresh();
    await show(check({ pages: page }));
    expect(text()).toContain(wording);
  });

  it('says that a review had nothing to look at', async () => {
    await show(check({ review: review({ state: 'failed', answer: null, problem: 'nothing', page: 'preview' }) }));
    expect(document.querySelector('.design-review h4')!.textContent).toBe('Nicht geprüft');
    expect(text()).toContain('Es gab nichts zu sehen: keine Designdatei geändert und kein Bild der Seite.');
    expect(text()).toContain('ob die Karten-Vorschau startet');
  });
});

describe('the approval in the project settings', () => {
  const command = 'node server.js --host 127.0.0.1 --port {port}', fingerprint = 'a'.repeat(64);
  const view = (state: PreviewApproval['state'], change: Partial<DesignCheckSettingsView> = {}): DesignCheckSettingsView => ({ projectId, revision: 2, mode: 'larger', reviewer: codex, testReviewer: codex, ownTestReviewer: false, reviewers: [codex],
    settings: { mode: null, rules: { also: [], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: state === 'on' ? fingerprint : state === 'changed' ? 'b'.repeat(64) : null, tests: null, testReview: 'any' },
    pages: { state, preview: state === 'none' ? null : { command, fingerprint } }, tests: { state: 'off', script: null, command: null, scripts: [] }, ...change });
  const box = () => document.querySelector<HTMLInputElement>('input[name=pages]');
  const settings = async (next: DesignCheckSettingsView) => {
    Object.assign(window.studio, { codexModels: async () => [] });
    api.mockImplementation(async () => next);
    await act(async () => root.render(<DesignCheckSettings projectId={projectId} />));
  };
  const saved = () => (sent('save').at(-1) as Extract<DesignCheckRequest, { action: 'save' }>).settings.pages;

  it('names the command that will run and saves exactly this one', async () => {
    await settings(view('off'));
    expect(box()!.checked).toBe(false);
    expect(document.querySelector('.design-check-pages code')!.textContent).toBe(command);
    expect(text()).toContain('Dabei läuft der Code der Karte auf diesem Gerät. Ein KI-Modell ist nicht beteiligt.');
    api.mockImplementation(async () => view('on', { revision: 3 }));
    await act(async () => box()!.click());
    expect(saved()).toBe(fingerprint);
    expect(box()!.checked).toBe(true);
    await act(async () => box()!.click());
    expect(saved()).toBeNull();
  });

  it('cannot be given without a preview, and says where to set one up', async () => {
    await settings(view('none'));
    expect(box()!.disabled).toBe(true);
    expect(text()).toContain('Dafür braucht das Projekt eine Vorschau. Richte sie im Kartenfenster unter „Karten-Vorschau“ ein.');
    expect(document.querySelector('.design-check-pages code')).toBeNull();
  });

  it('is asked for again once the command was changed, and can be taken back instead', async () => {
    await settings(view('changed'));
    expect(box()).toBeNull();
    expect(text()).toContain('Die Vorschau wurde seit deiner Freigabe geändert. Bis zu einer neuen Freigabe wird keine Seite aufgerufen.');
    expect(document.querySelector('.design-check-pages code')!.textContent).toBe(command);
    await press('Neu freigeben');
    expect(saved()).toBe(fingerprint);
    await press('Nicht mehr aufrufen');
    expect(saved()).toBeNull();
  });

  it('stays away as long as nobody reviews', async () => {
    await settings(view('off', { reviewer: null }));
    expect(document.querySelector('.design-check-pages')).toBeNull();
  });
});
