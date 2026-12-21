import type { CardConversationBlockCode } from '../../shared/card-conversation';
import type { LanguagePreference } from '../language';

function label(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const words = {
  leaveDraft: label('Im Agentenchat ist noch eine Nachricht offen. Projekt wechseln und den Entwurf verwerfen?',
    'You have an unfinished message in agent chat. Switch projects and discard the draft?',
    'Un message est en attente dans le chat des agents. Changer de projet et supprimer le brouillon ?',
    '智能体聊天中有未完成的消息。切换项目并放弃草稿？',
    'В чате агентов осталось сообщение. Сменить проект и удалить черновик?'),
  scope: label('Auftrag anzeigen', 'View task', 'Afficher la tâche', '查看任务', 'Посмотреть задачу'),
  chooseAgent: label('Agenten öffnen', 'Open agents', 'Voir les agents', '打开智能体', 'Открыть агентов'),
  invalid: label('Schreibe eine Zeile ohne Terminalbefehl.', 'Enter one line without a terminal command.', 'Une ligne de texte, sans commande du terminal.', '请输入一行文本，不要输入终端命令。', 'Введите одну строку без терминальной команды.'),
  empty: label('Noch keine passende Karte', 'No matching card yet', 'Aucune carte correspondante', '暂无匹配的卡片', 'Нет подходящих карточек'),
  chat: label('Kartengespräch', 'Card chat', 'Discussion de la carte', '卡片对话', 'Чат карточки'),
  choose: label('Karte wählen', 'Choose a card', 'Choisir une carte', '选择卡片', 'Выбрать карточку'),
  find: label('Titel oder #ID', 'Title or #ID', 'Titre ou #ID', '标题或 #ID', 'Название или #ID'),
  message: label('Auftrag, Frage oder #Karte …', 'Task, question or #card…', 'Tâche, question ou #carte…', '任务、问题或 #卡片…', 'Задача, вопрос или #карточка…'),
  team: label('Frage oder Änderung zum Teamprojekt …', 'Team question or change…', 'Question ou modification en équipe…', '团队问题或更改…', 'Вопрос или изменение для команды…'),
  general: label('Im Team besprechen', 'Discuss with team', 'En discuter en équipe', '在团队中讨论', 'Обсудить с командой'),
  target: label('Wohin gehört das?', 'Where does this belong?', 'Où poursuivre ?', '关联到哪里？', 'К чему это относится?'),
  create: label('Neue Aufgabe', 'New task', 'Nouvelle tâche', '新任务', 'Новая задача'),
  open: label('Karte anlegen', 'Create card', 'Créer la carte', '创建卡片', 'Создать карточку'),
  next: label('Weiter', 'Continue', 'Continuer', '继续', 'Далее'),
  review: label('Zuerst die Karte anlegen. Den Agenten startest du im Gespräch.', 'Create the card first. Start the agent in the chat.', 'Créez la carte, puis démarrez l’agent dans le fil.', '先创建卡片，再在对话中启动智能体。', 'Создайте карточку и запустите агента в чате.'),
  column: label('Zielspalte', 'Column', 'Colonne', '目标列', 'Столбец'),
  noColumn: label('Wähle eine Spalte ohne automatischen Start und pausiere laufende Warteschlangen.', 'Use a column without auto-start and pause any active queue.', 'Choisissez une colonne sans démarrage automatique et mettez la file en pause.', '选择不自动启动的列并暂停队列。', 'Выберите столбец без автозапуска и приостановите очередь.'),
  back: label('Zurück zum Überblick', 'Back to overview', 'Retour à la vue d’ensemble', '返回概览', 'К обзору'),
  question: label('Privat fragen', 'Ask privately', 'Demander en privé', '私下询问', 'Спросить лично'),
  why: label('Warum wurde das so umgesetzt? Erkläre es anhand der belegten Änderungen und sage, was unklar bleibt.', 'Why was this done? Use verified changes and state what remains unclear.', 'Pourquoi ce choix ? Citez les changements vérifiés et les inconnues.', '为何这样实现？请引用变更并指出尚不清楚的部分。', 'Почему это сделано так? Укажите подтверждённые изменения и что пока неизвестно.'),
  retry: label('Neu laden', 'Reload', 'Recharger', '重新加载', 'Обновить'),
  unavailable: label('Gespräch nicht verfügbar. Prüfe die Karte und den aktuellen Zugriff.', 'Chat unavailable. Check this card and your access.', 'Vérifiez la carte et vos droits d’accès.', '对话不可用。请检查卡片和权限。', 'Чат недоступен. Проверьте карточку и доступ.'),
  stale: label('Der Agent oder der Lauf hat sich geändert. Prüfe vor dem Senden das Ziel.', 'The agent or run changed. Check where your message will go.', 'L’agent ou l’exécution a changé. Vérifiez la destination avant l’envoi.', '智能体或运行已更改，请先检查发送目标。', 'Агент или запуск изменился. Проверьте получателя перед отправкой.'),
  local: label('Nur auf diesem Gerät', 'On this device only', 'Sur cet appareil uniquement', '仅此设备', 'Только на этом устройстве'),
  worktree: label('Eigene Arbeitskopie', 'Separate worktree', 'Copie de travail dédiée', '独立工作区', 'Отдельная копия'),
  project: label('Projektordner', 'Project folder', 'Dossier du projet', '项目目录', 'Папка проекта'),
  full: label('Vollzugriff', 'Full access', 'Accès complet', '完全访问', 'Полный доступ'),
  workspace: label('Arbeitsbereich', 'Workspace', 'Espace de travail', '工作区', 'Рабочая область'),
  agent: label('Agent auswählen', 'Select agent', 'Choisir un agent', '选择智能体', 'Выбрать агента'),
  start: label('Auftrag starten', 'Start task', 'Démarrer', '启动任务', 'Запустить'),
  continue: label('Folgeauftrag starten', 'Start follow-up', 'Lancer la suite', '启动后续任务', 'Запустить продолжение'),
  interactive: label('An Terminal senden', 'Send to terminal', 'Envoyer au terminal', '发送到终端', 'В терминал'),
  prepare: label('Änderung vormerken', 'Save for next run', 'Préparer la modification', '保存至下次运行', 'Отложить правку'),
  pending: label('Vorgemerkte Änderung jetzt umsetzen und prüfen.', 'Apply and check the pending change now.', 'Applique la modification en attente et vérifie-la.', '请应用并检查待处理的更改。', 'Примени и проверь отложенное изменение.'),
  ready: label('Ich habe geprüft, dass das Terminal eine Nachricht erwartet.', 'I checked the terminal is waiting for a message.', 'J’ai vérifié que le terminal attend un message.', '我已确认终端正在等待消息。', 'Я проверил, что терминал ждёт сообщение.'),
  append: label('Zur Kartenbeschreibung hinzufügen. Erreicht den Agenten erst beim nächsten Start.', 'Add to the card description for the next run only.', 'Ajouter à la description pour la prochaine exécution.', '加入卡片描述，仅在下次运行时生效。', 'Добавить в описание карточки для следующего запуска.'),
  confirmFull: label('Mit Vollzugriff außerhalb des Projektordners starten', 'Allow full access beyond this project', 'Autoriser l’accès complet hors du projet', '允许完全访问项目外部', 'Разрешить полный доступ вне проекта'),
  submitted: label('Ins Terminal geschrieben · Empfang unbestätigt', 'Written to terminal · receipt unknown', 'Écrit dans le terminal · réception inconnue', '已写入终端 · 接收未确认', 'В терминале · получение не подтверждено'),
  uncertain: label('Zustellung unklar · Lauf prüfen', 'Delivery unknown · check run', 'Envoi incertain · vérifier', '发送状态未知 · 请检查', 'Доставка неизвестна · проверьте запуск'),
  running: label('In Arbeit', 'In progress', 'En cours', '运行中', 'В работе'),
  exited: label('Lauf beendet', 'Run ended', 'Exécution terminée', '运行结束', 'Запуск завершён'),
  stopped: label('Angehalten', 'Stopped', 'Arrêté', '已停止', 'Остановлено'),
  failed: label('Fehlgeschlagen', 'Failed', 'Échec', '失败', 'Ошибка'),
  started: label('Gestartet', 'Started', 'Démarré', '已启动', 'Запущено'),
  included: label('Im Folgeauftrag enthalten', 'Included in follow-up', 'Inclus dans la suite', '已包含在后续任务中', 'Включено в продолжение'),
  prepared: label('Für den nächsten Start vorgemerkt', 'Saved for next run', 'Prévu pour la suite', '已保存至下次运行', 'Отложено до следующего запуска'),
  superseded: label('Durch neuere Fassung ersetzt', 'Superseded', 'Remplacé', '已替换', 'Заменено'),
  older: label('Nur die letzten Nachrichten werden angezeigt.', 'Only recent messages are shown.', 'Messages récents uniquement.', '仅显示最近消息。', 'Показаны последние сообщения.'),
  change: label('Was soll sich ändern?', 'What should change?', 'Que faut-il modifier ?', '需要更改什么？', 'Что изменить?'),
  prompt: label('Auftrag für diese Karte …', 'Task for this card…', 'Tâche pour cette carte…', '此卡片的任务…', 'Задача по карточке…'),
  stop: label('Diesen Lauf stoppen', 'Stop this run', 'Arrêter cette exécution', '停止此次运行', 'Остановить этот запуск'),
  pause: label('Projekt sicher anhalten', 'Pause project safely', 'Suspendre le projet', '安全暂停项目', 'Приостановить проект'),
  paused: label('Keine neuen Starts. Laufende Schritte dürfen enden.', 'No new starts. Active steps can finish.', 'Aucun nouveau départ. Les étapes en cours peuvent se terminer.', '暂停新启动。当前步骤可完成。', 'Без новых запусков. Текущие шаги могут завершиться.'),
  occupied: label('Vorhandener Entwurf bleibt erhalten. Bitte zuerst abschließen.', 'An existing draft is open. Finish it first.', 'Terminez le brouillon ouvert.', '请先完成现有草稿。', 'Сначала завершите открытый черновик.'),
  first: label('Erste Nachricht', 'First message', 'Premier message', '第一条消息', 'Первое сообщение'),
};
export const workCopy = (language: LanguagePreference) => (key: keyof typeof words) => words[key][language];

const blocked: Record<CardConversationBlockCode, ReturnType<typeof label>> = {
  'runner-unavailable': label(
    'Branchloom kann lokale Agenten gerade nicht starten. Versuche es später erneut.',
    'Branchloom cannot start local agents right now. Try again later.',
    'Branchloom ne peut pas lancer d’agents locaux pour le moment. Réessayez plus tard.',
    'Branchloom 暂时无法启动本地智能体。请稍后重试。',
    'Сейчас Branchloom не может запускать локальных агентов. Повторите попытку позже.'),
  'card-archived': label(
    'Stelle die Karte vor dem Senden aus dem Archiv wieder her.',
    'Restore this card from the archive before sending.',
    'Restaurez cette carte depuis les archives avant l’envoi.',
    '请先从归档中恢复此卡片，再发送消息。',
    'Перед отправкой восстановите карточку из архива.'),
  'agent-unavailable': label(
    'Wähle einen aktiven lokalen Codex-Agenten.',
    'Select an enabled local Codex agent.',
    'Sélectionnez un agent Codex local actif.',
    '请选择已启用的本地 Codex 智能体。',
    'Выберите включённого локального агента Codex.'),
  'project-paused': label(
    'Setze das Projekt zuerst fort.', 'Resume the project first.', 'Reprenez d’abord le projet.',
    '请先恢复项目。', 'Сначала возобновите проект.'),
  'queue-or-workflow-active': label(
    'Pausiere zuerst die laufende Warteschlange oder Workflow-Runde.',
    'Pause the active queue or workflow round first.',
    'Mettez d’abord en pause la file d’attente ou le cycle de travail en cours.',
    '请先暂停正在运行的队列或当前工作流轮次。',
    'Сначала приостановите активную очередь или текущий цикл рабочего процесса.'),
  'interruption-unreviewed': label(
    'Prüfe zuerst den unterbrochenen Lauf dieser Karte.',
    'Review the interrupted run for this card first.',
    'Vérifiez d’abord l’exécution interrompue de cette carte.',
    '请先检查此卡片上中断的运行。',
    'Сначала проверьте прерванный запуск этой карточки.'),
  'conflicting-session': label(
    'Für diese Karte ist eine andere Sitzung aktiv. Prüfe vor dem Senden die laufenden Sitzungen.',
    'Another session is active for this card. Check the running sessions before sending.',
    'Une autre session est active pour cette carte. Vérifiez les sessions en cours avant l’envoi.',
    '此卡片还有其他活动会话。发送前请检查正在运行的会话。',
    'У этой карточки есть другой активный сеанс. Перед отправкой проверьте запущенные сеансы.'),
  'workflow-required': label(
    'Diesen Lauf steuerst du im Workflow.', 'Manage this run in its workflow.', 'Gérez cette exécution dans son workflow.',
    '请在工作流中管理此运行。', 'Управляйте запуском в рабочем процессе.'),
  'run-unverified': label(
    'Der letzte Lauf lässt sich diesem Codex-Agenten und Arbeitsordner nicht sicher zuordnen. Prüfe die Laufdetails.',
    'The last run could not be verified for this Codex agent and working folder. Check the run details.',
    'Impossible de confirmer que la dernière exécution correspond à cet agent Codex et à ce dossier de travail. Vérifiez les détails.',
    '无法确认上次运行是否使用了此 Codex 智能体和工作目录。请检查运行详情。',
    'Не удалось подтвердить, что последний запуск связан с этим агентом Codex и рабочей папкой. Проверьте сведения о запуске.'),
  'worktree-changed': label(
    'Die ursprüngliche Arbeitskopie ist nicht mehr verknüpft oder ihre Basis hat sich geändert. Prüfe die Arbeitskopie der Karte.',
    'The original worktree is no longer linked or its base has changed. Check the card’s worktree.',
    'La copie de travail d’origine n’est plus liée ou sa base a changé. Vérifiez la copie de travail de la carte.',
    '原工作树已解除关联或其基准已更改。请检查卡片的工作树。',
    'Связь с исходным рабочим деревом потеряна или его база изменилась. Проверьте рабочее дерево карточки.'),
  'process-stopping': label(
    'Warte auf das Ende des lokalen Prozesses …', 'Waiting for the local process to stop…',
    'En attente de l’arrêt du processus local…', '正在等待本地进程停止…', 'Ожидание остановки локального процесса…'),
  'git-recording': label(
    'Git-Stand wird gesichert …', 'Recording Git state…', 'Enregistrement de l’état Git…',
    '正在记录 Git 状态…', 'Сохранение состояния Git…'),
  'process-unavailable': label(
    'Der ursprüngliche lokale Prozess ist nicht mehr verfügbar. Prüfe den letzten Lauf.',
    'The original local process is no longer available. Check the last run.',
    'Le processus local d’origine n’est plus disponible. Vérifiez la dernière exécution.',
    '原本地进程已不可用。请检查上次运行。',
    'Исходный локальный процесс больше недоступен. Проверьте последний запуск.'),
  'terminal-check': label(
    'Prüfe den aktuellen Auftrag und die interaktive Sitzung direkt im Terminal.',
    'Check the current task and interactive session in the terminal.',
    'Vérifiez la tâche actuelle et la session interactive dans le terminal.',
    '请在终端中检查当前任务和交互式会话。',
    'Проверьте текущее задание и интерактивный сеанс в терминале.'),
  'input-unverified': label(
    'Der Eingabemodus von Codex ist für diesen Lauf nicht bestätigt. Prüfe die Laufdetails.',
    'The Codex input mode for this run could not be verified. Check the run details.',
    'Le mode de saisie de Codex n’a pas pu être vérifié. Consultez les détails de l’exécution.',
    '无法确认此次运行的 Codex 输入模式。请检查运行详情。',
    'Не удалось подтвердить режим ввода Codex. Проверьте сведения о запуске.'),
  'unsupported-profile': label(
    'Das Codex-Profil enthält nicht unterstützte Startoptionen. Prüfe die Einstellungen des Agenten.',
    'This Codex profile uses unsupported launch options. Check the agent settings.',
    'Ce profil Codex utilise des options de lancement non prises en charge. Vérifiez les paramètres de l’agent.',
    '此 Codex 配置包含不支持的启动选项。请检查智能体设置。',
    'В профиле Codex есть неподдерживаемые параметры запуска. Проверьте настройки агента.'),
};

export function workBlockedText(language: LanguagePreference, code: CardConversationBlockCode | null) {
  return (code && blocked[code]?.[language]) || words.unavailable[language];
}
