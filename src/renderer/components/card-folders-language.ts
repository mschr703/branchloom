import type { LanguagePreference } from '../language';
import type { KeepReason } from '../../shared/worktree-removal';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  title: ['Arbeitsordner von Karten aufräumen', 'Clean up card folders', 'Nettoyer les dossiers des cartes', '清理卡片文件夹', 'Очистка папок карточек'],
  hint: ['Entfernen geht nur, wenn alles aus dem Ordner übernommen ist und nichts mehr läuft. Startet die Karte später wieder, legt Branchloom den Ordner neu an.',
    'A folder can be removed only if everything in it has been integrated and nothing is running any more. If the card starts again later, Branchloom creates the folder anew.',
    'Un dossier ne peut être supprimé que si tout son contenu a été intégré et que rien n’y tourne plus. Si la carte redémarre plus tard, Branchloom recrée le dossier.',
    '只有当文件夹中的所有内容都已合入且不再有任何运行时，才能移除。如果卡片之后再次启动，Branchloom 会重新创建文件夹。',
    'Удалить папку можно, только если всё из неё перенесено и ничего больше не запущено. Если карточка запустится снова, Branchloom создаст папку заново.'],
  check: ['Ordner prüfen', 'Check folders', 'Vérifier les dossiers', '检查文件夹', 'Проверить папки'],
  again: ['Erneut prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'],
  checking: ['Prüfe…', 'Checking…', 'Vérification…', '正在检查…', 'Проверка…'],
  none: ['In diesem Projekt gibt es zurzeit keinen Arbeitsordner einer Karte.', 'This project currently has no card folder.', 'Ce projet n’a actuellement aucun dossier de carte.', '此项目当前没有卡片文件夹。', 'Сейчас в этом проекте нет папок карточек.'],
  free: ['Kann weg. Alles daraus ist übernommen, und nichts läuft mehr.', 'Can go. Everything in it has been integrated and nothing is running.', 'Peut être supprimé. Tout a été intégré et rien ne tourne.', '可以移除。所有内容都已合入，且没有任何运行。', 'Можно удалить. Всё перенесено, ничего не запущено.'],
  used: ['Zuletzt benutzt: {0}', 'Last used: {0}', 'Dernière utilisation : {0}', '上次使用：{0}', 'Последнее использование: {0}'],
  busy: ['Hier oder im Projektordner läuft noch etwas.', 'Something is still running here or in the project folder.', 'Quelque chose tourne encore ici ou dans le dossier du projet.', '此处或项目文件夹中仍有内容在运行。', 'Здесь или в папке проекта ещё что-то выполняется.'],
  uncertain: ['Das Ende eines früheren Laufs ist nicht belegt.', 'The end of an earlier run is not proven.', 'La fin d’une exécution précédente n’est pas attestée.', '之前某次运行的结束未得到证实。', 'Завершение одного из прошлых запусков не подтверждено.'],
  changes: ['Enthält Änderungen, die noch nicht committet sind.', 'Contains changes that are not committed yet.', 'Contient des modifications pas encore validées.', '包含尚未提交的更改。', 'Содержит изменения, ещё не вошедшие в коммит.'],
  ignored: ['Enthält eigene Dateien, die Git ignoriert.', 'Contains files of its own that Git ignores.', 'Contient ses propres fichiers ignorés par Git.', '包含被 Git 忽略的自有文件。', 'Содержит собственные файлы, которые Git игнорирует.'],
  unmerged: ['Enthält Commits, die noch nicht übernommen sind.', 'Contains commits that are not integrated yet.', 'Contient des commits pas encore intégrés.', '包含尚未合入的提交。', 'Содержит ещё не перенесённые коммиты.'],
  git: ['Ein Git-Vorgang ist noch offen oder der Ordner ist gesperrt.', 'A Git operation is still open or the folder is locked.', 'Une opération Git est encore ouverte ou le dossier est verrouillé.', '仍有未完成的 Git 操作，或文件夹已锁定。', 'Операция Git ещё не завершена, или папка заблокирована.'],
  unreadable: ['Lässt sich nicht sicher prüfen. Schau direkt in Git nach.', 'Cannot be checked safely. Look directly in Git.', 'Impossible à vérifier de façon sûre. Regarde directement dans Git.', '无法安全检查。请直接在 Git 中查看。', 'Надёжно проверить не удалось. Посмотрите прямо в Git.'],
  unfinished: ['Das Entfernen ist noch nicht fertig. Branchloom macht spätestens beim nächsten Start der Karte weiter.', 'The removal is not finished yet. Branchloom continues at the latest when the card starts again.', 'La suppression n’est pas encore terminée. Branchloom la poursuivra au plus tard au prochain démarrage de la carte.', '移除尚未完成。Branchloom 最迟会在卡片下次启动时继续。', 'Удаление ещё не завершено. Branchloom продолжит не позднее следующего запуска карточки.'],
  local: ['Nicht alle Commits sind hochgeladen. Das automatische Aufräumen lässt den Ordner deshalb stehen.', 'Not all commits have been pushed. The automatic cleanup therefore leaves the folder alone.', 'Tous les commits n’ont pas été envoyés. Le nettoyage automatique laisse donc ce dossier en place.', '并非所有提交都已推送，因此自动清理会保留此文件夹。', 'Не все коммиты отправлены на сервер. Поэтому автоматическая очистка не трогает папку.'],
  remove: ['Entfernen', 'Remove', 'Supprimer', '移除', 'Удалить'],
  removeOne: ['Ordner von {0} entfernen', 'Remove the folder of {0}', 'Supprimer le dossier de {0}', '移除 {0} 的文件夹', 'Удалить папку карточки {0}'],
  question: ['Diesen Ordner entfernen?', 'Remove this folder?', 'Supprimer ce dossier ?', '移除此文件夹？', 'Удалить эту папку?'],
  stays: ['Der Branch {0} und alle Läufe bleiben.', 'The branch {0} and all runs stay.', 'La branche {0} et toutes les exécutions restent.', '分支 {0} 和所有运行记录都会保留。', 'Ветка {0} и все запуски сохранятся.'],
  lost: ['Diese Dateien gibt es vielleicht nur hier. Sie werden endgültig gelöscht:', 'These files may exist only here. They will be deleted for good:', 'Ces fichiers n’existent peut-être qu’ici. Ils seront supprimés définitivement :', '这些文件可能只存在于此处，将被永久删除：', 'Возможно, эти файлы есть только здесь. Они будут удалены навсегда:'],
  script: ['Vorher läuft dein Stoppskript.', 'Your stop script runs first.', 'Ton script d’arrêt s’exécute d’abord.', '你的停止脚本会先运行。', 'Сначала запустится твой скрипт остановки.'],
  withoutScript: ['Ohne Stoppskript entfernen', 'Remove without the stop script', 'Supprimer sans le script d’arrêt', '不运行停止脚本直接移除', 'Удалить без скрипта остановки'],
  confirmLost: ['Ordner und diese Dateien löschen', 'Delete the folder and these files', 'Supprimer le dossier et ces fichiers', '删除文件夹和这些文件', 'Удалить папку и эти файлы'],
  confirm: ['Ordner entfernen', 'Remove folder', 'Supprimer le dossier', '移除文件夹', 'Удалить папку'],
  keep: ['Behalten', 'Keep', 'Conserver', '保留', 'Оставить'],
  removing: ['Entferne…', 'Removing…', 'Suppression…', '正在移除…', 'Удаление…'],
  changed: ['Der Ordner hat sich seit der Prüfung geändert. Es wurde nichts entfernt.', 'The folder has changed since the check. Nothing was removed.', 'Le dossier a changé depuis la vérification. Rien n’a été supprimé.', '文件夹在检查后发生了变化。未移除任何内容。', 'Папка изменилась после проверки. Ничего не удалено.'],
  removed: ['Zuletzt entfernt', 'Recently removed', 'Récemment supprimés', '最近移除', 'Недавно удалено'],
  removedAt: ['{0}, {1}', '{0}, {1}', '{0}, {1}', '{0}，{1}', '{0}, {1}'],
  removedAuto: ['{0}, {1}, automatisch', '{0}, {1}, automatically', '{0}, {1}, automatiquement', '{0}，{1}，自动', '{0}, {1}, автоматически'],
} satisfies Record<string, Copy> & Record<KeepReason, Copy>;

export function cardFoldersText(language: LanguagePreference): (key: keyof typeof copy, ...values: string[]) => string {
  const index = order.indexOf(language);
  return (key, ...values) => copy[key][index]!.replace(/\{(\d)\}/g, (_, position: string) => values[Number(position)] ?? '');
}
