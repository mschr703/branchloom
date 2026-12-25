import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultVoicePython, earlierVoiceSetup, transcribeAudio } from '../../src/main/voice/transcribe';

const models = join(tmpdir(), 'models');
const python = [defaultVoicePython(), 'python3'].find(command =>
  spawnSync(command, ['-c', 'pass'], { windowsHide: true }).status === 0);

function fakeProcess(reply: object) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  child.stdin.on('finish', () => {
    child.stdout.write(JSON.stringify(reply));
    child.emit('close', 0);
  });
  return child;
}

describe('local speech transcription', () => {
  afterEach(() => vi.useRealTimers());
  it('rejects invalid audio before starting Python', async () => {
    const spawnProcess = vi.fn();
    await expect(transcribeAudio(new Uint8Array(99), { spawnProcess: spawnProcess as never }))
      .rejects.toThrow('100 Byte');
    await expect(transcribeAudio(new Uint8Array(8 * 1024 * 1024 + 1), { spawnProcess: spawnProcess as never }))
      .rejects.toThrow('8 MiB');
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it('passes the clip in memory to Python without a shell or network model download', async () => {
    const child = fakeProcess({ text: 'Hallo Jarvis' });
    const spawnProcess = vi.fn(() => child);
    const audio = new Uint8Array(200).fill(7);
    const received: Buffer[] = [];
    child.stdin.on('data', (part: Buffer) => received.push(part));

    await expect(transcribeAudio(audio, {
      python: 'python-test', modelDirectory: models, spawnProcess: spawnProcess as never,
    })).resolves.toBe('Hallo Jarvis');
    expect(Buffer.concat(received)).toEqual(Buffer.from(audio));
    expect(spawnProcess).toHaveBeenCalledWith('python-test', expect.arrayContaining(['-c', models]),
      expect.objectContaining({ shell: false, windowsHide: true }));
    const workerSource = spawnProcess.mock.calls[0]?.[1]?.[1] as string;
    expect(workerSource).toContain('local_files_only=True');
  });

  it.each([[undefined, 'de'], ['de', 'de'], ['en', 'en'], ['fr', 'fr'], ['zh-CN', 'zh'], ['ru', 'ru']] as const)(
    'hands the dictation language %s to the speech model as %s', async (language, code) => {
      const spawnProcess = vi.fn(() => fakeProcess({ text: 'ok' }));
      await transcribeAudio(new Uint8Array(200), { language, modelDirectory: models, spawnProcess: spawnProcess as never });
      expect((spawnProcess.mock.calls as unknown as [string, string[]][])[0]![1].at(-1)).toBe(code);
    });

  it('rejects an unknown dictation language before starting Python', async () => {
    const spawnProcess = vi.fn();
    for (const language of ['es', '', '--help', 'toString', 7]) {
      await expect(transcribeAudio(new Uint8Array(200), { language: language as never, modelDirectory: models,
        spawnProcess: spawnProcess as never })).rejects.toThrow('Diktatsprache');
    }
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it.skipIf(!python)('uses that language in the real Python worker, with a stand-in for the speech model', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-voice-'));
    try {
      const packageRoot = join(root, 'faster_whisper'); const modelRoot = join(root, 'models');
      mkdirSync(packageRoot); mkdirSync(modelRoot);
      writeFileSync(join(packageRoot, 'audio.py'), 'def decode_audio(data, sampling_rate):\n    return [0] * sampling_rate\n');
      writeFileSync(join(packageRoot, '__init__.py'), [
        'from types import SimpleNamespace',
        'spoken = {"de": "Grüße", "zh": "你好", "ru": "Привет"}',
        'class WhisperModel:',
        '    def __init__(self, *args, **options): self.offline = options["local_files_only"]',
        '    def transcribe(self, samples, language, **options):',
        '        return [SimpleNamespace(text=f"{spoken[language]} {self.offline}")], None', ''].join('\n'));
      vi.stubEnv('PYTHONPATH', root);
      // A piped Python on Windows writes the system code page, which has neither Chinese nor Cyrillic letters.
      vi.stubEnv('PYTHONIOENCODING', 'cp1252');
      const dictate = (language: 'de' | 'zh-CN' | 'ru') =>
        transcribeAudio(new Uint8Array(200), { language, modelDirectory: modelRoot, python });
      await expect(dictate('de')).resolves.toBe('Grüße True');
      await expect(dictate('zh-CN')).resolves.toBe('你好 True');
      await expect(dictate('ru')).resolves.toBe('Привет True');
    } finally { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); }
  }, 20_000);

  it('returns a missing-model setup error from the local worker', async () => {
    const spawnProcess = vi.fn(() => fakeProcess({ error: 'Whisper-Modell fehlt. Bitte die lokale Spracheinrichtung ausführen.' }));
    await expect(transcribeAudio(new Uint8Array(200), { modelDirectory: models, spawnProcess: spawnProcess as never }))
      .rejects.toThrow('Whisper-Modell fehlt');
  });

  it('recognizes an earlier setup by its model and its Python, not by an empty folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-voice-'));
    try {
      const setup = join(root, 'python.exe');
      expect(earlierVoiceSetup(join(root, 'missing'), setup)).toBe(false);
      expect(earlierVoiceSetup(root, setup)).toBe(false);
      mkdirSync(join(root, 'models--Systran--faster-whisper-base'));
      expect(earlierVoiceSetup(root, setup)).toBe(true);
      // The model outlives the folder with the Python. Nobody would hear what is said, and a feedback round keeps no sound.
      expect(earlierVoiceSetup(root, null)).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('refuses a relative model directory', async () => {
    await expect(transcribeAudio(new Uint8Array(200), { modelDirectory: './model' }))
      .rejects.toThrow('absoluter Pfad');
  });

  it('stops a hung worker at the configured deadline', async () => {
    vi.useFakeTimers();
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
    });
    const spawnProcess = vi.fn(() => child);
    const result = transcribeAudio(new Uint8Array(200), {
      modelDirectory: models, spawnProcess: spawnProcess as never, timeoutMs: 50,
    });
    const refused = expect(result).rejects.toThrow('Zeitlimit');
    await vi.advanceTimersByTimeAsync(50);
    await refused;
    expect(child.kill).toHaveBeenCalledOnce();
  });
});
