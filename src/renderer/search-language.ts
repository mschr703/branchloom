import type { LanguagePreference } from './language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const strings = {
  local: line('Karten, Notizen, Abläufe suchen…', 'Search cards, notes and workflows…', 'Chercher des cartes, notes et flux…', '搜索卡片、笔记和工作流…', 'Поиск по карточкам, заметкам и процессам…'),
  recent: line('Zuletzt geändert in', 'Recently changed in', 'Modifications récentes dans', '最近更新 ·', 'Недавние изменения в'),
  localEmpty: line('Noch keine Karten, Notizen oder Workflows.', 'No cards, notes or workflows yet.', 'Aucune carte, note ou flux pour le moment.', '暂无卡片、笔记或工作流。', 'Карточек, заметок и процессов пока нет.'),
  transcript: line('Agentenverläufe werden durchsucht…', 'Searching agent history…', 'Recherche dans l’historique des agents…', '正在搜索智能体历史…', 'Поиск в истории агентов…'),
  transcriptFailed: line('Agentenverläufe konnten gerade nicht durchsucht werden.', 'Agent history is temporarily unavailable.', 'L’historique des agents est temporairement indisponible.', '暂时无法搜索智能体历史。', 'История агентов временно недоступна.'),
  team: line('Teamprojekt', 'Team project', 'Projet d’équipe', '团队项目', 'Командный проект'),
  shared: line('Im Teamprojekt suchen…', 'Search the team project…', 'Rechercher dans le projet d’équipe…', '搜索团队项目…', 'Поиск в командном проекте…'),
  sharedEmpty: line('Noch keine gemeinsamen Einträge.', 'Nothing shared yet.', 'Aucun élément partagé pour le moment.', '暂无共享内容。', 'Общих записей пока нет.'),
  loading: line('Teamprojekt wird geladen…', 'Loading the team project…', 'Chargement du projet d’équipe…', '正在加载团队项目…', 'Загрузка командного проекта…'),
  limited: line('Die Suche umfasst nur den geladenen Ausschnitt.', 'Only the loaded entries are included.', 'Seuls les éléments chargés sont inclus.', '仅搜索已加载的内容。', 'Поиск только по загруженным данным.'),
  missing: line('Vorübergehend nicht durchsuchbar', 'Temporarily unavailable', 'Recherche indisponible', '暂时无法搜索', 'Временно недоступно'),
  denied: line('Projektzugriff konnte nicht bestätigt werden. Prüfe Verbindung und Teamkonto.',
    'Project access could not be verified. Check your connection and team account.',
    'L’accès au projet n’a pas pu être vérifié. Vérifiez la connexion et le compte d’équipe.',
    '无法确认项目访问权限。请检查连接和团队账户。', 'Не удалось подтвердить доступ к проекту. Проверьте соединение и аккаунт.'),
  search: line('Suche in', 'Search in', 'Rechercher dans', '搜索', 'Поиск в'),
  term: line('Suchbegriff', 'Search term', 'Requête', '搜索词', 'Запрос'),
  close: line('Suche schließen', 'Close search', 'Fermer la recherche', '关闭搜索', 'Закрыть поиск'),
  hits: line('Treffer in', 'results in', 'résultats dans', '项结果 ·', 'совпадений в'),
  results: line('Suchergebnisse', 'Search results', 'Résultats de recherche', '搜索结果', 'Результаты поиска'),
  retry: line('Erneut prüfen', 'Retry', 'Réessayer', '重试', 'Повторить'),
  noResults: line('Keine Treffer in diesem Projekt.', 'No matches in this project.', 'Aucun résultat dans ce projet.', '在此项目中没有找到匹配项。', 'В этом проекте совпадений нет.'),
  none: line('Keine Treffer.', 'No matches.', 'Aucun résultat.', '无匹配项。', 'Нет совпадений.'),
  keys: line('↑ ↓ auswählen · Enter öffnen · Esc schließen', '↑ ↓ select · Enter open · Esc close', '↑ ↓ sélectionner · Entrée ouvrir · Échap fermer', '↑ ↓ 选择 · Enter 打开 · Esc 关闭', '↑ ↓ выбрать · Enter открыть · Esc закрыть'),
  archived: line('Archiviert', 'Archived', 'Archivée', '已归档', 'В архиве'),
  column: line('Unbekannte Spalte', 'Unknown column', 'Colonne inconnue', '未知列', 'Неизвестный столбец'),
  session: line('Agentenverlauf', 'Agent history', 'Historique de l’agent', '智能体历史', 'История агента'),
  card: line('Karte', 'Card', 'Carte', '卡片', 'Карточка'),
  draft: line('Entwurf', 'Draft', 'Brouillon', '草稿', 'Черновик'),
  accepted: line('Freigegeben', 'Approved', 'Validé', '已批准', 'Одобрено'),
  event: line('Termin', 'Event', 'Événement', '日程', 'Событие'),
  review: line('Review', 'Review', 'Revue', '审核', 'Проверка'),
  meeting: line('Besprechung', 'Meeting', 'Réunion', '会议', 'Встреча'),
  plan: line('Workflow-Vorlage', 'Workflow template', 'Modèle de flux', '工作流模板', 'Шаблон процесса'),
  applied: line('Übernommener Ablauf', 'Applied workflow', 'Flux appliqué', '已应用的工作流', 'Применённый процесс'),
  tasks: line('Aufgaben', 'Tasks', 'Tâches', '任务', 'Задачи'),
  cards: line('Karten', 'Cards', 'Cartes', '卡片', 'Карточки'),
  steps: line('Schritte', 'Steps', 'Étapes', '步骤', 'Этапы'),
};

export function searchText(language: LanguagePreference) {
  return (key: keyof typeof strings) => strings[key][language];
}
