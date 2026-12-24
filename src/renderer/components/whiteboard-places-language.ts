import { useMemo } from 'react';
import { MAX_SUGGESTED_CARDS } from '../../shared/whiteboard-card-places';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: { title: 'Plätze vorschlagen lassen', wish: 'Wunsch (freiwillig)', example: 'Zum Beispiel: nach Themen der App',
    sent: 'Der Agent bekommt Titel, Spalte, Schlagwörter und Planungsbereich der Karten sowie Titel vom Whiteboard. Beschreibungen gehen nicht mit.',
    sentTeam: 'Dieser Klick sendet Titel, Spalte, Schlagwörter und Planungsbereich der Karten sowie Titel vom Whiteboard an {provider}. Beschreibungen gehen nicht mit. Das Team sieht erst, was du übernimmst.',
    most: 'Höchstens {n} auf einmal, die neuesten zuerst.', ask: 'Vorschlag holen', busy: 'Karten werden sortiert…',
    ready: 'Der Vorschlag ist fertig.', view: 'Vorschlag ansehen', nothing: 'Kein passendes Thema gefunden. Die Karten warten weiter.',
    settled: 'Inzwischen passt der Vorschlag zu keiner wartenden Karte mehr.', open: 'Ohne klaren Platz, wartet weiter',
    withheld: 'Nicht gesendet, weil der Titel wie ein Passwort oder Schlüssel aussieht' },
  en: { title: 'Get places suggested', wish: 'Wish (optional)', example: 'For example: by topics of the app',
    sent: 'The agent gets the title, column, labels and planning area of the cards, and titles from the whiteboard. Descriptions are not sent.',
    sentTeam: 'This click sends the title, column, labels and planning area of the cards, and titles from the whiteboard, to {provider}. Descriptions are not sent. The team only sees what you apply.',
    most: 'At most {n} at a time, the newest first.', ask: 'Get a suggestion', busy: 'Sorting the cards…',
    ready: 'The suggestion is ready.', view: 'View the suggestion', nothing: 'No fitting topic found. The cards keep waiting.',
    settled: 'By now the suggestion no longer fits any waiting card.', open: 'Without a clear place, still waiting',
    withheld: 'Not sent because the title looks like a password or a key' },
  fr: { title: 'Demander des places', wish: 'Souhait (facultatif)', example: 'Par exemple : par thème de l’application',
    sent: 'L’agent reçoit le titre, la colonne, les étiquettes et le domaine de planification des cartes, ainsi que des titres du tableau blanc. Les descriptions ne sont pas envoyées.',
    sentTeam: 'Ce clic envoie à {provider} le titre, la colonne, les étiquettes et le domaine de planification des cartes, ainsi que des titres du tableau blanc. Les descriptions ne sont pas envoyées. L’équipe ne voit que ce que vous appliquez.',
    most: '{n} au plus à la fois, les plus récentes d’abord.', ask: 'Obtenir une proposition', busy: 'Tri des cartes…',
    ready: 'La proposition est prête.', view: 'Voir la proposition', nothing: 'Aucun thème adapté trouvé. Les cartes restent en attente.',
    settled: 'La proposition ne correspond plus à aucune carte en attente.', open: 'Sans place claire, toujours en attente',
    withheld: 'Non envoyées, car le titre ressemble à un mot de passe ou à une clé' },
  'zh-CN': { title: '获取位置建议', wish: '愿望（可选）', example: '例如：按应用主题',
    sent: '代理会收到卡片的标题、列、标签和规划领域，以及白板上的标题。不会发送描述。',
    sentTeam: '点击后会将卡片的标题、列、标签和规划领域以及白板上的标题发送给 {provider}。不会发送描述。团队只会看到你应用的内容。',
    most: '每次最多 {n} 张，最新的优先。', ask: '获取建议', busy: '正在整理卡片…',
    ready: '建议已准备好。', view: '查看建议', nothing: '未找到合适的主题。卡片继续等待。',
    settled: '该建议已不再适用于任何等待中的卡片。', open: '没有明确位置，继续等待',
    withheld: '标题看起来像密码或密钥，因此未发送' },
  ru: { title: 'Предложить места', wish: 'Пожелание (необязательно)', example: 'Например: по темам приложения',
    sent: 'Агент получает название, столбец, метки и область планирования карточек, а также названия с холста. Описания не отправляются.',
    sentTeam: 'Этот клик отправит в {provider} название, столбец, метки и область планирования карточек, а также названия с холста. Описания не отправляются. Команда увидит только то, что вы примените.',
    most: 'Не больше {n} за раз, сначала новые.', ask: 'Получить предложение', busy: 'Карточки сортируются…',
    ready: 'Предложение готово.', view: 'Посмотреть предложение', nothing: 'Подходящая тема не найдена. Карточки ждут дальше.',
    settled: 'Предложение больше не подходит ни к одной ожидающей карточке.', open: 'Без ясного места, ждут дальше',
    withheld: 'Не отправлено, потому что название похоже на пароль или ключ' },
} as const;

export function useWhiteboardPlacesText() {
  const language = useUiLanguage();
  return useMemo(() => ({ ...strings[language], most: fill(strings[language].most, { n: String(MAX_SUGGESTED_CARDS) }) }), [language]);
}
