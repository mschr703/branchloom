import { usageLimitCopy } from './usage-limit-language';
import { workflowReviewLabels } from './workflow-language';
import { languageLocale, russianCountForm, type LanguagePreference } from '../language';
import type { ActivityItem } from '../activity-data';
import { tokenDetails, type TokenTotals } from '../token-usage';

const labels = {
  ...workflowReviewLabels,
  notRecorded: { de: 'nicht erfasst', en: 'not recorded', fr: 'non enregistré', 'zh-CN': '未记录', ru: 'нет данных' },
  all: { de: 'Alle', en: 'All', fr: 'Tout', 'zh-CN': '全部', ru: 'Все' },
  running: { de: 'Läuft', en: 'Running', fr: 'En cours', 'zh-CN': '运行中', ru: 'В работе' },
  waitsForYou: { de: 'Wartet auf dich', en: 'Waiting for you', fr: 'En attente de votre action', 'zh-CN': '等待你处理', ru: 'Ожидает вашего действия' },
  attention: { de: 'Zu prüfen', en: 'Needs review', fr: 'À vérifier', 'zh-CN': '待检查', ru: 'На проверку' },
  finished: { de: 'Beendet', en: 'Ended', fr: 'Terminé', 'zh-CN': '已结束', ru: 'Завершено' },
  stopped: { de: 'Gestoppt', en: 'Stopped', fr: 'Arrêté', 'zh-CN': '已停止', ru: 'Остановлено' },
  paused: { de: 'Pausiert', en: 'Paused', fr: 'En pause', 'zh-CN': '已暂停', ru: 'Пауза' },
  idle: { de: 'Ohne Lauf', en: 'No run', fr: 'Sans exécution', 'zh-CN': '未运行', ru: 'Без запуска' },
  unknownTime: { de: 'Zeit unbekannt', en: 'Time unknown', fr: 'Heure inconnue', 'zh-CN': '时间未知', ru: 'Время неизвестно' },
  missingDuration: { de: 'Dauer fehlt', en: 'No duration', fr: 'Durée inconnue', 'zh-CN': '缺少时长', ru: 'Длительность неизвестна' },
  started: { de: 'Gestartet', en: 'Started', fr: 'Début', 'zh-CN': '开始', ru: 'Начало' },
  updated: { de: 'Aktualisiert', en: 'Updated', fr: 'Mis à jour', 'zh-CN': '已更新', ru: 'Обновлено' },
  removedAgent: { de: 'Entfernter Agent', en: 'Removed agent', fr: 'Agent supprimé', 'zh-CN': '已移除的智能体', ru: 'Удалённый агент' },
  lastOutput: { de: 'Letzte Ausgabe', en: 'Last output', fr: 'Dernière sortie', 'zh-CN': '上次输出', ru: 'Последний вывод' },
  end: { de: 'Ende', en: 'End', fr: 'Fin', 'zh-CN': '结束', ru: 'Конец' },
  exit: { de: 'Exit', en: 'Exit', fr: 'Code de sortie', 'zh-CN': '退出码', ru: 'Код выхода' },
  viewHistory: { de: 'Verlauf ansehen', en: 'View history', fr: 'Voir l’historique', 'zh-CN': '查看历史记录', ru: 'Открыть историю' },
  openWorkflow: { de: 'Zum Workflow', en: 'Open workflow', fr: 'Ouvrir le flux', 'zh-CN': '打开工作流', ru: 'Открыть процесс' },
  openCard: { de: 'Zur Karte', en: 'Open card', fr: 'Ouvrir la carte', 'zh-CN': '打开卡片', ru: 'Открыть карточку' },
  historyError: {
    de: 'Dieser gespeicherte Verlauf konnte nicht geladen werden.',
    en: 'Could not load the saved history.',
    fr: 'Impossible de charger l’historique enregistré.',
    'zh-CN': '无法加载已保存的历史记录。',
    ru: 'Не удалось загрузить сохранённую историю.',
  },
  rawError: {
    de: 'Rohprotokoll konnte nicht geladen werden.',
    en: 'Could not load the raw log.',
    fr: 'Impossible de charger le journal brut.',
    'zh-CN': '无法加载原始日志。',
    ru: 'Не удалось загрузить исходный журнал.',
  },
  removedCard: { de: 'Entfernte Karte', en: 'Removed card', fr: 'Carte supprimée', 'zh-CN': '已移除的卡片', ru: 'Удалённая карточка' },
  projectActivity: { de: 'Projektaktivität', en: 'Project activity', fr: 'Activité du projet', 'zh-CN': '项目活动', ru: 'Активность проекта' },
  projectUsage: { de: 'Nutzung im Projekt', en: 'Project usage', fr: 'Utilisation du projet', 'zh-CN': '项目用量', ru: 'Использование проекта' },
  area: { de: 'Aktivitätsbereich', en: 'Activity section', fr: 'Section d’activité', 'zh-CN': '活动区域', ru: 'Раздел активности' },
  activity: { de: 'Aktivität', en: 'Activity', fr: 'Activité', 'zh-CN': '活动', ru: 'Активность' },
  usage: { de: 'Nutzung', en: 'Usage', fr: 'Utilisation', 'zh-CN': '用量', ru: 'Использование' },
  placeholder: { de: 'Aufgabe, #ID oder Agent', en: 'Task, #ID or agent', fr: 'Tâche, #ID ou agent', 'zh-CN': '任务、#ID 或智能体', ru: 'Задача, #ID или агент' },
  search: { de: 'Aktivität durchsuchen', en: 'Search activity', fr: 'Rechercher dans l’activité', 'zh-CN': '搜索活动', ru: 'Поиск по активности' },
  kind: { de: 'Art der Aktivität', en: 'Activity type', fr: 'Type d’activité', 'zh-CN': '活动类型', ru: 'Тип активности' },
  allKinds: { de: 'Alle Aktivitäten', en: 'All activity', fr: 'Toute l’activité', 'zh-CN': '所有活动', ru: 'Вся активность' },
  agentRuns: { de: 'Agentenläufe', en: 'Agent runs', fr: 'Exécutions des agents', 'zh-CN': '智能体运行', ru: 'Запуски агентов' },
  workflows: { de: 'Workflows', en: 'Workflows', fr: 'Flux de travail', 'zh-CN': '工作流', ru: 'Процессы' },
  latestByCard: { de: 'Letzter Lauf je Karte', en: 'Latest run per card', fr: 'Dernière exécution par carte', 'zh-CN': '每张卡片的上次运行', ru: 'Последний запуск по карточке' },
  filterStatus: { de: 'Nach Status filtern', en: 'Filter by status', fr: 'Filtrer par état', 'zh-CN': '按状态筛选', ru: 'Фильтр по статусу' },
  removeFilter: { de: 'Filter entfernen', en: 'Remove filter', fr: 'Retirer le filtre', 'zh-CN': '移除筛选条件', ru: 'Убрать фильтр' },
  days: { de: 'Tage', en: 'days', fr: 'jours', 'zh-CN': '天', ru: 'дней' },
  reset: { de: 'Filter zurücksetzen', en: 'Reset filters', fr: 'Réinitialiser les filtres', 'zh-CN': '重置筛选条件', ru: 'Сбросить фильтры' },
  entry: { de: 'Eintrag', en: 'entry', fr: 'entrée', 'zh-CN': '条记录', ru: 'запись' },
  entries: { de: 'Einträge', en: 'entries', fr: 'entrées', 'zh-CN': '条记录', ru: 'записей' },
  duration: { de: 'Laufzeit', en: 'Duration', fr: 'Durée', 'zh-CN': '运行时长', ru: 'Длительность' },
  noneFound: { de: 'Keine Treffer', en: 'No results', fr: 'Aucun résultat', 'zh-CN': '没有匹配项', ru: 'Ничего не найдено' },
  noActivity: { de: 'Noch keine Aktivität', en: 'No activity yet', fr: 'Aucune activité pour le moment', 'zh-CN': '暂无活动', ru: 'Активности пока нет' },
  filterHint: {
    de: 'Ändere den Filter oder suche nach einem anderen Titel, einer Karten-ID oder einem Agenten.',
    en: 'Change the filter or search for another title, card ID or agent.',
    fr: 'Modifiez le filtre ou cherchez un autre titre, identifiant de carte ou agent.',
    'zh-CN': '请更改筛选条件，或搜索其他标题、卡片 ID 或智能体。',
    ru: 'Измените фильтр или поищите другое название, ID карточки или агента.',
  },
  startHint: {
    de: 'Sobald du einen Agenten startest oder einen Workflow anlegst, erscheint der Verlauf hier.',
    en: 'History appears here when you start an agent or create a workflow.',
    fr: 'L’historique apparaît ici dès que vous lancez un agent ou créez un flux de travail.',
    'zh-CN': '启动智能体或创建工作流后，历史记录会显示在此处。',
    ru: 'История появится после запуска агента или создания процесса.',
  },
  showMore: { de: 'Weitere Einträge anzeigen (', en: 'Show more entries (', fr: 'Afficher plus d’entrées (', 'zh-CN': '显示更多记录 (', ru: 'Показать ещё (' },
  coverage: {
    de: 'Die Ansicht enthält die letzten 200 Sitzungen und offene Unterbrechungen. Ältere Läufe können fehlen.',
    en: 'This view includes the last 200 sessions and unresolved interruptions. Older runs may be missing.',
    fr: 'Cette vue présente les 200 dernières sessions et les interruptions non résolues. Des exécutions plus anciennes peuvent manquer.',
    'zh-CN': '此处显示最近 200 个会话和未处理的中断，较早的运行可能未列出。',
    ru: 'Показаны последние 200 сеансов и неразобранные прерывания. Более ранние запуски могут отсутствовать.',
  },
  agentRun: { de: 'Agentenlauf', en: 'Agent run', fr: 'Exécution de l’agent', 'zh-CN': '智能体运行', ru: 'Запуск агента' },
  agentHistory: { de: 'Agentenverlauf', en: 'Agent history', fr: 'Historique de l’agent', 'zh-CN': '智能体历史记录', ru: 'История агента' },
  closeHistory: { de: 'Verlauf schließen', en: 'Close history', fr: 'Fermer l’historique', 'zh-CN': '关闭历史记录', ru: 'Закрыть историю' },
  startTime: { de: 'Beginn:', en: 'Start:', fr: 'Début :', 'zh-CN': '开始：', ru: 'Начало:' },
  endTime: { de: 'Ende:', en: 'End:', fr: 'Fin :', 'zh-CN': '结束：', ru: 'Конец:' },
  elapsed: { de: 'Dauer:', en: 'Duration:', fr: 'Durée :', 'zh-CN': '时长：', ru: 'Длительность:' },
  status: { de: 'Status:', en: 'Status:', fr: 'État :', 'zh-CN': '状态：', ru: 'Статус:' },
  exitCode: { de: 'Exit-Code:', en: 'Exit code:', fr: 'Code de sortie :', 'zh-CN': '退出码：', ru: 'Код выхода:' },
  outputView: { de: 'Ausgabeansicht', en: 'Output view', fr: 'Affichage de la sortie', 'zh-CN': '输出视图', ru: 'Режим вывода' },
  agentUpdate: { de: 'Letzte Agentenmeldung', en: 'Latest agent update', fr: 'Dernier message de l’agent', 'zh-CN': '最新智能体消息', ru: 'Последнее сообщение агента' },
  changeFailed: { de: 'Dateiänderung fehlgeschlagen', en: 'File change failed', fr: 'Échec de la modification du fichier', 'zh-CN': '文件修改失败', ru: 'Не удалось изменить файл' },
  overview: { de: 'Überblick', en: 'Overview', fr: 'Aperçu', 'zh-CN': '概览', ru: 'Обзор' },
  currentTask: { de: 'Aufgabe auf der Karte', en: 'Task on the card', fr: 'Tâche sur la carte', 'zh-CN': '卡片上的任务', ru: 'Задача на карточке' },
  handoffOpen: { de: 'Offen laut Übergabe', en: 'Still open in the handoff', fr: 'À vérifier selon la transmission', 'zh-CN': '交接中尚未解决的问题', ru: 'Осталось по отчёту о передаче' },
  fileCheck: { de: 'Dateivergleich', en: 'File comparison', fr: 'Comparaison des fichiers', 'zh-CN': '文件比较', ru: 'Сравнение файлов' },
  unclearStart: {
    de: 'Der Ausgangsstand der Arbeitskopie ist unklar.',
    en: 'The initial state of the working copy is unclear.',
    fr: 'L’état initial de la copie de travail est incertain.',
    'zh-CN': '无法确认工作副本的初始状态。',
    ru: 'Исходное состояние рабочей копии неизвестно.',
  },
  missingComparison: {
    de: 'Für diesen Lauf fehlt der abschließende Dateivergleich.',
    en: 'The final file comparison is missing for this run.',
    fr: 'La comparaison finale des fichiers manque pour cette exécution.',
    'zh-CN': '本次运行缺少最终的文件比较结果。',
    ru: 'У этого запуска нет итогового сравнения файлов.',
  },
  checkWholeCard: {
    de: 'Prüfe unter „Änderungen“ die gesamte Karte.',
    en: 'Review the whole card under “Changes”.',
    fr: 'Vérifiez toute la carte dans « Modifications ».',
    'zh-CN': '请在“更改”中检查整张卡片。',
    ru: 'Проверьте всю карточку в разделе «Изменения».',
  },
  recentSteps: { de: 'Letzte Schritte', en: 'Recent steps', fr: 'Dernières étapes', 'zh-CN': '最近的步骤', ru: 'Последние шаги' },
  commandFailed: { de: 'Befehl fehlgeschlagen', en: 'Command failed', fr: 'Échec de la commande', 'zh-CN': '命令失败', ru: 'Ошибка команды' },
  noSteps: {
    de: 'Noch keine Schritte gemeldet. Die Ansicht aktualisiert sich automatisch.',
    en: 'No steps reported yet. This view updates automatically.',
    fr: 'Aucune étape signalée pour le moment. Cette vue se met à jour automatiquement.',
    'zh-CN': '尚未收到步骤信息。此视图会自动更新。',
    ru: 'Сведений о шагах пока нет. Данные обновляются автоматически.',
  },
  noReport: {
    de: 'Kein Bericht für diesen Lauf gespeichert. Unter „Lesbare Ausgabe“ findest du das Protokoll.',
    en: 'No report was saved for this run. See Readable output for the log.',
    fr: 'Aucun rapport enregistré pour cette exécution. Le journal est disponible sous « Sortie lisible ».',
    'zh-CN': '此次运行没有保存报告。可在“可读输出”中查看日志。',
    ru: 'Для этого запуска нет сохранённого отчёта. Журнал доступен в разделе «Читаемый вывод».',
  },
  readable: { de: 'Lesbare Ausgabe', en: 'Readable output', fr: 'Sortie lisible', 'zh-CN': '可读输出', ru: 'Читаемый вывод' },
  raw: { de: 'Codex-Rohereignisse', en: 'Raw Codex events', fr: 'Événements Codex bruts', 'zh-CN': 'Codex 原始事件', ru: 'Исходные события Codex' },
  rawHint: {
    de: 'Lokales Codex-JSONL-Protokoll. Kann Prompts und Werkzeugdaten enthalten; Export nur über die Schaltfläche unten.',
    en: 'Local Codex JSONL log. May contain prompts and tool data. Export only with the button below.',
    fr: 'Journal JSONL local de Codex. Il peut contenir des instructions et des données d’outils. Export uniquement avec le bouton ci-dessous.',
    'zh-CN': '本地 Codex JSONL 日志可能包含提示词和工具数据。仅通过下方按钮导出。',
    ru: 'Локальный журнал Codex JSONL может содержать запросы и данные инструментов. Для экспорта используйте кнопку ниже.',
  },
  truncated: {
    de: 'ältere Zeichen wurden wegen der Speichergrenze entfernt.',
    en: 'older characters removed due to the storage limit.',
    fr: 'caractères anciens supprimés en raison de la limite de stockage.',
    'zh-CN': '个较早的字符因存储限制被移除。',
    ru: 'старых символов удалено из-за ограничения хранилища.',
  },
  rawLoading: { de: 'Rohprotokoll wird geladen…', en: 'Loading raw log…', fr: 'Chargement du journal brut…', 'zh-CN': '正在加载原始日志…', ru: 'Загрузка исходного журнала…' },
  noRaw: {
    de: 'Für diesen Lauf ist kein Codex-JSONL gespeichert.',
    en: 'No Codex JSONL saved for this run.',
    fr: 'Aucun journal Codex JSONL enregistré pour cette exécution.',
    'zh-CN': '本次运行没有保存 Codex JSONL 日志。',
    ru: 'Для этого запуска нет сохранённого журнала Codex JSONL.',
  },
  terminalHint: {
    de: 'Interaktiver Terminalstand. Der Export enthält den aufgezeichneten Ausschnitt. Frühere Anzeigen können überschrieben sein.',
    en: 'Interactive terminal snapshot. The export contains the recorded excerpt. Earlier screens may have been overwritten.',
    fr: 'Capture du terminal interactif. L’export contient l’extrait enregistré. Les écrans précédents ont pu être remplacés.',
    'zh-CN': '交互式终端快照。导出包含已记录的片段，较早的画面可能已被覆盖。',
    ru: 'Снимок интерактивного терминала. В экспорт попадёт записанный фрагмент. Прежние экраны могли быть перезаписаны.',
  },
  terminalLoading: { de: 'Terminal wird geladen…', en: 'Loading terminal…', fr: 'Chargement du terminal…', 'zh-CN': '正在加载终端…', ru: 'Загрузка терминала…' },
  noOutput: { de: 'Noch keine Ausgabe gespeichert.', en: 'No saved output yet.', fr: 'Aucune sortie enregistrée.', 'zh-CN': '暂无已保存的输出。', ru: 'Сохранённого вывода пока нет.' },
  historyLoading: { de: 'Verlauf wird geladen…', en: 'Loading history…', fr: 'Chargement de l’historique…', 'zh-CN': '正在加载历史记录…', ru: 'Загрузка истории…' },
  notFound: { de: 'Verlauf nicht gefunden.', en: 'History not found.', fr: 'Historique introuvable.', 'zh-CN': '找不到历史记录。', ru: 'История не найдена.' },
  saveExcerpt: { de: 'Ausschnitt als Text speichern', en: 'Save excerpt as text', fr: 'Enregistrer l’extrait en texte', 'zh-CN': '将片段保存为文本', ru: 'Сохранить фрагмент как текст' },
  saveText: { de: 'Als Text speichern', en: 'Save as text', fr: 'Enregistrer en texte', 'zh-CN': '保存为文本', ru: 'Сохранить как текст' },
  refresh: { de: 'Aktualisieren', en: 'Refresh', fr: 'Actualiser', 'zh-CN': '刷新', ru: 'Обновить' },
  export: { de: 'Rohprotokoll exportieren', en: 'Export raw log', fr: 'Exporter le journal brut', 'zh-CN': '导出原始日志', ru: 'Экспорт исходного журнала' },
  saving: { de: 'Speichert…', en: 'Saving…', fr: 'Enregistrement…', 'zh-CN': '正在保存…', ru: 'Сохранение…' },
  saveMemory: { de: 'In Memory speichern', en: 'Save to Memory', fr: 'Enregistrer dans Mémoire', 'zh-CN': '保存到记忆', ru: 'Сохранить в память' },
  close: { de: 'Schließen', en: 'Close', fr: 'Fermer', 'zh-CN': '关闭', ru: 'Закрыть' },
  run: { de: 'Lauf', en: 'run', fr: 'exécution', 'zh-CN': '次运行', ru: 'запуск' },
  runs: { de: 'Läufe', en: 'runs', fr: 'exécutions', 'zh-CN': '次运行', ru: 'запусков' },
  agent: { de: 'Agent', en: 'agent', fr: 'agent', 'zh-CN': '个智能体', ru: 'агент' },
  person: { de: 'Person', en: 'person', fr: 'personne', 'zh-CN': '名成员', ru: 'участник' },
  people: { de: 'Personen', en: 'people', fr: 'personnes', 'zh-CN': '名成员', ru: 'участники' },
  agents: { de: 'Agenten', en: 'Agents', fr: 'Agents', 'zh-CN': '智能体', ru: 'Агенты' },
  direct: { de: 'Direkt', en: 'Direct', fr: 'Direct', 'zh-CN': '直接启动', ru: 'Напрямую' },
  workflow: { de: 'Workflow', en: 'Workflow', fr: 'Flux de travail', 'zh-CN': '工作流', ru: 'Процесс' },
  queue: { de: 'Warteschlange', en: 'Queue', fr: 'File d’attente', 'zh-CN': '队列', ru: 'Очередь' },
  unknownOrigin: { de: 'Startweg ungeklärt', en: 'Unknown launch method', fr: 'Mode de lancement inconnu', 'zh-CN': '启动方式未知', ru: 'Способ запуска неизвестен' },
  failed: { de: 'Fehlgeschlagen', en: 'Failed', fr: 'Échec', 'zh-CN': '失败', ru: 'Ошибка' },
  successful: { de: 'Erfolgreich beendet', en: 'Completed successfully', fr: 'Terminé avec succès', 'zh-CN': '已成功完成', ru: 'Успешно завершено' },
  unknownOutcome: { de: 'Ergebnis ungeklärt', en: 'Unknown outcome', fr: 'Résultat inconnu', 'zh-CN': '结果未知', ru: 'Результат неизвестен' },
  recentAgents: { de: 'Letzte Agentenläufe', en: 'Recent agent runs', fr: 'Dernières exécutions des agents', 'zh-CN': '最近的智能体运行', ru: 'Последние запуски агентов' },
  recent: { de: 'Letzte Läufe', en: 'Recent runs', fr: 'Dernières exécutions', 'zh-CN': '最近运行', ru: 'Последние запуски' },
  sessions: { de: 'gespeicherte Sitzungen', en: 'saved sessions', fr: 'sessions enregistrées', 'zh-CN': '已保存的会话', ru: 'сохранённые сеансы' },
  source: { de: 'Quelle', en: 'source', fr: 'source', 'zh-CN': '个来源', ru: 'источник' },
  sources: { de: 'Quellen', en: 'sources', fr: 'sources', 'zh-CN': '个来源', ru: 'источников' },
  noCard: { de: 'Karte nicht mehr verfügbar', en: 'Card no longer available', fr: 'Carte indisponible', 'zh-CN': '卡片已不可用', ru: 'Карточка недоступна' },
  noRuns: {
    de: 'Keine gespeicherten Läufe in diesem Zeitraum.',
    en: 'No saved runs in this period.',
    fr: 'Aucune exécution enregistrée sur cette période.',
    'zh-CN': '此时段没有已保存的运行。',
    ru: 'За этот период нет сохранённых запусков.',
  },
  recorded: { de: 'gespeicherte Zuordnung', en: 'recorded attribution', fr: 'origine enregistrée', 'zh-CN': '已记录的归属', ru: 'сохранённые данные' },
  projectQueue: { de: 'Projektwarteschlange', en: 'Project queue', fr: 'File d’attente du projet', 'zh-CN': '项目队列', ru: 'Очередь проекта' },
  withoutWorkflow: { de: 'Ohne Workflow', en: 'Without a workflow', fr: 'Sans flux de travail', 'zh-CN': '无工作流', ru: 'Без процесса' },
  historical: { de: 'Historisch ungeklärt', en: 'Unknown historical origin', fr: 'Mode de lancement inconnu', 'zh-CN': '历史启动方式未知', ru: 'Источник не установлен' },
  reported: { de: 'Gemeldeter Tokenverbrauch', en: 'Reported token usage', fr: 'Consommation de jetons déclarée', 'zh-CN': '报告的令牌用量', ru: 'Заявленный расход токенов' },
  tokenHint: {
    de: 'Codex CLI meldet den Verbrauch beim Abschluss eines Einzellaufs. Die Eingabe enthält den Cache-Anteil.',
    en: 'Codex CLI reports usage when each run ends. Input includes cached tokens.',
    fr: 'La CLI Codex indique la consommation à la fin de chaque exécution. L’entrée inclut la part en cache.',
    'zh-CN': 'Codex CLI 在单次运行结束时报告用量。输入包含缓存令牌。',
    ru: 'Codex CLI сообщает расход по завершении запуска. Входные токены включают кешированные.',
  },
  usagePanel: { de: 'Projektnutzung', en: 'Project usage', fr: 'Utilisation du projet', 'zh-CN': '项目用量', ru: 'Использование проекта' },
  summary: {
    de: 'Gespeicherte lokale Agentenläufe dieses Projekts',
    en: 'Saved local agent runs for this project',
    fr: 'Exécutions locales enregistrées pour ce projet',
    'zh-CN': '此项目已保存的本地智能体运行',
    ru: 'Сохранённые локальные запуски агентов проекта',
  },
  period: { de: 'Zeitraum', en: 'Period', fr: 'Période', 'zh-CN': '时段', ru: 'Период' },
  week: { de: '7 Tage', en: '7 days', fr: '7 jours', 'zh-CN': '7 天', ru: '7 дней' },
  month: { de: '30 Tage', en: '30 days', fr: '30 jours', 'zh-CN': '30 天', ru: '30 дней' },
  usageError: {
    de: 'Nutzungsdaten konnten nicht geladen werden.',
    en: 'Unable to load usage data.',
    fr: 'Impossible de charger les données d’utilisation.',
    'zh-CN': '无法加载用量数据。',
    ru: 'Не удалось загрузить данные.',
  },
  retry: { de: 'Erneut laden', en: 'Reload', fr: 'Recharger', 'zh-CN': '重新加载', ru: 'Обновить' },
  loadingUsage: { de: 'Nutzungsdaten werden geladen…', en: 'Loading usage data…', fr: 'Chargement des données d’utilisation…', 'zh-CN': '正在加载用量数据…', ru: 'Загрузка данных…' },
  limit: {
    de: 'Mehr als 10.000 Läufe im Zeitraum: Die folgenden Zahlen zeigen nur die neuesten 10.000.',
    en: 'More than 10,000 runs in this period. Only the latest 10,000 are included.',
    fr: 'Plus de 10 000 exécutions sur cette période. Seules les 10 000 dernières sont incluses.',
    'zh-CN': '此时段超过 10,000 次运行。以下数据仅包含最近 10,000 次。',
    ru: 'Более 10 000 запусков за период. Учтены только последние 10 000.',
  },
  numbers: { de: 'Nutzungszahlen', en: 'Usage figures', fr: 'Chiffres d’utilisation', 'zh-CN': '用量统计', ru: 'Показатели' },
  subset: { de: '(Teilmenge)', en: '(subset)', fr: '(partiel)', 'zh-CN': '（部分）', ru: '(частично)' },
  activeRuns: { de: 'aktive Läufe', en: 'active runs', fr: 'exécutions en cours', 'zh-CN': '运行中', ru: 'активные запуски' },
  outcomes: { de: 'Weitere Ergebnisse', en: 'Other outcomes', fr: 'Autres résultats', 'zh-CN': '其他结果', ru: 'Другие результаты' },
  completed: { de: 'erfolgreich beendet', en: 'completed successfully', fr: 'réussis', 'zh-CN': '成功完成', ru: 'успешно завершено' },
  unknown: { de: 'ungeklärt', en: 'unknown', fr: 'inconnus', 'zh-CN': '未知', ru: 'неизвестно' },
  history: { de: 'Verlauf', en: 'History', fr: 'Historique', 'zh-CN': '历史记录', ru: 'История' },
  byAgent: { de: 'Nutzung nach Agent', en: 'Usage by agent', fr: 'Utilisation par agent', 'zh-CN': '按智能体统计用量', ru: 'Использование по агентам' },
  noAgents: {
    de: 'In diesem Zeitraum wurde kein Agentenlauf gestartet.',
    en: 'No agent runs started in this period.',
    fr: 'Aucun agent lancé sur cette période.',
    'zh-CN': '此时段未启动智能体。',
    ru: 'За этот период нет запусков агентов.',
  },
  tasks: { de: 'Aufgaben', en: 'Tasks', fr: 'Tâches', 'zh-CN': '任务', ru: 'Задачи' },
  noTask: { de: 'Aufgabe nicht mehr verfügbar', en: 'Task no longer available', fr: 'Tâche indisponible', 'zh-CN': '任务已不可用', ru: 'Задача недоступна' },
  noTasks: {
    de: 'In diesem Zeitraum gibt es keine gespeicherten Aufgabenläufe.',
    en: 'No saved task runs in this period.',
    fr: 'Aucune exécution de tâche enregistrée sur cette période.',
    'zh-CN': '此时段没有已保存的任务运行。',
    ru: 'За этот период нет сохранённых запусков задач.',
  },
  show: { de: 'Weitere', en: 'Show', fr: 'Afficher', 'zh-CN': '显示', ru: 'Показать ещё' },
  provenance: {
    de: 'Quelle: lokale Sitzungseinträge und gespeicherte Startzuordnung. Laufzeiten sind summiert; parallele Läufe überschneiden sich. Vor dieser Zuordnung gespeicherte Sitzungen ohne eindeutigen Workflow-Beleg erscheinen als „Startweg ungeklärt“.',
    en: 'Based on local sessions and recorded launch methods. Durations are added together, including overlapping runs. Older sessions without clear workflow evidence appear under “Unknown launch method”.',
    fr: 'Données des sessions locales et des modes de lancement enregistrés. Les durées sont cumulées, même pour les exécutions simultanées. Les anciennes sessions sans preuve de flux figurent sous « Origine historique inconnue ».',
    'zh-CN': '数据来自本地会话和已记录的启动方式。时长按运行累加，包括并行运行的重叠时间。未记录启动方式且缺少明确工作流依据的旧会话列为“启动方式未知”。',
    ru: 'Источник данных — локальные сеансы и записанные способы запуска. Длительности суммируются, включая время параллельных запусков. Старые сеансы без подтверждённой связи с процессом отмечены как «Способ запуска неизвестен».',
  },
  terminal: { de: 'Aufgezeichneter Agententerminalstand', en: 'Recorded agent terminal', fr: 'Terminal de l’agent enregistré', 'zh-CN': '已记录的智能体终端', ru: 'Запись терминала агента' },
  now: { de: 'jetzt', en: 'now', fr: 'maintenant', 'zh-CN': '现在', ru: 'сейчас' },
  today: { de: 'Heute', en: 'Today', fr: 'Aujourd’hui', 'zh-CN': '今天', ru: 'Сегодня' },
  yesterday: { de: 'Gestern', en: 'Yesterday', fr: 'Hier', 'zh-CN': '昨天', ru: 'Вчера' },
  live: { de: 'Läuft jetzt', en: 'Running now', fr: 'En cours', 'zh-CN': '正在运行', ru: 'Сейчас в работе' },
  withoutRun: {
    de: 'Karten ohne Lauf im geladenen Verlauf',
    en: 'Cards with no run in the loaded history',
    fr: 'Cartes sans exécution dans l’historique chargé',
    'zh-CN': '已加载记录中没有运行的卡片',
    ru: 'Карточки без запуска в загруженной истории',
  },
  interrupted: { de: 'Unterbrochen', en: 'Interrupted', fr: 'Interrompu', 'zh-CN': '已中断', ru: 'Прервано' },
  draft: { de: 'Entwurf', en: 'Draft', fr: 'Brouillon', 'zh-CN': '草稿', ru: 'Черновик' },
  done: { de: 'Fertig', en: 'Done', fr: 'Terminé', 'zh-CN': '已完成', ru: 'Готово' },
  startFailed: { de: 'Start fehlgeschlagen', en: 'Start failed', fr: 'Échec du lancement', 'zh-CN': '启动失败', ru: 'Ошибка запуска' },
  checkStart: { de: 'Startbedingungen prüfen', en: 'Check start requirements', fr: 'Vérifier les conditions de démarrage', 'zh-CN': '检查启动条件', ru: 'Проверить условия запуска' },
  adoptedEnd: { de: 'Mit dem Übernehmen beendet', en: 'Ended with the adoption', fr: 'Terminé avec l’intégration', 'zh-CN': '随集成一起结束', ru: 'Завершён вместе с переносом' },
  notStarted: { de: 'Noch nicht gestartet', en: 'Not started yet', fr: 'Pas encore lancé', 'zh-CN': '尚未启动', ru: 'Ещё не запущено' },
  design: { de: 'Designfreigabe nötig', en: 'Design approval needed', fr: 'Approbation du design requise', 'zh-CN': '需要设计审批', ru: 'Нужно согласовать дизайн' },
  wireframe: { de: 'Wireframe prüfen', en: 'Review wireframe', fr: 'Vérifier la maquette', 'zh-CN': '检查线框图', ru: 'Проверить макет' },
  haltpoint: { de: 'Haltepunkt erreicht', en: 'Checkpoint reached', fr: 'Point d’arrêt atteint', 'zh-CN': '已到达暂停点', ru: 'Достигнута точка остановки' },
  waiting: { de: 'Wartet auf Fortsetzung', en: 'Waiting to resume', fr: 'En attente de reprise', 'zh-CN': '等待继续', ru: 'Ожидание продолжения' },
  usageLimit: { de: usageLimitCopy('de').reached, en: usageLimitCopy('en').reached, fr: usageLimitCopy('fr').reached, 'zh-CN': usageLimitCopy('zh-CN').reached, ru: usageLimitCopy('ru').reached },
  held: { de: 'Wartet', en: 'Waiting', fr: 'En attente', 'zh-CN': '等待中', ru: 'Ожидает' },
  slotWait: { de: 'Wartet auf Platz', en: 'Waiting for a slot', fr: 'Attend une place', 'zh-CN': '等待位置', ru: 'Ждёт места' },
  slotDevice: { de: 'Wartet auf einen freien Platz auf diesem Gerät', en: 'Waiting for a free slot on this device', fr: 'Attend une place libre sur cet appareil', 'zh-CN': '等待此设备上的空闲位置', ru: 'Ждёт свободного места на этом устройстве' },
  slotProject: { de: 'Alle Plätze dieses Projekts sind belegt', en: 'All slots of this project are in use', fr: 'Toutes les places de ce projet sont occupées', 'zh-CN': '该项目的位置已全部占用', ru: 'Все места этого проекта заняты' },
  slotReview: { de: 'Wartet auf die Prüfung der Vorgängerkarte', en: 'Waiting for the check of the prerequisite card', fr: 'Attend la vérification de la carte prérequise', 'zh-CN': '等待前置卡片的检查', ru: 'Ждёт проверки предшествующей карточки' },
  slotStudio: { de: 'Wartet auf Roblox Studio', en: 'Waiting for Roblox Studio', fr: 'Attend Roblox Studio', 'zh-CN': '等待 Roblox Studio', ru: 'Ждёт Roblox Studio' },
  userPause: { de: 'Vom Nutzer pausiert', en: 'Paused by user', fr: 'Mis en pause par l’utilisateur', 'zh-CN': '用户已暂停', ru: 'Приостановлено пользователем' },
  review: { de: 'Prüfung nötig', en: 'Review required', fr: 'Vérification requise', 'zh-CN': '需要检查', ru: 'Нужна проверка' },
  reviewRun: { de: 'Agentenlauf prüfen', en: 'Review agent run', fr: 'Vérifier l’exécution de l’agent', 'zh-CN': '检查智能体运行', ru: 'Проверить запуск агента' },
  refused: { de: 'Nicht freigegeben', en: 'Not released', fr: 'Non validé', 'zh-CN': '未通过审查', ru: 'Не одобрено' },
  refusedRead: { de: 'Antwort der Prüfung lesen', en: 'Read the answer of the review', fr: 'Lire la réponse de la revue', 'zh-CN': '查看审查答复', ru: 'Прочитать ответ проверки' },
  confirm: { de: 'Bestätigung nötig', en: 'Confirmation required', fr: 'Confirmation requise', 'zh-CN': '需要确认', ru: 'Нужно подтверждение' },
  manual: { de: 'Manuellen Schritt abschließen', en: 'Complete manual step', fr: 'Terminer l’étape manuelle', 'zh-CN': '完成手动步骤', ru: 'Завершить ручной шаг' },
  approval: { de: 'Freigabe nötig', en: 'Approval required', fr: 'Approbation requise', 'zh-CN': '需要审批', ru: 'Нужно утверждение' },
  nextStep: { de: 'Nächsten Schritt freigeben', en: 'Approve next step', fr: 'Approuver l’étape suivante', 'zh-CN': '批准下一步', ru: 'Утвердить следующий шаг' },
  pauseReason: { de: 'Pausengrund nicht erfasst', en: 'Pause reason not recorded', fr: 'Motif de pause non enregistré', 'zh-CN': '未记录暂停原因', ru: 'Причина паузы не указана' },
  lastRun: {
    de: 'Letzter Agentenlauf dieser Karte',
    en: 'Latest agent run for this card',
    fr: 'Dernière exécution de cette carte',
    'zh-CN': '此卡片上次智能体运行',
    ru: 'Последний запуск по этой карточке',
  },
  card: { de: 'Karte', en: 'Card', fr: 'Carte', 'zh-CN': '卡片', ru: 'Карточка' },
  cards: { de: 'Karten', en: 'Cards', fr: 'Cartes', 'zh-CN': '卡片', ru: 'Карточки' },
  archived: { de: 'Archiviert', en: 'Archived', fr: 'Archivée', 'zh-CN': '已归档', ru: 'В архиве' },
  noneVisible: { de: 'Ohne sichtbaren Lauf', en: 'No visible run', fr: 'Sans exécution visible', 'zh-CN': '没有可见运行', ru: 'Нет видимых запусков' },
  step: { de: 'Schritt', en: 'Step', fr: 'Étape', 'zh-CN': '步骤', ru: 'Шаг' },
  of: { de: 'von', en: 'of', fr: 'sur', 'zh-CN': '/', ru: 'из' },
  stepsDone: { de: 'Schritte abgeschlossen', en: 'steps completed', fr: 'étapes terminées', 'zh-CN': '步已完成', ru: 'шагов завершено' },
  stepDone: { de: 'Schritt abgeschlossen', en: 'step completed', fr: 'étape terminée', 'zh-CN': '步已完成', ru: 'шаг завершён' },
  missingTime: { de: 'ohne Zeitbeleg', en: 'without a duration', fr: 'sans durée', 'zh-CN': '未记录时长', ru: 'без данных о времени' },
  errorCount: { de: 'fehlgeschlagen', en: 'failed', fr: 'en échec', 'zh-CN': '失败', ru: 'с ошибкой' },
  active: { de: 'aktiv', en: 'active', fr: 'en cours', 'zh-CN': '运行中', ru: 'активно' },
  excerpt: { de: 'Zeichen im Auszug', en: 'characters in excerpt', fr: 'caractères dans l’extrait', 'zh-CN': '个摘录字符', ru: 'символов во фрагменте' },
  memory: { de: 'Memory', en: 'Memory', fr: 'Mémoire', 'zh-CN': '记忆', ru: 'Память' },
  openTask: { de: 'Aufgabe öffnen', en: 'Open task', fr: 'Ouvrir la tâche', 'zh-CN': '打开任务', ru: 'Открыть задачу' },
  tokensUnknown: { de: 'Tokenverbrauch unbekannt', en: 'Token usage unknown', fr: 'Consommation de jetons inconnue', 'zh-CN': '令牌用量未知', ru: 'Расход токенов неизвестен' },
  tokens: { de: 'Token', en: 'tokens', fr: 'jetons', 'zh-CN': '个令牌', ru: 'токенов' },
  input: { de: 'Eingabe', en: 'input', fr: 'en entrée', 'zh-CN': '输入', ru: 'вход' },
  output: { de: 'Ausgabe', en: 'output', fr: 'en sortie', 'zh-CN': '输出', ru: 'выход' },
  cacheUnknown: { de: 'Cache unbekannt', en: 'Cache unknown', fr: 'Cache inconnu', 'zh-CN': '缓存未知', ru: 'Кеш неизвестен' },
  cache: { de: 'aus Cache', en: 'cached', fr: 'en cache', 'zh-CN': '来自缓存', ru: 'из кеша' },
  uncached: { de: 'ohne Cache', en: 'uncached', fr: 'hors cache', 'zh-CN': '未缓存', ru: 'без кеша' },
  cacheKnown: { de: 'Cache bekannt', en: 'Cache reported', fr: 'Cache mesuré', 'zh-CN': '已报告缓存', ru: 'Известны данные кеша' },
  measured: { de: 'Messungen', en: 'measurements', fr: 'mesures', 'zh-CN': '次测量', ru: 'измерений' },
} satisfies Record<string, Record<LanguagePreference, string>>;

