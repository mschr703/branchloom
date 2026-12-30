import { phraseBook } from '../phrase-book';

const copy = phraseBook({
  'Kopie teilen …': ['Share copy…', 'Partager une copie…', '共享副本…', 'Поделиться копией…'],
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
