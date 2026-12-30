import type { LanguagePreference } from '../language';

const copy = {
  test: ['Testen', 'Test', 'Tester', '测试', 'Проверка'],
  changes: ['Änderungen', 'Changes', 'Modifications', '更改', 'Изменения'],
  describe: ['Beschreibung hinzufügen', 'Add a description', 'Ajouter une description', '添加描述', 'Добавить описание'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  planning: ['Planungsbereich und nächster Schritt', 'Planning area and next step', 'Domaine et prochaine étape', '规划领域和下一步', 'Область планирования и следующий шаг'],
  context: ['Anhänge und Kontext', 'Attachments and context', 'Pièces jointes et contexte', '附件和背景', 'Вложения и контекст'],
  wireframe: ['Wireframe', 'Wireframe', 'Wireframe', '线框图', 'Макет'],
  split: ['Karte aufteilen', 'Split card', 'Diviser la carte', '拆分卡片', 'Разделить карточку'],
  options: ['Startoptionen', 'Start options', 'Options de démarrage', '启动选项', 'Параметры запуска'],
  followUp: ['Nacharbeit vorbereiten', 'Prepare a follow-up', 'Préparer une correction', '准备后续任务', 'Подготовить доработку'],
  freshRun: ['Neu anfangen', 'Start afresh', 'Repartir de zéro', '重新开始', 'Начать заново'],
  nextRun: ['Nächsten Lauf vorbereiten', 'Prepare the next run', 'Préparer la prochaine exécution', '准备下一次运行', 'Подготовить следующий запуск'],
} satisfies Record<string, [string, string, string, string, string]>;

/** Words for the parts of a card on this device. */
export function cardSectionCopy(language: LanguagePreference) {
  const index = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 }[language];
  return (key: keyof typeof copy) => copy[key][index]!;
}
