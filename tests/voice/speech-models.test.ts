import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpeechModels } from '../../src/main/voice/speech-models';
import { FakeSpeechProcess } from './fake-speech-process';

const packed = Buffer.from('0123456789'.repeat(10)), content = Buffer.from('model');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const catalog = Object.fromEntries((['whisper-base', 'parakeet-v3', 'x-asr-zh-en'] as const).map(id => [id, {
  archive: { url: `https://models.example/${id}.tar.bz2`, bytes: packed.length, sha256: sha256(packed) },
  files: { 'encoder.onnx': { bytes: content.length, sha256: sha256(content) } },
}])) as ConstructorParameters<typeof SpeechModels>[0]['catalog'];

let folder: string, models: SpeechModels;
const requests: Array<{ url: string; range: string | null }> = [];
let respond: (range: number, signal: AbortSignal) => Response;
const changed = vi.fn(), released = vi.fn();
let space: number | null;
function open() {
  models = new SpeechModels({ folder, catalog, start: FakeSpeechProcess.start, changed, release: released, space: () => space, stallMs: 80,
    fetch: async (url, init) => {
      const range = new Headers(init.headers).get('range');
      requests.push({ url, range });
      return respond(Number(range?.match(/\d+/)?.[0] ?? 0), init.signal!);
    } });
}
const state = (id = 'whisper-base') => models.list().find(model => model.id === id)!;
const part = () => join(folder, 'whisper-base.part');
const settled = (status: string) => vi.waitFor(() => {
  expect(state().status).toBe(status);
  // The UI can announce checking while the previous staging directory is still being cleared.
  if (status === 'checking') expect(FakeSpeechProcess.made.at(-1)?.ended).toBe(false);
});
const whole = (range: number) => new Response(new Uint8Array(packed.subarray(range)), { status: range ? 206 : 200, headers: range ? { 'content-range': `bytes ${range}-99/100` } : {} });
/** Sends some bytes and then nothing more. */
const stuck = (bytes: number) => (range: number, signal: AbortSignal) => new Response(new ReadableStream({
  start(controller) { controller.enqueue(new Uint8Array(packed.subarray(range, range + bytes))); signal.addEventListener('abort', () => controller.error(signal.reason)); },
}), { status: range ? 206 : 200, headers: range ? { 'content-range': `bytes ${range}-99/100` } : {} });
/** What the real process does once the archive is fine. */
function finishInstall() {
  const worker = FakeSpeechProcess.made.at(-1)!, [request] = worker.requests;
  if (request?.kind !== 'install') throw new Error('no install');
  mkdirSync(request.install.target, { recursive: true });
  writeFileSync(join(request.install.target, 'encoder.onnx'), content);
  worker.answer({ kind: 'installed' });
  return request.install;
}

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'speech-models-')); requests.length = 0; FakeSpeechProcess.reset(); changed.mockReset(); released.mockReset(); space = 1e12; respond = whole; open(); });
afterEach(() => { models.dispose(); rmSync(folder, { recursive: true, force: true }); });

