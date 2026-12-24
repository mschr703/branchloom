import { phraseBook } from '../phrase-book';

export const agentContextPhrases = phraseBook({
  'Für Agenten des Teams': ['For the team’s agents', 'Pour les agents de l’équipe', '供团队的智能体使用', 'Для агентов команды'],
  Projektregeln: ['Project rules', 'Règles du projet', '项目规则', 'Правила проекта'],
  'Dateipfade an Karten': ['File paths on cards', 'Chemins de fichiers sur les cartes', '卡片上的文件路径', 'Пути к файлам в карточках'],
  Laufberichte: ['Run reports', 'Rapports d’exécution', '运行报告', 'Отчёты о запусках'],
  'Inhalt ansehen': ['Show content', 'Voir le contenu', '查看内容', 'Показать содержимое'],
  'Lesen können das nur Mitglieder, die im Projekt Agenten starten dürfen. Von Dateien geht nur der Pfad mit. Deine Antworten an Agenten bleiben auf diesem Gerät.': [
    'Only members who may start agents in the project can read this. Files are named by their path only. Your answers to agents stay on this device.',
    'Seuls les membres autorisés à démarrer des agents dans le projet peuvent lire ces informations. Seul le chemin des fichiers est transmis. Vos réponses aux agents restent sur cet appareil.',
    '只有获准在项目中启动智能体的成员才能阅读这些内容。文件只传送路径。你给智能体的回答会留在此设备上。',
    'Прочитать это могут только участники, которым разрешено запускать агентов в проекте. От файлов передаётся только путь. Ваши ответы агентам остаются на этом устройстве.'],
  'Beim Teilen mitgeben': ['Hand this over as well', 'Transmettre également ces informations', '共享时一并提供', 'Передать вместе с проектом'],
  'Dieser Team-Server nimmt das noch nicht auf. Es bleibt auf diesem Gerät, du kannst es später unter „{0}“ nachreichen.': [
    'This team server cannot take this yet. It stays on this device. You can hand it over later under “{0}”.',
    'Ce serveur d’équipe ne prend pas encore ces informations en charge. Elles restent sur cet appareil. Vous pourrez les transmettre plus tard sous « {0} ».',
    '此团队服务器暂时无法接收这些内容。它们会留在此设备上，你可以稍后在“{0}”中补交。',
    'Этот сервер команды пока не принимает такие данные. Они остаются на этом устройстве, передать их можно позже в разделе «{0}».'],
  'Bleibt hier, weil es im letzten Commit fehlt:': [
    'Stays here because it is missing from the last commit:',
    'Reste ici, car absent du dernier commit :',
    '留在这里，因为不在最近一次提交中：',
    'Остаётся здесь, потому что этого нет в последнем коммите:'],
  'Bleibt hier, weil es nach Zugangsdaten oder einem privaten Pfad aussieht:': [
    'Stays here because it looks like access data or a private path:',
    'Reste ici, car cela ressemble à des identifiants ou à un chemin privé :',
    '留在这里，因为看起来像访问凭据或私人路径：',
    'Остаётся здесь, потому что похоже на данные для входа или личный путь:'],
  'Regel „{0}“': ['Rule “{0}”', 'Règle « {0} »', '规则“{0}”', 'Правило «{0}»'],
  '{0} weitere': ['{0} more', '{0} de plus', '另有 {0} 项', 'Ещё {0}'],
  '{0} {0|älterer Eintrag bleibt|ältere Einträge bleiben} hier, weil sie nicht mehr in die Übertragung passen.': [
    '{0} older {0|entry stays|entries stay} here because the transfer is full.',
    '{0} {0|entrée plus ancienne reste|entrées plus anciennes restent} ici, car le transfert est plein.',
    '传输已满，有 {0} 条较早的内容会留在这里。',
    'Передача заполнена, поэтому здесь {0|остаётся|остаются|остаётся} {0} {0|более старая запись|более старые записи|более старых записей}.'],
  'Das Projekt ist beim Team. Projektregeln, Dateipfade und Laufberichte sind noch auf diesem Gerät. Unter „{0}“ kannst du sie nachreichen.': [
    'The project is with the team. Project rules, file paths and run reports are still on this device. You can hand them over under “{0}”.',
    'Le projet est partagé avec l’équipe. Les règles du projet, les chemins de fichiers et les rapports d’exécution sont encore sur cet appareil. Vous pouvez les transmettre sous « {0} ».',
    '项目已在团队中。项目规则、文件路径和运行报告仍在此设备上。你可以在“{0}”中补交。',
    'Проект уже у команды. Правила проекта, пути к файлам и отчёты о запусках пока на этом устройстве. Передать их можно в разделе «{0}».'],
  'Projekt öffnen': ['Open project', 'Ouvrir le projet', '打开项目', 'Открыть проект'],
  'Ans Team geben': ['Hand over to the team', 'Transmettre à l’équipe', '交给团队', 'Передать команде'],
  'Wird übergeben …': ['Handing over …', 'Transmission en cours …', '正在移交…', 'Передаётся…'],
  'Der Inhalt hat sich geändert. Bitte noch einmal ansehen.': ['The content has changed. Please look at it again.', 'Le contenu a changé. Veuillez le vérifier à nouveau.', '内容已更改。请重新查看。', 'Содержимое изменилось. Просмотрите его ещё раз.'],
  'Für diese Karten gibt es hier keine Projektregeln, Dateipfade oder Laufberichte.': ['There are no project rules, file paths or run reports for these cards here.', 'Aucune règle de projet, aucun chemin de fichier ni rapport d’exécution n’est enregistré ici pour ces cartes.', '这些卡片在此处没有项目规则、文件路径或运行报告。', 'Для этих карточек здесь нет правил проекта, путей к файлам и отчётов о запусках.'],
  'Am {0} ans Team gegeben: {1} {1|Projektregel|Projektregeln}, {2} {2|Dateipfad|Dateipfade} und {3} {3|Laufbericht|Laufberichte}.': [
    'Handed over to the team on {0}: {1} project {1|rule|rules}, {2} file {2|path|paths} and {3} run {3|report|reports}.',
    'Transmis à l’équipe le {0} : {1} {1|règle|règles} de projet, {2} {2|chemin|chemins} de fichier et {3} {3|rapport|rapports} d’exécution.',
    '已于 {0} 交给团队：{1} 条项目规则、{2} 个文件路径和 {3} 份运行报告。',
    'Передано команде {0}: {1} {1|правило|правила|правил} проекта, {2} {2|путь|пути|путей} к файлам и {3} {3|отчёт|отчёта|отчётов} о запусках.'],
  '{0} {0|Eintrag|Einträge} hat der Team-Server nicht übernommen, zum Beispiel weil es die Karte dort nicht mehr gibt.': [
    'The team server did not take {0} {0|entry|entries}, for example because the card no longer exists there.',
    'Le serveur d’équipe n’a pas repris {0} {0|entrée|entrées}, par exemple parce que la carte n’y existe plus.',
    '团队服务器未接收 {0} 条内容，例如因为那里已没有对应的卡片。',
    'Сервер команды не принял {0} {0|запись|записи|записей}, например потому, что карточки там больше нет.'],

  // Files and folders of a card in a hosted project
  'Dateien und Ordner für Agenten': ['Files and folders for agents', 'Fichiers et dossiers pour les agents', '供智能体使用的文件和文件夹', 'Файлы и папки для агентов'],
  'Agenten bekommen nur die Pfade und sehen dort bei Bedarf zuerst nach.': ['Agents get only the paths and look there first if needed.', 'Les agents ne reçoivent que les chemins et consultent d’abord ces emplacements si nécessaire.', '智能体只会收到路径，需要时会先查看这些位置。', 'Агенты получают только пути и при необходимости сначала смотрят там.'],
  'Datei oder Ordner hinzufügen': ['Add file or folder', 'Ajouter un fichier ou un dossier', '添加文件或文件夹', 'Добавить файл или папку'],
  'Pfad im Projekt': ['Path in the project', 'Chemin dans le projet', '项目中的路径', 'Путь в проекте'],
  Hinzufügen: ['Add', 'Ajouter', '添加', 'Добавить'],
  Abbrechen: ['Cancel', 'Annuler', '取消', 'Отмена'],
  Entfernen: ['Remove', 'Retirer', '移除', 'Удалить'],
  Verwerfen: ['Discard', 'Annuler les modifications', '放弃更改', 'Отменить изменения'],
  '„{0}“ entfernen': ['Remove “{0}”', 'Retirer « {0} »', '移除“{0}”', 'Удалить «{0}»'],
  'Für alle speichern': ['Save for everyone', 'Enregistrer pour tous', '为所有人保存', 'Сохранить для всех'],
  'Erneut laden': ['Load again', 'Recharger', '重新加载', 'Загрузить снова'],
  'Bitte einen Pfad innerhalb des Projekts angeben, zum Beispiel docs/plan.md.': ['Please enter a path inside the project, for example docs/plan.md.', 'Indiquez un chemin à l’intérieur du projet, par exemple docs/plan.md.', '请输入项目内的路径，例如 docs/plan.md。', 'Укажите путь внутри проекта, например docs/plan.md.'],
  '„{0}“ gibt es in dem Stand nicht, mit dem Agenten hier starten.': ['“{0}” does not exist in the version agents start from here.', '« {0} » n’existe pas dans l’état à partir duquel les agents démarrent ici.', '智能体在此处启动所用的版本中没有“{0}”。', '«{0}» нет в версии, с которой здесь начинают агенты.'],
  '„{0}“ steht schon in der Liste.': ['“{0}” is already in the list.', '« {0} » figure déjà dans la liste.', '“{0}”已在列表中。', '«{0}» уже есть в списке.'],
  '„{0}“ konnte auf diesem Gerät nicht geprüft werden. Agenten bekommen es nur, wenn es in ihrem Stand liegt.': [
    '“{0}” could not be checked on this device. Agents get it only if their version contains it.',
    '« {0} » n’a pas pu être vérifié sur cet appareil. Les agents ne le reçoivent que si leur état le contient.',
    '无法在此设备上检查“{0}”。只有智能体所用版本中包含它时，智能体才会收到。',
    '«{0}» не удалось проверить на этом устройстве. Агенты получат этот путь, только если он есть в их версии.'],
  'Die Dateien und Ordner dieser Karte konnten nicht geladen werden.': ['The files and folders of this card could not be loaded.', 'Impossible de charger les fichiers et dossiers de cette carte.', '无法加载此卡片的文件和文件夹。', 'Не удалось загрузить файлы и папки этой карточки.'],

  // Rules of a hosted project
  'Eingeschaltete Regeln bekommt jeder Agent, den ein Mitglied hier startet. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen.': [
    'Every agent a member starts here gets the rules that are switched on. Only members who may start agents in the project can read them.',
    'Chaque agent démarré ici par un membre reçoit les règles activées. Seuls les membres autorisés à démarrer des agents dans le projet peuvent les lire.',
    '成员在此处启动的每个智能体都会收到已启用的规则。只有获准在项目中启动智能体的成员才能阅读它们。',
    'Каждый агент, которого запускает здесь участник, получает включённые правила. Прочитать их могут только участники, которым разрешено запускать агентов в проекте.'],
  'Ändern kann sie der Team-Owner.': ['The team owner can change them.', 'Le propriétaire de l’équipe peut les modifier.', '团队所有者可以更改它们。', 'Изменить их может владелец команды.'],
  'Agenten bekommen die ersten {0} eingeschalteten Regeln.': ['Agents get the first {0} rules that are switched on.', 'Les agents reçoivent les {0} premières règles activées.', '智能体会收到前 {0} 条已启用的规则。', 'Агенты получают первые {0} включённых правил.'],
  'Regel hinzufügen': ['Add rule', 'Ajouter une règle', '添加规则', 'Добавить правило'],
  Regeltext: ['Rule text', 'Texte de la règle', '规则内容', 'Текст правила'],
  'An Agenten geben': ['Give to agents', 'Transmettre aux agents', '提供给智能体', 'Передавать агентам'],
  Bearbeiten: ['Edit', 'Modifier', '编辑', 'Изменить'],
  Speichern: ['Save', 'Enregistrer', '保存', 'Сохранить'],
  'Endgültig entfernen': ['Remove permanently', 'Retirer définitivement', '永久移除', 'Удалить навсегда'],
  'Neu laden': ['Reload', 'Recharger', '重新加载', 'Загрузить снова'],
  'Diese Regel gibt es schon.': ['This rule already exists.', 'Cette règle existe déjà.', '此规则已存在。', 'Такое правило уже есть.'],
});

export const useAgentContextText = agentContextPhrases.useText;
