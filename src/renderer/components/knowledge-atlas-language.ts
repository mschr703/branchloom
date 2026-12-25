import type { LanguagePreference } from '../language';
import type { AtlasColour } from '../knowledge-atlas-view';
import type { AtlasDetail, AtlasGrouping, AtlasKind, AtlasLinkKind, AtlasState } from '../knowledge-atlas';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const texts = {
  map: line('Karte', 'Map', 'Carte', '地图', 'Карта'),
  agreements: line('Absprachen', 'Agreements', 'Accords', '约定', 'Договорённости'),
  mapOf: line('Wissenskarte des Projekts', 'Knowledge map of the project', 'Carte des connaissances du projet', '项目知识地图', 'Карта знаний проекта'),
  controls: line('Karte einstellen', 'Set up the map', 'Régler la carte', '设置地图', 'Настроить карту'),
  search: line('Suchen oder fragen', 'Search or ask', 'Chercher ou demander', '搜索或提问', 'Искать или спросить'),
  ask: line('Manager fragen', 'Ask the manager', 'Demander au manager', '询问项目经理', 'Спросить менеджера'),
  clear: line('Suche leeren', 'Clear search', 'Effacer la recherche', '清除搜索', 'Очистить поиск'),
  hits: line('{n} Treffer', '{n} found', '{n} trouvés', '找到 {n} 项', 'Найдено: {n}'),
  noHits: line('Kein Treffer auf der Karte', 'Nothing found on the map', 'Aucun résultat sur la carte', '地图上没有匹配项', 'На карте ничего не найдено'),
  show: line('Anzeigen', 'Show', 'Afficher', '显示', 'Показать'),
  period: line('Zeitraum', 'Period', 'Période', '时间范围', 'Период'),
  allTime: line('Gesamte Zeit', 'All time', 'Toute la période', '全部时间', 'Всё время'),
  days: line('{n} Tage', '{n} days', '{n} jours', '{n} 天', '{n} дней'),
  result: line('Läufe', 'Runs', 'Exécutions', '运行', 'Запуски'),
  allRuns: line('Alle', 'All', 'Toutes', '全部', 'Все'),
  archive: line('Archivierte Karten', 'Archived cards', 'Cartes archivées', '已归档的卡片', 'Карточки из архива'),
  topics: line('Themen', 'Topics', 'Thèmes', '主题', 'Темы'),
  groupBy: line('Gruppen', 'Groups', 'Groupes', '分组', 'Группы'),
  detail: line('Unterteilung', 'Level of detail', 'Niveau de détail', '细分程度', 'Детализация'),
  noGroup: line('Ohne Thema', 'No topic', 'Sans thème', '无主题', 'Без темы'),
  noColumn: line('Ohne Spalte', 'No column', 'Sans colonne', '不在任何列', 'Вне колонок'),
  display: line('Darstellung', 'Display', 'Affichage', '显示方式', 'Вид'),
  colour: line('Farbe', 'Colour', 'Couleur', '颜色', 'Цвет'),
  labels: line('Beschriftungen', 'Labels', 'Libellés', '标签', 'Подписи'),
  links: line('Verbindungen', 'Connections', 'Liens', '连接', 'Связи'),
  alike: line('Ähnliche Wörter', 'Similar words', 'Mots semblables', '相似用词', 'Похожие слова'),
  alikeHint: line('Gestrichelt, nur ein Hinweis', 'Dashed, only a hint', 'En pointillés, simple indice', '虚线，仅作提示', 'Пунктир, только подсказка'),
  others: line('Weitere', 'Others', 'Autres', '其他', 'Остальные'),
  closer: line('Vergrößern', 'Zoom in', 'Agrandir', '放大', 'Увеличить'),
  farther: line('Verkleinern', 'Zoom out', 'Réduire', '缩小', 'Уменьшить'),
  whole: line('Alles zeigen', 'Show everything', 'Tout afficher', '显示全部', 'Показать всё'),
  keys: line('Pfeiltasten wechseln den Punkt, Eingabe öffnet ihn, Plus und Minus zoomen.', 'Arrow keys move between points, Enter opens one, plus and minus zoom.',
    'Les flèches changent de point, Entrée l’ouvre, plus et moins zooment.', '方向键切换点，回车键打开，加减号缩放。', 'Стрелки переключают точки, Enter открывает, плюс и минус меняют масштаб.'),
  around: line('Umgebung von „{n}“', 'Around “{n}”', 'Autour de « {n} »', '“{n}”的周边', 'Окружение «{n}»'),
  wholeProject: line('Ganzes Projekt', 'Whole project', 'Projet entier', '整个项目', 'Весь проект'),
  explore: line('Von hier erkunden', 'Explore from here', 'Explorer à partir d’ici', '从这里探索', 'Исследовать отсюда'),
  close: line('Details schließen', 'Close details', 'Fermer les détails', '关闭详情', 'Закрыть сведения'),
  connected: line('Belegt verbunden', 'Recorded connections', 'Liens enregistrés', '有记录的关联', 'Подтверждённые связи'),
  sameWords: line('Ähnliche Wörter', 'Similar words', 'Mots semblables', '相似用词', 'Похожие слова'),
  share: line('gemeinsam: {n}', 'in common: {n}', 'en commun : {n}', '共同用词：{n}', 'общее: {n}'),
  assigned: line('Zuständig: {n}', 'Responsible: {n}', 'Responsable : {n}', '负责人：{n}', 'Ответственный: {n}'),
  worked: line('Agenten gestartet von: {n}', 'Agents started by: {n}', 'Agents lancés par : {n}', '启动智能体的成员：{n}', 'Агентов запускали: {n}'),
  alone: line('Noch mit nichts verbunden.', 'Not connected to anything yet.', 'Encore lié à rien.', '尚无关联。', 'Пока ни с чем не связано.'),
  more: line('{n} weitere anzeigen', 'Show {n} more', 'Afficher {n} de plus', '再显示 {n} 项', 'Показать ещё {n}'),
  openTask: line('Aufgabe öffnen', 'Open task', 'Ouvrir la tâche', '打开任务', 'Открыть задачу'),
  openRun: line('Lauf öffnen', 'Open run', 'Ouvrir l’exécution', '打开运行', 'Открыть запуск'),
  openNote: line('Notiz öffnen', 'Open note', 'Ouvrir la note', '打开笔记', 'Открыть заметку'),
  noText: line('Ohne Beschreibung.', 'No description.', 'Sans description.', '没有描述。', 'Без описания.'),
  noOutput: line('Zu diesem Lauf ist kein Text gespeichert.', 'No text is stored for this run.', 'Aucun texte enregistré pour cette exécution.', '此运行没有保存文本。', 'Для этого запуска нет сохранённого текста.'),
  teamOutput: line('Der Text dieses Laufs bleibt auf dem Gerät, auf dem er lief.', 'The text of this run stays on the device it ran on.', 'Le texte de cette exécution reste sur l’appareil où elle a eu lieu.', '此运行的文本保留在执行它的设备上。', 'Текст этого запуска остаётся на устройстве, где он выполнялся.'),
  lastLines: line('Letzte Ausgabe', 'Latest output', 'Dernière sortie', '最近的输出', 'Последний вывод'),
  nextStep: line('Nächster Schritt', 'Next step', 'Prochaine étape', '下一步', 'Следующий шаг'),
  empty: line('Noch ist nichts auf der Karte', 'Nothing on the map yet', 'La carte est encore vide', '地图上还没有内容', 'На карте пока ничего нет'),
  emptyHint: line('Aufgaben, Läufe und Notizen erscheinen hier von selbst.', 'Tasks, runs and notes appear here on their own.', 'Les tâches, exécutions et notes apparaissent ici d’elles-mêmes.', '任务、运行和笔记会自动出现在这里。', 'Задачи, запуски и заметки появятся здесь сами.'),
  filtered: line('Zu diesen Filtern passt nichts', 'Nothing matches these filters', 'Rien ne correspond à ces filtres', '没有符合筛选条件的内容', 'Нет ничего по этим фильтрам'),
  reset: line('Filter zurücksetzen', 'Reset filters', 'Réinitialiser les filtres', '重置筛选', 'Сбросить фильтры'),
  partial: line('Das Team zeigt hier nur einen Teil der Karten.', 'The team shows only part of the cards here.', 'L’équipe n’affiche ici qu’une partie des cartes.', '团队在此仅显示部分卡片。', 'Команда показывает здесь только часть карточек.'),
} satisfies Record<string, ReturnType<typeof line>>;

