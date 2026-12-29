import { teamTerminalMessages, type TeamTerminalEvent } from '../../shared/team-terminal';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';

type Row = Record<LanguagePreference, string>;
const row = (de: string, en: string, fr: string, zh: string, ru: string): Row => ({ de, en, fr, 'zh-CN': zh, ru });

const copy = {
  running: row('läuft', 'running', 'en cours', '正在运行', 'работает'),
  toRunning: row('Zum laufenden Terminal', 'Go to the running terminal', 'Aller au terminal en cours', '前往正在运行的终端', 'К работающему терминалу'),
  exitCode: row('Exit-Code', 'Exit code', 'Code de sortie', '退出代码', 'Код завершения'),
  agentTerminal: row('Interaktives Agententerminal', 'Interactive agent terminal', 'Terminal interactif de l’agent', '智能体交互式终端', 'Интерактивный терминал агента'),
  inputFailed: row('Terminaleingabe fehlgeschlagen', 'Terminal input failed', 'Échec de la saisie dans le terminal', '终端输入失败', 'Не удалось отправить ввод в терминал'),
  leave: row('Mit F6 verlässt du das Terminal.', 'Press F6 to leave the terminal.', 'F6 permet de quitter le terminal.', '按 F6 离开终端。', 'F6 — выйти из терминала.'),
  shell: row('Shell', 'Shell', 'Interpréteur', '命令行', 'Оболочка'),
  localStays: row(
    'Pro Projekt kann ein Terminal laufen. Es läuft weiter, wenn du die Ansicht oder das Projekt wechselst. Der Knopf oben rechts zeigt es an. Nach einem App-Neustart gilt eine unterbrochene Sitzung als fehlgeschlagen und startet nicht von selbst erneut.',
    'Each project can run one terminal. It keeps running when you switch views or projects, and the button at the top right shows it. After an app restart, an interrupted session counts as failed and does not start again by itself.',
    'Chaque projet peut avoir un terminal ouvert. Il continue quand vous changez de vue ou de projet, et le bouton en haut à droite l’indique. Après un redémarrage de l’application, une session interrompue est marquée comme échouée et ne redémarre pas seule.',
    '每个项目可以运行一个终端。切换视图或项目时它会继续运行，右上角的按钮会显示状态。应用重启后，中断的会话会标记为失败，不会自动重新启动。',
    'В каждом проекте может работать один терминал. Он продолжает работать при смене раздела или проекта, это видно на кнопке справа вверху. После перезапуска приложения прерванный сеанс считается неудачным и сам не запускается.'),
  teamTerminal: row('Teamterminal', 'Team terminal', 'Terminal d’équipe', '团队终端', 'Терминал команды'),
  private: row(
    'Nur auf diesem Gerät. Branchloom speichert den Verlauf nicht und teilt ihn nicht im Team.',
    'Only on this device. Branchloom does not save the output or share it with the team.',
    'Uniquement sur cet appareil. Branchloom n’enregistre pas l’historique et ne le partage pas avec l’équipe.',
    '仅限此设备。Branchloom 不会保存终端记录，也不会与团队共享。',
    'Только на этом устройстве. Branchloom не сохраняет вывод и не передаёт его команде.'),
  needsGrant: row(
    'Für das Terminal brauchst du die Freigabe „Agenten starten“. Wende dich dafür an den Team-Owner.',
    'The terminal needs the “Start agents” permission. Ask the team owner for it.',
    'Le terminal nécessite l’autorisation « Lancer des agents ». Demandez-la au propriétaire de l’équipe.',
    '使用终端需要“启动智能体”权限。请联系团队所有者。',
    'Для терминала нужно разрешение «Запускать агентов». Обратитесь к владельцу команды.'),
  checking: row('Berechtigung und Arbeitskopie werden geprüft…', 'Checking access and working copy…', 'Vérification des droits et de la copie de travail…', '正在检查权限和工作副本…', 'Проверка прав и рабочей копии…'),
  folder: row('Lokale Arbeitskopie', 'Local working copy', 'Copie de travail locale', '本地工作副本', 'Локальная рабочая копия'),
  head: row('Lokaler HEAD', 'Local HEAD', 'HEAD local', '本地 HEAD', 'Локальный HEAD'),
  otherBase: row('Abweichende Teambasis', 'Team base differs', 'Base d’équipe différente', '团队基准不同', 'Другая основа команды'),
  confirm: row('In diesem Ordner starten', 'Start in this folder', 'Démarrer dans ce dossier', '在此文件夹中启动', 'Запустить в этой папке'),
  own: row('Eigene Befehle', 'Your own commands', 'Vos propres commandes', '自己的命令', 'Собственные команды'),
  rights: row(
    'Die Shell läuft mit deinen Windows-Rechten. Befehle können auch Dateien außerhalb der Arbeitskopie ändern.',
    'The shell runs with your Windows permissions. Commands can also change files outside the working copy.',
    'L’interpréteur utilise vos droits Windows. Les commandes peuvent aussi modifier des fichiers hors de la copie de travail.',
    '命令行以你的 Windows 权限运行。命令也可能更改工作副本以外的文件。',
    'Оболочка работает с вашими правами Windows. Команды могут менять файлы и вне рабочей копии.'),
  teamStays: row(
    'Das Terminal läuft weiter, wenn du die Ansicht oder das Projekt wechselst. Es endet mit „Stoppen“, beim Abmelden, ohne bestätigten Teamzugriff und wenn du Branchloom schließt. Programme können eigene Protokolle anlegen.',
    'The terminal keeps running when you switch views or projects. It ends when you select “Stop”, sign out, lose confirmed team access or close Branchloom. Programs may write their own logs.',
    'Le terminal continue quand vous changez de vue ou de projet. Il se termine avec « Arrêter », à la déconnexion, sans accès d’équipe confirmé ou à la fermeture de Branchloom. Les programmes peuvent créer leurs propres journaux.',
    '切换视图或项目时终端会继续运行。选择“停止”、退出登录、无法确认团队访问权限或关闭 Branchloom 时，终端会结束。程序可能会自行写入日志。',
    'Терминал продолжает работать при смене раздела или проекта. Он завершится по кнопке «Остановить», при выходе из аккаунта, без подтверждённого доступа к команде и при закрытии Branchloom. Программы могут вести свои журналы.'),
  startFolder: row('Startordner', 'Start folder', 'Dossier de départ', '起始文件夹', 'Начальная папка'),
  cancel: row('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  checkingAgain: row('Arbeitskopie wird nochmals geprüft…', 'Checking the working copy again…', 'Nouvelle vérification de la copie de travail…', '正在再次检查工作副本…', 'Повторная проверка рабочей копии…'),
  stopping: row('Terminal wird beendet…', 'Ending terminal…', 'Fermeture du terminal…', '正在结束终端…', 'Завершение терминала…'),
  waitForExit: row(
    'Warte, bis das Terminal beendet ist, oder wähle einen anderen Arbeitsordner.',
    'Wait for the terminal to close or choose another working folder.',
    'Attendez la fermeture du terminal ou choisissez un autre dossier de travail.',
    '请等待终端关闭，或选择其他工作文件夹。',
    'Дождитесь закрытия терминала или выберите другую рабочую папку.'),
  stopFailed: row('Stopp nicht bestätigt. Bitte erneut stoppen.', 'Stop not confirmed. Please try again.', 'Arrêt non confirmé. Veuillez réessayer.', '尚未确认停止，请重试。', 'Остановка не подтверждена. Повторите попытку.'),
  recheck: row('Erneut prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'),
  openTeam: row('Team öffnen', 'Open team', 'Ouvrir l’équipe', '打开团队', 'Открыть команду'),
  openAgents: row('Agenten öffnen', 'Open agents', 'Ouvrir les agents', '打开智能体', 'Открыть агентов'),
  elsewhere: row('Terminal in einem anderen Projekt', 'Terminal in another project', 'Terminal dans un autre projet', '其他项目中的终端', 'Терминал в другом проекте'),
  elsewhereWhy: row(
    'Dort läuft noch ein Terminal. Auf diesem Gerät kann nur ein Teamterminal laufen.',
    'A terminal is still running there. This device can run one team terminal at a time.',
    'Un terminal y est encore ouvert. Cet appareil ne peut exécuter qu’un terminal d’équipe à la fois.',
    '那里仍有终端在运行。此设备一次只能运行一个团队终端。',
    'Там ещё работает терминал. На этом устройстве может работать только один терминал команды.'),
  openProject: row('Zum Projekt', 'Go to project', 'Aller au projet', '前往项目', 'К проекту'),
} satisfies Record<string, Row>;

export const terminalText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];

