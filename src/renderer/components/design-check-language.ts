import { phraseBook, type Phrases } from '../phrase-book';

/** Refusals of the main process, by their German wording. */
export const designCheckMessages = {
  'Designdateien: Bis zu {0} Ordner, Endungen oder Muster mit höchstens {1} Zeichen angeben.': ['Design files: enter up to {0} folders, endings or patterns of at most {1} characters.', 'Fichiers de design : indiquez jusqu’à {0} dossiers, extensions ou motifs de {1} caractères au maximum.', '设计文件：最多填写 {0} 个文件夹、扩展名或匹配规则，每个不超过 {1} 个字符。', 'Файлы дизайна: укажите до {0} папок, расширений или шаблонов, каждый не длиннее {1} символов.'],
  'Designprüfung: Zwischen 1 und {0} Dateien und zwischen 1 und {1} Zeilen angeben.': ['Design review: enter between 1 and {0} files and between 1 and {1} lines.', 'Vérification du design : indiquez entre 1 et {0} fichiers et entre 1 et {1} lignes.', '设计检查：请填写 1 到 {0} 个文件和 1 到 {1} 行。', 'Проверка дизайна: укажите от 1 до {0} файлов и от 1 до {1} строк.'],
  'Die Einstellung zur Designprüfung wurde inzwischen geändert. Bitte neu laden.': ['The design review setting has changed in the meantime. Please reload.', 'Le réglage de la vérification du design a changé entre-temps. Veuillez recharger.', '设计检查的设置已被更改。请重新加载。', 'Настройка проверки дизайна уже изменилась. Загрузите её заново.'],
  'Diese Karte gehört zu einem anderen Projekt.': ['This card belongs to another project.', 'Cette carte appartient à un autre projet.', '该卡片属于另一个项目。', 'Эта карточка относится к другому проекту.'],
} as const satisfies Phrases;

