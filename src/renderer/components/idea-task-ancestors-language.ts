import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  title: line('Vorgänger aus früheren Etappen', 'Prerequisites from earlier stages', 'Prérequis des étapes précédentes',
    '前面阶段的前置任务', 'Зависимости от прошлых этапов'),
  previous: line('Früher', 'Previously', 'Ancien nom', '原名称', 'Прежнее название'),
  renamed: line('Kartennamen haben sich geändert.', 'Card names have changed.', 'Des cartes ont changé de nom.',
    '卡片名称已更改。', 'Названия карточек изменились.'),
  unknown: line('Ursprüngliche Karte nicht bestätigt', 'Original card unconfirmed', 'Carte d’origine non confirmée',
    '原卡片未经确认', 'Исходная карточка не подтверждена'),
  unavailable: line('Karte derzeit nicht verfügbar', 'Card currently unavailable', 'Carte actuellement indisponible',
    '卡片当前不可用', 'Карточка сейчас недоступна'),
  conflict: line('Zuordnung widersprüchlich', 'Conflicting links', 'Liens contradictoires',
    '关联冲突', 'Связи противоречат друг другу'),
  blocked: line('Übernahme gesperrt. Prüfe die Vorgänger oder stelle die betroffenen Aufgaben zurück.',
    'Cannot create these cards. Check the prerequisites or defer the affected tasks.',
    'Création impossible. Vérifiez les prérequis ou reportez les tâches concernées.',
    '无法创建卡片。请检查前置任务，或推迟受影响的任务。', 'Создание заблокировано. Проверьте зависимости или отложите эти задачи.'),
  overflow: line('Höchstens acht Vorgänger pro Aufgabe.', 'At most eight prerequisites per task.',
    'Huit prérequis maximum par tâche.', '每项任务最多可有八个前置任务。', 'У задачи может быть не более восьми зависимостей.'),
};

export const ancestorText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
