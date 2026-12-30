import { teamAccessDenied } from '../../shared/team-access';
import { reviewBaseMessages } from '../../shared/team-review-base';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

/** The way of a result into the project folder of the owner. {0} is the name of the colleague unless it says otherwise. */
export const teamResultText = phraseBook({
  'Team öffnen': ['Open team', 'Ouvrir l’équipe', '打开团队', 'Открыть команду'],
  'Dein Teamzugang fehlt oder hat sich geändert. Prüfe dein Konto unter „Team“.': ['Your team connection is missing or has changed. Check your account under Team.', 'Votre accès à l’équipe manque ou a changé. Vérifiez votre compte dans Équipe.', '团队访问凭据缺失或已更改。请在“团队”中检查你的账号。', 'Нет доступа к команде или он изменился. Проверьте аккаунт в разделе «Команда».'],
  'Dir fehlt die Freigabe für diese Korrektur. Prüfe deine Rechte unter „Team“.': ['You do not have permission for this correction. Check your access under Team.', 'Vous n’avez pas les droits nécessaires pour cette correction. Vérifiez vos accès dans Équipe.', '你没有操作此修正的权限。请在“团队”中检查访问权限。', 'У вас нет прав на это исправление. Проверьте права в разделе «Команда».'],
  'Dieses Ergebnis liegt nicht mehr auf dem Teamserver. Öffne das aktuelle Ergebnis.': ['The team server no longer has this result. Open the latest result.', 'Ce résultat n’est plus disponible sur le serveur de l’équipe. Ouvrez le dernier résultat.', '团队服务器上已无此结果。请打开最新结果。', 'На сервере команды больше нет этого результата. Откройте свежий результат.'],
  'Prüfe die Korrektur erneut, bevor du sie freigibst.': ['Review the correction again before publishing it.', 'Vérifiez à nouveau la correction avant de la publier.', '请重新检查修正后再发布。', 'Повторно проверьте исправление перед публикацией.'],
  'Die Freigabe ist noch nicht bestätigt.': ['Publication has not been confirmed yet.', 'La publication n’est pas encore confirmée.', '发布尚未确认。', 'Публикация пока не подтверждена.'],
  'Lade den Teamstand neu, um diese Kopie zu prüfen.': ['Reload the team version to check this copy.', 'Rechargez la version de l’équipe pour vérifier cette copie.', '请重新加载团队版本以检查此副本。', 'Обновите версию команды, чтобы проверить эту копию.'],
  'Hier fehlt der Projektordner. Wähle unter „Team“ die Kopie mit der Korrektur.': ['The project folder is missing here. Choose the copy with the correction under Team.', 'Le dossier du projet est introuvable. Dans Équipe, choisissez la copie contenant la correction.', '此处缺少项目文件夹。请在“团队”中选择包含修正的副本。', 'Папка проекта не найдена. Выберите копию с исправлением в разделе «Команда».'],
  'Dein Ordner hat einen anderen Stand. Wähle unter „Team“ die passende Kopie. Deine Dateien bleiben erhalten.': ['Your folder has a different version. Choose the matching copy under Team. Your files will stay intact.', 'Votre dossier contient une autre version. Choisissez la bonne copie dans Équipe. Vos fichiers seront préservés.', '你的文件夹中是其他版本。请在“团队”中选择相符的副本。你的文件将保留。', 'В вашей папке другая версия. Выберите нужную копию в разделе «Команда». Ваши файлы сохранятся.'],
  'Korrektur für dein Team prüfen': ['Review the correction for your team', 'Vérifier la correction pour l’équipe', '为团队检查修正', 'Проверить исправление для команды'],
  'Test auswählen': ['Choose test', 'Choisir ce test', '选择测试', 'Выбрать тест'],
  'Korrektur prüfen': ['Review correction', 'Vérifier la correction', '检查修正', 'Проверить исправление'],
  'Diese Korrektur testen': ['Test this correction', 'Tester cette correction', '测试此修正', 'Проверить исправление тестом'],
  'Korrektur als Teamstand {0} freigeben?': ['Publish this correction as team version {0}?', 'Publier cette correction comme version {0} de l’équipe ?', '将此修正发布为团队版本 {0}？', 'Опубликовать исправление как версию команды {0}?'],
  'Für das Team übernehmen': ['Adopt for the team', 'Intégrer pour l’équipe', '为团队采用', 'Принять для команды'],
  'Der bisherige Ordner bleibt unverändert. Jeder wählt die neue Kopie auf dem eigenen Gerät.': ['The current folder stays as it is. Everyone chooses the new copy on their own device.', 'Le dossier actuel reste intact. Chacun choisit la nouvelle copie sur son appareil.', '当前文件夹保持不变。每位成员在自己的设备上选择新副本。', 'Текущая папка останется без изменений. Каждый выбирает новую копию на своём устройстве.'],
  'Deine offenen Änderungen bleiben im bisherigen Ordner.': ['Your unsaved changes stay in the current folder.', 'Vos modifications restent dans le dossier actuel.', '你的本地更改会保留在原文件夹中。', 'Ваши изменения останутся в прежней папке.'],
  'Teamstand {0} ist freigegeben.': ['Team version {0} is ready.', 'La version {0} est disponible pour l’équipe.', '团队版本 {0} 已发布。', 'Версия команды {0} готова.'],
  'Diese Kopie ist auf deinem Gerät aktiv.': ['This copy is active on your device.', 'Cette copie est active sur votre appareil.', '此副本已在你的设备上启用。', 'Эта копия активна на вашем устройстве.'],
  'In einer neuen Kopie weiterarbeiten': ['Continue in a new copy', 'Continuer dans une nouvelle copie', '在新副本中继续', 'Продолжить в новой копии'],
  '„{0}“ bleibt mit allen eigenen Änderungen erhalten. Es startet kein Agent.': ['“{0}” keeps all your changes. No agent will start.', '« {0} » conserve toutes vos modifications. Aucun agent ne démarrera.', '“{0}”将保留你的所有更改。不会启动智能体。', 'Папка «{0}» сохранит все ваши изменения. Агент не запустится.'],
  'Kopie erneut vorbereiten': ['Prepare a new copy', 'Préparer une autre copie', '重新准备副本', 'Подготовить копию заново'],
  'Branchloom prüft die Kopie auf diesem Gerät …': ['Branchloom is checking the copy on this device…', 'Branchloom vérifie la copie sur cet appareil…', 'Branchloom 正在检查此设备上的副本…', 'Branchloom проверяет копию на этом устройстве…'],
  'Der Teamstand hat sich geändert. Öffne das aktuelle Ergebnis.': ['The team version has changed. Open the latest result.', 'La version de l’équipe a changé. Ouvrez le dernier résultat.', '团队版本已更改。请打开最新结果。', 'Версия команды изменилась. Откройте свежий результат.'],
  'Kopie prüfen und wechseln': ['Check and switch copies', 'Vérifier et changer de copie', '检查并切换副本', 'Проверить и сменить копию'],
  'Es fehlt die Freigabe für diese Kopie. Lade den Teamstand neu.': ['This copy has no current approval. Reload the team version.', 'Cette copie ne dispose pas d’une autorisation valide. Rechargez la version de l’équipe.', '此副本没有有效授权。请重新加载团队版本。', 'У копии нет действующего разрешения. Обновите версию команды.'],
  'Lade den Teamstand neu, um die Übernahme zu prüfen.': ['Reload the team version to check the adoption.', 'Rechargez la version de l’équipe pour vérifier l’intégration.', '重新加载团队版本以检查采用结果。', 'Обновите версию команды, чтобы проверить результат.'],
  'Teamstand neu laden': ['Reload team version', 'Recharger la version de l’équipe', '重新加载团队版本', 'Обновить версию команды'],
  'Ansehen': ['View', 'Voir', '查看', 'Открыть'],
  'Ergebnis von {0}': ['Result from {0}', 'Résultat de {0}', '{0} 的结果', 'Результат: {0}'],
  '{0} ist fertig. Sieh dir das Ergebnis an und übernimm es.': ['{0} is done. Look at the result and adopt it.', '{0} a terminé. Regardez le résultat et intégrez-le.', '{0} 已完成。请查看结果并集成。', '{0}: работа готова. Посмотрите результат и перенесите его.'],
  '{0} ist fertig.': ['{0} is done.', '{0} a terminé.', '{0} 已完成。', '{0}: работа готова.'],
  'Dein Agent ist fertig. Sieh dir das Ergebnis an und übernimm es.': ['Your agent is done. Look at the result and adopt it.', 'Votre agent a terminé. Regardez le résultat et intégrez-le.', '你的智能体已完成。请查看结果并集成。', 'Ваш агент закончил. Посмотрите результат и перенесите его.'],
  'Das ändert sich in deinem Projekt': ['This changes in your project', 'Ce qui change dans votre projet', '你的项目将有这些更改', 'Что изменится в вашем проекте'],
  'Was {0} geändert hat': ['What {0} changed', 'Ce que {0} a modifié', '{0} 所做的更改', 'Что изменено: {0}'],
  'Das Ergebnis ändert nichts an deinem Projekt.': ['The result changes nothing in your project.', 'Le résultat ne change rien dans votre projet.', '此结果不会改变你的项目。', 'Результат ничего не меняет в вашем проекте.'],
  'Das Ergebnis wird geholt und geprüft …': ['Fetching and checking the result…', 'Récupération et vérification du résultat…', '正在获取并检查结果…', 'Получение и проверка результата…'],
  'Vorher läuft der Test „npm run {0}“. Er führt Code von {1} auf diesem Gerät aus.': ['The test “npm run {0}” runs first. It executes code from {1} on this device.', 'Le test « npm run {0} » s’exécute d’abord. Il exécute du code de {1} sur cet appareil.', '会先运行测试“npm run {0}”，它会在此设备上执行 {1} 的代码。', 'Сначала выполнится тест «npm run {0}». Он запускает на этом устройстве код от {1}.'],
  'Vorher läuft der Test „npm run {0}“.': ['The test “npm run {0}” runs first.', 'Le test « npm run {0} » s’exécute d’abord.', '会先运行测试“npm run {0}”。', 'Сначала выполнится тест «npm run {0}».'],
  'Dieses Ergebnis ändert den Test selbst. Er startet dann:': ['This result changes the test itself. It then starts:', 'Ce résultat modifie le test lui-même. Il lancera alors :', '此结果更改了测试本身。届时将启动：', 'Этот результат меняет сам тест. Тогда он запустит:'],
  'Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.': ['This project has no test. Nobody has checked whether everything still works afterwards.', 'Ce projet n’a pas de test. Personne n’a vérifié que tout fonctionne encore ensuite.', '此项目没有测试。没有人检查过之后是否一切正常。', 'В этом проекте нет теста. Никто не проверял, будет ли после этого всё работать.'],
  'Anderen Test nehmen': ['Use another test', 'Utiliser un autre test', '使用其他测试', 'Выбрать другой тест'],
  'Welches Skript aus der package.json soll laufen?': ['Which script from package.json should run?', 'Quel script du package.json faut-il lancer ?', '要运行 package.json 中的哪个脚本？', 'Какой скрипт из package.json запускать?'],
  'Dieses Ergebnis und dein Projekt ändern dieselben Stellen.': ['This result and your project change the same places.', 'Ce résultat et votre projet modifient les mêmes endroits.', '此结果和你的项目修改了相同的位置。', 'Этот результат и ваш проект меняют одни и те же места.'],
  'Dieses Ergebnis und {0} ändern dieselben Stellen.': ['This result and {0} change the same places.', 'Ce résultat et {0} modifient les mêmes endroits.', '此结果和 {0} 修改了相同的位置。', 'Этот результат и {0} меняют одни и те же места.'],
  'Am einfachsten: nicht übernehmen und die Karte vom neuen Stand aus noch einmal laufen lassen.': ['The easiest way: do not adopt it and run the card again from the new state.', 'Le plus simple : ne pas l’intégrer et relancer la carte à partir du nouvel état.', '最简单的办法：不集成，让卡片从新的状态重新运行。', 'Проще всего: не переносить и запустить карточку ещё раз с нового состояния.'],
  'Nicht übernehmen': ['Do not adopt', 'Ne pas intégrer', '不集成', 'Не переносить'],
  'Nicht übernommen. {0} sieht das an der Karte.': ['Not adopted. {0} sees that at the card.', 'Non intégré. {0} le voit sur la carte.', '未集成。{0} 会在卡片上看到。', 'Не перенесено. {0} увидит это в карточке.'],
  // {0} is a number of days with its word.
  'Du kannst es noch {0} übernehmen, dann löscht der Teamserver es.': ['You can still adopt it for {0}, then the team server deletes it.', 'Vous pouvez encore l’intégrer pendant {0}, puis le serveur d’équipe le supprimera.', '{0}内仍可集成，之后团队服务器会将其删除。', 'Его ещё можно перенести ({0}), затем сервер команды его удалит.'],
  'Doch übernehmen': ['Adopt after all', 'Intégrer quand même', '还是集成', 'Всё-таки перенести'],
  '{0} sieht das jetzt an der Karte.': ['{0} now sees that at the card.', '{0} le voit maintenant sur la carte.', '{0} 现在会在卡片上看到。', '{0} теперь видит это в карточке.'],
  '{0} erfährt es, sobald der Teamserver wieder erreichbar ist.': ['{0} hears about it once the team server is reachable again.', '{0} l’apprendra dès que le serveur d’équipe sera de nouveau joignable.', '团队服务器恢复连接后，{0} 就会知道。', '{0} узнает об этом, когда сервер команды снова будет доступен.'],
  'Neue Läufe starten noch vom alten Stand.': ['New runs still start from the old state.', 'Les nouvelles exécutions partent encore de l’ancien état.', '新的运行仍从旧状态开始。', 'Новые запуски пока начинаются со старого состояния.'],
  'Für alle freigeben': ['Share with everyone', 'Partager avec tous', '共享给所有人', 'Открыть для всех'],
  'Haben alle im Team diesen Stand schon, zum Beispiel über GitHub?': ['Does everyone on the team already have this state, for example through GitHub?', 'Toute l’équipe a-t-elle déjà cet état, par exemple via GitHub ?', '团队中的每个人都已有此状态了吗（例如通过 GitHub 获取）？', 'У всех в команде уже есть это состояние, например через GitHub?'],
  'Wer ihn nicht im eigenen Ordner hat, kann danach keinen Agenten mehr starten.': ['Anyone who does not have it in their own folder can no longer start an agent afterwards.', 'Une personne qui ne l’a pas dans son propre dossier ne pourra plus lancer d’agent ensuite.', '自己文件夹中没有此状态的人，之后将无法再启动智能体。', 'Кто не найдёт его в своей папке, больше не сможет запустить агента.'],
  'Ja, für alle freigeben': ['Yes, share with everyone', 'Oui, partager avec tous', '是，共享给所有人', 'Да, открыть для всех'],
  'Dieser Stand ist noch nicht hochgeladen.': ['This state is not uploaded yet.', 'Cet état n’est pas encore envoyé.', '此状态尚未上传。', 'Это состояние ещё не отправлено.'],
  'Lade ihn zuerst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop. Sonst kann dein Team danach keinen Agenten mehr starten.': ['Upload it first, for example with “Push origin” in GitHub Desktop. Otherwise your team can no longer start an agent afterwards.', 'Envoyez-le d’abord, par exemple avec « Push origin » dans GitHub Desktop. Sinon, votre équipe ne pourra plus lancer d’agent ensuite.', '请先上传，例如在 GitHub Desktop 中点击“Push origin”。否则你的团队之后将无法再启动智能体。', 'Сначала отправьте его, например кнопкой «Push origin» в GitHub Desktop. Иначе ваша команда больше не сможет запустить агента.'],
  'Hochgeladen, jetzt freigeben': ['Uploaded, share now', 'Envoyé, partager maintenant', '已上传，立即共享', 'Отправлено, открыть сейчас'],
  'Trotzdem freigeben': ['Share anyway', 'Partager quand même', '仍然共享', 'Всё равно открыть'],
  'Branchloom sieht den hochgeladenen Stand noch nicht. Hast du ihn aus diesem Projektordner hochgeladen?': ['Branchloom does not see the uploaded state yet. Did you upload it from this project folder?', 'Branchloom ne voit pas encore l’état envoyé. L’avez-vous envoyé depuis ce dossier de projet ?', 'Branchloom 还看不到已上传的状态。你是从此项目文件夹上传的吗？', 'Branchloom пока не видит отправленного состояния. Вы отправили его из этой папки проекта?'],
  'Die Karte steht jetzt unter „{0}“.': ['The card is now in “{0}”.', 'La carte est maintenant dans « {0} ».', '卡片现在位于“{0}”。', 'Карточка теперь в колонке «{0}».'],
  'Neue Läufe starten jetzt von diesem Stand.': ['New runs now start from this state.', 'Les nouvelles exécutions partent désormais de cet état.', '新的运行现在从此状态开始。', 'Новые запуски теперь начинаются с этого состояния.'],
  'Wähle zuerst den Ordner, in dem dein Projekt liegt.': ['First choose the folder that holds your project.', 'Choisissez d’abord le dossier de votre projet.', '请先选择项目所在的文件夹。', 'Сначала выберите папку с вашим проектом.'],
  'Projektordner wählen': ['Choose project folder', 'Choisir le dossier du projet', '选择项目文件夹', 'Выбрать папку проекта'],
  'Ergebnis von {0} wartet auf {1}': ['Result from {0} is waiting for {1}', 'Le résultat de {0} attend {1}', '{0} 的结果正在等待 {1}', 'Результат ({0}) ждёт: {1}'],
  'Ergebnis von {0} wartet auf dich': ['Result from {0} is waiting for you', 'Le résultat de {0} vous attend', '{0} 的结果正在等你处理', 'Результат ({0}) ждёт вас'],
  'Ergebnis von {0} übernommen': ['Result from {0} adopted', 'Résultat de {0} intégré', '{0} 的结果已集成', 'Результат перенесён: {0}'],
  'Ergebnis von {0} nicht übernommen': ['Result from {0} not adopted', 'Résultat de {0} non intégré', '{0} 的结果未集成', 'Результат не перенесён: {0}'],
  '{0} hat dein Ergebnis übernommen.': ['{0} adopted your result.', '{0} a intégré votre résultat.', '{0} 已集成你的结果。', '{0}: ваш результат перенесён.'],
  '{0} hat dein Ergebnis nicht übernommen.': ['{0} did not adopt your result.', '{0} n’a pas intégré votre résultat.', '{0} 没有集成你的结果。', '{0}: ваш результат не перенесён.'],
  'Übernommen': ['Adopted', 'Intégré', '已集成', 'Перенесено'],
  'Frag im Gespräch der Karte nach oder lass die Karte noch einmal laufen.': ['Ask in the card conversation or run the card again.', 'Demandez dans la conversation de la carte ou relancez la carte.', '在卡片对话中询问，或让卡片再运行一次。', 'Спросите в обсуждении карточки или запустите её ещё раз.'],
  'Fertige Ergebnisse': ['Finished results', 'Résultats terminés', '已完成的结果', 'Готовые результаты'],
  'Ein Mitglied': ['A member', 'Un membre', '一位成员', 'Участник'],
});
export const useTeamResultText = teamResultText.useText;

