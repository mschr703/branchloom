// Match complete UI terms, including common inflections. A status such as “Review”
// or an action such as “move” on its own says nothing about the intended view.
const boardTerms = [
  /^(?:kanban|(?:kanban|projekt|team|aufgaben)?boards?|karten?|spalten?|aufgaben?|kartenid|spaltenid|aufgabenid|aufgabenliste|kanbanansicht)$/u,
  /^(?:cards?|columns?|tasks?|(?:card|column|task)_?id)$/u,
  /^(?:tableaux?|cartes?|colonnes?|tâches?)$/u,
  /^(?:канбан(?:а|е|у|ом)?|доск(?:а|и|у|е|ой|ам|ах|ами)|досок|карточ(?:к(?:а|и|у|е|ой|ам|ах|ами)|ек)|задач(?:а|и|у|е|ей|ам|ах|ами)?|столб(?:ец|ц(?:а|у|е|ом|ы|ов|ам|ах|ами))|колон(?:к(?:а|и|у|е|ой|ам|ах|ами)|ок))$/u,
];

// Exclude other meanings locally so “from the whiteboard to the board” still works.
const otherMeanings = [
  /\b(?:white|black|key|clip|chess|mini|drawing|mood|score|notice|pin|dash) boards?\b|\bboard (?:games?|members?|meetings?|of directors)\b/gu,
  /\b(?:whiteboard|mini map|minimap) (?:cards?|karten?)\b/gu,
  /\b(?:credit|debit|gift|business|playing|memory|sim|sd|graphics|bank|kredit|ec|mini map) (?:cards?|karten?)\b|\btask (?:manager|bar)\b/gu,
  /\btableaux? (?:blancs?|de bord)\b|\bcartes? (?:de crédit|bancaires?|graphiques?|sim)\b/gu,
  /(?:белая доска|белой доске|доска объявлений|диспетчер задач|панель задач)/gu,
];

// The single character 列 also occurs in words such as 列表 (list).
const chinese = /看板|卡片|任务(?!栏|管理器|计划程序)|(?:哪一?|哪几|这|那|各|每一?|所有|第[一二三四五六七八九十\d]+|(?:添加|新建|创建|删除)一?|[”」])列(?!表|车|举|出)/u;

// Numeric references are common shorthand. A six/eight-digit UI reference can
// also be a CSS colour or a different record, so require a related action.
const reference = /(?:^|[\s([„«“"']|\p{Script=Han})#(\d{1,5}|[a-f\d]{6}(?:[a-f\d]{2})?)(?![\p{Script=Latin}\p{Script=Cyrillic}\p{N}_])/gu;
const otherReference = /(?:^|\s)(?:pr|issue|pull request|commit|whiteboard|mini[- ]?map|farbe|color|colour|background|couleur|цвет)\s*[:=]?\s*$/u;
const relatedAction = /(?:^| )(?:verschieb(?:e|en)?|archivier(?:e|en)?|erledigt|move|archive|done|déplace[rz]?|archiver|перемести|перенеси|закрой)(?: |$)/u;

export function mentionsBoard(text: string): boolean {
  const plain = text.normalize('NFKC').toLowerCase().replace(/(?:https?:\/\/|www\.)\S+/gu, ' ');
  if (chinese.test(plain)) return true;
  const tokens = plain.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{M}\p{N}_]+/gu) ?? [];
  const words = otherMeanings.reduce((value, pattern) => value.replace(pattern, ' '), tokens.join(' '));
  if (words.split(' ').some(word => boardTerms.some(term => term.test(word)))) return true;

  for (const match of plain.matchAll(reference)) {
    if (otherReference.test(plain.slice(Math.max(0, match.index - 32), match.index))) continue;
    if (match[1]!.length < 6 || relatedAction.test(words) || /移动|归档/u.test(plain)) return true;
  }
  return false;
}
