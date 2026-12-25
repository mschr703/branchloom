import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

/** The way of a result into the project folder of the owner. {0} is the name of the colleague unless it says otherwise. */
export const teamResultText = phraseBook({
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

/** What the card says about the last result of a colleague, for whoever reads it. */
export function resultReport(language: LanguagePreference, decision: string | null, name: string | undefined, owner: { mine: boolean; name?: string }): string {
  const t = teamResultText.speak(language), from = name || t('Ein Mitglied');
  return decision === 'adopted' ? t('Ergebnis von {0} übernommen', from) : decision === 'declined' ? t('Ergebnis von {0} nicht übernommen', from)
    : owner.mine ? t('Ergebnis von {0} wartet auf dich', from) : t('Ergebnis von {0} wartet auf {1}', from, owner.name ?? 'Owner');
}
