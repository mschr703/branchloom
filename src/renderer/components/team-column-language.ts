import type { LanguagePreference } from '../language';

export const teamColumnText = {
  de: {
    save: 'Für das Team speichern', reset: 'Aktuellen Stand übernehmen',
    changed: 'Die Spalte hat sich geändert. Prüfe den aktuellen Stand, bevor du weiterarbeitest.',
    failure: 'Speichern fehlgeschlagen. Prüfe den Namen, deine Rechte und die Spaltenregeln.',
    offline: 'Spalten lassen sich nur mit Verbindung zum Team ändern.',
    auto: 'Beim Verschieben in diese Spalte kann ein Agent starten. Name und Farbe zu ändern startet keinen Agenten.',
  },
  en: {
    save: 'Save for team', reset: 'Use current settings',
    changed: 'This column has changed. Check the current settings before continuing.',
    failure: 'Couldn’t save. Check the name, your permissions and the column rules.',
    offline: 'Connect to the team to change columns.',
    auto: 'Moving a card here may start an agent. Changing the name or color won’t start one.',
  },
  fr: {
    save: 'Enregistrer pour l’équipe', reset: 'Utiliser les paramètres actuels',
    changed: 'Cette colonne a changé. Vérifiez les paramètres actuels avant de continuer.',
    failure: 'Enregistrement impossible. Vérifiez le nom, vos droits et les règles de la colonne.',
    offline: 'Connectez-vous à l’équipe pour modifier les colonnes.',
    auto: 'Déplacer une carte ici peut lancer un agent. Modifier le nom ou la couleur ne lance aucun agent.',
  },
  'zh-CN': {
    save: '为团队保存', reset: '使用当前设置',
    changed: '此列已更改。请先检查当前设置再继续。',
    failure: '无法保存。请检查列名、权限和列规则。',
    offline: '请连接到团队后再修改列。',
    auto: '将卡片移到此列可能会启动智能体。更改名称或颜色不会启动智能体。',
  },
  ru: {
    save: 'Сохранить для команды', reset: 'Применить текущие настройки',
    changed: 'Столбец изменился. Проверьте текущие настройки, прежде чем продолжить.',
    failure: 'Не удалось сохранить. Проверьте название, свои права и правила столбца.',
    offline: 'Для изменения столбцов подключитесь к команде.',
    auto: 'Перенос карточки сюда может запустить агента. Изменение названия или цвета не запускает агента.',
  },
} satisfies Record<LanguagePreference, Record<string, string>>;