export type AtlasText = keyof typeof texts;
export function atlasText(language: LanguagePreference, key: AtlasText, value?: string | number) {
  const text = texts[key][language];
  // A title can contain "$&", which a plain replacement text would expand.
  return value === undefined ? text : text.replace('{n}', () => String(value));
}

const kinds: Record<AtlasKind, [one: ReturnType<typeof line>, many: ReturnType<typeof line>]> = {
  task: [line('Aufgabe', 'Task', 'Tâche', '任务', 'Задача'), line('Aufgaben', 'Tasks', 'Tâches', '任务', 'Задачи')],
  run: [line('Lauf', 'Run', 'Exécution', '运行', 'Запуск'), line('Läufe', 'Runs', 'Exécutions', '运行', 'Запуски')],
  note: [line('Notiz', 'Note', 'Note', '笔记', 'Заметка'), line('Notizen', 'Notes', 'Notes', '笔记', 'Заметки')],
};
export const kindName = (language: LanguagePreference, kind: AtlasKind) => kinds[kind][0][language];
export const kindNames = (language: LanguagePreference, kind: AtlasKind) => kinds[kind][1][language];

const states: Record<AtlasState, ReturnType<typeof line>> = {
  running: line('Läuft', 'Running', 'En cours', '正在运行', 'Выполняется'),
  exited: line('Beendet', 'Finished', 'Terminé', '已结束', 'Завершён'),
  failed: line('Fehlgeschlagen', 'Failed', 'Échoué', '失败', 'С ошибкой'),
  stopped: line('Gestoppt', 'Stopped', 'Arrêté', '已停止', 'Остановлен'),
};
export const stateName = (language: LanguagePreference, state: AtlasState) => states[state][language];

