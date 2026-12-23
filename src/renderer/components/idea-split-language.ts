import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  heading: line('Regel und Aufgabe trennen', 'Separate rule and task', 'Séparer la règle et la tâche', '区分规则和任务', 'Разделить правило и задачу'),
  intro: line('Steckt beides in dieser Notiz, werden daraus zwei. Das Original bleibt unverändert.',
    'If this note holds both, it becomes two notes. The original stays unchanged.',
    'Si cette note contient les deux, elle devient deux notes. L’original reste inchangé.',
    '如果这条笔记同时包含两者，可以拆成两条。原笔记保持不变。',
    'Если в заметке есть и то и другое, из неё получатся две. Оригинал не изменится.'),
  split: line('Aufteilen', 'Split', 'Séparer', '拆分', 'Разделить'),
  pick: line('Hake an, was zu tun ist. Alles andere bleibt die Regel.', 'Tick what has to be done. Everything else stays the rule.',
    'Cochez ce qui est à faire. Tout le reste demeure la règle.', '勾选需要完成的内容，其余部分作为规则保留。', 'Отметьте, что нужно сделать. Всё остальное останется правилом.'),
  rule: line('Regel', 'Rule', 'Règle', '规则', 'Правило'),
  task: line('Aufgabe', 'Task', 'Tâche', '任务', 'Задача'),
  ruleTitle: line('Titel der Regel', 'Rule title', 'Titre de la règle', '规则标题', 'Название правила'),
  taskTitle: line('Titel der Aufgabe', 'Task title', 'Titre de la tâche', '任务标题', 'Название задачи'),
  noTask: line('Noch nichts angehakt.', 'Nothing ticked yet.', 'Rien n’est encore coché.', '尚未勾选任何内容。', 'Пока ничего не отмечено.'),
  noRule: line('Lass mindestens eine Stelle für die Regel übrig.', 'Leave at least one passage for the rule.',
    'Laissez au moins un passage pour la règle.', '请至少为规则保留一处内容。', 'Оставьте хотя бы один фрагмент для правила.'),
  save: line('Zwei Notizen anlegen', 'Create two notes', 'Créer deux notes', '创建两条笔记', 'Создать две заметки'),
  saveHint: line('Beide bleiben offene Notizen. Eine Karte entsteht erst, wenn du sie übernimmst.',
    'Both stay open notes. A card is only created when you transfer them.',
    'Les deux restent des notes ouvertes. Une carte n’est créée que lorsque vous les transférez.',
    '两条都是未处理的笔记，只有在你转移后才会创建卡片。', 'Обе останутся открытыми заметками. Карточка появится только после переноса.'),
  cancel: line('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  divided: line('Aufgeteilt in Regel und Aufgabe', 'Split into rule and task', 'Séparée en règle et tâche', '已拆分为规则和任务', 'Разделена на правило и задачу'),
  undo: line('Teilung zurücknehmen', 'Undo split', 'Annuler la séparation', '撤销拆分', 'Отменить разделение'),
  undoHint: line('Entfernt die beiden neuen Notizen. Diese Notiz ist danach wieder offen.', 'Removes the two new notes. This note is open again afterwards.',
    'Supprime les deux nouvelles notes. Cette note redevient ouverte.', '删除两条新笔记，这条笔记将重新变为未处理。', 'Удалит две новые заметки. Эта заметка снова станет открытой.'),
  fromRule: line('Diese Regel stammt aus einer gemischten Notiz', 'This rule comes from a mixed note', 'Cette règle provient d’une note mixte',
    '这条规则来自一条混合笔记', 'Это правило взято из смешанной заметки'),
  fromTask: line('Diese Aufgabe stammt aus einer gemischten Notiz', 'This task comes from a mixed note', 'Cette tâche provient d’une note mixte',
    '这项任务来自一条混合笔记', 'Эта задача взята из смешанной заметки'),
  original: line('Ursprüngliche Notiz', 'Original note', 'Note d’origine', '原笔记', 'Исходная заметка'),
};

/** The shared collection speaks of ideas instead of notes and says that everybody gets the result. */
const team = {
  intro: line('Steckt beides in dieser Idee, werden daraus zwei. Das Original bleibt unverändert.',
    'If this idea holds both, it becomes two ideas. The original stays unchanged.',
    'Si cette idée contient les deux, elle devient deux idées. L’original reste inchangé.',
    '如果这个创意同时包含两者，可以拆成两个。原创意保持不变。',
    'Если в идее есть и то и другое, из неё получатся две. Оригинал не изменится.'),
  save: line('Zwei Ideen anlegen', 'Create two ideas', 'Créer deux idées', '创建两个创意', 'Создать две идеи'),
  saveHint: line('Beide bleiben offene Ideen für das ganze Team. Eine Karte entsteht erst mit der Übernahme.',
    'Both stay open ideas for the whole team. A card is only created with the transfer.',
    'Les deux restent des idées ouvertes pour toute l’équipe. Une carte n’est créée que lors du transfert.',
    '两者都是整个团队可见的未处理创意，只有在转移后才会创建卡片。', 'Обе останутся открытыми идеями для всей команды. Карточка появится только после переноса.'),
  undoHint: line('Entfernt die beiden Teile für das ganze Team. Das Original ist danach wieder offen.', 'Removes both parts for the whole team. The original is open again afterwards.',
    'Supprime les deux parties pour toute l’équipe. L’original redevient ouvert.', '为整个团队删除两个部分，原创意将重新变为未处理。',
    'Удалит обе части для всей команды. Оригинал снова станет открытым.'),
  ruleOf: line('Regel aus', 'Rule from', 'Règle tirée de', '规则，来自', 'Правило из'),
  taskOf: line('Aufgabe aus', 'Task from', 'Tâche tirée de', '任务，来自', 'Задача из'),
  dividedShort: line('Aufgeteilt', 'Split', 'Séparée', '已拆分', 'Разделена'),
  done: line('Regel und Aufgabe sind angelegt.', 'Rule and task have been created.', 'La règle et la tâche sont créées.', '规则和任务已创建。', 'Правило и задача созданы.'),
  undone: line('Die Teilung ist zurückgenommen.', 'The split has been undone.', 'La séparation est annulée.', '已撤销拆分。', 'Разделение отменено.'),
  lost: line('Die Teilung wurde nicht bestätigt. Prüfe die Verbindung und versuche es erneut.', 'The split was not confirmed. Check your connection and try again.',
    'La séparation n’a pas été confirmée. Vérifiez votre connexion et réessayez.', '拆分未得到确认。请检查连接后重试。', 'Разделение не подтверждено. Проверьте подключение и повторите попытку.'),
  blocked: line('Das Projekt ist angehalten oder die Warteschlange läuft. Versuche es danach erneut.', 'The project is paused or its queue is running. Try again afterwards.',
    'Le projet est en pause ou sa file d’attente est en cours. Réessayez ensuite.', '项目已暂停或队列正在运行。请稍后重试。', 'Проект приостановлен или выполняется очередь. Повторите попытку позже.'),
};

type Label = keyof typeof labels;
export function ideaSplitText(language: LanguagePreference, shared: true): (key: Label | keyof typeof team) => string;
export function ideaSplitText(language: LanguagePreference, shared?: boolean): (key: Label) => string;
export function ideaSplitText(language: LanguagePreference, shared = false) {
  const all: Record<string, ReturnType<typeof line>> = shared ? { ...labels, ...team } : labels;
  return (key: string) => all[key]![language];
}