/** Recognized refusals, shared by inspection and the later choice of a local copy. */
export function correctionObstacle(reason: string) {
  if (reason === reviewBaseMessages.denied || reason === 'Only the owner of the project decides about results.' ||
      /^(Team action is not permitted|Team result sharing was revoked|Coordinator request failed \(HTTP 403\))/.test(reason))
    return { team: true, text: 'Dir fehlt die Freigabe für diese Korrektur. Prüfe deine Rechte unter „Team“.' } as const;
  if (teamAccessDenied(reason))
    return { team: true, text: 'Dein Teamzugang fehlt oder hat sich geändert. Prüfe dein Konto unter „Team“.' } as const;
  if ([reviewBaseMessages.changed, 'The result or the project changed since it was shown.',
    'Team agent base changed. Reload before saving.', 'Team coordination changed. Reload before retrying.'].includes(reason))
    return { team: false, text: 'Der Teamstand hat sich geändert. Öffne das aktuelle Ergebnis.' } as const;
  if (reason === 'The team server no longer has this result.')
    return { team: false, text: 'Dieses Ergebnis liegt nicht mehr auf dem Teamserver. Öffne das aktuelle Ergebnis.' } as const;
}

/** What the card says about the last result of a colleague, for whoever reads it. */
export function resultReport(language: LanguagePreference, decision: string | null, name: string | undefined, owner: { mine: boolean; name?: string }): string {
  const t = teamResultText.speak(language), from = name || t('Ein Mitglied');
  return decision === 'adopted' ? t('Ergebnis von {0} übernommen', from) : decision === 'declined' ? t('Ergebnis von {0} nicht übernommen', from)
    : owner.mine ? t('Ergebnis von {0} wartet auf dich', from) : t('Ergebnis von {0} wartet auf {1}', from, owner.name ?? 'Owner');
}
