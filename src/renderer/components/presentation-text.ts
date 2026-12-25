import type { LanguagePreference } from '../language';

function row(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}
const words = {
  merge: row('Karten zusammenführen', 'Merge cards', 'Fusionner les cartes', '合并卡片', 'Объединить карточки'),
  choose: row('Wähle mindestens zwei fertige Karten. Branchloom prüft die Kombination vor der Übernahme.', 'Choose at least two finished cards. Branchloom tests the combined changes before merging.', 'Choisissez au moins deux cartes terminées. Branchloom teste le résultat avant la fusion.', '至少选择两张已完成的卡片，合并前将测试组合结果。', 'Выберите минимум две завершённые карточки. Перед слиянием изменения проверяются вместе.'),
  missing: row('Du brauchst zwei erfolgreiche Karten mit eigenen Git-Commits in sauberen Arbeitskopien. Lege in einer Karte den npm-Integrationstest fest.', 'Finish two cards with their own commits in clean worktrees. Choose an npm integration test on one card.', 'Terminez deux cartes avec des commits distincts dans des copies propres. Configurez un test npm sur une carte.', '需要两个干净工作树中的卡片提交，并在一个卡片上配置 npm 集成测试。', 'Нужны две карточки с коммитами в чистых рабочих деревьях. Укажите тест npm в одной карточке.'),
  compare: row('Änderungen ansehen', 'Inspect changes', 'Voir les modifications', '查看更改', 'Посмотреть изменения'),
  edit: row('Auswahl ändern', 'Change selection', 'Modifier la sélection', '修改选择', 'Изменить выбор'),
  warning: row('Du erlaubst diesen lokalen Testlauf inklusive Vor- und Nachskript. Nur bei Erfolg übernimmt Branchloom alle Änderungen zusammen. Kein Push.', 'You allow this local test including its pre and post scripts. Only a passing test applies all changes together. No push.', 'Vous autorisez ce test local et ses scripts avant et après. La fusion dépend de sa réussite. Aucun envoi distant.', '授权在本地运行此测试及前后脚本。只有测试通过才会合并，不会推送。', 'Вы разрешаете локальную проверку с подготовительным и завершающим скриптами. Слияние только при успехе, без отправки на сервер.'),
  ownFiles: row('Der Test läuft ohne deine eigenen Änderungen im Projektordner. Sie bleiben, wie sie sind.', 'The test runs without your own changes in the project folder. They stay as they are.', 'Le test s’exécute sans vos propres modifications du dossier du projet. Elles restent telles quelles.', '测试时不包含你在项目文件夹中的更改，这些更改保持不变。', 'Тест идёт без ваших собственных изменений в папке проекта. Они останутся как есть.'),
  accept: row('Testen und automatisch übernehmen', 'Test and merge automatically', 'Tester et fusionner automatiquement', '测试并自动合并', 'Проверить и объединить'),
  running: row('Gemeinsamer Test läuft …', 'Testing combined changes…', 'Test en cours…', '正在测试组合结果…', 'Идёт проверка…'),
  wait: row('Wird geprüft …', 'Checking…', 'Vérification…', '检查中…', 'Проверка…'),
  merged: row('Geprüft und übernommen', 'Tested and merged', 'Testé et fusionné', '测试通过并已合并', 'Проверено и объединено'),
  fail: row('Stand erneut prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'),
  live: row('Live-Vorschau', 'Live preview', 'Aperçu en direct', '实时预览', 'Живой просмотр'),
  share: row('Live teilen', 'Share live', 'Partager en direct', '实时共享', 'Начать показ'),
  stop: row('Freigabe beenden', 'Stop sharing', 'Arrêter le partage', '停止共享', 'Остановить показ'),
  local: row('Vorschau vorbereiten', 'Prepare preview', 'Préparer un aperçu', '准备预览', 'Подготовить просмотр'),
  localHelp: row('Öffne zuerst die statische Projektvorschau.', 'Open the static project preview first.', 'Ouvrez d’abord l’aperçu statique du projet.', '请先打开项目静态预览。', 'Сначала откройте статический просмотр проекта.'),
  device: row('Dein Gerät braucht eine verknüpfte Git-Kopie mit index.html im letzten Commit.', 'Link a Git checkout with index.html in the latest commit on this device.', 'Liez une copie Git avec index.html dans le dernier commit.', '请在此设备关联包含 index.html 的 Git 仓库。', 'Подключите на этом устройстве Git с index.html в последнем коммите.'),
  privacy: row('Alle mit Projektzugriff sehen das Vorschaubild und deine Seitenwechsel. Dein Desktop bleibt privat. Schließen beendet die Freigabe, spätestens nach 30 Minuten endet sie automatisch.', 'Everyone with project access can see the preview and page changes. Your desktop stays private. Sharing stops on close or after 30 minutes.', 'Les membres du projet voient l’aperçu et les changements de page. Votre bureau reste privé. Fin à la fermeture ou après 30 min.', '项目成员可看到预览和页面切换，不会看到桌面。关闭或 30 分钟后停止。', 'Участники проекта увидят просмотр и смену страниц. Рабочий стол скрыт. Показ до закрытия или на 30 минут.'),
  confirm: row('Für das Projekt freigeben', 'Share with project', 'Partager avec le projet', '与项目共享', 'Показать участникам'),
  back: row('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  unavailable: row('Keine Verbindung zur Live-Vorschau. Prüfe den Teamserver und deine Rechte.', 'Live preview unavailable. Check your team server and access.', 'Aperçu indisponible. Vérifiez le serveur et les droits.', '预览不可用。请检查团队服务器和权限。', 'Проверьте доступ и подключение к серверу.'),
  idle: row('Gerade teilt niemand eine Vorschau.', 'Nobody is sharing a preview.', 'Aucun partage en cours.', '当前无人共享。', 'Сейчас никто не ведёт показ.'),
  title: row('Du teilst die Vorschau', 'You are sharing the preview', 'Vous partagez cet aperçu', '你正在共享预览', 'Вы ведёте показ'),
  page: row('Projektseite', 'Project page', 'Page du projet', '项目页面', 'Страница проекта'),
  mobile: row('Mobil', 'Mobile', 'Mobile', '移动端', 'Мобильный'),
  preview: row('Nur auf diesem Gerät', 'Only on this device', 'Sur cet appareil uniquement', '仅此设备可见', 'Только на этом устройстве'),
  paused: row('Die Freigabe wurde unterbrochen. Prüfe den Stand vor dem erneuten Teilen.', 'Sharing was interrupted. Check the revision before sharing again.', 'Partage interrompu. Vérifiez la version avant de reprendre.', '共享中断，请核对版本后重新共享。', 'Показ прерван. Перед повтором проверьте версию.'),
};
export const presentationText = (lang: LanguagePreference) => (word: keyof typeof words) => words[word][lang];
