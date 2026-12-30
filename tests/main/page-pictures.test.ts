import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardDevEnvironment } from '../../src/shared/dev-environment';
import type { CardQaViewport } from '../../src/shared/types';
import { PagePictures, previewApproval } from '../../src/main/page-pictures';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { finishedWork, type FinishedWork } from '../../src/main/finished-work';
import { finishedCard, lines, put } from './finished-card';

let card: ReturnType<typeof finishedCard>;
let run: CardDevEnvironment | null;
let events: string[];
let becomes: CardDevEnvironment['state'];
let busy: number;
/** What happens while the preview gets ready to start. */
let meanwhile: (() => void) | null;
const preview = (state: CardDevEnvironment['state'], id = 'run-1') => ({ id, projectId: card.projectId, cardId: card.cardId, worktreePath: '', branch: '', port: 4100, pid: 1,
  url: 'http://127.0.0.1:4100/', state, startedAt: '', readyAt: null, endedAt: null, exitCode: null, output: '', managed: true });
const runner = {
  card: () => run,
  start: async (_card: string, may?: () => void) => { meanwhile?.(); may?.(); events.push('start'); run = preview('starting'); setTimeout(() => { if (run?.state === 'starting') run = preview(becomes); }, 10); return run; },
  stop: (id: string) => { events.push('stop ' + id); return run = preview('stopped', id); },
  verifyCurrentPreviewAsync: async () => { if (run?.state !== 'ready') throw new Error('gone'); return run; },
};
let capture: ReturnType<typeof vi.fn<(input: { cardId: string; url: string; viewport: CardQaViewport }) => Promise<{ screenshotAvailable: boolean }>>>;
const pages = (startWithin = 200) => new PagePictures(card.store, runner, { capture: (_store, input) => capture(input), free: () => busy-- <= 0, every: 5, startWithin });
const save = (marker = 'Shop ready') => saveDevEnvironmentProfile(card.store, { projectId: card.projectId, executable: 'node', args: ['server.js', '--host=127.0.0.1', '--port={port}'], healthPath: '/', healthMarker: marker }).fingerprint;
const work = async (own = true) => {
  await card.run(cwd => put(cwd, 'page.css', lines(12, 'new')), { own });
  const found = await finishedWork(card.store, card.cardId);
  if ('missing' in found) throw new Error(found.missing);
  return found;
};
const take = (found: FinishedWork, approved: string | null, signal = new AbortController().signal) => pages().take(found, approved, signal);
const sizes = () => capture.mock.calls.map(([input]) => input.viewport);

beforeEach(() => { card = finishedCard(); run = null; events = []; becomes = 'ready'; busy = 0; meanwhile = null; capture = vi.fn(async () => { events.push('page'); return { screenshotAvailable: true }; }); });
afterEach(() => { vi.restoreAllMocks(); card.remove(); });

describe('the page of a finished card', () => {
  it('is called in three window sizes with a preview that only runs for this', async () => {
    const approved = save();
    expect(await take(await work(), approved)).toBeNull();
    expect(events).toEqual(['start', 'page', 'page', 'page', 'stop run-1']);
    expect(capture.mock.calls[0]![0]).toEqual({ cardId: card.cardId, url: 'http://127.0.0.1:4100/', viewport: 'desktop' });
    expect(sizes()).toEqual(['desktop', 'tablet', 'mobile']);
  });

  it('leaves a preview alone that a person already opened', async () => {
    const approved = save();
    run = preview('ready', 'mine');
    expect(await take(await work(), approved)).toBeNull();
    expect(events).toEqual(['page', 'page', 'page']);
  });

  it('starts nothing without the approval of exactly this preview', async () => {
    const found = await work();
    expect(previewApproval(card.store, card.projectId, null)).toEqual({ state: 'none', preview: null });
    expect(await take(found, null)).toBeNull();
    const approved = save();
    expect(previewApproval(card.store, card.projectId, null)).toEqual({ state: 'off', preview: { command: 'node server.js --host=127.0.0.1 --port={port}', fingerprint: approved } });
    expect(previewApproval(card.store, card.projectId, approved).state).toBe('on');
    save('Other marker');
    expect(previewApproval(card.store, card.projectId, approved).state).toBe('changed');
    expect(await take(found, approved)).toBe('approval');
    expect(events).toEqual([]);
  });

  it('looks at the approval once more right before the command runs', async () => {
    const approved = save();
    meanwhile = () => { save('Other marker'); };
    expect(await take(await work(), approved)).toBe('approval');
    expect(events).toEqual([]);
  });

  it('does not show the project folder as the work of this card', async () => {
    const approved = save();
    expect(await take({ ...await work(), scope: 'project' }, approved)).toBe('folder');
    expect(await take(await work(false), approved)).toBe('folder');
    expect(events).toEqual([]);
  });

  it('says so when the preview does not get ready, and leaves nothing running', async () => {
    const approved = save(), found = await work();
    becomes = 'failed';
    expect(await take(found, approved)).toBe('preview');
    run = null; events = []; becomes = 'starting';
    expect(await take(found, approved)).toBe('preview');
    expect(events).toEqual(['start', 'stop run-1']);
    expect(capture).not.toHaveBeenCalled();
  });

  it('waits as long as the preview itself may take to start', async () => {
    const approved = save(), found = await work(), now = Date.now;
    let ahead = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
    becomes = 'starting';
    meanwhile = () => { setTimeout(() => { ahead = 50_000; }, 30); setTimeout(() => { run = preview('ready'); }, 200); };
    const patient = new PagePictures(card.store, runner, { capture: (_store, input) => capture(input), every: 5 });
    expect(await patient.take(found, approved, new AbortController().signal)).toBeNull();
    expect(sizes()).toHaveLength(3);
  });

  it('keeps the pictures it got when one size fails', async () => {
    const approved = save();
    capture.mockImplementationOnce(async () => { throw new Error('no window'); });
    expect(await take(await work(), approved)).toBe('preview');
    expect(sizes()).toEqual(['desktop', 'tablet', 'mobile']);
    expect(events.at(-1)).toBe('stop run-1');
    // A page that did not load leaves a report without a picture.
    capture.mockImplementationOnce(async () => ({ screenshotAvailable: false }));
    expect(await take((await finishedWork(card.store, card.cardId)) as FinishedWork, approved)).toBe('preview');
  });

  it('waits until other page calls have ended', async () => {
    const approved = save();
    busy = 3;
    capture.mockImplementation(async () => { expect(busy).toBeLessThan(0); return { screenshotAvailable: true }; });
    expect(await take(await work(), approved)).toBeNull();
    expect(sizes()).toHaveLength(3);
  });

  it('ends at once when it is stopped', async () => {
    const approved = save(), stop = new AbortController();
    capture.mockImplementationOnce(async () => { stop.abort(); return { screenshotAvailable: true }; });
    await take(await work(), approved, stop.signal);
    expect(sizes()).toEqual(['desktop']);
    expect(events).toEqual(['start', 'stop run-1']);
  });

  it('does not wait for a preview any longer once it is stopped, and calls that no problem', async () => {
    const approved = save(), found = await work(), stop = new AbortController();
    becomes = 'starting';
    setTimeout(() => stop.abort(), 30);
    expect(await pages(60_000).take(found, approved, stop.signal)).toBeNull();
    expect(events).toEqual(['start', 'stop run-1']);
  }, 5_000);
});