type Labels = { [K in keyof typeof labels]: string };
function localize(language: LanguagePreference): Labels {
  return Object.fromEntries(Object.entries(labels).map(([key, text]) => [key, text[language]])) as Labels;
}

export const activityText: Record<LanguagePreference, Labels> = {
  de: localize('de'), en: localize('en'), fr: localize('fr'), 'zh-CN': localize('zh-CN'), ru: localize('ru'),
};

function formatters(language: LanguagePreference) {
  const locale = languageLocale(language);
  return {
    fullTime: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    shortTime: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    eventTime: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    shortDay: new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }),
    day: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    numbers: new Intl.NumberFormat(locale),
  };
}
export const activityFormats = {
  de: formatters('de'), en: formatters('en'), fr: formatters('fr'), 'zh-CN': formatters('zh-CN'), ru: formatters('ru'),
};

// Only fixed UI labels emitted by activity-data belong here. Never use this map on project text or session output.
const activityLabels = [
  'running', 'waitsForYou', 'interrupted', 'failed', 'stopped', 'finished', 'done', 'startFailed', 'draft', 'design', 'haltpoint',
  'paused', 'review', 'confirm', 'approval', 'noneVisible', 'checkStart', 'notStarted', 'wireframe', 'waiting',
  'userPause', 'reviewRun', 'manual', 'nextStep', 'pauseReason', 'lastRun', 'agentRun', 'card', 'archived',
  'live', 'withoutRun', 'unknownTime', 'today', 'yesterday', 'slotWait', 'slotDevice', 'slotProject', 'slotReview', 'slotStudio',
  'held', 'usageLimit', 'adoptedEnd', 'stepReviewFiles', 'stepReviewOpen', 'refused', 'refusedRead',
] as const;
const generatedLabels = new Map(activityLabels.map(key => [labels[key].de, key]));

