/** Languages offered for dictation, with the codes the local speech model expects. */
const modelCodes = { de: 'de', en: 'en', fr: 'fr', 'zh-CN': 'zh', ru: 'ru' } as const;

export type DictationLanguage = keyof typeof modelCodes;
/** What dictation used before it could be chosen. */
export const DEFAULT_DICTATION_LANGUAGE: DictationLanguage = 'de';

export function isDictationLanguage(value: unknown): value is DictationLanguage {
  return typeof value === 'string' && Object.hasOwn(modelCodes, value);
}

/** Whether a language that a speech model names is one of the offered ones. */
export const isSpeechModelCode = (code: unknown): boolean => (Object.values(modelCodes) as unknown[]).includes(code);

export function speechModelCode(language: DictationLanguage): string {
  return modelCodes[language];
}
