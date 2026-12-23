import type { LanguagePreference } from '../language';

const copy = {
  columnGone: ['Diese Spalte ist nicht mehr verfügbar. Wähle eine andere.', 'This column is no longer available. Choose another.',
    'Cette colonne n’est plus disponible. Choisissez-en une autre.', '此列已不可用。请选择其他列。', 'Этот столбец больше недоступен. Выберите другой.'],
  propose: ['Neue Aufgabe vorschlagen:', 'Suggest a new task:', 'Proposer une nouvelle tâche :', '建议新任务：', 'Предложить новую задачу:'],
  proposeAction: ['Im Whiteboard entwerfen', 'Draft on the whiteboard', 'Esquisser sur le tableau blanc', '在白板上起草', 'Набросать на холсте'],
  orderRejected: ['Die Anlage mit Vorgänger wurde abgelehnt. Prüfe den aktuellen Ablauf vor einer neuen Freigabe.',
    'Creating the card with a predecessor was rejected. Check the current workflow before approving again.',
    'La création avec un prédécesseur a été refusée. Vérifiez le déroulement actuel avant une nouvelle approbation.',
    '带有前置任务的创建已被拒绝。重新批准前请检查当前流程。', 'Создание с предшественником отклонено. Проверьте текущий порядок перед новым подтверждением.'],
  checkingOpen: ['Offene Anlage wird geprüft…', 'Checking for an unfinished new card…', 'Vérification d’une création en cours…', '正在检查未完成的新卡片…', 'Проверка незавершённого создания…'],
  created: ['Aufgabe angelegt', 'Task created', 'Tâche créée', '任务已创建', 'Задача создана'],
  unconfirmed: ['Anlage noch nicht bestätigt', 'Creation not confirmed yet', 'Création pas encore confirmée', '创建尚未确认', 'Создание ещё не подтверждено'],
  columnMissing: ['Spalte nicht mehr verfügbar', 'Column no longer available', 'Colonne plus disponible', '列已不可用', 'Столбец больше недоступен'],
  before: ['Als Voraussetzung für „{0}“ · Stand {1}', 'As a requirement for “{0}” · version {1}', 'Comme prérequis pour « {0} » · version {1}', '作为“{0}”的前提 · 版本 {1}', 'Как условие для «{0}» · версия {1}'],
  createdHint: ['Die Karte ist bestätigt. Prüfe, ob sie im gemeinsamen Board angezeigt wird.', 'The card is confirmed. Check whether it appears on the shared board.',
    'La carte est confirmée. Vérifiez si elle apparaît sur le tableau partagé.', '卡片已确认。请检查它是否显示在共享看板上。', 'Карточка подтверждена. Проверьте, видна ли она на общей доске.'],
  unconfirmedHint: ['Die Antwort kann verloren gegangen sein. Prüfen legt die Karte nicht doppelt an.', 'The reply may have been lost. Checking does not create the card twice.',
    'La réponse a pu se perdre. Vérifier ne crée pas la carte deux fois.', '回复可能已丢失。检查不会重复创建卡片。', 'Ответ мог потеряться. Проверка не создаст карточку дважды.'],
  checking: ['Wird geprüft…', 'Checking…', 'Vérification…', '正在检查…', 'Проверка…'],
  check: ['Anlage prüfen', 'Check creation', 'Vérifier la création', '检查创建', 'Проверить создание'],
  openFailed: ['Offene Anlagen konnten nicht geprüft werden. Bis dahin ist keine neue Anlage möglich. {0}', 'Unfinished new cards could not be checked. Until then you cannot create another. {0}',
    'Les créations en cours n’ont pas pu être vérifiées. Aucune nouvelle création n’est possible d’ici là. {0}', '无法检查未完成的新卡片。在此之前无法创建新卡片。{0}', 'Не удалось проверить незавершённые создания. Пока новую карточку создать нельзя. {0}'],
  pauseFirst: ['Projektlauf zuerst anhalten.', 'Pause the project run first.', 'Mettez d’abord l’exécution du projet en pause.', '请先暂停项目运行。', 'Сначала приостановите запуск проекта.'],
  retryForm: ['{0} Angaben prüfen und erneut anlegen.', '{0} Check your entries and create it again.', '{0} Vérifiez vos saisies et créez-la à nouveau.', '{0} 请检查输入后重新创建。', '{0} Проверьте данные и создайте снова.'],

  planBoxes: ['Verknüpfte Whiteboard-Planboxen', 'Linked plan boxes on the whiteboard', 'Blocs de plan liés sur le tableau blanc', '白板上关联的规划框', 'Связанные блоки плана на холсте'],
  planBoxesFailed: ['Planboxen konnten nicht geladen werden.', 'Plan boxes could not be loaded.', 'Les blocs de plan n’ont pas pu être chargés.', '无法加载规划框。', 'Не удалось загрузить блоки плана.'],
  retry: ['Erneut versuchen', 'Try again', 'Réessayer', '重试', 'Повторить'],
  openBox: ['Planbox öffnen', 'Open plan box', 'Ouvrir le bloc de plan', '打开规划框', 'Открыть блок плана'],
  openBoxNumber: ['Planbox {0} öffnen', 'Open plan box {0}', 'Ouvrir le bloc de plan {0}', '打开规划框 {0}', 'Открыть блок плана {0}'],
  boxDraft: ['Entwurf · nicht übernommen', 'Draft · not approved', 'Brouillon · non approuvé', '草稿 · 未确认', 'Черновик · не утверждён'],
  boxAccepted: ['Übernommen', 'Approved', 'Approuvée', '已确认', 'Утверждён'],
  moreBoxes: ['{0} weitere Planboxen im Whiteboard', '{0} more plan boxes on the whiteboard', '{0} autres blocs de plan sur le tableau blanc', '白板上还有 {0} 个规划框', 'Ещё блоков плана на холсте: {0}'],
} satisfies Record<string, [string, string, string, string, string]>;

const index = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const;
export const cardCreateLabels = (language: LanguagePreference) => (key: keyof typeof copy, first: string | number = '', second: string | number = '') =>
  copy[key][index[language]].replace('{0}', () => String(first)).replace('{1}', () => String(second)).trim();
