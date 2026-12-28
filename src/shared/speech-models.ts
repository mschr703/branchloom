import type { DictationLanguage } from './dictation-language';

export type SpeechModelId = 'whisper-base' | 'parakeet-v3' | 'x-asr-zh-en';
export interface SpeechModelFacts {
  mode: 'light' | 'balanced' | 'chinese';
  name: string;
  author: string;
  license: { name: string; url: string };
  /** Where the original comes from. The download itself is a converted copy from `archive.url`. */
  origin: string;
  languages: readonly DictationLanguage[];
  /** The one language this model is made for. It takes that over from the chosen model and is no choice of its own. */
  only?: DictationLanguage;
  /** Fast enough to show words while the person is still speaking. */
  live: boolean;
  /** Measured while recognizing, in bytes. */
  memory: number;
  archive: { url: string; bytes: number; sha256: string };
  /** The only files that are kept. Everything else in the archive is skipped. */
  files: Readonly<Record<string, { bytes: number; sha256: string }>>;
  /** Accepted only for an existing installation or a complete, pinned local archive. */
  previous?: Pick<SpeechModelFacts, 'archive' | 'files'>;
}

const release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';
const parakeet = release + 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2';
const sharedParakeetFiles = {
  'decoder.int8.onnx': { bytes: 11_845_274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5' },
  'joiner.int8.onnx': { bytes: 6_355_277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98' },
  'tokens.txt': { bytes: 93_939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
};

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
    archive: { url: parakeet, bytes: 488_140_948, sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d' },
    files: {
      ...sharedParakeetFiles,
      'encoder.int8.onnx': { bytes: 42_455_691, sha256: 'd3b34b1c10a55f1346d8d7d9ab20e162ecda65dc128c3eb46cc80580d5e126ec' },
      'encoder.int8.weights': { bytes: 610_897_920, sha256: '20ae5418d9d0a91e0ebe711d1c308dc01b63995aa7e46da42ab2b4e53106e98f' },
    },
    previous: {
      archive: { url: parakeet, bytes: 488_251_891, sha256: 'a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1' },
      files: { ...sharedParakeetFiles,
        'encoder.int8.onnx': { bytes: 653_312_901, sha256: '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8' },
      },
    },
  },
  'x-asr-zh-en': {
    mode: 'chinese', name: 'X-ASR zh-en', author: 'Gilgamesh-J', origin: 'https://github.com/Gilgamesh-J/X-ASR',
    license: { name: 'Apache 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    languages: ['zh-CN', 'en'], only: 'zh-CN', live: true, memory: 400e6,
    archive: { url: release + 'sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03.tar.bz2', bytes: 136_396_739, sha256: '5d02c36d7b44e886b7c8f0d8e051f8713acab96c264bb6ef9e718be39a6a2224' },
    files: {
      'encoder-epoch-99-avg-1.int8.onnx': { bytes: 161_015_713, sha256: '7f6aa62056efd8af9da13e0faa81cd3f284d2fb2e3b63de56fd2dfd3450910dc' },
      'decoder-epoch-99-avg-1.onnx': { bytes: 11_309_084, sha256: '72f47405d3c1033bebccbef82f90071e7b4ba3e71b9c986f2b74244b25723aed' },
      'joiner-epoch-99-avg-1.int8.onnx': { bytes: 2_581_422, sha256: 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3' },
      'tokens.txt': { bytes: 58_806, sha256: 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c' },
    },
  },
};

export const speechModelIds = Object.keys(speechModels) as SpeechModelId[];
export const isSpeechModelId = (value: unknown): value is SpeechModelId => typeof value === 'string' && Object.hasOwn(speechModels, value);
export const installedBytes = (id: SpeechModelId) => Object.values(speechModels[id].files).reduce((sum, file) => sum + file.bytes, 0);

/** What a recording is recognized with: a model made for this language, then the chosen one, then any other one that knows it. */
export function speechModelFor(language: DictationLanguage, chosen: SpeechModelId | undefined, ready: readonly SpeechModelId[]): SpeechModelId | null {
  return [...speechModelIds.filter(id => speechModels[id].only === language), ...chosen ? [chosen] : [], ...speechModelIds]
    .find(id => ready.includes(id) && speechModels[id].languages.includes(language)) ?? null;
}

/** The words so far. The first `until` samples are settled, the next look starts after them. */
export interface SpeechPreview { text: string; until: number }

export type SpeechModelProblem = 'offline' | 'server' | 'version' | 'space' | 'damaged' | 'checking' | 'unpacking' | 'failed';
export interface SpeechModelState {
  id: SpeechModelId;
  /** `paused`: the archive can be resumed or, when done === total, checked locally. */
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
