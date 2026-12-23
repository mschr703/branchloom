import type { LanguagePreference } from '../language';

const text = {
  title: ['Agent dieser Karte', 'Agent for this card', 'Agent de cette carte', '此卡片的智能体', 'Агент этой карточки'],
  byColumn: ['Nach Spalte', 'Follow column', 'Selon la colonne', '跟随列', 'По столбцу'],
  fix: ['Agent festlegen', 'Fix an agent', 'Fixer un agent', '固定智能体', 'Закрепить агента'],
  follows: ['Folgt {column}', 'Follows {column}', 'Suit {column}', '跟随 {column}', 'Следует за {column}'],
  fixed: ['Fest an dieser Karte', 'Fixed on this card', 'Fixé sur cette carte', '已固定在此卡片', 'Закреплён за карточкой'],
  fixedShort: ['fest', 'fixed', 'fixé', '固定', 'закреплён'],
  fixedPlace: ['Feste Karte', 'Fixed card', 'Carte fixée', '固定卡片', 'Карточка'],
  unavailable: ['fest, nicht verfügbar', 'fixed, unavailable', 'fixé, indisponible', '固定，不可用', 'закреплён, недоступен'],
  none: ['Für diese Spalte ist kein Agent eingestellt. Wähle einen für den nächsten Lauf oder lege ihn für diese Karte fest.', 'No agent is set for this column. Choose one for the next run or fix one for this card.', 'Aucun agent n’est défini pour cette colonne. Choisissez-en un pour la prochaine exécution ou fixez-en un pour cette carte.', '此列尚未设置智能体。请为下次运行选择一个，或为此卡片固定一个。', 'Для этого столбца агент не задан. Выберите его для следующего запуска или закрепите за карточкой.'],
  replaces: ['Ersetzt {agent} aus „{column}“.', 'Replaces {agent} from “{column}”.', 'Remplace {agent} de « {column} ».', '替代“{column}”的 {agent}。', 'Заменяет {agent} из «{column}».'],
  disabled: ['{agent} ist abgeschaltet. Kein anderer Agent springt ein. Schalte das Profil ein oder wähle neu.', '{agent} is switched off. No other agent takes over. Switch the profile on or choose again.', '{agent} est désactivé. Aucun autre agent ne prend le relais. Activez le profil ou choisissez-en un autre.', '{agent} 已停用，不会有其他智能体代替。请启用该配置或重新选择。', '{agent} отключён. Другой агент его не заменит. Включите профиль или выберите заново.'],
  missing: ['Dieser Agent ist auf diesem Gerät nicht mehr eingerichtet. Kein anderer springt ein. Wähle neu.', 'This agent is no longer set up on this device. No other agent takes over. Choose again.', 'Cet agent n’est plus configuré sur cet appareil. Aucun autre ne prend le relais. Choisissez-en un autre.', '此设备上已没有该智能体，不会有其他智能体代替。请重新选择。', 'Этот агент больше не настроен на устройстве. Другой его не заменит. Выберите заново.'],
  unknown: ['Unbekannter Agent', 'Unknown agent', 'Agent inconnu', '未知智能体', 'Неизвестный агент'],
  hint: ['Gilt in jeder Spalte und startet von selbst nichts. Unabhängige Prüfungen und Schritte mit eigenem Agenten bleiben, wie sie sind.', 'Applies in every column and starts nothing by itself. Independent reviews and steps with their own agent stay as they are.', 'S’applique dans chaque colonne et ne démarre rien tout seul. Les revues indépendantes et les étapes avec leur propre agent restent inchangées.', '适用于每一列，本身不会启动任何任务。独立审查和自带智能体的步骤保持不变。', 'Действует в каждом столбце и сам ничего не запускает. Независимые проверки и шаги со своим агентом не меняются.'],
  nextRun: ['Der laufende Agent bleibt. Die Wahl gilt ab dem nächsten Lauf.', 'The running agent stays. The choice applies from the next run.', 'L’agent en cours reste. Le choix vaut dès la prochaine exécution.', '正在运行的智能体不变，从下次运行起生效。', 'Работающий агент остаётся. Выбор действует со следующего запуска.'],
  team: ['In Teamprojekten folgt die Karte noch ihrer Spalte.', 'In team projects the card still follows its column.', 'Dans les projets d’équipe, la carte suit encore sa colonne.', '在团队项目中，卡片目前仍跟随所在列。', 'В командных проектах карточка пока следует за столбцом.'],
  step: ['Im Ablauf „{flow}“ hat „{column}“ einen eigenen Agenten: {agent}.', 'In the workflow “{flow}”, “{column}” has its own agent: {agent}.', 'Dans le processus « {flow} », « {column} » a son propre agent : {agent}.', '在工作流“{flow}”中，“{column}”有自己的智能体：{agent}。', 'В процессе «{flow}» у «{column}» свой агент: {agent}.'],
  agent: ['Agent', 'Agent', 'Agent', '智能体', 'Агент'],
  choose: ['Agent wählen', 'Choose an agent', 'Choisir un agent', '选择智能体', 'Выберите агента'],
  model: ['Modell', 'Model', 'Modèle', '模型', 'Модель'],
  profileModel: ['Wie im Profil', 'As in the profile', 'Comme dans le profil', '与配置相同', 'Как в профиле'],
  effort: ['Denkstufe', 'Reasoning effort', 'Niveau de réflexion', '推理强度', 'Уровень размышления'],
  modelEffort: ['Vom Modell', 'Set by the model', 'Selon le modèle', '由模型决定', 'По модели'],
  save: ['Festlegen', 'Fix agent', 'Fixer', '固定', 'Закрепить'],
  saveChange: ['Änderung speichern', 'Save change', 'Enregistrer', '保存更改', 'Сохранить'],
  moved: ['„{card}“ behält {agent}. Das ersetzt {other} aus „{column}“.', '“{card}” keeps {agent}. This replaces {other} from “{column}”.', '« {card} » garde {agent}, à la place de {other} de « {column} ».', '“{card}”保留 {agent}，替代“{column}”的 {other}。', '«{card}» сохраняет {agent} вместо {other} из «{column}».'],
  willReplace: ['{agent} ist fest gewählt und ersetzt {other} aus „{column}“.', '{agent} is fixed and replaces {other} from “{column}”.', '{agent} est fixé et remplace {other} de « {column} ».', '{agent} 已固定，将替代“{column}”的 {other}。', '{agent} закреплён и заменит {other} из «{column}».'],
  flowFixed: ['In Schritt {steps} arbeitet der feste Agent der Karte', 'In step {steps}, the fixed agent of the card works', 'À l’étape {steps}, l’agent fixé sur la carte travaille', '第 {steps} 步由卡片的固定智能体执行', 'На шаге {steps} работает закреплённый агент карточки'],
  close: ['Hinweis schließen', 'Dismiss', 'Fermer', '关闭提示', 'Закрыть'],
} as const;

const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

export function cardAgentCopy(language: LanguagePreference) {
  const index = order.indexOf(language);
  return (key: keyof typeof text, values: Record<string, string> = {}): string =>
    text[key][index]!.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
