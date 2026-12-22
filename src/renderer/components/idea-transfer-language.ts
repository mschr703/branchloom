import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  heading: line('Letzte Übernahme zurücknehmen', 'Take back the last transfer', 'Annuler le dernier transfert', '撤回上次转移', 'Отменить последний перенос'),
  last: line('Zuletzt ins Board übernommen', 'Last transferred to the board', 'Dernier transfert vers le tableau', '最近转移到看板', 'Последний перенос на доску'),
  undo: line('Zurücknehmen', 'Take back', 'Annuler le transfert', '撤回', 'Вернуть'),
  effect: line('Diese Karten verschwinden vom Board. Ihre Notizen sind danach wieder offen, mit Text, Thema und Priorität.',
    'These cards leave the board. Their notes are open again afterwards, with text, topic and priority.',
    'Ces cartes quittent le tableau. Leurs notes sont ensuite de nouveau ouvertes, avec texte, thème et priorité.',
    '这些卡片将从看板中移除。对应的笔记会重新变为待处理，并保留文本、主题和优先级。',
    'Эти карточки исчезнут с доски. Их заметки снова станут открытыми, с текстом, темой и приоритетом.'),
  back: line('Zurück in den Ideenraum', 'Back to Ideas', 'Retour dans Idées', '返回“想法”', 'Обратно в «Идеи»'),
  stay: line('Bleiben auf dem Board', 'Stay on the board', 'Restent sur le tableau', '保留在看板上', 'Остаются на доске'),
  edited: line('seitdem geändert', 'changed since then', 'modifiée depuis', '之后已更改', 'изменена с тех пор'),
  used: line('hat schon Verlauf oder Verknüpfungen', 'already has history or links', 'a déjà un historique ou des liens', '已有历史记录或关联', 'уже есть история или связи'),
  needed: line('Grundlage für eine Karte, die bleibt', 'basis for a card that stays', 'base d’une carte qui reste', '是保留卡片的前置任务', 'основа для карточки, которая остаётся'),
  cancel: line('Abbrechen', 'Cancel', 'Fermer', '取消', 'Отмена'),
  done: line('Wieder offen', 'Open again', 'De nouveau ouvertes', '已重新打开', 'Снова открыты'),
  showOpen: line('Offene Notizen zeigen', 'Show open notes', 'Afficher les notes ouvertes', '显示待处理笔记', 'Показать открытые заметки'),
};

export const ideaTransferText = (language: LanguagePreference) => (key: keyof typeof labels): string => labels[key][language];
