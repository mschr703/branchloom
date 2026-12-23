import type { LanguagePreference } from '../language';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Frühere Tabs ohne Projekt · {0}', 'Earlier tabs without a project · {0}', 'Anciens onglets sans projet · {0}', '先前未归入项目的标签页 · {0}', 'Прежние вкладки без проекта · {0}'],
  hint: ['Sie wurden ohne Projekt geöffnet oder als alle Projekte noch dieselbe Webvorschau nutzten. Zu welchem Projekt sie gehören, ist nicht gespeichert.',
    'They were opened without a project, or when all projects still shared one web preview. Which project they belong to was not saved.',
    'Ils ont été ouverts sans projet, ou lorsque tous les projets partageaient encore le même aperçu web. Leur projet d’origine n’est pas enregistré.',
    '它们是在未选择项目时打开的，或来自所有项目共用同一网页预览的时期。没有保存它们属于哪个项目。',
    'Они открыты без проекта или когда все проекты ещё пользовались одним веб-просмотром. К какому проекту они относятся, не сохранено.'],
  assignHint: ['Zuordnen gibt die Tabs samt Anmeldungen allein an dieses Projekt.', 'Assigning gives the tabs and their logins to this project alone.', 'L’attribution réserve ces onglets et leurs connexions à ce projet.', '归入后，这些标签页及其登录信息仅供此项目使用。', 'После закрепления вкладки и входы доступны только этому проекту.'],
  notAssignable: ['Dieses Projekt hat schon eigene Tabs oder Anmeldungen. Deshalb lassen sich die früheren hier nicht zuordnen.',
    'This project already has tabs or logins of its own, so the earlier ones cannot be assigned here.',
    'Ce projet a déjà ses propres onglets ou connexions. Les anciens ne peuvent donc pas lui être attribués.',
    '此项目已有自己的标签页或登录信息，因此无法将先前的内容归入此处。',
    'У этого проекта уже есть свои вкладки или входы, поэтому закрепить за ним прежние нельзя.'],
  show: ['Ansehen', 'View', 'Afficher', '查看', 'Посмотреть'],
  assign: ['Diesem Projekt zuordnen', 'Assign to this project', 'Attribuer à ce projet', '归入此项目', 'Закрепить за этим проектом'],
  remove: ['Löschen', 'Delete', 'Supprimer', '删除', 'Удалить'],
  confirm: ['Diese Tabs und ihre Anmeldungen endgültig löschen?', 'Delete these tabs and their logins for good?', 'Supprimer définitivement ces onglets et leurs connexions ?', '要永久删除这些标签页及其登录信息吗？', 'Удалить эти вкладки и входы навсегда?'],
  confirmRemove: ['Endgültig löschen', 'Delete for good', 'Supprimer définitivement', '永久删除', 'Удалить навсегда'],
  forget: ['Browserdaten dieses Projekts löschen', 'Delete the browser data of this project', 'Supprimer les données de navigation de ce projet', '删除此项目的浏览数据', 'Удалить данные браузера этого проекта'],
  forgetConfirm: ['Alle Tabs, Anmeldungen und gespeicherten Seitendaten dieses Projekts auf diesem Gerät löschen?', 'Delete all tabs, logins and stored page data of this project on this device?', 'Supprimer tous les onglets, connexions et données de page enregistrées de ce projet sur cet appareil ?', '要删除此设备上该项目的所有标签页、登录信息和已保存的页面数据吗？', 'Удалить все вкладки, входы и сохранённые данные страниц этого проекта на этом устройстве?'],
  forgetHint: ['Das lässt sich nicht rückgängig machen. Karten und Dateien bleiben.', 'This cannot be undone. Cards and files stay.', 'Cette action est irréversible. Les cartes et les fichiers sont conservés.', '此操作无法撤销。卡片和文件会保留。', 'Это нельзя отменить. Карточки и файлы останутся.'],
  forgotten: ['Die Browserdaten dieses Projekts sind gelöscht.', 'The browser data of this project has been deleted.', 'Les données de navigation de ce projet ont été supprimées.', '此项目的浏览数据已删除。', 'Данные браузера этого проекта удалены.'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  showing: ['Du siehst frühere Tabs ohne Projekt.', 'You are viewing earlier tabs without a project.', 'Vous consultez d’anciens onglets sans projet.', '你正在查看先前未归入项目的标签页。', 'Показаны прежние вкладки без проекта.'],
  back: ['Zurück zum Projekt', 'Back to the project', 'Revenir au projet', '返回项目', 'Вернуться к проекту'],
  assigned: ['Nur dieses Projekt nutzt die früheren Tabs und Anmeldungen.', 'Only this project uses the earlier tabs and logins.', 'Seul ce projet utilise les anciens onglets et connexions.', '仅此项目使用先前的标签页和登录信息。', 'Прежние вкладки и входы использует только этот проект.'],
  release: ['Zuordnung aufheben', 'Undo the assignment', 'Annuler l’attribution', '取消归入', 'Отменить закрепление'],
  card: ['Vorschau der Karte „{0}“ mit eigener Sitzung. Anmeldungen darin enden mit Branchloom.', 'Preview of the card “{0}” in its own session. Logins in it end when Branchloom closes.', 'Aperçu de la carte « {0} » dans sa propre session. Les connexions prennent fin avec Branchloom.', '卡片“{0}”的预览，使用独立会话。其中的登录信息在关闭 Branchloom 后失效。', 'Просмотр карточки «{0}» в отдельном сеансе. Входы в нём завершаются вместе с Branchloom.'],
  ended: ['Unter dieser Adresse läuft die Vorschau dieser Karte nicht. Öffne sie an der Karte neu.', 'The preview of this card is not running at this address. Open it again on the card.', 'L’aperçu de cette carte ne tourne pas à cette adresse. Rouvrez-le depuis la carte.', '此卡片的预览未在该地址运行。请从卡片上重新打开。', 'По этому адресу просмотр этой карточки не работает. Откройте его снова из карточки.'],
  waiting: ['Die Webvorschau dieses Projekts wird geöffnet.', 'Opening the web preview of this project.', 'Ouverture de l’aperçu web de ce projet.', '正在打开此项目的网页预览。', 'Открывается веб-просмотр этого проекта.'],
} satisfies Record<string, Copy>;

export const browserSpaceCopy = (language: LanguagePreference) => (key: keyof typeof copy, value: string | number = '') =>
  copy[key][order.indexOf(language)]!.replace('{0}', () => String(value));
