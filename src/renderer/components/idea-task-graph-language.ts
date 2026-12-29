import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  map: line('Abhängigkeiten', 'Dependencies', 'Dépendances', '依赖关系', 'Зависимости'),
  level: line('Stufe {n}', 'Level {n}', 'Niveau {n}', '第 {n} 层', 'Уровень {n}'),
  parallel: line('Aufgaben derselben Stufe kannst du parallel einplanen. Beachte dabei ihre Voraussetzungen.',
    'You can plan tasks on the same level in parallel. Check the prerequisites for each task.',
    'Vous pouvez prévoir en parallèle les tâches du même niveau. Vérifiez les prérequis de chacune.',
    '同一层的任务可以并行安排。请先确认各自的前置任务。',
    'Задачи одного уровня можно планировать параллельно. Учитывайте, от каких задач зависит каждая из них.'),
  keys: line('Links und rechts folgen den Verbindungen. Oben und unten blättern durch die Aufgaben. Eingabe öffnet die Aufgabe.',
    'Left and right follow links. Up and down move through tasks. Enter opens a task.',
    'Gauche et droite suivent les liens. Haut et bas parcourent les tâches. Entrée ouvre la tâche.',
    '左右键沿连线移动，上下键浏览任务，按回车键打开任务。',
    'Стрелки влево и вправо следуют по связям, вверх и вниз перемещают по задачам. Enter открывает задачу.'),
  locate: line('In der Liste zeigen', 'Show in list', 'Afficher dans la liste', '在列表中显示', 'Показать в списке'),
  find: line('Voraussetzung suchen', 'Find a prerequisite', 'Rechercher un prérequis', '查找前置任务', 'Найти предшествующую задачу'),
  empty: line('Keine weiteren Treffer', 'No other matches', 'Aucun autre résultat', '没有其他匹配项', 'Других совпадений нет'),
  full: line('Alle acht Voraussetzungen gewählt.', 'All eight prerequisites selected.', 'Les huit prérequis sont sélectionnés.', '已选满八项前置任务。', 'Уже выбрано восемь предшествующих задач.'),
  deferred: line('Zurückgestellt', 'Deferred', 'Tâches reportées', '已推迟', 'Отложено'),
  undo: line('Rückgängig', 'Undo', 'Annuler', '撤销', 'Отменить'),
  before: line('Voraussetzung', 'Prerequisite', 'Prérequis', '前置任务', 'Предшествующая задача'),
  after: line('Abhängig', 'Dependent task', 'Tâche dépendante', '后续任务', 'Зависимая задача'),
};
export const taskGraphText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
