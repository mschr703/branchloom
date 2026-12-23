/** A task carries the language of the interface, so the agent answers the person in it. */
const names = { de: 'German', en: 'English', fr: 'French', 'zh-CN': 'Simplified Chinese', ru: 'Russian' } as const;
export type AnswerLanguage = keyof typeof names;

/** Only these fixed words reach a prompt. Anything else, and calls that name no language, mean German as before. */
export const answerLanguage = (value: unknown): AnswerLanguage =>
  typeof value === 'string' && Object.hasOwn(names, value) ? value as AnswerLanguage : 'de';
export const answerLanguageName = (value: unknown): string => names[answerLanguage(value)];
