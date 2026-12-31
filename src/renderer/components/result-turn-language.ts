import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  all: line('Alle auswählen', 'Select all', 'Tout sélectionner', '全选', 'Выбрать все'),
  none: line('Auswahl aufheben', 'Clear selection', 'Effacer la sélection', '取消选择', 'Снять выбор'),
  inTurn: line('Ob die Karten zusammen laufen, ist nicht geprüft. Sie kommen einzeln nacheinander ins Projekt. Braucht eine davon deine Entscheidung, bleiben sie und die folgenden Karten liegen.',
    'Whether the cards work together is not checked. They go into the project one after another. If one of them needs your decision, it stays where it is, and so do the cards after it.',
    'Rien ne garantit que les cartes fonctionnent ensemble. Elles entrent dans le projet l’une après l’autre. Si l’une d’elles demande votre décision, elle reste en attente, tout comme les suivantes.',
    '尚未检查这些卡片合在一起能否正常运行。它们会逐张进入项目。如果其中一张需要你决定，它和后面的卡片都会留在原处。',
    'Работают ли карточки вместе, не проверено. Они переносятся в проект по одной. Если для какой-то нужно ваше решение, она и следующие за ней останутся на месте.'),
  now: line('Karte {0} von {1} kommt ins Projekt: {2}', 'Card {0} of {1} is going into the project: {2}', 'Carte {0} sur {1} en cours d’intégration : {2}', '第 {0} 张卡片（共 {1} 张）正在进入项目：{2}', 'Карточка {0} из {1} переносится в проект: {2}'),
  stop: line('Nach dieser Karte anhalten', 'Stop after this card', 'Arrêter après cette carte', '此卡片完成后停止', 'Остановить после этой карточки'),
  stopping: line('Danach wird angehalten.', 'It stops after that.', 'Arrêt ensuite.', '随后停止。', 'После этого остановка.'),
  done: line('Alle {0} Karten sind jetzt im Projekt.', 'All {0} cards are in the project now.', 'Les {0} cartes sont maintenant dans le projet.', '全部 {0} 张卡片均已进入项目。', 'Все карточки ({0}) теперь в проекте.'),
  stopped: line('Übernommen: {0} von {1} Karten. Die übrigen liegen weiter bereit.', 'Adopted: {0} of {1} cards. The others are still ready.', 'Cartes intégrées : {0} sur {1}. Les autres restent prêtes.',
    '已集成 {1} 张卡片中的 {0} 张，其余仍可集成。', 'Перенесено карточек: {0} из {1}. Остальные по-прежнему готовы.'),
  stuck: line('Hier ging es nicht weiter: {0}', 'It could not go on here: {0}', 'Impossible de continuer ici : {0}', '在此处无法继续：{0}', 'Здесь продолжить не удалось: {0}'),
  more: line('Weitere Karten wählen', 'Choose more cards', 'Choisir d’autres cartes', '选择更多卡片', 'Выбрать другие карточки'),
};

export const turnText = (language: LanguagePreference) => (key: keyof typeof labels, ...values: (string | number)[]) =>
  labels[key][language].replace(/\{(\d)\}/g, (_, index: string) => String(values[Number(index)] ?? ''));