describe('speech models on this device', () => {
  it('distinguishes a replaced release from a network failure on both first download and resume', async () => {
    respond = () => new Response(new Uint8Array(99), { headers: { 'content-length': '99' } });
    models.load('whisper-base');
    await vi.waitFor(() => expect(state()).toMatchObject({ status: 'none', problem: 'version' }));
    expect(existsSync(part())).toBe(false);
    writeFileSync(part(), packed.subarray(0, 99));
    respond = () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */99' } });
    models.load('whisper-base');
    await settled('paused');
    expect(state()).toMatchObject({ done: 99, problem: 'version' });
    expect(FakeSpeechProcess.made).toEqual([]);
  });

  it('retains the earlier single-file encoder and checks its complete archived download without network access', async () => {
    const previous = catalog!['whisper-base'];
    const current = {
      ...previous, previous, archive: { ...previous.archive, bytes: 99 },
      files: { ...previous.files, 'encoder.weights': { bytes: 10, sha256: 'unused' } },
    };
    const local = { ...catalog!, 'whisper-base': current };
    const create = () => new SpeechModels({ folder, catalog: local, start: FakeSpeechProcess.start, changed,
      release: released, space: () => space, fetch: async () => { throw Error('unexpected network request'); } });
    writeFileSync(part(), packed);
    models.dispose(); models = create();
    expect(state()).toMatchObject({ status: 'paused', done: 100, total: 100 });
    models.load('whisper-base');
    await settled('checking');
    expect(finishInstall().expected).toEqual(previous.archive);
    await settled('ready');
    models.dispose(); models = create();
    expect(models.ready()).toEqual(['whisper-base']);
  });

  it('loads nothing by itself', async () => {
    expect(models.list().map(model => model.status)).toEqual(['none', 'none', 'none']);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(requests).toEqual([]);
  });

  it('downloads, checks, unpacks and is then ready, also after a restart', async () => {
    models.load('whisper-base');
    expect(state()).toMatchObject({ status: 'loading', done: 0, total: 100 });
    await settled('checking');
    expect(readFileSync(part()).equals(packed)).toBe(true);
    FakeSpeechProcess.made[0]!.answer({ kind: 'progress', step: 'unpacking', done: 40 });
    expect(state()).toMatchObject({ status: 'unpacking', done: 40 });
    const install = finishInstall();
    expect(install).toMatchObject({ archive: part(), expected: { bytes: 100, sha256: sha256(packed) } });
    await settled('ready');
    expect(FakeSpeechProcess.made[0]!.ended).toBe(true);
    expect(readdirSync(folder)).toEqual(['whisper-base']);
    expect(models.ready()).toEqual(['whisper-base']);
    expect(changed).toHaveBeenCalled();
    models.dispose(); open();
    expect(state().status).toBe('ready');
    expect(requests).toHaveLength(1);
  });

  it('keeps what arrived when the connection breaks and continues there', async () => {
    respond = stuck(30);
    models.load('whisper-base');
    await settled('paused');
    expect(state()).toMatchObject({ done: 30, problem: 'offline' });
    models.dispose(); open();
    expect(state()).toMatchObject({ status: 'paused', done: 30, problem: null });
    respond = whole;
    models.load('whisper-base');
    await settled('checking');
    expect(requests.at(-1)!.range).toBe('bytes=30-');
    expect(readFileSync(part()).equals(packed)).toBe(true);
  });

  it('checks a complete download even if the stream fails after its last byte', async () => {
    respond = () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(packed)); },
      pull(controller) { controller.error(new Error('connection reset')); },
    }));
    models.load('whisper-base');
    await settled('checking');
    expect(readFileSync(part()).equals(packed)).toBe(true);
    expect(models.ready()).toEqual([]);
    finishInstall(); await settled('ready');
    expect(requests).toHaveLength(1);
  });

  it('requests only the missing byte and checks the whole archive before use', async () => {
    writeFileSync(part(), packed.subarray(0, -1)); models.dispose(); open();
    expect(state()).toMatchObject({ status: 'paused', done: 99, total: 100 });
    respond = () => new Response(new Uint8Array([0]), { status: 206, headers: { 'content-range': 'bytes 98-99/100' } });
    models.load('whisper-base'); await settled('paused');
    expect(state()).toMatchObject({ done: 99, problem: 'server' });
    expect(FakeSpeechProcess.made).toEqual([]);
    respond = whole;
    models.load('whisper-base'); await settled('checking');
    expect(requests.at(-1)?.range).toBe('bytes=99-');
    expect(readFileSync(part()).equals(packed)).toBe(true);
    expect(models.ready()).toEqual([]);
    finishInstall(); await settled('ready');
  });

  it('rechecks a complete local archive without downloading after a failed unpack or restart', async () => {
    writeFileSync(part(), packed); models.dispose(); open();
    expect(state()).toMatchObject({ status: 'paused', done: 100, total: 100 });
    models.load('whisper-base');
    expect(state()).toMatchObject({ status: 'checking', done: 0 });
    await vi.waitFor(() => expect(FakeSpeechProcess.made).toHaveLength(1));
    const worker = FakeSpeechProcess.made[0]!;
    worker.answer({ kind: 'progress', step: 'unpacking', done: 100 });
    expect(models.ready()).toEqual([]);
    worker.answer({ kind: 'failed', problem: 'failed', detail: 'write failed' });
    await settled('paused');
    expect(state()).toMatchObject({ done: 100, problem: 'unpacking' });
    expect(models.ready()).toEqual([]);
    models.load('whisper-base');
    await vi.waitFor(() => expect(FakeSpeechProcess.made).toHaveLength(2));
    finishInstall(); await settled('ready');
    expect(requests).toEqual([]);
  });

  it('starts from the beginning when the server cannot continue', async () => {
    writeFileSync(part(), packed.subarray(0, 30)); models.dispose(); open();
    respond = () => whole(0);
    models.load('whisper-base');
    await settled('checking');
    expect(readFileSync(part()).equals(packed)).toBe(true);
  });

  it('cancels without leaving anything behind, during the download and while unpacking', async () => {
    respond = stuck(30);
    models.load('whisper-base');
    await vi.waitFor(() => expect(state().done).toBe(30));
    await models.cancel('whisper-base');
    expect(state()).toMatchObject({ status: 'none', done: 0, problem: null });
    expect(readdirSync(folder)).toEqual([]);
    respond = whole;
    models.load('whisper-base');
    await settled('checking');
    await models.cancel('whisper-base');
    expect(FakeSpeechProcess.made.at(-1)!.ended).toBe(true);
    expect(readdirSync(folder)).toEqual([]);
    expect(state().status).toBe('none');
  });

  it('names no network, a server error, too little space and a damaged download', async () => {
    respond = () => { throw new TypeError('fetch failed'); };
    models.load('whisper-base'); await settled('none'); expect(state().problem).toBe('offline');
    respond = () => new Response('gone', { status: 404 });
    models.load('whisper-base'); await settled('none'); expect(state().problem).toBe('server');
    expect(existsSync(part())).toBe(false);
    space = 50;
    models.load('whisper-base'); expect(state()).toMatchObject({ status: 'none', problem: 'space' });
    space = null; respond = whole;
    models.load('whisper-base'); await settled('checking');
    FakeSpeechProcess.made.at(-1)!.answer({ kind: 'failed', problem: 'damaged', detail: '' });
    await settled('none'); expect(state().problem).toBe('damaged');
    expect(readdirSync(folder)).toEqual([]);
    models.load('whisper-base'); await settled('checking');
    FakeSpeechProcess.made.at(-1)!.crash();
    await settled('paused'); expect(state().problem).toBe('checking');
  });

  it('takes no more bytes than announced', async () => {
    respond = () => new Response(new Uint8Array(500));
    models.load('whisper-base');
    await settled('none');
    expect(state().problem).toBe('damaged');
    expect(existsSync(part())).toBe(false);
  });

  it('loads one model at a time', async () => {
    respond = stuck(30);
    models.load('whisper-base');
    expect(() => models.load('parakeet-v3')).toThrow('schon ein Sprachmodell');
    expect(() => models.load('whisper-base')).toThrow('schon ein Sprachmodell');
  });

  it('notices missing or cut files and loads them again', async () => {
    mkdirSync(join(folder, 'whisper-base')); writeFileSync(join(folder, 'whisper-base', 'encoder.onnx'), 'mo');
    models.dispose(); open();
    expect(state().status).toBe('damaged');
    expect(models.ready()).toEqual([]);
    models.load('whisper-base');
    await settled('checking'); finishInstall(); await settled('ready');
    expect(readFileSync(join(folder, 'whisper-base', 'encoder.onnx')).equals(content)).toBe(true);
  });

  it('removes a model after the recognition let go of it', async () => {
    models.load('whisper-base'); await settled('checking'); finishInstall(); await settled('ready');
    released.mockImplementation(() => expect(existsSync(join(folder, 'whisper-base'))).toBe(true));
    await models.remove('whisper-base');
    expect(released).toHaveBeenCalledTimes(1);
    expect(state().status).toBe('none');
    expect(readdirSync(folder)).toEqual([]);
  });
});
