import type { AnswerLanguage } from './answer-language';

/** What the comparison of a card with the project reports, see reviewCardWorktree. The app shows it on the card, in the bar for adopting a result and in the draft. */
export const gitComparisonLines = {
  'Git verwendet Ersatzobjekte. Prüfe die Projekthistorie vor der Übernahme.': ['Git uses replacement objects. Check the project history before adopting the result.', 'Git utilise des objets de remplacement. Vérifiez l’historique du projet avant l’intégration.', 'Git 使用了替换对象。请在集成前检查项目历史。', 'Git использует объекты замены. Проверьте историю проекта перед переносом.'],
  'Ziel-Checkout hat keinen aktiven Branch.': ['The target checkout has no active branch.', 'Le checkout cible n’a pas de branche active.', '目标检出没有活动分支。', 'В целевой рабочей копии нет активной ветки.'],
  'Worktree hat nicht committete Änderungen.': ['The worktree has uncommitted changes.', 'Le worktree contient des modifications sans commit.', '工作树中有未提交的更改。', 'В рабочем дереве есть изменения без коммита.'],
  'Keine neuen Commits im Worktree.': ['There are no new commits in the worktree.', 'Il n’y a aucun nouveau commit dans le worktree.', '工作树中没有新提交。', 'В рабочем дереве нет новых коммитов.'],
  'In dieser Karte ist noch ein Git-Konflikt offen.': ['This card still has an open Git conflict.', 'Cette carte a encore un conflit Git ouvert.', '此卡片仍有未解决的 Git 冲突。', 'В этой карточке ещё есть неразрешённый конфликт Git.'],
  'Branches sind auseinander gelaufen; nur Fast-Forward ist erlaubt.': ['The branches have diverged. Only fast-forward is allowed.', 'Les branches ont divergé. Seul le fast-forward est autorisé.', '分支已分叉，只允许快进合并。', 'Ветки разошлись. Разрешён только fast-forward.'],
  'Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.': ['An agent is still running on this card or in the target checkout.', 'Un agent est encore en cours sur cette carte ou dans le checkout cible.', '此卡片或目标检出中仍有智能体在运行。', 'На этой карточке или в целевой рабочей копии ещё работает агент.'],
  'Im Worktree läuft bereits ein Git-Vorgang.': ['A Git operation is already running in the worktree.', 'Une opération Git est déjà en cours dans le worktree.', '工作树中已有 Git 操作在进行。', 'В рабочем дереве уже выполняется операция Git.'],
  'Im Ziel-Checkout läuft bereits ein Git-Vorgang.': ['A Git operation is already running in the target checkout.', 'Une opération Git est déjà en cours dans le checkout cible.', '目标检出中已有 Git 操作在进行。', 'В целевой рабочей копии уже выполняется операция Git.'],
  'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben.': ['The result would overwrite your own changes in the project folder.', 'Le résultat écraserait vos propres modifications dans le dossier du projet.', '该结果会覆盖你在项目文件夹中的更改。', 'Результат перезапишет ваши собственные изменения в папке проекта.'],
} as const satisfies Record<string, readonly [string, string, string, string]>;

