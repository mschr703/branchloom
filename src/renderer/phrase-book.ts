import { Fragment, createElement, useMemo, type ReactNode } from 'react';
import { coreFailures } from './core-failures';
import { failureText } from './failure-text';
import { languageLocale, type LanguagePreference } from './language';
import { teamFailure } from './team-failure';
import { useUiLanguage } from './ui-language';

/** Interface copy by its German wording: English, French, Chinese, Russian. User content is only ever a value. */
export type Phrases = Record<string, readonly [string, string, string, string]>;

const column = { en: 0, fr: 1, 'zh-CN': 2, ru: 3 } as const satisfies Record<Exclude<LanguagePreference, 'de'>, number>;
/** `{0}` inserts a value, `{0|card|cards}` the word that fits this number. Russian adds a third form. */
const slot = /\{(\d)(?:\|([^{}]*))?\}/g;
const plurals = new Map<LanguagePreference, Intl.PluralRules>();

function countWord(language: LanguagePreference, count: number, forms: string[]): string {
  let rules = plurals.get(language);
  if (!rules) plurals.set(language, rules = new Intl.PluralRules(languageLocale(language)));
  const form = rules.select(count);
  return forms[form === 'one' ? 0 : form === 'few' ? 1 : forms.length - 1]!;
}

/** French sets a space before these marks. It must not end up at a line break. */
const bound = (wording: string) => wording.replaceAll('« ', '«\u00a0').replace(/ (?=[»:;?!])/g, '\u00a0');

function fill<Value>(language: LanguagePreference, text: string, values: readonly Value[]): (string | Value)[] {
  const wording = language === 'fr' ? bound(text) : text;
  const parts: (string | Value)[] = [];
  let end = 0;
  for (const match of wording.matchAll(slot)) {
    const value = values[Number(match[1])]!;
    parts.push(wording.slice(end, match.index), match[2] === undefined ? value : countWord(language, Number(value), match[2].split('|')));
    end = match.index + match[0].length;
  }
  parts.push(wording.slice(end));
  return parts;
}

function messagePattern(key: string): RegExp {
  const seen = new Set<string>();
  let source = '';
  let end = 0;
  const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  for (const match of key.matchAll(slot)) {
    source += literal(key.slice(end, match.index));
    if (match[2] !== undefined) source += `(?:${match[2].split('|').map(literal).join('|')})`;
    else if (seen.has(match[1]!)) source += `\\k<v${match[1]}>`;
    else { seen.add(match[1]!); source += `(?<v${match[1]}>.+?)`; }
    end = match.index + match[0].length;
  }
  return new RegExp(`^${source}${literal(key.slice(end))}$`, 'su');
}

type Pattern = readonly [string, RegExp];
const patternsOf = (wordings: string[]): Pattern[] => wordings.filter(key => /\{\d/.test(key)).map(key => [key, messagePattern(key)]);

/** The wording that fits this text, with the values found in it. */
function match(patterns: Pattern[], text: string): readonly [string, string[]] | undefined {
  for (const [key, pattern] of patterns) {
    const found = pattern.exec(text)?.groups;
    if (found) return [key, Array.from({ length: 10 }, (_, index) => found[`v${index}`] ?? '')];
  }
  return undefined;
}

const failureColumn = { de: 0, fr: 1, 'zh-CN': 2, ru: 3 } as const satisfies Record<Exclude<LanguagePreference, 'en'>, number>;
let failurePatterns: Pattern[] | undefined;

/** Some failures exist in English only, so people who read German need them translated as well. */
export function coreFailure(language: LanguagePreference, own: string): string | undefined {
  if (language === 'en') return undefined;
  const [key, values] = Object.hasOwn(coreFailures, own) ? [own, []] : match(failurePatterns ??= patternsOf(Object.keys(coreFailures)), own) ?? [];
  return key === undefined ? undefined : fill(language, coreFailures[key]![failureColumn[language]], values!).join('');
}

/** `messages` holds what the main process says in German. Its wording with values is recognised, that of the book is not. */
export function phraseBook<const Book extends Phrases>(book: Book, messages: Phrases = {}) {
  type Key = keyof Book & string;
  const wording = (language: LanguagePreference, key: string) => language === 'de' ? key : (messages[key] ?? book[key])![column[language]];
  const text = (language: LanguagePreference, key: Key, ...values: (string | number)[]) =>
    fill(language, wording(language, key), values).join('');
  let patterns: Pattern[] | undefined;

  /** Known messages are translated. Anything else, such as output of a tool, stays as it came. */
  function message(language: LanguagePreference, reason: unknown): string {
    const own = failureText(reason);
    const failure = coreFailure(language, own);
    if (failure !== undefined) return failure;
    if (language !== 'de') {
      if (Object.hasOwn(messages, own) || Object.hasOwn(book, own)) return wording(language, own);
      const known = match(patterns ??= patternsOf(Object.keys(messages)), own);
      if (known) return fill(language, wording(language, known[0]), known[1]).join('');
    }
    return own.includes(' · ') ? own.split(' · ').map(part => message(language, part)).join(' · ') : teamFailure(own, language);
  }

  /** The dictionary in one language, for text that is put together outside a component. */
  const speak = (language: LanguagePreference) => Object.assign((key: Key, ...values: (string | number)[]) => text(language, key, ...values), {
    language,
    rich: (key: Key, ...values: ReactNode[]): ReactNode =>
      fill(language, wording(language, key), values).map((part, index) => createElement(Fragment, { key: index }, part)),
    message: (reason: unknown) => message(language, reason),
    date: (value: string | number, options?: Intl.DateTimeFormatOptions) => new Date(value).toLocaleString(languageLocale(language), options),
  });

  function useText() {
    const language = useUiLanguage();
    return useMemo(() => speak(language), [language]);
  }

  return { book, text, message, speak, useText };
}
