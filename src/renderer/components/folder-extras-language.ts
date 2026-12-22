import type { LanguagePreference } from '../language';
import type { ExtraProblem } from '../../shared/worktree-extras';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Zusätzliche Dateien für neue Arbeitsordner', 'Additional files for new card folders', 'Fichiers en plus pour les nouveaux dossiers de cartes', '新卡片文件夹的附加文件', 'Дополнительные файлы для новых папок карточек'],
  hint: ['Was Git ignoriert, fehlt in einem neuen Arbeitsordner. Hier wählst du, was jede neue Karte beim ersten Start zusätzlich bekommt. Vorhandene Arbeitsordner bleiben unverändert.',
    'Whatever Git ignores is missing in a new card folder. Choose here what every new card gets in addition at its first start. Existing folders stay as they are.',
    'Ce que Git ignore manque dans un nouveau dossier. Choisis ici ce que chaque nouvelle carte reçoit en plus au premier démarrage. Les dossiers existants restent inchangés.',
    'Git 忽略的内容不会出现在新的卡片文件夹中。在这里选择每张新卡片首次启动时额外获得的内容。已有文件夹保持不变。',
    'То, что Git игнорирует, отсутствует в новой папке. Выберите, что каждая новая карточка дополнительно получит при первом запуске. Существующие папки не меняются.'],
  choose: ['Hinzufügen', 'Add', 'Ajouter', '添加', 'Добавить'],
  empty: ['Datei oder Ordner wählen', 'Choose a file or folder', 'Choisir un fichier ou un dossier', '选择文件或文件夹', 'Выберите файл или папку'],
  nothing: ['Git ignoriert hier zurzeit nichts, das sich mitnehmen lässt.', 'Git currently ignores nothing here that could be added.', 'Git n’ignore actuellement rien ici qui puisse être ajouté.', 'Git 目前在此没有忽略任何可添加的内容。', 'Git здесь сейчас не игнорирует ничего, что можно добавить.'],
  more: ['Es gibt mehr Einträge, als hier Platz haben. Gezeigt werden die ersten 300.', 'There are more entries than fit here. The first 300 are shown.', 'Il y a plus d’entrées que la place disponible. Les 300 premières sont affichées.', '条目过多，此处仅显示前 300 个。', 'Записей больше, чем помещается. Показаны первые 300.'],
  folders: ['Ordner', 'Folders', 'Dossiers', '文件夹', 'Папки'],
  files: ['Dateien', 'Files', 'Fichiers', '文件', 'Файлы'],
  reading: ['Lese Dateien…', 'Reading files…', 'Lecture des fichiers…', '正在读取文件…', 'Чтение файлов…'],
  one: ['1 Datei, {1}', '1 file, {1}', '1 fichier, {1}', '1 个文件，{1}', '1 файл, {1}'],
  count: ['{0} Dateien, {1}', '{0} files, {1}', '{0} fichiers, {1}', '{0} 个文件，{1}', 'Файлов: {0}, {1}'],
  many: ['Großer Ordner', 'Large folder', 'Grand dossier', '大型文件夹', 'Большая папка'],
  show: ['Dateien ansehen', 'View files', 'Voir les fichiers', '查看文件', 'Показать файлы'],
  sensitive: ['Kann Zugangsdaten enthalten: {0}. Agenten in neuen Arbeitsordnern können das lesen.', 'May contain credentials: {0}. Agents in new card folders can read it.', 'Peut contenir des identifiants : {0}. Les agents des nouveaux dossiers peuvent les lire.', '可能包含凭据：{0}。新卡片文件夹中的代理可以读取。', 'Может содержать учётные данные: {0}. Агенты в новых папках смогут это прочитать.'],
  andMore: ['{0} und {1} weitere', '{0} and {1} more', '{0} et {1} autres', '{0} 以及另外 {1} 个', '{0} и ещё {1}'],
  copy: ['Kopieren', 'Copy', 'Copier', '复制', 'Копировать'],
  link: ['Verknüpfen', 'Link', 'Lier', '链接', 'Связать'],
  copied: ['Kopie', 'Copied', 'Copie', '副本', 'Копия'],
  linked: ['Verknüpft', 'Linked', 'Lié', '已链接', 'Связано'],
  copyMeans: ['Jede neue Karte bekommt eine eigene Kopie vom Stand bei ihrem ersten Start. Änderungen bleiben in der Karte.', 'Every new card gets its own copy as of its first start. Changes stay in the card.', 'Chaque nouvelle carte reçoit sa propre copie, dans l’état de son premier démarrage. Les modifications restent dans la carte.', '每张新卡片在首次启动时获得自己的副本。更改只留在该卡片中。', 'Каждая новая карточка получает собственную копию на момент первого запуска. Изменения остаются в карточке.'],
  linkMeans: ['Alle neuen Karten und der Projektordner teilen sich diesen Ordner. Ändert oder löscht ein Agent dort etwas, gilt das sofort überall.', 'All new cards and the project folder share this folder. If an agent changes or deletes something there, it applies everywhere at once.', 'Toutes les nouvelles cartes et le dossier du projet partagent ce dossier. Si un agent y modifie ou supprime quelque chose, c’est aussitôt valable partout.', '所有新卡片与项目文件夹共用此文件夹。代理在其中的更改或删除会立即在所有位置生效。', 'Все новые карточки и папка проекта используют эту папку совместно. Если агент что-то в ней изменит или удалит, это сразу действует везде.'],
  linkWindows: ['Unter Windows sperrt Branchloom den Arbeitsordner gegen Löschen, solange er Verknüpfungen hat. Wird die Sperre mit Git aufgehoben oder umgangen, löscht „git worktree remove“ auch die Dateien im Projektordner. Kopieren ist sicherer.',
    'On Windows, Branchloom locks the card folder against deletion while it has links. If the lock is lifted or bypassed with Git, “git worktree remove” also deletes the files in the project folder. Copying is safer.',
    'Sous Windows, Branchloom verrouille le dossier de la carte contre la suppression tant qu’il contient des liens. Si ce verrou est levé ou contourné avec Git, « git worktree remove » supprime aussi les fichiers du dossier du projet. Copier est plus sûr.',
    '在 Windows 上，只要卡片文件夹中有链接，Branchloom 就会将其锁定以防删除。如果用 Git 解除或绕过锁定，“git worktree remove”也会删除项目文件夹中的文件。复制更安全。',
    'В Windows Branchloom блокирует папку карточки от удаления, пока в ней есть связи. Если снять или обойти блокировку через Git, «git worktree remove» удалит и файлы в папке проекта. Копировать безопаснее.'],
  remove: ['Entfernen', 'Remove', 'Retirer', '移除', 'Убрать'],
  removeOne: ['{0} entfernen', 'Remove {0}', 'Retirer {0}', '移除 {0}', 'Убрать {0}'],
  without: ['Neue Karten starten ohne diesen Eintrag.', 'New cards start without this entry.', 'Les nouvelles cartes démarrent sans cette entrée.', '新卡片将在没有此条目的情况下启动。', 'Новые карточки запускаются без этой записи.'],
  stops: ['Neue Karten starten erst wieder im eigenen Arbeitsordner, wenn das geklärt ist.', 'New cards start in their own folder again only once this is settled.', 'Les nouvelles cartes ne démarreront dans leur propre dossier qu’une fois ce point réglé.', '解决此问题后，新卡片才能再次在自己的文件夹中启动。', 'Новые карточки снова запустятся в своей папке только после устранения этого.'],
  saved: ['Gespeichert', 'Saved', 'Enregistré', '已保存', 'Сохранено'],
  missing: ['Fehlt zurzeit im Projektordner.', 'Currently missing in the project folder.', 'Absent pour l’instant du dossier du projet.', '当前项目文件夹中缺失。', 'Сейчас отсутствует в папке проекта.'],
  path: ['Liegt nicht in diesem Repository.', 'Is not inside this repository.', 'N’est pas dans ce dépôt.', '不在此仓库中。', 'Находится вне этого репозитория.'],
  'not-ignored': ['Git ignoriert das nicht. Git bringt es selbst mit oder würde es als neu melden.', 'Git does not ignore this. It brings it along itself or would report it as new.', 'Git ne l’ignore pas. Il l’apporte lui-même ou le signalerait comme nouveau.', 'Git 未忽略此项。Git 会自行带上它，或将其报告为新文件。', 'Git это не игнорирует. Он добавит это сам или сообщит как о новом файле.'],
  symlink: ['Ist oder enthält eine Verknüpfung. Branchloom folgt ihr nicht.', 'Is or contains a link. Branchloom does not follow it.', 'Est ou contient un lien. Branchloom ne le suit pas.', '本身是链接或包含链接。Branchloom 不会跟随。', 'Является ссылкой или содержит её. Branchloom по ней не переходит.'],
  repository: ['Enthält ein eigenes Git-Repository und lässt sich nicht kopieren.', 'Contains a Git repository of its own and cannot be copied.', 'Contient son propre dépôt Git et ne peut pas être copié.', '包含独立的 Git 仓库，无法复制。', 'Содержит собственный репозиторий Git, скопировать нельзя.'],
  unreadable: ['Lässt sich nicht vollständig lesen.', 'Cannot be read completely.', 'Ne peut pas être lu entièrement.', '无法完整读取。', 'Не удаётся прочитать полностью.'],
  'too-many': ['Mehr als 200 Dateien. So ein Ordner lässt sich nur verknüpfen.', 'More than 200 files. Such a folder can only be linked.', 'Plus de 200 fichiers. Un tel dossier peut seulement être lié.', '超过 200 个文件。此类文件夹只能链接。', 'Больше 200 файлов. Такую папку можно только связать.'],
  'too-large': ['Größer als 20 MB. So etwas lässt sich nur als Ordner verknüpfen.', 'Larger than 20 MB. This can only be linked as a folder.', 'Plus de 20 Mo. Cela ne peut être lié que sous forme de dossier.', '超过 20 MB。只能以文件夹形式链接。', 'Больше 20 МБ. Это можно связать только как папку.'],
  file: ['Verknüpfen geht nur mit einem Ordner.', 'Only a folder can be linked.', 'Seul un dossier peut être lié.', '只能链接文件夹。', 'Связать можно только папку.'],
  'folder-rule': ['Verknüpfen geht hier nicht, weil die Regel in .gitignore mit einem Schrägstrich endet und nur echte Ordner meint.', 'Linking does not work here because the rule in .gitignore ends with a slash and only covers real folders.', 'Impossible de lier ici : la règle de .gitignore finit par une barre oblique et ne vise que les vrais dossiers.', '此处无法链接，因为 .gitignore 中的规则以斜杠结尾，仅适用于真实文件夹。', 'Связать здесь нельзя: правило в .gitignore заканчивается косой чертой и касается только настоящих папок.'],
} satisfies Record<string, Copy> & Record<ExtraProblem, Copy>;

export type FolderExtrasCopy = (key: keyof typeof copy, ...values: string[]) => string;

export function folderExtrasText(language: LanguagePreference): FolderExtrasCopy {
  const index = order.indexOf(language);
  return (key, ...values) => copy[key][index]!.replace(/\{(\d)\}/g, (_, position: string) => values[Number(position)] ?? '');
}
