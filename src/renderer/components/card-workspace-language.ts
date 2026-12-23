import type { LanguagePreference } from '../language';

const text = {
  title: ['Arbeitsumgebung', 'Work environment', 'Environnement de travail', '工作环境', 'Рабочая среда'],
  folder: ['Arbeitsordner', 'Work folder', 'Dossier de travail', '工作文件夹', 'Рабочая папка'],
  own: ['Eigener Ordner', 'Own folder', 'Dossier séparé', '独立文件夹', 'Отдельная папка'],
  project: ['Projektordner', 'Project folder', 'Dossier du projet', '项目文件夹', 'Папка проекта'],
  standard: ['Vorgabe ({value})', 'Default ({value})', 'Par défaut ({value})', '默认（{value}）', 'По умолчанию ({value})'],
  asBefore: ['Wie zuletzt ({value})', 'As last time ({value})', 'Comme la dernière fois ({value})', '与上次相同（{value}）', 'Как в прошлый раз ({value})'],
  base: ['Basisbranch', 'Base branch', 'Branche de base', '基础分支', 'Базовая ветка'],
  missingBranch: ['{base} (fehlt)', '{base} (missing)', '{base} (absente)', '{base}（缺失）', '{base} (нет)'],
  startsNew: ['Beim Start entsteht ein eigener Ordner mit eigenem Branch, ausgehend von {base} ({commit}). Der Projektordner bleibt unberührt. Was dort noch nicht committet ist, fehlt im neuen Ordner.', 'The start creates an own folder with its own branch from {base} ({commit}). The project folder stays untouched. Anything not committed there is missing in the new folder.', 'Le démarrage crée un dossier séparé avec sa propre branche à partir de {base} ({commit}). Le dossier du projet reste intact. Ce qui n’y est pas encore validé manque dans le nouveau dossier.', '启动时会基于 {base}（{commit}）创建带独立分支的独立文件夹。项目文件夹保持不变，其中尚未提交的内容不会出现在新文件夹中。', 'При запуске создаётся отдельная папка со своей веткой от {base} ({commit}). Папка проекта не меняется. Всего, что там ещё не закоммичено, в новой папке не будет.'],
  continues: ['Die Karte arbeitet in ihrem vorhandenen Ordner weiter. Seine Basis bleibt {base}.', 'The card continues in its existing folder. Its base stays {base}.', 'La carte continue dans son dossier existant. Sa base reste {base}.', '卡片继续使用已有的文件夹，其基础仍为 {base}。', 'Карточка продолжает работу в своей папке. Её база остаётся {base}.'],
  inProject: ['Der Agent ändert die Dateien direkt im Projektordner auf {branch}. Gleichzeitig kann dort keine zweite Karte arbeiten.', 'The agent changes the files directly in the project folder on {branch}. No second card can work there at the same time.', 'L’agent modifie les fichiers directement dans le dossier du projet sur {branch}. Aucune autre carte ne peut y travailler en même temps.', '智能体直接修改项目文件夹中 {branch} 上的文件。其他卡片不能同时在那里工作。', 'Агент меняет файлы прямо в папке проекта на {branch}. Другая карточка не может работать там одновременно.'],
  keepsFolder: ['Der eigene Ordner dieser Karte bleibt erhalten, wird aber nicht benutzt.', 'The card’s own folder stays but is not used.', 'Le dossier séparé de cette carte est conservé mais n’est pas utilisé.', '此卡片的独立文件夹会保留，但不会被使用。', 'Отдельная папка этой карточки сохраняется, но не используется.'],
  noBranch: ['dem aktuellen Stand', 'the current state', 'l’état actuel', '当前状态', 'текущем состоянии'],
  baseMissing: ['Den Branch „{base}“ gibt es nicht mehr. Der Start wartet, bis du einen anderen wählst.', 'The branch “{base}” no longer exists. The start waits until you choose another one.', 'La branche « {base} » n’existe plus. Le démarrage attend que vous en choisissiez une autre.', '分支“{base}”已不存在。请选择其他分支后再启动。', 'Ветки «{base}» больше нет. Выберите другую, чтобы запустить.'],
  baseGone: ['Den Branch „{base}“ gibt es nicht mehr. Der Ordner bleibt benutzbar. Wähle einen anderen Branch zum Vergleichen und Aktualisieren.', 'The branch “{base}” no longer exists. The folder stays usable. Choose another branch for comparing and updating.', 'La branche « {base} » n’existe plus. Le dossier reste utilisable. Choisissez une autre branche pour comparer et mettre à jour.', '分支“{base}”已不存在。文件夹仍可使用。请选择其他分支用于比较和更新。', 'Ветки «{base}» больше нет. Папкой можно пользоваться. Выберите другую ветку для сравнения и обновления.'],
  noGit: ['Dieser Projektordner gehört zu keinem Git-Repository. Agenten arbeiten direkt darin.', 'This project folder is not part of a Git repository. Agents work directly in it.', 'Ce dossier de projet ne fait pas partie d’un dépôt Git. Les agents y travaillent directement.', '此项目文件夹不属于 Git 仓库，智能体直接在其中工作。', 'Папка проекта не входит в репозиторий Git. Агенты работают прямо в ней.'],
  noGitOwn: ['Für einen eigenen Ordner fehlt das Git-Repository. Wähle den Projektordner.', 'An own folder needs a Git repository. Choose the project folder.', 'Un dossier séparé nécessite un dépôt Git. Choisissez le dossier du projet.', '独立文件夹需要 Git 仓库。请选择项目文件夹。', 'Для отдельной папки нужен репозиторий Git. Выберите папку проекта.'],
  nextRun: ['Der laufende Agent bleibt, wo er ist. Die Wahl gilt ab dem nächsten Lauf.', 'The running agent stays where it is. The choice applies from the next run.', 'L’agent en cours reste où il est. Le choix vaut dès la prochaine exécution.', '正在运行的智能体位置不变，从下次运行起生效。', 'Работающий агент остаётся на месте. Выбор действует со следующего запуска.'],
  unread: ['Die Arbeitsumgebung ließ sich nicht lesen.', 'The work environment could not be read.', 'Impossible de lire l’environnement de travail.', '无法读取工作环境。', 'Не удалось прочитать рабочую среду.'],
  again: ['Erneut lesen', 'Read again', 'Relire', '重新读取', 'Прочитать снова'],
  moveOwn: ['Der Lauf arbeitet im eigenen Ordner dieser Karte.', 'The run works in this card’s own folder.', 'L’exécution travaille dans le dossier séparé de cette carte.', '本次运行在此卡片的独立文件夹中工作。', 'Запуск работает в отдельной папке этой карточки.'],
  moveProject: ['Der Lauf arbeitet direkt im Projektordner.', 'The run works directly in the project folder.', 'L’exécution travaille directement dans le dossier du projet.', '本次运行直接在项目文件夹中工作。', 'Запуск работает прямо в папке проекта.'],
  flowOwn: ['In Schritt {steps} im eigenen Ordner', 'In step {steps}, in its own folder', 'À l’étape {steps}, dans son dossier séparé', '第 {steps} 步在独立文件夹中', 'На шаге {steps} в отдельной папке'],
} as const;

const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

export function cardWorkspaceCopy(language: LanguagePreference) {
  const index = order.indexOf(language);
  return (key: keyof typeof text, values: Record<string, string> = {}): string =>
    text[key][index]!.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
