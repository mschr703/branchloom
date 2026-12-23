import { obviousTerminalColumnName } from './review-destination';

/** A column for finished work. A proposal may name it, but a person always has to pick such a card. */
export const finishesWork = (name: string) => obviousTerminalColumnName(name) || /^(closed|terminé|完成|已完成|готово)$/iu.test(name.trim());

/** The name of a column that reports the state of work. */
const reportsProgress = (name: string) =>
  /(?:^|[^\p{L}])(?:planning|planung|planification|executing|execution|umsetzung|in arbeit|in bearbeitung|läuft|laufend|in progress|progress|doing|wip|working|review|prüfung|zu prüfen|geprüft|abnahme|freigabe|test|tests|testing|qa|blocked|blockiert|wartet|waiting|en cours|en attente|révision|vérification|планирование|в работе|проверка|тестирование|заблокировано)(?!\p{L})|规划|进行中|审核|测试|阻塞/iu.test(name);

/** A purpose is a sentence and may mention a test or a review of its topic. It has to say that work there runs, waits or is done. */
const describesProgress = (purpose: string) =>
  /(?:^|[^\p{L}])(?:in arbeit|in bearbeitung|in umsetzung|gerade|laufenden?|warte[tn]|wartenden?|blockierte?n?|wird geprüft|werden geprüft|zu prüfen|zur prüfung|zur abnahme|fertige?[nrs]?|erledigte?[nrs]?|abgeschlossene?[nrs]?|in progress|being|right now|currently|waiting|waits|blocked|(?:in|under|for) review|done|finished|completed|shipped|en cours|en attente|bloquée?s?|terminée?s?|сейчас|в работе|ожида\p{L}*|на проверке|заблокирован\p{L}*|готов(?:о|ы|ые|ых|ая|ый)?|заверш[её]н\p{L}*)(?!\p{L})|正在|进行中|等待|待审核|阻塞|已完成/iu.test(purpose);

/** A proposal names such a column only with a passage of the card that says so. */
export const reportsState = ({ name, purpose }: { name: string; purpose?: string }) =>
  finishesWork(name) || reportsProgress(name) || !!purpose && describesProgress(purpose);
