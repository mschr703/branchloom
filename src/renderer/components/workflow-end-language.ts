import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  inspect: line('Ablauf beenden …', 'End workflow…', 'Mettre fin au flux…', '结束工作流…', 'Завершить процесс…'),
  confirm: line('Offene Schritte abbrechen', 'Cancel remaining steps', 'Annuler les étapes restantes', '取消剩余步骤', 'Отменить оставшиеся этапы'),
  consequences: line('Die offenen Schritte lassen sich danach nicht fortsetzen. Die Karten können wieder in neue Abläufe oder in die Warteschlange gelangen. Es startet kein Agent.',
    'These steps cannot resume. Cards may rejoin the queue or a new workflow. No agent starts.',
    'Ces étapes ne pourront plus reprendre. Les cartes pourront rejoindre la file ou un nouveau flux. Aucun agent ne démarre.',
    '这些步骤将无法恢复。卡片可重新加入队列或新工作流。此操作不会启动智能体。',
    'Эти этапы нельзя будет возобновить. Карточки можно снова включить в очередь или новый процесс. Агенты не запустятся.'),
  preserved: line('Karten, Dateien, andere Verknüpfungen und Verlauf bleiben erhalten.',
    'Cards, files, other links and history stay intact.',
    'Cartes, fichiers, autres liens et historique restent intacts.', '卡片、文件、其他关联和历史记录将保留。',
    'Карточки, файлы, прочие связи и история сохранятся.'),
  team: line('Auch Teammitglieder können frei gewordene Karten wieder starten.',
    'Team members may also start these cards once released.', 'Les membres pourront aussi lancer les cartes libérées.',
    '团队成员也可以启动解除绑定的卡片。', 'Участники команды также смогут запускать эти карточки.'),
  count: line('Bereits erledigte Aufgaben', 'Completed tasks', 'Tâches terminées', '已完成任务', 'Завершённые задачи'),
  remaining: line('Offene Schritte', 'Remaining steps', 'Étapes restantes', '剩余步骤', 'Оставшиеся этапы'),
  removed: line('Entfallende Vorgänger', 'Prerequisites removed', 'Prérequis retirés', '将移除的前置任务', 'Снимаемые условия'),
  kept: line('Andere Vorgänger bleiben', 'Other prerequisites kept', 'Autres prérequis conservés', '保留的其他前置任务', 'Другие условия сохранены'),
  wait: line('Beende zuerst laufende Arbeiten, die Arbeitsrunde und die Warteschlange.',
    'Finish active work, stop the round and switch off the queue first.', 'Terminez les travaux en cours et arrêtez la session et la file.',
    '请先结束进行中的工作、当前轮次和队列。', 'Сначала завершите текущую работу, остановите запуск и выключите очередь.'),
  changed: line('Der Stand hat sich geändert. Prüfe die Folgen erneut.', 'The workflow changed. Review the effects again.',
    'Le flux a changé. Vérifiez à nouveau les effets.', '工作流已更改。请重新检查影响。', 'Состояние изменилось. Проверьте последствия ещё раз.'),
};
export const workflowEndText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
