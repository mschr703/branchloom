import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const copy = {
  package: line(
    'Das unverschlüsselte Projektpaket enthält Spalten, Karten mit Abnahmekriterien, private Notizen und Workflows. Ideen, Whiteboard, Anhänge und Projektdateien fehlen im Paket.',
    'The unencrypted package includes columns, cards with acceptance criteria, private notes and workflows. It excludes ideas, the whiteboard, attachments and project files.',
    'Le fichier non chiffré contient les colonnes, les cartes et leurs critères d’acceptation, les notes privées et les workflows. Il exclut les idées, le tableau blanc, les pièces jointes et les fichiers du projet.',
    '未加密的项目包包含列、卡片及其验收标准、私人笔记和工作流。项目包不包含想法、白板、附件和项目文件。',
    'Незашифрованный пакет содержит столбцы, карточки с критериями приёмки, личные заметки и рабочие процессы. Идеи, доска Whiteboard, вложения и файлы проекта в пакет не входят.'),
  read: line('Lokale Sicherung · Nur lesen', 'Local backup · Read only', 'Sauvegarde locale · Lecture seule', '本地备份 · 只读', 'Локальная копия · Только чтение'),
  failed: line('Dieser Teil der Sicherung lässt sich nicht laden.', 'This part of the backup could not be loaded.',
    'Impossible de charger cette partie de la sauvegarde.', '无法加载这部分备份。', 'Не удалось загрузить эту часть копии.'),
  empty: line('Hier ist nichts gespeichert.', 'Nothing saved here.', 'Aucun contenu enregistré ici.', '这里没有已保存的内容。', 'Здесь ничего не сохранено.'),
  sections: line('Bereiche', 'Sections', 'Zones', '区域', 'Области'),
  lines: line('Freie Linien', 'Free lines', 'Lignes libres', '自由线条', 'Свободные линии'),
  overview: line('Whiteboard-Übersicht', 'Whiteboard overview', 'Aperçu du tableau blanc', '白板概览', 'Обзор Whiteboard'),
  image: line('Bild anzeigen', 'Show image', 'Afficher l’image', '查看图片', 'Показать изображение'),
  hide: line('Bild ausblenden', 'Hide image', 'Masquer l’image', '隐藏图片', 'Скрыть изображение'),
  invalidList: line('Liste nicht lesbar', 'Checklist unavailable', 'Liste illisible', '无法读取清单', 'Список недоступен'),
  chat: line('Gespräch', 'Conversation', 'Conversation', '对话', 'Диалог'),
  me: line('Du', 'You', 'Vous', '你', 'Вы'),
  agent: line('Agent', 'Agent', 'Agent', '智能体', 'Агент'),
  whiteboard: line('Whiteboard', 'Whiteboard', 'Tableau blanc', '白板', 'Whiteboard'),
  card: line('Karte', 'Card', 'Carte', '卡片', 'Карточка'),
};

export const backupText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
