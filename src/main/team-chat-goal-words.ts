import type { AnswerLanguage } from '../shared/answer-language';

/** What the manager says about the cards of a goal without asking a model. The chat has one language: that of the person who switched the manager on. */
interface Words {
  created: (count: number) => string; ordered: string; unordered: string; idle: string; refused: (titles: string) => string;
  already: string; outdated: string; denied: string; noColumn: string; points: string;
  /** Above what people chose before the card existed, and above what they left open. */ settled: string; open: string;
}
const quoted = (open: string, close: string) => (titles: readonly string[]) => titles.map(title => open + title + close).join(', ');
const quotes: Record<AnswerLanguage, (titles: readonly string[]) => string> = { de: quoted('„', '“'), en: quoted('“', '”'), fr: quoted('«\u00a0', '\u00a0»'), 'zh-CN': quoted('“', '”'), ru: quoted('«', '»') };
const words: Record<AnswerLanguage, Words> = {
  de: { created: count => count === 1 ? 'Die Karte steht auf dem Board.' : `${count} neue Karten stehen auf dem Board.`, ordered: 'Die Reihenfolge ist eingetragen.', idle: 'Es hat noch kein Agent angefangen.',
    unordered: 'Die Reihenfolge konnte ich nicht eintragen. Wähle auf der Karte unter „Wartet auf“, was zuerst fertig sein muss.', refused: titles => `Der Teamserver hat ${titles} nicht angenommen.`,
    already: 'Die Karten für dieses Ziel stehen schon auf dem Board.', outdated: 'Dieser Entwurf gilt nicht mehr. Nehmt den neuesten oder nennt mir das Ziel noch einmal.',
    denied: 'Karten für ein Ziel dürfen nur Owner und Admins anlegen.', noColumn: 'Neue Karten würden hier sofort von einem Agenten genommen. Legt zuerst eine Spalte wie „To-do“ an, in der sie liegen bleiben.', points: 'Fertig, wenn:',
    settled: 'Vorher geklärt:', open: 'Noch offen. Ohne Antwort gilt der erste Vorschlag:' },
  en: { created: count => count === 1 ? 'The card is on the board.' : `${count} new cards are on the board.`, ordered: 'Their order is saved.', idle: 'No agent has started yet.',
    unordered: 'I could not save their order. Choose on the card under “Waits for” what has to be finished first.', refused: titles => `The team server did not accept ${titles}.`,
    already: 'The cards for this goal are on the board already.', outdated: 'This draft no longer counts. Take the newest one or tell me the goal again.',
    denied: 'Only owners and admins can create cards for a goal.', noColumn: 'An agent would take new cards here at once. First create a column such as “To do” where they can rest.', points: 'Done when:',
    settled: 'Settled before:', open: 'Still open. Without an answer the first suggestion counts:' },
  fr: { created: count => count === 1 ? 'La carte est sur le tableau.' : `${count} nouvelles cartes sont sur le tableau.`, ordered: 'Leur ordre est enregistré.', idle: 'Aucun agent n’a encore commencé.',
    unordered: 'Je n’ai pas pu enregistrer leur ordre. Choisissez sur la carte, sous «\u00a0Attend\u00a0», ce qui doit être terminé d’abord.', refused: titles => `Le serveur d’équipe n’a pas accepté ${titles}.`,
    already: 'Les cartes de cet objectif sont déjà sur le tableau.', outdated: 'Ce brouillon n’est plus valable. Prenez le plus récent ou redites-moi l’objectif.',
    denied: 'Seuls les propriétaires et les admins peuvent créer des cartes pour un objectif.', noColumn: 'Un agent prendrait aussitôt les nouvelles cartes. Créez d’abord une colonne comme «\u00a0À faire\u00a0» où elles peuvent attendre.', points: 'Terminé quand\u00a0:',
    settled: 'Déjà décidé\u00a0:', open: 'Encore ouvert. Sans réponse, la première proposition compte\u00a0:' },
  'zh-CN': { created: count => `${count} 张新卡片已放到看板上。`, ordered: '顺序已保存。', idle: '还没有智能体开始工作。', unordered: '顺序没能保存。请在卡片的“等待”处选择必须先完成的卡片。', refused: titles => `团队服务器没有接受${titles}。`,
    already: '这个目标的卡片已经在看板上了。', outdated: '这份草稿已失效。请使用最新的草稿，或再告诉我一次目标。', denied: '只有所有者和管理员可以为目标创建卡片。', noColumn: '新卡片在这里会立即被智能体取走。请先创建一个像“待办”这样可以停放卡片的列。', points: '完成条件：',
    settled: '已确定：', open: '尚未确定。没有回答时采用第一个建议：' },
  ru: { created: count => count === 1 ? 'Карточка на доске.' : `Новых карточек на доске: ${count}.`, ordered: 'Порядок сохранён.', idle: 'Ни один агент ещё не начал.',
    unordered: 'Порядок сохранить не удалось. Выберите на карточке в разделе «Ждёт», что должно быть готово раньше.', refused: titles => `Сервер команды не принял ${titles}.`,
    already: 'Карточки для этой цели уже на доске.', outdated: 'Этот черновик больше не действует. Возьмите самый новый или назовите цель ещё раз.',
    denied: 'Создавать карточки для цели могут только владелец и администраторы.', noColumn: 'Здесь агент сразу взял бы новые карточки. Сначала создайте столбец вроде «К выполнению», где они могут лежать.', points: 'Готово, когда:',
    settled: 'Уже решено:', open: 'Ещё не решено. Без ответа действует первый вариант:' },
};
export type GoalRefusal = 'already' | 'outdated' | 'denied' | 'noColumn';
export const goalRefusal = (language: AnswerLanguage, kind: GoalRefusal) => words[language][kind];
export const pointsHeading = (language: AnswerLanguage) => words[language].points;
export const questionHeadings = (language: AnswerLanguage): Pick<Words, 'settled' | 'open'> => words[language];
/** `said`: the manager has announced the cards already, so only what went wrong is added. `ordered` is missing where no card waits for another. */
export function goalOutcome(language: AnswerLanguage, { created, refused, ordered }: { created: number; refused: readonly string[]; ordered?: boolean }, said = ''): string {
  const t = words[language], lost = [...(refused.length ? [t.refused(quotes[language](refused))] : []), ...(ordered === false ? [t.unordered] : [])];
  return (said && created ? [said, ...lost] : [...(created ? [t.created(created), ...(ordered ? [t.ordered] : [])] : []), ...lost, ...(created ? [t.idle] : [])]).join(language === 'zh-CN' ? '' : ' ');
}
