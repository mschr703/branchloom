import { mkdtempSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { FeedbackRecorder, type RoundWindows } from '../../src/main/feedback-recorder';
import { feedbackFolder, FeedbackRounds, type Shot } from '../../src/main/feedback-rounds';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { FeedbackBar, FeedbackStart } from '../../src/shared/feedback-round';
import { MAX_FEEDBACK_MS, MAX_FEEDBACK_PICTURES } from '../../src/shared/feedback-round';

const shot: Shot = { bytes: Buffer.from('synthetic picture'), type: 'png', width: 1_280, height: 720 };
const start: FeedbackStart = { voice: { microphone: '', model: 'whisper-base', detect: false, language: 'de' }, look: {} as FeedbackStart['look'], language: 'de', keys: ['F4'], readerId: null };
const sound = new Uint8Array([1, 2, 3]);

function fixture({ hear = async () => 'Die soll größer sein.' }: { hear?: (sound: Uint8Array) => Promise<string> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-feedback-recorder-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { recorder.dispose(); store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic project', path: root }), scope = { projectId: project.id };
  let now = 1_000_000, taken: string[] = [];
  const bars: (FeedbackBar | null)[] = [], pictures: string[] = [], ended: string[] = [], keys = new Map<string, () => void>();
  const windows: RoundWindows & { draws: boolean; fails: boolean; kept: () => void } = { draws: false, fails: false, kept: () => undefined, open: bar => bars.push(bar), update: bar => bars.push(bar), close: () => bars.push(null),
    drawing: () => windows.draws, keepDrawing: () => windows.draws ? new Promise(resolve => { windows.kept = resolve; }) : Promise.resolve(), shoot: async () => { if (windows.fails) throw new Error('No picture'); return shot; }, showPicture: id => pictures.push(id) };
  const make = () => new FeedbackRecorder({ rounds: new FeedbackRounds(store), windows, hear, prepare: () => undefined, changed: () => undefined, over: () => undefined, ended: id => ended.push(id), now: () => now,
    keys: { register: (key, press) => { if (taken.includes(key)) return false; keys.set(key, press); return true; }, unregister: key => keys.delete(key) } });
  let recorder = make();
  return { scope, windows, bars, pictures, ended, keys, root, get recorder() { return recorder; }, get rounds() { return new FeedbackRounds(store); }, get store() { return store; },
    pass: (ms: number) => { now += ms; }, block: (...names: string[]) => { taken = names; }, bar: () => bars.at(-1)!,
    restart: () => { recorder.dispose(); store.close(); store = new StudioStore(file); new FeedbackRounds(store).recover(); recorder = make(); },
    async run(ms = 5_000) { recorder.start(scope, start); recorder.microphone('open'); now += ms; } };
}

afterEach(() => { vi.useRealTimers(); });

describe('a feedback round while it runs', () => {
  it('writes down what is said, takes pictures only on request and ends with everything in place', async () => {
    const f = fixture();
    await f.run(4_000);
    expect(f.pictures).toEqual([]);
    f.keys.get('F4')!();
    await vi.waitFor(() => expect(f.pictures).toHaveLength(1));
    f.recorder.piece(3_000, 6_000, sound);
    f.pass(3_000);
    const finish = f.recorder.finish();
    expect(f.bar()).toMatchObject({ state: 'finishing' });
    f.recorder.microphone('closed');
    await finish;
    await vi.waitFor(() => expect(f.ended).toHaveLength(1));
    expect(f.rounds.find(f.scope)).toMatchObject({ ended: true, interrupted: false, spokenMs: 7_000, waiting: 0,
      pieces: [{ at: 3_000, until: 6_000, text: 'Die soll größer sein.' }], pictures: [{ at: 4_000, width: 1_280, height: 720, marked: false }] });
    expect(f.bar()).toBeNull(); expect(f.keys.size).toBe(0); expect(f.recorder.current()).toBeNull();
  });

  it('hands over the last words that come with the end', async () => {
    const f = fixture();
    await f.run();
    const finish = f.recorder.finish();
    f.recorder.piece(4_000, 5_000, sound);
    f.recorder.microphone('closed');
    await finish;
    await vi.waitFor(() => expect(f.ended).toHaveLength(1));
    expect(f.rounds.find(f.scope)!.pieces).toHaveLength(1);
  });

  it('does not count a break and goes on in the same round', async () => {
    const f = fixture();
    await f.run(5_000);
    f.recorder.pause(); f.recorder.microphone('closed');
    f.pass(60_000);
    expect(f.bar()).toMatchObject({ state: 'paused', spokenMs: 5_000, since: null });
    f.recorder.resume(); f.recorder.microphone('open'); f.pass(2_000);
    f.recorder.piece(500, 1_500, sound);
    await vi.waitFor(() => expect(f.rounds.find(f.scope)).toMatchObject({ waiting: 0, pieces: [{ at: 5_500, until: 6_500 }] }));
  });

  it('keeps words and pictures when the app ends in the middle, and goes on later', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const f = fixture({ hear: async () => { await new Promise<void>(resolve => { release = resolve; }); return 'nie fertig'; } });
    await f.run();
    await f.recorder.photo();
    f.recorder.piece(1_000, 2_000, sound);
    f.restart();
    expect(vi.getTimerCount()).toBe(0);
    release();
    await vi.advanceTimersByTimeAsync(5_000);
    const saved = f.rounds.find(f.scope)!;
    expect(saved).toMatchObject({ ended: true, interrupted: true, waiting: 0, pieces: [{ at: 1_000, text: null }] });
    expect(f.rounds.pictureBytes(saved.id, saved.pictures[0]!.id).toString()).toBe('synthetic picture');
    f.recorder.start(f.scope, start);
    expect(f.recorder.current()!.id).toBe(saved.id);
    expect(f.bar()).toMatchObject({ state: 'starting', pictures: 1 });
    f.recorder.dispose();
  });

  it('still saves pending speech when only the window closes', async () => {
    const pending = Promise.withResolvers<string>();
    const f = fixture({ hear: () => pending.promise });
    await f.run();
    f.recorder.piece(0, 900, sound);
    f.recorder.stopRecording();
    expect(f.recorder.current()).toBeNull();
    expect(f.keys.size).toBe(0);
    pending.resolve('Still here');
    await vi.waitFor(() => expect(f.rounds.find(f.scope)).toMatchObject({ waiting: 0, pieces: [{ text: 'Still here' }] }));
    await f.run();
    expect(f.recorder.current()?.state).toBe('recording');
  });

  it.each(['answer', 'failure'])('ignores a late speech %s after shutdown without retrying or finishing a round', async outcome => {
    const pending = Promise.withResolvers<string>();
    const hear = vi.fn(() => pending.promise);
    const f = fixture({ hear });
    await f.run();
    f.recorder.piece(0, 900, sound);
    f.recorder.piece(1_000, 1_900, sound);
    const finish = f.recorder.finish();
    f.recorder.microphone('closed');
    await finish;
    expect(f.ended).toEqual([]);
    f.restart();
    if (outcome === 'answer') pending.resolve('Too late');
    else pending.reject(new Error('Stopped'));
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(hear).toHaveBeenCalledTimes(1);
    expect(f.ended).toEqual([]);
    expect(f.rounds.find(f.scope)).toMatchObject({ waiting: 0, pieces: [{ text: null }, { text: null }] });
  });

  it('stops listening when the computer is locked, loses no word and never starts again by itself', async () => {
    let fail = true;
    const f = fixture({ hear: async () => { if (fail) throw new Error('Die Erkennung wurde abgebrochen.'); return 'Der Ton ist zu laut.'; } });
    await f.run();
    f.recorder.piece(1_000, 2_000, sound);
    f.recorder.lock(); f.recorder.microphone('closed');
    expect(f.bar()).toMatchObject({ state: 'paused', problem: 'locked' });
    fail = false;
    f.recorder.unlocked();
    await vi.waitFor(() => expect(f.rounds.find(f.scope)!.pieces).toMatchObject([{ text: 'Der Ton ist zu laut.' }]));
    expect(f.bar()).toMatchObject({ state: 'paused' });
  });

  it('says at the first failure that nothing is written down, and takes it back with the next words', async () => {
    const waiting: { resolve(text: string): void; reject(reason: Error): void }[] = [], broken = () => new Error('Das Sprachmodell lässt sich nicht verwenden.');
    const f = fixture({ hear: () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); }) });
    await f.run();
    for (const at of [0, 1_000, 2_000]) f.recorder.piece(at, at + 900, sound);
    waiting[0]!.reject(broken());
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    expect(f.bar()).toMatchObject({ state: 'recording', problem: 'unwritten' });
    waiting[1]!.reject(broken());
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    expect(f.bar()).toMatchObject({ problem: 'unwritten' });
    waiting[2]!.resolve('Der Boden ist zu dunkel.');
    await vi.waitFor(() => expect(waiting).toHaveLength(4));
    expect(f.bar()!.problem).toBeUndefined();
    // A cough is no failure, and a microphone that is gone matters more.
    waiting[3]!.reject(new Error('Keine verständliche Sprache erkannt.'));
    await vi.waitFor(() => expect(f.rounds.find(f.scope)).toMatchObject({ waiting: 0 }));
    expect(f.bar()!.problem).toBeUndefined();
    f.recorder.piece(3_000, 3_900, sound); f.recorder.microphone('lost');
    waiting[4]!.reject(broken());
    await vi.waitFor(() => expect(waiting).toHaveLength(6));
    expect(f.bar()).toMatchObject({ state: 'paused', problem: 'lost' });
  });

  it('says when words could not be understood and drops sounds without words', async () => {
    const answers = ['x', new Error('Das Sprachmodell lässt sich nicht verwenden.'), new Error('Das Sprachmodell lässt sich nicht verwenden.'), new Error('Keine verständliche Sprache erkannt.')];
    const f = fixture({ hear: async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next; } });
    await f.run();
    for (const at of [0, 1_000, 2_000]) f.recorder.piece(at, at + 900, sound);
    await vi.waitFor(() => expect(f.rounds.find(f.scope)).toMatchObject({ waiting: 0, pieces: [{ at: 0, text: 'x' }, { at: 1_000, text: null }] }));
    expect(f.rounds.find(f.scope)!.pieces).toHaveLength(2);
  });

  it('shows what is wrong with the microphone or the picture and stays open', async () => {
    const f = fixture();
    f.recorder.start(f.scope, start);
    f.recorder.microphone('denied');
    expect(f.bar()).toMatchObject({ state: 'paused', problem: 'denied' });
    await f.recorder.photo();
    expect(f.pictures).toHaveLength(1);
    f.windows.fails = true;
    await f.recorder.photo();
    expect(f.bar()).toMatchObject({ problem: 'picture', pictures: 1 });
    f.windows.fails = false; f.windows.draws = true;
    await f.recorder.photo();
    expect(f.pictures).toHaveLength(1);
  });

  it('does not promise a key that another program holds', () => {
    const f = fixture();
    f.block('F4');
    f.recorder.start(f.scope, start);
    expect(f.bar()).toMatchObject({ photoKeys: [] });
    expect(() => f.recorder.start(f.scope, start)).toThrow('läuft schon');
  });

  it('ends without an answer of the bar and discards everything on request', async () => {
    const f = fixture();
    await f.run();
    await f.recorder.photo();
    vi.useFakeTimers();
    const finish = f.recorder.finish();
    await vi.advanceTimersByTimeAsync(4_000);
    await finish;
    const id = f.ended[0]!, folder = join(feedbackFolder(f.store.worktreeBase), 'rounds');
    expect(readdirSync(folder)).toEqual([id]);
    f.recorder.discard(id);
    expect(f.rounds.find(f.scope)).toBeNull(); expect(existsSync(join(folder, id))).toBe(false);
  });

  it('waits for a drawing that is still open when the round ends', async () => {
    const f = fixture();
    f.recorder.start(f.scope, start);
    await f.recorder.photo();
    f.windows.draws = true;
    const finish = f.recorder.finish();
    await Promise.resolve();
    expect(f.recorder.current()).toMatchObject({ state: 'finishing' }); expect(f.ended).toEqual([]);
    f.windows.kept();
    await finish;
    expect(f.recorder.current()).toBeNull(); expect(f.ended).toHaveLength(1);
  });

  it('has an end for time and pictures', async () => {
    const f = fixture();
    vi.useFakeTimers();
    await f.run(MAX_FEEDBACK_MS + 1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.bar()).toMatchObject({ state: 'paused', problem: 'tooLong' });
    f.recorder.resume();
    expect(f.bar()).toMatchObject({ state: 'paused', problem: 'tooLong' });
    for (let count = 0; count <= MAX_FEEDBACK_PICTURES; count++) await f.recorder.photo();
    expect(f.pictures).toHaveLength(MAX_FEEDBACK_PICTURES);
    expect(f.bar()).toMatchObject({ problem: 'tooManyPictures' });
  });

  it('goes with its project', () => {
    const f = fixture();
    f.recorder.start(f.scope, start);
    f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.scope.projectId);
    expect(f.rounds.find(f.scope)).toBeNull();
    f.recorder.piece(0, 900, sound);
    expect(f.recorder.current()).toBeNull(); expect(f.bar()).toBeNull();
  });
});
