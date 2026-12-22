import type { IdeaMatchKind, IdeaMatchOrigin } from '../../shared/idea-matches';
import { languageLocale, type LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  region: line('Ähnliche Einträge prüfen', 'Check similar items', 'Vérifier les éléments similaires', '检查相似条目', 'Проверить похожие записи'),
  kicker: line('Lokaler Vergleich', 'Local comparison', 'Comparaison locale', '本地比较', 'Локальное сравнение'),
  title: line('Ähnliche Einträge', 'Similar items', 'Éléments similaires', '相似条目', 'Похожие записи'),
  check: line('Vorschläge prüfen', 'Check suggestions', 'Vérifier les suggestions', '检查建议', 'Проверить предложения'),
  again: line('Erneut prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'),
  how: line('Branchloom vergleicht Titelbegriffe aus gespeicherten Ideen und Board-Karten dieses Projekts. Trello-Quellen erscheinen nach dem Import. Es werden keine Daten an ein Modell gesendet und nichts automatisch zusammengeführt.',
    'Branchloom compares title words from the saved ideas and board cards of this project. Trello sources appear after the import. No data is sent to a model and nothing is merged automatically.',
    'Branchloom compare les mots des titres des idées enregistrées et des cartes de ce projet. Les sources Trello apparaissent après l’import. Aucune donnée n’est envoyée à un modèle et rien n’est fusionné automatiquement.',
    'Branchloom 会比较此项目中已保存想法和看板卡片的标题用词。Trello 来源会在导入后显示。不会向模型发送数据，也不会自动合并任何内容。',
    'Branchloom сравнивает слова в названиях сохранённых идей и карточек этого проекта. Источники Trello появляются после импорта. Данные не отправляются модели, и ничего не объединяется автоматически.'),
  saveIdea: line('Speichere zuerst eine Idee.', 'Save an idea first.', 'Enregistrez d’abord une idée.', '请先保存一个想法。', 'Сначала сохраните идею.'),
  saveChanges: line('Speichere die Änderungen vor dem Vergleich.', 'Save your changes before comparing.', 'Enregistrez les modifications avant de comparer.', '比较前请先保存更改。', 'Сохраните изменения перед сравнением.'),
  limited: line('Es werden höchstens 2.000 Ideen und 2.000 Karten geprüft. Weitere Einträge sind in dieser Vorschau nicht enthalten.',
    'Up to 2,000 ideas and 2,000 cards are checked. Further items are not included in this preview.',
    'Jusqu’à 2 000 idées et 2 000 cartes sont vérifiées. Les autres éléments ne figurent pas dans cet aperçu.',
    '最多检查 2,000 个想法和 2,000 张卡片。其他条目不包含在此预览中。',
    'Проверяется не более 2 000 идей и 2 000 карточек. Остальные записи не входят в этот предпросмотр.'),
  linked: line('Bereits verbunden', 'Already linked', 'Déjà liés', '已关联', 'Уже связаны'),
  open: line('Öffnen', 'Open', 'Ouvrir', '打开', 'Открыть'),
  release: line('Lösen', 'Unlink', 'Dissocier', '取消关联', 'Отвязать'),
  possible: line('Mögliche Duplikate', 'Possible duplicates', 'Doublons possibles', '可能的重复项', 'Возможные дубликаты'),
  archived: line('archiviert', 'archived', 'archivé', '已归档', 'в архиве'),
  current: line('Aktuelle Idee', 'Current idea', 'Idée actuelle', '当前想法', 'Текущая идея'),
  noNotes: line('Keine Notizen', 'No notes', 'Aucune note', '无笔记', 'Нет заметок'),
  effect: line('Verknüpfen ordnet die Quelle dieser Idee zu. Es ändert weder Texte noch Board-Karten und startet keinen Agenten.',
    'Linking assigns the source to this idea. It changes no text or board card and starts no agent.',
    'Associer rattache la source à cette idée. Cela ne modifie ni les textes ni les cartes et ne lance aucun agent.',
    '关联会将来源归入此想法。不会更改文本或看板卡片，也不会启动智能体。',
    'Связывание относит источник к этой идее. Тексты и карточки не меняются, агент не запускается.'),
  link: line('Als dieselbe Idee verknüpfen', 'Link as the same idea', 'Associer comme la même idée', '关联为同一想法', 'Связать как одну идею'),
  none: line('Keine ähnlichen Titel gefunden. Das ist eine Wortprüfung, keine semantische Vollständigkeitsprüfung.',
    'No similar titles found. This compares words only, so entries with the same meaning can be missed.',
    'Aucun titre similaire trouvé. Seuls les mots sont comparés ; des éléments de même sens peuvent échapper à cette vérification.',
    '未找到相似标题。此检查仅比较用词，可能遗漏含义相同的条目。',
    'Похожих названий не найдено. Сравниваются только слова, поэтому записи с тем же смыслом могут быть пропущены.'),
  merged: line('Diese Idee ist bereits einer Hauptidee zugeordnet. Öffne sie unten, um dort weitere Quellen zu prüfen.',
    'This idea already belongs to a main idea. Open that one below to check more sources there.',
    'Cette idée est déjà rattachée à une idée principale. Ouvrez-la ci-dessous pour y vérifier d’autres sources.',
    '此想法已归入一个主要想法。请在下方打开主要想法以检查更多来源。',
    'Эта идея уже относится к основной идее. Откройте её ниже, чтобы проверить другие источники.'),
  linkedNow: line('Quelle bewusst mit dieser Idee verknüpft. Beide Originaleinträge bleiben erhalten.',
    'Source linked to this idea. Both original entries are kept.',
    'Source associée à cette idée. Les deux éléments d’origine sont conservés.',
    '来源已关联到此想法。两个原始条目均会保留。',
    'Источник связан с этой идеей. Обе исходные записи сохраняются.'),
  released: line('Verknüpfung gelöst.', 'Link removed.', 'Association supprimée.', '已取消关联。', 'Связь удалена.'),
  gone: line('Quelle nicht mehr vorhanden', 'Source no longer exists', 'La source n’existe plus', '来源已不存在', 'Источник больше не существует'),
  missing: line('Quelle fehlt', 'Source missing', 'Source manquante', '缺少来源', 'Источник отсутствует'),
  ideas: line('Ideenraum', 'Ideas', 'Idées', '想法', 'Идеи'),
  board: line('Board', 'Board', 'Tableau', '看板', 'Доска'),
  hasCard: line('Board-Karte vorhanden', 'has a board card', 'a déjà une carte', '已有看板卡片', 'есть карточка на доске'),
  sameTitle: line('Gleicher Titel', 'Same title', 'Même titre', '标题相同', 'Одинаковое название'),
};

