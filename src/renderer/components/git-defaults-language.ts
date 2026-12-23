import type { LanguagePreference } from '../language';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Git-Vorgaben', 'Git defaults', 'Réglages Git', 'Git 默认设置', 'Настройки Git'],
  hint: ['Gelten für dieses Repository auf diesem Gerät. Andere im Team sehen und ändern sie nicht.', 'Apply to this repository on this device. Others on the team neither see nor change them.',
    'S’appliquent à ce dépôt sur cet appareil. Le reste de l’équipe ne les voit pas et ne les modifie pas.', '适用于此设备上的这个仓库。团队其他成员看不到也不会更改。', 'Действуют для этого репозитория на этом устройстве. Остальные участники их не видят и не меняют.'],
  loading: ['Lese Git-Stand…', 'Reading Git state…', 'Lecture de l’état Git…', '正在读取 Git 状态…', 'Чтение состояния Git…'],
  base: ['Basisbranch', 'Base branch', 'Branche de base', '基础分支', 'Базовая ветка'],
  baseHint: ['Neue Arbeitsordner von Karten starten dort, und der Vergleich in einer Karte bezieht sich darauf. Vorhandene Arbeitsordner bleiben unverändert. Übernommen wird weiterhin in den Branch, der im Projektordner offen ist.',
    'New card folders start there, and the comparison in a card refers to it. Existing folders stay as they are. Work is still integrated into the branch that is open in the project folder.',
    'Les nouveaux dossiers de cartes partent de là, et la comparaison d’une carte s’y réfère. Les dossiers existants restent inchangés. L’intégration se fait toujours dans la branche ouverte dans le dossier du projet.',
    '新的卡片文件夹从这里开始，卡片中的对比也以它为准。已有文件夹保持不变。更改仍会合入项目文件夹中当前打开的分支。',
    'Новые папки карточек начинаются с неё, и сравнение в карточке ведётся с ней. Существующие папки не меняются. Работа по-прежнему переносится в ветку, открытую в папке проекта.'],
  follow: ['Branch im Projektordner, zurzeit {0}', 'Branch in the project folder, currently {0}', 'Branche du dossier du projet, actuellement {0}', '项目文件夹中的分支，当前为 {0}', 'Ветка в папке проекта, сейчас {0}'],
  followNone: ['Stand im Projektordner, zurzeit kein Branch', 'State of the project folder, currently no branch', 'État du dossier du projet, actuellement sans branche', '项目文件夹的状态，当前没有分支', 'Состояние папки проекта, сейчас без ветки'],
  local: ['Auf diesem Gerät', 'On this device', 'Sur cet appareil', '在此设备上', 'На этом устройстве'],
  remote: ['Vom Server abgerufen', 'Fetched from the server', 'Récupérées du serveur', '从服务器获取', 'Полученные с сервера'],
  missingOption: ['{0} (nicht mehr vorhanden)', '{0} (no longer exists)', '{0} (n’existe plus)', '{0}（已不存在）', '{0} (больше не существует)'],
  missing: ['Den Branch {0} gibt es nicht mehr. Wähle einen anderen, sonst startet kein neuer Arbeitsordner.', 'The branch {0} no longer exists. Choose another one, otherwise no new card folder starts.',
    'La branche {0} n’existe plus. Choisis-en une autre, sinon aucun nouveau dossier ne démarre.', '分支 {0} 已不存在。请选择其他分支，否则无法创建新的卡片文件夹。', 'Ветки {0} больше нет. Выберите другую, иначе новые папки карточек не создаются.'],
  own: ['Neue Karten im eigenen Arbeitsordner starten', 'Start new cards in their own work folder', 'Démarrer les nouvelles cartes dans leur propre dossier', '新卡片在各自的工作文件夹中启动', 'Запускать новые карточки в отдельной рабочей папке'],
  ownHint: ['Gilt für Karten, die noch nie gelaufen sind. Alle anderen behalten ihre bisherige Wahl. Du kannst es bei jedem Start ändern.', 'Applies to cards that have never run. All others keep their previous choice. You can change it at every start.',
    'S’applique aux cartes jamais lancées. Les autres gardent leur choix précédent. Tu peux le changer à chaque démarrage.', '适用于从未运行过的卡片。其他卡片保留之前的选择。每次启动时都可以更改。', 'Действует для карточек, которые ещё не запускались. Остальные сохраняют прежний выбор. Его можно менять при каждом запуске.'],
  auto: ['Neue Commits automatisch abrufen', 'Fetch new commits automatically', 'Récupérer automatiquement les nouveaux commits', '自动获取新提交', 'Автоматически получать новые коммиты'],
  autoHint: ['Nur solange Branchloom offen ist. Abrufen ändert keine Datei und keinen eigenen Branch und führt nichts zusammen. Branchloom fragt dabei nicht nach Zugangsdaten.',
    'Only while Branchloom is open. Fetching changes no file and none of your own branches, and merges nothing. Branchloom does not ask for credentials.',
    'Seulement tant que Branchloom est ouvert. La récupération ne modifie aucun fichier ni aucune de tes branches et ne fusionne rien. Branchloom ne demande pas d’identifiants.',
    '仅在 Branchloom 打开时进行。获取不会更改任何文件或你自己的分支，也不会合并。Branchloom 不会要求输入凭据。',
    'Только пока открыт Branchloom. Получение не меняет файлы и ваши ветки и ничего не сливает. Branchloom не запрашивает учётные данные.'],
  cleanup: ['Ordner fertiger Karten automatisch entfernen', 'Remove folders of finished cards automatically', 'Supprimer automatiquement les dossiers des cartes terminées', '自动移除已完成卡片的文件夹', 'Автоматически удалять папки завершённых карточек'],
  cleanupHint: ['Nur wenn dieselbe Prüfung besteht, alle Commits hochgeladen sind und die Karte seit einem Tag ruht. Fertig ist eine Karte, die abgeschlossen oder archiviert ist oder in einer Spalte wie „Done“ oder „Erledigt“ liegt.',
    'Only if the same check passes, all commits have been pushed and the card has rested for a day. A card is finished if it is completed or archived or sits in a column such as “Done”.',
    'Seulement si la même vérification réussit, que tous les commits ont été envoyés et que la carte est au repos depuis un jour. Une carte est terminée si elle est achevée ou archivée, ou si elle se trouve dans une colonne comme « Done ».',
    '仅当通过同样的检查、所有提交都已推送且卡片已闲置一天时。已完成、已归档或位于“Done”之类列中的卡片视为完成。',
    'Только если пройдена та же проверка, все коммиты отправлены на сервер и карточка не использовалась сутки. Завершённой считается карточка, которая выполнена, в архиве или стоит в столбце вроде «Done».'],
  pulls: ['Pull Requests automatisch erneuern', 'Refresh pull requests automatically', 'Actualiser automatiquement les pull requests', '自动刷新拉取请求', 'Автоматически обновлять пул-реквесты'],
  pullsHint: ['Liest den Stand alle zwei Minuten von GitHub, solange die Karte offen ist. Dafür gilt deine Anmeldung in der GitHub CLI.', 'Reads the state from GitHub every two minutes while the card is open. This uses your sign-in in the GitHub CLI.',
    'Lit l’état sur GitHub toutes les deux minutes tant que la carte est ouverte, avec ta connexion dans GitHub CLI.', '卡片打开时每两分钟从 GitHub 读取一次状态，使用你在 GitHub CLI 中的登录。', 'Читает состояние с GitHub каждые две минуты, пока карточка открыта. Используется вход в GitHub CLI.'],
  exception: ['Zusätzlich zeigen, ob für mich eine Ausnahme möglich ist', 'Also show whether an exception is possible for me', 'Indiquer aussi si une exception est possible pour moi', '同时显示我是否可以破例', 'Также показывать, возможно ли для меня исключение'],
  exceptionHint: ['Die Karte sagt weiter „Review fehlt“. Darunter steht dann, ob dein Konto die fehlende Zustimmung übergehen dürfte. An den Regeln ändert das nichts.', 'The card still says “Review missing”. Below it you see whether your account could pass over the missing approval. This changes none of the rules.',
    'La carte indique toujours « Revue manquante ». En dessous, tu vois si ton compte pourrait passer outre l’approbation manquante. Les règles ne changent pas.', '卡片仍显示“缺少评审”。其下方会说明你的账户是否可以跳过缺少的批准。规则不会改变。', 'Карточка по-прежнему сообщает «Нет ревью». Ниже видно, может ли твоя учётная запись обойти отсутствующее одобрение. Правила не меняются.'],
  every: ['Abstand', 'Interval', 'Intervalle', '间隔', 'Интервал'],
  minutes: ['Alle {0} Minuten', 'Every {0} minutes', 'Toutes les {0} minutes', '每 {0} 分钟', 'Каждые {0} минут'],
  hour: ['Jede Stunde', 'Every hour', 'Toutes les heures', '每小时', 'Каждый час'],
  last: ['Zuletzt erfolgreich abgerufen: {0}', 'Last successful fetch: {0}', 'Dernière récupération réussie : {0}', '上次成功获取：{0}', 'Последнее успешное получение: {0}'],
  lastNever: ['Branchloom hat hier noch nichts erfolgreich abgerufen.', 'Branchloom has not fetched anything here successfully yet.', 'Branchloom n’a encore rien récupéré ici avec succès.', 'Branchloom 尚未在此成功获取过内容。', 'Branchloom здесь ещё ничего успешно не получал.'],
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
