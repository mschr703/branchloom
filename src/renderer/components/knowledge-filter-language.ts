import { phraseBook } from '../phrase-book';

export const { useText: useKnowledgeFilterText } = phraseBook({
  'Arbeitsquellen filtern': ['Filter work sources', 'Filtrer les sources de travail', '筛选工作来源', 'Фильтры рабочих источников'],
  Filter: ['Filters', 'Filtres', '筛选', 'Фильтры'],
  'Ansicht zurücksetzen': ['Reset view', 'Réinitialiser la vue', '重置视图', 'Сбросить вид'],
  'Keine Arbeitsquellen passen zu diesen Filtern.': [
    'No work sources match these filters.', 'Aucune source de travail ne correspond à ces filtres.',
    '没有符合这些筛选条件的工作来源。', 'Нет рабочих источников, соответствующих этим фильтрам.',
  ],
  Von: ['From', 'Du', '开始日期', 'С'],
  Bis: ['To', 'Au', '结束日期', 'По'],
  'Lokale Zeit, beide Tage eingeschlossen.': [
    'Local time, including both dates.', 'Heure locale, dates de début et de fin incluses.',
    '按本地时间计算，包含起止日期。', 'По местному времени, обе даты включены.',
  ],
  'Das Enddatum liegt vor dem Startdatum.': [
    'The end date is before the start date.', 'La date de fin précède la date de début.',
    '结束日期早于开始日期。', 'Дата окончания раньше даты начала.',
  ],
  Quellentyp: ['Source type', 'Type de source', '来源类型', 'Тип источника'],
  Alle: ['All', 'Tous', '全部', 'Все'],
  'Nur Aufgaben': ['Tasks only', 'Tâches uniquement', '仅任务', 'Только задачи'],
  Läufe: ['Runs', 'Exécutions', '运行', 'Запуски'],
  Laufnotizen: ['Run notes', 'Notes d’exécution', '运行笔记', 'Заметки к запускам'],
  Laufstatus: ['Run status', 'État de l’exécution', '运行状态', 'Статус запуска'],
  Beendet: ['Ended', 'Terminée', '已结束', 'Завершён'],
  Fehlgeschlagen: ['Failed', 'Échouée', '失败', 'С ошибкой'],
  Gestoppt: ['Stopped', 'Arrêtée', '已停止', 'Остановлен'],
  'Zugehörige Aufgaben bleiben bei Läufen und Notizen sichtbar.': [
    'Runs and notes keep their related tasks in view.', 'Les tâches associées aux exécutions et aux notes restent visibles.',
    '显示运行和笔记时，相关任务仍然可见。', 'Связанные с запусками и заметками задачи остаются видимыми.',
  ],
  Themen: ['Topics', 'Thèmes', '主题', 'Темы'],
  'Alle Themen': ['All topics', 'Tous les thèmes', '全部主题', 'Все темы'],
  'Thema nicht mehr verfügbar': ['Topic no longer available', 'Ce thème n’est plus disponible', '此主题已不可用', 'Тема больше недоступна'],
  'Alle Themen anzeigen': ['Show all topics', 'Afficher tous les thèmes', '显示全部主题', 'Показать все темы'],
  'Keine gemeinsamen Planungsbereiche oder Labels.': [
    'No shared planning areas or labels.', 'Aucun domaine de planification ni aucune étiquette en commun.',
    '没有共同的规划领域或标签。', 'Нет общих областей планирования или меток.',
  ],
  Planungsbereiche: ['Planning areas', 'Domaines de planification', '规划领域', 'Области планирования'],
  Labels: ['Labels', 'Étiquettes', '标签', 'Метки'],
  '{0} {0|Aufgabe|Aufgaben}': ['{0} {0|task|tasks}', '{0} {0|tâche|tâches}', '{0} 个任务', '{0} {0|задача|задачи|задач}'],
});
