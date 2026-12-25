import type { Failures } from './core-failures';
import type { Phrases } from './phrase-book';

const damaged = ['Ein Teil dieses Gesprächs ist unvollständig. Beginne ein neues Gespräch.', 'Une partie de cette conversation est incomplète. Commencez-en une nouvelle.', '此对话的部分内容不完整。请开始新对话。', 'Часть этого чата неполна. Начните новый.'] as const;
const unusable = ['Die Antwort war nicht verwertbar. Stelle die Frage noch einmal.', 'La réponse est inutilisable. Posez de nouveau la question.', '回答无法使用。请重新提问。', 'Ответ нельзя использовать. Задайте вопрос ещё раз.'] as const;
const place = ['Der vorgeschlagene Platz ist unvollständig. Wähle ihn im Ideenraum neu.', 'L’emplacement proposé est incomplet. Choisissez-le de nouveau dans Idées.', '建议的位置不完整。请在“想法”中重新选择。', 'Предложенное место неполно. Выберите его заново в «Идеях».'] as const;
const outdated = ['Die Idee oder Karte hat sich seit der Vorschau geändert. Lade neu und prüfe noch einmal.', 'L’idée ou la carte a changé depuis l’aperçu. Rechargez et vérifiez de nouveau.', '预览后想法或卡片已更改。请重新加载并再次检查。', 'После просмотра идея или карточка изменилась. Обновите и проверьте ещё раз.'] as const;
const preview = ['Öffne die Vorschau noch einmal, bevor du die Idee übernimmst.', 'Ouvrez de nouveau l’aperçu avant de reprendre l’idée.', '请重新打开预览，然后再采用此想法。', 'Откройте просмотр ещё раз, прежде чем переносить идею.'] as const;

