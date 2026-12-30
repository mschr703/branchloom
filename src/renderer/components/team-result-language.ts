import { teamAccessDenied } from '../../shared/team-access';
import { reviewBaseMessages } from '../../shared/team-review-base';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import { ownResultText } from './own-result-language';

export const missingTeamAccess = 'Dein Teamzugang fehlt oder hat sich geändert. Prüfe dein Konto oben rechts. Melde dich bei Bedarf erneut an und öffne das Projekt wieder.';

/** The way of a result into the project folder of the owner. {0} is the name of the colleague unless it says otherwise. */
export const teamResultText = phraseBook({
  'Korrektur auf Teamstand {0}': ['Correction to team version {0}', 'Correction de la version d’équipe {0}', '团队版本 {0} 的修正', 'Исправление версии команды {0}'],
  'Dein Ordner hat einen anderen Stand und bleibt unverändert.': [
    'Your folder is on a different version and will stay unchanged.',
    'Votre dossier contient une autre version et restera intact.',
    '你的文件夹使用的是其他版本，内容将保持不变。',
    'В вашей папке другая версия. Папка останется без изменений.',
  ],
  'Wähle unter „Team → Mitglieder“ erst „{0}“, dann „{1}“. Prüfe die Korrektur in der Kopie erneut.': [
    'Under Team → Members, select “{0}”, then “{1}”. Review the correction again in that copy.',
    'Dans Équipe → Membres, choisissez « {0} », puis « {1} ». Vérifiez à nouveau la correction dans cette copie.',
    '在“团队 → 成员”中，先选择“{0}”，再选择“{1}”。请在该副本中重新检查修正。',
    'В разделе «Команда → Участники» выберите «{0}», затем «{1}». Ещё раз проверьте исправление в этой копии.',
  ],
  'Wähle unter „Team → Mitglieder“ eine getrennte Kopie oder einen Ordner mit dem bestätigten Teamstand. Öffne die Korrektur danach erneut.': [
    'Under Team → Members, choose a separate copy or a folder with the confirmed team version. Then reopen the correction.',
    'Dans Équipe → Membres, choisissez une copie distincte ou un dossier contenant la version d’équipe confirmée. Rouvrez ensuite la correction.',
    '在“团队 → 成员”中选择单独的副本或包含已确认团队版本的文件夹，然后重新打开修正。',
    'В разделе «Команда → Участники» выберите отдельную копию или папку с подтверждённой версией команды. Затем снова откройте исправление.',
  ],
  'Dieses Ergebnis ist nicht mehr verfügbar.': ['This result is no longer available.', 'Ce résultat n’est plus disponible.', '此结果已不可用。', 'Этот результат больше недоступен.'],
  'Aktuelle Karte anzeigen': ['Show current card', 'Afficher la carte actuelle', '查看当前卡片', 'Показать текущую карточку'],
  'Nach dem Agentenlauf geändert': ['Updated after the agent run', 'Modifié après le passage de l’agent', '代理运行后有更新', 'Изменено после работы агента'],
  'Dateiliste seit Laufende · {0} hinzugefügt, {1} weggelassen. Prüfe den Vergleich vor der Freigabe.': [
    'File list since the run · {0} added, {1} removed. Review the current changes before approval.',
    'Fichiers depuis la fin du travail · {0} en plus, {1} en moins. Vérifiez les changements avant de les approuver.',
    '与运行报告相比，新增 {0} 个文件，移除 {1} 个。批准前请核对当前更改。',
    'По сравнению с отчётом добавлено файлов — {0}, исключено — {1}. Проверьте текущие изменения перед одобрением.',
  ],
  'Weitere Ergebnisse auf diesem Stand ({0})': ['Other results on this version ({0})', 'Autres résultats sur cette version ({0})', '基于此版本的其他成果（{0}）', 'Другие результаты на этой версии ({0})'],
  'Weitere Arbeiten auf diesem Stand ({0}) · davon noch aktiv ({1})': [
    'Other work on this version ({0}) · still running ({1})',
    'Autres travaux sur cette version ({0}) · dont encore en cours ({1})',
    '此版本上的其他工作（{0}）· 其中仍在运行（{1}）',
    'Другие задачи на этой версии ({0}) · из них ещё выполняются ({1})',
  ],
  'Laufende Arbeiten und ihre Dateien bleiben auf dem bisherigen Stand. Das Team muss die Änderungen auf den neuen Stand übertragen. Frühere Pakete werden nicht automatisch übernommen.': [
    'Active runs and their files stay on the earlier version. Teammates need to bring their changes to the new version. Branchloom does not carry over earlier packages automatically.',
    'Les travaux en cours et leurs fichiers restent sur la version précédente. L’équipe doit reporter les modifications sur la nouvelle version. Les envois précédents ne sont pas repris automatiquement.',
    '正在运行的任务及其文件会保留在原版本上。团队成员需要将改动应用到新版本。之前提交的包不会自动合并。',
    'Текущие задачи и их файлы останутся на прежней версии. Команде нужно перенести изменения на новую версию. Предыдущие пакеты не переносятся автоматически.',
  ],
  'Frühere Beiträge in denselben Dateien ({0})': ['Earlier contributions to the same files ({0})', 'Contributions antérieures aux mêmes fichiers ({0})', '涉及相同文件的早期成果（{0}）', 'Предыдущие изменения тех же файлов ({0})'],
  'Weitere Dateien ({0})': ['More files ({0})', 'Autres fichiers ({0})', '更多文件（{0}）', 'Другие файлы ({0})'],
  'Prüfe, ob die neue Fassung die bisherige Arbeit erhält.': ['Check that the new version preserves the earlier work.', 'Vérifiez que la nouvelle version préserve le travail précédent.', '请检查新版本是否保留了之前的工作。', 'Убедитесь, что новая версия сохраняет предыдущую работу.'],
  'Frühere Fassung ersetzen': ['Replace earlier version', 'Remplacer la version précédente', '替换先前版本', 'Заменить предыдущую версию'],
  'Diese Fassung gilt auch für Folgekarten von „{0}“.': ['This version also applies to cards that depend on “{0}”.', 'Cette version vaut aussi pour les cartes qui dépendent de « {0} ».', '此版本也适用于依赖“{0}”的卡片。', 'Эта версия также применяется к карточкам, зависящим от «{0}».'],
  'Diese Fassung gilt auch für die Folgekarten aller betroffenen Beiträge.': ['This version also applies to cards that depend on any of these contributions.', 'Cette version vaut aussi pour les cartes qui dépendent de ces contributions.', '此版本也适用于依赖上述任一成果的卡片。', 'Эта версия также применяется к карточкам, зависящим от любого из этих изменений.'],
  'Mindestens eine Datei fehlt am bisherigen Ort oder lässt sich nicht prüfen. Diese Fassung zählt für Folgekarten nicht als Nachweis der früheren Beiträge.': [
    'At least one file is missing from its original location or cannot be verified. Cards that depend on the earlier work cannot use this version as proof of it.',
    'Au moins un fichier manque à son emplacement d’origine ou ne peut pas être vérifié. Les cartes qui dépendent des contributions précédentes ne pourront pas utiliser cette version pour les valider.',
    '至少有一个文件已不在原位置或无法验证。依赖早期成果的卡片不能用此版本确认这些成果。',
    'Хотя бы один файл отсутствует по прежнему пути или его нельзя проверить. Для зависимых карточек эта версия не подтверждает прежние изменения.',
  ],
  'Ich plane die Voraussetzungen der Folgekarten unter „Wartet auf“ neu.': [
    'I’ll revise the prerequisites under “Waits for” on the dependent cards.',
    'Je modifierai les prérequis des cartes suivantes sous « Attend ».',
    '我会在后续卡片的“等待”中检查哪些前置条件需要重新安排。',
    'Я пересмотрю условия для зависимых карточек в разделе «Ждёт».',
  ],
  'Nach der Freigabe bleiben diese Ergebnisse auf dem bisherigen Stand. Branchloom führt sie nicht automatisch zusammen. Ein neuer Agentenlauf kann nötig sein.': ['After approval, these results stay on the previous version. Branchloom won’t merge them automatically. Another agent run may be needed.', 'Après validation, ces résultats restent liés à la version précédente. Branchloom ne les fusionnera pas automatiquement. Il faudra peut-être relancer un agent.', '批准后，这些成果仍会保留在之前的版本中。Branchloom 不会自动合并这些成果。你可能需要重新运行智能体。', 'После одобрения эти результаты останутся на прежней версии. Branchloom не объединит их автоматически. Возможно, потребуется повторный запуск агента.'],
  'Abgleich nötig': ['Comparison needed', 'Comparaison nécessaire', '需要核对', 'Нужна сверка'],
  'Ergebnis von {0} auf älterem Stand': ['Result from {0} based on an earlier version', 'Résultat de {0} basé sur une version antérieure', '{0} 的成果基于旧版本', 'Результат от {0} основан на предыдущей версии'],
  'Dein Ergebnis basiert auf einem älteren Teamstand.': ['Your result is based on an earlier team version.', 'Votre résultat repose sur une version antérieure de l’équipe.', '你的成果基于旧的团队版本。', 'Ваш результат основан на прошлой версии команды.'],
  'Diese Fassung lässt sich hier nicht übernehmen. Klärt im Kartengespräch, wer die Änderungen auf dem aktuellen Teamstand neu einreicht.': ['You can’t accept this version here. Use the card conversation to agree who will resubmit the changes based on the current team version.', 'Cette version ne peut pas être intégrée ici. Décidez dans la conversation de la carte qui soumettra à nouveau les modifications à partir de la version actuelle de l’équipe.', '这里无法采纳此版本。请在卡片对话中商量由谁基于当前团队版本重新提交更改。', 'Эту версию нельзя принять здесь. В обсуждении карточки договоритесь, кто заново отправит изменения на основе текущей версии команды.'],
  'Du kannst dieses Paket nicht erneut senden. Klärt im Kartengespräch, ob ein neuer Lauf nötig ist. Mit Startfreigabe siehst du den aktuellen Stand unter „Team → Mitglieder“.': ['You can’t resend this package. Use the card conversation to decide if another run is needed. If you can start agents, check the current version under Team → Members.', 'Vous ne pouvez pas renvoyer ce paquet. Discutez dans la carte de la nécessité de relancer un agent. Si vous pouvez lancer des agents, consultez la version actuelle dans Équipe → Membres.', '此包无法重新发送。请在卡片对话中商量是否需要重新运行智能体。如有启动权限，可在“团队 → 成员”中查看当前版本。', 'Этот пакет нельзя отправить повторно. Обсудите в карточке, нужен ли новый запуск. Если у вас есть право запускать агентов, текущая версия указана в разделе «Команда → Участники».'],
  'Älteres Ergebnis von {0} ablehnen?': ['Decline the earlier result from {0}?', 'Refuser le résultat antérieur de {0} ?', '要拒绝 {0} 提交的旧版成果吗？', 'Отклонить предыдущий результат от {0}?'],
  'Der Teamstand und deine lokalen Dateien bleiben unverändert.': ['The team version and your local files stay unchanged.', 'La version de l’équipe et vos fichiers locaux restent inchangés.', '团队版本和你的本地文件不会改变。', 'Версия команды и ваши локальные файлы останутся без изменений.'],
  'Ablehnung bestätigen': ['Confirm decline', 'Confirmer le refus', '确认拒绝', 'Подтвердить отказ'],
  'Die Ablehnung ist nicht bestätigt. Öffne das Ergebnis erneut, um die Entscheidung zu prüfen.': ['The decline is unconfirmed. Reopen the result to check the decision.', 'Le refus n’est pas confirmé. Rouvrez le résultat pour vérifier la décision.', '拒绝操作尚未确认。请重新打开此成果，查看决定。', 'Отказ не подтверждён. Снова откройте результат, чтобы проверить решение.'],
  'Öffne das Ergebnis erneut, sobald das Team erreichbar ist.': ['Reopen the result when your team is connected again.', 'Rouvrez le résultat dès que la connexion à l’équipe est rétablie.', '团队重新连接后，请再次打开此成果。', 'Снова откройте результат, когда подключение к команде восстановится.'],
  'Team öffnen': ['Open team', 'Ouvrir l’équipe', '打开团队', 'Открыть команду'],
  [missingTeamAccess]: ['Your team connection is missing or has changed. Check your account at the top right. Sign in again if needed, then reopen the project.', 'Votre accès à l’équipe manque ou a changé. Vérifiez votre compte en haut à droite. Reconnectez-vous si nécessaire, puis rouvrez le projet.', '团队访问凭据缺失或已更改。请检查右上角的账号。如有需要，请重新登录并再次打开项目。', 'Нет доступа к команде или он изменился. Проверьте аккаунт вверху справа. При необходимости войдите снова и откройте проект.'],
  'Deine Auswahl gilt nicht mehr. Prüfe den aktuellen Stand vor dem Wechsel.': ['Your previous choice is no longer valid. Check the current version before switching.', 'Votre choix n’est plus valide. Vérifiez la version actuelle avant de changer de copie.', '之前的选择已失效。切换前请检查当前版本。', 'Предыдущий выбор устарел. Перед переключением проверьте текущую версию.'],
  'Dir fehlt die Freigabe für diese Korrektur. Prüfe deine Rechte unter „Team“.': ['You do not have permission for this correction. Check your access under Team.', 'Vous n’avez pas les droits nécessaires pour cette correction. Vérifiez vos accès dans Équipe.', '你没有操作此修正的权限。请在“团队”中检查访问权限。', 'У вас нет прав на это исправление. Проверьте права в разделе «Команда».'],
  'Dieses Ergebnis liegt nicht mehr auf dem Teamserver. Öffne das aktuelle Ergebnis.': ['The team server no longer has this result. Open the latest result.', 'Ce résultat n’est plus disponible sur le serveur de l’équipe. Ouvrez le dernier résultat.', '团队服务器上已无此结果。请打开最新结果。', 'На сервере команды больше нет этого результата. Откройте свежий результат.'],
  'Prüfe die Korrektur erneut, bevor du sie freigibst.': ['Review the correction again before publishing it.', 'Vérifiez à nouveau la correction avant de la publier.', '请重新检查修正后再发布。', 'Повторно проверьте исправление перед публикацией.'],
  'Ein Agent startet oder der Projektstand wechselt gerade. Warte kurz und bestätige dann erneut.': [
    'An agent is starting or the project is switching versions. Wait a moment, then confirm again.',
    'Un agent démarre ou le projet change de version. Patientez un instant, puis confirmez à nouveau.',
    '智能体正在启动，或项目正在切换版本。请稍等片刻，再次确认。',
    'Сейчас запускается агент или проект меняет версию. Немного подождите и подтвердите ещё раз.',
  ],
  'Die Freigabe ist noch nicht bestätigt.': ['Publication has not been confirmed yet.', 'La publication n’est pas encore confirmée.', '发布尚未确认。', 'Публикация пока не подтверждена.'],
  'Lade den Teamstand neu, um diese Kopie zu prüfen.': ['Reload the team version to check this copy.', 'Rechargez la version de l’équipe pour vérifier cette copie.', '请重新加载团队版本以检查此副本。', 'Обновите версию команды, чтобы проверить эту копию.'],
  'Hier fehlt der Projektordner. Wähle unter „Team“ die Kopie mit der Korrektur.': ['The project folder is missing here. Choose the copy with the correction under Team.', 'Le dossier du projet est introuvable. Dans Équipe, choisissez la copie contenant la correction.', '此处缺少项目文件夹。请在“团队”中选择包含修正的副本。', 'Папка проекта не найдена. Выберите копию с исправлением в разделе «Команда».'],
  'Dein Ordner hat einen anderen Stand. Wähle unter „Team“ die passende Kopie. Deine Dateien bleiben erhalten.': ['Your folder has a different version. Choose the matching copy under Team. Your files will stay intact.', 'Votre dossier contient une autre version. Choisissez la bonne copie dans Équipe. Vos fichiers seront préservés.', '你的文件夹中是其他版本。请在“团队”中选择相符的副本。你的文件将保留。', 'В вашей папке другая версия. Выберите нужную копию в разделе «Команда». Ваши файлы сохранятся.'],
  'Korrektur für dein Team prüfen': ['Review the correction for your team', 'Vérifier la correction pour l’équipe', '为团队检查修正', 'Проверить исправление для команды'],
  'Test auswählen': ['Choose test', 'Choisir ce test', '选择测试', 'Выбрать тест'],
  'Korrektur prüfen': ['Review correction', 'Vérifier la correction', '检查修正', 'Проверить исправление'],
  'Eigene Änderungen': ['My changes', 'Mes modifications', '我的更改', 'Мои изменения'],
  'Änderungen prüfen und freigeben': ['Review and approve changes', 'Vérifier et approuver les modifications', '检查并批准更改', 'Проверить и одобрить изменения'],
  'Noch nicht freigegeben.': ['Not yet approved.', 'Pas encore approuvé.', '尚未批准。', 'Ещё не одобрено.'],
  'Änderungen nicht übernommen.': ['Changes not adopted.', 'Modifications non intégrées.', '更改未采用。', 'Изменения не приняты.'],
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
export const reviewOnTeamCopy = 'Choose a separate copy of the current team version.';

export function correctionObstacle(reason: string) {
  if (reason === reviewOnTeamCopy || reason === 'The selected folder does not contain the required team version.')
    return { team: true, text: 'Wähle unter „Team → Mitglieder“ eine getrennte Kopie oder einen Ordner mit dem bestätigten Teamstand. Öffne die Korrektur danach erneut.' } as const;
  if (reason === reviewBaseMessages.denied || reason === 'Only the owner of the project decides about results.' ||
      /^(Team action is not permitted|Team result sharing was revoked|Coordinator request failed \(HTTP 403\))/.test(reason))
    return { team: true, text: 'Dir fehlt die Freigabe für diese Korrektur. Prüfe deine Rechte unter „Team“.' } as const;
  if (teamAccessDenied(reason))
    return { team: true, text: missingTeamAccess } as const;
  if ([reviewBaseMessages.changed, 'The result or the project changed since it was shown.',
    'Team agent base changed. Reload before saving.', 'Team coordination changed. Reload before retrying.'].includes(reason))
    return { team: false, text: 'Der Teamstand hat sich geändert. Öffne das aktuelle Ergebnis.' } as const;
  if (reason === 'The team server no longer has this result.')
    return { team: false, text: 'Dieses Ergebnis liegt nicht mehr auf dem Teamserver. Öffne das aktuelle Ergebnis.' } as const;
}

/** What the card says about the last result of a colleague, for whoever reads it. */
export function resultReport(language: LanguagePreference, decision: string | null, name: string | undefined, owner: { mine: boolean; name?: string }, outdated = false): string {
  const t = teamResultText.speak(language), from = name || t('Ein Mitglied');
  if (outdated && decision === null) return t('Ergebnis von {0} auf älterem Stand', from);
  return decision === 'adopted' ? t('Ergebnis von {0} übernommen', from) : decision === 'declined' ? t('Ergebnis von {0} nicht übernommen', from)
    : owner.mine ? t('Ergebnis von {0} wartet auf dich', from) : t('Ergebnis von {0} wartet auf {1}', from, owner.name?.trim() || ownResultText.text(language, 'Owner'));
}
