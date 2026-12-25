import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DEFAULT_DICTATION_LANGUAGE, isDictationLanguage, speechModelCode, type DictationLanguage } from '../../shared/dictation-language';

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;
const TRANSCRIBE_TIMEOUT_MS = 120_000;

// The clip stays in memory. Python decodes the browser's WebM/Opus or WAV
// bytes through PyAV and is explicitly forbidden from downloading a model.
// Its JSON stays ASCII: a piped Python on Windows would otherwise write the
// system code page and lose umlauts, Cyrillic and Chinese.
const PYTHON_TRANSCRIBER = String.raw`
import io
import json
import sys
from pathlib import Path

try:
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    model_root = Path(sys.argv[1])
    if not model_root.is_dir():
        raise RuntimeError("Whisper-Modell fehlt. Bitte die lokale Spracheinrichtung ausführen.")
    audio = sys.stdin.buffer.read()
    samples = decode_audio(io.BytesIO(audio), sampling_rate=16000)
    seconds = len(samples) / 16000
    if seconds < 0.2 or seconds > 60:
        raise ValueError("Die Aufnahme muss zwischen 0,2 und 60 Sekunden dauern.")
    model = WhisperModel("base", device="cpu", compute_type="int8", download_root=str(model_root), local_files_only=True)
    segments, _ = model.transcribe(samples, language=sys.argv[2], beam_size=3, vad_filter=True, condition_on_previous_text=False)
    text = " ".join(segment.text.strip() for segment in segments).strip()
    if not text:
        raise ValueError("Keine verständliche Sprache erkannt.")
    print(json.dumps({"text": text}), flush=True)
except ModuleNotFoundError as exc:
    print(json.dumps({"error": "Python-Paket faster-whisper fehlt: " + str(exc)}), flush=True)
except Exception as exc:
    print(json.dumps({"error": str(exc)[:300]}), flush=True)
`;

export interface VoiceRuntimeOptions {
  language?: DictationLanguage;
  python?: string;
  modelDirectory?: string;
  timeoutMs?: number;
  spawnProcess?: typeof spawn;
  /** Ends the speech model as soon as nobody waits for the words any more. */
  signal?: AbortSignal;
}

function defaultModelDirectory(): string {
  const appData = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'))
    : join(homedir(), '.local', 'share');
  return join(appData, 'JarvisStudio', 'voice-models');
}

/** Whether `scripts/setup-voice.ps1` ran for this app. The script puts the model there last. The model outlives the folder of an app, but without the Python of the setup nothing can listen. */
export function earlierVoiceSetup(directory = process.env.JARVIS_STUDIO_WHISPER_MODEL_DIR ?? defaultModelDirectory(), python: string | null = process.env.JARVIS_STUDIO_PYTHON ?? setupPython()): boolean {
  if (!python) return false;
  try { return readdirSync(directory).some(name => name.startsWith('models--')); } catch { return false; }
}

/** Find the optional setup beside source or inside a portable Forge bundle. */
function setupPython(): string | null {
  const executable = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  const candidates = [
    join(process.cwd(), '.venv', executable),
    ...(process.resourcesPath ? [join(process.resourcesPath, 'app', '.venv', executable)] : []),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function defaultVoicePython(): string { return setupPython() ?? 'python'; }

/** Offline speech-to-text in the chosen dictation language. No recording or transcript file is written. */
export async function transcribeAudio(audio: Uint8Array, options: VoiceRuntimeOptions = {}): Promise<string> {
  if (!(audio instanceof Uint8Array) || audio.byteLength < 100 || audio.byteLength > MAX_AUDIO_BYTES) {
    throw new Error('Die Aufnahme muss zwischen 100 Byte und 8 MiB groß sein.');
  }
  const language = options.language ?? DEFAULT_DICTATION_LANGUAGE;
  if (!isDictationLanguage(language)) throw new Error('Diese Diktatsprache wird nicht unterstützt.');
  const modelDirectory = options.modelDirectory ?? process.env.JARVIS_STUDIO_WHISPER_MODEL_DIR ?? defaultModelDirectory();
  if (!isAbsolute(modelDirectory)) throw new Error('JARVIS_STUDIO_WHISPER_MODEL_DIR muss ein absoluter Pfad sein.');
  const python = options.python ?? process.env.JARVIS_STUDIO_PYTHON ?? defaultVoicePython();
  const spawnProcess = options.spawnProcess ?? spawn;
  const timeoutMs = options.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS;

  return new Promise<string>((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnProcess(python, ['-c', PYTHON_TRANSCRIBER, modelDirectory, speechModelCode(language)], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
    } catch {
      reject(new Error('Lokale Spracherkennung konnte Python nicht starten. Siehe docs/VOICE.md.'));
      return;
    }

    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (result: string | Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancelled);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('Die lokale Transkription hat das Zeitlimit von zwei Minuten erreicht.'));
    }, timeoutMs);

    const cancelled = (): void => { finish(new Error('Die Erkennung wurde abgebrochen.')); child.kill(); };
    options.signal?.addEventListener('abort', cancelled, { once: true });

    child.on('error', () => finish(new Error('Lokale Spracherkennung konnte Python nicht starten. Siehe docs/VOICE.md.')));
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
        child.kill();
        finish(new Error('Die Spracherkennung lieferte eine zu große Antwort.'));
      }
    });
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2_000); });
    child.on('close', (code) => {
      if (settled) return;
      let parsed: { text?: unknown; error?: unknown };
      try { parsed = JSON.parse(stdout.trim()) as { text?: unknown; error?: unknown }; }
      catch {
        finish(new Error(`Die lokale Spracherkennung ist fehlgeschlagen${code === null ? '' : ` (Code ${code})`}. ${stderr.slice(-300)}`.trim()));
        return;
      }
      if (typeof parsed.text === 'string' && parsed.text.trim()) finish(parsed.text.trim());
      else if (typeof parsed.error === 'string') finish(new Error(parsed.error));
      else finish(new Error('Die Spracherkennung hat keinen Text geliefert.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(audio));
  });
}