/** What the main process reports in English only about private conversations and ideas. */
export const conversationFailure = {
  // Asking the agent
  'The project agent returned invalid JSON': unusable,
  'The project agent returned an invalid answer': unusable,
  'The project agent returned no bounded answer': ['Der Agent hat keine Antwort geliefert oder sie war zu lang. Stelle die Frage noch einmal.', 'L’agent n’a donné aucune réponse, ou elle était trop longue. Posez de nouveau la question.', '智能体没有给出回答，或回答过长。请重新提问。', 'Агент не дал ответа, или ответ слишком длинный. Задайте вопрос ещё раз.'],
  'The last project turn must be from the user': ['Schreib erst eine Nachricht.', 'Écrivez d’abord un message.', '请先输入一条消息。', 'Сначала напишите сообщение.'],
  'Choose a workflow agent in Settings before starting a project conversation.': ['Wähle erst einen Agenten für deine Gespräche.', 'Choisissez d’abord un agent pour vos conversations.', '请先为你的对话选择智能体。', 'Сначала выберите агента для своих чатов.'],
  'Project conversation requires an enabled Codex CLI or Claude Code agent.': ['Private Gespräche brauchen einen eingeschalteten Agenten mit Codex CLI oder Claude Code.', 'Les conversations privées demandent un agent Codex CLI ou Claude Code activé.', '私人对话需要一个已启用的 Codex CLI 或 Claude Code 智能体。', 'Для личных чатов нужен включённый агент с Codex CLI или Claude Code.'],
  // Looking regularly
  'Say what the manager should look for.': ['Sag, worauf der Manager achten soll.', 'Indiquez ce que le manager doit vérifier.', '请说明项目经理需要注意什么。', 'Укажите, на что менеджеру обращать внимание.'],
  'Choose how often the manager looks.': ['Wähle, wie oft der Manager nachschaut.', 'Choisissez la fréquence de vérification du manager.', '请选择项目经理多久查看一次。', 'Выберите, как часто менеджер проверяет.'],
  // Proposed criteria
  'The agent is already reading these cards.': ['Der Agent liest die Karten schon.', 'L’agent lit déjà ces cartes.', '智能体已在阅读这些卡片。', 'Агент уже читает эти карточки.'],
  'Choose at least one criterion.': ['Wähle mindestens ein Kriterium.', 'Choisissez au moins un critère.', '请至少选择一项标准。', 'Выберите хотя бы один критерий.'],
  'This proposal is no longer open.': ['Dieser Vorschlag ist nicht mehr offen. Lade ihn neu.', 'Cette proposition n’est plus ouverte. Rechargez-la.', '此建议已不再有效。请重新加载。', 'Это предложение уже закрыто. Загрузите его заново.'],
  'Choose fewer cards.': ['Wähle weniger Karten.', 'Choisissez moins de cartes.', '请选择更少的卡片。', 'Выберите меньше карточек.'],
  // Claude Code said itself what keeps it from answering
  'Claude Code was not found on this device.': ['Branchloom findet Claude Code auf diesem Gerät nicht. Unter „Agenten“ kannst du es einrichten.', 'Branchloom ne trouve pas Claude Code sur cet appareil. Ouvrez Agents pour le configurer.', 'Branchloom 在此设备上找不到 Claude Code。请打开“智能体”进行设置。', 'Branchloom не находит Claude Code на этом устройстве. Для настройки откройте «Агенты».'],
  'This version of Claude Code is too old for advice.': ['Claude Code ist auf diesem Gerät zu alt dafür. Aktualisiere es und versuch es noch einmal.', 'La version de Claude Code sur cet appareil est trop ancienne. Mettez-la à jour et réessayez.', '此设备上的 Claude Code 版本过旧。请更新后重试。', 'Версия Claude Code на этом устройстве слишком старая. Обновите её и повторите попытку.'],
  'Claude Code is not signed in.': ['Claude Code ist nicht angemeldet. Melde dich unter „Agenten“ beim Anbieter an und versuch es noch einmal.', 'Claude Code n’est pas connecté. Connectez-vous au fournisseur dans Agents, puis réessayez.', 'Claude Code 尚未登录。请在“智能体”中登录服务商账户，然后重试。', 'Claude Code не выполнил вход. Войдите у поставщика в разделе «Агенты» и повторите попытку.'],
  'The usage limit of Claude Code is reached.': ['Dein Nutzungslimit bei Claude Code ist erreicht. Versuch es später noch einmal oder wähle einen anderen Agenten.', 'Votre limite d’utilisation de Claude Code est atteinte. Réessayez plus tard ou choisissez un autre agent.', '你的 Claude Code 使用额度已用完。请稍后重试，或选择其他智能体。', 'Лимит использования Claude Code исчерпан. Повторите попытку позже или выберите другого агента.'],
  'Claude Code cannot use the chosen model.': ['Claude Code kann das gewählte Modell nicht nutzen. Wähle ein anderes oder lass das Feld leer.', 'Claude Code ne peut pas utiliser le modèle choisi. Choisissez-en un autre ou laissez le champ vide.', 'Claude Code 无法使用所选模型。请选择其他模型，或将该字段留空。', 'Claude Code не может использовать выбранную модель. Выберите другую или оставьте поле пустым.'],
  // Keeping the conversation
  'Conversation contains sensitive text and was not saved': ['Im Gespräch stehen Zugangsdaten. Es bleibt deshalb nur bis zum Schließen offen.', 'La conversation contient des identifiants. Elle ne reste donc que jusqu’à la fermeture.', '对话中含有登录信息，因此只保留到关闭为止。', 'В чате есть данные для входа. Поэтому он хранится только до закрытия.'],
  'Project conversation is too large': ['Das Gespräch ist zu lang zum Speichern. Beginne ein neues.', 'La conversation est trop longue pour être enregistrée. Commencez-en une nouvelle.', '对话过长，无法保存。请开始新对话。', 'Чат слишком длинный для сохранения. Начните новый.'],
  'Project conversation not found': ['Dieses Gespräch gibt es nicht mehr.', 'Cette conversation n’existe plus.', '此对话已不存在。', 'Этого чата больше нет.'],
  'Project chat message must not be empty': ['Eine Nachricht in diesem Gespräch ist leer.', 'Un message de cette conversation est vide.', '此对话中有一条空消息。', 'Одно из сообщений этого чата пустое.'],
  'Project chat turns must alternate user and assistant': damaged,
  'Invalid project chat turns': damaged,
  'Invalid project chat turn': damaged,
  'Invalid project chat message': damaged,
  'Invalid project chat recipient': damaged,
  'Invalid project chat basis': damaged,
  'Invalid project chat goal': damaged,
  'Invalid project chat rules': damaged,
  'Invalid project chat decisions': damaged,
  'Invalid project chat sources': damaged,
  'Invalid project chat source': damaged,
  'Invalid project chat source kind': damaged,
  'Invalid project chat index date': damaged,
  'Invalid project conversation ID': damaged,
  'Invalid source ID': damaged,
  'Invalid source title': damaged,
  'Invalid source date': damaged,
  'Invalid source Git reference': damaged,
  'Invalid source card ID': damaged,
  'Invalid source session ID': damaged,
  // Ideas
  'Idea title must be text up to {0} characters': ['Der Titel der Idee darf höchstens {0} Zeichen lang sein.', 'Le titre de l’idée ne doit pas dépasser {0} caractères.', '想法标题最多 {0} 个字符。', 'Название идеи не должно превышать {0} символов.'],
  'Idea notes must be text up to {0} characters': ['Die Notizen dürfen höchstens {0} Zeichen lang sein.', 'Les notes ne doivent pas dépasser {0} caractères.', '笔记最多 {0} 个字符。', 'Заметки не должны превышать {0} символов.'],
  'Draft title must be text up to {0} characters': ['Der Titel des Entwurfs darf höchstens {0} Zeichen lang sein.', 'Le titre du brouillon ne doit pas dépasser {0} caractères.', '草稿标题最多 {0} 个字符。', 'Название черновика не должно превышать {0} символов.'],
  'Draft notes must be text up to {0} characters': ['Die Notizen des Entwurfs dürfen höchstens {0} Zeichen lang sein.', 'Les notes du brouillon ne doivent pas dépasser {0} caractères.', '草稿笔记最多 {0} 个字符。', 'Заметки черновика не должны превышать {0} символов.'],
  'Idea title is required': ['Gib der Idee einen Titel.', 'Donnez un titre à l’idée.', '请为想法填写标题。', 'Дайте идее название.'],
  'Draft title is required': ['Gib dem Entwurf einen Titel.', 'Donnez un titre au brouillon.', '请为草稿填写标题。', 'Дайте черновику название.'],
  'Agent reply must be text up to {0} characters': ['Die Antwort des Agenten ist länger als {0} Zeichen. Stelle die Frage noch einmal.', 'La réponse de l’agent dépasse {0} caractères. Posez de nouveau la question.', '智能体的回答超过 {0} 个字符。请重新提问。', 'Ответ агента длиннее {0} символов. Задайте вопрос ещё раз.'],
  'Suggested title must be text up to {0} characters': ['Der vorgeschlagene Titel ist länger als {0} Zeichen. Stelle die Frage noch einmal.', 'Le titre proposé dépasse {0} caractères. Posez de nouveau la question.', '建议的标题超过 {0} 个字符。请重新提问。', 'Предложенное название длиннее {0} символов. Задайте вопрос ещё раз.'],
  'Suggested notes must be text up to {0} characters': ['Die vorgeschlagenen Notizen sind länger als {0} Zeichen. Stelle die Frage noch einmal.', 'Les notes proposées dépassent {0} caractères. Posez de nouveau la question.', '建议的笔记超过 {0} 个字符。请重新提问。', 'Предложенные заметки длиннее {0} символов. Задайте вопрос ещё раз.'],
  'Agent reply is required': unusable,
  'The idea agent returned invalid JSON': unusable,
  'The idea agent returned no valid reply': unusable,
  'The last idea turn must be from the user': ['Schreib erst eine Nachricht.', 'Écrivez d’abord un message.', '请先输入一条消息。', 'Сначала напишите сообщение.'],
  'Unknown idea category': ['Diese Einordnung gibt es nicht. Wähle Idee, Backlog oder Roadmap.', 'Cette catégorie n’existe pas. Choisissez idée, backlog ou feuille de route.', '没有此分类。请选择想法、待办列表或路线图。', 'Такой категории нет. Выберите идею, бэклог или дорожную карту.'],
  'Idea not found in this project': ['Diese Idee gibt es in diesem Projekt nicht mehr.', 'Cette idée n’existe plus dans ce projet.', '此项目中已没有该想法。', 'Этой идеи в проекте больше нет.'],
  'Invalid idea create token': ['Die Idee ließ sich nicht speichern. Öffne sie neu und speichere noch einmal.', 'L’idée n’a pas pu être enregistrée. Rouvrez-la et enregistrez de nouveau.', '无法保存想法。请重新打开并再次保存。', 'Не удалось сохранить идею. Откройте её заново и сохраните ещё раз.'],
  'Idea create token was already used for another request': ['Diese Idee wurde schon mit einem anderen Text gespeichert. Prüfe sie im Ideenraum.', 'Cette idée a déjà été enregistrée avec un autre texte. Vérifiez-la dans Idées.', '此想法已用其他文字保存。请在“想法”中检查。', 'Эта идея уже сохранена с другим текстом. Проверьте её в «Идеях».'],
  // Placing an idea on the board
  'Invalid idea placement draft': place,
  'Idea card placement is invalid.': place,
  'An existing idea cannot acquire an agent placement draft by editing.': ['Einen vorgeschlagenen Platz bekommt nur eine neue Idee. Speichere die Änderung ohne ihn.', 'Seule une nouvelle idée peut recevoir un emplacement proposé. Enregistrez la modification sans lui.', '只有新想法才能带有建议的位置。请不带位置保存更改。', 'Предложенное место бывает только у новой идеи. Сохраните изменение без него.'],
  'Idea card conversion is invalid.': preview,
  'Idea card conversion needs a current preview.': preview,
  'Idea or card changed since preview. Reload and review it again.': outdated,
  'Linked card belongs to another project': ['Die verknüpfte Karte gehört zu einem anderen Projekt.', 'La carte liée appartient à un autre projet.', '关联的卡片属于其他项目。', 'Связанная карточка относится к другому проекту.'],
  'Choose a column without automatic agent start when converting an idea.': ['Wähle eine Spalte, in der kein Agent von selbst startet.', 'Choisissez une colonne où aucun agent ne démarre de lui-même.', '请选择不会自动启动智能体的列。', 'Выберите столбец, в котором агент не запускается сам.'],
  'Trello source is already linked to another card. Review its original idea.': ['Diese Trello-Karte gehört schon zu einer anderen Karte. Prüfe die ursprüngliche Idee.', 'Cette carte Trello est déjà liée à une autre carte. Vérifiez l’idée d’origine.', '此 Trello 卡片已关联到另一张卡片。请检查原始想法。', 'Эта карточка Trello уже связана с другой карточкой. Проверьте исходную идею.'],
  'Placed idea is linked to a different card. Review the Whiteboard source.': ['Die Idee gehört im Whiteboard zu einer anderen Karte. Prüfe dort die Quelle.', 'Sur le tableau blanc, l’idée est liée à une autre carte. Vérifiez-y la source.', '白板中的此想法关联到另一张卡片。请在白板中检查来源。', 'На холсте идея связана с другой карточкой. Проверьте там источник.'],
} as const satisfies Failures;