export const designCheckText = phraseBook({
  'Designprüfung': ['Design review', 'Vérification du design', '设计检查', 'Проверка дизайна'],
  'Nach der Arbeit liest Branchloom in Git, welche Designdateien eine Karte wirklich geändert hat. Titel und Beschreibung zählen dafür nicht. Von selbst startet nichts.': ['After the work, Branchloom reads in Git which design files a card really changed. Title and description do not count. Nothing starts by itself.', 'Après le travail, Branchloom lit dans Git quels fichiers de design une carte a réellement modifiés. Le titre et la description ne comptent pas. Rien ne démarre tout seul.', '工作完成后，Branchloom 会从 Git 读取卡片实际更改的设计文件。标题和描述不计入。不会自动启动任何操作。', 'После работы Branchloom смотрит в Git, какие файлы дизайна карточка изменила на самом деле. Заголовок и описание не учитываются. Само ничего не запускается.'],
  'Nach größerer Designarbeit': ['After larger design work', 'Après un travail de design plus important', '较大的设计工作完成后', 'После большой работы над дизайном'],
  'Designprüfung vorschlagen': ['Suggest a design review', 'Proposer une vérification du design', '建议进行设计检查', 'Предлагать проверку дизайна'],
  'Nichts vorschlagen': ['Suggest nothing', 'Ne rien proposer', '不提建议', 'Ничего не предлагать'],
  'Als größer zählt Arbeit ab': ['Work counts as larger from', 'Un travail est plus important à partir de', '达到以下数量即为较大的工作', 'Работа считается большой от'],
  'Designdateien': ['Design files', 'Fichiers de design', '设计文件', 'Файлы дизайна'],
  'Geänderte Zeilen': ['Changed lines', 'Lignes modifiées', '更改的行数', 'Изменённые строки'],
  'Beides muss erreicht sein. Ein neues 3D-Modell zählt immer als größer.': ['Both must be reached. A new 3D model always counts as larger.', 'Les deux seuils doivent être atteints. Un nouveau modèle 3D compte toujours comme plus important.', '两项都须达到。新的 3D 模型始终算作较大的工作。', 'Нужно достичь обоих значений. Новая 3D-модель всегда считается большой работой.'],
  'Was als Design zählt': ['What counts as design', 'Ce qui compte comme design', '哪些算作设计', 'Что считается дизайном'],
  'Von selbst erkannt: Stylesheets, HTML, TSX, JSX, Vue, Svelte, Bilder, Schriften, 3D-Modelle und Oberflächen aus Unity, Godot, Xcode und WPF. Bei Lua, C#, Swift, Kotlin, Dart und GDScript nur Dateien in Ordnern wie „ui“, „gui“, „screens“ oder „components“. Tests zählen nicht.': ['Recognized by itself: style sheets, HTML, TSX, JSX, Vue, Svelte, images, fonts, 3D models and interfaces from Unity, Godot, Xcode and WPF. For Lua, C#, Swift, Kotlin, Dart and GDScript only files in folders such as “ui”, “gui”, “screens” or “components”. Tests do not count.', 'Reconnus automatiquement : feuilles de style, HTML, TSX, JSX, Vue, Svelte, images, polices, modèles 3D et interfaces Unity, Godot, Xcode et WPF. Pour Lua, C#, Swift, Kotlin, Dart et GDScript, seulement les fichiers de dossiers comme « ui », « gui », « screens » ou « components ». Les tests ne comptent pas.', '自动识别：样式表、HTML、TSX、JSX、Vue、Svelte、图片、字体、3D 模型，以及 Unity、Godot、Xcode 和 WPF 的界面文件。对于 Lua、C#、Swift、Kotlin、Dart 和 GDScript，仅识别“ui”“gui”“screens”“components”等文件夹中的文件。测试不计入。', 'Распознаются сами: таблицы стилей, HTML, TSX, JSX, Vue, Svelte, изображения, шрифты, 3D-модели и интерфейсы Unity, Godot, Xcode и WPF. Для Lua, C#, Swift, Kotlin, Dart и GDScript — только файлы в папках вроде «ui», «gui», «screens» или «components». Тесты не считаются.'],
  'Zählt außerdem': ['Also counts', 'Compte aussi', '另外计入', 'Также считается'],
  'Zählt nicht': ['Does not count', 'Ne compte pas', '不计入', 'Не считается'],
  'Eine Zeile je Ordner, Endung oder Muster, zum Beispiel {0}': ['One line per folder, ending or pattern, for example {0}', 'Une ligne par dossier, extension ou motif, par exemple {0}', '每行填写一个文件夹、扩展名或匹配规则，例如 {0}', 'По одной папке, расширению или шаблону в строке, например {0}'],
  'Speichern': ['Save', 'Enregistrer', '保存', 'Сохранить'],
  'Verwerfen': ['Discard', 'Abandonner', '放弃', 'Отменить'],
  'Gespeichert': ['Saved', 'Enregistré', '已保存', 'Сохранено'],
  'Einstellung wird geladen …': ['Loading the setting …', 'Chargement du réglage …', '正在加载设置……', 'Загрузка настройки …'],
  'Änderung am Design': ['Design change', 'Modification du design', '设计更改', 'Изменение дизайна'],
  'Änderung wird aus Git gelesen …': ['Reading the change from Git …', 'Lecture de la modification dans Git …', '正在从 Git 读取更改……', 'Чтение изменений из Git …'],
  'Die Änderung wird gelesen, sobald der Agent fertig ist.': ['The change is read as soon as the agent has finished.', 'La modification sera lue dès que l’agent aura terminé.', '智能体完成后将读取更改。', 'Изменения будут прочитаны, когда агент закончит.'],
  'Die Änderung dieser Karte lässt sich nicht aus Git lesen.': ['The change of this card cannot be read from Git.', 'La modification de cette carte ne peut pas être lue dans Git.', '无法从 Git 读取此卡片的更改。', 'Изменения этой карточки не удаётся прочитать из Git.'],
  'Keine Designdateien geändert.': ['No design files changed.', 'Aucun fichier de design modifié.', '没有更改设计文件。', 'Файлы дизайна не изменялись.'],
  '{0} {0|Designdatei|Designdateien} geändert, {1} {1|Zeile|Zeilen}.': ['{0} design {0|file|files} changed, {1} {1|line|lines}.', '{0} {0|fichier de design modifié|fichiers de design modifiés}, {1} {1|ligne|lignes}.', '更改了 {0} 个设计文件，共 {1} 行。', 'Изменено: {0} {0|файл|файла|файлов} дизайна, {1} {1|строка|строки|строк}.'],
  '{0} {0|neues 3D-Modell|neue 3D-Modelle}.': ['{0} new 3D {0|model|models}.', '{0} {0|nouveau modèle 3D|nouveaux modèles 3D}.', '{0} 个新的 3D 模型。', 'Новых 3D-моделей: {0}.'],
  'Eine Designprüfung lohnt sich.': ['A design review is worthwhile.', 'Une vérification du design est utile.', '值得进行设计检查。', 'Стоит проверить дизайн.'],
  'Für so wenig ist keine eigene Designprüfung nötig.': ['Such a small change needs no separate design review.', 'Un changement aussi petit ne nécessite pas de vérification du design.', '改动很小，无需单独进行设计检查。', 'Для такой мелочи отдельная проверка дизайна не нужна.'],
  'Im selben Ordner liegt auch Arbeit, die nicht sicher von dieser Karte stammt.': ['The same folder also holds work that may not come from this card.', 'Le même dossier contient aussi du travail qui ne vient pas forcément de cette carte.', '同一文件夹中还有不确定是否属于此卡片的工作。', 'В той же папке есть работа, которая могла появиться не из этой карточки.'],
  'Frühere Läufe dieser Karte sind hier nicht enthalten.': ['Earlier runs of this card are not included here.', 'Les exécutions précédentes de cette carte ne sont pas comprises ici.', '此处不包含该卡片之前的运行。', 'Более ранние запуски этой карточки здесь не учтены.'],
  'Geänderte Designdateien ansehen': ['Show the changed design files', 'Voir les fichiers de design modifiés', '查看更改的设计文件', 'Показать изменённые файлы дизайна'],
  'und {0} weitere': ['and {0} more', 'et {0} de plus', '以及另外 {0} 个', 'и ещё {0}'],
  'Design vormerken': ['Plan a design review', 'Prévoir le design', '安排设计检查', 'Запланировать проверку дизайна'],
  'Hier nicht nötig': ['Not needed here', 'Pas nécessaire ici', '此处不需要', 'Здесь не нужно'],
  'Für diese Karte ist keine Designprüfung gewünscht.': ['No design review is wanted for this card.', 'Aucune vérification du design n’est souhaitée pour cette carte.', '此卡片不需要设计检查。', 'Для этой карточки проверка дизайна не нужна.'],
  'Wieder vorschlagen': ['Suggest again', 'Proposer de nouveau', '重新建议', 'Снова предлагать'],
}, designCheckMessages);

export const useDesignCheckText = designCheckText.useText;
