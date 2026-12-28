import { mkdirSync, statSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { speechModelIds, speechModels, type SpeechModelFacts, type SpeechModelId, type SpeechModelProblem, type SpeechModelState } from '../../shared/speech-models';
import type { SpeechProcess, StartSpeechProcess } from './speech-process';

type Catalog = Readonly<Record<SpeechModelId, Pick<SpeechModelFacts, 'archive' | 'files' | 'previous'>>>;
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

  private localSource(id: SpeechModelId, bytes: number) {
    const current = this.catalog[id];
    return current.previous?.archive.bytes === bytes ? current.previous : current;
  }

  load(id: SpeechModelId): void {
    if (this.job) throw new Error('Es wird schon ein Sprachmodell geladen.');
    const saved = size(this.path(id, '.part')) ?? 0;
    const source = this.localSource(id, saved);
    const { archive, files } = source;
    const have = saved > archive.bytes ? 0 : saved;
    const needed = archive.bytes - have + Object.values(files).reduce((sum, file) => sum + file.bytes, 0), space = this.input.space();
    if (space !== null && space < needed + SPARE_BYTES) { this.look(id, 'space'); this.tell(); return; }
    const job = this.job = { id, stop: new AbortController(), process: null, finished: Promise.resolve() };
    this.show(id, have === archive.bytes ? { status: 'checking', done: 0, problem: null } : { status: 'loading', done: have, problem: null });
    job.finished = this.run(job, source).then(() => null, (reason: unknown) => problemOf(reason)).then(problem => {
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

  private async run(job: NonNullable<SpeechModels['job']>, { archive, files }: Catalog[SpeechModelId]): Promise<void> {
    const { id } = job, part = this.path(id, '.part'), fresh = this.path(id, '.new');
    try {
      mkdirSync(this.input.folder, { recursive: true });
      if (archive === this.catalog[id].archive) await this.download(id, part, job.stop.signal);
      job.stop.signal.throwIfAborted();
      this.show(id, { status: 'checking', done: 0 });
      await this.erase(fresh);
      job.stop.signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const process = job.process = this.input.start();
        let step: 'checking' | 'unpacking' = 'checking';
        const fail = (problem: SpeechModelProblem) => () => reject(new LoadProblem(problem === 'failed' ? step : problem));
        job.stop.signal.addEventListener('abort', fail('failed'), { once: true });
        process.onExit(fail('failed'));
        process.onReply(reply => {
          if (reply.kind === 'progress') { step = reply.step; this.show(id, { status: step, done: reply.done }); }
          else if (reply.kind === 'installed') resolve();
          else fail(reply.kind === 'failed' ? reply.problem : 'failed')();
        });
        process.send({ kind: 'install', install: { archive: part, target: fresh, expected: archive, files } });
      }).finally(() => job.process?.end());
      job.stop.signal.throwIfAborted();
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
    const receive = async <T>(read: () => Promise<T>): Promise<T> => {
      const timer = setTimeout(() => stalled.abort(), this.input.stallMs ?? STALL_MS);
      try { return await read(); }
      catch { throw new LoadProblem('offline'); }
      finally { clearTimeout(timer); }
    };
    const response = await receive(() => this.input.fetch(url, { signal: AbortSignal.any([signal, stalled.signal]), headers: done ? { Range: `bytes=${done}-` } : {} }));
    const range = response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    // A publisher may replace an asset under the same URL. Never loop on a range
    // beyond its actual end, or mistake a known different release for a lost network.
    const length = response.headers.get('content-length');
    const total = response.status === 200 && !response.headers.has('content-encoding') ? length :
      response.status === 206 ? range?.[3] : response.status === 416 ?
        response.headers.get('content-range')?.match(/^bytes \*\/(\d+)$/i)?.[1] : undefined;
    if (total && /^\d+$/.test(total) && Number(total) !== bytes) {
      void response.body?.cancel().catch(() => undefined);
      throw new LoadProblem('version');
    }
    const continues = response.status === 206 && range && Number(range[1]) === done && Number(range[2]) >= done && Number(range[2]) < bytes && Number(range[3]) === bytes;
    if (!response.body || !continues && response.status !== 200) {
      void response.body?.cancel().catch(() => undefined);
      throw new LoadProblem('server');
    }
    if (!continues) done = 0;
    const reader = response.body.getReader();
    try {
      signal.throwIfAborted();
      const file = await open(part, continues ? 'a' : 'w');
      try {
        // The last byte may arrive without a clean network close. Only the worker's
        // archive and file checks decide whether this download can be installed.
        while (done < bytes) {
          signal.throwIfAborted();
          const chunk = await receive(() => reader.read());
          if (chunk.done) throw new LoadProblem('offline');
          if (done + chunk.value.length > bytes) throw new LoadProblem('damaged');
          await file.writeFile(chunk.value);
          done += chunk.value.length;
          this.show(id, { done });
        }
      } finally { await file.close(); }
    } finally { void reader.cancel().catch(() => undefined); }
  }

  /** What is on the disk decides, not what was last shown. */
  private look(id: SpeechModelId, problem: SpeechModelProblem | null = null): void {
    const done = size(this.path(id, '.part')) ?? 0, { archive } = this.localSource(id, done);
    const { files, previous } = this.catalog[id];
    const complete = (expected: typeof files) => Object.entries(expected).every(([name, file]) => size(join(this.path(id), name)) === file.bytes);
    const installed = complete(files) || (previous && complete(previous.files));
    const status = installed ? 'ready' : done > archive.bytes ? 'damaged' : done ? 'paused' : exists(this.path(id)) ? 'damaged' : 'none';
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
function problemOf(reason: unknown): SpeechModelProblem {
  return reason instanceof LoadProblem ? reason.problem : (reason as { code?: unknown } | null)?.code === 'ENOSPC' ? 'space' : 'failed';
}
