import { answerLanguage, type AnswerLanguage } from '../shared/answer-language';

/** An error the way Roblox Studio wrote it. `text` is the whole message with its place, `calls` the lines of the way there. */
export interface StudioError { text: string; message: string; script: string | null; calls: string[]; count: number;
  /** The same for the same error, whoever played and whatever was counted. */ key: string }

const CALL = /^Script '(.+)', Line (\d+)(?: - .*)?$/;
/** A script that never ran has no calls. Its place starts with a part of the game, and a time or an address in a message does not. */
const PLACE = /^((?:Workspace|Players|Lighting|MaterialService|ReplicatedFirst|ReplicatedStorage|ServerScriptService|ServerStorage|StarterGui|StarterPack|StarterPlayer|SoundService|Teams|TextChatService|Chat)\..+?):(\d+): (?=\S)/;
/** Plugins and Studio itself write there too. */
const FOREIGN = /^(?:cloud_|user_|builtin_|sabuiltin_|CoreGui\b|CorePackages\b)/;
const LONGEST_MESSAGE = 30;

/** The same error for another player or another number. */
const alike = (text: string) => text.replace(/\bPlayers\.[^.:\s]+/g, 'Players.*').replace(/0x[\da-f]+|\d+/gi, '#').replace(/\s+/g, ' ').trim();

/** Studio marks no errors in its output. But only an error, or a wait without an end, is followed by its calls. */
export function readErrors(output: string): StudioError[] {
  const lines = output.split(/\r?\n/).map(line => line.trimEnd()), used = new Set<number>(), found: { at: number; error: StudioError }[] = [];
  const add = (at: number, text: string, place: readonly string[] | null, calls: string[]) => {
    const own = CALL.exec(calls[0] ?? ''), script = place?.[1] ?? own?.[1] ?? null, line = place?.[2] ?? own?.[2], message = text.slice(place?.[0]!.length ?? 0);
    if (!script || !FOREIGN.test(script)) found.push({ at, error: { text, message, script, calls, count: 1, key: JSON.stringify([alike(script ?? ''), line, alike(message)]) } });
  };
  let free = 0;
  for (let at = 0; at < lines.length; at++) {
    if (lines[at]!.trim() !== 'Stack Begin') continue;
    let end = at + 1;
    while (end < lines.length && lines[end]!.trim() !== 'Stack End') end++;
    if (end === lines.length) break;
    const calls = lines.slice(at + 1, end).map(line => line.trim()).filter(Boolean), places = calls.flatMap(call => { const parts = CALL.exec(call); return parts ? [`${parts[1]}:${parts[2]}: `] : []; });
    // A message can have several lines. The first one names a place of its calls.
    let start = at - 1, prefix: string | undefined;
    for (let line = at - 1; line >= Math.max(free, at - LONGEST_MESSAGE); line--) if (prefix = places.find(place => lines[line]!.startsWith(place))) { start = line; break; }
    if (start >= free && lines[start]!.trim()) {
      const parts = prefix && /^(.+):(\d+): $/.exec(prefix);
      add(start, lines.slice(start, at).join('\n'), parts || PLACE.exec(lines[start]!), calls);
    }
    for (let line = start; line <= end; line++) used.add(line);
    at = end; free = end + 1;
  }
  lines.forEach((line, at) => { const place = used.has(at) ? null : PLACE.exec(line); if (place) add(at, line, place, []); });
  const errors = new Map<string, StudioError>();
  for (const { error } of found.sort((a, b) => a.at - b.at)) {
    const known = errors.get(error.key);
    if (known) known.count++; else errors.set(error.key, error);
  }
  return [...errors.values()];
}

const TITLE = 100, TEXT = 1_500, CALLS = 10;
const cut = (text: string, limit: number) => text.length <= limit ? text : text.slice(0, limit - 2).trimEnd() + ' …';
const oneLine = (text: string) => text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim();
const shown = ({ text }: StudioError) => cut(text, TEXT);

const words: Record<AnswerLanguage, { title: (script: string) => string; came: (game: string, count: number) => string; way: string; done: string }> = {
  de: { title: script => `Fehler in ${script}: `, came: (game, count) => `Im Testspiel „${game}“ kam ${count > 1 ? `${count}-mal ` : ''}dieser Fehler:`, way: 'Der Weg dorthin:', done: 'Fertig ist die Karte, wenn der Fehler im Testspiel nicht mehr kommt.' },
  en: { title: script => `Error in ${script}: `, came: (game, count) => `This error came up ${count > 1 ? `${count} times ` : ''}in the play test of “${game}”:`, way: 'How it got there:', done: 'The card is done when the error no longer comes up in the play test.' },
  fr: { title: script => `Erreur dans ${script} : `, came: (game, count) => `Cette erreur est apparue ${count > 1 ? `${count} fois ` : ''}dans le test de jeu de « ${game} » :`, way: 'Le chemin jusque-là :', done: 'La carte est terminée quand l’erreur n’apparaît plus dans le test de jeu.' },
  'zh-CN': { title: script => `${script} 出错：`, came: (game, count) => `“${game}”试玩中出现了${count > 1 ? ` ${count} 次` : ''}此错误：`, way: '调用过程：', done: '试玩中不再出现此错误时，卡片即完成。' },
  ru: { title: script => `Ошибка в ${script}: `, came: (game, count) => `В тестовой игре «${game}» ${count > 1 ? `несколько раз (${count}) ` : ''}появилась эта ошибка:`, way: 'Как до неё дошло:', done: 'Карточка готова, когда ошибка больше не появляется в тестовой игре.' },
};

export function errorCard(error: StudioError, game: string, language: string): { title: string; description: string } {
  const say = words[answerLanguage(language)], name = error.script?.split('.').at(-1);
  return { title: cut(oneLine((name ? say.title(name) : '') + error.message), TITLE), description: [say.came(game, error.count), shown(error),
    ...(error.calls.length > (error.text === error.message ? 0 : 1) ? [[say.way, ...error.calls.slice(0, CALLS)].join('\n')] : []), say.done].join('\n\n') };
}

/** Whether this card already asks for it. The line may have moved since. On a team server only the title is known. */
export const sameError = (error: StudioError, card: { title: string; description?: string }): boolean =>
  !!card.description && alike(card.description).includes(alike(shown(error))) || (Object.keys(words) as AnswerLanguage[]).some(language => alike(errorCard(error, '', language).title) === alike(card.title));
