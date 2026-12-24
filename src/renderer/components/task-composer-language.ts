import { CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE, CARD_FILE } from '../../shared/new-card';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { teamFailure } from '../team-failure';

const copy = {
  heading: ['Neue Karte', 'New card', 'Nouvelle carte', '新建卡片', 'Новая карточка'],
  close: ['Schließen, Entwurf behalten', 'Close and keep the draft', 'Fermer et garder le brouillon', '关闭并保留草稿', 'Закрыть, сохранив черновик'],
  title: ['Titel', 'Title', 'Titre', '标题', 'Название'],
  titleMissing: ['Gib der Karte einen Titel.', 'Give the card a title.', 'Donnez un titre à la carte.', '请为卡片填写标题。', 'Укажите название карточки.'],
  description: ['Beschreibung', 'Description', 'Description', '描述', 'Описание'],
  descriptionHint: ['Was soll am Ende da sein? Was ist zu beachten?', 'What should exist in the end? What matters on the way?', 'Quel est le résultat attendu ? À quoi faut-il veiller ?', '最终要得到什么？需要注意什么？', 'Что должно получиться? Что важно учесть?'],
  write: ['Schreiben', 'Write', 'Écrire', '编写', 'Текст'],
  preview: ['Vorschau', 'Preview', 'Aperçu', '预览', 'Просмотр'],
  mode: ['Ansicht der Beschreibung', 'Description view', 'Affichage de la description', '描述视图', 'Вид описания'],
  empty: ['Noch keine Beschreibung.', 'No description yet.', 'Pas encore de description.', '暂无描述。', 'Описания пока нет.'],
  readers: ['Die Beschreibung lesen alle Mitglieder, die hier Agenten starten dürfen. Titel und Priorität sieht das ganze Projektteam.',
    'Members who may start agents here can read the description. The whole project team sees title and priority.',
    'La description est lisible par les membres autorisés à lancer des agents ici. Toute l’équipe du projet voit le titre et la priorité.',
    '有权在此启动智能体的成员可以阅读描述。整个项目团队都能看到标题和优先级。',
    'Описание читают участники, которым здесь разрешено запускать агентов. Название и приоритет видит вся команда проекта.'],
  readersLabels: ['Die Beschreibung lesen Mitglieder, die hier Agenten starten dürfen. Titel, Priorität und freigegebene Labels sieht das ganze Projektteam.',
    'Members who may start agents here can read the description. The whole project team sees title, priority and shared labels.',
    'La description est lisible par les membres autorisés à lancer des agents ici. Toute l’équipe du projet voit le titre, la priorité et les étiquettes partagées.',
    '有权在此启动智能体的成员可以阅读描述。整个项目团队都能看到标题、优先级和已共享的标签。',
    'Описание читают участники, которым здесь разрешено запускать агентов. Название, приоритет и общие метки видит вся команда проекта.'],
  notReader: ['Eine Beschreibung schreiben und lesen hier nur Mitglieder, die Agenten starten dürfen.',
    'Only members who may start agents can write and read a description here.',
    'Seuls les membres autorisés à lancer des agents peuvent rédiger et lire une description ici.',
    '此处只有有权启动智能体的成员才能编写和阅读描述。', 'Писать и читать описание здесь могут только участники, которым разрешено запускать агентов.'],
  files: ['Dateien', 'Files', 'Fichiers', '文件', 'Файлы'],
  chooseFiles: ['Dateien auswählen', 'Choose files', 'Choisir des fichiers', '选择文件', 'Выбрать файлы'],
  dropHint: ['Oder hierher ziehen, Bildschirmfotos mit Strg+V einfügen.', 'Or drop them here, paste screenshots with Ctrl+V.', 'Ou déposez-les ici, collez les captures avec Ctrl+V.', '也可拖放到此处，或用 Ctrl+V 粘贴截图。', 'Или перетащите сюда, снимки экрана вставляйте через Ctrl+V.'],
  dropHere: ['Hier ablegen', 'Drop here', 'Déposer ici', '拖放到此处', 'Отпустите здесь'],
  filesLocal: ['Nur auf diesem Gerät. Agenten bekommen die Dateien nicht von allein.', 'Only on this device. Agents do not receive the files by themselves.', 'Uniquement sur cet appareil. Les agents ne reçoivent pas les fichiers d’eux-mêmes.', '仅保存在此设备上。智能体不会自动获得这些文件。', 'Только на этом устройстве. Агенты не получают файлы автоматически.'],
  filesShared: ['Nur auf diesem Gerät. Dein Team sieht sie nicht, und Agenten bekommen sie nicht von allein.', 'Only on this device. Your team does not see them, and agents do not receive them by themselves.', 'Uniquement sur cet appareil. Votre équipe ne les voit pas et les agents ne les reçoivent pas d’eux-mêmes.', '仅保存在此设备上。你的团队看不到这些文件，智能体也不会自动获得它们。', 'Только на этом устройстве. Команда их не видит, агенты не получают их автоматически.'],
  filesTeam: ['Dateien lassen sich in Teamaufgaben noch nicht anhängen. Es wurde nichts übertragen.', 'Files cannot be attached to team tasks yet. Nothing was transferred.', 'Il n’est pas encore possible de joindre des fichiers aux tâches d’équipe. Rien n’a été transféré.', '团队任务暂不支持附加文件。没有传输任何内容。', 'Прикреплять файлы к командным задачам пока нельзя. Ничего не передано.'],
  removeFile: ['„{0}“ entfernen', 'Remove “{0}”', 'Retirer « {0} »', '移除“{0}”', 'Убрать «{0}»'],
  closedType: ['Öffnen ist für diesen Dateityp gesperrt', 'Opening is blocked for this file type', 'L’ouverture est bloquée pour ce type de fichier', '此文件类型禁止打开', 'Открытие этого типа файлов запрещено'],
  fileKind: ['„{0}“ ist keine lesbare Datei. Ordner lassen sich nicht anhängen.', '“{0}” is not a readable file. Folders cannot be attached.', '« {0} » n’est pas un fichier lisible. Les dossiers ne peuvent pas être joints.', '“{0}”不是可读取的文件。无法附加文件夹。', '«{0}» не является читаемым файлом. Папки прикреплять нельзя.'],
  fileImage: ['Aus der Zwischenablage lassen sich nur Bilder einfügen (PNG, JPEG, GIF oder WebP).', 'Only images can be pasted from the clipboard (PNG, JPEG, GIF or WebP).', 'Seules des images peuvent être collées (PNG, JPEG, GIF ou WebP).', '只能从剪贴板粘贴图片（PNG、JPEG、GIF 或 WebP）。', 'Из буфера обмена можно вставлять только изображения (PNG, JPEG, GIF или WebP).'],
  fileSize: ['Das eingefügte Bild ist größer als 10 MB. Speichere es als Datei und wähle sie aus.', 'The pasted image is larger than 10 MB. Save it as a file and choose that file.', 'L’image collée dépasse 10 Mo. Enregistrez-la dans un fichier, puis choisissez-le.', '粘贴的图片超过 10 MB。请先存为文件再选择。', 'Вставленное изображение больше 10 МБ. Сохраните его в файл и выберите этот файл.'],
  fileMany: ['Mehr als 20 Dateien an einer Aufgabe sind nicht möglich.', 'A task can have at most 20 files.', 'Une tâche peut avoir 20 fichiers au maximum.', '每个任务最多 20 个文件。', 'К задаче можно прикрепить не более 20 файлов.'],
  fileGone: ['„{0}“ ist nicht mehr da. Entferne die Datei oder wähle sie neu aus.', '“{0}” is no longer there. Remove the file or choose it again.', '« {0} » n’existe plus. Retirez le fichier ou choisissez-le à nouveau.', '“{0}”已不存在。请移除或重新选择该文件。', 'Файла «{0}» больше нет. Уберите его или выберите заново.'],
  fileUnknown: ['Die Dateiauswahl ist nicht mehr gültig. Entferne die Dateien und wähle sie neu aus.', 'The chosen files are no longer valid. Remove them and choose them again.', 'Les fichiers choisis ne sont plus valables. Retirez-les et choisissez-les à nouveau.', '所选文件已失效。请移除后重新选择。', 'Выбранные файлы больше недействительны. Уберите их и выберите заново.'],
  execution: ['Ausführung', 'Execution', 'Exécution', '执行', 'Выполнение'],
  executionLocal: ['Anlegen startet keinen Agenten. Agent, Modell und eigenen Arbeitsordner wählst du beim Start auf der Karte. Eine reine Planungskarte braucht nichts davon.',
    'Creating the task starts no agent. You choose agent, model and a separate work folder when you start it from the card. A planning card needs none of this.',
    'La création ne lance aucun agent. Vous choisissez l’agent, le modèle et un dossier de travail séparé au lancement, depuis la carte. Une simple carte de planification n’en a pas besoin.',
    '创建任务不会启动智能体。从卡片启动时再选择智能体、模型和独立的工作文件夹。纯计划卡片不需要这些。',
    'Создание задачи не запускает агента. Агента, модель и отдельную рабочую папку вы выбираете при запуске из карточки. Для карточки планирования это не нужно.'],
  executionTeam: ['Anlegen startet keinen Agenten. Wer die Aufgabe startet, wählt Agent und Arbeitsordner auf dem eigenen Gerät. Eine reine Planungskarte braucht beides nicht.',
    'Creating the task starts no agent. Whoever starts it chooses the agent and work folder on their own device. A planning card needs neither.',
    'La création ne lance aucun agent. La personne qui la lance choisit l’agent et le dossier de travail sur son propre appareil. Une simple carte de planification n’en a pas besoin.',
    '创建任务不会启动智能体。由启动任务的人在自己的设备上选择智能体和工作文件夹。纯计划卡片不需要这些。',
    'Создание задачи не запускает агента. Агента и рабочую папку выбирает на своём устройстве тот, кто запускает задачу. Для карточки планирования это не нужно.'],
  columnAgent: ['Agent dieser Spalte', 'Agent of this column', 'Agent de cette colonne', '此列的智能体', 'Агент этого столбца'],
  noAgent: ['Nicht eingestellt', 'Not set', 'Non défini', '未设置', 'Не задан'],
  folder: ['Projektordner', 'Project folder', 'Dossier du projet', '项目文件夹', 'Папка проекта'],
  queueRuns: ['Die Warteschlange läuft. In „{0}“ kann ein Agent mit dieser Aufgabe beginnen, sobald sie angelegt ist.', 'The queue is running. In “{0}” an agent may start on this task as soon as it is created.', 'La file est en cours. Dans « {0} », un agent peut commencer cette tâche dès sa création.', '队列正在运行。任务创建在“{0}”后，智能体可能会立即开始处理。', 'Очередь работает. В «{0}» агент может взяться за задачу сразу после создания.'],
  more: ['Mehr angeben', 'Add details', 'Ajouter des détails', '填写更多', 'Указать подробнее'],
  discard: ['Entwurf verwerfen', 'Discard draft', 'Abandonner le brouillon', '放弃草稿', 'Удалить черновик'],
  discardQuestion: ['Entwurf verwerfen?', 'Discard the draft?', 'Abandonner le brouillon ?', '放弃草稿？', 'Удалить черновик?'],
  keep: ['Weiter bearbeiten', 'Keep editing', 'Continuer', '继续编辑', 'Продолжить'],
  confirmDiscard: ['Verwerfen', 'Discard', 'Abandonner', '放弃', 'Удалить'],
  failed: ['Nicht angelegt: {0}', 'Not created: {0}', 'Non créée : {0}', '未创建：{0}', 'Не создано: {0}'],
  protected: ['Die Beschreibung enthält etwas, das wie ein Zugang oder ein geschützter Wert aussieht. Entferne es, bevor du die Aufgabe mit dem Team teilst. Es wurde nichts gesendet.',
    'The description contains something that looks like a credential or a protected value. Remove it before you share the task with the team. Nothing was sent.',
    'La description contient un élément qui ressemble à un identifiant ou à une valeur protégée. Retirez-le avant de partager la tâche avec l’équipe. Rien n’a été envoyé.',
    '描述中包含疑似凭据或受保护的内容。与团队共享任务前请先删除。没有发送任何内容。',
    'В описании есть что-то похожее на учётные данные или защищённое значение. Уберите это, прежде чем делиться задачей с командой. Ничего не отправлено.'],
  tooLarge: ['Der Teamserver nimmt eine so lange Beschreibung noch nicht an. Kürze sie oder lege die Aufgabe erst ohne Beschreibung an.',
    'The team server does not accept such a long description yet. Shorten it, or create the task without a description first.',
    'Le serveur d’équipe n’accepte pas encore une description aussi longue. Raccourcissez-la ou créez d’abord la tâche sans description.',
    '团队服务器暂不接受这么长的描述。请缩短描述，或先创建不带描述的任务。',
    'Сервер команды пока не принимает такое длинное описание. Сократите его или сначала создайте задачу без описания.'],
} satisfies Record<string, [string, string, string, string, string]>;

const index = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const;
export const taskComposerText = (language: LanguagePreference) => (key: keyof typeof copy, first = '') =>
  copy[key][index[language]].replace('{0}', () => first);

/** Says what stopped a file or the creation. An unknown reason stays readable instead of being hidden. */
export function taskFailure(reason: unknown, language: LanguagePreference, file = ''): string {
  const t = taskComposerText(language), text = failureText(reason);
  return text === CARD_FILE.kind ? t('fileKind', file) : text === CARD_FILE.image ? t('fileImage') : text === CARD_FILE.size ? t('fileSize') :
    text === CARD_FILE.many ? t('fileMany') : text === CARD_FILE.unknown ? t('fileUnknown') :
    text.startsWith(CARD_FILE.gone) ? t('fileGone', text.slice(CARD_FILE.gone.length)) :
    text === CARD_DETAILS_PROTECTED ? t('protected') : text === CARD_DETAILS_TOO_LARGE ? t('tooLarge') : t('failed', teamFailure(text, language));
}