type Forms = readonly [one: string, few: string, many?: string];
const shared: Record<LanguagePreference, Forms> = {
  de: ['{n} gemeinsamer Titelbegriff', '{n} gemeinsame Titelbegriffe'],
  en: ['{n} title word in common', '{n} title words in common'],
  fr: ['{n} mot commun dans le titre', '{n} mots communs dans le titre'],
  'zh-CN': ['标题中有 {n} 个相同词语', '标题中有 {n} 个相同词语'],
  ru: ['{n} общее слово в названии', '{n} общих слова в названии', '{n} общих слов в названии'],
};

export const ideaMatchText = (language: LanguagePreference) => (key: keyof typeof labels): string => labels[key][language];

export function ideaMatchReason(language: LanguagePreference, sharedWords: number | null): string {
  if (sharedWords === null) return labels.sameTitle[language];
  const [one, few, many = few] = shared[language];
  const form = new Intl.PluralRules(languageLocale(language)).select(sharedWords);
  return (form === 'one' ? one : form === 'few' ? few : many).replace('{n}', String(sharedWords));
}

export function ideaMatchOrigin(language: LanguagePreference, item: IdeaMatchOrigin & { kind: IdeaMatchKind; available?: boolean }): string {
  if (item.available === false) return labels.missing[language];
  const place = (item.kind === 'idea' ? labels.ideas : labels.board)[language];
  return `${item.fromTrello ? 'Trello → ' : ''}${place}${item.kind === 'idea' && item.hasCard ? ` · ${labels.hasCard[language]}` : ''}`;
}