const ended: Record<Extract<TeamTerminalEvent, { type: 'ended' }>['reason'], Row> = {
  revoked: row('Das Terminal wurde beendet. Die Berechtigung oder die Arbeitskopie konnte nicht mehr bestätigt werden.', 'The terminal was ended. Your access or the working copy could no longer be confirmed.', 'Le terminal a été fermé. Vos droits ou la copie de travail n’ont plus pu être confirmés.', '终端已结束。无法再确认你的权限或工作副本。', 'Терминал завершён. Не удалось подтвердить права или рабочую копию.'),
  expired: row('Die Vorschau ist abgelaufen. Prüfe den Ordner erneut.', 'The preview has expired. Check the folder again.', 'L’aperçu a expiré. Vérifiez à nouveau le dossier.', '预览已过期，请重新检查文件夹。', 'Срок предпросмотра истёк. Проверьте папку снова.'),
  failed: row('Die lokale Shell wurde mit einem Fehler beendet oder konnte nicht gestartet werden.', 'The local shell ended with an error or could not start.', 'L’interpréteur local s’est terminé avec une erreur ou n’a pas pu démarrer.', '本地命令行出错结束或无法启动。', 'Локальная оболочка завершилась с ошибкой или не запустилась.'),
  exited: row('Die Shell wurde beendet.', 'The shell has exited.', 'L’interpréteur s’est terminé.', '命令行已退出。', 'Оболочка завершена.'),
  stopped: row('Das Terminal wurde gestoppt.', 'The terminal was stopped.', 'Le terminal a été arrêté.', '终端已停止。', 'Терминал остановлен.'),
};
export function teamTerminalEnd(language: LanguagePreference, reason: keyof typeof ended, exitCode: number | null) {
  return ended[reason][language] + (exitCode === null ? '' : ` · ${copy.exitCode[language]} ${exitCode}`);
}

