import { REPLAY_CHANGED as moved, REPLAY_FOLDER as folder } from '../../shared/start-package';
import type { LanguagePreference } from '../language';
import { failureText } from '../failure-text';
import { phraseBook } from '../phrase-book';

const unavailable = 'Der Vergleich ist nicht verfügbar. Prüfe den lokalen Lauf, die Startrechte und die vollständige Arbeitskopie.';

export const replayText = phraseBook({
  'Vorherigen Beitrag erneut vergleichen': ['Compare previous contribution again', 'Comparer à nouveau la contribution précédente', '重新比较先前的贡献', 'Снова сравнить предыдущий вклад'],
  'Wähle für den Vergleich oben einen Agenten aus.': ['Choose an agent above to compare.', 'Choisissez un agent ci-dessus pour la comparaison.', '请在上方选择智能体以进行比较。', 'Выберите агента выше для сравнения.'],
  'Auf neuem Stand vergleichen': ['Compare with the new version', 'Comparer avec la nouvelle version', '与新版本比较', 'Сравнить с новой версией'],
  'Vergleiche deinen Beitrag mit dem aktuellen Teamstand. Deine bisherige Kopie bleibt unverändert.': [
    'Compare your contribution with the current team version. Your previous copy stays unchanged.',
    'Comparez votre contribution à la version actuelle de l’équipe. Votre copie précédente reste intacte.',
    '将你的贡献与团队当前版本比较，原有副本保持不变。', 'Сравните свой вклад с текущей версией команды. Ваша прежняя копия останется без изменений.'],
  'Dein Beitrag auf dem aktuellen Teamstand': ['Your contribution on the current team version',
    'Votre contribution sur la version actuelle de l’équipe', '将你的贡献应用于团队当前版本', 'Ваш вклад в текущую версию команды'],
  'Ohne Agent auf aktuellen Stand bringen': ['Update without an agent', 'Mettre à jour sans agent', '不使用智能体，更新到最新版本', 'Обновить без агента'],
  'Anschließend einen Agenten in der neuen Kopie starten': ['Then start an agent in the new copy', 'Démarrer ensuite un agent dans la nouvelle copie', '然后在新副本中启动智能体', 'Затем запустить агента в новой копии'],
  'Der Vergleich bleibt lokal. Beim Bestätigen entsteht eine neue Kopie ohne KI. Prüfe und sende das Ergebnis anschließend separat.': [
    'The comparison stays local. Confirm to make a new copy without AI. Review and send the result separately.',
    'La comparaison reste locale. Confirmez pour créer une copie sans IA. Vérifiez et envoyez ensuite le résultat séparément.',
    '比较仅在本地进行。确认后将创建一个不使用 AI 的新副本。请单独检查并发送结果。', 'Сравнение выполняется локально. Подтвердите создание новой копии без ИИ. Потом отдельно проверьте и отправьте результат.'],
  'Lokaler Vergleich': ['Local comparison', 'Comparaison locale', '本地比较', 'Локальное сравнение'],
  'Ohne KI auf den Teamstand gebracht': ['Updated to the team version without AI', 'Mise à jour vers la version de l’équipe sans IA', '已在不使用 AI 的情况下更新到团队版本', 'Обновлено до версии команды без ИИ'],
  'Vergleich abbrechen': ['Cancel comparison', 'Annuler la comparaison', '取消比较', 'Отменить сравнение'],
  'Erneut vergleichen': ['Compare again', 'Comparer à nouveau', '重新比较', 'Сравнить снова'],
  'Dein Beitrag ist bereits vollständig enthalten. Es ist kein neuer Lauf nötig.': [
    'The team version already contains your entire contribution. No new run is needed.',
    'Votre contribution est déjà entièrement intégrée. Aucune nouvelle exécution n’est nécessaire.',
    '团队版本已包含你的全部贡献，无需重新运行。', 'Ваш вклад уже полностью учтён. Новый запуск не требуется.'],
  'Diese Dateien lassen sich nicht automatisch zusammenführen. Nenne die Dateinamen im Kartengespräch und kläre die Änderungen mit dem Owner. Beide Fassungen bleiben erhalten.': [
    'These files cannot be merged automatically. Name the files in the card chat and discuss the changes with the owner. Both versions will be kept.',
    'Ces fichiers ne peuvent pas être fusionnés automatiquement. Indiquez les fichiers concernés dans la discussion de la carte et consultez le propriétaire. Les deux versions sont conservées.',
    '无法自动合并以下文件。请在卡片对话中列出文件名，并与所有者讨论更改。两个版本都将保留。',
    'Эти файлы нельзя объединить автоматически. Укажите имена файлов в чате карточки и обсудите изменения с владельцем. Обе версии сохранятся.'],
  'Dieser Beitrag lässt sich nicht automatisch vergleichen. Das geht mit bis zu 24 Textdateien, je höchstens 256 KB und zusammen 512 KB. Ausgenommen sind Bilder, Programme, versteckte Dateien, Ordner wie „users“ oder „home“ und alles, was nach Zugangsdaten aussieht.': [
    'This contribution cannot be compared automatically. That works with up to 24 text files of at most 256 KB each and 512 KB in all. Pictures, programs, hidden files, folders such as “users” or “home” and anything that looks like credentials are left out.',
    'Cette contribution ne peut pas être comparée automatiquement. La comparaison accepte jusqu’à 24 fichiers texte, de 256 Ko chacun et de 512 Ko au total. Les images, les programmes, les fichiers cachés, les dossiers comme « users » ou « home » et tout ce qui ressemble à des identifiants sont exclus.',
    '无法自动比较此贡献。最多可比较 24 个文本文件，每个不超过 256 KB，总计不超过 512 KB。图片、程序、隐藏文件、名为“users”或“home”等的文件夹，以及疑似凭据的内容不在比较范围内。',
    'Этот вклад нельзя сравнить автоматически. Сравнение принимает до 24 текстовых файлов, каждый до 256 КБ, вместе до 512 КБ. Изображения, программы, скрытые файлы, папки вроде «users» или «home» и всё, что похоже на учётные данные, не сравниваются.'],
  'Brich den Vergleich ab und starte die Karte auf dem aktuellen Teamstand neu. Deine bisherige Kopie bleibt erhalten.': [
    'Cancel the comparison and start the card again on the current team version. Your previous copy is kept.',
    'Annulez la comparaison et relancez la carte à partir de la version actuelle de l’équipe. Votre copie précédente est conservée.',
    '请取消比较，并基于团队当前版本重新启动此卡片。你原有的副本会保留。',
    'Отмените сравнение и запустите карточку заново на текущей версии команды. Ваша прежняя копия сохранится.'],
  'Beim Start erhält der Agent eine neue Arbeitskopie mit den gezeigten Änderungen. Deine bisherige Kopie und der Teamstand bleiben erhalten. Das Ergebnis wird danach separat geprüft und übernommen.': [
    'On start, the agent receives a new working copy with the changes shown. Your previous copy and the team version stay intact. The result will need separate review and approval.',
    'Au démarrage, l’agent reçoit une nouvelle copie de travail avec les modifications affichées. Votre copie précédente et la version de l’équipe restent intactes. Le résultat sera ensuite vérifié et intégré séparément.',
    '启动后，智能体将在包含所示更改的新副本中工作。你的旧副本和团队版本保持不变，结果需另行审核和采纳。',
    'При запуске агент получит новую рабочую копию с указанными изменениями. Исходная копия и версия команды сохранятся. Результат нужно будет проверить и принять отдельно.'],
  'Aktueller Teamstand': ['Current team version', 'Version actuelle de l’équipe', '团队当前版本', 'Текущая версия команды'],
  'In der neuen Arbeitskopie': ['In the new working copy', 'Dans la nouvelle copie de travail', '新工作副本', 'В новой рабочей копии'],
  'Neue Datei': ['New file', 'Nouveau fichier', '新文件', 'Новый файл'],
  'Leere Datei': ['Empty file', 'Fichier vide', '空文件', 'Пустой файл'],
  'Mit Teamänderungen zusammengeführt': ['Merged with team changes', 'Fusionné avec les modifications de l’équipe', '已与团队更改合并', 'Объединено с изменениями команды'],
  'Ich habe den Vergleich geprüft und möchte diese Änderungen in der neuen Arbeitskopie verwenden.': [
    'I reviewed the comparison and want to use these changes in the new working copy.',
    'J’ai vérifié la comparaison et je veux utiliser ces modifications dans la nouvelle copie de travail.',
    '我已检查比较结果，并希望在新工作副本中使用这些更改。', 'Я проверил сравнение и хочу применить эти изменения в новой рабочей копии.'],
  'Agent in neuer Kopie starten': ['Start agent in a new copy', 'Démarrer l’agent dans une nouvelle copie', '在新副本中启动智能体', 'Запустить агента в новой копии'],
  [moved]: ['This comparison is out of date. Review your contribution and the team version again.',
    'Cette comparaison est périmée. Vérifiez à nouveau votre contribution et la version de l’équipe.',
    '比较结果已过期。请重新检查你的贡献和团队版本。', 'Сравнение устарело. Снова проверьте свой вклад и версию команды.'],
  [folder]: ['Open the current project version under Team → Members, then compare your contribution again.',
    'Ouvrez la version actuelle du projet dans « Équipe → Membres », puis comparez à nouveau votre contribution.',
    '在“团队 → 成员”中打开项目当前版本，然后重新比较你的贡献。', 'Откройте текущую версию проекта в разделе «Команда → Участники» и сравните свой вклад ещё раз.'],
  [unavailable]: ['Comparison unavailable. Check your local run, permission to start and the complete working copy.',
    'Comparaison indisponible. Vérifiez votre exécution locale, vos droits de lancement et la copie de travail complète.',
    '暂时无法比较。请检查本地运行记录、启动权限和完整的工作副本。', 'Сравнение недоступно. Проверьте локальный запуск, право на запуск и полноту рабочей копии.'],
});

export function replayProblem(language: LanguagePreference, reason: unknown) {
  const message = failureText(reason);
  return replayText.text(language, message === folder || message === moved ? message : unavailable);
}
