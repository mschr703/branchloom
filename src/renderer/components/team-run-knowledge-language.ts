import type { RunKnowledgeReason } from '../../shared/run-knowledge';
import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const labels = {
  heading: line('Projektwissen', 'Project knowledge', 'Connaissances du projet', '项目知识', 'Знания о проекте'),
  offers: line('Vorschläge: {n}', 'Suggestions: {n}', 'Suggestions : {n}', '建议：{n}', 'Предложения: {n}'),
  found: line('Treffer: {n}', 'Results: {n}', 'Résultats : {n}', '结果：{n}', 'Найдено: {n}'),
  selected: line('Ausgewählt: {n}', 'Selected: {n}', 'Sélection : {n}', '已选择：{n}', 'Выбрано: {n}'),
  unavailable: line('Nicht verfügbar', 'Not available', 'Indisponible', '不可用', 'Недоступно'),
  hint: line('Freigegebene Erklärungen aus dem Projekt. Dein Agent bekommt für diesen Lauf nur, was du auswählst, höchstens drei.',
    'Released explanations from the project. For this run, your agent receives only what you select, three at most.',
    'Explications validées du projet. Pour cette exécution, votre agent ne reçoit que votre sélection, trois au maximum.',
    '项目中已批准的说明。本次运行中，智能体只会收到你选择的内容，最多三条。',
    'Разрешённые пояснения проекта. Для этого запуска агент получит только выбранное вами, не больше трёх.'),
  search: line('Projektwissen durchsuchen', 'Search project knowledge', 'Rechercher dans les connaissances du projet', '搜索项目知识', 'Поиск по знаниям о проекте'),
  go: line('Suchen', 'Search', 'Rechercher', '搜索', 'Найти'),
  back: line('Zurück zu Vorschlägen', 'Back to suggestions', 'Revenir aux suggestions', '返回建议', 'Назад к предложениям'),
  none: line('Zu dieser Aufgabe passt keine freigegebene Referenz. Du kannst danach suchen.', 'No released reference matches this task. You can search for one.',
    'Aucune référence validée ne correspond à cette tâche. Vous pouvez en chercher une.', '没有与此任务匹配的已批准参考资料。你可以进行搜索。',
    'К этой задаче не подходит ни одна разрешённая справка. Можно воспользоваться поиском.'),
  nothing: line('Keine freigegebene Referenz gefunden.', 'No released reference found.', 'Aucune référence validée trouvée.', '未找到已批准的参考资料。', 'Разрешённых справок не найдено.'),
  failed: line('Projektwissen konnte nicht geladen werden.', 'Project knowledge could not be loaded.', 'Les connaissances du projet n’ont pas pu être chargées.',
    '无法加载项目知识。', 'Не удалось загрузить знания о проекте.'),
  again: line('Erneut versuchen', 'Try again', 'Réessayer', '重试', 'Повторить'),
  full: line('Mehr als drei gehen nicht. Wähle zuerst eine ab.', 'Three is the limit. Clear one first.', 'Trois au maximum. Retirez-en d’abord une.',
    '最多三条。请先取消选择一条。', 'Не больше трёх. Сначала снимите выбор с одной.'),
  long: line('Mit der bisherigen Auswahl zu lang.', 'Too long together with the current selection.', 'Trop long avec la sélection actuelle.',
    '与当前选择合计过长。', 'Слишком длинно вместе с уже выбранным.'),
  dropped: line('Nicht mehr freigegeben oder geändert: {titles}. Wähle neu.', 'No longer released, or changed: {titles}. Choose again.',
    'Validation retirée ou texte modifié : {titles}. Choisissez à nouveau.', '已撤销批准或已更改：{titles}。请重新选择。',
    'Больше не разрешено или изменено: {titles}. Выберите заново.'),
  limited: line('Es gibt weitere Treffer. Suche genauer.', 'There are more results. Narrow your search.', 'Il y a d’autres résultats. Précisez la recherche.',
    '还有更多结果。请缩小搜索范围。', 'Есть и другие совпадения. Уточните поиск.'),
  blocked: line('Wegen möglicher Zugangsdaten oder privater Pfade ausgelassen: {n}', 'Left out because of possible credentials or private paths: {n}',
    'Écartées en raison d’identifiants ou de chemins privés possibles : {n}', '因可能包含凭据或私人路径而略过：{n}',
    'Пропущено из-за возможных данных для входа или личных путей: {n}'),
};

const reasons: Record<RunKnowledgeReason, ReturnType<typeof line>> = {
  chosen: line('Schon ausgewählt', 'Already selected', 'Déjà sélectionnée', '已选择', 'Уже выбрано'),
  link: line('Über [[Titel]] verknüpft', 'Linked by [[title]]', 'Liée par [[titre]]', '通过 [[标题]] 关联', 'Связано через [[название]]'),
  label: line('Gemeinsames Schlagwort', 'Shared label', 'Étiquette commune', '共同标签', 'Общая метка'),
  area: line('Gleicher Planungsbereich', 'Same planning area', 'Même domaine de planification', '相同规划领域', 'Та же область планирования'),
  words: line('Gemeinsame Begriffe', 'Words in common', 'Termes communs', '共同词语', 'Общие слова'),
  title: line('Suchbegriff im Titel', 'Search term in the title', 'Terme trouvé dans le titre', '标题包含搜索词', 'Запрос найден в названии'),
  text: line('Suchbegriff im Text', 'Search term in the text', 'Terme trouvé dans le texte', '文本包含搜索词', 'Запрос найден в тексте'),
  tag: line('Suchbegriff im Schlagwort', 'Search term in a label', 'Terme trouvé dans une étiquette', '标签包含搜索词', 'Запрос найден в метке'),
};

export const runKnowledgeLabels = (language: LanguagePreference) => (key: keyof typeof labels, values: { n?: number; titles?: string } = {}) =>
  labels[key][language].replace('{n}', () => String(values.n ?? 0)).replace('{titles}', () => values.titles ?? '');
export const runKnowledgeReason = (language: LanguagePreference, reason: RunKnowledgeReason) => reasons[reason][language];
