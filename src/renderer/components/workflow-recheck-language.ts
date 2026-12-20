import type { LanguagePreference } from '../language';
const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  direct: line('Schon verbundene Karten', 'Already linked cards', 'Cartes déjà reliées', '已关联的卡片', 'Уже связанные карточки'),
  effect: line('Bis die Folgeaufgabe abgeschlossen oder der Ablauf beendet ist, zählt der vollständige Abschluss des Vorgängers im Plan. Danach gilt wieder die bisherige Verbindung.',
    'Until the next task finishes or the workflow ends, the predecessor must finish its full route. The original link then applies again.',
    'Le prédécesseur doit terminer tout son parcours. Le lien initial reprend effet à la fin de la tâche suivante ou du flux.',
    '前置任务必须完成计划中的全部步骤。后续任务完成或流程结束后，原关联再次生效。',
    'Предыдущая задача должна пройти все этапы. Когда завершится следующая задача или весь процесс, снова будет действовать исходная связь.'),
  adopt: line('Diese Verbindungen für den Ablauf verwenden', 'Use these links for this workflow', 'Utiliser ces liens pour ce flux', '在本流程中使用这些关联', 'Использовать эти связи в процессе'),
  review: line('Aktuellen Kartenstand prüfen', 'Review current card', 'Vérifier la carte actuelle', '检查当前卡片', 'Проверить текущую карточку'),
  stale: line('Manuelle Freigabe prüfen', 'Review manual approval', 'Vérifier la validation manuelle', '复核手动批准', 'Проверить ручное подтверждение'),
  version: line('Kartenstand', 'Card revision', 'Version de la carte', '卡片版本', 'Версия карточки'),
  effectManual: line('Die Freigabe gilt für diesen Kartenstand und die Folgeaufgaben dieses Ablaufs. Sie startet keinen Agenten.',
    'Approval covers this card revision for the following tasks in this workflow. No agent starts.',
    'La validation concerne cette version pour les tâches suivantes du flux. Aucun agent ne démarre.',
    '此批准仅适用于本流程后续任务所需的当前卡片版本。不会启动智能体。',
    'Подтверждение этой версии действует для следующих задач процесса. Агент не запускается.'),
  accept: line('Abschluss erneut bestätigen', 'Confirm completion again', 'Confirmer à nouveau la fin', '重新确认完成', 'Подтвердить завершение ещё раз'),
  blocked: line('Stelle die Karte wieder her oder beende laufende Arbeiten, bevor du den Abschluss prüfst.',
    'Restore the card or finish active work before reviewing completion.',
    'Restaurez la carte ou terminez les travaux en cours avant de vérifier la fin.',
    '请先恢复卡片或结束正在进行的工作，再复核完成情况。', 'Сначала восстановите карточку или завершите текущую работу.'),
  failed: line('Der Stand hat sich geändert oder ist gesperrt. Prüfe die Karte erneut.',
    'The card changed or is locked. Review it again.', 'La carte a changé ou est verrouillée. Vérifiez-la à nouveau.',
    '卡片已更改或被锁定，请重新检查。', 'Карточка изменилась или заблокирована. Проверьте её ещё раз.'),
};
export const recheckLabels = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
