import { phraseBook } from '../phrase-book';

export const { useText: useKnowledgeNavigationText } = phraseBook({
  'Zum vorigen Ausschnitt': ['Back to previous view', 'Revenir à la vue précédente', '返回上一视图', 'Вернуться к предыдущему виду'],
  'Die Quelle ist nicht mehr verfügbar. Wähle einen aktuellen Treffer.': [
    'This source is no longer available. Choose a current result.',
    'Cette source n’est plus disponible. Choisissez un résultat actuel.',
    '该来源已不可用。请选择当前的搜索结果。',
    'Источник больше недоступен. Выберите актуальный результат.',
  ],
  'Die Wortsuche bleibt auf diesem Gerät. Sie stellt keine Verknüpfungen her.': [
    'Word search stays on this device and does not create links.',
    'La recherche par mots reste sur cet appareil et ne crée aucun lien.',
    '关键词搜索仅在本机进行，不会创建关联。',
    'Поиск по словам выполняется на этом устройстве и не создаёт связей.',
  ],
});
