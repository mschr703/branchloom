import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const labels = {
  models: line('Spalten auswählen', 'Choose columns', 'Choisir des colonnes', '选择列', 'Выбрать столбцы'),
  ideas: line('Ideentitel auswählen', 'Choose idea titles', 'Choisir des titres d’idées', '选择创意标题', 'Выбрать названия идей'),
  modelsHint: line('Spaltenvorgaben im Team. Einzelne Karten können abweichen.',
    'Team column settings. Individual cards may differ.',
    'Réglages des colonnes de l’équipe. Certaines cartes peuvent avoir leurs propres réglages.',
    '团队列设置。单张卡片的设置可能不同。', 'Настройки столбцов команды. У отдельных карточек они могут отличаться.'),
  ideasHint: line('Offene Ideen im Team · nur Titel', 'Open team ideas · titles only',
    'Idées en attente de l’équipe · titres uniquement', '团队待处理创意 · 仅标题', 'Открытые идеи команды · только названия'),
  noAgent: line('Keine Agentenangabe', 'Agent not specified', 'Agent non précisé', '未注明智能体', 'Агент не указан'),
  noModel: line('Modell nicht angegeben', 'Model not specified', 'Modèle non précisé', '未注明模型', 'Модель не указана'),
  noEffort: line('Denkstufe nicht angegeben', 'Effort not specified', 'Niveau de réflexion non précisé', '未注明推理强度', 'Глубина рассуждений не указана'),
  emptyModels: line('Keine Spalten zur Auswahl.', 'No columns available.', 'Aucune colonne disponible.',
    '没有可选的列。', 'Нет доступных столбцов.'),
  emptyIdeas: line('Keine offenen Ideentitel zur Auswahl.', 'No open idea titles available.',
    'Aucun titre d’idée en attente disponible.', '没有可选的待处理创意标题。', 'Нет доступных названий открытых идей.'),
  loading: line('Lade Auswahl…', 'Loading choices…', 'Chargement des options…', '正在加载选项…', 'Загрузка вариантов…'),
  checking: line('Prüfe Auswahl…', 'Checking selection…', 'Vérification de la sélection…', '正在核对所选内容…', 'Проверка выбранных данных…'),
  more: line('Weitere anzeigen', 'Show more', 'Afficher plus', '显示更多', 'Показать ещё'),
  close: line('Auswahl schließen', 'Close selection', 'Fermer la sélection', '关闭选择', 'Закрыть выбор'),
  insert: line('In Entwurf einfügen', 'Insert into draft', 'Insérer dans le brouillon', '插入草稿', 'Вставить в черновик'),
  tooLong: line('Entwurf zu lang. Wähle weniger aus.', 'Draft too long. Select fewer items.',
    'Brouillon trop long. Sélectionnez moins d’éléments.', '草稿过长，请减少选择项。', 'Слишком длинный черновик. Выберите меньше пунктов.'),
  changed: line('Die Auswahl hat sich geändert. Lade sie neu.', 'The selection changed. Reload it.',
    'La sélection a changé. Actualisez-la.', '所选内容已更改，请重新加载。', 'Данные изменились. Обновите список.'),
  unavailable: line('Auswahl nicht verfügbar. Prüfe Verbindung und Projektzugriff.',
    'Choices unavailable. Check your connection and project access.',
    'Options indisponibles. Vérifiez votre connexion et votre accès au projet.',
    '选项不可用。请检查连接和项目权限。', 'Данные недоступны. Проверьте подключение и доступ к проекту.'),
};

export const teamPromptSourcesText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