export function activityLabel(language: LanguagePreference, generated: string): string {
  const key = generatedLabels.get(generated);
  return key ? activityText[language][key] : generated;
}

export function groupTitle(language: LanguagePreference, generated: string, first: ActivityItem): string {
  if (language === 'de' || generatedLabels.has(generated)) return activityLabel(language, generated);
  return activityFormats[language].day.format(new Date(first.timestamp));
}

export function countLabel(language: LanguagePreference, count: number, noun: 'entry' | 'card' | 'run' | 'agent' | 'person' | 'source') {
  const t = activityText[language];
  if (language === 'ru') {
    const forms = {
      entry: ['запись', 'записи', 'записей'], card: ['карточка', 'карточки', 'карточек'],
      run: ['запуск', 'запуска', 'запусков'], agent: ['агент', 'агента', 'агентов'],
      person: ['участник', 'участника', 'участников'], source: ['источник', 'источника', 'источников'],
    } as const;
    const [one, few, many] = forms[noun];
    return russianCountForm(count, one, few, many);
  }
  if (language === 'zh-CN' && noun === 'card') return '张卡片';
  const many = { entry: t.entries, card: t.cards, run: t.runs, agent: t.agents, person: t.people, source: t.sources };
  const label = count === 1 || (count === 0 && language === 'fr') ? t[noun] : many[noun];
  return language === 'en' || language === 'fr' ? label.toLocaleLowerCase(language) : label;
}