const teamProblems: Record<keyof typeof teamTerminalMessages, Row> = {
  access: row(teamTerminalMessages.access, 'Team access and the permission to start agents must be confirmed.', 'L’accès à l’équipe et l’autorisation de lancer des agents doivent être confirmés.', '必须确认团队访问权限和启动智能体的权限。', 'Нужно подтвердить доступ к команде и право запускать агентов.'),
  checkout: row(teamTerminalMessages.checkout, 'Under Agents, choose a local Git working copy for this team project.', 'Dans Agents, choisissez une copie de travail Git locale pour ce projet d’équipe.', '请在“智能体”中为此团队项目选择本地 Git 工作副本。', 'В разделе «Агенты» выберите локальную рабочую копию Git для этого проекта.'),
  changed: row(teamTerminalMessages.changed, 'The preview is out of date. Check the working folder again.', 'L’aperçu n’est plus à jour. Vérifiez à nouveau le dossier de travail.', '预览已过时，请重新检查工作文件夹。', 'Предпросмотр устарел. Проверьте рабочую папку снова.'),
  start: row(teamTerminalMessages.start, 'The local shell could not start. The terminal requires Windows.', 'L’interpréteur local n’a pas pu démarrer. Le terminal nécessite Windows.', '无法启动本地命令行。终端需要 Windows。', 'Не удалось запустить локальную оболочку. Терминалу нужна Windows.'),
  active: row(teamTerminalMessages.active, 'A team terminal is already running.', 'Un terminal d’équipe est déjà ouvert.', '已有团队终端正在运行。', 'Терминал команды уже работает.'),
  input: row(teamTerminalMessages.input, 'Terminal input can contain 1 to 4096 characters.', 'Une saisie peut contenir de 1 à 4096 caractères.', '终端输入可包含 1 到 4096 个字符。', 'Ввод может содержать от 1 до 4096 символов.'),
  resize: row(teamTerminalMessages.resize, 'Invalid terminal size.', 'Taille de terminal non valide.', '终端尺寸无效。', 'Недопустимый размер терминала.'),
  closed: row(teamTerminalMessages.closed, 'The terminal session has ended.', 'La session du terminal est terminée.', '终端会话已结束。', 'Сеанс терминала завершён.'),
  failed: row(teamTerminalMessages.failed, 'The local terminal session could not be confirmed.', 'La session locale du terminal n’a pas pu être confirmée.', '无法确认本地终端会话。', 'Не удалось подтвердить локальный сеанс терминала.'),
};
export type TeamTerminalProblem = keyof typeof teamProblems;
/** Never shows an unknown detail from the local process or the connection. */
export function teamTerminalProblem(reason: unknown): TeamTerminalProblem {
  const text = reason instanceof Error ? reason.message : String(reason);
  return (Object.keys(teamTerminalMessages) as TeamTerminalProblem[]).find(key => text.endsWith(teamTerminalMessages[key])) ?? 'failed';
}
export const teamProblemText = (language: LanguagePreference, problem: TeamTerminalProblem) => teamProblems[problem][language];

