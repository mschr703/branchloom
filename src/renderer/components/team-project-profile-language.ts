import type { LanguagePreference } from '../language';

const labels = {
  edit: { de: 'Projekt bearbeiten', en: 'Edit project', fr: 'Modifier le projet', 'zh-CN': '编辑项目', ru: 'Изменить проект' },
  save: { de: 'Speichern', en: 'Save', fr: 'Enregistrer', 'zh-CN': '保存', ru: 'Сохранить' },
  close: { de: 'Schließen', en: 'Close', fr: 'Fermer', 'zh-CN': '关闭', ru: 'Закрыть' },
  name: { de: 'Projektname', en: 'Project name', fr: 'Nom du projet', 'zh-CN': '项目名称', ru: 'Название проекта' },
  description: {
    de: 'Kurzbeschreibung (optional)', en: 'Short description (optional)', fr: 'Brève description (facultative)',
    'zh-CN': '项目简介（可选）', ru: 'Краткое описание (необязательно)',
  },
  singleLine: {
    de: 'Ohne Zeilenumbrüche', en: 'No line breaks', fr: 'Sans saut de ligne',
    'zh-CN': '请勿换行', ru: 'Без переносов строк',
  },
  hint: {
    de: 'Alle mit Projektzugriff sehen Name, Bild und Beschreibung. Ordner und Git bleiben unverändert.',
    en: 'Everyone with project access sees the name, picture and description. The folder and Git stay unchanged.',
    fr: 'Toute personne ayant accès au projet voit son nom, son image et sa description. Le dossier et Git restent inchangés.',
    'zh-CN': '所有有项目访问权限的成员都能看到名称、图片和简介。文件夹和 Git 保持不变。',
    ru: 'Название, изображение и описание видны всем, у кого есть доступ к проекту. Папка и Git не изменятся.',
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
    de: 'Prüfe Name und Beschreibung auf Zugangsdaten. Für Kurzbeschreibungen ist ein aktueller Teamserver nötig.',
    en: 'Check the name and description for credentials. Short descriptions require an up-to-date team server.',
    fr: 'Vérifiez que le nom et la description ne contiennent pas d’identifiants. Les descriptions nécessitent un serveur à jour.',
    'zh-CN': '请检查名称和简介中是否含有登录凭据。使用简介需要新版团队服务器。',
    ru: 'Проверьте, нет ли в названии и описании данных для входа. Для описаний нужна новая версия сервера команды.',
  },
  invalid: {
    de: 'Wähle einen Namen mit bis zu 80 Zeichen ohne Pfade oder Zugangsdaten.',
    en: 'Use up to 80 characters without paths or credentials.',
    fr: 'Utilisez au plus 80 caractères, sans chemin ni identifiants.',
    'zh-CN': '名称最多 80 个字符，请勿包含路径或凭据。',
    ru: 'Введите до 80 символов без путей и данных для входа.',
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