export function displayActivity(item: ActivityItem, language: LanguagePreference): ActivityItem {
  if (language === 'de') return item;
  const t = activityText[language];
  let subtitle = item.kind === 'card' ? t.card : t.agentRun;
  let detail = activityLabel(language, item.detail);
  if (item.kind === 'workflow') {
    const count = /^Workflow · (\d+) /.exec(item.subtitle)?.[1];
    subtitle = count ? `${t.workflow} · ${count} ${countLabel(language, Number(count), 'card')}` : t.workflow;
    const current = /^Schritt (\d+) von (\d+)$/.exec(item.detail);
    const completed = /^(\d+) Schritte? abgeschlossen$/.exec(item.detail);
    if (current) detail = `${t.step} ${current[1]} ${t.of} ${current[2]}`;
    else if (completed) detail = `${completed[1]} ${completed[1] === '1' ? t.stepDone : t.stepsDone}`;
  } else if (item.sessionId) {
    subtitle += ' · ' + (item.agentCaption?.text ?? t.removedAgent);
  }
  return { ...item, title: item.missingTarget ? t.removedCard : item.title, subtitle, detail, statusLabel: activityLabel(language, item.statusLabel) };
}

export function displayDuration(formatted: string, language: LanguagePreference): string {
  if (formatted === labels.notRecorded.de) return activityText[language].notRecorded;
  if (language === 'ru') return formatted.replace(' h', ' ч').replace(' min', ' мин').replace(' s', ' с');
  if (language === 'zh-CN') return formatted.replace(' h', ' 小时').replace(' min', ' 分').replace(' s', ' 秒');
  return formatted;
}

export function displayTokens(tokens: TokenTotals | undefined, runs: number, language: LanguagePreference): string {
  if (language === 'de') return tokenDetails(tokens, runs);
  const t = activityText[language];
  if (!tokens) return t.tokensUnknown;
  const { inputTokens, outputTokens, measuredRuns, cacheReportedRuns, cachedInputTokens, uncachedInputTokens } = tokens;
  const format = activityFormats[language].numbers.format;
  const coverage = measuredRuns === runs ? '' : ` (${measuredRuns} ${t.of} ${runs} ${countLabel(language, runs, 'run')})`;
  const split = !cacheReportedRuns ? t.cacheUnknown
    : `${format(cachedInputTokens)} ${t.cache} · ${format(uncachedInputTokens)} ${t.uncached}`;
  const cache = cacheReportedRuns && cacheReportedRuns < measuredRuns
    ? `${t.cacheKnown}: ${cacheReportedRuns} ${t.of} ${measuredRuns} ${t.measured} · ${split}` : split;
  return `${format(inputTokens + outputTokens)} ${t.tokens}${coverage} · ${format(inputTokens)} ${t.input} · ${format(outputTokens)} ${t.output} · ${cache}`;
}