const groupings: Record<AtlasGrouping, ReturnType<typeof line>> = {
  topic: line('Bereich, Label', 'Area, label', 'Domaine, étiquette', '领域、标签', 'Область, метка'),
  words: line('Gemeinsame Wörter', 'Shared words', 'Mots communs', '共同用词', 'Общие слова'),
  column: line('Spalte', 'Column', 'Colonne', '列', 'Колонка'),
};
export const groupingName = (language: LanguagePreference, grouping: AtlasGrouping) => groupings[grouping][language];

const details: Record<AtlasDetail, ReturnType<typeof line>> = {
  coarse: line('Grob', 'Coarse', 'Large', '粗略', 'Крупно'), medium: line('Mittel', 'Medium', 'Moyen', '适中', 'Средне'), fine: line('Fein', 'Fine', 'Fin', '精细', 'Мелко'),
};
export const detailName = (language: LanguagePreference, detail: AtlasDetail) => details[detail][language];

const colours: Record<AtlasColour, ReturnType<typeof line>> = {
  group: line('Nach Gruppe', 'By group', 'Par groupe', '按分组', 'По группе'),
  kind: line('Nach Art', 'By kind', 'Par type', '按类型', 'По виду'),
  agent: line('Nach Agent', 'By agent', 'Par agent', '按智能体', 'По агенту'),
  state: line('Nach Ergebnis', 'By result', 'Par résultat', '按结果', 'По результату'),
};
export const colourName = (language: LanguagePreference, colour: AtlasColour) => colours[colour][language];

/** How the other source relates to the chosen one, read from its side. */
const relations: Record<AtlasLinkKind, [from: ReturnType<typeof line>, to: ReturnType<typeof line>]> = {
  run: [line('Lauf zu dieser Aufgabe', 'Run of this task', 'Exécution de cette tâche', '此任务的运行', 'Запуск этой задачи'), line('Aufgabe dieses Laufs', 'Task of this run', 'Tâche de cette exécution', '此运行的任务', 'Задача этого запуска')],
  source: [line('Daraus übernommen', 'Taken from here', 'Repris d’ici', '取自此处', 'Взято отсюда'), line('Quelle der Notiz', 'Source of the note', 'Source de la note', '笔记来源', 'Источник заметки')],
  note: [line('Verweist auf', 'Links to', 'Renvoie à', '链接到', 'Ссылается на'), line('Verlinkt von', 'Linked from', 'Citée par', '链接自', 'Ссылка из')],
  waits: [line('Wartet auf diese Aufgabe', 'Waits for this task', 'Attend cette tâche', '等待此任务', 'Ждёт эту задачу'), line('Muss vorher fertig sein', 'Has to be done first', 'À terminer avant', '需先完成', 'Нужно закончить раньше')],
  followup: [line('Daraus entstanden', 'Created from this', 'Créée à partir d’ici', '由此产生', 'Создано на основе этого'), line('Entstanden aus', 'Created from', 'Issue de', '源自', 'Создано на основе')],
  agreed: [line('Gemeinsame Absprache', 'Shared agreement', 'Accord commun', '共同约定', 'Общая договорённость'), line('Gemeinsame Absprache', 'Shared agreement', 'Accord commun', '共同约定', 'Общая договорённость')],
};
export const relationName = (language: LanguagePreference, kind: AtlasLinkKind, outgoing: boolean) => relations[kind][outgoing ? 0 : 1][language];
