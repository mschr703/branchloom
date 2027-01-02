import { russianCountForm, type LanguagePreference } from '../language';
import type { ResultGroup, ResultStage } from '../result-review';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const stages: Record<ResultStage, ReturnType<typeof line>> = {
  review: line('Zu prüfen', 'To review', 'À vérifier', '待检查', 'На проверку'),
  queued: line('Zur Übernahme vorgemerkt', 'Queued for adoption', 'En attente d’intégration', '等待集成', 'Ожидает переноса'),
  ready: line('Bereit zur Übernahme', 'Ready to adopt', 'Prêt à intégrer', '可以集成', 'Готово к переносу'),
  blocked: line('Übernahme blockiert', 'Adoption blocked', 'Intégration bloquée', '集成受阻', 'Перенос заблокирован'),
  integrating: line('Wird übernommen', 'Being adopted', 'Intégration en cours', '正在集成', 'Переносится'),
  checkFailed: line('Prüfung mit Fehlern', 'Check with errors', 'Contrôle avec erreurs', '检查有错误', 'Проверка с ошибками'),
  failed: line('Fehlgeschlagen', 'Failed', 'Échec', '失败', 'Ошибка'),
  stopped: line('Gestoppt', 'Stopped', 'Arrêté', '已停止', 'Остановлено'),
  adopted: line('Im Projekt', 'In the project', 'Dans le projet', '已在项目中', 'В проекте'),
  closed: line('Karte erledigt', 'Card done', 'Carte terminée', '卡片已完成', 'Карточка готова'),
  local: line('Im Projektordner', 'In the project folder', 'Dans le dossier du projet', '在项目文件夹中', 'В папке проекта'),
  game: line('Im Spiel', 'In the game', 'Dans le jeu', '在游戏中', 'В игре'),
  unchanged: line('Nichts geändert', 'Nothing changed', 'Aucune modification', '没有更改', 'Без изменений'),
  ended: line('Beendet', 'Ended', 'Terminé', '已结束', 'Завершено'),
};

const groups: Record<ResultGroup | 'all', ReturnType<typeof line>> = {
  all: line('Alle', 'All', 'Tous', '全部', 'Все'),
  review: line('Zu prüfen', 'To review', 'À vérifier', '待检查', 'На проверку'),
  trouble: line('Nicht fertig', 'Not finished', 'Inachevés', '未完成', 'Не завершены'),
  done: line('Erledigt', 'Done', 'Terminés', '已完成', 'Готово'),
};

