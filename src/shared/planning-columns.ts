import { obviousTerminalColumnName } from './review-destination';

/** A column for finished work. A proposal may name it, but a person always has to pick such a card. */
export const finishesWork = (name: string) => obviousTerminalColumnName(name) || /^(closed|terminé|完成|已完成|готово)$/iu.test(name.trim());

/** A column that reports the state of work. A proposal needs a passage of the card that says so. */
export const reportsProgress = (name: string) =>
  /(?:^|[^\p{L}])(?:planning|planung|planification|executing|execution|umsetzung|in arbeit|in bearbeitung|läuft|laufend|in progress|progress|doing|wip|working|review|prüfung|zu prüfen|geprüft|abnahme|freigabe|test|tests|testing|qa|blocked|blockiert|wartet|waiting|en cours|en attente|révision|vérification|планирование|в работе|проверка|тестирование|заблокировано)(?!\p{L})|规划|进行中|审核|测试|阻塞/iu.test(name);
