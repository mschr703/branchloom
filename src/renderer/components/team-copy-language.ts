import { phraseBook } from '../phrase-book';

const copy = phraseBook({
  'Automatischen Abruf für Git und Team-Pakete ausschalten': [
    'Turn off automatic Git fetches and team package downloads',
    'Désactiver les téléchargements automatiques (Git et paquets d’équipe)',
    '关闭 Git 和团队包的自动获取',
    'Отключить автозагрузку из Git и автоматическое получение пакетов команды',
  ],
  'Nur für dieses Projekt auf diesem Gerät. Bereits geladene Dateien bleiben erhalten.': [
    'Only for this project on this device. Files already downloaded stay in place.',
    'Uniquement pour ce projet sur cet appareil. Les fichiers déjà téléchargés sont conservés.',
    '仅适用于本设备上的此项目。已下载的文件会保留。',
    'Только для этого проекта на этом устройстве. Уже загруженные файлы сохранятся.',
  ],
  'Der automatische Abruf für Git und Team-Pakete ist für dieses Projekt auf diesem Gerät ausgeschaltet.': [
    'Automatic Git fetches and team package downloads are off for this project on this device.',
    'Les téléchargements automatiques (Git et paquets d’équipe) sont désactivés pour ce projet sur cet appareil.',
    '已关闭本设备上此项目的 Git 和团队包自动获取功能。',
    'Автозагрузка из Git и автоматическое получение пакетов команды для этого проекта на этом устройстве отключены.',
  ],
  'Das Ausschalten konnte nicht bestätigt werden. Versuche es noch einmal.': [
    'Could not confirm that automatic downloads are off. Try again.',
    'Impossible de confirmer la désactivation. Réessayez.',
    '无法确认自动获取是否已关闭。请重试。',
    'Не удалось подтвердить отключение. Попробуйте ещё раз.',
  ],
  'Der Abruf ist noch nicht bestätigt. Dein Arbeitsordner bleibt unverändert. Prüfe den Teamstand erneut.': [
    'The download is unconfirmed. Your working folder is unchanged. Check the team version again.',
    'Le téléchargement reste à confirmer. Votre dossier de travail est intact. Vérifiez à nouveau la version de l’équipe.',
    '下载尚未确认。你的工作文件夹未更改。请重新检查团队版本。',
    'Загрузка пока не подтверждена. Ваша рабочая папка не изменилась. Снова проверьте версию команды.',
  ],
  'Einmal über Git holen': ['Fetch once via Git', 'Récupérer une fois via Git', '通过 Git 获取一次', 'Получить через Git один раз'],
  '„{0}“ lädt dein freigegebenes Paket. Die Dateien in deinem Ordner bleiben unverändert.': [
    '“{0}” downloads the package shared with you. The files in your folder stay unchanged.',
    '« {0} » télécharge le paquet partagé avec vous. Les fichiers de votre dossier restent inchangés.',
    '“{0}”会下载与你共享的团队包。文件夹中的文件不会被修改。',
    '«{0}» скачает пакет, к которому вам открыли доступ. Файлы в вашей папке не изменятся.',
  ],
  'Git hat die Korrektur nicht geliefert. Versuche das freigegebene Paket über „{0}“.': [
    'Git did not return the correction. Try the shared package with “{0}”.',
    'Git n’a pas fourni la correction. Essayez le paquet partagé avec « {0} ».',
    '未能从 Git 获取此次修正。请点击“{0}”尝试获取共享包。',
    'Исправления не получены через Git. Нажмите «{0}», чтобы попробовать скачать доступный вам пакет.',
  ],
  'Im Quellordner geöffnet': ['Open in the source folder', 'Version ouverte dans le dossier source', '源文件夹中打开的版本', 'В исходной папке открыта версия'],
  'Wähle einen Git-Ordner, der den vorherigen Teamstand enthält. Ein anderer Stand darf geöffnet bleiben. Der Ordner bleibt unverändert.': [
    'Choose a Git folder that contains the previous team version. You can leave a different version open. The folder stays unchanged.',
    'Choisissez un dossier Git contenant la version précédente de l’équipe. Une autre version peut rester ouverte. Le dossier restera intact.',
    '请选择包含上一团队版本的 Git 文件夹。可以保留当前打开的其他版本。文件夹不会被修改。',
    'Выберите папку Git с предыдущей версией команды. В ней можно оставить открытой другую версию. Папка не изменится.',
  ],
  'Kopie teilen …': ['Share copy…', 'Partager une copie…', '共享副本…', 'Поделиться копией…'],
  '„Neuen Stand holen“ stellt die Korrektur für künftige Agentenläufe bereit. Die Dateien in deinem Ordner bleiben unverändert.': [
    '“Get new version” makes the correction available for future agent runs. The files in your folder stay unchanged.',
    '« Récupérer la nouvelle version » rend la correction disponible pour les prochains agents. Les fichiers de votre dossier restent inchangés.',
    '“获取新版本”可让智能体在以后的运行中使用修正版本。文件夹中的文件保持不变。',
    '«Получить новую версию» сделает исправление доступным для последующих запусков агентов. Файлы в вашей папке останутся без изменений.',
  ],
  'Freigaben prüfen …': ['Review access…', 'Vérifier les accès…', '查看授权…', 'Проверить доступ…'],
  'Du kannst Freigaben widerrufen. Für neue Freigaben öffne zuerst diese Fassung auf deinem Gerät.': [
    'You can revoke access. To grant new access, first open this version on your device.',
    'Vous pouvez révoquer des accès. Pour en accorder d’autres, ouvrez d’abord cette version sur votre appareil.',
    '你可以撤销授权。若要授予新权限，请先在此设备上打开此版本。',
    'Вы можете отозвать доступ. Чтобы предоставить новый доступ, сначала откройте эту версию на устройстве.',
  ],
  'Für diese Fassung gibt es keine aktiven Freigaben.': [
    'There are no active grants for this version.', 'Aucun accès n’est accordé pour cette version.',
    '此版本目前没有有效的授权。', 'Сейчас доступ к этой версии никому не предоставлен.',
  ],
  'Verliert das Mitglied sein Startrecht oder den Zugriff auf den Code, endet die Freigabe. Bereits heruntergeladene Kopien bleiben erhalten.': [
    'Access to this copy ends if the member loses permission to start agents or view code. Copies already downloaded are kept.',
    'L’accès prend fin si la personne perd le droit de lancer des agents ou de lire le code. Les copies déjà téléchargées sont conservées.',
    '如果该成员失去启动智能体或查看代码的权限，授权即失效。已下载的副本仍会保留。',
    'Доступ прекращается, если участник теряет право запускать агентов или читать код. Уже скачанные копии сохранятся.',
  ],
  'Diese Kopie ist gerade nicht verfügbar. Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen. Bereits heruntergeladene Kopien bleiben erhalten.': [
    'This copy is unavailable. Ask the owner to check your permissions and access to this version. Copies already downloaded are kept.',
    'Cette copie est indisponible. Demandez au propriétaire de vérifier vos droits et votre accès à cette version. Les copies déjà téléchargées sont conservées.',
    '此副本当前不可用。请让所有者检查你的权限和此版本的授权。已下载的副本仍会保留。',
    'Эта копия сейчас недоступна. Попросите владельца проверить ваши права и доступ к этой версии. Уже скачанные копии сохранятся.',
  ],
  'Bitte den Owner, die Freigabe zu prüfen. Bereits heruntergeladene Kopien bleiben erhalten.': [
    'Ask the owner to check access. Copies already downloaded are kept.',
    'Demandez au propriétaire de vérifier votre accès. Les copies déjà téléchargées sont conservées.',
    '请让所有者检查授权。已下载的副本仍会保留。',
    'Попросите владельца проверить доступ. Уже скачанные копии сохранятся.',
  ],
  'Zugriff wird geprüft …': ['Checking access…', 'Vérification de l’accès…', '正在检查访问权限…', 'Проверяем доступ…'],
  'Die Änderung ist nicht bestätigt. Prüfe die Liste erneut.': [
    'The change is unconfirmed. Check the list again.',
    'La modification n’est pas confirmée. Vérifiez à nouveau la liste.',
    '更改尚未确认，请重新检查列表。',
    'Изменение не подтверждено. Проверьте список ещё раз.',
  ],
  'Die Empfängerliste ist gerade nicht verfügbar.': [
    'The recipient list is unavailable right now.', 'La liste des destinataires est indisponible pour le moment.',
    '接收人列表暂时不可用。', 'Список получателей сейчас недоступен.',
  ],
  'Zugriff für {0} widerrufen?': ['Revoke access for {0}?', 'Révoquer l’accès de {0} ?', '撤销 {0} 的访问权限？', 'Отозвать доступ у {0}?'],
  'Diese Fassung für {0} freigeben?': ['Share this version with {0}?', 'Partager cette version avec {0} ?', '与 {0} 共享此版本？', 'Открыть доступ к этой версии для {0}?'],
  'Bereits heruntergeladene Kopien bleiben erhalten.': [
    'Copies already downloaded will remain available.', 'Les copies déjà téléchargées sont conservées.',
    '已下载的副本仍会保留。', 'Уже скачанные копии сохранятся.',
  ],
  'Nur diese Fassung wird geteilt, einschließlich aller Änderungen und Commit-Daten wie Name, E-Mail und Nachricht. Spätere Fassungen brauchen eine eigene Freigabe.': [
    'Only this version is shared, including all changes and commit details such as name, email and message. Later versions need separate approval.',
    'Seule cette version sera partagée, avec les modifications et les données des commits, dont le nom, l’adresse e-mail et le message. Chaque version ultérieure nécessite une nouvelle autorisation.',
    '仅共享此版本，包括所有更改和提交信息，例如姓名、电子邮件地址和提交说明。后续版本需另行授权。',
    'Будет открыта только эта версия со всеми изменениями и сведениями о коммитах, например именем, электронной почтой и сообщением. Для следующих версий нужно отдельное разрешение.',
  ],
  'Du entscheidest für jedes Mitglied mit Startrecht einzeln. Niemand erhält automatisch eine Kopie.': [
    'Choose which members with permission to start agents can get a copy. No one gets it automatically.',
    'Choisissez les membres autorisés à lancer des agents qui pourront recevoir cette copie. Personne ne la reçoit automatiquement.',
    '请逐一选择哪些有权启动智能体的成员可以获取副本。任何人都不会自动收到副本。',
    'Выберите, кто из участников с правом запуска агентов сможет получить копию. Автоматически она никому не отправится.',
  ],
  'Für diese Fassung stehen keine Empfänger mit Startrecht zur Verfügung.': [
    'No members with permission to start agents can receive this version.', 'Aucun membre autorisé à lancer des agents ne peut recevoir cette version.',
    '当前没有可接收此版本且有权启动智能体的成员。', 'Среди участников с правом запуска агентов нет доступных получателей этой версии.',
  ],
  'Freigegeben': ['Shared', 'Accès accordé', '已共享', 'Доступ открыт'],
  'Widerrufen …': ['Revoke…', 'Révoquer…', '撤销…', 'Отозвать…'],
  'Freigeben …': ['Share…', 'Partager…', '共享…', 'Открыть доступ…'],
  'Zugriff widerrufen': ['Revoke access', 'Révoquer l’accès', '撤销访问权限', 'Отозвать доступ'],
  'Diese Fassung freigeben': ['Share this version', 'Partager cette version', '共享此版本', 'Поделиться этой версией'],
  'Teamstand {0} ist in diesem Ordner gerade nicht verfügbar.': [
    'Team version {0} is currently unavailable in this folder.',
    'La version d’équipe {0} n’est pas disponible dans ce dossier pour le moment.',
    '当前文件夹中暂时找不到团队版本 {0}。',
    'Версия команды {0} сейчас недоступна в этой папке.',
  ],
  'Unter „Team → Mitglieder“ kannst du mit „{0}“ den Ordner für Teamstand {1} auswählen.': [
    'In Team → Members, use “{0}” to select the folder for team version {1}.',
    'Dans Équipe → Membres, utilisez « {0} » pour choisir le dossier de la version d’équipe {1}.',
    '在“团队 → 成员”中，使用“{0}”选择团队版本 {1} 所在的文件夹。',
    'В разделе «Команда → Участники» нажмите «{0}» и выберите папку с версией команды {1}.',
  ],
  'Eine getrennte Kopie von Teamstand {0} reicht. Mit „{1}“ nutzt du sie nur als Quelle. Du musst sie in Branchloom nicht aktivieren.': [
    'A separate copy of team version {0} is enough. “{1}” uses it only as a source. You don’t need to activate it in Branchloom.',
    'Une copie séparée de la version d’équipe {0} suffit. « {1} » l’utilise uniquement comme source. Vous n’avez pas à l’activer dans Branchloom.',
    '只需单独保存的团队版本 {0} 副本。点击“{1}”仅将其用作来源，无需在 Branchloom 中启用。',
    'Достаточно отдельной копии версии команды {0}. Действие «{1}» использует её только как источник. Активировать копию в Branchloom не нужно.',
  ],
  'Prüfe die freigegebene Kopie unter „Team → Mitglieder“.': [
    'Review the shared copy under Team → Members.', 'Vérifiez la copie partagée sous Équipe → Membres.',
    '在“团队 → 成员”中检查共享副本。', 'Проверьте доступную копию в разделе «Команда → Участники».',
  ],
  'Der Owner hat Teamstand {0} für dich freigegeben. Zur Prüfung lädt Branchloom die Änderungen in eine getrennte Kopie.': [
    'The owner shared team version {0} with you. Branchloom downloads the changes into a separate copy for review.',
    'Le propriétaire vous a donné accès à la version {0} de l’équipe. Branchloom télécharge les modifications dans une copie distincte pour vérification.',
    '所有者已向你共享团队版本 {0}。Branchloom 会将更改下载到独立副本中供你检查。',
    'Владелец открыл вам доступ к командной версии {0}. Branchloom загрузит изменения в отдельную копию для проверки.',
  ],
});

export const useTeamCopyText = copy.useText;
