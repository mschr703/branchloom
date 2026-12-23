import type { GitMemoryReview } from '../../shared/card-memory';
import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const review = {
  unchanged: line('Betroffene Dateien unverändert', 'Cited files unchanged', 'Fichiers concernés inchangés', '涉及的文件未改变', 'Затронутые файлы не изменились'),
  changed: line('Betroffene Dateien geändert', 'Cited files changed', 'Fichiers concernés modifiés', '涉及的文件已改变', 'Затронутые файлы изменились'),
  'missing-files': line('Mindestens eine Datei fehlt', 'One or more files are missing', 'Au moins un fichier manque', '至少有一个文件缺失', 'Отсутствует хотя бы один файл'),
  'outside-history': line('Commit außerhalb dieses Verlaufs', 'Commit outside this history', 'Commit hors de cet historique', '提交不在当前历史中', 'Коммита нет в этой истории'),
  missing: line('Quellcommit fehlt oder ist nicht lesbar', 'Source commit missing or unreadable', 'Commit source absent ou illisible', '来源提交缺失或不可读取', 'Исходный коммит отсутствует или недоступен'),
  unchecked: line('Dateivergleich nicht möglich', 'File comparison unavailable', 'Comparaison de fichiers impossible', '无法比较文件', 'Невозможно сравнить файлы'),
  'repository-changed': line('Anderes Repository. Prüfe die Quelle in Memory.', 'Different repository. Check the source in Memory.',
    'Dépôt différent. Vérifiez la source dans Mémoire.', '仓库已更改。请在“记忆”中检查来源。', 'Другой репозиторий. Проверьте источник в разделе «Память».'),
  unavailable: line('Git-Stand nicht überprüfbar. Diese Quelle ist gesperrt.', 'Cannot verify the Git revision. This source is unavailable.',
    'État Git invérifiable. Cette source est indisponible.', '无法验证 Git 版本，该来源不可用。', 'Версию Git проверить не удалось. Источник недоступен.'),
} satisfies Record<GitMemoryReview['state'], Record<LanguagePreference, string>>;

const labels = {
  review: line('Git-Quelle prüfen', 'Review Git source', 'Vérifier la source Git', '检查 Git 来源', 'Проверить источник Git'),
  compare: line('Nur gespeicherte Commits werden verglichen. Lokale Änderungen und die Aussage der Notiz bleiben ungeprüft.',
    'Only commits are compared. Local changes and the note’s claims are not checked.',
    'Seuls les commits sont comparés. Les modifications locales et les affirmations de la note restent à vérifier.',
    '仅比较提交。未检查本地改动或笔记内容是否属实。', 'Сравниваются только коммиты. Локальные изменения и утверждения заметки не проверены.'),
  historical: line('Als historischen Hinweis verwenden', 'Use as historical context', 'Utiliser comme repère historique', '用作历史参考', 'Использовать как историческую справку'),
  project: line('Projekt', 'Project', 'Projet', '项目', 'Проект'),
  worktree: line('Karten-Worktree', 'Card worktree', 'Arbre de travail de la carte', '卡片工作树', 'Рабочее дерево карточки'),
  refresh: line('Git erneut prüfen', 'Recheck Git', 'Revérifier Git', '重新检查 Git', 'Проверить Git снова'),
  clearRefresh: line('Auswahl leeren und Git erneut prüfen', 'Clear selection and recheck Git', 'Effacer la sélection et revérifier Git',
    '清空选择并重新检查 Git', 'Сбросить выбор и проверить Git снова'),
  revision: line('Auftragsänderung', 'Task revision', 'Révision de la tâche', '任务修订', 'Изменение задания'),
  whiteboard: line('Verknüpfte Whiteboard-Inhalte', 'Linked whiteboard content', 'Contenu lié du tableau blanc', '关联的白板内容', 'Связанное содержимое холста'),
};

export const cardMemoryLanguage = (language: LanguagePreference) => ({
  label: (key: keyof typeof labels) => labels[key][language],
  state: (key: GitMemoryReview['state']) => review[key]?.[language] ?? review.unavailable[language],
});
