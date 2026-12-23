import { mkdirSync, statSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { speechModelIds, speechModels, type SpeechModelFacts, type SpeechModelId, type SpeechModelProblem, type SpeechModelState } from '../../shared/speech-models';
import type { SpeechProcess, StartSpeechProcess } from './speech-process';

type Catalog = Readonly<Record<SpeechModelId, Pick<SpeechModelFacts, 'archive' | 'files'>>>;
const STALL_MS = 30_000, SPARE_BYTES = 200e6;
class LoadProblem extends Error { constructor(readonly problem: SpeechModelProblem) { super(problem); } }

/**
 * The speech models on this device. Nothing is downloaded until `load` is called. They live beside the app, not in it,
 * so an update keeps them.
 */
export class SpeechModels {
  private readonly states = new Map<SpeechModelId, SpeechModelState>();
  private readonly catalog: Catalog;
  private job: { id: SpeechModelId; stop: AbortController; process: SpeechProcess | null; finished: Promise<void> } | null = null;
  private told = 0;

  constructor(private readonly input: {
    folder: string;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    start: StartSpeechProcess;
    changed: () => void;
    /** Ends a recognition that has the files open. */
    release: () => void;
    /** Free bytes, or null when unknown. */
    space: () => number | null;
    catalog?: Catalog;
    stallMs?: number;
  }) {
    this.catalog = input.catalog ?? speechModels;
    for (const id of speechModelIds) {
      this.look(id);
      // Left over when the app ended in the middle of unpacking.
      void this.erase(this.path(id, '.new')).catch(() => undefined);
    }
  }

  list(): SpeechModelState[] { return speechModelIds.map(id => ({ ...this.states.get(id)! })); }
  ready(): SpeechModelId[] { return speechModelIds.filter(id => this.states.get(id)!.status === 'ready'); }
  path(id: SpeechModelId, ending = ''): string { return join(this.input.folder, id + ending); }

  load(id: SpeechModelId): void {
    if (this.job) throw new Error('Es wird schon ein Sprachmodell geladen.');
    const { archive, files } = this.catalog[id], have = size(this.path(id, '.part')) ?? 0;
    const needed = archive.bytes - have + Object.values(files).reduce((sum, file) => sum + file.bytes, 0), space = this.input.space();
    if (space !== null && space < needed + SPARE_BYTES) { this.look(id, 'space'); this.tell(); return; }
    const job = this.job = { id, stop: new AbortController(), process: null, finished: Promise.resolve() };
    this.show(id, { status: 'loading', done: have, problem: null });
    job.finished = this.run(job).then(() => null, (reason: unknown) => problemOf(reason)).then(problem => {
      if (this.job === job) this.job = null;
      this.look(id, problem);
      this.tell();
    });
  }

  /** The person changed their mind: what already arrived goes as well. */
  async cancel(id: SpeechModelId): Promise<void> {
    const job = this.job;
    if (job?.id !== id) return;
    job.stop.abort(); job.process?.end();
    await job.finished;
    await this.discard(id);
  }

  async remove(id: SpeechModelId): Promise<void> {
    if (this.job?.id === id) throw new Error('Das Sprachmodell wird gerade geladen.');
    this.input.release();
    await this.erase(this.path(id));
    await this.discard(id);
  }

  /** The app closes. A started download can go on next time. */
  dispose(): void { this.job?.stop.abort(); this.job?.process?.end(); }

  private async discard(id: SpeechModelId): Promise<void> {
    await this.erase(this.path(id, '.part'));
    await this.erase(this.path(id, '.new'));
    this.look(id);
    this.tell();
  }

  private async run(job: NonNullable<SpeechModels['job']>): Promise<void> {
    const { id } = job, part = this.path(id, '.part'), fresh = this.path(id, '.new'), { archive, files } = this.catalog[id];
    mkdirSync(this.input.folder, { recursive: true });
    try {
      await this.download(id, part, job.stop.signal);
      await this.erase(fresh);
      job.stop.signal.throwIfAborted();
      this.show(id, { status: 'checking', done: 0 });
      await new Promise<void>((resolve, reject) => {
        const process = job.process = this.input.start();
        const fail = (problem: SpeechModelProblem) => () => reject(new LoadProblem(problem));
        job.stop.signal.addEventListener('abort', fail('failed'), { once: true });
        process.onExit(fail('failed'));
        process.onReply(reply => {
          if (reply.kind === 'progress') this.show(id, { status: reply.step, done: reply.done });
          else if (reply.kind === 'installed') resolve();
          else fail(reply.kind === 'failed' ? reply.problem : 'failed')();
        });
        process.send({ kind: 'install', install: { archive: part, target: fresh, expected: archive, files } });
      }).finally(() => job.process?.end());
      if (exists(this.path(id))) { this.input.release(); await this.erase(this.path(id)); }
      await rename(fresh, this.path(id));
      await this.erase(part);
    } catch (reason) {
      await this.erase(fresh).catch(() => undefined);
      if (problemOf(reason) === 'damaged') await this.erase(part).catch(() => undefined);
      throw reason;
    }
  }

  private async download(id: SpeechModelId, part: string, signal: AbortSignal): Promise<void> {
    const { url, bytes } = this.catalog[id].archive;
    let done = size(part) ?? 0;
    if (done > bytes) { await this.erase(part); done = 0; }
    if (done === bytes) return;
    const stalled = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(), this.input.stallMs ?? STALL_MS); };
    alive();
    try {
      const response = await this.input.fetch(url, { signal: AbortSignal.any([signal, stalled.signal]), headers: done ? { Range: `bytes=${done}-` } : {} });
      const continues = response.status === 206 && response.headers.get('content-range')?.startsWith(`bytes ${done}-`);
      if (!response.body || !continues && response.status !== 200) { await response.body?.cancel(); throw new LoadProblem('offline'); }
      if (!continues) done = 0;
      const file = await open(part, continues ? 'a' : 'w');
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          alive();
          done += chunk.length;
          if (done > bytes) throw new LoadProblem('damaged');
          await file.writeFile(chunk);
          this.show(id, { done });
        }
      } finally { await file.close(); }
      if (done < bytes) throw new LoadProblem('offline');
    } catch (reason) {
      if (reason instanceof LoadProblem || (reason as { code?: unknown }).code === 'ENOSPC') throw reason;
      throw new LoadProblem(isFileError(reason) ? 'failed' : 'offline');
    } finally { clearTimeout(timer); }
  }

  /** What is on the disk decides, not what was last shown. */
  private look(id: SpeechModelId, problem: SpeechModelProblem | null = null): void {
    const { archive, files } = this.catalog[id], done = size(this.path(id, '.part')) ?? 0;
    const known = Object.entries(files).filter(([name, file]) => size(join(this.path(id), name)) === file.bytes).length;
    const status = known === Object.keys(files).length ? 'ready' : done ? 'paused' : exists(this.path(id)) ? 'damaged' : 'none';
    this.states.set(id, { id, status, done: status === 'paused' ? done : 0, total: archive.bytes, problem });
  }

  private show(id: SpeechModelId, change: Partial<SpeechModelState>): void {
    const before = this.states.get(id)!;
    this.states.set(id, { ...before, ...change });
    if (change.status && change.status !== before.status || Date.now() - this.told > 200) this.tell();
  }
  private tell(): void { this.told = Date.now(); this.input.changed(); }

  private erase(path: string): Promise<void> { return rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

function size(path: string): number | null { try { const info = statSync(path); return info.isFile() ? info.size : null; } catch { return null; } }
function exists(path: string): boolean { try { statSync(path); return true; } catch { return false; } }
const isFileError = (reason: unknown) => typeof (reason as { syscall?: unknown }).syscall === 'string' && typeof (reason as { path?: unknown }).path === 'string';
function problemOf(reason: unknown): SpeechModelProblem {
  return reason instanceof LoadProblem ? reason.problem : (reason as { code?: unknown } | null)?.code === 'ENOSPC' ? 'space' : 'failed';
}
