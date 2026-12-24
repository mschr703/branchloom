import type { LanguagePreference } from './language';
import { failureText } from './failure-text';
import { teamReports } from './team-reports';

const languages: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];
const reasons: [RegExp, string[]][] = [
  // Nothing answered at all. A team without cloud lives on the owner's device.
  [/^Coordinator is unavailable\.$/, [
    'Der Teamserver ist gerade nicht erreichbar. Läuft er auf dem Gerät des Team-Owners, muss Branchloom dort geöffnet sein.',
    'The team server is not reachable right now. If it runs on the team owner’s device, Branchloom must be open there.',
    'Le serveur d’équipe est injoignable pour le moment. S’il se trouve sur l’appareil du propriétaire, Branchloom doit y être ouvert.',
    '目前无法连接团队服务器。如果它运行在团队所有者的设备上，请确保那里已打开 Branchloom。',
    'Сервер команды сейчас недоступен. Если он работает на устройстве владельца, там должен быть открыт Branchloom.']],
  [/^Hosted team: Coordinator is unavailable\.$/, [
    'Der Teamserver ist gerade nicht erreichbar. Prüfe deine Internetverbindung.',
    'The team server is not reachable right now. Check your internet connection.',
    'Le serveur d’équipe est injoignable pour le moment. Vérifiez votre connexion Internet.',
    '目前无法连接团队服务器。请检查网络连接。', 'Сервер команды сейчас недоступен. Проверьте подключение к интернету.']],
  [/^Coordinator request failed \(HTTP 5\d\d\)\.$/, [
    'Der Teamserver ist gerade nicht erreichbar. Versuch es gleich noch einmal.',
    'The team server is not reachable right now. Try again in a moment.',
    'Le serveur d’équipe est injoignable pour le moment. Réessayez dans un instant.',
    '目前无法连接团队服务器。请稍后重试。', 'Сервер команды сейчас недоступен. Повторите попытку чуть позже.']],
  [/^Team access was revoked/, [
    'Dein Teamzugang ist nicht mehr gültig. Frag den Team-Owner nach einer neuen Einladung.',
    'Your team access is no longer valid. Ask the team owner for a new invitation.',
    'Votre accès à l’équipe n’est plus valable. Demandez une nouvelle invitation au propriétaire.',
    '你的团队访问权限已失效。请向团队所有者索取新邀请。', 'Ваш доступ к команде больше не действует. Попросите у владельца новое приглашение.']],
  [/^Team action is not permitted/, [
    'Dafür hast du in diesem Projekt kein Recht. Frag den Team-Owner oder einen Projekt-Admin.',
    'You do not have the right to do this in this project. Ask the team owner or a project admin.',
    'Vous n’avez pas ce droit dans ce projet. Adressez-vous au propriétaire ou à un administrateur du projet.',
    '你在此项目中没有该权限。请联系团队所有者或项目管理员。', 'В этом проекте у вас нет такого права. Обратитесь к владельцу или администратору проекта.']],
  [/^Team account changed/, [
    'Das Teamkonto auf diesem Gerät hat gewechselt. Öffne das Projekt noch einmal.',
    'The team account on this device has changed. Open the project again.',
    'Le compte d’équipe de cet appareil a changé. Ouvrez à nouveau le projet.',
    '此设备上的团队账户已切换。请重新打开项目。', 'На этом устройстве сменился аккаунт команды. Откройте проект заново.']],
  [/team workspace is not saved on this device/, [
    'Dieser Teamzugang ist auf diesem Gerät nicht gespeichert. Tritt dem Team hier noch einmal bei.',
    'This team access is not saved on this device. Join the team here again.',
    'Cet accès à l’équipe n’est pas enregistré sur cet appareil. Rejoignez à nouveau l’équipe ici.',
    '此设备未保存该团队访问权限。请在此重新加入团队。', 'Этот доступ к команде не сохранён на устройстве. Присоединитесь к команде здесь ещё раз.']],
  [/^Card changed\. Reload/, [
    'Die Karte wurde inzwischen geändert. Lade den aktuellen Stand und entscheide dann neu.',
    'The card has changed in the meantime. Load the current version, then decide again.',
    'La carte a été modifiée entre-temps. Chargez la version actuelle, puis décidez à nouveau.',
    '卡片已被更改。请加载当前版本后再决定。', 'Карточка тем временем изменилась. Загрузите текущую версию и решите заново.']],
  [/^A team member has reserved this card for a run on their device\.$/, [
    'Ein Teammitglied hat diese Karte für einen Lauf auf dem eigenen Gerät reserviert. Warte, bis der Lauf endet.',
    'A team member has reserved this card for a run on their own device. Wait until the run ends.',
    'Un membre de l’équipe a réservé cette carte pour une exécution sur son appareil. Attendez la fin.',
    '一名团队成员已为自己设备上的运行预留此卡片。请等待运行结束。', 'Участник команды занял эту карточку для запуска на своём устройстве. Дождитесь его окончания.']],
  [/^Team card is unavailable\.$/, [
    'Diese Karte ist im Team nicht mehr verfügbar.', 'This card is no longer available in the team.',
    'Cette carte n’est plus disponible dans l’équipe.', '团队中已无法使用此卡片。', 'Эта карточка больше недоступна в команде.']],
  [/^Team card planning is locked by an active run\.$/, [
    'An dieser Karte arbeitet gerade ein Agent. Warte, bis er fertig ist, oder halte die Warteschlange an.',
    'An agent is working on this card right now. Wait until it is done, or pause the queue.',
    'Un agent travaille sur cette carte en ce moment. Attendez qu’il ait terminé ou mettez la file en pause.',
    '有智能体正在处理此卡片。请等待其完成，或暂停队列。', 'Над этой карточкой сейчас работает агент. Дождитесь, пока он закончит, или приостановите очередь.']],
  [/^Team card change is unavailable\.$/, [
    'Diesen Vorschlag gibt es nicht mehr. Lade den aktuellen Stand.', 'This proposal no longer exists. Load the current version.',
    'Cette proposition n’existe plus. Chargez la version actuelle.', '此建议已不存在。请加载当前版本。', 'Этого предложения больше нет. Загрузите текущую версию.']],
  [/^Team card change was already decided\.$/, [
    'Über diesen Vorschlag wurde schon entschieden.', 'This proposal has already been decided.',
    'Une décision a déjà été prise sur cette proposition.', '此建议已有决定。', 'По этому предложению уже принято решение.']],
  [/^Too many pending team card changes\.$/, [
    'Für diese Karte warten schon zu viele Vorschläge. Ein Projekt-Admin muss zuerst darüber entscheiden.',
    'Too many proposals are already waiting for this card. A project admin has to decide on them first.',
    'Trop de propositions attendent déjà pour cette carte. Un administrateur du projet doit d’abord les traiter.',
    '此卡片已有太多待处理的建议。项目管理员需要先处理它们。', 'Для этой карточки уже ждёт слишком много предложений. Сначала их должен рассмотреть администратор проекта.']],
  [/^Team card change contains sensitive content\.$/, [
    'Der Text enthält vermutlich Zugangsdaten. Entferne sie aus dem Vorschlag und aus der Karte.',
    'The text probably contains access data. Remove it from the proposal and from the card.',
    'Le texte contient probablement des identifiants. Retirez-les de la proposition et de la carte.',
    '文本中可能包含访问凭据。请从建议和卡片中将其删除。', 'Текст, вероятно, содержит данные для входа. Удалите их из предложения и из карточки.']],
  [/^The proposing member no longer has planning rights\.$/, [
    'Wer das vorgeschlagen hat, hat hier kein Planungsrecht mehr. Lehne den Vorschlag ab oder ändere die Karte selbst.',
    'Whoever proposed this no longer has the planning right here. Decline the proposal or change the card yourself.',
    'La personne qui a fait cette proposition n’a plus le droit de planification ici. Refusez-la ou modifiez la carte vous-même.',
    '提出此建议的人在此已没有规划权限。请拒绝该建议或自行修改卡片。', 'У автора предложения здесь больше нет права на планирование. Отклоните его или измените карточку сами.']],
  [/^TEAM_MEMBER_GITHUB_MISSING$/, [
    'Dafür ist ein bestätigtes GitHub-Konto nötig. Die Person verbindet es im eigenen Profil unter „GitHub-Konto“.',
    'This needs a confirmed GitHub account. The person connects it in their own profile under “GitHub account”.',
    'Il faut pour cela un compte GitHub confirmé. La personne le connecte dans son profil, sous « Compte GitHub ».',
    '此操作需要已确认的 GitHub 账号。对方可在自己的个人资料中的“GitHub 账号”处关联。',
    'Для этого нужен подтверждённый аккаунт GitHub. Участник подключает его в своём профиле в разделе «Аккаунт GitHub».']],
  [/^TEAM_MEMBER_GITHUB_DIFFERS$/, [
    'Dieses GitHub-Konto ist nicht das, das die Person im Profil bestätigt hat. Nimm das bestätigte Konto.',
    'This is not the GitHub account the person confirmed in their profile. Use the confirmed account.',
    'Ce compte GitHub n’est pas celui que la personne a confirmé dans son profil. Utilisez le compte confirmé.',
    '这不是对方在个人资料中确认的 GitHub 账号。请使用已确认的账号。',
    'Это не тот аккаунт GitHub, который участник подтвердил в профиле. Используйте подтверждённый аккаунт.']],
  [/^Coordinator request failed \((HTTP 4\d\d)\)\.$/, [
    'Der Teamserver hat die Anfrage nicht angenommen ({0}). Lade das Projekt neu und versuche es noch einmal.',
    'The team server did not accept the request ({0}). Reload the project and try again.',
    'Le serveur d’équipe n’a pas accepté la demande ({0}). Rechargez le projet et réessayez.',
    '团队服务器未接受该请求（{0}）。请重新加载项目后再试。', 'Сервер команды не принял запрос ({0}). Перезагрузите проект и повторите попытку.']],
  [/^Team data changed\. Reload before retrying\.$/, [
    'Die Teamdaten haben sich inzwischen geändert. Lade neu und versuche es noch einmal.',
    'The team data has changed in the meantime. Reload and try again.',
    'Les données de l’équipe ont changé entre-temps. Rechargez et réessayez.',
    '团队数据已更改。请重新加载后再试。', 'Данные команды тем временем изменились. Обновите их и повторите попытку.']],
  [/^Team agent worker is unavailable\.$/, [
    'Der Teamserver ist gerade nicht bereit oder kann keinen Agenten starten. Versuch es gleich noch einmal.',
    'The team server is not ready right now or cannot start an agent. Try again in a moment.',
    'Le serveur d’équipe n’est pas prêt ou ne peut pas lancer d’agent pour le moment. Réessayez dans un instant.',
    '团队服务器目前尚未就绪或无法启动智能体。请稍后重试。', 'Сервер команды сейчас не готов или не может запустить агента. Повторите попытку чуть позже.']],
  [/^Selected team manager CLI is unavailable or failed\./, [
    'Der Agent des Team-Managers hat nicht geantwortet. Prüfe auf dem Gerät des Team-Owners seine Anmeldung und das gewählte Modell.',
    'The agent of the team manager did not answer. On the device of the team owner, check its sign-in and the chosen model.',
    'L’agent du gestionnaire d’équipe n’a pas répondu. Sur l’appareil du propriétaire, vérifiez sa connexion et le modèle choisi.',
    '团队管理器的智能体没有回应。请在团队所有者的设备上检查其登录状态和所选模型。',
    'Агент менеджера команды не ответил. Проверьте на устройстве владельца вход в аккаунт агента и выбранную модель.']],
  [/^A team manager reply is already running for this project\.$/, [
    'Der Team-Manager beantwortet in diesem Projekt gerade eine andere Frage. Warte kurz und frag dann noch einmal.',
    'The team manager is answering another question in this project right now. Wait a moment, then ask again.',
    'Le gestionnaire d’équipe répond déjà à une autre question dans ce projet. Attendez un instant, puis reposez la vôtre.',
    '团队管理器正在回答此项目中的另一个问题。请稍等片刻后再提问。',
    'Менеджер команды сейчас отвечает на другой вопрос в этом проекте. Подождите немного и спросите ещё раз.']],
  [/^Daily team manager reply limit reached for this member\.$/, [
    'Du hast dem Team-Manager in den letzten 24 Stunden schon 20 Fragen gestellt. Mehr sind nicht vorgesehen. Frag später noch einmal.',
    'You have already asked the team manager 20 questions in the last 24 hours. That is the limit. Ask again later.',
    'Vous avez déjà posé 20 questions au gestionnaire d’équipe ces dernières 24 heures. C’est la limite. Réessayez plus tard.',
    '你在过去 24 小时内已向团队管理器提出 20 个问题，已达上限。请稍后再提问。',
    'За последние 24 часа вы уже задали менеджеру команды 20 вопросов. Это предел. Спросите позже.']],
  [/^The team manager reply limit is reached\.$/, [
    'In diesem Projekt sind schon 500 Antworten des Team-Managers gespeichert. Mehr passen nicht hinein.',
    'This project already holds 500 replies from the team manager. There is no room for more.',
    'Ce projet contient déjà 500 réponses du gestionnaire d’équipe. Il n’y a plus de place.',
    '此项目已保存 500 条团队管理器回复，无法再添加。',
    'В этом проекте уже сохранено 500 ответов менеджера команды. Больше не помещается.']],
  [/^Model request contains sensitive content\.$/, [
    'In der Frage, im Gespräch oder auf einer Karte stehen vermutlich Zugangsdaten oder ein privater Dateipfad. Es wurde deshalb nichts gespeichert. Entferne die Stelle und versuch es noch einmal.',
    'The question, the conversation or a card probably contains access data or a private file path. That is why nothing was saved. Remove it and try again.',
    'La question, la conversation ou une carte contient probablement des identifiants ou un chemin de fichier privé. Rien n’a donc été enregistré. Retirez ce passage et réessayez.',
    '问题、对话或某张卡片中可能包含访问凭据或私人文件路径，因此未保存任何内容。请将其删除后重试。',
    'В вопросе, переписке или карточке, вероятно, есть данные для входа или личный путь к файлу. Поэтому ничего не сохранено. Удалите это место и повторите попытку.']],
  [/^Team manager is already preparing a brief\.$/, [
    'Der Team-Manager schreibt schon eine Zusammenfassung. Warte, bis sie fertig ist.',
    'The team manager is already writing a summary. Wait until it is ready.',
    'Le gestionnaire d’équipe rédige déjà un résumé. Attendez qu’il soit prêt.',
    '团队管理器正在撰写汇总。请等待其完成。', 'Менеджер команды уже готовит сводку. Дождитесь её завершения.']],
  [/^Team manager returned an invalid answer\./, [
    'Die Antwort des Team-Managers war nicht brauchbar. Versuch es noch einmal.',
    'The answer of the team manager was not usable. Try again.',
    'La réponse du gestionnaire d’équipe était inutilisable. Réessayez.',
    '团队管理器的回答无法使用。请重试。', 'Ответ менеджера команды оказался непригодным. Повторите попытку.']],
  [/^Choose an enabled Codex CLI or Claude Code agent for the team manager\.$/, [
    'Für die Zusammenfassung braucht der Team-Manager einen eingeschalteten Agenten mit Codex oder Claude Code. Der Team-Owner wählt ihn in den Einstellungen des Team-Managers.',
    'For the summary, the team manager needs an enabled Codex or Claude Code agent. The team owner chooses it in the team manager settings.',
    'Pour le résumé, le gestionnaire d’équipe a besoin d’un agent Codex ou Claude Code activé. Le propriétaire le choisit dans les réglages du gestionnaire.',
    '要生成汇总，团队管理器需要一个已启用的 Codex 或 Claude Code 智能体。团队所有者可在团队管理器设置中选择。',
    'Для сводки менеджеру команды нужен включённый агент Codex или Claude Code. Владелец выбирает его в настройках менеджера.']],
  [/^Chosen project knowledge changed\./, [
    'Das gewählte Projektwissen hat sich geändert. Es wurde nichts gestartet. Prüfe die Auswahl und starte dann erneut.',
    'The selected project knowledge has changed. Nothing was started. Check the selection, then start again.',
    'Les connaissances du projet choisies ont changé. Rien n’a été lancé. Vérifiez la sélection, puis relancez.',
    '所选项目知识已更改，未启动任何内容。请检查选择后重新启动。', 'Выбранные знания о проекте изменились. Ничего не запущено. Проверьте выбор и запустите снова.']],
  [/^Coordinator (?:returned|confirmed) (?:an? |duplicate |invalid |unexpected |unrelated |no )/, [
    'Der Teamserver hat unerwartet geantwortet. Prüfe, ob Branchloom hier und beim Team-Owner aktuell ist.',
    'The team server gave an unexpected answer. Check that Branchloom is up to date here and at the team owner.',
    'Le serveur d’équipe a donné une réponse inattendue. Vérifiez que Branchloom est à jour ici et chez le propriétaire.',
    '团队服务器返回了意外的响应。请检查此处和团队所有者的 Branchloom 是否为最新版本。',
    'Сервер команды дал неожиданный ответ. Проверьте, обновлён ли Branchloom здесь и у владельца команды.']],
  [/^Invalid (?:(?:invited )?team|invitation|member|manager|planning|discussion|card event) /, [
    'Diese Angaben passen nicht zum Teamprojekt. Lade neu und prüfe deine Eingabe.',
    'These details do not fit the team project. Reload and check what you entered.',
    'Ces informations ne correspondent pas au projet d’équipe. Rechargez et vérifiez votre saisie.',
    '这些信息与团队项目不符。请重新加载并检查你的输入。',
    'Эти данные не подходят к проекту команды. Обновите данные и проверьте ввод.']],
];

/** Says what a refused or failed team request means. An unknown reason stays as it is, so nothing gets hidden. */
export function teamFailure(reason: unknown, language: LanguagePreference): string {
  const message = failureText(reason);
  if (Object.hasOwn(teamReports, message)) return teamReports[message]![languages.indexOf(language)]!;
  for (const [pattern, texts] of reasons) {
    const match = pattern.exec(message);
    if (match) return texts[languages.indexOf(language)]!.replace('{0}', match[1] ?? '');
  }
  return message;
}
