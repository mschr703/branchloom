import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { DictationService } from '../../src/main/voice/dictation-service';

const id = '3f0c7e0a-6a0e-4c1c-9c55-0d5f0f4a1b2c';
function worker() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  child.kill.mockImplementation(() => { child.emit('close', null); return true; });
  return child;
}
function service() {
  const children: ReturnType<typeof worker>[] = [];
  const spawnProcess = vi.fn(() => { const child = worker(); children.push(child); return child; });
  const power = new EventEmitter(); const announce = vi.fn();
  return { children, power, announce, spawnProcess, dictation: new DictationService({ power, announce,
    options: { modelDirectory: join(tmpdir(), 'models'), spawnProcess: spawnProcess as never } }) };
}
const clip = new Uint8Array(200);

it('ends the speech model when the person cancels', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.cancel(id);
  await expect(text).rejects.toThrow('abgebrochen');
  expect(children[0]!.kill).toHaveBeenCalledTimes(1);
});

it('does not touch another recognition, and forgets a finished one', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.cancel('another');
  expect(children[0]!.kill).not.toHaveBeenCalled();
  children[0]!.stdout.write(JSON.stringify({ text: 'Hallo' })); await new Promise(done => setTimeout(done, 0)); children[0]!.emit('close', 0);
  await expect(text).resolves.toBe('Hallo');
  dictation.cancel(id);
  expect(children[0]!.kill).not.toHaveBeenCalled();
});

it('still works without an id, as the older buttons call it', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, undefined, undefined);
  children[0]!.stdout.write(JSON.stringify({ text: 'Hallo' })); await new Promise(done => setTimeout(done, 0)); children[0]!.emit('close', 0);
  await expect(text).resolves.toBe('Hallo');
});

it('refuses an id that is no id, and one that is already in use', async () => {
  const { dictation, spawnProcess } = service();
  await expect(dictation.transcribe(clip, 'de', 'x')).rejects.toThrow('Kennung');
  await expect(dictation.transcribe(clip, 'de', { toString: () => id } as never)).rejects.toThrow('Kennung');
  expect(spawnProcess).not.toHaveBeenCalled();
  const first = dictation.transcribe(clip, 'de', id);
  await expect(dictation.transcribe(clip, 'de', id)).rejects.toThrow('Kennung');
  expect(spawnProcess).toHaveBeenCalledTimes(1);
  dictation.cancel(id); await expect(first).rejects.toThrow();
});

it('ends every recognition and tells the window when the computer is locked or goes to sleep', async () => {
  for (const event of ['lock-screen', 'suspend']) {
    const { dictation, children, power, announce } = service();
    const text = dictation.transcribe(clip, 'de', id);
    power.emit(event);
    await expect(text).rejects.toThrow('abgebrochen');
    expect(children[0]!.kill).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
  }
});

it('leaves no speech model behind when the app closes', async () => {
  const { dictation, children, power, announce } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.dispose();
  await expect(text).rejects.toThrow('abgebrochen');
  expect(children[0]!.kill).toHaveBeenCalledTimes(1);
  power.emit('lock-screen');
  expect(announce).not.toHaveBeenCalled();
});
