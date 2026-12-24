import type { LanguagePreference } from '../language';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Git-Vorgaben', 'Git defaults', 'Réglages Git', 'Git 默认设置', 'Настройки Git'],
  cards: ['Neue Karten', 'New cards', 'Nouvelles cartes', '新卡片', 'Новые карточки'],
  commits: ['Neue Commits vom Server', 'New commits from the server', 'Nouveaux commits du serveur', '服务器上的新提交', 'Новые коммиты с сервера'],
  pullRequests: ['Pull Requests', 'Pull requests', 'Pull requests', '拉取请求', 'Пул-реквесты'],
  loading: ['Lese Git-Stand…', 'Reading Git state…', 'Lecture de l’état Git…', '正在读取 Git 状态…', 'Чтение состояния Git…'],
  base: ['Basisbranch', 'Base branch', 'Branche de base', '基础分支', 'Базовая ветка'],
  baseHint: ['Davon gehen neue Arbeitsordner aus, und damit vergleicht jede Karte.', 'New card folders start from it, and every card compares with it.', 'Les nouveaux dossiers en partent, et chaque carte s’y compare.', '新的卡片文件夹从这里开始，每张卡片都与它对比。', 'С неё начинаются новые папки, и с ней сравнивается каждая карточка.'],
  follow: ['Branch im Projektordner, zurzeit {0}', 'Branch in the project folder, currently {0}', 'Branche du dossier du projet, actuellement {0}', '项目文件夹中的分支，当前为 {0}', 'Ветка в папке проекта, сейчас {0}'],
  followNone: ['Stand im Projektordner, zurzeit kein Branch', 'State of the project folder, currently no branch', 'État du dossier du projet, actuellement sans branche', '项目文件夹的状态，当前没有分支', 'Состояние папки проекта, сейчас без ветки'],
  local: ['Auf diesem Gerät', 'On this device', 'Sur cet appareil', '在此设备上', 'На этом устройстве'],
  remote: ['Vom Server abgerufen', 'Fetched from the server', 'Récupérées du serveur', '从服务器获取', 'Полученные с сервера'],
  missingOption: ['{0} (nicht mehr vorhanden)', '{0} (no longer exists)', '{0} (n’existe plus)', '{0}（已不存在）', '{0} (больше не существует)'],
  missing: ['Den Branch {0} gibt es nicht mehr. Wähle einen anderen, sonst startet kein neuer Arbeitsordner.', 'The branch {0} no longer exists. Choose another one, otherwise no new card folder starts.',
    'La branche {0} n’existe plus. Choisis-en une autre, sinon aucun nouveau dossier ne démarre.', '分支 {0} 已不存在。请选择其他分支，否则无法创建新的卡片文件夹。', 'Ветки {0} больше нет. Выберите другую, иначе новые папки карточек не создаются.'],
  own: ['Im eigenen Arbeitsordner starten', 'Start in a work folder of their own', 'Démarrer dans leur propre dossier', '在各自的工作文件夹中启动', 'Запускать в отдельной рабочей папке'],
  ownHint: ['Karten, die schon gelaufen sind, behalten ihre Wahl.', 'Cards that have already run keep their choice.', 'Les cartes déjà lancées gardent leur choix.', '已经运行过的卡片保留原来的选择。', 'Уже запускавшиеся карточки сохраняют свой выбор.'],
  auto: ['Automatisch abrufen', 'Fetch automatically', 'Récupérer automatiquement', '自动获取', 'Получать автоматически'],
  autoHint: ['Ändert keine Datei und keinen eigenen Branch.', 'Changes no file and none of your own branches.', 'Ne modifie aucun fichier ni aucune de tes branches.', '不会更改任何文件或你自己的分支。', 'Не меняет файлы и ваши ветки.'],
  cleanup: ['Ordner fertiger Karten automatisch entfernen', 'Remove folders of finished cards automatically', 'Supprimer automatiquement les dossiers des cartes terminées', '自动移除已完成卡片的文件夹', 'Автоматически удалять папки завершённых карточек'],
  cleanupHint: ['Erst wenn alles hochgeladen ist und die Karte einen Tag ruht.', 'Only once everything has been pushed and the card has rested for a day.', 'Seulement quand tout a été envoyé et que la carte est au repos depuis un jour.', '仅当所有内容都已推送且卡片闲置一天后。', 'Только когда всё отправлено на сервер и карточка не использовалась сутки.'],
  pulls: ['Stand automatisch erneuern', 'Refresh the state automatically', 'Actualiser l’état automatiquement', '自动刷新状态', 'Обновлять состояние автоматически'],
  pullsHint: ['Alle zwei Minuten, solange die Karte offen ist.', 'Every two minutes while the card is open.', 'Toutes les deux minutes tant que la carte est ouverte.', '卡片打开时每两分钟一次。', 'Каждые две минуты, пока карточка открыта.'],
  exception: ['Zeigen, ob für mich eine Ausnahme möglich ist', 'Show whether an exception is possible for me', 'Indiquer si une exception est possible pour moi', '显示我是否可以破例', 'Показывать, возможно ли для меня исключение'],
  exceptionHint: ['An den Regeln auf GitHub ändert das nichts.', 'This changes none of the rules on GitHub.', 'Les règles sur GitHub ne changent pas.', 'GitHub 上的规则不会改变。', 'Правила на GitHub не меняются.'],
  every: ['Abstand', 'Interval', 'Intervalle', '间隔', 'Интервал'],
  minutes: ['Alle {0} Minuten', 'Every {0} minutes', 'Toutes les {0} minutes', '每 {0} 分钟', 'Каждые {0} минут'],
  hour: ['Jede Stunde', 'Every hour', 'Toutes les heures', '每小时', 'Каждый час'],
  last: ['Zuletzt abgerufen: {0}', 'Last fetched: {0}', 'Dernière récupération : {0}', '上次获取：{0}', 'Последнее получение: {0}'],
  lastNever: ['Branchloom hat hier noch nichts abgerufen.', 'Branchloom has not fetched anything here yet.', 'Branchloom n’a encore rien récupéré ici.', 'Branchloom 尚未在此获取过内容。', 'Branchloom здесь ещё ничего не получал.'],
  failed: ['Letzter Versuch {0}: {1}', 'Last attempt {0}: {1}', 'Dernière tentative {0} : {1}', '上次尝试 {0}：{1}', 'Последняя попытка {0}: {1}'],
  next: ['Nächster Versuch: {0}', 'Next attempt: {0}', 'Prochaine tentative : {0}', '下次尝试：{0}', 'Следующая попытка: {0}'],
  now: ['Jetzt abrufen', 'Fetch now', 'Récupérer maintenant', '立即获取', 'Получить сейчас'],
  fetching: ['Rufe ab…', 'Fetching…', 'Récupération…', '正在获取…', 'Получение…'],
  saved: ['Gespeichert', 'Saved', 'Enregistré', '已保存', 'Сохранено'],
  'no-remote': ['Es gibt keinen eindeutigen Server. Wähle einen Basisbranch vom gewünschten Server.', 'There is no unambiguous server. Choose a base branch of the server you want.', 'Aucun serveur ne s’impose. Choisis une branche de base du serveur voulu.', '没有明确的服务器。请选择目标服务器上的基础分支。', 'Сервер определить нельзя. Выберите базовую ветку нужного сервера.'],
  'sign-in': ['Der Server verlangt eine Anmeldung. Rufe einmal im Terminal mit git fetch ab und melde dich dort an.', 'The server asks for a sign-in. Run git fetch once in a terminal and sign in there.', 'Le serveur demande une connexion. Lance une fois git fetch dans un terminal et connecte-toi.', '服务器要求登录。请在终端中运行一次 git fetch 并登录。', 'Сервер требует вход. Один раз выполните git fetch в терминале и войдите там.'],
  program: ['Für die Anmeldung müsste Git ein Programm starten, das ein Fenster öffnen kann. Im Hintergrund macht Branchloom das nicht. Rufe im Terminal mit git fetch ab oder lege dort eine feste Anmeldung fest.',
    'To sign in, Git would have to start a program that can open a window. Branchloom does not do that in the background. Run git fetch in a terminal or set up a fixed sign-in there.',
    'Pour la connexion, Git devrait lancer un programme qui peut ouvrir une fenêtre. Branchloom ne le fait pas en arrière-plan. Lance git fetch dans un terminal ou configures-y une connexion fixe.',
    '登录时 Git 需要启动可能打开窗口的程序。Branchloom 不会在后台这样做。请在终端中运行 git fetch，或在那里设置固定的登录方式。',
    'Для входа Git пришлось бы запустить программу, которая может открыть окно. В фоне Branchloom этого не делает. Выполните git fetch в терминале или настройте там постоянный вход.'],
  offline: ['Der Server ist nicht erreichbar.', 'The server cannot be reached.', 'Le serveur est injoignable.', '无法连接服务器。', 'Сервер недоступен.'],
  'missing-remote': ['Das Repository wurde dort nicht gefunden, oder dein Konto hat keinen Zugriff.', 'The repository was not found there, or your account has no access.', 'Le dépôt est introuvable, ou ton compte n’y a pas accès.', '未找到该仓库，或你的账户没有访问权限。', 'Репозиторий там не найден, или у вашей учётной записи нет доступа.'],
  unknown: ['Git konnte nicht abrufen. Prüfe es im Terminal mit git fetch.', 'Git could not fetch. Check it in a terminal with git fetch.', 'Git n’a pas pu récupérer. Vérifie dans un terminal avec git fetch.', 'Git 无法获取。请在终端中用 git fetch 检查。', 'Git не смог получить данные. Проверьте в терминале командой git fetch.'],
} satisfies Record<string, Copy>;

/** The message without the technical frame Electron puts around it. */
export const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^Error invoking remote method '[\w:-]+':\s*/, '').replace(/^Error:\s*/, '');

export type GitDefaultsCopy = (key: keyof typeof copy, ...values: string[]) => string;

export function gitDefaultsText(language: LanguagePreference): GitDefaultsCopy {
  const index = order.indexOf(language);
  return (key, ...values) => copy[key][index]!.replace(/\{(\d)\}/g, (_, position: string) => values[Number(position)] ?? '');
}
