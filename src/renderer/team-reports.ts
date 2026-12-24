/** What this device says about the team, in one language only: German, English, French, Chinese, Russian.
 * The message itself stays as it is, because code and tests compare it. */
export const teamReports: Record<string, readonly [string, string, string, string, string]> = {
  // Creating a card for the team
  'Projektlauf zuerst anhalten, bevor du eine Aufgabe anlegst.': [
    'Projektlauf zuerst anhalten, bevor du eine Aufgabe anlegst.',
    'Pause the project run before you create a task.',
    'Mettez l’exécution du projet en pause avant de créer une tâche.',
    '请先暂停项目运行，再创建任务。', 'Приостановите запуск проекта, прежде чем создавать задачу.'],
  'Team card creation is no longer permitted.': [
    'Du darfst in diesem Projekt keine Karten mehr anlegen. Frag den Team-Owner oder einen Projekt-Admin.',
    'You may no longer create cards in this project. Ask the team owner or a project admin.',
    'Vous ne pouvez plus créer de cartes dans ce projet. Adressez-vous au propriétaire ou à un administrateur du projet.',
    '你已不能在此项目中创建卡片。请联系团队所有者或项目管理员。', 'Вы больше не можете создавать карточки в этом проекте. Обратитесь к владельцу команды или администратору проекта.'],
  'Resolve the pending team card before creating another.': [
    'Eine frühere Karte wartet noch auf die Bestätigung des Teamservers. Kläre sie zuerst.',
    'An earlier card is still waiting for the team server to confirm it. Settle that one first.',
    'Une carte précédente attend encore la confirmation du serveur d’équipe. Réglez d’abord celle-ci.',
    '之前的一张卡片仍在等待团队服务器确认。请先处理该卡片。', 'Предыдущая карточка ещё ждёт подтверждения сервера команды. Сначала разберитесь с ней.'],
  'Team card creation outbox is full.': [
    'Auf diesem Gerät warten zu viele neue Karten auf das Senden. Stelle zuerst die Verbindung zum Teamserver her.',
    'Too many new cards are waiting to be sent on this device. Reconnect to the team server first.',
    'Trop de nouvelles cartes attendent l’envoi sur cet appareil. Rétablissez d’abord la connexion au serveur d’équipe.',
    '此设备上等待发送的新卡片过多。请先恢复与团队服务器的连接。', 'На этом устройстве ждёт отправки слишком много новых карточек. Сначала восстановите связь с сервером команды.'],
  'Team card creation ID belongs to another project or member.': [
    'Diese wartende Karte gehört zu einem anderen Projekt oder Teamkonto.',
    'This waiting card belongs to another project or team account.',
    'Cette carte en attente appartient à un autre projet ou compte d’équipe.',
    '这张等待中的卡片属于其他项目或团队账户。', 'Эта ожидающая карточка относится к другому проекту или аккаунту команды.'],
  'Pending team card creation was not found.': [
    'Die wartende Karte ist auf diesem Gerät nicht mehr gespeichert.',
    'The waiting card is no longer saved on this device.',
    'La carte en attente n’est plus enregistrée sur cet appareil.',
    '此设备上已不再保存这张等待中的卡片。', 'Ожидающая карточка больше не сохранена на этом устройстве.'],
  'Team card confirmation does not match the saved command.': [
    'Die Bestätigung des Teamservers passt nicht zur gespeicherten Karte. Prüfe das Board, bevor du sie noch einmal anlegst.',
    'The confirmation of the team server does not match the saved card. Check the board before you create it again.',
    'La confirmation du serveur d’équipe ne correspond pas à la carte enregistrée. Vérifiez le tableau avant de la créer à nouveau.',
    '团队服务器的确认与已保存的卡片不符。请先检查看板，再重新创建。', 'Подтверждение сервера команды не совпадает с сохранённой карточкой. Проверьте доску, прежде чем создавать её снова.'],
  'Team card creation has not been confirmed.': [
    'Der Teamserver hat die neue Karte noch nicht bestätigt.',
    'The team server has not confirmed the new card yet.',
    'Le serveur d’équipe n’a pas encore confirmé la nouvelle carte.',
    '团队服务器尚未确认新卡片。', 'Сервер команды ещё не подтвердил новую карточку.'],
  'Pending team card creation cannot be rejected.': [
    'Diese wartende Karte lässt sich gerade nicht verwerfen. Lade neu.',
    'This waiting card cannot be discarded right now. Reload.',
    'Cette carte en attente ne peut pas être abandonnée pour le moment. Rechargez.',
    '目前无法放弃这张等待中的卡片。请重新加载。', 'Эту ожидающую карточку сейчас нельзя отменить. Обновите данные.'],
  'Team card recovery is unavailable.': [
    'Wartende Karten lassen sich gerade nicht wiederherstellen.',
    'Waiting cards cannot be restored right now.',
    'Les cartes en attente ne peuvent pas être récupérées pour le moment.',
    '目前无法恢复等待中的卡片。', 'Ожидающие карточки сейчас нельзя восстановить.'],
  'Saved team card creation is invalid.': [
    'Eine wartende Karte auf diesem Gerät ist beschädigt.',
    'A waiting card on this device is damaged.',
    'Une carte en attente sur cet appareil est endommagée.',
    '此设备上一张等待中的卡片已损坏。', 'Ожидающая карточка на этом устройстве повреждена.'],
  'Saved team card creations could not be read.': [
    'Die wartenden Karten auf diesem Gerät sind nicht lesbar.',
    'The waiting cards on this device cannot be read.',
    'Les cartes en attente sur cet appareil sont illisibles.',
    '无法读取此设备上等待中的卡片。', 'Ожидающие карточки на этом устройстве не читаются.'],
  'Saved team card creations are too large.': [
    'Die wartenden Karten auf diesem Gerät sind zu groß zum Laden.',
    'The waiting cards on this device are too large to load.',
    'Les cartes en attente sur cet appareil sont trop volumineuses pour être chargées.',
    '此设备上等待中的卡片过大，无法加载。', 'Ожидающие карточки на этом устройстве слишком велики для загрузки.'],
  'Saved team card creations are invalid.': [
    'Die wartenden Karten auf diesem Gerät sind beschädigt.',
    'The waiting cards on this device are damaged.',
    'Les cartes en attente sur cet appareil sont endommagées.',
    '此设备上等待中的卡片已损坏。', 'Ожидающие карточки на этом устройстве повреждены.'],
  'Saved team card creations could not be decrypted.': [
    'Die wartenden Karten lassen sich mit diesem Benutzerkonto nicht öffnen.',
    'The waiting cards cannot be opened with this user account.',
    'Les cartes en attente ne peuvent pas être ouvertes avec ce compte utilisateur.',
    '无法用此用户账户打开等待中的卡片。', 'Ожидающие карточки нельзя открыть под этой учётной записью.'],
  'Protected team card creation storage is unavailable.': [
    'Der geschützte Speicher dieses Geräts ist nicht verfügbar. Die Karte wurde nicht gesendet.',
    'The protected storage of this device is not available. The card was not sent.',
    'Le stockage protégé de cet appareil n’est pas disponible. La carte n’a pas été envoyée.',
    '此设备的受保护存储不可用。卡片未发送。', 'Защищённое хранилище устройства недоступно. Карточка не отправлена.'],
  // The agent of a team card
  'Team card already uses this agent.': [
    'Für diese Karte gilt diese Wahl schon.', 'This choice already applies to the card.', 'Ce choix s’applique déjà à la carte.',
    '此卡片已采用该选择。', 'Этот выбор уже действует для карточки.'],
  'Team card has an active agent run. Finish it before choosing its agent.': [
    'An dieser Karte arbeitet gerade ein Agent. Warte auf das Ende des Laufs und wähle dann neu.',
    'An agent is working on this card right now. Wait for the run to end, then choose again.',
    'Un agent travaille en ce moment sur cette carte. Attendez la fin de l’exécution, puis choisissez à nouveau.',
    '智能体正在处理此卡片。请等待运行结束后再选择。', 'С этой карточкой сейчас работает агент. Дождитесь конца запуска и выберите снова.'],
  'The fixed agent of this team card is not released on the host device.': [
    'Der feste Agent dieser Karte ist auf dem Gerät des Team-Owners noch nicht freigegeben. Die Karte blieb, wo sie war.',
    'The fixed agent of this card is not released on the team owner’s device yet. The card stayed where it was.',
    'L’agent fixé de cette carte n’est pas encore autorisé sur l’appareil du propriétaire. La carte n’a pas bougé.',
    '团队所有者的设备尚未允许此卡片的固定智能体。卡片保持原位。', 'Закреплённый агент карточки ещё не разрешён на устройстве владельца команды. Карточка осталась на месте.'],
  'Mutation ID was already used for another card agent.': [
    'Diese Änderung wurde schon für eine andere Wahl verwendet. Lade die Karte neu und wähle noch einmal.',
    'This change was already used for another choice. Reload the card and choose again.',
    'Cette modification a déjà servi à un autre choix. Rechargez la carte et choisissez à nouveau.',
    '此更改已用于其他选择。请重新加载卡片后再选。', 'Это изменение уже использовано для другого выбора. Обновите карточку и выберите снова.'],
  'This team server cannot fix an agent for a card yet.': [
    'Dieser Teamserver kennt den festen Agenten für Karten noch nicht. Bitte den Teamserver aktualisieren.',
    'This team server does not know fixed agents for cards yet. Please update the team server.',
    'Ce serveur d’équipe ne connaît pas encore les agents fixés par carte. Mettez-le à jour.',
    '此团队服务器尚不支持为卡片固定智能体。请更新团队服务器。', 'Этот сервер команды ещё не умеет закреплять агента за карточкой. Обновите его.'],
  // The base of a team card
  'Team card already starts from this commit.': [
    'Für diese Karte gilt dieser Stand schon.', 'This commit already applies to the card.', 'Cet état s’applique déjà à la carte.',
    '此卡片已采用该提交。', 'Это состояние уже действует для карточки.'],
  'Team card has an active agent run. Finish it before choosing its base.': [
    'An dieser Karte arbeitet gerade ein Agent. Warte auf das Ende des Laufs und wähle die Basis dann neu.',
    'An agent is working on this card right now. Wait for the run to end, then choose the base again.',
    'Un agent travaille en ce moment sur cette carte. Attendez la fin de l’exécution, puis choisissez à nouveau la base.',
    '智能体正在处理此卡片。请等待运行结束后再选择基础。', 'С этой карточкой сейчас работает агент. Дождитесь конца запуска и выберите базу снова.'],
  'Cards in one agreement start from the same base. This card cannot have its own.': [
    'Karten mit gemeinsamer Absprache starten vom selben Stand. Eine eigene Basis geht hier nicht.',
    'Cards in one agreement start from the same commit. An own base is not possible here.',
    'Les cartes d’un même accord partent du même état. Une base propre n’est pas possible ici.',
    '同一约定中的卡片从同一提交开始，此处不能单独设置基础。', 'Карточки одной договорённости начинают с одного состояния. Своя база здесь невозможна.'],
  'The repository of the host device does not contain this commit.': [
    'Dieser Stand fehlt auf dem Gerät des Team-Owners. Übertrage den Branch zuerst zum gemeinsamen Repository, dann holt ihn der Owner.',
    'This commit is missing on the team owner’s device. Push the branch to the shared repository first, then the owner fetches it.',
    'Cet état manque sur l’appareil du propriétaire. Envoyez d’abord la branche au dépôt commun, puis le propriétaire la récupère.',
    '团队所有者的设备缺少此提交。请先将分支推送到共享仓库，再由所有者获取。', 'На устройстве владельца команды нет этого состояния. Сначала отправьте ветку в общий репозиторий, затем владелец её получит.'],
  'This team card already has a work folder on the host device. Its base stays.': [
    'Diese Karte hat auf dem Gerät des Team-Owners schon einen Arbeitsordner. Ihre Basis bleibt.',
    'This card already has a work folder on the team owner’s device. Its base stays.',
    'Cette carte a déjà un dossier de travail sur l’appareil du propriétaire. Sa base reste.',
    '此卡片在团队所有者的设备上已有工作文件夹，其基础保持不变。', 'У этой карточки уже есть рабочая папка на устройстве владельца команды. Её база не меняется.'],
  'This project uses connected repositories. Their confirmed commit is the base.': [
    'Dieses Projekt nutzt verbundene Repositories. Dort gilt der bestätigte Stand als Basis.',
    'This project uses connected repositories. Their confirmed commit is the base.',
    'Ce projet utilise des dépôts connectés. Leur état confirmé sert de base.',
    '此项目使用已连接的仓库，以其已确认的提交为基础。', 'Этот проект использует подключённые репозитории. Базой служит их подтверждённое состояние.'],
  'Mutation ID was already used for another card base.': [
    'Diese Änderung wurde schon für eine andere Basis verwendet. Lade die Karte neu und wähle noch einmal.',
    'This change was already used for another base. Reload the card and choose again.',
    'Cette modification a déjà servi à une autre base. Rechargez la carte et choisissez à nouveau.',
    '此更改已用于其他基础。请重新加载卡片后再选。', 'Это изменение уже использовано для другой базы. Обновите карточку и выберите снова.'],
  'This team server cannot fix a base for a card yet.': [
    'Dieser Teamserver kennt die eigene Basis für Karten noch nicht. Bitte den Teamserver aktualisieren.',
    'This team server does not know an own base for cards yet. Please update the team server.',
    'Ce serveur d’équipe ne connaît pas encore les bases par carte. Mettez-le à jour.',
    '此团队服务器尚不支持为卡片设置基础。请更新团队服务器。', 'Этот сервер команды ещё не знает отдельной базы для карточек. Обновите его.'],
  // Rules and files for agents in a hosted project
  'This text may name credentials or private paths. Nothing was saved.': [
    'Der Text könnte Zugangsdaten oder private Pfade nennen. Es wurde nichts gespeichert.',
    'The text may name credentials or private paths. Nothing was saved.',
    'Le texte pourrait mentionner des identifiants ou des chemins privés. Rien n’a été enregistré.',
    '该文本可能包含凭据或私有路径。未保存任何内容。', 'В тексте могут быть учётные данные или личные пути. Ничего не сохранено.'],
  'Project rules changed. Reload before saving them.': [
    'Die Projektregeln wurden inzwischen geändert. Lade den aktuellen Stand und speichere dann noch einmal.',
    'The project rules have changed in the meantime. Load the current version, then save again.',
    'Les règles du projet ont été modifiées entre-temps. Chargez la version actuelle, puis enregistrez à nouveau.',
    '项目规则已被更改。请加载当前版本后再保存。', 'Правила проекта тем временем изменились. Загрузите текущую версию и сохраните ещё раз.'],
  'Team card has an active agent run. Finish it before changing its files.': [
    'An dieser Karte arbeitet gerade ein Agent. Warte auf das Ende des Laufs und ändere die Dateien dann.',
    'An agent is working on this card right now. Wait for the run to end, then change the files.',
    'Un agent travaille en ce moment sur cette carte. Attendez la fin de l’exécution, puis modifiez les fichiers.',
    '智能体正在处理此卡片。请等待运行结束后再更改文件。', 'С этой карточкой сейчас работает агент. Дождитесь конца запуска, затем измените файлы.'],
  'Mutation ID was already used for other files of a card.': [
    'Diese Änderung wurde schon für andere Dateien verwendet. Lade die Karte neu und versuch es noch einmal.',
    'This change was already used for other files. Reload the card and try again.',
    'Cette modification a déjà servi à d’autres fichiers. Rechargez la carte et réessayez.',
    '此更改已用于其他文件。请重新加载卡片后重试。', 'Это изменение уже использовано для других файлов. Обновите карточку и повторите попытку.'],
  // The rules of a team column
  'This team server cannot share the rules of a column yet.': [
    'Dieser Teamserver kennt Regeln für Spalten noch nicht. Bitte den Teamserver aktualisieren.',
    'This team server does not know rules for columns yet. Please update the team server.',
    'Ce serveur d’équipe ne connaît pas encore les règles de colonne. Mettez-le à jour.',
    '此团队服务器尚不支持列规则。请更新团队服务器。', 'Этот сервер команды ещё не знает правил столбцов. Обновите его.'],
  'This team column lets a card go on only with an approval.': [
    'Aus dieser Spalte gehen Karten nur mit einer Freigabe weiter. Öffne die Karte und gib sie dort frei.',
    'Cards leave this column only with an approval. Open the card and approve it there.',
    'Les cartes ne quittent cette colonne qu’avec un accord. Ouvrez la carte et donnez-le.',
    '卡片只有经批准才能离开此列。请打开卡片并在那里批准。', 'Карточки уходят из этого столбца только с разрешения. Откройте карточку и дайте его там.'],
  'This team column only allows reading. Update the app or reload the board before starting an agent.': [
    'Diese Spalte erlaubt nur Lesen. Lade das Board neu und starte dann noch einmal. Hilft das nicht, aktualisiere Branchloom.',
    'This column only allows reading. Reload the board, then start again. If that does not help, update Branchloom.',
    'Cette colonne n’autorise que la lecture. Rechargez le tableau, puis relancez. Si cela ne suffit pas, mettez Branchloom à jour.',
    '此列仅允许读取。请重新加载看板后再次启动。如果仍然无效，请更新 Branchloom。', 'Этот столбец разрешает только чтение. Обновите доску и запустите снова. Если не поможет, обновите Branchloom.'],
  'Choose an agent for this team column first.': [
    'Diese Spalte hat noch keinen Agenten. Ohne ihn lässt sich kein Start anbieten.',
    'This column has no agent yet. Without one, no start can be offered.',
    'Cette colonne n’a pas encore d’agent. Sans lui, aucun démarrage ne peut être proposé.',
    '此列还没有智能体，因此无法提供启动。', 'У этого столбца ещё нет агента. Без него запуск предложить нельзя.'],
  'Only Codex and Claude can be limited to reading in a team column.': [
    '„Nur lesen“ geht nur bei Codex und Claude. Diese Spalte hat einen anderen Agenten.',
    '“Read only” works only with Codex and Claude. This column has another agent.',
    '« Lecture seule » ne fonctionne qu’avec Codex et Claude. Cette colonne a un autre agent.',
    '“只读”仅适用于 Codex 和 Claude，而此列使用其他智能体。', '«Только чтение» работает лишь с Codex и Claude. У этого столбца другой агент.'],
  'A team column that only allows reading leaves no change to go on with.': [
    'Eine Spalte, die nur Lesen erlaubt, hinterlässt keine Änderung. Von selbst geht die Karte deshalb nicht weiter.',
    'A column that only allows reading leaves no change. That is why the card does not go on by itself.',
    'Une colonne en lecture seule ne laisse aucune modification. La carte n’avance donc pas d’elle-même.',
    '只读列不会留下更改，因此卡片不会自动继续。', 'Столбец только для чтения не оставляет изменений. Поэтому карточка сама дальше не идёт.'],
  'The next team column has to be further to the right.': [
    'Die nächste Spalte muss weiter rechts liegen. Wähle eine andere.',
    'The next column has to be further to the right. Choose another one.',
    'La colonne suivante doit se trouver plus à droite. Choisissez-en une autre.',
    '下一列必须更靠右。请选择其他列。', 'Следующий столбец должен быть правее. Выберите другой.'],
  'No card goes by itself to the last team column or to one that starts an agent.': [
    'Von selbst geht im Team keine Karte in die letzte Spalte oder in eine, die sofort einen Agenten startet. Wähle eine andere.',
    'In a team, no card goes by itself to the last column or to one that starts an agent at once. Choose another one.',
    'En équipe, aucune carte ne passe seule dans la dernière colonne ni dans une colonne qui lance aussitôt un agent. Choisissez-en une autre.',
    '在团队中，卡片不会自动进入最后一列或会立即启动智能体的列。请选择其他列。', 'В команде карточка не переходит сама в последний столбец или в тот, что сразу запускает агента. Выберите другой.'],
  'Pause the project queue before changing the rules of a team column in its route.': [
    'Der Projektlauf nutzt diese Spalte gerade. Pausiere ihn, bevor du ihre Regeln änderst.',
    'The project run is using this column right now. Pause it before you change its rules.',
    'L’exécution du projet utilise cette colonne. Mettez-la en pause avant de changer ses règles.',
    '项目运行正在使用此列。请先暂停，再更改其规则。', 'Запуск проекта сейчас использует этот столбец. Приостановите его, прежде чем менять правила.'],
  'Only the owner can allow this on the device that runs the project.': [
    'Das kann nur der Owner in seiner App erlauben, denn es gilt für sein Gerät.',
    'Only the owner can allow this in their own app, because it applies to that device.',
    'Seul le propriétaire peut l’autoriser dans son application, car cela concerne son appareil.',
    '只有所有者能在自己的应用中允许此操作，因为它作用于其设备。', 'Разрешить это может только владелец в своём приложении, ведь это касается его устройства.'],
  'No device of this team starts agents by itself.': [
    'In diesem Team startet kein Gerät von selbst Agenten. Biete den Start stattdessen an.',
    'No device in this team starts agents by itself. Offer the start instead.',
    'Aucun appareil de cette équipe ne démarre d’agent de lui-même. Proposez plutôt le démarrage.',
    '此团队中没有设备会自动启动智能体。请改为提供启动。', 'В этой команде ни одно устройство не запускает агентов само. Вместо этого предложите запуск.'],
  // What a team card waits for
  'Team card release is not permitted.': [
    'Freigeben dürfen Owner und Admins mit Planfreigabe. Frag den Team-Owner.',
    'Owners and admins who accept plans can release cards. Ask the team owner.',
    'Seuls les propriétaires et admins qui valident les plans peuvent valider. Adressez-vous au propriétaire.',
    '只有可批准计划的所有者和管理员才能放行。请联系团队所有者。', 'Разрешать могут владельцы и администраторы, которые утверждают планы. Обратитесь к владельцу команды.'],
  'Team card release changed. Reload before retrying.': [
    'Die Karten haben sich inzwischen geändert. Prüfe den aktuellen Stand und entscheide neu.',
    'The cards have changed in the meantime. Check the current state, then decide again.',
    'Les cartes ont changé entre-temps. Vérifiez l’état actuel, puis décidez à nouveau.',
    '卡片已被更改。请查看当前状态后再决定。', 'Карточки тем временем изменились. Проверьте текущее состояние и решите заново.'],
  'This team card is not finished yet. It cannot release another card.': [
    'Diese Karte ist noch nicht erledigt. Sie gibt noch keine andere frei.',
    'This card is not finished yet. It cannot release another one.',
    'Cette carte n’est pas encore terminée. Elle ne peut pas en débloquer une autre.',
    '此卡片尚未完成，不能放行其他卡片。', 'Эта карточка ещё не готова. Другую она пока не освобождает.'],
  'An agent is still working on one of these team cards. Wait for its run to end.': [
    'An einer dieser Karten arbeitet noch ein Agent. Warte auf das Ende des Laufs.',
    'An agent is still working on one of these cards. Wait for its run to end.',
    'Un agent travaille encore sur l’une de ces cartes. Attendez la fin de l’exécution.',
    '仍有智能体在处理其中一张卡片。请等待运行结束。', 'С одной из этих карточек ещё работает агент. Дождитесь конца запуска.'],
  'The agreement of the finished team card needs attention before it can release another card.': [
    'Die Absprache der erledigten Karte ist noch offen. Klärt sie zuerst.',
    'The agreement of the finished card is still open. Settle it first.',
    'L’accord de la carte terminée est encore ouvert. Réglez-le d’abord.',
    '已完成卡片的约定尚未处理。请先解决。', 'Договорённость готовой карточки ещё открыта. Сначала уладьте её.'],
  'Invalid team card release.': [
    'Diese Freigabe passt nicht zum aktuellen Board. Lade neu und versuche es noch einmal.',
    'This release does not fit the current board. Reload and try again.',
    'Cette validation ne correspond pas au tableau actuel. Rechargez et réessayez.',
    '此放行与当前看板不符。请重新加载后再试。', 'Это разрешение не подходит к текущей доске. Обновите её и повторите попытку.'],
  'This team server cannot release cards finished by hand yet.': [
    'Dieser Teamserver kann von Hand erledigte Karten noch nicht freigeben. Bitte den Teamserver aktualisieren.',
    'This team server cannot release cards finished by hand yet. Please update the team server.',
    'Ce serveur d’équipe ne peut pas encore débloquer les cartes terminées à la main. Mettez-le à jour.',
    '此团队服务器尚不支持放行手动完成的卡片。请更新团队服务器。', 'Этот сервер команды ещё не умеет разрешать карточки, выполненные вручную. Обновите его.'],
  'Team run order change is not permitted.': [
    'Worauf eine Karte wartet, legen Owner und Admins mit Planfreigabe fest. Frag den Team-Owner.',
    'Owners and admins who accept plans decide what a card waits for. Ask the team owner.',
    'Les propriétaires et admins qui valident les plans décident de ce qu’une carte attend. Adressez-vous au propriétaire.',
    '由可批准计划的所有者和管理员决定卡片等待什么。请联系团队所有者。', 'Что ждёт карточка, решают владельцы и администраторы, которые утверждают планы. Обратитесь к владельцу команды.'],
  'Team run order changed. Reload before retrying.': [
    'Eine der beiden Karten hat sich inzwischen geändert. Prüfe den aktuellen Stand und wähle dann neu.',
    'One of the two cards has changed in the meantime. Check the current state, then choose again.',
    'L’une des deux cartes a changé entre-temps. Vérifiez l’état actuel, puis choisissez à nouveau.',
    '两张卡片中的一张已被更改。请查看当前状态后再选择。', 'Одна из двух карточек тем временем изменилась. Проверьте текущее состояние и выберите снова.'],
  'Team run order is locked by an active run.': [
    'An einer der beiden Karten arbeitet gerade ein Agent, oder das Projekt pausiert. Versuch es danach noch einmal.',
    'An agent is working on one of the two cards right now, or the project is paused. Try again afterwards.',
    'Un agent travaille en ce moment sur l’une des deux cartes, ou le projet est en pause. Réessayez ensuite.',
    '智能体正在处理其中一张卡片，或项目已暂停。请稍后再试。', 'С одной из двух карточек сейчас работает агент, или проект приостановлен. Повторите попытку позже.'],
  // Moving, planning and the calendar
  'Pause the project queue and finish the active run before moving this card.': [
    'Pausiere die Warteschlange und warte auf das Ende des Laufs, bevor du diese Karte verschiebst.',
    'Pause the project queue and finish the active run before moving this card.',
    'Mettez la file du projet en pause et attendez la fin de l’exécution avant de déplacer cette carte.',
    '请先暂停项目队列并等待当前运行结束，再移动此卡片。', 'Приостановите очередь проекта и дождитесь конца запуска, прежде чем перемещать эту карточку.'],
  'The team coordinator must be updated before submitting a planning date. No proposal was sent.': [
    'Der Teamserver kennt noch keinen geplanten Tag und muss dafür aktualisiert werden. Der Vorschlag wurde nicht gesendet.',
    'The team server does not know planned days yet and has to be updated first. The proposal was not sent.',
    'Le serveur d’équipe ne gère pas encore le jour prévu et doit d’abord être mis à jour. La proposition n’a pas été envoyée.',
    '团队服务器尚不支持计划日期，需要先更新。建议未发送。', 'Сервер команды ещё не знает планируемых дат, сначала его нужно обновить. Предложение не отправлено.'],
  'This project calendar has reached its current 500-event limit.': [
    'Der Kalender dieses Projekts ist voll. Er fasst 500 Termine.',
    'The calendar of this project is full. It holds 500 events.',
    'Le calendrier de ce projet est plein. Il contient 500 événements au maximum.',
    '此项目的日历已满，最多可容纳 500 个日程。', 'Календарь этого проекта заполнен. В нём помещается 500 событий.'],
  'Calendar details or participants are invalid. Refresh the team roster and try again.': [
    'Die Angaben zum Termin oder die Teilnehmenden passen nicht. Lade das Team neu und versuch es noch einmal.',
    'The details or participants of the event do not fit. Reload the team and try again.',
    'Les détails ou les participants de l’événement ne conviennent pas. Rechargez l’équipe et réessayez.',
    '日程信息或参与者不符合要求。请重新加载团队后再试。', 'Данные события или участники не подходят. Обновите команду и повторите попытку.'],
  // Drafts and messages waiting on this device
  'Team draft outbox is full. Reconnect before editing more.': [
    'Auf diesem Gerät warten zu viele Entwürfe auf das Senden. Stelle zuerst die Verbindung zum Teamserver her.',
    'Too many drafts are waiting to be sent on this device. Reconnect to the team server first.',
    'Trop de brouillons attendent l’envoi sur cet appareil. Rétablissez d’abord la connexion au serveur d’équipe.',
    '此设备上等待发送的草稿过多。请先恢复与团队服务器的连接。', 'На этом устройстве ждёт отправки слишком много черновиков. Сначала восстановите связь с сервером команды.'],
  'Saved team draft updates could not be read.': [
    'Die wartenden Entwürfe auf diesem Gerät sind nicht lesbar.',
    'The waiting drafts on this device cannot be read.',
    'Les brouillons en attente sur cet appareil sont illisibles.',
    '无法读取此设备上等待中的草稿。', 'Ожидающие черновики на этом устройстве не читаются.'],
  'Saved team draft updates are too large.': [
    'Die wartenden Entwürfe auf diesem Gerät sind zu groß zum Laden.',
    'The waiting drafts on this device are too large to load.',
    'Les brouillons en attente sur cet appareil sont trop volumineux pour être chargés.',
    '此设备上等待中的草稿过大，无法加载。', 'Ожидающие черновики на этом устройстве слишком велики для загрузки.'],
  'Saved team draft updates are invalid.': [
    'Die wartenden Entwürfe auf diesem Gerät sind beschädigt.',
    'The waiting drafts on this device are damaged.',
    'Les brouillons en attente sur cet appareil sont endommagés.',
    '此设备上等待中的草稿已损坏。', 'Ожидающие черновики на этом устройстве повреждены.'],
  'Saved team draft updates could not be decrypted.': [
    'Die wartenden Entwürfe lassen sich mit diesem Benutzerkonto nicht öffnen.',
    'The waiting drafts cannot be opened with this user account.',
    'Les brouillons en attente ne peuvent pas être ouverts avec ce compte utilisateur.',
    '无法用此用户账户打开等待中的草稿。', 'Ожидающие черновики нельзя открыть под этой учётной записью.'],
  'Protected team draft storage is unavailable.': [
    'Der geschützte Speicher dieses Geräts ist nicht verfügbar. Der Entwurf wurde nicht gesendet.',
    'The protected storage of this device is not available. The draft was not sent.',
    'Le stockage protégé de cet appareil n’est pas disponible. Le brouillon n’a pas été envoyé.',
    '此设备的受保护存储不可用。草稿未发送。', 'Защищённое хранилище устройства недоступно. Черновик не отправлен.'],
  'Resolve the pending team project message before writing another.': [
    'Eine frühere Nachricht ist noch nicht bestätigt. Kläre sie zuerst.',
    'An earlier message is not confirmed yet. Settle that one first.',
    'Un message précédent n’est pas encore confirmé. Réglez d’abord celui-ci.',
    '之前的一条消息尚未确认。请先处理该消息。', 'Предыдущее сообщение ещё не подтверждено. Сначала разберитесь с ним.'],
  'Team project message outbox is full.': [
    'Auf diesem Gerät warten zu viele Nachrichten auf das Senden. Stelle zuerst die Verbindung zum Teamserver her.',
    'Too many messages are waiting to be sent on this device. Reconnect to the team server first.',
    'Trop de messages attendent l’envoi sur cet appareil. Rétablissez d’abord la connexion au serveur d’équipe.',
    '此设备上等待发送的消息过多。请先恢复与团队服务器的连接。', 'На этом устройстве ждёт отправки слишком много сообщений. Сначала восстановите связь с сервером команды.'],
  'Team project message belongs to another account.': [
    'Diese Nachricht gehört zu einem anderen Teamkonto.',
    'This message belongs to another team account.',
    'Ce message appartient à un autre compte d’équipe.',
    '此消息属于其他团队账户。', 'Это сообщение относится к другому аккаунту команды.'],
  'Team project message is already being sent.': [
    'Diese Nachricht wird gerade gesendet.',
    'This message is being sent right now.',
    'Ce message est en cours d’envoi.',
    '正在发送此消息。', 'Это сообщение уже отправляется.'],
  'Team project message is still being sent.': [
    'Diese Nachricht wird noch gesendet. Warte kurz.',
    'This message is still being sent. Wait a moment.',
    'Ce message est encore en cours d’envoi. Patientez un instant.',
    '此消息仍在发送中。请稍候。', 'Это сообщение ещё отправляется. Подождите немного.'],
  'Team project message is being discarded.': [
    'Diese Nachricht wird gerade verworfen.',
    'This message is being discarded right now.',
    'Ce message est en cours de suppression.',
    '正在放弃此消息。', 'Это сообщение удаляется.'],
  'Team project message is already being discarded.': [
    'Diese Nachricht wird schon verworfen.',
    'This message is already being discarded.',
    'Ce message est déjà en cours de suppression.',
    '已在放弃此消息。', 'Это сообщение уже удаляется.'],
  'Saved team project messages could not be read.': [
    'Die wartenden Nachrichten auf diesem Gerät sind nicht lesbar.',
    'The waiting messages on this device cannot be read.',
    'Les messages en attente sur cet appareil sont illisibles.',
    '无法读取此设备上等待中的消息。', 'Ожидающие сообщения на этом устройстве не читаются.'],
  'Saved team project messages are too large.': [
    'Die wartenden Nachrichten auf diesem Gerät sind zu groß zum Laden.',
    'The waiting messages on this device are too large to load.',
    'Les messages en attente sur cet appareil sont trop volumineux pour être chargés.',
    '此设备上等待中的消息过大，无法加载。', 'Ожидающие сообщения на этом устройстве слишком велики для загрузки.'],
  'Saved team project messages are invalid.': [
    'Die wartenden Nachrichten auf diesem Gerät sind beschädigt.',
    'The waiting messages on this device are damaged.',
    'Les messages en attente sur cet appareil sont endommagés.',
    '此设备上等待中的消息已损坏。', 'Ожидающие сообщения на этом устройстве повреждены.'],
  'Saved team project messages could not be decrypted.': [
    'Die wartenden Nachrichten lassen sich mit diesem Benutzerkonto nicht öffnen.',
    'The waiting messages cannot be opened with this user account.',
    'Les messages en attente ne peuvent pas être ouverts avec ce compte utilisateur.',
    '无法用此用户账户打开等待中的消息。', 'Ожидающие сообщения нельзя открыть под этой учётной записью.'],
  'Protected team project message storage is unavailable.': [
    'Der geschützte Speicher dieses Geräts ist nicht verfügbar. Die Nachricht wurde nicht gesendet.',
    'The protected storage of this device is not available. The message was not sent.',
    'Le stockage protégé de cet appareil n’est pas disponible. Le message n’a pas été envoyé.',
    '此设备的受保护存储不可用。消息未发送。', 'Защищённое хранилище устройства недоступно. Сообщение не отправлено.'],
  'Discussion activity unavailable.': [
    'Der Teamserver zeigt gerade nicht, wer in diesem Gespräch aktiv ist.',
    'The team server cannot show who is active in this conversation right now.',
    'Le serveur d’équipe ne peut pas indiquer qui est actif dans cette conversation pour le moment.',
    '团队服务器目前无法显示谁在此对话中活跃。', 'Сервер команды сейчас не показывает, кто активен в этом разговоре.'],
  // Joining a team
  'Ein Teambeitritt läuft bereits.': [
    'Ein Teambeitritt läuft bereits.',
    'You are already joining a team.',
    'Vous êtes déjà en train de rejoindre une équipe.',
    '已有一个加入团队的操作正在进行。', 'Присоединение к команде уже выполняется.'],
  'Finish or cancel the pending team invitation first.': [
    'Schließe zuerst die offene Einladung ab oder brich sie ab.',
    'Finish or cancel the open invitation first.',
    'Terminez ou annulez d’abord l’invitation en cours.',
    '请先完成或取消尚未处理的邀请。', 'Сначала завершите или отмените открытое приглашение.'],
  'No team invitation is waiting to be resumed.': [
    'Auf diesem Gerät wartet keine Einladung mehr.',
    'No invitation is waiting on this device any more.',
    'Aucune invitation n’est plus en attente sur cet appareil.',
    '此设备上已没有等待中的邀请。', 'На этом устройстве больше нет ожидающих приглашений.'],
  'Teamserver nicht erreichbar. Die Einladung wurde nicht eingelöst.': [
    'Teamserver nicht erreichbar. Die Einladung wurde nicht eingelöst.',
    'The team server cannot be reached. The invitation was not used.',
    'Le serveur d’équipe est injoignable. L’invitation n’a pas été utilisée.',
    '无法连接团队服务器。邀请未被使用。', 'Сервер команды недоступен. Приглашение не использовано.'],
  'Coordinator is unavailable. Retry the saved invitation when connected.': [
    'Der Teamserver ist nicht erreichbar. Die Einladung bleibt auf diesem Gerät gespeichert. Versuch es noch einmal, sobald die Verbindung steht.',
    'The team server cannot be reached. The invitation stays saved on this device. Try again once you are connected.',
    'Le serveur d’équipe est injoignable. L’invitation reste enregistrée sur cet appareil. Réessayez une fois la connexion rétablie.',
    '无法连接团队服务器。邀请仍保存在此设备上。连接恢复后请重试。', 'Сервер команды недоступен. Приглашение остаётся на этом устройстве. Повторите попытку, когда появится связь.'],
  'Dieser Teamserver kann das Einladungsziel nicht prüfen. Bitte den Teamserver aktualisieren.': [
    'Dieser Teamserver kann das Einladungsziel nicht prüfen. Bitte den Teamserver aktualisieren.',
    'This team server cannot check where the invitation leads. Please update the team server.',
    'Ce serveur d’équipe ne peut pas vérifier la destination de l’invitation. Mettez-le à jour.',
    '此团队服务器无法检查邀请的目标。请更新团队服务器。', 'Этот сервер команды не может проверить, куда ведёт приглашение. Обновите сервер команды.'],
  'Der Teamserver hat kein gültiges Einladungsziel bestätigt.': [
    'Der Teamserver hat kein gültiges Einladungsziel bestätigt.',
    'The team server did not confirm a valid destination for the invitation.',
    'Le serveur d’équipe n’a pas confirmé de destination valable pour l’invitation.',
    '团队服务器未确认有效的邀请目标。', 'Сервер команды не подтвердил, куда ведёт приглашение.'],
  'Dieses Team ist auf dem Gerät bereits verbunden. Bitte den Owner, das Projekt für dein bestehendes Mitgliedskonto freizugeben.': [
    'Dieses Team ist auf dem Gerät bereits verbunden. Bitte den Owner, das Projekt für dein bestehendes Mitgliedskonto freizugeben.',
    'This team is already connected on this device. Ask the owner to share the project with your existing member account.',
    'Cette équipe est déjà connectée sur cet appareil. Demandez au propriétaire de partager le projet avec votre compte de membre existant.',
    '此设备已连接该团队。请让所有者把项目共享给你现有的成员账户。', 'Эта команда уже подключена на устройстве. Попросите владельца открыть проект для вашего существующего аккаунта участника.'],
  'This device already has another member for this workspace.': [
    'Auf diesem Gerät ist für dieses Team schon ein anderes Mitglied angemeldet.',
    'Another member is already signed in to this team on this device.',
    'Un autre membre est déjà connecté à cette équipe sur cet appareil.',
    '此设备上已有其他成员登录该团队。', 'На этом устройстве в эту команду уже вошёл другой участник.'],
  'Dieser Teamserver unterstützt keine Projekteinladungen. Bitte den Teamserver aktualisieren.': [
    'Dieser Teamserver unterstützt keine Projekteinladungen. Bitte den Teamserver aktualisieren.',
    'This team server does not support project invitations. Please update the team server.',
    'Ce serveur d’équipe ne prend pas en charge les invitations à un projet. Mettez-le à jour.',
    '此团队服务器不支持项目邀请。请更新团队服务器。', 'Этот сервер команды не поддерживает приглашения в проект. Обновите сервер команды.'],
  'Coordinator did not confirm invitation revocation.': [
    'Der Teamserver hat nicht bestätigt, dass die Einladung zurückgezogen ist. Lade neu und prüfe den Stand.',
    'The team server did not confirm that the invitation was withdrawn. Reload and check.',
    'Le serveur d’équipe n’a pas confirmé le retrait de l’invitation. Rechargez et vérifiez.',
    '团队服务器未确认邀请已撤回。请重新加载并检查。', 'Сервер команды не подтвердил отзыв приглашения. Обновите данные и проверьте.'],
  'Coordinator did not confirm member revocation.': [
    'Der Teamserver hat nicht bestätigt, dass der Zugang entzogen ist. Lade neu und prüfe den Stand.',
    'The team server did not confirm that the access was withdrawn. Reload and check.',
    'Le serveur d’équipe n’a pas confirmé le retrait de l’accès. Rechargez et vérifiez.',
    '团队服务器未确认访问权限已撤销。请重新加载并检查。', 'Сервер команды не подтвердил, что доступ закрыт. Обновите данные и проверьте.'],
  'Only planning can do without a confirmed GitHub account.': [
    'Ohne bestätigtes GitHub-Konto geht nur die Planung.',
    'Without a confirmed GitHub account, only planning is possible.',
    'Sans compte GitHub confirmé, seule la planification est possible.',
    '没有已确认的 GitHub 账号时只能进行规划。', 'Без подтверждённого аккаунта GitHub доступно только планирование.'],
  // Answers of the team server
  'Coordinator response is too large.': [
    'Die Antwort des Teamservers ist zu groß. Lade neu.',
    'The answer of the team server is too large. Reload.',
    'La réponse du serveur d’équipe est trop volumineuse. Rechargez.',
    '团队服务器的响应过大。请重新加载。', 'Ответ сервера команды слишком велик. Обновите данные.'],
  'Bitte den Teamserver aktualisieren.': [
    'Bitte den Teamserver aktualisieren.',
    'Please update the team server.',
    'Mettez le serveur d’équipe à jour.',
    '请更新团队服务器。', 'Обновите сервер команды.'],
  'Bitte den Teamserver für die Bildfreigabe aktualisieren.': [
    'Bitte den Teamserver für die Bildfreigabe aktualisieren.',
    'Please update the team server to share screenshots.',
    'Mettez le serveur d’équipe à jour pour partager des captures.',
    '请更新团队服务器以共享截图。', 'Обновите сервер команды, чтобы делиться снимками.'],
  'Bitte den Teamserver für die Live-Vorschau aktualisieren.': [
    'Bitte den Teamserver für die Live-Vorschau aktualisieren.',
    'Please update the team server for the live preview.',
    'Mettez le serveur d’équipe à jour pour l’aperçu en direct.',
    '请更新团队服务器以使用实时预览。', 'Обновите сервер команды для живого предпросмотра.'],
  'Dieser Teamserver unterstützt noch keine Lesekopie.': [
    'Dieser Teamserver unterstützt noch keine Lesekopie.',
    'This team server does not support a read-only copy yet.',
    'Ce serveur d’équipe ne prend pas encore en charge la copie en lecture seule.',
    '此团队服务器尚不支持只读副本。', 'Этот сервер команды ещё не поддерживает копию для чтения.'],
  'Bitte zuerst den Lauf anhalten und auf den Abschluss warten.': [
    'Bitte zuerst den Lauf anhalten und auf den Abschluss warten.',
    'Pause the run first and wait for it to finish.',
    'Mettez d’abord l’exécution en pause et attendez qu’elle se termine.',
    '请先暂停运行并等待其结束。', 'Сначала приостановите запуск и дождитесь его завершения.'],
  // Claude Code on the device that answers for the team
  'Selected team manager CLI is unavailable or failed. Claude Code was not found there.': [
    'Auf dem Gerät des Team-Owners fehlt Claude Code. Dort lässt es sich unter „Agenten“ einrichten.',
    'Claude Code is missing on the device of the team owner. It can be set up there in Agents.',
    'Claude Code manque sur l’appareil du propriétaire. Il se configure là-bas dans Agents.',
    '团队所有者的设备上没有 Claude Code。可在该设备的“智能体”中进行设置。',
    'На устройстве владельца команды нет Claude Code. Его можно настроить там в разделе «Агенты».'],
  'Selected team manager CLI is unavailable or failed. Its version of Claude Code is too old.': [
    'Claude Code ist auf dem Gerät des Team-Owners zu alt dafür. Es muss dort aktualisiert werden.',
    'Claude Code on the device of the team owner is too old for this. It needs an update there.',
    'La version de Claude Code sur l’appareil du propriétaire est trop ancienne. Elle doit y être mise à jour.',
    '团队所有者设备上的 Claude Code 版本过旧，需要在该设备上更新。',
    'Версия Claude Code на устройстве владельца команды слишком старая. Её нужно там обновить.'],
  'Selected team manager CLI is unavailable or failed. Claude Code is not signed in there.': [
    'Claude Code ist auf dem Gerät des Team-Owners nicht angemeldet. Dort hilft im Terminal „claude auth login“.',
    'Claude Code is not signed in on the device of the team owner. Running “claude auth login” in a terminal there helps.',
    'Claude Code n’est pas connecté sur l’appareil du propriétaire. Il suffit d’y exécuter « claude auth login » dans un terminal.',
    '团队所有者设备上的 Claude Code 尚未登录。请在该设备的终端运行“claude auth login”。',
    'Claude Code на устройстве владельца команды не выполнил вход. Там поможет команда «claude auth login» в терминале.'],
  'Selected team manager CLI is unavailable or failed. The usage limit of Claude Code is reached there.': [
    'Das Nutzungslimit von Claude Code ist beim Team-Owner erreicht. Frag später noch einmal.',
    'The team owner has reached the usage limit of Claude Code. Ask again later.',
    'Le propriétaire de l’équipe a atteint la limite d’utilisation de Claude Code. Réessayez plus tard.',
    '团队所有者的 Claude Code 使用额度已用完。请稍后再问。',
    'У владельца команды исчерпан лимит использования Claude Code. Спросите позже.'],
  'Selected team manager CLI is unavailable or failed. Claude Code cannot use the chosen model there.': [
    'Claude Code kann das Modell des Team-Managers nicht nutzen. Der Team-Owner kann ein anderes wählen.',
    'Claude Code cannot use the model of the team manager. The team owner can choose another one.',
    'Claude Code ne peut pas utiliser le modèle du gestionnaire d’équipe. Le propriétaire peut en choisir un autre.',
    'Claude Code 无法使用团队管理器的模型。团队所有者可以选择其他模型。',
    'Claude Code не может использовать модель менеджера команды. Владелец команды может выбрать другую.'],
};
