import type { LanguagePreference } from '../language';
import type { LocalState, PullRequestHeadline } from '../../shared/card-pull-request';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const headlines = {
  merged: ['Übernommen', 'Merged', 'Fusionnée', '已合并', 'Слит'],
  closed: ['Geschlossen, nicht übernommen', 'Closed without merging', 'Fermée sans fusion', '已关闭，未合并', 'Закрыт без слияния'],
  conflict: ['Konflikt mit {0}', 'Conflict with {0}', 'Conflit avec {0}', '与 {0} 冲突', 'Конфликт с {0}'],
  checksFailed: ['Prüfung fehlgeschlagen', 'Check failed', 'Vérification échouée', '检查失败', 'Проверка не пройдена'],
  changesRequested: ['Änderungen gewünscht', 'Changes requested', 'Modifications demandées', '需要修改', 'Запрошены изменения'],
  draft: ['Entwurf', 'Draft', 'Brouillon', '草稿', 'Черновик'],
  reviewMissing: ['Review fehlt', 'Review missing', 'Revue manquante', '缺少评审', 'Нет ревью'],
  checksRunning: ['Prüfung läuft', 'Checks running', 'Vérification en cours', '正在检查', 'Идёт проверка'],
  checking: ['GitHub prüft noch', 'GitHub is still checking', 'GitHub vérifie encore', 'GitHub 仍在检查', 'GitHub ещё проверяет'],
  behind: ['Hinter {0}', 'Behind {0}', 'En retard sur {0}', '落后于 {0}', 'Отстаёт от {0}'],
  blocked: ['Von GitHub blockiert', 'Blocked by GitHub', 'Bloquée par GitHub', '被 GitHub 阻止', 'Заблокирован GitHub'],
  ready: ['Bereit', 'Ready', 'Prête', '就绪', 'Готов'],
} satisfies Record<PullRequestHeadline, Copy>;

const local = {
  'local-same': ['Der Pull Request enthält den letzten Commit dieser Karte.', 'The pull request contains the latest commit of this card.', 'La pull request contient le dernier commit de cette carte.', '该拉取请求包含此卡片的最新提交。', 'Пул-реквест содержит последний коммит этой карточки.'],
  'local-ahead': ['Im Arbeitsordner liegen Commits, die der Pull Request noch nicht hat.', 'The card folder holds commits that the pull request does not have yet.', 'Le dossier de la carte contient des commits absents de la pull request.', '卡片文件夹中有该拉取请求尚未包含的提交。', 'В папке карточки есть коммиты, которых ещё нет в пул-реквесте.'],
  'local-behind': ['Der Pull Request hat neuere Commits als der Arbeitsordner.', 'The pull request has newer commits than the card folder.', 'La pull request a des commits plus récents que le dossier de la carte.', '该拉取请求的提交比卡片文件夹更新。', 'В пул-реквесте более новые коммиты, чем в папке карточки.'],
  'local-different': ['Arbeitsordner und Pull Request haben unterschiedliche Commits.', 'The card folder and the pull request have different commits.', 'Le dossier de la carte et la pull request ont des commits différents.', '卡片文件夹与该拉取请求的提交不同。', 'В папке карточки и в пул-реквесте разные коммиты.'],
  'local-unknown': ['Den Commit aus dem Pull Request gibt es auf diesem Gerät noch nicht.', 'The commit of the pull request is not on this device yet.', 'Le commit de la pull request n’est pas encore sur cet appareil.', '此设备上还没有该拉取请求的提交。', 'Коммита из пул-реквеста ещё нет на этом устройстве.'],
} satisfies Record<`local-${LocalState}`, Copy>;