const localProblems = [
  row('Das Befehlsterminal unterstützt derzeit Windows.', 'The command terminal currently supports Windows.', 'Le terminal de commandes prend actuellement en charge Windows.', '命令终端目前仅支持 Windows。', 'Терминал команд пока работает только в Windows.'),
  row('PowerShell wurde nicht gefunden.', 'PowerShell was not found.', 'PowerShell est introuvable.', '未找到 PowerShell。', 'PowerShell не найден.'),
  row('cmd.exe wurde nicht gefunden.', 'cmd.exe was not found.', 'cmd.exe est introuvable.', '未找到 cmd.exe。', 'cmd.exe не найден.'),
  row('Zuerst die laufende Arbeitsrunde im Workflow beenden.', 'Finish the running workflow round first.', 'Terminez d’abord le cycle en cours dans le flux de travail.', '请先结束工作流中正在运行的轮次。', 'Сначала завершите текущий цикл процесса.'),
  row('Das Prozessende ist noch nicht bestätigt.', 'The end of an earlier process is not confirmed yet.', 'La fin d’un processus précédent n’est pas encore confirmée.', '尚未确认先前进程已结束。', 'Завершение предыдущего процесса ещё не подтверждено.'),
  row('Projektwarteschlange zuerst pausieren, bevor das Befehlsterminal startet.', 'Pause the project queue before starting the terminal.', 'Suspendez la file du projet avant d’ouvrir le terminal.', '启动终端前请先暂停项目队列。', 'Перед запуском терминала приостановите очередь проекта.'),
  row('Für diese Karte ist kein Worktree gespeichert.', 'No worktree is saved for this card.', 'Aucune copie de travail n’est enregistrée pour cette carte.', '此卡片没有保存的工作树。', 'Для этой карточки нет сохранённой рабочей копии.'),
  row('Auf dieser Karte läuft noch ein Agent.', 'An agent is still running on this card.', 'Un agent travaille encore sur cette carte.', '此卡片上仍有智能体在运行。', 'На этой карточке ещё работает агент.'),
  row('Im Projekt läuft bereits ein Befehlsterminal.', 'A terminal is already running in this project.', 'Un terminal est déjà ouvert dans ce projet.', '此项目中已有终端在运行。', 'В проекте уже работает терминал.'),
  row('Terminal läuft nicht.', 'The terminal is not running.', 'Le terminal n’est pas en cours d’exécution.', '终端未运行。', 'Терминал не работает.'),
];
/** Known messages follow the app language. Anything else stays readable in the original. */
export function localTerminalProblem(language: LanguagePreference, reason: unknown) {
  const text = (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': /u, '').replace(/^Error: /u, '');
  return localProblems.find(problem => problem.de === text)?.[language] ?? shownFailure(language, text);
}
