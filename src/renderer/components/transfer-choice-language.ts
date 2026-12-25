import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  title: line('Ideen und Skizzen auswählen', 'Select ideas and sketches', 'Sélectionner des idées et des croquis', '选择想法和草图', 'Выбрать идеи и эскизы'),
  hint: line(
    'Nur die markierten Einträge kommen mit. Karten und bestätigte Planelemente bleiben im gemeinsamen Plan. Gesprächsverläufe bleiben privat.',
    'Only checked items are added. Cards and accepted plan items remain in the shared plan. Conversations stay private.',
    'Seuls les éléments cochés sont ajoutés. Les cartes et éléments approuvés restent dans le plan partagé. Les conversations restent privées.',
    '仅添加勾选的项目。卡片和已确认的计划内容保留在共享计划中。聊天记录仍为私有。',
    'Добавятся только отмеченные элементы. Карточки и утверждённые части плана останутся в общем плане. Разговоры останутся личными.'),
  locked: line('Die Auswahl bleibt für den offenen Übernahmeversuch unverändert.', 'The selection is locked for the pending transfer.',
    'La sélection reste fixe pour le transfert en attente.', '待处理的传输已锁定所选内容。', 'Для незавершённого переноса выбор зафиксирован.'),
  selected: line('Ausgewählt', 'Selected', 'Sélection', '已选', 'Выбрано'),
  check: line('Auswahl prüfen', 'Review selection', 'Vérifier la sélection', '检查所选内容', 'Проверить выбор'),
  clear: line('Alle abwählen', 'Clear selection', 'Tout désélectionner', '取消全选', 'Снять выделение'),
  search: line('Einträge durchsuchen', 'Search entries', 'Rechercher des éléments', '搜索条目', 'Поиск по элементам'),
  next: line('Weiter', 'Next', 'Suivant', '下一页', 'Далее'),
  previous: line('Zurück', 'Back', 'Précédent', '上一页', 'Назад'),
  idea: line('Idee', 'Idea', 'Idée', '想法', 'Идея'),
  board: line('Whiteboard', 'Whiteboard', 'Tableau blanc', '白板', 'Холст'),
  boardHint: line('Whiteboards mit bestätigten Inhalten kommen von selbst mit. Alle anderen stehen hier zur Auswahl.',
    'Whiteboards with accepted content come along on their own. All others are listed here.',
    'Les tableaux blancs au contenu approuvé sont ajoutés d’office. Tous les autres figurent ici.',
    '包含已确认内容的白板会自动加入，其余白板可在此选择。',
    'Холсты с утверждённым содержимым переносятся сами. Все остальные можно выбрать здесь.'),
  section: line('Bereich', 'Section', 'Zone', '区域', 'Область'),
  node: line('Entwurfsbox', 'Draft box', 'Bloc de brouillon', '草稿框', 'Черновой блок'),
  edge: line('Verbindung', 'Connection', 'Connexion', '连接', 'Связь'),
  line: line('Freie Linie', 'Free line', 'Trait libre', '自由线条', 'Линия'),
  placeholder: line('Nur Platzhalter für lokales Material', 'Placeholder for local material only', 'Repère du contenu local uniquement', '仅保留本地材料的占位符', 'Только место для локального материала'),
  restricted: line('Vertraulich, bleibt lokal', 'Sensitive, stays local', 'Confidentiel, reste local', '敏感内容，保留在本地', 'Конфиденциально, останется на устройстве'),
  requires: line('Zuerst beide Endpunkte auswählen', 'Select both endpoints first', 'Sélectionnez d’abord les deux extrémités', '请先选择两个端点', 'Сначала выберите оба конца'),
  requiresBoard: line('Zuerst das Whiteboard darüber auswählen', 'Select the whiteboard above it first', 'Sélectionnez d’abord le tableau blanc supérieur', '请先选择上一层白板', 'Сначала выберите холст уровнем выше'),
  changed: line('Prüfe die neue Auswahl vor der Übernahme.', 'Review your new selection before transferring.', 'Vérifiez votre nouvelle sélection avant le transfert.', '请在传输前检查新选择。', 'Проверьте новый выбор перед переносом.'),
};
export const transferChoiceText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