/** The draft for a pull request by its German wording: English, French, Chinese, Russian. Card text, paths and commits are only ever values. */
export const prDraftLines = {
  ...gitComparisonLines,
  'Änderung': ['Change', 'Modification', '更改', 'Изменение'],
  Ausgangspunkt: ['Starting point', 'Point de départ', '起点', 'Исходное состояние'],
  'Karte: {0}': ['Card: {0}', 'Carte : {0}', '卡片：{0}', 'Карточка: {0}'],
  'Quelle: {0} bei {1}': ['Source: {0} at {1}', 'Source : {0} à {1}', '来源：{0}，位于 {1}', 'Источник: {0} на {1}'],
  'Ziel: {0} bei {1}': ['Target: {0} at {1}', 'Cible : {0} à {1}', '目标：{0}，位于 {1}', 'Цель: {0} на {1}'],
  '{0} Commit(s) voraus.': ['Commits ahead: {0}.', 'Commits d’avance : {0}.', '领先 {0} 个提交。', 'Опережает на коммитов: {0}.'],
  '{0} Commit(s) voraus, {1} zurück; Branches sind divergiert.': ['Commits ahead: {0}, behind: {1}. The branches have diverged.', 'Commits d’avance : {0}, de retard : {1}. Les branches ont divergé.', '领先 {0} 个提交，落后 {1} 个。分支已分叉。', 'Опережает на коммитов: {0}, отстаёт на: {1}. Ветки разошлись.'],
  Kartenauftrag: ['Card task', 'Tâche de la carte', '卡片任务', 'Задание карточки'],
  'Kein Kartenauftrag hinterlegt.': ['No task is saved on the card.', 'Aucune tâche enregistrée sur la carte.', '卡片上没有填写任务。', 'В карточке нет задания.'],
  Commits: ['Commits', 'Commits', '提交', 'Коммиты'],
  '… {0} weitere Commit(s) nicht aufgeführt.': ['… Further commits not listed: {0}.', '… Autres commits non listés : {0}.', '……另有 {0} 个提交未列出。', '… Другие коммиты не перечислены: {0}.'],
  'Geänderte Dateien': ['Changed files', 'Fichiers modifiés', '已更改的文件', 'Изменённые файлы'],
  '… {0} weitere Datei(en) nicht aufgeführt.': ['… Further files not listed: {0}.', '… Autres fichiers non listés : {0}.', '……另有 {0} 个文件未列出。', '… Другие файлы не перечислены: {0}.'],
  'Keine Datei im Vergleich ermittelt.': ['The comparison found no file.', 'La comparaison n’a trouvé aucun fichier.', '比较中没有发现文件。', 'Сравнение не нашло файлов.'],
  'Prüfungen': ['Checks', 'Vérifications', '检查', 'Проверки'],
  'Automatisierte Tests: noch nicht für diesen PR-Entwurf nachgewiesen.': ['Automated tests: no evidence for this pull request draft yet.', 'Tests automatisés : aucune preuve pour ce brouillon de pull request à ce jour.', '自动化测试：尚无针对此拉取请求草稿的证明。', 'Автоматические тесты: для этого черновика пул-реквеста ещё не подтверждены.'],
  'Code-Review: noch nicht für diesen PR-Entwurf nachgewiesen.': ['Code review: no evidence for this pull request draft yet.', 'Revue de code : aucune preuve pour ce brouillon de pull request à ce jour.', '代码审查：尚无针对此拉取请求草稿的证明。', 'Ревью кода: для этого черновика пул-реквеста ещё не подтверждено.'],
  'Lokale Browser-QA an dieser Karte (Dev-Server-Auslieferung **nicht an diesen Commit gebunden**):': ['Local browser QA on this card (what the dev server delivered is **not tied to this commit**):', 'Tests locaux du navigateur sur cette carte (le contenu servi par le serveur de développement **n’est pas lié à ce commit**) :', '此卡片的本地浏览器测试（开发服务器提供的内容**未与此提交绑定**）：', 'Локальная проверка в браузере для этой карточки (выдача сервера разработки **не привязана к этому коммиту**):'],
  'URL nicht lesbar': ['URL not readable', 'URL illisible', 'URL 无法读取', 'URL не читается'],
  'Screenshot nur lokal in Branchloom': ['screenshot only locally in Branchloom', 'capture uniquement en local dans Branchloom', '截图仅保存在本地 Branchloom', 'снимок только локально в Branchloom'],
  'Checkout-Gitstand nicht erfasst': ['Git state of the checkout not recorded', 'état Git du checkout non enregistré', '未记录检出的 Git 状态', 'состояние Git рабочей копии не записано'],
  'Checkout-Gitstand nicht prüfbar': ['Git state of the checkout could not be checked', 'état Git du checkout invérifiable', '无法检查检出的 Git 状态', 'состояние Git рабочей копии нельзя проверить'],
  'Checkout-HEAD wechselte während der QA': ['HEAD of the checkout changed during the QA', 'le HEAD du checkout a changé pendant le test', '测试期间检出的 HEAD 发生了变化', 'HEAD рабочей копии сменился во время проверки'],
  'Checkout mit nicht committeten Änderungen': ['checkout with uncommitted changes', 'checkout avec des modifications sans commit', '检出中有未提交的更改', 'рабочая копия с изменениями без коммита'],
  'Karten-Worktree bei {0} sauber beobachtet': ['card worktree seen clean at {0}', 'worktree de la carte observé propre à {0}', '观察到卡片工作树在 {0} 处无改动', 'рабочее дерево карточки было чистым на {0}'],
  'QA-Checkout stimmt nicht mit dem PR-Quell-HEAD überein': ['QA checkout does not match the source HEAD of the pull request', 'le checkout testé ne correspond pas au HEAD source de la pull request', '测试所用检出与 拉取请求的来源 HEAD 不一致', 'проверенная рабочая копия не совпадает с исходным HEAD пул-реквеста'],
  'Lokale Browser-QA: kein gespeicherter Bericht an dieser Karte.': ['Local browser QA: no saved report on this card.', 'Tests locaux du navigateur : aucun rapport enregistré sur cette carte.', '本地浏览器测试：此卡片没有已保存的报告。', 'Локальная проверка в браузере: у этой карточки нет сохранённого отчёта.'],
  'Hinweis: Der Worktree hat nicht committete Änderungen. Sie sind nicht Teil dieses Entwurfs.': ['Note: The worktree has uncommitted changes. They are not part of this draft.', 'Remarque : le worktree contient des modifications sans commit. Elles ne font pas partie de ce brouillon.', '注意：工作树中有未提交的更改。它们不属于此草稿。', 'Примечание: в рабочем дереве есть изменения без коммита. В этот черновик они не входят.'],
  'Merge-Status: {0}': ['Merge status: {0}', 'État de la fusion : {0}', '合并状态：{0}', 'Состояние слияния: {0}'],
} as const satisfies Record<string, readonly [string, string, string, string]>;

type Line = keyof typeof prDraftLines;
const column = { en: 0, fr: 1, 'zh-CN': 2, ru: 3 } as const satisfies Record<Exclude<AnswerLanguage, 'de'>, number>;

export function prDraftIn(language: AnswerLanguage) {
  const wording = (key: Line) => language === 'de' ? key : prDraftLines[key][column[language]];
  return {
    line: (key: Line, ...values: (string | number)[]) => wording(key).replace(/\{(\d)\}/g, (_, index) => String(values[Number(index)])),
    /** A report this list does not know stays as it came. */
    report: (text: string) => Object.hasOwn(prDraftLines, text) ? wording(text as Line) : text,
  };
}