const copy = {
  ...headlines, ...local,
  title: ['Pull Request', 'Pull request', 'Pull request', '拉取请求', 'Пул-реквест'],
  hint: ['Nur eine Anzeige von GitHub. Branchloom gibt nichts frei und führt hier nichts zusammen.', 'Only a view of GitHub. Branchloom approves nothing and merges nothing here.', 'Simple affichage de GitHub. Branchloom n’approuve et ne fusionne rien ici.', '仅显示 GitHub 上的状态。Branchloom 不会在此批准或合并任何内容。', 'Только просмотр данных GitHub. Branchloom здесь ничего не одобряет и не сливает.'],
  noRepository: ['Der Projektordner hat kein eindeutiges Repository auf GitHub.', 'The project folder has no unambiguous repository on GitHub.', 'Le dossier du projet n’a pas de dépôt GitHub clairement identifiable.', '项目文件夹没有明确对应的 GitHub 仓库。', 'У папки проекта нет однозначного репозитория на GitHub.'],
  noBranch: ['Diese Karte hat noch keinen eigenen Branch. Du kannst ihr einen Pull Request zuordnen.', 'This card has no branch of its own yet. You can assign a pull request to it.', 'Cette carte n’a pas encore sa propre branche. Tu peux lui associer une pull request.', '此卡片还没有自己的分支。你可以为它指定一个拉取请求。', 'У этой карточки ещё нет своей ветки. Ей можно назначить пул-реквест.'],
  none: ['Zum Branch dieser Karte gibt es in {0} keinen Pull Request unter den zuletzt geänderten.', 'Among the recently changed pull requests in {0}, none belongs to the branch of this card.', 'Parmi les pull requests récemment modifiées dans {0}, aucune ne correspond à la branche de cette carte.', '在 {0} 最近更改的拉取请求中，没有属于此卡片分支的。', 'Среди недавно изменённых пул-реквестов в {0} нет относящегося к ветке этой карточки.'],
  linked: ['Zugeordnet ist #{0}.', '#{0} is assigned.', '#{0} est associée.', '已指定 #{0}。', 'Назначен #{0}.'],
  read: ['Stand abrufen', 'Get status', 'Récupérer l’état', '获取状态', 'Получить состояние'],
  again: ['Neu abrufen', 'Refresh', 'Actualiser', '刷新', 'Обновить'],
  reading: ['Rufe ab…', 'Getting status…', 'Récupération…', '正在获取…', 'Получение…'],
  open: ['Auf GitHub öffnen', 'Open on GitHub', 'Ouvrir sur GitHub', '在 GitHub 上打开', 'Открыть на GitHub'],
  assign: ['Pull Request zuordnen', 'Assign pull request', 'Associer une pull request', '指定拉取请求', 'Назначить пул-реквест'],
  release: ['Zuordnung lösen', 'Remove assignment', 'Dissocier', '取消指定', 'Снять назначение'],
  field: ['Nummer oder Adresse auf GitHub', 'Number or address on GitHub', 'Numéro ou adresse sur GitHub', 'GitHub 上的编号或地址', 'Номер или адрес на GitHub'],
  save: ['Zuordnen', 'Assign', 'Associer', '指定', 'Назначить'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  by: ['#{0} von {1}, {2} nach {3}', '#{0} by {1}, {2} into {3}', '#{0} par {1}, {2} vers {3}', '#{0}，作者 {1}，{2} 合入 {3}', '#{0} от {1}, {2} в {3}'],
  fork: ['Kommt aus {0}, nicht aus diesem Repository.', 'Comes from {0}, not from this repository.', 'Vient de {0}, pas de ce dépôt.', '来自 {0}，而非此仓库。', 'Из {0}, а не из этого репозитория.'],
  about: ['Betroffen: {0}', 'Affected: {0}', 'Concerné : {0}', '涉及：{0}', 'Затронуто: {0}'],
  wantedBy: ['Gewünscht von {0}.', 'Requested by {0}.', 'Demandées par {0}.', '由 {0} 提出。', 'Запросили: {0}.'],
  conflictHint: ['GitHub kann diesen Stand nicht ohne Konflikt zusammenführen.', 'GitHub cannot merge this state without a conflict.', 'GitHub ne peut pas fusionner cet état sans conflit.', 'GitHub 无法在没有冲突的情况下合并此状态。', 'GitHub не может слить это состояние без конфликта.'],
  draftHint: ['Noch nicht zur Prüfung freigegeben.', 'Not marked as ready for review yet.', 'Pas encore marquée comme prête pour la revue.', '尚未标记为可评审。', 'Ещё не отмечен как готовый к ревью.'],
  approvals: ['{0} von {1} nötigen Zustimmungen liegen vor.', '{0} of {1} required approvals are there.', '{0} approbation(s) sur {1} requise(s).', '已获得 {0}/{1} 个必需的批准。', 'Получено одобрений: {0} из {1} нужных.'],
  approvalsNone: ['GitHub verlangt hier keine Zustimmung, es hat aber auch niemand zugestimmt.', 'GitHub requires no approval here, but nobody has approved either.', 'GitHub n’exige aucune approbation ici, mais personne n’a approuvé non plus.', 'GitHub 在此不要求批准，但也没有人批准。', 'GitHub здесь не требует одобрения, но никто его и не дал.'],
  approvalsHidden: ['Wie viele Zustimmungen nötig sind, zeigt GitHub deinem Konto nicht.', 'GitHub does not show your account how many approvals are required.', 'GitHub n’indique pas à ton compte combien d’approbations sont requises.', 'GitHub 未向你的账户显示需要多少个批准。', 'GitHub не показывает твоей учётной записи, сколько одобрений нужно.'],
  approvalsLatest: ['Für den neuesten Commit fehlt die Zustimmung noch.', 'The latest commit still lacks an approval.', 'Il manque encore une approbation pour le dernier commit.', '最新提交仍缺少批准。', 'Для последнего коммита одобрения ещё нет.'],
  checkingHint: ['GitHub berechnet, ob sich der Stand zusammenführen lässt. Ruf ihn gleich noch einmal ab.', 'GitHub is calculating whether this state can be merged. Refresh in a moment.', 'GitHub calcule si cet état peut être fusionné. Actualise dans un instant.', 'GitHub 正在计算此状态能否合并。请稍后刷新。', 'GitHub вычисляет, можно ли слить это состояние. Обнови чуть позже.'],
  behindHint: ['Der Pull Request braucht erst den neuen Stand von {0}.', 'The pull request first needs the new state of {0}.', 'La pull request doit d’abord intégrer le nouvel état de {0}.', '该拉取请求需要先包含 {0} 的最新状态。', 'Пул-реквесту сначала нужно новое состояние {0}.'],
  blockedHint: ['Den Grund siehst du auf GitHub, zum Beispiel offene Anmerkungen.', 'GitHub shows the reason, for example open remarks.', 'La raison est visible sur GitHub, par exemple des remarques ouvertes.', '原因可在 GitHub 上查看，例如未解决的意见。', 'Причина видна на GitHub, например открытые замечания.'],
  readyHint: ['Zustimmung und Prüfungen liegen vor. Übernommen wird auf GitHub.', 'Approval and checks are there. Merging happens on GitHub.', 'L’approbation et les vérifications sont là. La fusion se fait sur GitHub.', '批准和检查均已完成。合并在 GitHub 上进行。', 'Одобрение и проверки есть. Слияние выполняется на GitHub.'],
  possible: ['Für mich mit Ausnahme möglich', 'Possible for me with an exception', 'Possible pour moi avec une exception', '我可以破例通过', 'Для меня возможно в порядке исключения'],
  possibleHint: ['{0} darf die fehlende Zustimmung auf GitHub übergehen. Das ersetzt kein Review.', '{0} may pass over the missing approval on GitHub. That does not replace a review.', '{0} peut passer outre l’approbation manquante sur GitHub. Cela ne remplace pas une revue.', '{0} 可以在 GitHub 上跳过缺少的批准。这不能替代评审。', '{0} может обойти отсутствующее одобрение на GitHub. Это не заменяет ревью.'],
  impossible: ['Für {0} lässt GitHub hier keine Ausnahme zu.', 'GitHub allows {0} no exception here.', 'GitHub n’autorise ici aucune exception pour {0}.', 'GitHub 在此不允许 {0} 破例。', 'GitHub не допускает здесь исключения для {0}.'],
  hidden: ['GitHub zeigt {0} nicht, ob eine Ausnahme möglich ist.', 'GitHub does not show {0} whether an exception is possible.', 'GitHub n’indique pas à {0} si une exception est possible.', 'GitHub 未向 {0} 显示是否可以破例。', 'GitHub не показывает {0}, возможно ли исключение.'],
  approved: ['Zugestimmt: {0}', 'Approved by: {0}', 'Approuvée par : {0}', '已批准：{0}', 'Одобрили: {0}'],
  passed: ['Bestandene Prüfungen: {0}', 'Checks passed: {0}', 'Vérifications réussies : {0}', '通过的检查：{0}', 'Пройдено проверок: {0}'],
  optional: ['Fehlgeschlagen, aber nicht verlangt: {0}', 'Failed but not required: {0}', 'Échouées mais non requises : {0}', '失败但非必需：{0}', 'Не пройдены, но не обязательны: {0}'],
  unsaved: ['Im Arbeitsordner liegen Änderungen, die noch nicht committet sind.', 'The card folder holds changes that are not committed yet.', 'Le dossier de la carte contient des modifications non validées.', '卡片文件夹中有尚未提交的更改。', 'В папке карточки есть незакоммиченные изменения.'],
  at: ['Abgerufen: {0}', 'Read: {0}', 'Récupéré : {0}', '获取时间：{0}', 'Получено: {0}'],
  auto: ['Wird alle zwei Minuten erneuert, solange die Karte offen ist.', 'Refreshed every two minutes while the card is open.', 'Actualisé toutes les deux minutes tant que la carte est ouverte.', '卡片打开时每两分钟刷新一次。', 'Обновляется каждые две минуты, пока карточка открыта.'],
  more: ['{0} und {1} weitere', '{0} and {1} more', '{0} et {1} autres', '{0} 以及另外 {1} 个', '{0} и ещё {1}'],
} satisfies Record<string, Copy>;

export type PullRequestCopy = (key: keyof typeof copy, ...values: string[]) => string;
export function pullRequestText(language: LanguagePreference): PullRequestCopy {
  const index = order.indexOf(language);
  return (key, ...values) => copy[key][index]!.replace(/\{(\d)\}/g, (_, position: string) => values[Number(position)] ?? '');
}