const labels = {
  list: line('Ergebnisse nach Karte', 'Results by card', 'Résultats par carte', '卡片结果', 'Результаты по карточкам'),
  back: line('Alle Ergebnisse', 'All results', 'Tous les résultats', '全部结果', 'Все результаты'),
  report: line('Bericht des Agenten', 'Agent’s report', 'Rapport de l’agent', '智能体报告', 'Отчёт агента'),
  noReport: line('Zu diesem Lauf ist kein Bericht gespeichert.', 'No report was saved for this run.', 'Aucun rapport n’est enregistré pour cette exécution.',
    '此次运行没有保存报告。', 'Отчёт этого запуска не сохранён.'),
  noTeamReport: line('Zu diesem Lauf ist hier kein Bericht zu sehen.', 'There is no report of this run to show here.', 'Aucun rapport de cette exécution n’est visible ici.',
    '此处没有可显示的此次运行报告。', 'Отчёта об этом запуске здесь нет.'),
  reportRights: line('Berichte lesen nur Mitglieder, die in diesem Projekt Agenten starten dürfen.', 'Only members who may start agents in this project can read reports.',
    'Seuls les membres autorisés à démarrer des agents dans ce projet peuvent lire les rapports.', '只有可以在此项目中启动智能体的成员才能阅读报告。',
    'Отчёты читают только участники, которым разрешено запускать агентов в этом проекте.'),
  whole: line('Ganzen Bericht zeigen', 'Show the whole report', 'Afficher tout le rapport', '显示完整报告', 'Показать весь отчёт'),
  commits: line('Commits aus dem Lauf', 'Commits from the run', 'Commits de l’exécution', '运行期间的提交', 'Коммиты запуска'),
  files: line('Geänderte Dateien', 'Changed files', 'Fichiers modifiés', '更改的文件', 'Изменённые файлы'),
  uncommitted: line('Noch nicht committet', 'Not committed yet', 'Pas encore commité', '尚未提交', 'Ещё без коммита'),
  mixed: line('Im selben Ordner gab es auch andere Arbeit. Die Zahlen gehören nicht nur zu diesem Lauf.',
    'Other work happened in the same folder. The numbers do not belong to this run alone.',
    'Un autre travail a eu lieu dans le même dossier. Les chiffres ne concernent pas que cette exécution.',
    '同一文件夹中还有其他工作。这些数字不只属于此次运行。', 'В той же папке шла и другая работа. Числа относятся не только к этому запуску.'),
  adopt: line('Übernehmen', 'Adopt', 'Intégrer', '集成', 'Перенести'),
  draftModel: line('3D-Vorschau', '3D preview', 'Aperçu 3D', '3D 预览', '3D-просмотр'),
  draftModelCheck: line('Auf 3D-Daten prüfen', 'Check for 3D data', 'Chercher des données 3D', '检查 3D 数据', 'Проверить наличие 3D-данных'),
  draftFileLimit: line('Der Bericht nennt nur die ersten acht Dateien. Nur für diese kann Branchloom hier eine 3D-Vorschau prüfen.',
    'The report lists only the first eight files. Only those can be checked for a 3D preview here.',
    'L’aperçu 3D est limité aux huit premiers fichiers indiqués dans le rapport.',
    '报告仅列出前八个文件，只能在此检查这些文件的 3D 预览。', 'Здесь доступны для 3D-просмотра только первые восемь файлов из отчёта.'),
  draftModelHint: line('Zeigt verfügbare Modelldaten aus dem aktuellen Entwurf. Die Datei selbst wird nicht ausgeführt.',
    'View available model data from the current draft. The file itself will not run.',
    'Affiche les données 3D du brouillon actuel sans exécuter le fichier.',
    '仅显示当前草稿中可用的模型数据，不会执行文件。', 'Показаны данные модели из текущего черновика без запуска файла.'),
  draftModelShown: line('Momentaufnahme des Entwurfs. Das Spiel wurde dafür nicht gestartet.',
    'Snapshot of the draft. The game was not started.', 'Aperçu du brouillon sans lancer le jeu.',
    '这是草稿快照，未启动游戏。', 'Снимок черновика без запуска игры.'),
  draftPoses: line('Unter „Modelle“ wechselst du die Pose.', 'Use Models to switch poses.',
    'Changez de pose dans « Modèles ».', '在“模型”中切换姿势。', 'Меняйте позу в разделе «Модели».'),
  draftModelHide: line('Vorschau schließen', 'Close preview', 'Fermer l’aperçu', '关闭预览', 'Закрыть просмотр'),
  draftModelFile: line('Datei für die Vorschau', 'Preview file', 'Fichier à afficher', '预览文件', 'Файл для просмотра'),
  draftModelFailed: line('Vorschau nicht verfügbar. Prüfe, ob der Entwurf noch aktuell ist und die Datei unterstützte 3D-Daten enthält.',
    'Preview unavailable. Check that the draft is current and the file contains supported 3D data.',
    'Aperçu indisponible. Vérifie que le brouillon est à jour et que le fichier contient des données 3D prises en charge.',
    '无法预览。请检查草稿是否为最新版本，以及文件是否包含受支持的 3D 数据。',
    'Предпросмотр недоступен. Проверьте, что черновик актуален, а файл содержит поддерживаемые 3D-данные.'),
  draftModelStill: line('Über „Ändern lassen“ kannst du ein Standbild anfordern.', 'You can request a still image via “Request a change”.',
    'Vous pouvez demander une image fixe via « Demander une modification ».', '你可以通过“请求修改”来索取静态图片。',
    'Запросите статичное изображение через «Запросить изменение».'),
  draftHint: line('Für diesen Entwurf gibt es keine Vorschau. Du kannst die Dateien vor der Übernahme lesen. Dabei wird nichts ausgeführt.',
    'No preview is available for this draft. You can read the files before adoption without running anything.',
    'Aucun aperçu pour ce brouillon. Vous pouvez lire les fichiers avant l’intégration sans rien exécuter.',
    '这份草稿没有预览。采纳前可查看文件，不会运行任何内容。',
    'Для этого черновика нет предпросмотра. До принятия можно прочитать файлы, ничего не запуская.'),
  hideChanges: line('Vergleich ausblenden', 'Hide comparison', 'Masquer la comparaison', '收起对比', 'Скрыть сравнение'),
  viewDraft: line('Dateien ansehen', 'View files', 'Voir les fichiers', '查看文件', 'Посмотреть файлы'),
  tryDraft: line('Frage zum Ausprobieren vorbereiten', 'Draft a question about testing', 'Préparer une question sur le test', '起草试用问题', 'Подготовить вопрос о проверке'),
  view: line('Änderung ansehen', 'View changes', 'Voir les modifications', '查看更改', 'Посмотреть изменения'),
  code: line('Code ansehen', 'Look at the code', 'Voir le code', '查看代码', 'Посмотреть код'),
  preview: line('Vorschau öffnen', 'Open preview', 'Ouvrir l’aperçu', '打开预览', 'Открыть просмотр'),
  reported: line('vom Programm gemeldet', 'reported by the program', 'indiqué par le programme', '由程序报告', 'по данным программы'),
  estimated: line('geschätzt nach Listenpreis', 'estimated from list prices', 'estimé au prix catalogue', '按标价估算', 'оценка по прайс-листу'),
  noDiff: line('Git findet die Commits dieses Laufs nicht mehr.', 'Git no longer finds the commits of this run.', 'Git ne trouve plus les commits de cette exécution.',
    'Git 已找不到此次运行的提交。', 'Git больше не находит коммиты этого запуска.'),
  openFiles: line('Der Vergleich zeigt nur Commits. Beim Ende des Laufs waren weitere Änderungen offen.', 'The comparison only shows commits. More changes were open when the run ended.',
    'La comparaison ne montre que les commits. D’autres modifications étaient en cours à la fin de l’exécution.', '此对比仅显示提交。运行结束时还有其他未提交的更改。',
    'Сравнение показывает только коммиты. К концу запуска были и другие незафиксированные изменения.'),
  runChange: line('Änderung dieses Laufs', 'Changes of this run', 'Modifications de cette exécution', '此次运行的更改', 'Изменения этого запуска'),
  runRange: line('Von {0} am Start bis {1} am Ende', 'From {0} at the start to {1} at the end', 'De {0} au début à {1} à la fin', '从开始时的 {0} 到结束时的 {1}', 'От {0} в начале до {1} в конце'),
  noFiles: line('Dieser Lauf hat keine Dateien geändert.', 'This run changed no files.', 'Cette exécution n’a modifié aucun fichier.', '此次运行没有更改文件。', 'Этот запуск не изменил файлы.'),
  nothing: line('Noch keine Ergebnisse. Sobald ein Agent an einer Karte gearbeitet hat, steht es hier.',
    'No results yet. Once an agent has worked on a card, it appears here.', 'Aucun résultat pour l’instant. Le travail d’un agent sur une carte apparaîtra ici.',
    '还没有结果。智能体处理卡片后，会显示在这里。', 'Результатов пока нет. Здесь появится работа агента над карточкой.'),
  // Adoption
} satisfies Record<string, ReturnType<typeof line>>;

