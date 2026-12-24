import type { LanguagePreference } from '../language';

const labels = {
  edit: { de: 'Projekt bearbeiten', en: 'Edit project', fr: 'Modifier le projet', 'zh-CN': '编辑项目', ru: 'Изменить проект' },
  change: {
    de: 'Name und Bild ändern', en: 'Change name and picture', fr: 'Modifier le nom et l’image',
    'zh-CN': '修改名称和图片', ru: 'Изменить название и фото',
  },
  info: { de: 'Projektinfos', en: 'Project info', fr: 'Infos du projet', 'zh-CN': '项目信息', ru: 'О проекте' },
  loading: { de: 'Wird geladen …', en: 'Loading…', fr: 'Chargement…', 'zh-CN': '正在加载…', ru: 'Загрузка…' },
  save: { de: 'Speichern', en: 'Save', fr: 'Enregistrer', 'zh-CN': '保存', ru: 'Сохранить' },
  close: { de: 'Schließen', en: 'Close', fr: 'Fermer', 'zh-CN': '关闭', ru: 'Закрыть' },
  name: { de: 'Projektname', en: 'Project name', fr: 'Nom du projet', 'zh-CN': '项目名称', ru: 'Название проекта' },
  description: {
    de: 'Kurzbeschreibung (optional)', en: 'Short description (optional)', fr: 'Brève description (facultative)',
    'zh-CN': '项目简介（可选）', ru: 'Краткое описание (необязательно)',
  },
  details: {
    de: 'Projektdetails', en: 'Project details', fr: 'Détails du projet', 'zh-CN': '项目详情', ru: 'Сведения о проекте',
  },
  general: { de: 'Allgemein', en: 'General', fr: 'Général', 'zh-CN': '常规', ru: 'Общие' },
  color: {
    de: 'Projektfarbe', en: 'Project color', fr: 'Couleur du projet', 'zh-CN': '项目颜色', ru: 'Цвет проекта',
  },
  none: { de: 'Keine Farbe', en: 'No color', fr: 'Aucune couleur', 'zh-CN': '无颜色', ru: 'Без цвета' },
  teal: { de: 'Petrol', en: 'Teal', fr: 'Bleu canard', 'zh-CN': '蓝绿色', ru: 'Бирюзовый' },
  blue: { de: 'Blau', en: 'Blue', fr: 'Bleu', 'zh-CN': '蓝色', ru: 'Синий' },
  plum: { de: 'Pflaume', en: 'Plum', fr: 'Prune', 'zh-CN': '梅紫色', ru: 'Сливовый' },
  ochre: { de: 'Ocker', en: 'Ochre', fr: 'Ocre', 'zh-CN': '赭黄色', ru: 'Охристый' },
  goal: { de: 'Projektziel', en: 'Project goal', fr: 'Objectif du projet', 'zh-CN': '项目目标', ru: 'Цель проекта' },
  repositories: {
    de: 'Repositories und Regeln', en: 'Repositories and rules', fr: 'Dépôts et règles',
    'zh-CN': '代码仓库与规则', ru: 'Репозитории и правила',
  },
  standards: {
    de: 'Teamstandards', en: 'Team standards', fr: 'Normes de l’équipe', 'zh-CN': '团队规范', ru: 'Стандарты команды',
  },
  standardsHint: {
    de: 'Teamstandards dienen nur als Hinweis. Projektordner, Git und Berechtigungen bleiben unverändert.',
    en: 'Team standards are for reference only. The project folder, Git and permissions stay unchanged.',
    fr: 'Les normes de l’équipe sont indicatives. Le dossier du projet, Git et les autorisations restent inchangés.',
    'zh-CN': '团队规范仅供参考。项目文件夹、Git 和权限都不会改变。',
    ru: 'Стандарты команды носят справочный характер. Папка проекта, Git и права доступа не изменятся.',
  },
  access: { de: 'Zugriff', en: 'Access', fr: 'Accès', 'zh-CN': '访问权限', ru: 'Доступ' },
  ownerRole: {
    de: 'Du bist Teaminhaber.', en: 'You are the team owner.', fr: 'Vous êtes propriétaire de l’équipe.',
    'zh-CN': '你是团队所有者。', ru: 'Вы владелец команды.',
  },
  accessHint: {
    de: 'Alle mit Projektzugriff können dieses Profil lesen. Nur der Teaminhaber darf es bearbeiten.',
    en: 'Everyone with project access can read this profile. Only the team owner can edit it.',
    fr: 'Toute personne ayant accès au projet peut consulter ce profil. Seul le propriétaire de l’équipe peut le modifier.',
    'zh-CN': '所有有项目访问权限的成员都能查看此资料。只有团队所有者可以编辑。',
    ru: 'Профиль виден всем, у кого есть доступ к проекту. Изменять его может только владелец команды.',
  },
  singleLine: {
    de: 'Ohne Zeilenumbrüche', en: 'No line breaks', fr: 'Sans saut de ligne',
    'zh-CN': '请勿换行', ru: 'Без переносов строк',
  },
  owner: {
    de: 'Für Änderungen am Projektprofil wende dich an den Teaminhaber{name}.',
    en: 'Ask the team owner{name} to edit the project details.',
    fr: 'Pour modifier les informations du projet, contactez le propriétaire de l’équipe{name}.',
    'zh-CN': '如需修改项目信息，请联系团队所有者{name}。',
    ru: 'Чтобы изменить данные проекта, обратитесь к владельцу команды{name}.',
  },
  invalidDescription: {
    de: 'Entferne Zeilenumbrüche, unsichtbare Zeichen, Pfade und Zugangsdaten.',
    en: 'Remove line breaks, invisible characters, paths and credentials.',
    fr: 'Supprimez les sauts de ligne, les caractères invisibles, les chemins et les identifiants.',
    'zh-CN': '请移除换行符、不可见字符、路径和登录凭据。',
    ru: 'Уберите переносы строк, невидимые символы, пути и данные для входа.',
  },
  rejected: {
    de: 'Prüfe die Angaben auf Zugangsdaten. Diese Felder brauchen einen aktuellen Teamserver. Dein Entwurf bleibt erhalten.',
    en: 'Check for credentials. Saving these fields requires an up-to-date team server. Your draft is still here.',
    fr: 'Vérifiez que les champs ne contiennent pas d’identifiants. Ils nécessitent un serveur à jour. Votre brouillon est conservé.',
    'zh-CN': '请检查内容中是否含有登录凭据。保存这些字段需要新版团队服务器。草稿仍在此处。',
    ru: 'Проверьте, нет ли данных для входа. Для сохранения этих полей нужна новая версия сервера команды. Черновик остался в форме.',
  },
  invalid: {
    de: 'Wähle einen Namen mit bis zu 80 Zeichen ohne Pfade oder Zugangsdaten.',
    en: 'Use up to 80 characters without paths or credentials.',
    fr: 'Utilisez au plus 80 caractères, sans chemin ni identifiants.',
    'zh-CN': '名称最多 80 个字符，请勿包含路径或凭据。',
    ru: 'Введите до 80 символов без путей и данных для входа.',
  },
  localInvalid: {
    de: 'Wähle einen Namen mit bis zu 80 Zeichen.', en: 'Use up to 80 characters.', fr: 'Utilisez au plus 80 caractères.',
    'zh-CN': '名称最多 80 个字符。', ru: 'Введите до 80 символов.',
  },
  localFailed: {
    de: 'Das hat nicht geklappt. Versuche es noch einmal.', en: 'That didn’t work. Please try again.',
    fr: 'L’opération a échoué. Réessayez.', 'zh-CN': '操作未成功，请重试。', ru: 'Не получилось. Попробуйте ещё раз.',
  },
  taken: {
    de: 'Der Projektname ist im Team bereits vergeben.',
    en: 'Another project in the team already uses this name.',
    fr: 'Un projet de cette équipe porte déjà ce nom.',
    'zh-CN': '此团队已有同名项目。',
    ru: 'В команде уже есть проект с таким названием.',
  },
  conflict: {
    de: 'Das Projekt wurde inzwischen geändert. Lade den neuen Stand, bevor du weiterbearbeitest.',
    en: 'The project changed. Reload the current version before editing again.',
    fr: 'Le projet a changé. Rechargez la version actuelle avant de poursuivre.',
    'zh-CN': '项目已更改。请重新加载当前版本后再编辑。',
    ru: 'Проект изменился. Перед редактированием загрузите актуальную версию.',
  },
  reload: {
    de: 'Entwurf verwerfen und neu laden', en: 'Discard draft and reload', fr: 'Abandonner le brouillon et recharger',
    'zh-CN': '放弃草稿并重新加载', ru: 'Отменить черновик и обновить',
  },
  failed: {
    de: 'Der Teamdienst konnte den Projektstand nicht bestätigen. Prüfe Verbindung und Zugriff.',
    en: 'The team service could not confirm the project details. Check your connection and access.',
    fr: 'Le service n’a pas pu confirmer le projet. Vérifiez la connexion et les droits.',
    'zh-CN': '团队服务无法确认项目详情。请检查连接和权限。',
    ru: 'Сервис не подтвердил данные проекта. Проверьте соединение и права доступа.',
  },
  unsupported: {
    de: 'Dieser Teamserver unterstützt die Projektbearbeitung noch nicht.',
    en: 'This team server does not yet support editing project details.',
    fr: 'Ce serveur ne permet pas encore de modifier les détails du projet.',
    'zh-CN': '此团队服务器暂不支持编辑项目详情。',
    ru: 'Этот сервер пока не поддерживает редактирование проекта.',
  },
} satisfies Record<string, Record<LanguagePreference, string>>;

export function projectProfileText(language: LanguagePreference) {
  return (key: keyof typeof labels) => labels[key][language];
}
