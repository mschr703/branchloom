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
};
