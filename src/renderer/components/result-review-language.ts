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
  whole: line('Ganzen Bericht zeigen', 'Show the whole report', 'Afficher tout le rapport', '显示完整报告', 'Показать весь отчёт'),
  commits: line('Commits aus dem Lauf', 'Commits from the run', 'Commits de l’exécution', '运行期间的提交', 'Коммиты запуска'),
  files: line('Geänderte Dateien', 'Changed files', 'Fichiers modifiés', '更改的文件', 'Изменённые файлы'),
  uncommitted: line('Noch nicht committet', 'Not committed yet', 'Pas encore commité', '尚未提交', 'Ещё без коммита'),
  mixed: line('Im selben Ordner gab es auch andere Arbeit. Die Zahlen gehören nicht nur zu diesem Lauf.',
    'Other work happened in the same folder. The numbers do not belong to this run alone.',
    'Un autre travail a eu lieu dans le même dossier. Les chiffres ne concernent pas que cette exécution.',
    '同一文件夹中还有其他工作。这些数字不只属于此次运行。', 'В той же папке шла и другая работа. Числа относятся не только к этому запуску.'),
  adopt: line('Übernehmen', 'Adopt', 'Intégrer', '集成', 'Перенести'),
  view: line('Änderung ansehen', 'View changes', 'Voir les modifications', '查看更改', 'Посмотреть изменения'),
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
  adoptHint: line('Sieh dir die Änderung an. Danach prüft Branchloom Git und fragt noch einmal.',
    'Look through the changes. Branchloom then checks Git and asks once more.', 'Parcourez les modifications. Branchloom vérifie ensuite Git et demande confirmation.',
    '请先查看更改。随后 Branchloom 会检查 Git 并再次确认。', 'Просмотрите изменения. Затем Branchloom проверит Git и спросит ещё раз.'),
  prepare: line('Angesehen, weiter', 'Reviewed, continue', 'Vérifié, continuer', '已查看，继续', 'Просмотрено, дальше'),
  checking: line('Git wird geprüft …', 'Checking Git…', 'Vérification de Git…', '正在检查 Git…', 'Проверка Git…'),
  confirm: line('Diese Änderung jetzt in {0} übernehmen?', 'Adopt these changes into {0} now?', 'Intégrer ces modifications dans {0} maintenant ?', '现在将这些更改集成到 {0}？', 'Перенести эти изменения в {0}?'),
  now: line('Jetzt übernehmen', 'Adopt now', 'Intégrer maintenant', '立即集成', 'Перенести'),
  cancel: line('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  adopting: line('Wird übernommen …', 'Adopting…', 'Intégration…', '正在集成…', 'Перенос…'),
  adopted: line('In {0} übernommen', 'Adopted into {0}', 'Intégré dans {0}', '已集成到 {0}', 'Перенесено в {0}'),
  needsTest: line('Dieses Projekt verlangt vorher den Test „npm run {0}“.', 'This project requires the test “npm run {0}” first.', 'Ce projet exige d’abord le test « npm run {0} ».',
    '此项目要求先通过测试“npm run {0}”。', 'В этом проекте сначала нужен тест «npm run {0}».'),
  moved: line('Seit du die Änderung geöffnet hast, kam etwas dazu. Sieh sie dir noch einmal an.', 'Something was added since you opened the changes. Look through them again.',
    'Des modifications se sont ajoutées depuis l’ouverture. Parcourez-les à nouveau.', '打开后又有新的更改。请重新查看。', 'После открытия появились новые изменения. Просмотрите их ещё раз.'),
  test: line('Test starten', 'Run the test', 'Lancer le test', '运行测试', 'Запустить тест'),
  testing: line('Test läuft …', 'Test running…', 'Test en cours…', '正在测试…', 'Тест выполняется…'),
  testFailed: line('Der Test ist nicht bestanden. Übernommen wurde nichts.', 'The test did not pass. Nothing was adopted.', 'Le test a échoué. Rien n’a été intégré.', '测试未通过。没有集成任何内容。',
    'Тест не пройден. Ничего не перенесено.'),
  ownReview: line('Dieses Ergebnis hat eine eigene Prüfung auf der Karte.', 'This result has its own review on the card.', 'Ce résultat a sa propre vérification sur la carte.', '此结果在卡片上有单独的检查。',
    'У этого результата отдельная проверка в карточке.'),
  onCard: line('Auf der Karte weitermachen', 'Continue on the card', 'Continuer sur la carte', '在卡片上继续', 'Продолжить в карточке'),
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
