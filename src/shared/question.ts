/** A question the page asks in the middle of its work. The page waits until it is answered. */
export interface Question {
  title: string;
  detail: string;
  /** Names what happens on yes. */
  yes: string;
  no: string;
  /** Something is lost on yes. Then the safe answer is preselected. */
  danger: boolean;
  language: string;
  look: QuestionLook;
}
export const LOOK = ['surface', 'surface-2', 'text', 'muted', 'border', 'accent', 'accent-2', 'danger', 'danger-bg', 'focus'] as const;
export type QuestionLook = { dark: boolean } & Record<typeof LOOK[number], string>;

const COLOR = /^#[\da-f]{3,8}$/i;
const line = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

export function checkedQuestion(value: unknown): Question {
  const { title, detail, yes, no, danger, language, look } = value as Question;
  if (!line(title, 20_000) || !line(detail, 20_000) || !(title + detail).trim() || !line(yes, 60) || !yes || !line(no, 60) || !no ||
      typeof danger !== 'boolean' || !line(language, 12) || typeof look?.dark !== 'boolean' || LOOK.some(key => !COLOR.test(String(look[key]))))
    throw Error('Invalid question.');
  return { title, detail, yes, no, danger, language, look: Object.fromEntries([['dark', look.dark], ...LOOK.map(key => [key, look[key]])]) as QuestionLook };
}
