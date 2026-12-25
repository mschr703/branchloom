import type { LanguagePreference } from '../language';

/** One form after `|` is used for every count except one. */
const copy = {
  title: ['Änderungen', 'Changes', 'Modifications', '更改', 'Изменения'],
  hint: ['Klick auf eine Zeile, um sie zu kommentieren.', 'Click a line to comment on it.', 'Cliquez sur une ligne pour la commenter.', '点击某一行即可评论。', 'Нажмите на строку, чтобы оставить комментарий.'],
  refresh: ['Aktualisieren', 'Refresh', 'Actualiser', '刷新', 'Обновить'],
  enlarge: ['Groß öffnen', 'Open large view', 'Ouvrir en grand', '在大窗口中打开', 'Открыть крупно'],
  close: ['Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'],
  loading: ['Änderungen werden gelesen…', 'Reading changes…', 'Lecture des modifications…', '正在读取更改…', 'Чтение изменений…'],
  failed: ['Die Änderungen konnten nicht gelesen werden: {0}', 'The changes could not be read: {0}', 'Impossible de lire les modifications : {0}', '无法读取更改：{0}', 'Не удалось прочитать изменения: {0}'],
  commentsFailed: ['Die Kommentare konnten nicht geladen werden: {0}', 'The comments could not be loaded: {0}', 'Impossible de charger les commentaires : {0}', '无法加载评论：{0}', 'Не удалось загрузить комментарии: {0}'],
  tooBig: ['Dieser Vergleich ist zu groß für die Ansicht. Möglich sind 60 Dateien, 1.200 Zeilen und 256 KiB. Wähle einen kleineren Vergleich oder prüfe direkt in Git.',
    'This comparison is too large to show. The limits are 60 files, 1,200 lines and 256 KiB. Choose a smaller comparison or review it in Git.',
    'Cette comparaison est trop volumineuse. Les limites sont de 60 fichiers, 1 200 lignes et 256 Kio. Choisissez une comparaison plus petite ou vérifiez dans Git.',
    '此对比过大，无法显示。上限为 60 个文件、1,200 行和 256 KiB。请选择较小的对比，或直接在 Git 中检查。',
    'Сравнение слишком велико. Предел: 60 файлов, 1200 строк и 256 КиБ. Выберите меньшее сравнение или проверьте изменения в Git.'],
  stale: ['Der Git-Stand hat sich inzwischen geändert. Aktualisiere die Ansicht.', 'The Git state has changed in the meantime. Refresh the view.',
    'L’état Git a changé entre-temps. Actualisez la vue.', 'Git 状态已发生变化。请刷新视图。', 'Состояние Git успело измениться. Обновите вид.'],
  changed: ['Der Git-Stand hat sich geändert. Prüfe die Änderungen noch einmal. Ältere Kommentare stehen unten.',
    'The Git state has changed. Review the changes again. Earlier comments are listed below.',
    'L’état Git a changé. Vérifiez de nouveau les modifications. Les commentaires précédents figurent plus bas.',
    'Git 状态已更改。请重新检查更改。较早的评论列在下方。', 'Состояние Git изменилось. Проверьте изменения ещё раз. Прежние комментарии показаны ниже.'],
  none: ['Diese Karte hat noch keine Änderungen.', 'This card has no changes yet.', 'Cette carte n’a pas encore de modifications.', '此卡片还没有更改。', 'В этой карточке пока нет изменений.'],

  scope: ['Vergleich', 'Comparison', 'Comparaison', '对比', 'Сравнение'],
  base: ['Alles seit dem Basisbranch', 'Everything since the base branch', 'Tout depuis la branche de base', '自基础分支以来的全部更改', 'Всё с базовой ветки'],
  working: ['Noch nicht committet', 'Not committed yet', 'Pas encore commité', '尚未提交', 'Ещё не в коммите'],
  commit: ['Letzter Commit', 'Last commit', 'Dernier commit', '最近一次提交', 'Последний коммит'],
  fromBase: ['Von {0} ({1}) bis zum jetzigen Stand der Karte, auch ohne Commit', 'From {0} ({1}) to the current state of the card, committed or not',
    'De {0} ({1}) à l’état actuel de la carte, commité ou non', '从 {0}（{1}）到卡片的当前状态，包括未提交的更改', 'От {0} ({1}) до текущего состояния карточки, включая незафиксированное'],
  fromWorking: ['Vom letzten Commit {0} „{1}“ bis zum jetzigen Stand', 'From the last commit {0} “{1}” to the current state', 'Du dernier commit {0} « {1} » à l’état actuel',
    '从最近一次提交 {0}“{1}”到当前状态', 'От последнего коммита {0} «{1}» до текущего состояния'],
  fromCommit: ['Commit {0} „{1}“ vom {2}', 'Commit {0} “{1}” from {2}', 'Commit {0} « {1} » du {2}', '提交 {0}“{1}”，{2}', 'Коммит {0} «{1}» от {2}'],
  baseBranch: ['dem Basisstand', 'the base state', 'l’état de base', '基础状态', 'базового состояния'],
  part: ['Nur ein Teil der Arbeit. Für die Übernahme zählt „Alles seit dem Basisbranch“.', 'Only part of the work. “Everything since the base branch” is what counts for integration.',
    'Une partie du travail seulement. Pour l’intégration, c’est « Tout depuis la branche de base » qui compte.', '仅为部分工作。集成时以“自基础分支以来的全部更改”为准。',
    'Это только часть работы. Для переноса важно «Всё с базовой ветки».'],
  noOwnCommit: ['Diesen Commit enthält der Basisbranch schon. Die Karte hat noch keinen eigenen Commit.', 'The base branch already contains this commit. The card has no commit of its own yet.',
    'La branche de base contient déjà ce commit. La carte n’a pas encore de commit propre.', '基础分支已包含此提交。该卡片还没有自己的提交。', 'Этот коммит уже есть в базовой ветке. Собственных коммитов у карточки пока нет.'],
  result: ['Alles aus diesem Ergebnis', 'Everything in this result', 'Tout ce résultat', '此结果中的全部更改', 'Всё в этом результате'],
  fromResult: ['Von der Basis {1} bis zum Ergebnis {2}, {0} Commit|Von der Basis {1} bis zum Ergebnis {2}, {0} Commits', 'From the base {1} to the result {2}, {0} commit|From the base {1} to the result {2}, {0} commits',
    'De la base {1} au résultat {2}, {0} commit|De la base {1} au résultat {2}, {0} commits', '从基准 {1} 到结果 {2}，共 {0} 个提交', 'От базы {1} до результата {2}, коммитов: {0}'],
  resultPart: ['Nur ein Teil des Ergebnisses. Übernommen wird immer „Alles aus diesem Ergebnis“.', 'Only part of the result. “Everything in this result” is always what gets integrated.',
    'Une partie du résultat seulement. C’est toujours « Tout ce résultat » qui est intégré.', '仅为结果的一部分。集成的始终是“此结果中的全部更改”。', 'Это только часть результата. Переносится всегда «Всё в этом результате».'],
  incomplete: ['Oben fehlt gerade ein Teil der Änderungen. Bestätigen kannst du, sobald alle zu sehen sind.', 'Some of the changes are missing above right now. You can confirm once all of them are shown.',
    'Une partie des modifications n’est pas affichée ci-dessus. Vous pourrez confirmer dès que tout sera affiché.', '上方目前缺少部分更改。显示全部更改后即可确认。', 'Сейчас выше видны не все изменения. Подтвердить можно, когда показаны все.'],
  showAll: ['Alle Änderungen zeigen', 'Show all changes', 'Afficher toutes les modifications', '显示全部更改', 'Показать все изменения'],
  emptyBase: ['Seit dem Basisbranch hat sich noch nichts geändert.', 'Nothing has changed since the base branch yet.', 'Rien n’a encore changé depuis la branche de base.', '自基础分支以来尚无更改。', 'С базовой ветки пока ничего не изменилось.'],
  emptyWorking: ['Alles ist committet.', 'Everything is committed.', 'Tout est commité.', '所有更改均已提交。', 'Всё зафиксировано.'],
  emptyCommit: ['Dieser Commit ändert keine Dateien.', 'This commit does not change any files.', 'Ce commit ne modifie aucun fichier.', '此提交未更改任何文件。', 'Этот коммит не меняет файлы.'],
  untracked: ['{0} neue Datei fehlt in diesem Vergleich.|{0} neue Dateien fehlen in diesem Vergleich.', '{0} new file is missing from this comparison.|{0} new files are missing from this comparison.',
    '{0} nouveau fichier manque dans cette comparaison.|{0} nouveaux fichiers manquent dans cette comparaison.', '此对比中缺少 {0} 个新文件。', 'В этом сравнении нет новых файлов: {0}.'],
  further: ['und {0} weitere', 'and {0} more', 'et {0} de plus', '另有 {0} 个', 'и ещё {0}'],

  whitespace: ['Leerraum ausblenden', 'Hide white space', 'Masquer les espaces', '隐藏空白更改', 'Скрыть пробелы'],
  whitespaceHint: ['Einrückung, Leerzeichen und Zeilenenden beim Vergleich nicht beachten', 'Ignore indentation, spaces and line endings in the comparison',
    'Ignorer l’indentation, les espaces et les fins de ligne', '对比时忽略缩进、空格和行尾', 'Не учитывать отступы, пробелы и концы строк'],
  hidden: ['Leerraum ausgeblendet. {0} geänderte Zeile fehlt hier.|Leerraum ausgeblendet. {0} geänderte Zeilen fehlen hier.', 'White space hidden. {0} changed line is not shown.|White space hidden. {0} changed lines are not shown.',
    'Espaces masqués. {0} ligne modifiée n’est pas affichée.|Espaces masqués. {0} lignes modifiées ne sont pas affichées.', '已隐藏空白更改。有 {0} 行更改未显示。', 'Пробелы скрыты. Не показано изменённых строк: {0}.'],
  hiddenNone: ['Leerraum ausgeblendet. Hier fehlt dadurch nichts.', 'White space hidden. Nothing is missing because of it.', 'Espaces masqués. Rien ne manque ici.', '已隐藏空白更改。此处没有因此缺少内容。', 'Пробелы скрыты. Здесь из-за этого ничего не пропущено.'],
  showAgain: ['Wieder anzeigen', 'Show again', 'Réafficher', '重新显示', 'Показать снова'],
  onlyWhitespace: ['Nur Leerraum geändert', 'Only white space changed', 'Seuls des espaces ont changé', '仅空白更改', 'Изменены только пробелы'],
  fold: ['Unverändertes falten', 'Fold unchanged lines', 'Replier l’inchangé', '折叠未更改内容', 'Сворачивать неизменённое'],
  folded: ['{0} unveränderte Zeile|{0} unveränderte Zeilen', '{0} unchanged line|{0} unchanged lines', '{0} ligne inchangée|{0} lignes inchangées', '{0} 行未更改', 'Строк без изменений: {0}'],
  rest: ['Rest der Datei', 'Rest of the file', 'Reste du fichier', '文件其余部分', 'Остаток файла'],
  tooLong: ['Datei zu lang zum Aufklappen', 'File too long to unfold', 'Fichier trop long pour être déplié', '文件过长，无法展开', 'Файл слишком длинный, чтобы развернуть'],
  showLeft: ['{0} Zeile zeigen|{0} Zeilen zeigen', 'Show {0} line|Show {0} lines', 'Afficher {0} ligne|Afficher {0} lignes', '显示 {0} 行', 'Показать строки: {0}'],
  tooLongToShow: ['Zu lang für die Ansicht. Öffne die Datei im Ordner der Karte.', 'Too long to show. Open the file in the folder of the card.', 'Trop long pour l’affichage. Ouvrez le fichier dans le dossier de la carte.', '内容过长，无法显示。请在卡片的文件夹中打开该文件。', 'Слишком длинный для показа. Откройте файл в папке карточки.'],
  wrap: ['Zeilen umbrechen', 'Wrap lines', 'Renvoi à la ligne', '自动换行', 'Переносить строки'],
  layout: ['Darstellung', 'Layout', 'Présentation', '布局', 'Вид'],
  split: ['Nebeneinander', 'Side by side', 'Côte à côte', '并排', 'Рядом'],
  unified: ['Im Text', 'Inline', 'Dans le texte', '行内', 'В тексте'],

  files: ['{0} Datei|{0} Dateien', '{0} file|{0} files', '{0} fichier|{0} fichiers', '{0} 个文件', 'Файлов: {0}'],
  fileList: ['Geänderte Dateien', 'Changed files', 'Fichiers modifiés', '已更改的文件', 'Изменённые файлы'],
  sort: ['Sortieren nach', 'Sort by', 'Trier par', '排序方式', 'Сортировать'],
  name: ['Name', 'Name', 'Nom', '名称', 'По имени'],
  status: ['Status', 'Status', 'État', '状态', 'По состоянию'],
  size: ['Größe der Änderung', 'Size of change', 'Taille du changement', '更改大小', 'По объёму изменений'],
  extension: ['Dateiendung', 'File extension', 'Extension', '文件扩展名', 'По расширению'],
  flat: ['Liste', 'List', 'Liste', '列表', 'Список'],
  tree: ['Ordner', 'Folders', 'Dossiers', '文件夹', 'Папки'],
  added: ['Neu', 'New', 'Nouveau', '新增', 'Новый'],
  modified: ['Geändert', 'Changed', 'Modifié', '已修改', 'Изменён'],
  deleted: ['Gelöscht', 'Deleted', 'Supprimé', '已删除', 'Удалён'],
  mode: ['Dateirechte', 'Permissions', 'Droits', '权限', 'Права'],
  conflict: ['Konflikt', 'Conflict', 'Conflit', '冲突', 'Конфликт'],
  counts: ['{0} Zeile neu, {1} entfernt|{0} Zeilen neu, {1} entfernt', '{0} line added, {1} removed|{0} lines added, {1} removed',
    '{0} ligne ajoutée, {1} supprimée(s)|{0} lignes ajoutées, {1} supprimée(s)', '新增 {0} 行，删除 {1} 行', 'Добавлено строк: {0}, удалено: {1}'],
  binary: ['Binärdatei. Ein Textvergleich ist nicht möglich.', 'Binary file. A text comparison is not possible.', 'Fichier binaire. Aucune comparaison de texte possible.', '二进制文件，无法进行文本对比。', 'Двоичный файл. Текстовое сравнение невозможно.'],
  sizes: ['vorher {0}, nachher {1}', '{0} before, {1} after', '{0} avant, {1} après', '之前 {0}，之后 {1}', 'было {0}, стало {1}'],
  before: ['Vorher', 'Before', 'Avant', '之前', 'Было'],
  after: ['Nachher', 'After', 'Après', '之后', 'Стало'],
  pictureBefore: ['{0}, vorher', '{0}, before', '{0}, avant', '{0}，之前', '{0}, было'],
  pictureAfter: ['{0}, nachher', '{0}, after', '{0}, après', '{0}，之后', '{0}, стало'],
  noPicture: ['Dieses Bild lässt sich hier nicht zeigen.', 'This picture cannot be shown here.', 'Cette image ne peut pas être affichée ici.', '此图片无法在这里显示。', 'Это изображение нельзя показать здесь.'],
  modeOnly: ['Nur die Dateirechte haben sich geändert.', 'Only the file permissions changed.', 'Seuls les droits du fichier ont changé.', '仅文件权限发生更改。', 'Изменились только права на файл.'],
  conflictHint: ['Diese Datei hat einen ungelösten Git-Konflikt.', 'This file has an unresolved Git conflict.', 'Ce fichier présente un conflit Git non résolu.', '此文件存在未解决的 Git 冲突。', 'В этом файле неразрешённый конфликт Git.'],
  blank: ['Keine geänderten Textzeilen.', 'No changed lines of text.', 'Aucune ligne de texte modifiée.', '没有更改的文本行。', 'Изменённых строк текста нет.'],
  noEnd: ['ohne Zeilenumbruch am Ende', 'no line break at the end', 'sans saut de ligne final', '末尾无换行符', 'без перевода строки в конце'],

  commentNew: ['Kommentar zu {0}, neuer Zeile {1}', 'Comment on {0}, new line {1}', 'Commenter {0}, nouvelle ligne {1}', '评论 {0}，新版第 {1} 行', 'Комментарий к {0}, новая строка {1}'],
  commentOld: ['Kommentar zu {0}, alter Zeile {1}', 'Comment on {0}, old line {1}', 'Commenter {0}, ancienne ligne {1}', '评论 {0}，旧版第 {1} 行', 'Комментарий к {0}, старая строка {1}'],
  placeholder: ['Konkrete Frage oder Änderung…', 'Specific question or change…', 'Question ou modification précise…', '具体问题或修改…', 'Конкретный вопрос или правка…'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  save: ['Kommentar speichern', 'Save comment', 'Enregistrer le commentaire', '保存评论', 'Сохранить комментарий'],
  promote: ['Als Projektregel übernehmen', 'Use as project rule', 'Utiliser comme règle du projet', '设为项目规则', 'Сделать правилом проекта'],
  isRule: ['Projektregel, änderbar unter „Workflows“', 'Project rule, to be edited under “Workflows”', 'Règle du projet, modifiable dans « Flux de travail »', '项目规则，可在“工作流”中修改', 'Правило проекта, изменить можно в разделе «Процессы»'],
  outside: ['{0} Kommentar außerhalb der aktuellen Ansicht|{0} Kommentare außerhalb der aktuellen Ansicht', '{0} comment outside the current view|{0} comments outside the current view',
    '{0} commentaire hors de la vue actuelle|{0} commentaires hors de la vue actuelle', '当前视图之外有 {0} 条评论', 'Комментариев вне текущего вида: {0}'],
  history: ['{0} Kommentar aus der gespeicherten Review-Historie|{0} Kommentare aus der gespeicherten Review-Historie', '{0} comment from the saved review history|{0} comments from the saved review history',
    '{0} commentaire de l’historique enregistré|{0} commentaires de l’historique enregistré', '已保存的审核历史中有 {0} 条评论', 'Комментариев в сохранённой истории: {0}'],
  newLine: ['neu {0}', 'new {0}', 'nouveau {0}', '新版 {0}', 'новая {0}'],
  oldLine: ['alt {0}', 'old {0}', 'ancien {0}', '旧版 {0}', 'старая {0}'],
} satisfies Record<string, readonly [string, string, string, string, string]>;

const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];
export type ReviewDiffText = keyof typeof copy;
export type ReviewDiffCopy = (key: ReviewDiffText, ...values: (string | number)[]) => string;

export function reviewDiffText(language: LanguagePreference): ReviewDiffCopy {
  const index = order.indexOf(language), locale = language === 'zh-CN' ? 'zh-CN' : language;
  return (key, ...values) => {
    const [one, many = one] = copy[key][index]!.split('|') as [string, string?];
    // French also uses the singular for zero.
    const single = values[0] === 1 || (language === 'fr' && values[0] === 0);
    return (single ? one : many).replace(/\{(\d)\}/g, (_, position: string) => {
      const value = values[Number(position)] ?? '';
      return typeof value === 'number' ? value.toLocaleString(locale) : value;
    });
  };
}
