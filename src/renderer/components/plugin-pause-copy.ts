import type { LanguagePreference } from '../language';

const row = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  title: row('Du bist in diesem Projekt pausiert', 'You are paused in this project', 'Vous êtes en pause dans ce projet', '你在此项目中已暂停', 'В этом проекте вы на паузе'),
  line: row('Es verlangt ein Plugin: {names}. Agenten startest du erst wieder, wenn du es erlaubst.', 'It requires a plugin: {names}. You can start agents again once you allow it.', 'Il exige un plugin : {names}. Vous pourrez relancer des agents après l’avoir autorisé.', '它要求使用插件：{names}。允许后即可重新启动智能体。', 'Он требует плагин: {names}. Запускать агентов можно после того, как вы его разрешите.'),
  look: row('Ansehen', 'View', 'Voir', '查看', 'Посмотреть'),
  heading: row('Dieses Projekt verlangt ein Plugin', 'This project requires a plugin', 'Ce projet exige un plugin', '此项目要求使用插件', 'Этот проект требует плагин'),
  info: row('Lesen, Karten bearbeiten und chatten kannst du weiter. Agenten startest du hier erst wieder, wenn du es erlaubst oder der Owner die Pflicht zurücknimmt.', 'You can still read, edit cards and chat. You start agents here again once you allow it, or once the owner makes it optional.', 'Vous pouvez toujours lire, modifier des cartes et discuter. Vous relancerez des agents ici après l’avoir autorisé, ou si le propriétaire le rend facultatif.', '你仍可阅读、编辑卡片和聊天。在你允许插件或所有者取消要求后，才能在此启动智能体。', 'Читать, менять карточки и писать в чат можно и дальше. Агенты запустятся, когда вы разрешите плагин или владелец снимет требование.'),
  newerApp: row('Dafür brauchst du eine neuere Fassung von Branchloom. Verlangt wird Version {version}.', 'This needs a newer version of Branchloom. Version {version} is required.', 'Il faut une version plus récente de Branchloom. La version {version} est exigée.', '这需要更新版本的 Branchloom。要求版本 {version}。', 'Нужна более новая версия Branchloom. Требуется версия {version}.'),
  blocked: row('Diese Version wurde zurückgezogen. Frag den Owner, ob er die Pflicht zurücknimmt.', 'This version was withdrawn. Ask the owner to make it optional.', 'Cette version a été retirée. Demandez au propriétaire de la rendre facultative.', '此版本已撤回。请让所有者取消要求。', 'Эта версия отозвана. Попросите владельца снять требование.'),
  leave: row('Team verlassen', 'Leave team', 'Quitter l’équipe', '离开团队', 'Выйти из команды'),
  later: row('Später', 'Later', 'Plus tard', '稍后', 'Позже'),
  leaveAsk: row('Team „{team}“ verlassen?', 'Leave the team “{team}”?', 'Quitter l’équipe « {team} » ?', '离开团队“{team}”？', 'Выйти из команды «{team}»?'),
  leaveInfo: row('Du verlierst den Zugang zu allen Projekten dieses Teams. Zurück kommst du nur mit einer neuen Einladung.', 'You lose access to all projects of this team. Only a new invitation brings you back.', 'Vous perdez l’accès à tous les projets de cette équipe. Seule une nouvelle invitation permet de revenir.', '你将失去对该团队所有项目的访问权限，只有新邀请才能重新加入。', 'Вы потеряете доступ ко всем проектам команды. Вернуться можно только по новому приглашению.'),
  left: row('Du hast das Team „{team}“ verlassen.', 'You left the team “{team}”.', 'Vous avez quitté l’équipe « {team} ».', '你已离开团队“{team}”。', 'Вы вышли из команды «{team}».'),
  running: row('Stoppe zuerst deine laufenden Agenten in diesem Team.', 'Stop your running agents in this team first.', 'Arrêtez d’abord vos agents en cours dans cette équipe.', '请先停止你在该团队中运行的智能体。', 'Сначала остановите своих агентов в этой команде.'),
  leaveFailed: row('Der Teamserver hat das nicht bestätigt. Prüfe die Verbindung und versuche es noch einmal.', 'The team server did not confirm this. Check the connection and try again.', 'Le serveur d’équipe n’a pas confirmé. Vérifiez la connexion et réessayez.', '团队服务器未确认。请检查连接后重试。', 'Сервер команды этого не подтвердил. Проверьте соединение и повторите.'),
  failed: row('Das hat nicht geklappt. Versuche es noch einmal.', 'That did not work. Try again.', 'Échec. Réessayez.', '操作失败，请重试。', 'Не получилось. Повторите.'),
};
export const pluginPauseCopy = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
