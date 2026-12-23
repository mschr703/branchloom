import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { coreMessage } from './idea-tools-problem';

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
  sharedEffect: line('Diese Karten verschwinden für alle vom Board. Trello-Ideen sind danach wieder offen, Boxen auf dem Whiteboard wieder Entwürfe.',
    'These cards leave the board for everyone. Trello ideas are open again afterwards, and whiteboard boxes are drafts again.',
    'Ces cartes quittent le tableau pour tout le monde. Les idées Trello sont ensuite de nouveau ouvertes et les blocs du tableau blanc redeviennent des brouillons.',
    '这些卡片将从所有人的看板中移除。之后 Trello 创意会重新变为待处理，白板上的方框会恢复为草稿。',
    'Эти карточки исчезнут с холста для всех. Идеи из Trello снова станут открытыми, а блоки на холсте снова станут черновиками.'),
  back: line('Zurück in den Ideenraum', 'Back to Ideas', 'Retour dans Idées', '返回“想法”', 'Обратно в «Идеи»'),
  stay: line('Bleiben auf dem Board', 'Stay on the board', 'Restent sur le tableau', '保留在看板上', 'Остаются на доске'),
  edited: line('seitdem geändert', 'changed since then', 'modifiée depuis', '之后已更改', 'изменена с тех пор'),
  used: line('hat schon Verlauf oder Verknüpfungen', 'already has history or links', 'a déjà un historique ou des liens', '已有历史记录或关联', 'уже есть история или связи'),
  needed: line('Grundlage für eine Karte, die bleibt', 'basis for a card that stays', 'base d’une carte qui reste', '是保留卡片的前置任务', 'основа для карточки, которая остаётся'),
  source: line('Box auf dem Whiteboard fehlt', 'its whiteboard box is gone', 'son bloc du tableau blanc n’existe plus', '白板上的方框已不存在', 'блока на холсте больше нет'),
  cancel: line('Abbrechen', 'Cancel', 'Fermer', '取消', 'Отмена'),
  done: line('Wieder offen', 'Open again', 'De nouveau ouvertes', '已重新打开', 'Снова открыты'),
  changed: line('An den Karten hat sich etwas geändert. Bitte erneut prüfen.', 'Something about the cards has changed. Please check again.',
    'Les cartes ont changé. Vérifiez de nouveau.', '卡片已发生变化，请重新检查。', 'Карточки изменились. Проверьте ещё раз.'),
  locked: line('Im Projekt läuft gerade etwas oder es ist angehalten. Es wurde nichts zurückgenommen.', 'The project is running or on hold. Nothing was taken back.',
    'Le projet est en cours d’exécution ou suspendu. Rien n’a été annulé.', '项目正在运行或已暂停。未撤回任何内容。', 'Проект сейчас выполняется или приостановлен. Ничего не отменено.'),
  denied: line('Dafür fehlt dir das Recht. Es wurde nichts zurückgenommen.', 'You do not have the right to do this. Nothing was taken back.',
    'Vous n’avez pas ce droit. Rien n’a été annulé.', '你没有此权限。未撤回任何内容。', 'У вас нет на это права. Ничего не отменено.'),
  unanswered: line('Der Teamserver hat nicht bestätigt. Die Liste zeigt den aktuellen Stand.', 'The team server did not confirm. The list shows the current state.',
    'Le serveur d’équipe n’a pas confirmé. La liste montre l’état actuel.', '团队服务器未确认。列表显示的是当前状态。', 'Сервер команды не подтвердил действие. Список показывает текущее состояние.'),
  showOpenIdeas: line('Offene Ideen zeigen', 'Show open ideas', 'Afficher les idées ouvertes', '显示待处理创意', 'Показать открытые идеи'),
  showOpen: line('Offene Notizen zeigen', 'Show open notes', 'Afficher les notes ouvertes', '显示待处理笔记', 'Показать открытые заметки'),
};

export const ideaTransferText = (language: LanguagePreference) => (key: keyof typeof labels): string => labels[key][language];

/** The device explains a refusal in German, the team server with a fixed English sentence. Neither may appear in another language. */
export function ideaTransferProblem(reason: unknown, language: LanguagePreference, shared: boolean): string {
  const message = coreMessage(reason), t = ideaTransferText(language);
  if (/^An den Karten|^Team data changed/.test(message)) return t('changed');
  if (shared) return t(/locked by an active run/.test(message) ? 'locked' : /not permitted|access was revoked/.test(message) ? 'denied' : 'unanswered');
  return language !== 'de' && /^Warteschlange|angehalten/.test(message) ? t('locked') : shownFailure(language, message);
}