/** What the app reports in German only about ideas, Trello and boxes from a conversation: English, French, Chinese, Russian. */
export const conversationMessages = {
  // A box from the conversation
  'Der Canvas-Entwurf gehört nicht zu diesem Projekt. Stelle die Frage erneut.': ['This draft does not belong to this project. Ask the question again.', 'Ce brouillon n’appartient pas à ce projet. Posez de nouveau la question.', '此草稿不属于该项目。请重新提问。', 'Этот черновик не относится к проекту. Задайте вопрос ещё раз.'],
  'Der Whiteboard-Titel muss 1 bis 120 Zeichen enthalten.': ['The title on the whiteboard needs 1 to 120 characters.', 'Le titre sur le tableau blanc doit comporter de 1 à 120 caractères.', '白板标题须为 1 到 120 个字符。', 'Название на холсте должно содержать от 1 до 120 символов.'],
  'Der Whiteboard-Text darf nicht leer sein.': ['The text on the whiteboard must not be empty.', 'Le texte sur le tableau blanc ne doit pas être vide.', '白板文本不能为空。', 'Текст на холсте не должен быть пустым.'],
  'Der Whiteboard-Text ist zu lang ({0}/2000 Zeichen). Kürze Beschreibung oder Schritte.': ['The text is too long for the whiteboard ({0}/2000 characters). Shorten the description or the steps.', 'Le texte est trop long pour le tableau blanc ({0}/2000 caractères). Raccourcissez la description ou les étapes.', '文本过长，无法放入白板（{0}/2000 个字符）。请缩短描述或步骤。', 'Текст слишком длинный для холста ({0}/2000 символов). Сократите описание или шаги.'],
  'Das Projekt wurde gewechselt. Die Skizze wurde nicht gespeichert.': ['You switched to another project. The sketch was not saved.', 'Vous avez changé de projet. Le croquis n’a pas été enregistré.', '你已切换项目。草图未保存。', 'Вы перешли в другой проект. Набросок не сохранён.'],
  // Discussing several ideas
  'Wähle zwei bis sechs verschiedene gespeicherte Ideen.': ['Choose two to six different saved ideas.', 'Choisissez de deux à six idées enregistrées différentes.', '请选择两到六个不同的已保存想法。', 'Выберите от двух до шести разных сохранённых идей.'],
  'Die Auswahl enthält eine fehlende oder bereits übernommene Idee. Bitte erneut auswählen.': ['The selection contains an idea that is gone or already on the board. Choose again.', 'La sélection contient une idée absente ou déjà reprise. Choisissez de nouveau.', '所选内容包含已不存在或已采用的想法。请重新选择。', 'В выборе есть удалённая или уже перенесённая идея. Выберите заново.'],
  'Die ausgewählten Notizen sind für ein gemeinsames Gespräch zu lang. Wähle eine kleinere Auswahl.': ['The chosen notes are too long for one discussion. Choose fewer.', 'Les notes choisies sont trop longues pour une seule discussion. Choisissez-en moins.', '所选笔记过长，无法在一次讨论中处理。请减少选择。', 'Выбранные заметки слишком длинны для одного обсуждения. Выберите меньше.'],
  'Prüfe die ausgewählten Ideen vor dem Gespräch.': ['Check the chosen ideas before the discussion.', 'Vérifiez les idées choisies avant la discussion.', '请在讨论前检查所选想法。', 'Проверьте выбранные идеи перед обсуждением.'],
  'Eine ausgewählte Idee hat sich seit der Vorschau geändert. Bitte erneut prüfen.': ['One of the chosen ideas changed after the preview. Check again.', 'Une idée choisie a changé depuis l’aperçu. Vérifiez de nouveau.', '预览后某个所选想法已更改。请再次检查。', 'После просмотра одна из выбранных идей изменилась. Проверьте ещё раз.'],
  'Prüfe die Quellen vor dem Speichern des Entwurfs.': ['Check the sources before saving the draft.', 'Vérifiez les sources avant d’enregistrer le brouillon.', '请在保存草稿前检查来源。', 'Проверьте источники перед сохранением черновика.'],
  'Eine Quelle hat sich seit dem Gespräch geändert. Bitte Auswahl und Vorschlag erneut prüfen.': ['A source changed after the discussion. Check the selection and the proposal again.', 'Une source a changé depuis la discussion. Vérifiez de nouveau la sélection et la proposition.', '讨论后某个来源已更改。请重新检查选择和建议。', 'После обсуждения источник изменился. Проверьте выбор и предложение ещё раз.'],
  'Der Entwurf braucht eine aktuelle Übernahmevorschau.': ['Open the preview of this draft again first.', 'Ouvrez d’abord de nouveau l’aperçu de ce brouillon.', '请先重新打开此草稿的预览。', 'Сначала снова откройте просмотр этого черновика.'],
  'Entwurf oder Quellen haben sich seit der Vorschau geändert. Bitte erneut prüfen.': ['The draft or its sources changed after the preview. Check again.', 'Le brouillon ou ses sources ont changé depuis l’aperçu. Vérifiez de nouveau.', '预览后草稿或其来源已更改。请再次检查。', 'После просмотра черновик или его источники изменились. Проверьте ещё раз.'],
  'Bitte unter Workflows zuerst einen Workflow-Agenten wählen.': ['Choose a workflow agent under Workflows first.', 'Choisissez d’abord un agent de workflow sous Workflows.', '请先在“工作流”中选择工作流智能体。', 'Сначала выберите агента для процессов в разделе «Процессы».'],
  'Der gewählte Workflow-Agent ist deaktiviert.': ['The chosen workflow agent is switched off.', 'L’agent de workflow choisi est désactivé.', '所选工作流智能体已停用。', 'Выбранный агент для процессов выключен.'],
  'Der Ideenraum unterstützt derzeit nur Codex CLI und Claude Code.': ['Ideas currently works with Codex CLI and Claude Code only.', 'Idées ne fonctionne pour l’instant qu’avec Codex CLI et Claude Code.', '“想法”目前仅支持 Codex CLI 和 Claude Code。', '«Идеи» пока работают только с Codex CLI и Claude Code.'],
  'Die gewählte Codex CLI ist nicht verfügbar.': ['The chosen Codex CLI is not available.', 'La Codex CLI choisie n’est pas disponible.', '所选的 Codex CLI 不可用。', 'Выбранная Codex CLI недоступна.'],
  // Moving an idea to the board
  'Diese übernommene Notiz bleibt als ursprüngliche Quelle unverändert. Lege für weitere Gedanken eine neue Notiz an.': ['This note is already on the board and stays unchanged as its source. Write a new note for further thoughts.', 'Cette note est déjà reprise et reste inchangée comme source. Écrivez une nouvelle note pour la suite.', '此笔记已被采用，作为原始来源保持不变。如有新想法，请另建笔记。', 'Эта заметка уже перенесена и остаётся неизменным источником. Для новых мыслей создайте новую заметку.'],
  'Diese Idee wurde bereits mit einer anderen Idee verknüpft. Öffne die Hauptidee für die Board-Übernahme.': ['This idea is linked to another one. Open the main idea to move it to the board.', 'Cette idée est liée à une autre. Ouvrez l’idée principale pour la reprendre sur le tableau.', '此想法已关联到另一个想法。请打开主想法以移至看板。', 'Эта идея связана с другой. Откройте главную идею, чтобы перенести её на доску.'],
  'Diese Idee hat bereits eine akzeptierte Planstelle. Öffne sie im Whiteboard und prüfe dort die Aufgabenübernahme.': ['This idea already has a place in the plan. Open it on the whiteboard and turn it into a task there.', 'Cette idée a déjà une place dans le plan. Ouvrez-la sur le tableau blanc pour en faire une tâche.', '此想法在计划中已有位置。请在白板中打开它并转为任务。', 'У этой идеи уже есть место в плане. Откройте её на холсте и превратите там в задачу.'],
  'Die laufende To-do-Warteschlange könnte diese Karte sofort starten. Pausiere sie oder wähle eine andere Spalte.': ['The running to-do queue could start this card at once. Pause it or choose another column.', 'La file d’attente en cours pourrait lancer cette carte aussitôt. Mettez-la en pause ou choisissez une autre colonne.', '正在运行的待办队列可能会立即启动此卡片。请暂停队列或选择其他列。', 'Работающая очередь может сразу запустить эту карточку. Приостановите её или выберите другой столбец.'],
  'Die gewählte Vorgängerkarte ist nicht mehr in dieser Spalte. Prüfe die Platzierung erneut.': ['The card it should follow is no longer in this column. Check the position again.', 'La carte qui devait la précéder n’est plus dans cette colonne. Vérifiez de nouveau la position.', '所选的前一张卡片已不在此列。请重新检查位置。', 'Карточки, за которой она должна идти, больше нет в этом столбце. Проверьте место ещё раз.'],
  // The same idea twice
  'Idee in diesem Projekt nicht gefunden.': ['This idea is no longer in this project.', 'Cette idée n’est plus dans ce projet.', '此项目中已没有该想法。', 'Этой идеи в проекте больше нет.'],
  'Ungültige Vergleichsquelle.': ['This source cannot be compared.', 'Cette source ne peut pas être comparée.', '无法比较此来源。', 'Этот источник нельзя сравнить.'],
  'Die Idee oder Quelle hat sich seit der Vorschau geändert. Bitte erneut prüfen.': ['The idea or its source changed after the preview. Check again.', 'L’idée ou sa source a changé depuis l’aperçu. Vérifiez de nouveau.', '预览后想法或来源已更改。请再次检查。', 'После просмотра идея или источник изменились. Проверьте ещё раз.'],
  'Diese Quelle wurde bereits verknüpft.': ['This source is already linked.', 'Cette source est déjà liée.', '此来源已关联。', 'Этот источник уже связан.'],
  'Diese Idee ist bereits einer anderen Idee zugeordnet.': ['This idea already belongs to another one.', 'Cette idée est déjà rattachée à une autre.', '此想法已归入另一个想法。', 'Эта идея уже отнесена к другой.'],
  'Diese Quelle wurde aufgeteilt. Nimm die Teilung an der ursprünglichen Notiz zurück.': ['This source was split. Undo the split at the original note.', 'Cette source a été divisée. Annulez la division sur la note d’origine.', '此来源已拆分。请在原始笔记中撤销拆分。', 'Этот источник разделён. Отмените разделение в исходной заметке.'],
  'Verknüpfung auf dieser Idee nicht gefunden.': ['This idea has no such link.', 'Cette idée n’a pas ce lien.', '在此想法中找不到该关联。', 'У этой идеи нет такой связи.'],
  // One note split into a rule and a task
  'Regel und Aufgabe brauchen je einen Titel mit höchstens 160 Zeichen.': ['The rule and the task each need a title of up to 160 characters.', 'La règle et la tâche doivent avoir chacune un titre de 160 caractères au maximum.', '规则和任务都需要不超过 160 个字符的标题。', 'Правилу и задаче нужны названия длиной до 160 символов.'],
  'Die Teilung braucht eine Bestätigung.': ['Confirm the split first.', 'Confirmez d’abord la division.', '请先确认拆分。', 'Сначала подтвердите разделение.'],
  'Diese Notiz ist bereits aufgeteilt.': ['This note is already split.', 'Cette note est déjà divisée.', '此笔记已拆分。', 'Эта заметка уже разделена.'],
  'Die Notiz hat sich geändert. Bitte erneut prüfen.': ['The note has changed. Check again.', 'La note a changé. Vérifiez de nouveau.', '笔记已更改。请再次检查。', 'Заметка изменилась. Проверьте ещё раз.'],
  'Diese Notiz ist bereits verbunden oder übernommen und lässt sich nicht mehr aufteilen.': ['This note is already linked or on the board and can no longer be split.', 'Cette note est déjà liée ou reprise et ne peut plus être divisée.', '此笔记已关联或已采用，无法再拆分。', 'Эта заметка уже связана или перенесена, разделить её больше нельзя.'],
  'Diese Notiz ist nicht aufgeteilt.': ['This note is not split.', 'Cette note n’est pas divisée.', '此笔记未拆分。', 'Эта заметка не разделена.'],
  'Regel oder Aufgabe wurde bereits bearbeitet. Die Teilung bleibt deshalb bestehen.': ['The rule or the task was already edited, so the split stays.', 'La règle ou la tâche a déjà été modifiée. La division est donc conservée.', '规则或任务已被编辑，因此保留拆分。', 'Правило или задачу уже изменили, поэтому разделение остаётся.'],
  // Ideas from Trello
  'Das Trello-Board hat sich seit der Vorschau geändert. Bitte erneut prüfen.': ['The Trello board changed after the preview. Check again.', 'Le tableau Trello a changé depuis l’aperçu. Vérifiez de nouveau.', '预览后 Trello 看板已更改。请再次检查。', 'После просмотра доска Trello изменилась. Проверьте ещё раз.'],
  'Das Trello-Board hat sich seit dem Vergleich geändert. Bitte erneut prüfen.': ['The Trello board changed after the comparison. Check again.', 'Le tableau Trello a changé depuis la comparaison. Vérifiez de nouveau.', '比较后 Trello 看板已更改。请再次检查。', 'После сравнения доска Trello изменилась. Проверьте ещё раз.'],
  'Die lokale Idee wurde seit dem Vergleich geändert. Bitte erneut prüfen.': ['The idea on this device changed after the comparison. Check again.', 'L’idée sur cet appareil a changé depuis la comparaison. Vérifiez de nouveau.', '比较后此设备上的想法已更改。请再次检查。', 'После сравнения идея на этом устройстве изменилась. Проверьте ещё раз.'],
  'Ungültiger Ideenbereich.': ['Choose where the ideas should go.', 'Choisissez où placer les idées.', '请选择想法的存放位置。', 'Выберите, куда поместить идеи.'],
  'Bitte gültige Trello-Karten einmalig auswählen.': ['Choose Trello cards, each of them once.', 'Choisissez des cartes Trello, une seule fois chacune.', '请选择 Trello 卡片，每张只选一次。', 'Выберите карточки Trello, каждую один раз.'],
  'Eine gewählte Trello-Karte kann nicht als Idee übernommen werden.': ['One of the chosen Trello cards cannot become an idea.', 'Une des cartes Trello choisies ne peut pas devenir une idée.', '某张所选的 Trello 卡片无法转为想法。', 'Одну из выбранных карточек Trello нельзя сделать идеей.'],
  'Diese Trello-Karte ist in diesem Projekt nicht als Idee vorgemerkt.': ['This Trello card is not kept as an idea in this project.', 'Cette carte Trello n’est pas gardée comme idée dans ce projet.', '此 Trello 卡片在该项目中未记为想法。', 'Эта карточка Trello не сохранена в проекте как идея.'],
  'Die vorgemerkte Idee ist nicht mehr verfügbar.': ['The kept idea is no longer there.', 'L’idée gardée n’est plus disponible.', '已记下的想法不再可用。', 'Сохранённой идеи больше нет.'],
  'Wähle mindestens ein Feld zur Übernahme.': ['Choose at least one field to take over.', 'Choisissez au moins un champ à reprendre.', '请至少选择一个要采用的字段。', 'Выберите хотя бы одно поле для переноса.'],
} as const satisfies Phrases;
