import type { StartPackageReceipt, StartPartId, StartPartInfo } from '../../shared/start-package';
import { languageLocale, type LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

export const startPhrases = phraseBook({
  'Der Agent bekommt: {0} · {1} Zeichen': ['The agent receives: {0} · {1} characters', 'L’agent reçoit : {0} · {1} caractères', '智能体将收到：{0} · {1} 个字符', 'Агент получит: {0} · символов: {1}'],
  'Vorschau wird gelesen…': ['Reading the preview…', 'Lecture de l’aperçu…', '正在读取预览…', 'Предпросмотр загружается…'],
  'Ohne vollständige Vorschau lässt sich nicht prüfen, welche Regeln der Agent erhält.': [
    'Without a full preview, you cannot verify which rules the agent will receive.',
    'Sans aperçu complet, impossible de vérifier quelles règles l’agent recevra.',
    '没有完整预览，无法确认智能体将收到哪些规则。',
    'Без полного предпросмотра нельзя проверить, какие правила получит агент.',
  ],
  'Fassung {0}': ['Version {0}', 'Version {0}', '版本 {0}', 'Версия {0}'],
  Auftrag: ['task', 'consignes', '任务', 'задание'],
  '{0} {0|Kriterium|Kriterien}': ['{0} {0|criterion|criteria}', '{0} {0|critère|critères}', '{0} 项标准', '{0} {0|критерий|критерия|критериев}'],
  '{0} {0|Vorgängerkarte|Vorgängerkarten}': ['{0} {0|prerequisite card|prerequisite cards}', '{0} {0|carte prérequise|cartes prérequises}', '{0} 张前置卡片', '{0} {0|предшествующая карточка|предшествующие карточки|предшествующих карточек}'],
  '{0} {0|Datei oder Link|Dateien oder Links}': ['{0} {0|file or link|files or links}', '{0} {0|fichier ou lien|fichiers ou liens}', '{0} 个文件或链接', '{0} {0|файл или ссылка|файла или ссылки|файлов или ссылок}'],
  '{0} {0|offener Befund|offene Befunde}': ['{0} open {0|finding|findings}', '{0} {0|constat ouvert|constats ouverts}', '{0} 项未解决的发现', '{0} {0|открытое замечание|открытых замечания|открытых замечаний}'],
  '{0} {0|Antwort|Antworten} von dir': ['{0} of your answers', '{0} de vos réponses', '你的 {0} 条回答', '{0} {0|ваш ответ|ваших ответа|ваших ответов}'],
  '{0} {0|Projektregel|Projektregeln}': ['{0} project {0|rule|rules}', '{0} {0|règle|règles} du projet', '{0} 条项目规则', '{0} {0|правило|правила|правил} проекта'],
  '{0} {0|Auszug|Auszüge} aus Memory': ['{0} {0|excerpt|excerpts} from Memory', '{0} {0|extrait|extraits} de la mémoire', '{0} 段记忆摘录', '{0} {0|фрагмент|фрагмента|фрагментов} из памяти'],
  '{0} {0|Skill|Skills}': ['{0} {0|skill|skills}', '{0} {0|skill|skills}', '{0} 个技能', '{0} {0|навык|навыка|навыков}'],
  '{0} {0|weiterer Teil|weitere Teile}': ['{0} more {0|part|parts}', '{0} {0|autre partie|autres parties}', '另外 {0} 个部分', 'ещё {0} {0|часть|части|частей}'],

  Titel: ['Title', 'Titre', '标题', 'Название'],
  'Bereich und Labels': ['Area and labels', 'Domaine et étiquettes', '领域和标签', 'Область и метки'],
  Beschreibung: ['Description', 'Description de la carte', '描述', 'Описание'],
  'Stil fürs Projekt': ['Project style', 'Style du projet', '项目风格', 'Стиль проекта'],
  'Bilder vom Testen': ['Pictures from testing', 'Images des essais', '测试时的图片', 'Снимки при проверке'],
  Material: ['Material', 'Matériel', '素材', 'Материалы'],
  '{0} Stück': ['{0} {0|item|items}', '{0} {0|élément|éléments}', '{0} 项', '{0} {0|вещь|вещи|вещей}'],
  '{0} {0|Bild|Bilder}': ['{0} {0|picture|pictures}', '{0} {0|image|images}', '{0} 张图片', '{0} {0|снимок|снимка|снимков}'],
  'Frühere Nachrichten': ['Earlier messages', 'Messages précédents', '之前的消息', 'Прежние сообщения'],
  'Dein Text für diesen Start': ['Your text for this start', 'Votre texte pour ce lancement', '你为本次启动写的内容', 'Ваш текст для этого запуска'],
  Abnahmekriterien: ['Acceptance criteria', 'Critères d’acceptation', '验收标准', 'Критерии приёмки'],
  'Schritt im Workflow': ['Workflow step', 'Étape du workflow', '工作流步骤', 'Шаг рабочего процесса'],
  'Punkte der Prüfung': ['Points of the review', 'Points de la vérification', '检查的要点', 'Замечания проверки'],
  'Antwort aus dem Team-Chat': ['Answer from the team chat', 'Réponse du chat d’équipe', '团队聊天中的回答', 'Ответ из чата команды'],
  'Geplanter Schritt': ['Planned step', 'Étape prévue', '计划步骤', 'Запланированный шаг'],
  'Teil einer größeren Karte': ['Part of a larger card', 'Partie d’une carte plus grande', '属于一张更大的卡片', 'Часть большей карточки'],
  'Grund der Änderung': ['Reason for the change', 'Raison de la modification', '更改原因', 'Причина изменения'],
  'Übergabe vom letzten Agenten': ['Handoff from the last agent', 'Transmission du dernier agent', '上一个智能体的交接', 'Передача от прошлого агента'],
  'Ergebnisse der Vorgängerkarten': ['Results of the prerequisite cards', 'Résultats des cartes prérequises', '前置卡片的结果', 'Результаты предшествующих карточек'],
  'Fehlender Code': ['Missing code', 'Code manquant', '缺少的代码', 'Недостающий код'],
  'Früherer Lauf dieser Karte': ['Earlier run of this card', 'Exécution précédente de cette carte', '此卡片之前的运行', 'Прошлый запуск этой карточки'],
  'Offene Befunde': ['Open findings', 'Constats ouverts', '未解决的发现', 'Открытые замечания'],
  'Deine Antworten': ['Your answers', 'Vos réponses', '你的回答', 'Ваши ответы'],
  'Dateien, Ordner und Links': ['Files, folders and links', 'Fichiers, dossiers et liens', '文件、文件夹和链接', 'Файлы, папки и ссылки'],
  Projektregeln: ['Project rules', 'Règles du projet', '项目规则', 'Правила проекта'],
  'Regeln des Repositorys': ['Rules of the repository', 'Règles du dépôt', '仓库规则', 'Правила репозитория'],
  'Rolle des Agenten': ['Role of the agent', 'Rôle de l’agent', '智能体的角色', 'Роль агента'],
  Skills: ['Skills', 'Skills', '技能', 'Навыки'],
  Bausteine: ['Building blocks', 'Blocs', '构件', 'Блоки'],
  '{0} {0|Baustein|Bausteine}': ['{0} building {0|block|blocks}', '{0} {0|bloc|blocs}', '{0} 个构件', '{0} {0|блок|блока|блоков}'],
  'lesen nur Codex und Claude Code': ['only Codex and Claude Code read them', 'lus seulement par Codex et Claude Code', '仅 Codex 和 Claude Code 能读取', 'читают только Codex и Claude Code'],
  Designregeln: ['Design rules', 'Règles de design', '设计规则', 'Правила дизайна'],
  'Freigegebener Entwurf': ['Approved draft', 'Maquette validée', '已批准的草图', 'Одобренный эскиз'],
  'API-Vertrag': ['API contract', 'Contrat d’API', 'API 约定', 'Контракт API'],
  Komponenten: ['Components', 'Composants', '组件', 'Компоненты'],
  'Notizen vom Whiteboard': ['Whiteboard notes', 'Notes du whiteboard', '白板笔记', 'Заметки с холста'],
  'Auszüge aus Memory': ['Excerpts from Memory', 'Extraits de la mémoire', '记忆摘录', 'Фрагменты из памяти'],
  'Absprachen im Team': ['Team agreements', 'Accords de l’équipe', '团队约定', 'Договорённости в команде'],
  'Änderungen zum Prüfen': ['Changes to review', 'Modifications à vérifier', '待审查的更改', 'Изменения для проверки'],
  'Bitte um eine Übergabe': ['Request for a handoff', 'Demande de transmission', '请求交接说明', 'Просьба о передаче'],
  'Am Ende schreibt der Agent eine kurze Übergabe für den Teamserver. Lesen können sie Mitglieder, die hier Agenten starten dürfen.': ['At the end the agent writes a short handoff for the team server. Members who may start agents here can read it.', 'À la fin, l’agent rédige une courte transmission pour le serveur d’équipe. Les membres autorisés à lancer des agents ici peuvent la lire.', '智能体结束时会为团队服务器写一份简短交接。可在此启动智能体的成员都能阅读。', 'В конце агент пишет короткую передачу для сервера команды. Читать её могут участники с правом запускать здесь агентов.'],
  'Bitte um Regelvorschläge': ['Request for rule suggestions', 'Demande de suggestions de règles', '请求提出规则建议', 'Просьба предложить правила'],
  Entscheidungen: ['Decisions', 'Décisions', '决定', 'Решения'],
  '{0} {0|Entscheidung|Entscheidungen}': ['{0} {0|decision|decisions}', '{0} {0|décision|décisions}', '{0} 个决定', 'решения: {0}'],
  'Hinweise zu Werkzeugen': ['Notes on tools', 'Indications sur les outils', '工具说明', 'Указания по инструментам'],

  '{0} ({1})': ['{0} ({1})', '{0} ({1})', '{0}（{1}）', '{0} ({1})'],
  '{0} Zeichen': ['{0} characters', '{0} caractères', '{0} 个字符', 'символов: {0}'],
  '{0} {0|weiterer passt|weitere passen} nicht hinein': ['{0} more {0|does|do} not fit', '{0} de plus ne {0|tient|tiennent} pas', '另有 {0} 项放不下', 'ещё {0} не {0|помещается|помещаются|помещаются}'],
  'passt nicht mehr hinein': ['no longer fits', 'ne tient plus', '已放不下', 'уже не помещается'],
  'bleibt weg, sieht nach Zugangsdaten aus': ['left out, looks like credentials', 'écarté, ressemble à des identifiants', '已省略，疑似凭据', 'не передаётся, похоже на учётные данные'],
  'Ordner enthält auch andere Dateien': ['the folder also contains other files', 'le dossier contient aussi d’autres fichiers', '该文件夹中还有其他文件', 'в папке есть и другие файлы'],
  'Bilder ausgelassen. In diesem Ordner liegen auch andere Dateien.': ['Pictures omitted. This folder also contains other files.', 'Images omises. Ce dossier contient aussi d’autres fichiers.', '已跳过图片。此文件夹中还有其他文件。', 'Снимки пропущены. В этой папке есть и другие файлы.'],
  'noch nicht auf diesem Gerät geladen': ['not loaded on this device yet', 'pas encore chargé sur cet appareil', '尚未加载到此设备', 'ещё не загружено на это устройство'],
  '{0} noch nicht auf diesem Gerät geladen': ['{0} not loaded on this device yet', '{0} pas encore chargés sur cet appareil', '{0} 个尚未加载到此设备', 'ещё не загружено на это устройство: {0}'],
  'abgewählt': ['deselected', 'désélectionné', '已取消选择', 'не выбрано'],
  'Genauer Text': ['Exact text', 'Texte exact', '完整文本', 'Точный текст'],
  'Der Startauftrag ist um {0} Zeichen zu lang. Kürze Beschreibung, eigenen Auftrag, Kriterien oder ausgewähltes Wissen.': ['The task is {0} characters too long. Shorten the description, your own text, the criteria or the selected knowledge.', 'Les consignes dépassent la limite de {0} caractères. Raccourcissez la description, votre texte, les critères ou les extraits choisis.', '任务超出 {0} 个字符。请缩短描述、你自己的内容、验收标准或所选知识。', 'Задание длиннее допустимого на {0} символов. Сократите описание, свой текст, критерии или выбранные знания.'],
  'Die Karte hat noch keine Abnahmekriterien. Damit weiß der Agent genauer, wann er fertig ist.': ['This card has no acceptance criteria yet. They tell the agent more precisely when it is done.', 'Cette carte n’a pas encore de critères d’acceptation. Ils indiquent plus précisément à l’agent quand il a terminé.', '这张卡片还没有验收标准。有了它们，智能体能更清楚何时算完成。', 'У карточки ещё нет критериев приёмки. По ним агент точнее поймёт, когда работа готова.'],
  'Auf der Karte steht noch nicht, wann sie fertig ist. Der Agent nimmt sich selbst Punkte vor und zeigt sie dir am Ende.': ['The card does not say yet when it is done. The agent settles on points itself and shows them to you at the end.', 'La carte ne dit pas encore quand elle est terminée. L’agent se fixe lui-même des points et vous les montre à la fin.', '卡片上还没有写明何时算完成。智能体会自行定下要点，并在最后展示给你。', 'На карточке ещё не сказано, когда она готова. Агент сам наметит пункты и покажет их в конце.'],
  '{0} {0|Anhang geht|Anhänge gehen} nicht mit. Lege Dateien, die der Agent lesen soll, im Projekt ab und verknüpfe sie hier.': ['{0} {0|attachment does|attachments do} not go along. Put files the agent should read into the project and link them here.', '{0} {0|pièce jointe n’est pas transmise|pièces jointes ne sont pas transmises}. Placez dans le projet les fichiers que l’agent doit lire et liez-les ici.', '{0} 个附件不会一起发送。请把智能体需要阅读的文件放入项目，并在此处关联。', '{0} {0|вложение не передаётся|вложения не передаются|вложений не передаются}. Поместите файлы, которые агент должен прочитать, в проект и привяжите их здесь.'],

  'Code der Vorgängerkarte fehlt': ['Code of the prerequisite card is missing', 'Le code de la carte prérequise manque', '缺少前置卡片的代码', 'Нет кода предшествующей карточки'],
  'Code von {0} Vorgängerkarten fehlt': ['Code of {0} prerequisite cards is missing', 'Le code de {0} cartes prérequises manque', '缺少 {0} 张前置卡片的代码', 'Нет кода предшествующих карточек: {0}'],
  '„{0}“ ist noch nicht ins Projekt übernommen.': ['“{0}” has not been merged into the project yet.', '« {0} » n’est pas encore intégrée au projet.', '“{0}”尚未合并到项目中。', '«{0}» ещё не перенесена в проект.'],
  '„{0}“ hat im eigenen Arbeitsordner noch Änderungen ohne Commit.': ['“{0}” still has changes without a commit in its own folder.', '« {0} » a encore des modifications sans commit dans son propre dossier.', '“{0}”自己的文件夹中仍有未提交的更改。', 'У «{0}» в своей папке ещё есть изменения без коммита.'],
  'Die Änderungen aus „{0}“ liegen ohne Commit im Projektordner. Ein eigener Arbeitsordner enthält sie erst nach einem Commit.': ['The changes from “{0}” are in the project folder without a commit. A card folder contains them only after a commit.', 'Les modifications de « {0} » se trouvent sans commit dans le dossier du projet. Le dossier d’une carte ne les contient qu’après un commit.', '“{0}”的更改位于项目文件夹中，但尚未提交。提交之后，卡片文件夹才会包含这些更改。', 'Изменения из «{0}» лежат в папке проекта без коммита. В папку карточки они попадут только после коммита.'],
  '„{0}“ ist im Projekt, aber der Arbeitsordner dieser Karte ist älter.': ['“{0}” is in the project, but the folder of this card is older.', '« {0} » est dans le projet, mais le dossier de cette carte est plus ancien.', '“{0}”已在项目中，但此卡片的文件夹版本较旧。', '«{0}» уже в проекте, но папка этой карточки старее.'],
  'Git konnte nicht prüfen, ob der Code von „{0}“ schon da ist.': ['Git could not check whether the code of “{0}” is already there.', 'Git n’a pas pu vérifier si le code de « {0} » est déjà présent.', 'Git 无法检查“{0}”的代码是否已存在。', 'Git не смог проверить, есть ли здесь код «{0}».'],
  '„{0}“ ist übernommen, aber noch nicht für alle freigegeben. Neue Läufe starten noch vom alten Stand.': ['“{0}” has been merged but not shared with everyone yet. New runs still start from the old state.', '« {0} » est intégrée, mais pas encore partagée avec tous. Les nouvelles exécutions partent encore de l’ancien état.', '“{0}”已合并，但尚未共享给所有人。新的运行仍从旧状态开始。', '«{0}» перенесена, но ещё не открыта для всех. Новые запуски пока начинаются со старого состояния.'],
  '„{0}“ ist im Projekt, aber diese Karte startet von einem älteren, festen Stand.': ['“{0}” is in the project, but this card starts from an older, fixed state.', '« {0} » est dans le projet, mais cette carte part d’un état fixé plus ancien.', '“{0}”已在项目中，但此卡片从一个较旧的固定状态开始。', '«{0}» уже в проекте, но эта карточка начинается с более старого закреплённого состояния.'],
  'Der Code von „{0}“ ist noch nicht im gemeinsamen Projektstand.': ['The code of “{0}” is not in the shared project state yet.', 'Le code de « {0} » n’est pas encore dans l’état partagé du projet.', '“{0}”的代码尚未进入共享的项目状态。', 'Кода «{0}» ещё нет в общем состоянии проекта.'],
  'Ob der Code von „{0}“ im gemeinsamen Projektstand ist, lässt sich hier nicht feststellen.': ['It cannot be determined here whether the code of “{0}” is in the shared project state.', 'Impossible de savoir ici si le code de « {0} » est dans l’état partagé du projet.', '此处无法确定“{0}”的代码是否已在共享的项目状态中。', 'Здесь нельзя определить, есть ли код «{0}» в общем состоянии проекта.'],
  '{0} kann das Ergebnis übernehmen und für alle freigeben.': ['{0} can merge the result and share it with everyone.', '{0} peut intégrer le résultat et le partager avec tous.', '{0} 可以合并结果并共享给所有人。', '{0} может перенести результат и открыть его для всех.'],
  '{0} weiß, ob das Ergebnis schon übernommen und für alle freigegeben ist.': ['{0} knows whether the result has already been merged and shared with everyone.', '{0} sait si le résultat est déjà intégré et partagé avec tous.', '{0} 知道结果是否已合并并共享给所有人。', '{0} знает, перенесён ли результат и открыт ли он для всех.'],
  'Vielleicht fehlt Code der Vorgängerkarte': ['Code of the prerequisite card may be missing', 'Du code de la carte prérequise manque peut-être', '可能缺少前置卡片的代码', 'Возможно, нет кода предшествующей карточки'],
  'Vielleicht fehlt Code von {0} Vorgängerkarten': ['Code of {0} prerequisite cards may be missing', 'Du code de {0} cartes prérequises manque peut-être', '可能缺少 {0} 张前置卡片的代码', 'Возможно, нет кода предшествующих карточек: {0}'],
  'Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.': ['If you start anyway, the agent is told that this code is missing.', 'Si vous lancez quand même, l’agent est informé que ce code manque.', '如果仍然启动，智能体会得知缺少这些代码。', 'Если всё равно запустить, агент узнает, что этого кода нет.'],
  'Startest du trotzdem, erfährt der Agent, dass dieser Code fehlen kann.': ['If you start anyway, the agent is told that this code may be missing.', 'Si vous lancez quand même, l’agent est informé que ce code manque peut-être.', '如果仍然启动，智能体会得知可能缺少这些代码。', 'Если всё равно запустить, агент узнает, что этого кода может не быть.'],
  'Öffne die Karte und klick auf „Für alle freigeben“.': ['Open the card and click “Share with everyone”.', 'Ouvrez la carte et cliquez sur « Partager avec tous ».', '打开卡片并点击“共享给所有人”。', 'Откройте карточку и нажмите «Открыть для всех».'],
  'Erneut prüfen': ['Check again', 'Vérifier à nouveau', '重新检查', 'Проверить ещё раз'],
  'Prüfung läuft …': ['Checking…', 'Vérification en cours…', '正在检查…', 'Проверяем…'],
  'Karte öffnen': ['Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'],
  'Erst übernehmen': ['Merge it first', 'L’intégrer d’abord', '先合并', 'Сначала перенести'],
  'Erst aktualisieren': ['Update the folder first', 'Mettre à jour d’abord', '先更新', 'Сначала обновить'],
  'Trotzdem starten': ['Start anyway', 'Lancer quand même', '仍然启动', 'Всё равно запустить'],
  'Der Code von {0} fehlt weiterhin. Du hast den Start ohne ihn bestätigt.': ['The code of {0} is still missing. You confirmed starting without it.', 'Le code de {0} manque toujours. Vous avez confirmé le lancement sans ce code.', '{0} 的代码仍然缺少。你已确认在没有这些代码的情况下启动。', 'Кода {0} по-прежнему нет. Вы подтвердили запуск без него.'],
  '„{0}“': ['“{0}”', '« {0} »', '“{0}”', '«{0}»'],

  'Die Team-Absprache kommt beim Start dazu.': ['The team agreement is added at the start.', 'L’accord d’équipe s’ajoute au lancement.', '团队约定会在启动时加入。', 'Договорённость команды добавится при запуске.'],
  'Fragen ohne Antwort': ['Questions without an answer', 'Questions sans réponse', '未回答的问题', 'Вопросы без ответа'],
  'Ziel dahinter': ['The goal behind it', 'L’objectif visé', '背后的目标', 'Цель карточки'],
  Mitgegeben: ['Passed along', 'Transmis', '已传递', 'Передано'],
  'Nicht dabei: {0}.': ['Not included: {0}.', 'Non transmis : {0}.', '未包含：{0}。', 'Не вошло: {0}.'],
});

type Key = keyof typeof startPhrases.book;
const names = { title: 'Titel', area: 'Bereich und Labels', description: 'Beschreibung', pictures: 'Bilder vom Testen', creations: 'Material', conversation: 'Frühere Nachrichten', 'own-task': 'Dein Text für diesen Start',
  criteria: 'Abnahmekriterien', stage: 'Schritt im Workflow', rework: 'Punkte der Prüfung', 'team-answer': 'Antwort aus dem Team-Chat', 'next-step': 'Geplanter Schritt', goal: 'Ziel dahinter', split: 'Teil einer größeren Karte',
  predecessors: 'Ergebnisse der Vorgängerkarten', 'missing-code': 'Fehlender Code', previous: 'Früherer Lauf dieser Karte', change: 'Grund der Änderung',
  handoff: 'Übergabe vom letzten Agenten', findings: 'Offene Befunde', answers: 'Deine Antworten', 'open-questions': 'Fragen ohne Antwort', decisions: 'Entscheidungen', references: 'Dateien, Ordner und Links', blocks: 'Bausteine', rules: 'Projektregeln',
  repository: 'Regeln des Repositorys', role: 'Rolle des Agenten', skills: 'Skills', design: 'Designregeln', style: 'Stil fürs Projekt', wireframe: 'Freigegebener Entwurf', 'api-contract': 'API-Vertrag', components: 'Komponenten',
  whiteboard: 'Notizen vom Whiteboard', memory: 'Auszüge aus Memory', team: 'Absprachen im Team', review: 'Änderungen zum Prüfen', corrections: 'Bitte um Regelvorschläge', tools: 'Hinweise zu Werkzeugen', report: 'Bitte um eine Übergabe',
} as const satisfies Record<StartPartId, Key>;
/** These say how much there is. Title, description and text of the person count as the task. */
const counted = { pictures: '{0} {0|Bild|Bilder}', creations: '{0} Stück', criteria: '{0} {0|Kriterium|Kriterien}', predecessors: '{0} {0|Vorgängerkarte|Vorgängerkarten}', references: '{0} {0|Datei oder Link|Dateien oder Links}', findings: '{0} {0|offener Befund|offene Befunde}',
  answers: '{0} {0|Antwort|Antworten} von dir', decisions: '{0} {0|Entscheidung|Entscheidungen}', rules: '{0} {0|Projektregel|Projektregeln}', memory: '{0} {0|Auszug|Auszüge} aus Memory',
  skills: '{0} {0|Skill|Skills}', blocks: '{0} {0|Baustein|Bausteine}',
} as const satisfies Partial<Record<StartPartId, Key>>;
const task: readonly StartPartId[] = ['title', 'description', 'conversation', 'own-task'];

const listed = (language: LanguagePreference, items: string[]) => new Intl.ListFormat(languageLocale(language)).format(items);

export const startPreviewText = {
  part: (language: LanguagePreference, id: StartPartId) => startPhrases.text(language, names[id]),
  row: (language: LanguagePreference, { id, count, version }: Pick<StartPartInfo, 'id' | 'count' | 'version'>) => {
    const name = startPhrases.text(language, names[id]);
    const label = count === undefined ? name : startPhrases.text(language, '{0} ({1})', name, count);
    return version ? label + ' · ' + startPhrases.text(language, 'Fassung {0}', version.slice(0, 10)) : label;
  },
  /** What matters most in a few words. The list below names the rest. */
  short: (language: LanguagePreference, parts: readonly StartPartInfo[]) => {
    const items = [startPhrases.text(language, 'Auftrag')];
    for (const [id, key] of Object.entries(counted)) {
      const count = parts.find((part) => part.id === id)?.count;
      if (count) items.push(startPhrases.text(language, key, count));
    }
    const rest = parts.filter(({ id }) => !task.includes(id) && !(id in counted)).length;
    if (rest) items.push(startPhrases.text(language, '{0} {0|weiterer Teil|weitere Teile}', rest));
    return listed(language, items);
  },
  left: (language: LanguagePreference, { id, reason, count }: Pick<StartPackageReceipt['left'][number], 'reason' | 'count'> & { id?: StartPartId }) =>
    reason === 'folder' ? startPhrases.text(language, 'Ordner enthält auch andere Dateien') :
    id === 'blocks' && reason === 'absent' ? startPhrases.text(language, 'lesen nur Codex und Claude Code') : count ? startPhrases.text(language, reason === 'absent' ? '{0} noch nicht auf diesem Gerät geladen' : '{0} {0|weiterer passt|weitere passen} nicht hinein', count)
      : startPhrases.text(language, reason === 'size' ? 'passt nicht mehr hinein' : reason === 'absent' ? 'noch nicht auf diesem Gerät geladen' : reason === 'sensitive' ? 'bleibt weg, sieht nach Zugangsdaten aus' : 'abgewählt'),
  given: (language: LanguagePreference) => startPhrases.text(language, 'Mitgegeben'),
  /** One sentence for the record of a run. */
  receipt: (language: LanguagePreference, { parts, left, characters }: StartPackageReceipt) => {
    const amount = characters.toLocaleString(languageLocale(language));
    const away = left.map((item) => `${startPhrases.text(language, names[item.id])} (${startPreviewText.left(language, item)})`);
    return `${listed(language, parts.map((part) => startPreviewText.row(language, part)))} · ${startPhrases.text(language, '{0} Zeichen', amount)}.`
      + (away.length ? ` ${startPhrases.text(language, 'Nicht dabei: {0}.', away.join(', '))}` : '');
  },
};

export const useStartPreviewText = startPhrases.useText;
