import type { LanguagePreference } from '../language';

const labels = {
  edit: { de: 'Projekt bearbeiten', en: 'Edit project', fr: 'Modifier le projet', 'zh-CN': '编辑项目', ru: 'Изменить проект' },
  save: { de: 'Speichern', en: 'Save', fr: 'Enregistrer', 'zh-CN': '保存', ru: 'Сохранить' },
  close: { de: 'Schließen', en: 'Close', fr: 'Fermer', 'zh-CN': '关闭', ru: 'Закрыть' },
  name: { de: 'Projektname', en: 'Project name', fr: 'Nom du projet', 'zh-CN': '项目名称', ru: 'Название проекта' },
  hint: {
    de: 'Alle mit Projektzugriff sehen den Namen und das Bild. Ordner und Git bleiben unverändert.',
    en: 'Everyone with project access sees the name and picture. The folder and Git stay unchanged.',
    fr: 'Le nom et l’image sont visibles par les membres qui ont accès au projet. Le dossier et Git restent inchangés.',
    'zh-CN': '所有有项目访问权限的成员都能看到名称和图片。文件夹和 Git 保持不变。',
    ru: 'Название и изображение видны всем, у кого есть доступ к проекту. Папка и Git не изменятся.',
  },
  owner: {
    de: 'Für Änderungen an Name oder Bild wende dich an den Teaminhaber.',
    en: 'Ask the team owner to change the project name or picture.',
    fr: 'Pour changer le nom ou l’image, contactez le propriétaire de l’équipe.',
    'zh-CN': '请联系团队所有者更改项目名称或图片。',
    ru: 'Чтобы изменить название или изображение, обратитесь к владельцу команды.',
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
