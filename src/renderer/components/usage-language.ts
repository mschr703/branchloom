import type { LanguagePreference } from '../language';

type Text = Record<LanguagePreference, string>;

const texts = {
  measure: { de: 'Zeitverlauf zeigt', en: 'Chart shows', fr: 'Le graphique affiche', 'zh-CN': '图表显示', ru: 'На графике' },
  runs: { de: 'Läufe', en: 'Runs', fr: 'Exécutions', 'zh-CN': '运行', ru: 'Запуски' },
  tokens: { de: 'Token', en: 'Tokens', fr: 'Jetons', 'zh-CN': '令牌', ru: 'Токены' },
  rate: { de: 'Token pro Stunde', en: 'Tokens per hour', fr: 'Jetons par heure', 'zh-CN': '每小时令牌', ru: 'Токенов в час' },
  days: { de: 'Verlauf nach Tag', en: 'History by day', fr: 'Historique par jour', 'zh-CN': '按天查看', ru: 'История по дням' },
  tokenValue: { de: '{n} Token', en: '{n} tokens', fr: '{n} jetons', 'zh-CN': '{n} 个令牌', ru: 'Токены: {n}' },
  rateValue: { de: '{n} Token pro Stunde', en: '{n} tokens per hour', fr: '{n} jetons par heure', 'zh-CN': '每小时 {n} 个令牌', ru: 'Токенов в час: {n}' },
  notRecorded: { de: 'Nicht erfasst', en: 'Not recorded', fr: 'Non enregistré', 'zh-CN': '未记录', ru: 'Не записано' },
  notLoaded: { de: 'Nicht geladen', en: 'Not loaded', fr: 'Non chargé', 'zh-CN': '未加载', ru: 'Не загружено' },
  partLoaded: { de: 'Nur zum Teil geladen', en: 'Only partly loaded', fr: 'Chargé en partie', 'zh-CN': '仅部分加载', ru: 'Загружено частично' },
  measured: {
    de: 'Läufe mit Messwert: {a} von {b}', en: 'Runs with a reading: {a} of {b}', fr: 'Exécutions mesurées : {a} sur {b}',
    'zh-CN': '有测量值的运行：{a}/{b}', ru: 'Запуски с данными: {a} из {b}',
  },
  rateBasis: {
    de: 'Läufe mit Messwert und Laufzeit: {a} von {b}, zusammen {d}', en: 'Runs with a reading and a duration: {a} of {b}, {d} in total',
    fr: 'Exécutions avec mesure et durée : {a} sur {b}, {d} au total', 'zh-CN': '有测量值和时长的运行：{a}/{b}，共 {d}',
    ru: 'Запуски с данными и длительностью: {a} из {b}, всего {d}',
  },
  missingLegend: { de: 'Läufe ohne Messwert', en: 'Runs without a reading', fr: 'Exécutions sans mesure', 'zh-CN': '没有测量值的运行', ru: 'Запуски без данных' },
  unreadLegend: { de: 'Nicht oder nur zum Teil geladen', en: 'Not or only partly loaded', fr: 'Non chargé ou chargé en partie', 'zh-CN': '未加载或仅部分加载', ru: 'Не загружено или загружено частично' },
  startNote: {
    de: 'Jeder Lauf zählt an dem Tag, an dem er gestartet ist.', en: 'Each run counts on the day it started.',
    fr: 'Chaque exécution compte le jour de son lancement.', 'zh-CN': '每次运行计入其启动当天。', ru: 'Запуск учитывается в день старта.',
  },
  rateNote: {
    de: 'Token geteilt durch die Laufzeit derselben Läufe. Parallele Laufzeiten sind summiert. Unter einer Minute gibt es keinen Stundenwert.',
    en: 'Tokens divided by the running time of the same runs. Parallel running times are added together. Below one minute there is no hourly figure.',
    fr: 'Jetons divisés par la durée des mêmes exécutions. Les durées simultanées sont cumulées. En dessous d’une minute, aucune valeur horaire.',
    'zh-CN': '令牌数除以相同运行的时长。并行运行的时长会累加。不足一分钟时不显示每小时数值。',
    ru: 'Токены, делённые на длительность тех же запусков. Время параллельных запусков суммируется. Если меньше минуты, значения за час нет.',
  },
  pickDay: {
    de: 'Wähle einen Tag, um alles darunter zu filtern.', en: 'Choose a day to filter everything below.',
    fr: 'Choisissez un jour pour filtrer tout ce qui suit.', 'zh-CN': '选择一天以筛选下方所有内容。', ru: 'Выберите день, чтобы отфильтровать всё ниже.',
  },
  selected: { de: 'Ausgewählt: {n}', en: 'Selected: {n}', fr: 'Sélection : {n}', 'zh-CN': '已选择：{n}', ru: 'Выбрано: {n}' },
  wholePeriod: { de: 'Ganzen Zeitraum zeigen', en: 'Show whole period', fr: 'Afficher toute la période', 'zh-CN': '显示整个时段', ru: 'Показать весь период' },
  consumption: { de: 'Verbrauch', en: 'Consumption', fr: 'Consommation', 'zh-CN': '用量明细', ru: 'Расход' },
  total: { de: 'Token gesamt', en: 'Total tokens', fr: 'Total des jetons', 'zh-CN': '令牌总数', ru: 'Всего токенов' },
  freshInput: { de: 'Neue Eingabe', en: 'New input', fr: 'Nouvelle entrée', 'zh-CN': '新输入', ru: 'Новый ввод' },
  cacheRead: { de: 'Aus Cache gelesen', en: 'Read from cache', fr: 'Lu depuis le cache', 'zh-CN': '从缓存读取', ru: 'Прочитано из кеша' },
  cacheWritten: { de: 'In Cache geschrieben', en: 'Written to cache', fr: 'Écrit dans le cache', 'zh-CN': '写入缓存', ru: 'Записано в кеш' },
  unsplitInput: { de: 'Eingabe ohne Cache-Angabe', en: 'Input without cache details', fr: 'Entrée sans détail du cache', 'zh-CN': '无缓存信息的输入', ru: 'Ввод без данных о кеше' },
  output: { de: 'Ausgabe', en: 'Output', fr: 'Sortie', 'zh-CN': '输出', ru: 'Вывод' },
  costs: { de: 'Kosten', en: 'Costs', fr: 'Coûts', 'zh-CN': '费用', ru: 'Стоимость' },
  readingNote: {
    de: 'Messwerte meldet hier nur Codex, jeweils am Ende eines Laufs.', en: 'Only Codex reports readings here, at the end of each run.',
    fr: 'Seul Codex transmet ici des mesures, à la fin de chaque exécution.', 'zh-CN': '此处只有 Codex 会在每次运行结束时报告测量值。',
    ru: 'Данные здесь передаёт только Codex, в конце каждого запуска.',
  },
  costNote: {
    de: 'Kein Agent hat hier einen Betrag gemeldet. Ein Listenpreis wäre keine Rechnung für ein Abo.',
    en: 'No agent reported an amount here. A list price would not be a bill for a subscription.',
    fr: 'Aucun agent n’a indiqué de montant. Un prix catalogue ne serait pas la facture d’un abonnement.',
    'zh-CN': '没有智能体报告金额。标价并不是订阅的账单。',
    ru: 'Ни один агент не сообщил сумму. Цена по прайсу не равна счёту за подписку.',
  },
  work: { de: 'Arbeitsschritte', en: 'Work steps', fr: 'Étapes de travail', 'zh-CN': '工作步骤', ru: 'Рабочие шаги' },
  counted: {
    de: 'Gezählte Läufe: {a} von {b}', en: 'Counted runs: {a} of {b}', fr: 'Exécutions comptées : {a} sur {b}',
    'zh-CN': '已计数的运行：{a}/{b}', ru: 'Подсчитано запусков: {a} из {b}',
  },
  atLeast: { de: 'mindestens {n}', en: 'at least {n}', fr: 'au moins {n}', 'zh-CN': '至少 {n}', ru: 'не менее {n}' },
  commands: { de: 'Befehle', en: 'Commands', fr: 'Commandes', 'zh-CN': '命令', ru: 'Команды' },
  fileChanges: { de: 'Dateiänderungen', en: 'File changes', fr: 'Modifications de fichiers', 'zh-CN': '文件更改', ru: 'Изменения файлов' },
  tools: { de: 'Werkzeugaufrufe', en: 'Tool calls', fr: 'Appels d’outils', 'zh-CN': '工具调用', ru: 'Вызовы инструментов' },
  subagents: { de: 'Unteragenten', en: 'Sub-agents', fr: 'Sous-agents', 'zh-CN': '子智能体', ru: 'Подагенты' },
  compactions: { de: 'Kontextverdichtungen', en: 'Context compactions', fr: 'Compactages du contexte', 'zh-CN': '上下文压缩', ru: 'Сжатия контекста' },
  workNote: {
    de: 'Gezählt werden Aufrufe, die Codex in einem Einzellauf meldet, auch fehlgeschlagene. Eine Dateiänderung ist ein Änderungsschritt und keine Zahl geänderter Dateien.',
    en: 'Counts the calls that Codex reports in a single run, including failed ones. A file change is one editing step, not a number of changed files.',
    fr: 'Compte les appels signalés par Codex dans une exécution unique, échecs compris. Une modification est une étape, pas un nombre de fichiers modifiés.',
    'zh-CN': '统计 Codex 在单次运行中报告的调用，包括失败的调用。一次文件更改是一个编辑步骤，并不是已更改文件的数量。',
    ru: 'Учитываются вызовы, о которых Codex сообщает в отдельном запуске, включая неудачные. Изменение файлов — это шаг правки, а не число изменённых файлов.',
  },
  filters: { de: 'Nutzung filtern', en: 'Filter usage', fr: 'Filtrer l’utilisation', 'zh-CN': '筛选用量', ru: 'Фильтр использования' },
  allOf: { de: '{n}: alle', en: '{n}: all', fr: '{n} : tout', 'zh-CN': '{n}：全部', ru: '{n}: все' },
  only: { de: '{n}: {v}', en: '{n}: {v}', fr: '{n} : {v}', 'zh-CN': '{n}：{v}', ru: '{n}: {v}' },
  clearFilters: { de: 'Filter aufheben', en: 'Clear filters', fr: 'Effacer les filtres', 'zh-CN': '清除筛选', ru: 'Сбросить фильтры' },
  provider: { de: 'Anbieter', en: 'Provider', fr: 'Fournisseur', 'zh-CN': '提供方', ru: 'Провайдер' },
  agent: { de: 'Agent', en: 'Agent', fr: 'Agent', 'zh-CN': '智能体', ru: 'Агент' },
  model: { de: 'Modell', en: 'Model', fr: 'Modèle', 'zh-CN': '模型', ru: 'Модель' },
  effort: { de: 'Denkstufe', en: 'Reasoning level', fr: 'Niveau de raisonnement', 'zh-CN': '推理强度', ru: 'Глубина рассуждений' },
  card: { de: 'Karte', en: 'Card', fr: 'Carte', 'zh-CN': '卡片', ru: 'Карточка' },
  workflow: { de: 'Workflow', en: 'Workflow', fr: 'Flux de travail', 'zh-CN': '工作流', ru: 'Процесс' },
  outcome: { de: 'Ergebnis', en: 'Outcome', fr: 'Résultat', 'zh-CN': '结果', ru: 'Результат' },
  notSet: { de: 'Nicht angegeben', en: 'Not specified', fr: 'Non précisé', 'zh-CN': '未指定', ru: 'Не указано' },
  start: { de: 'Start', en: 'Start', fr: 'Début', 'zh-CN': '开始', ru: 'Начало' },
  task: { de: 'Aufgabe', en: 'Task', fr: 'Tâche', 'zh-CN': '任务', ru: 'Задача' },
  duration: { de: 'Laufzeit', en: 'Duration', fr: 'Durée', 'zh-CN': '时长', ru: 'Длительность' },
  steps: { de: 'Schritte', en: 'Steps', fr: 'Étapes', 'zh-CN': '步骤', ru: 'Шаги' },
  openRun: { de: 'Verlauf ansehen', en: 'View history', fr: 'Voir l’historique', 'zh-CN': '查看历史记录', ru: 'Открыть историю' },
  moreRuns: { de: 'Weitere Läufe anzeigen', en: 'Show more runs', fr: 'Afficher plus d’exécutions', 'zh-CN': '显示更多运行', ru: 'Показать ещё запуски' },
} satisfies Record<string, Text>;

export type UsageTextKey = keyof typeof texts;

export function usageText(language: LanguagePreference, key: UsageTextKey, values: Record<string, string | number> = {}): string {
  return texts[key][language].replace(/\{(\w)\}/g, (_, name: string) => String(values[name] ?? ''));
}
