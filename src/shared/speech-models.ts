import type { DictationLanguage } from './dictation-language';

export type SpeechModelId = 'whisper-base' | 'parakeet-v3';
export interface SpeechModelFacts {
  mode: 'light' | 'balanced';
  name: string;
  author: string;
  license: { name: string; url: string };
  /** Where the original comes from. The download itself is a converted copy from `archive.url`. */
  origin: string;
  languages: readonly DictationLanguage[];
  /** Fast enough to show words while the person is still speaking. */
  live: boolean;
  /** Measured while recognizing, in bytes. */
  memory: number;
  archive: { url: string; bytes: number; sha256: string };
  /** The only files that are kept. Everything else in the archive is skipped. */
  files: Readonly<Record<string, { bytes: number; sha256: string }>>;
}

const release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';

export const speechModels: Readonly<Record<SpeechModelId, SpeechModelFacts>> = {
  'whisper-base': {
    mode: 'light', name: 'Whisper base', author: 'OpenAI', origin: 'https://github.com/openai/whisper',
    license: { name: 'MIT', url: 'https://github.com/openai/whisper/blob/main/LICENSE' },
    languages: ['de', 'en', 'fr', 'zh-CN', 'ru'], live: false, memory: 450e6,
    archive: { url: release + 'sherpa-onnx-whisper-base.tar.bz2', bytes: 207_557_382, sha256: '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de' },
    files: {
      'base-encoder.int8.onnx': { bytes: 29_120_534, sha256: '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11' },
      'base-decoder.int8.onnx': { bytes: 130_672_026, sha256: '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d' },
      'base-tokens.txt': { bytes: 816_730, sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126' },
    },
  },
  'parakeet-v3': {
    mode: 'balanced', name: 'Parakeet TDT 0.6B v3', author: 'NVIDIA', origin: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
    license: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    languages: ['de', 'en', 'fr', 'ru'], live: true, memory: 960e6,
    archive: { url: release + 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2', bytes: 488_251_891, sha256: 'a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1' },
    files: {
      'encoder.int8.onnx': { bytes: 653_312_901, sha256: '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8' },
      'decoder.int8.onnx': { bytes: 11_845_274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5' },
      'joiner.int8.onnx': { bytes: 6_355_277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98' },
      'tokens.txt': { bytes: 93_939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
    },
  },
};

export const speechModelIds = Object.keys(speechModels) as SpeechModelId[];
export const isSpeechModelId = (value: unknown): value is SpeechModelId => typeof value === 'string' && Object.hasOwn(speechModels, value);
export const installedBytes = (id: SpeechModelId) => Object.values(speechModels[id].files).reduce((sum, file) => sum + file.bytes, 0);

/** What a finished recording is recognized with. The chosen model first, then any other one that knows the language. */
export function speechModelFor(language: DictationLanguage, chosen: SpeechModelId | undefined, ready: readonly SpeechModelId[]): SpeechModelId | null {
  return [...chosen ? [chosen] : [], ...speechModelIds].find(id => ready.includes(id) && speechModels[id].languages.includes(language)) ?? null;
}

/** The words so far. The first `until` samples are settled, the next look starts after them. */
export interface SpeechPreview { text: string; until: number }

export type SpeechModelProblem = 'offline' | 'space' | 'damaged' | 'failed';
export interface SpeechModelState {
  id: SpeechModelId;
  /** `paused`: part of the download is on the disk. `damaged`: files are missing or have the wrong size. */
  status: 'none' | 'paused' | 'loading' | 'checking' | 'unpacking' | 'ready' | 'damaged';
  done: number;
  total: number;
  problem: SpeechModelProblem | null;
}
export interface SpeechSetup {
  models: SpeechModelState[];
  /** The earlier setup with Python and Faster-Whisper is on this device. */
  python: boolean;
  /** Free space where the models go. Null when the system does not tell. */
  free: number | null;
  folder: string;
}
