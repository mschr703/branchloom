import type { CardTest, TestProblem } from '../../shared/card-test';
import { phraseBook } from '../phrase-book';
import { designCheckMessages } from './design-check-language';
import { designReviewMessages } from './design-review-language';

export const cardTestText = phraseBook({
  'Test': ['Test', 'Test', '测试', 'Тест'],
  'Test starten': ['Start the test', 'Démarrer le test', '启动测试', 'Запустить тест'],
  'Test erneut starten': ['Start the test again', 'Relancer le test', '重新启动测试', 'Запустить тест снова'],
  'Ursache suchen lassen': ['Have the cause found', 'Faire chercher la cause', '让审核员查找原因', 'Поручить поиск причины'],
  'Tests prüfen lassen': ['Have the tests reviewed', 'Faire vérifier les tests', '让审核员检查测试', 'Поручить проверку тестов'],
  'Test stoppen': ['Stop the test', 'Arrêter le test', '停止测试', 'Остановить тест'],
  'Wird gestoppt …': ['Stopping …', 'Arrêt en cours …', '正在停止……', 'Останавливается …'],
  '{0} läuft seit {1}': ['{0} has been running since {1}', '{0} est en cours depuis {1}', '{0} 自 {1} 起正在运行', '{0} выполняется с {1}'],
  '{0} führt aus: {1}': ['{0} runs: {1}', '{0} exécute : {1}', '{0} 执行：{1}', '{0} выполняет: {1}'],
  'Der Test startet von selbst, sobald ein Platz frei ist.': ['The test starts by itself as soon as a slot is free.', 'Le test démarre automatiquement dès qu’une place est libre.', '一有空闲位置，测试就会自动开始。', 'Тест начнётся сам, как только освободится место.'],
  'Bestanden': ['Passed', 'Réussi', '通过', 'Пройден'],
  'Fehlgeschlagen': ['Failed', 'Échoué', '失败', 'Не пройден'],
  'Ohne Ergebnis': ['No result', 'Sans résultat', '没有结果', 'Без результата'],
  'Nach zehn Minuten beendet.': ['Ended after ten minutes.', 'Arrêté au bout de dix minutes.', '十分钟后已终止。', 'Остановлен через десять минут.'],
  'Die Designprüfung startet deshalb nicht von selbst.': ['The design review therefore does not start by itself.', 'La vérification du design ne démarre donc pas automatiquement.', '因此设计检查不会自动开始。', 'Поэтому проверка дизайна сама не начнётся.'],
  'Seit diesem Test hat sich die Karte geändert.': ['The card has changed since this test.', 'La carte a changé depuis ce test.', '此次测试之后，卡片已发生更改。', 'После этого теста карточка изменилась.'],
  'von selbst gestartet': ['started by itself', 'démarré automatiquement', '自动启动', 'запущен автоматически'],
  'Ausgabe ansehen': ['Show the output', 'Voir la sortie', '查看输出', 'Показать вывод'],
  'Ausgabe des Tests': ['Test output', 'Sortie du test', '测试输出', 'Вывод теста'],
  'Diese Karte hat den Testbefehl geändert. Er läuft hier erst, wenn das Projekt denselben Befehl hat.': ['This card changed the test command. It only runs here once the project has the same command.', 'Cette carte a modifié la commande de test. Elle ne s’exécute ici que si le projet a la même commande.', '此卡片更改了测试命令。只有项目采用相同的命令后，才会在此处运行。', 'Эта карточка изменила команду теста. Здесь она запустится, только когда в проекте будет та же команда.'],
  'Der Test ließ sich nicht starten. Er braucht npm und eine Kopie der Karte aus Git.': ['The test could not be started. It needs npm and a copy of the card from Git.', 'Le test n’a pas pu démarrer. Il lui faut npm et une copie de la carte depuis Git.', '测试无法启动。它需要 npm 以及来自 Git 的卡片副本。', 'Тест не удалось запустить. Ему нужны npm и копия карточки из Git.'],
  'Der Test wurde gestoppt.': ['The test was stopped.', 'Le test a été arrêté.', '测试已停止。', 'Тест остановлен.'],
  'Branchloom wurde während des Tests beendet.': ['Branchloom was closed during the test.', 'Branchloom a été fermé pendant le test.', 'Branchloom 在测试期间被关闭。', 'Branchloom закрыли во время теста.'],
  'Auf der Karte wurde weitergearbeitet, bevor der Test fertig war.': ['Work on the card went on before the test had finished.', 'Le travail sur la carte a repris avant la fin du test.', '测试完成之前，卡片又有了新的工作。', 'Работа над карточкой продолжилась до окончания теста.'],
  'Test nach der Arbeit': ['Test after the work', 'Test après le travail', '工作完成后的测试', 'Тест после работы'],
  'Der Test läuft ohne KI-Modell in einer Kopie der Karte auf diesem Gerät. Was er dort schreibt, kommt nicht in die Karte.': ['The test runs without an AI model in a copy of the card on this device. What it writes there does not end up in the card.', 'Le test s’exécute sans modèle d’IA dans une copie de la carte sur cet appareil. Ce qu’il y écrit n’arrive pas dans la carte.', '测试在此设备上的卡片副本中运行，不使用 AI 模型。测试在其中写入的内容不会进入卡片。', 'Тест выполняется без ИИ-модели в копии карточки на этом устройстве. Записанное там в карточку не попадает.'],
  'Testprüfung': ['Test review', 'Vérification des tests', '测试检查', 'Проверка тестов'],
  'Bei Fehlschlag oder viel neuem Code ohne Test': ['After a failure or much new code without a test', 'Après un échec ou beaucoup de code sans test', '测试失败或大量新代码没有测试时', 'При провале или большом коде без теста'],
  'Nur bei Fehlschlag': ['Only after a failure', 'Seulement après un échec', '仅在测试失败时', 'Только при провале'],
  'Aus': ['Off', 'Désactivé', '关闭', 'Выключено'],
  'Wer die Tests prüft': ['Who reviews the tests', 'Qui vérifie les tests', '由谁检查测试', 'Кто проверяет тесты'],
  'Wie bei der Designprüfung: {0}': ['Same as the design review: {0}', 'Comme pour la vérification du design : {0}', '与设计检查相同：{0}', 'Как при проверке дизайна: {0}'],
  'Der Prüfer liest die Änderung und die Ausgabe des Tests und nennt die Ursache oder fehlende Tests. Er kann nichts ändern.': ['The reviewer reads the change and the test output and names the cause or missing tests. It cannot change anything.', 'Le vérificateur lit la modification et la sortie du test, puis indique la cause ou les tests manquants. Il ne peut rien modifier.', '审核员会阅读更改内容和测试输出，并指出原因或缺少的测试。它无法更改任何内容。', 'Проверяющий читает изменения и вывод теста и называет причину или недостающие тесты. Изменить он ничего не может.'],
  'Karten mit dem Prüfer „Funktion“ werden immer geprüft. Jede Prüfung zählt als laufender Agent.': ['Cards with the “Functionality” reviewer are always reviewed. Every review counts as a running agent.', 'Les cartes avec le vérificateur « Fonctionnement » sont toujours vérifiées. Chaque vérification compte comme un agent actif.', '带有“功能”审核员的卡片始终会被检查。每次检查都计为一个正在运行的智能体。', 'Карточки с проверяющим «Функции» проверяются всегда. Каждая проверка считается работающим агентом.'],
  'Testbefehl': ['Test command', 'Commande de test', '测试命令', 'Команда теста'],
  'Kein Test': ['No test', 'Aucun test', '不测试', 'Без теста'],
  'Dieselbe Wahl gilt für die Warteschlange und die Übernahme in Git.': ['The same choice applies to the queue and to the integration in Git.', 'Ce choix vaut aussi pour la file et l’intégration dans Git.', '此选择同样适用于队列和 Git 集成。', 'Этот же выбор действует для очереди и интеграции в Git.'],
  'Nach Änderungen am Code von selbst ausführen': ['Run by itself after code changes', 'Exécuter automatiquement après une modification du code', '代码更改后自动运行', 'Запускать автоматически после изменений кода'],
  'Der Testbefehl ist ein anderer als der freigegebene. Bis zu einer neuen Freigabe läuft kein Test von selbst.': ['The test command is not the one you approved. No test runs by itself until you approve it again.', 'La commande de test n’est pas celle que vous avez autorisée. Aucun test ne s’exécute automatiquement jusqu’à une nouvelle autorisation.', '测试命令与已批准的命令不同。重新批准之前，不会自动运行测试。', 'Команда теста отличается от разрешённой. Пока вы не разрешите её заново, тест сам не запустится.'],
  'Neu freigeben': ['Approve again', 'Autoriser à nouveau', '重新批准', 'Разрешить заново'],
  'Nicht mehr von selbst': ['No longer by itself', 'Plus automatiquement', '不再自动运行', 'Больше не запускать автоматически'],
  'Dafür braucht das Projekt einen Befehl in seiner package.json, zum Beispiel „test“.': ['The project needs a command in its package.json for this, for example “test”.', 'Le projet a besoin pour cela d’une commande dans son package.json, par exemple « test ».', '为此，项目需要在其 package.json 中有一个命令，例如“test”。', 'Для этого проекту нужна команда в package.json, например «test».'],
  'Diesen Befehl gibt es in der package.json nicht mehr.': ['This command is no longer in the package.json.', 'Cette commande n’existe plus dans le package.json.', 'package.json 中已没有此命令。', 'Этой команды больше нет в package.json.'],
}, { ...designCheckMessages, ...designReviewMessages });

export const useCardTestText = cardTestText.useText;

export const testStateText = { passed: 'Bestanden', failed: 'Fehlgeschlagen', none: 'Ohne Ergebnis' } as const satisfies Record<Exclude<CardTest['state'], 'running'>, string>;
export const testProblemText = {
  command: 'Diese Karte hat den Testbefehl geändert. Er läuft hier erst, wenn das Projekt denselben Befehl hat.',
  copy: 'Der Test ließ sich nicht starten. Er braucht npm und eine Kopie der Karte aus Git.',
  stopped: 'Der Test wurde gestoppt.',
  interrupted: 'Branchloom wurde während des Tests beendet.',
  changed: 'Auf der Karte wurde weitergearbeitet, bevor der Test fertig war.',
} as const satisfies Record<TestProblem, string>;
