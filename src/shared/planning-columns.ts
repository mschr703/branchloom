import { obviousTerminalColumnName } from './review-destination';

/** Where a plan may put a card. A column that starts agents or finishes work always needs its own decision. */
export const openPlanningColumn = (name: string, autoStart: boolean) => !autoStart && !obviousTerminalColumnName(name) &&
  !/^(closed|terminé|完成|已完成|готово)$/iu.test(name.trim());

/** A column that reports the state of work. Only real work or a person may put a card there, never a proposal. */
export const reportsProgress = (name: string) =>
  /(?:^|[^\p{L}])(?:planning|planung|planification|executing|execution|umsetzung|in arbeit|in bearbeitung|läuft|laufend|in progress|progress|doing|wip|working|review|prüfung|zu prüfen|geprüft|abnahme|freigabe|test|tests|testing|qa|blocked|blockiert|wartet|waiting|en cours|en attente|révision|vérification|планирование|в работе|проверка|тестирование|заблокировано)(?!\p{L})|规划|进行中|审核|测试|阻塞/iu.test(name);
