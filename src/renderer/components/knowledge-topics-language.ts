import { phraseBook } from '../phrase-book';

export const { useText: useKnowledgeTopicsText } = phraseBook({
  Themenhinweise: ['Topic suggestions', 'Suggestions par thème', '主题建议', 'Подсказки по теме'],
  'Im Graphen ansehen, ohne Karten zu verknüpfen.': [
    'View in the graph without linking cards.',
    'Voir dans le graphe sans relier les cartes.',
    '在图谱中查看，不会关联卡片。',
    'Показать на графе без создания связей между карточками.',
  ],
  'Gleiches Label „{0}“': ['Same label “{0}”', 'Même étiquette « {0} »', '相同标签“{0}”', 'Та же метка «{0}»'],
  'Gleicher Planungsbereich „{0}“': ['Same planning area “{0}”', 'Même domaine de planification « {0} »', '相同规划领域“{0}”', 'Та же область планирования «{0}»'],
});
