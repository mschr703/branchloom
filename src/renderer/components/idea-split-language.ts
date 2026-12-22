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

export const ideaSplitText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