export type ResultTextKey = keyof typeof labels;
export const resultReviewText = (language: LanguagePreference) => (key: ResultTextKey, ...values: string[]) =>
  labels[key][language].replace(/\{(\d)\}/g, (_, index: string) => values[Number(index)] ?? '');
export const stageText = (stage: ResultStage, language: LanguagePreference) => stages[stage][language];
export const groupText = (group: ResultGroup | 'all', language: LanguagePreference) => groups[group][language];

const counted: Record<'files' | 'commits' | 'commands' | 'edits', Record<LanguagePreference, (n: number) => string>> = {
  files: { de: n => n === 1 ? 'Datei' : 'Dateien', en: n => n === 1 ? 'file' : 'files', fr: n => n < 2 ? 'fichier' : 'fichiers', 'zh-CN': () => '个文件',
    ru: n => russianCountForm(n, 'файл', 'файла', 'файлов') },
  commits: { de: n => n === 1 ? 'Commit' : 'Commits', en: n => n === 1 ? 'commit' : 'commits', fr: n => n < 2 ? 'commit' : 'commits', 'zh-CN': () => '个提交',
    ru: n => russianCountForm(n, 'коммит', 'коммита', 'коммитов') },
  commands: { de: n => n === 1 ? 'Befehl' : 'Befehle', en: n => n === 1 ? 'command' : 'commands', fr: n => n < 2 ? 'commande' : 'commandes', 'zh-CN': () => '条命令',
    ru: n => russianCountForm(n, 'команда', 'команды', 'команд') },
  edits: { de: n => n === 1 ? 'Dateiänderung' : 'Dateiänderungen', en: n => n === 1 ? 'file edit' : 'file edits', fr: n => n < 2 ? 'modification de fichier' : 'modifications de fichiers',
    'zh-CN': () => '次文件更改', ru: n => russianCountForm(n, 'правка файлов', 'правки файлов', 'правок файлов') },
};
export function countText(kind: keyof typeof counted, count: number, language: LanguagePreference): string {
  return new Intl.NumberFormat(language).format(count) + (language === 'zh-CN' ? ' ' : '\u00a0') + counted[kind][language](count);
}
