import { phraseBook } from '../phrase-book';

export const projectCheckText = phraseBook({
  'Projekt prüfen': ['Check project', 'Vérifier le projet', '检查项目', 'Проверить проект'],
  'Projektziel': ['Project goal', 'Objectif du projet', '项目目标', 'Цель проекта'],
  'Was soll jemand mit dem fertigen Projekt tun können?': [
    'What should someone be able to do with the finished project?',
    'Que doit pouvoir faire une personne avec le projet terminé ?',
    '项目完成后，用户应该能做什么？',
    'Что сможет сделать пользователь в готовом проекте?',
  ],
  'Unabhängiges Prüfprofil': ['Independent reviewer', 'Profil de contrôle indépendant', '独立检查配置', 'Независимый проверяющий'],
  'Profil wählen': ['Choose a profile', 'Choisir un profil', '选择配置', 'Выбрать профиль'],
  'Testziel': ['Test target', 'Cible du test', '测试目标', 'Объект проверки'],
  'Abläufe vorschlagen': ['Suggest user flows', 'Proposer des parcours', '建议操作流程', 'Предложить сценарии'],
  'Prüfschritte': ['Test steps', 'Étapes du test', '检查步骤', 'Шаги проверки'],
  'Schritt hinzufügen': ['Add step', 'Ajouter une étape', '添加步骤', 'Добавить шаг'],
  'Schritt {0}': ['Step {0}', 'Étape {0}', '步骤 {0}', 'Шаг {0}'],
  'Schritt {0} entfernen': ['Remove step {0}', 'Retirer l’étape {0}', '移除步骤 {0}', 'Удалить шаг {0}'],
  'Erwartetes Ergebnis': ['Expected result', 'Résultat attendu', '预期结果', 'Ожидаемый результат'],
  'Prüfung starten': ['Start check', 'Lancer la vérification', '开始检查', 'Начать проверку'],
  'Prüfung stoppen': ['Stop check', 'Arrêter la vérification', '停止检查', 'Остановить проверку'],
  'Verlauf': ['History', 'Historique', '历史记录', 'История'],
  'Bestanden': ['Passed', 'Réussi', '通过', 'Пройдено'],
  'Fehlgeschlagen': ['Failed', 'Échec', '未通过', 'Не пройдено'],
  'Gestoppt': ['Stopped', 'Arrêté', '已停止', 'Остановлено'],
  'Prüfung läuft': ['Check in progress', 'Vérification en cours', '正在检查', 'Идёт проверка'],
  'Schließen': ['Close', 'Fermer', '关闭', 'Закрыть'],
  'Aktualisieren': ['Refresh', 'Actualiser', '刷新', 'Обновить'],
  'Ungespeicherte Änderungen verwerfen?': ['Discard unsaved changes?', 'Abandonner les modifications non enregistrées ?', '放弃未保存的更改？', 'Отменить несохранённые изменения?'],
  'Projektprüfung wird geladen …': ['Loading project check…', 'Chargement de la vérification…', '正在加载项目检查…', 'Загрузка проверки проекта…'],
  'Gerade kommt keine Antwort. Branchloom fragt weiter nach.': [
    'No answer right now. Branchloom keeps asking.', 'Aucune réponse pour l’instant. Branchloom continue de vérifier.',
    '暂时没有响应，Branchloom 会继续查询。', 'Сейчас ответа нет. Branchloom продолжает проверять.',
  ],
  'Dein Text ist noch da.': ['Your text is still here.', 'Votre texte est toujours là.', '你填写的内容还在。', 'Ваш текст сохранился.'],
  'Die Projektprüfung ist gerade nicht verfügbar. Prüfe deinen Projektzugriff und versuche es erneut.': [
    'Project checks are unavailable. Check your project access and try again.',
    'La vérification est indisponible. Vérifiez votre accès au projet et réessayez.',
    '项目检查暂时不可用。请检查项目访问权限后重试。',
    'Проверка проекта недоступна. Проверьте права доступа и попробуйте снова.',
  ],
  'Projektbelege': ['Project evidence', 'Éléments du projet', '项目证据', 'Материалы проекта'],
  'Ablauf erneut prüfen': ['Repeat this check', 'Revérifier ce parcours', '重新检查此流程', 'Повторить проверку'],
  'Schritte neu vorschlagen': ['Suggest new steps', 'Proposer d’autres étapes', '重新建议步骤', 'Предложить новые шаги'],
  'Die bisherigen Schritte durch einen neuen Vorschlag ersetzen?': [
    'Replace the current steps with a new suggestion?', 'Remplacer les étapes actuelles par une nouvelle proposition ?',
    '用新建议替换当前步骤？', 'Заменить текущие шаги новым предложением?',
  ],
  'Neues Testziel wählen und die bisherigen Schritte verwerfen?': [
    'Choose a different target and discard the current steps?', 'Changer de cible et abandonner les étapes actuelles ?',
    '要切换测试目标并放弃当前步骤吗？', 'Сменить объект проверки и удалить текущие шаги?',
  ],
  'Das Prüfprofil erhält Ziel, Kartentitel, freigegebene Ergebnisbelege, Schritte und Beobachtungen.': [
    'The reviewer receives the goal, card titles, approved evidence, steps and observations.',
    'Le profil reçoit l’objectif, les titres des cartes, les éléments autorisés, les étapes et les observations.',
    '检查配置会收到目标、卡片标题、获准提供的结果证据、步骤和观察记录。',
    'Проверяющий получит цель, названия карточек, разрешённые подтверждения результатов, шаги и наблюдения.',
  ],
  'Kein unabhängiges Profil verfügbar. Richte unter Einstellungen → Agenten ein weiteres Profil ein.': [
    'No independent reviewer is available. Set up another profile in Settings → Agents.',
    'Aucun profil indépendant disponible. Ajoutez un profil dans Réglages → Agents.',
    '没有可用的独立检查配置。请在“设置 → 智能体”中添加其他配置。',
    'Нет независимого проверяющего. Добавьте профиль в разделе «Настройки → Агенты».',
  ],
  'Studio-Testkopien suchen': ['Find Studio test copies', 'Chercher des copies de test dans Studio', '查找 Studio 测试副本', 'Найти тестовые копии Studio'],
  'Öffne in Roblox Studio eine lokale Testkopie mit dem Namen BranchloomQA-….rbxlx und suche erneut.': [
    'Open a local test copy named BranchloomQA-….rbxlx in Roblox Studio and search again.',
    'Ouvrez une copie locale de test nommée BranchloomQA-….rbxlx dans Roblox Studio et relancez la recherche.',
    '请在 Roblox Studio 打开名为 BranchloomQA-….rbxlx 的本地测试副本，然后重新查找。',
    'Откройте в Roblox Studio локальную тестовую копию с именем BranchloomQA-….rbxlx и повторите поиск.',
  ],
  'Ziel wählen': ['Choose a target', 'Choisir une cible', '选择目标', 'Выбрать объект'],
  'Das Profil bewertet die freigegebenen Belege. Es bedient die App oder das Spiel dabei nicht.': [
    'The reviewer checks the approved evidence without using the app or playing the game.',
    'Le profil évalue les éléments autorisés sans utiliser l’application ni lancer le jeu.',
    '仅评估获准提供的证据，不会操作应用或试玩游戏。',
    'Проверяющий изучит доступные материалы без запуска приложения или игры.',
  ],
  'Die Schritte laufen nur in der gewählten Studio-Testkopie.': [
    'Steps run only in the selected Studio test copy.', 'Les étapes sont exécutées uniquement dans la copie de test choisie dans Studio.',
    '步骤仅在选定的 Studio 测试副本中执行。', 'Шаги выполняются только в выбранной тестовой копии Studio.',
  ],
  'Aktion': ['Action', 'Action', '操作', 'Действие'],
  'Anklicken': ['Click', 'Cliquer', '点击', 'Нажать'],
  'Sichtbares Bedienelement': ['Visible control', 'Élément visible', '可见控件', 'Видимый элемент'],
  'Sichtbarer Text': ['Visible text', 'Texte visible', '可见文本', 'Видимый текст'],
  'Figur sitzt': ['Character seated', 'Personnage assis', '角色已就座', 'Персонаж сидит'],
  'Figur steht': ['Character standing', 'Personnage debout', '角色已站立', 'Персонаж стоит'],
  'Kamera': ['Camera', 'Caméra', '相机', 'Камера'],
  'Bewegung': ['Movement', 'Mouvement', '移动', 'Движение'],
  'Sichtbares Objekt': ['Visible object', 'Objet visible', '可见对象', 'Видимый объект'],
  'Genauer Name oder sichtbarer Text': ['Exact name or visible text', 'Nom exact ou texte visible', '确切名称或可见文本', 'Точное имя или видимый текст'],
  'Feldname oder Pfad (optional)': ['Field name or path (optional)', 'Nom ou chemin du champ (facultatif)', '字段名称或路径（可选）', 'Имя или путь поля (необязательно)'],
  'Erwarteter Text': ['Expected text', 'Texte attendu', '预期文本', 'Ожидаемый текст'],
  'Ein Ausschnitt genügt. Mit einem = am Anfang wie in „=10 Pkt.“ prüfst du den gesamten Text. Bei gleichen Feldnamen nutze einen eindeutigen Pfad wie HUD.Status.Points.': [
    'A substring is enough. A leading = as in “=10 Pkt.” checks the entire text. For fields with the same name, use a unique path such as HUD.Status.Points.',
    'Un extrait suffit. Pour une correspondance exacte, ajoutez = devant le texte, par exemple « =10 Pkt. ». Si plusieurs champs ont le même nom, utilisez un chemin unique comme HUD.Status.Points.',
    '可以只填部分文本。要完全匹配，请在开头加 =，例如“=10 Pkt.”。字段重名时，请使用唯一的路径，例如 HUD.Status.Points。',
    'Достаточно фрагмента. Для точного совпадения добавьте = в начале, например «=10 Pkt.». Для одноимённых полей укажите уникальный путь, например HUD.Status.Points.',
  ],
  'Sitzname (optional)': ['Seat name (optional)', 'Nom du siège (facultatif)', '座位名称（可选）', 'Имя сиденья (необязательно)'],
  'Kameratyp oder „changed“ nach einem Klick (optional)': ['Camera type or “changed” after a click (optional)', 'Type de caméra ou « changed » après un clic (facultatif)', '相机类型或点击后的“changed”（可选）', 'Тип камеры или «changed» после нажатия (необязательно)'],
  'Teil oder Modell (leer für die Figur)': ['Part or model (leave blank for character)', 'Pièce ou modèle (vide pour le personnage)', '部件或模型（留空表示角色）', 'Деталь или модель (пусто для персонажа)'],
  'Name des Teils oder Modells': ['Part or model name', 'Nom de la pièce ou du modèle', '部件或模型名称', 'Имя детали или модели'],
  'Schritt {0} nach oben': ['Move step {0} up', 'Monter l’étape {0}', '上移步骤 {0}', 'Переместить шаг {0} вверх'],
  'Schritt {0} nach unten': ['Move step {0} down', 'Descendre l’étape {0}', '下移步骤 {0}', 'Переместить шаг {0} вниз'],
  'Maximale Prüfrunden': ['Maximum rounds', 'Nombre maximal de tests', '最多检查轮数', 'Максимум проверок'],
  'Maximale Modellaufrufe': ['Maximum model calls', 'Nombre maximal d’appels au modèle', '最多模型调用次数', 'Максимум обращений к модели'],
  'Pro Vorschlag und Runde höchstens ein Modellaufruf. Ohne Beleg entfällt der Aufruf für die Runde.': [
    'At most one model call per proposal or round. A round with no evidence uses no model call.',
    'Un appel au modèle au maximum par proposition ou par tour. Aucun appel pour un tour sans preuve.',
    '每次生成建议和每轮检查最多调用一次模型。没有证据时，该轮不会调用模型。', 'Каждое предложение и каждая проверка используют не более одного обращения к модели. Без подтверждений обращения не будет.',
  ],
  'Als automatischer Beleg zählt nur ein exakt passender, bereits bestandener npm run-Befehl. Ergänze andere Ergebnisse selbst.': [
    'Only an exact match for a previously successful npm run command counts automatically. Enter other results yourself.',
    'Seule une commande npm run identique déjà réussie constitue une preuve automatique. Ajoutez vos autres résultats.',
    '仅与已成功执行的 npm run 命令完全匹配时才会自动确认。其他结果请自行补充。', 'Автоматически учитывается только ранее успешно выполненная команда npm run с точным совпадением. Остальные результаты укажите сами.',
  ],
  'Ergänze deine eigenen Beobachtungen zu den einzelnen Schritten.': [
    'Add your observations for each step.', 'Ajoutez vos observations à chaque étape.',
    '请为每一步添加自己的观察记录。', 'Добавьте свои наблюдения для каждого шага.',
  ],
  'Ein neues Ziel entfernt deine Beobachtungen. Fortfahren?': [
    'Discard your observations to change the goal?', 'Supprimer vos observations pour changer l’objectif ?',
    '要删除你的观察记录并更改目标吗？', 'Удалить наблюдения и изменить цель?',
  ],
  'Die übernommene Website ist nicht mehr sicher prüfbar. Wähle die aktuelle Fassung erneut.': [
    'This website version can no longer be verified. Select the current version again.',
    'Cette version du site ne peut plus être vérifiée. Sélectionnez à nouveau la version actuelle.',
    '无法继续可靠检查此网站版本。请重新选择当前版本。', 'Невозможно проверить принятую версию сайта. Заново выберите текущую версию.',
  ],
  'Die vorherige Seite konnte nicht bestätigt werden.': ['The previous page could not be verified.', 'La page précédente n’a pas pu être vérifiée.', '无法确认上一页。', 'Не удалось проверить предыдущую страницу.'],
  'Desktop': ['Desktop', 'Ordinateur', '桌面端', 'Компьютер'],
  'Mobil': ['Mobile', 'Mobile', '移动端', 'Телефон'],
  '{0} benötigt JavaScript für den Seiteninhalt.': ['{0} needs JavaScript to display the page.', '{0} · Le contenu de la page nécessite JavaScript.', '{0}需要 JavaScript 才能显示页面内容。', '{0} · Для показа страницы нужен JavaScript.'],
  '{0} konnte die Seite oder ihre Links nicht vollständig erfassen.': [
    '{0} could not capture the entire page or all links.', '{0} · La page ou ses liens n’ont pas pu être relevés en entier.',
    '{0}无法完整获取页面或其中的链接。', '{0} · Не удалось полностью проверить страницу или ссылки.',
  ],
  '{0} zeigt einen Link ohne zugehörige Zieldatei.': ['{0} shows a link to a missing file.', '{0} · Un lien pointe vers un fichier manquant.', '{0}显示的链接指向缺失的文件。', '{0} · Ссылка ведёт на отсутствующий файл.'],
  '{0} zeigt keinen statischen Link zur nächsten Seite.': ['{0} shows no static link to the next page.', '{0} · Aucun lien statique vers la page suivante.', '{0}没有显示指向下一页的静态链接。', '{0} · Нет статической ссылки на следующую страницу.'],
  '{0} konnte die sichtbare Linkfläche nicht bestätigen.': ['{0} could not confirm a visible link.', '{0} · La visibilité du lien n’a pas pu être confirmée.', '{0}无法确认链接是否可见。', '{0} · Не удалось подтвердить видимость ссылки.'],
  '{0} zeigt den statischen Link zur nächsten Seite.': ['{0} shows a static link to the next page.', '{0} · Lien statique vers la page suivante visible.', '{0}显示了指向下一页的静态链接。', '{0} · Видна статическая ссылка на следующую страницу.'],
  '{0} konnte die Seite statisch darstellen.': ['{0} displayed the static page.', '{0} · Page statique affichée.', '{0}已显示静态页面。', '{0} · Статическая страница отображается.'],
  'Vor Übernahme von {0} bestand {1} (Exit 0).': [
    '{1} passed before {0} was adopted (exit 0).', '{1} a réussi avant l’intégration de {0} (code 0).',
    '合并 {0} 前，{1} 已通过（退出码 0）。', 'Перед принятием {0} команда {1} завершилась успешно (код 0).',
  ],
  'Bitte einen gültigen Seitenweg ab index.html angeben.': ['Enter a valid path starting at index.html.', 'Indiquez un parcours valide à partir de index.html.', '请提供从 index.html 开始的有效路径。', 'Укажите допустимый путь, начиная с index.html.'],
  'Ungültige Eingabe für die Projektprüfung.': ['Check your input.', 'Vérifiez votre saisie.', '请检查输入信息。', 'Проверьте введённые данные.'],
  'Persönliche Beobachtungen müssen von dir kommen.': ['Only you can add your observations.', 'Vous seul pouvez ajouter vos observations.', '只有你可以添加自己的观察记录。', 'Только вы можете добавлять свои наблюдения.'],
  'Keine belegte Abweichung.': ['No confirmed issue.', 'Aucun écart confirmé.', '没有已确认的问题。', 'Подтверждённых отклонений нет.'],
  'Kein direkter Beleg.': ['No direct evidence.', 'Aucune preuve directe.', '没有直接证据。', 'Нет прямого подтверждения.'],
  'Das Prüfbudget ist verbraucht. Für eine neue Runde bitte erneut bestätigen.': ['Budget exhausted. Confirm another round to continue.', 'Budget épuisé. Confirmez un nouveau tour pour continuer.', '预算已用完。请确认后开始下一轮。', 'Бюджет исчерпан. Подтвердите новый раунд.'],
  'Die Prüfung hat sich geändert. Bitte nochmals öffnen.': ['The check changed. Reopen it.', 'La vérification a changé. Rouvrez-la.', '检查已更改。请重新打开。', 'Проверка изменилась. Откройте её заново.'],
  'Unvollständige Rückmeldung vom Testziel.': ['The target returned incomplete results.', 'Résultats incomplets de la cible.', '测试目标返回的结果不完整。', 'Получены неполные результаты проверки.'],
  'Nach Übernahmen automatisch erneut prüfen, solange Branchloom geöffnet ist': [
    'Repeat after changes are adopted while Branchloom is open',
    'Relancer après intégration des changements tant que Branchloom est ouvert',
    '在 Branchloom 打开期间，合并更改后自动重新检查',
    'Повторять проверку после принятия изменений, пока Branchloom открыт',
  ],
  'Bei einem bestätigten Fehler eine Karte zur Nacharbeit anlegen, ohne einen Agenten zu starten': [
    'Create a follow-up card for a confirmed problem without starting an agent',
    'En cas de problème avéré, créer une carte de suivi sans lancer d’agent',
    '确认存在问题时创建返工卡片，不启动智能体',
    'Создать карточку для исправления подтверждённой ошибки без запуска агента',
  ],
  'Nacharbeit als Karte anlegen': ['Create follow-up card', 'Créer une carte de suivi', '创建返工卡片', 'Создать карточку для исправления'],
  'Die Karte startet keinen Agenten.': ['The card will not start an agent.', 'La carte ne lancera aucun agent.', '此卡片不会启动智能体。', 'Карточка не запустит агента.'],
  'Nicht geprüft': ['Not tested', 'Non testé', '未检查', 'Не проверено'],
  'Schritte werden vorgeschlagen …': ['Preparing a suggestion…', 'Proposition en cours…', '正在生成步骤建议…', 'Подготовка шагов…'],
  'Prüfe die Schritte vor dem Start.': ['Review the steps before starting.', 'Vérifiez les étapes avant de lancer le test.', '开始前请检查步骤。', 'Проверьте шаги перед запуском.'],
  'Wartet auf eine neue Übernahme': ['Waiting for the next adoption', 'En attente de la prochaine intégration', '等待下次合并', 'Ожидание следующего принятия изменений'],
  'Prüfung unterbrochen': ['Check interrupted', 'Vérification interrompue', '检查已中断', 'Проверка прервана'],
  'Noch keine Prüfung': ['No checks yet', 'Aucune vérification', '尚未检查', 'Проверок пока нет'],
  'Prüfrunden und Automatik': ['Rounds and automation', 'Tests et automatisation', '检查轮数和自动化', 'Проверки и автоматизация'],
  'Prüfrunden': ['Check rounds', 'Tours de vérification', '检查轮数', 'Раунды проверки'],
  'Modellaufrufe': ['Model calls', 'Appels au modèle', '模型调用', 'Обращения к модели'],
  'Für einen Vorschlag und einen Test brauchst du mindestens zwei Modellaufrufe.': [
    'A proposal and a test require at least two model calls.',
    'Une proposition et un test nécessitent au moins deux appels au modèle.',
    '生成建议并进行测试至少需要两次模型调用。', 'Для предложения и проверки нужно не менее двух обращений к модели.',
  ],
  'Für diesen Auftrag ist keine weitere Prüfrunde freigegeben.': [
    'No further rounds are approved for this check.', 'Aucun autre tour n’est autorisé pour cette vérification.',
    '本次检查未获准进行更多轮次。', 'Для этой проверки не разрешены дополнительные раунды.',
  ],
  'Alle freigegebenen Modellaufrufe sind verbraucht.': [
    'All approved model calls have been used.', 'Tous les appels au modèle autorisés ont été utilisés.',
    '已用完所有获准的模型调用次数。', 'Все разрешённые обращения к модели использованы.',
  ],
  'Prüfrunden und Modellaufrufe sind ausgeschöpft.': [
    'Both the check round limit and the model call limit have been reached.',
    'Les limites de tours de vérification et d’appels au modèle sont atteintes.',
    '检查轮数和模型调用次数均已达到上限。', 'Достигнуты оба лимита — раундов проверки и обращений к модели.',
  ],
  'Neue Prüfung einrichten': ['Set up a new check', 'Préparer un nouveau test', '设置新检查', 'Настроить новую проверку'],
  'Den bisherigen Seitenweg für die ausgewählte Fassung übernehmen?': [
    'Use the same page sequence for the selected version?', 'Reprendre ce parcours pour la version choisie ?',
    '要在所选版本中使用之前的页面路径吗？', 'Сохранить прежний путь по страницам для выбранной версии?',
  ],
  'Wähle bei einem Schritt unter „Eigener Test“ ein Ergebnis und beschreibe deine Beobachtung.': [
    'Choose a result under “Your test” for a step and describe what you observed.',
    'Pour une étape, choisissez un résultat sous « Votre test » et décrivez votre observation.',
    '请在一个步骤的“自己测试”下选择结果，并描述实际情况。', 'В одном из шагов выберите результат в поле «Ваша проверка» и опишите наблюдение.',
  ],
  'Die Angabe gilt für diese Prüfung. Für eine neue Runde bestätige deine Beobachtungen erneut.': [
    'These observations apply only to this check. Confirm your observations again for a new round.',
    'Ces observations ne valent que pour ce test. Confirmez-les à nouveau pour un autre tour.',
    '这些观察记录仅适用于本次检查。下一轮请重新确认。', 'Наблюдения относятся только к этой проверке. Для следующей подтвердите их заново.',
  ],
  'Bitte Ziel und Budget der Projektprüfung prüfen.': ['Check the target and budget.', 'Vérifiez la cible et le budget.', '请检查目标和预算。', 'Проверьте цель и бюджет.'],
  'Testziele sind gerade nicht erreichbar.': ['Test targets are unavailable.', 'Les cibles sont indisponibles.', '测试目标暂时不可用。', 'Объекты проверки недоступны.'],
  'Manuelle Beobachtungen gelten nur für diese Prüfung.': ['Your observations apply only to this check.', 'Vos observations ne valent que pour ce test.', '你的观察记录仅适用于本次检查。', 'Ваши наблюдения относятся только к этой проверке.'],
  'Eine neue Website-Fassung bitte erneut auswählen.': ['Select the new site version to continue.', 'Choisissez la nouvelle version du site.', '请重新选择网站的新版本。', 'Выберите новую версию сайта.'],
  'Bitte die eigenen Beobachtungen erneut bestätigen.': ['Confirm your observations again.', 'Confirmez à nouveau vos observations.', '请重新确认你的观察记录。', 'Повторно подтвердите свои наблюдения.'],
  'Website und Studio-Testkopien suchen': ['Find site and Studio test copies', 'Rechercher le site et les copies de test Studio', '查找网站和 Studio 测试副本', 'Найти сайт и тестовые копии Studio'],
  'Statische Website · {0}': ['Static website · {0}', 'Site statique · {0}', '静态网站 · {0}', 'Статический сайт · {0}'],
  'Seitenweg (Desktop und Mobil)': ['Page sequence (desktop and mobile)', 'Parcours (ordinateur et mobile)', '页面路径（桌面和移动设备）', 'Путь по сайту (компьютер и телефон)'],
  'Lokale HTML-Seite': ['Local HTML page', 'Page HTML locale', '本地 HTML 页面', 'Локальная HTML-страница'],
  'Nur statische Links, kein JavaScript oder Formular.': [
    'Static links only. JavaScript and forms are not tested.', 'Seuls les liens statiques sont testés. Le JavaScript et les formulaires sont exclus.',
    '仅测试静态链接，不测试 JavaScript 或表单。', 'Проверяются только статические ссылки. JavaScript и формы не проверяются.',
  ],
  'Die Prüfung gilt für diese Fassung. Wähle eine neue Fassung nach der Übernahme erneut aus.': [
    'This check applies to this version. Select the new version after the next integration.',
    'La vérification porte sur cette version. Après intégration, sélectionnez à nouveau la version à tester.',
    '本次检查只适用于当前版本。合并后，请重新选择新版本。', 'Проверка относится к этой версии. После принятия изменений выберите новую версию.',
  ],
  'Für eine Website ist ein übernommener Stand mit index.html nötig.': [
    'A website needs an integrated version with index.html.', 'Un site doit avoir une version intégrée avec un fichier index.html.',
    '网站需要已合并且含有 index.html 的版本。', 'Для сайта нужна принятая версия с файлом index.html.',
  ],
  'Beginne mit index.html. Folge bis zu drei Links, zum Beispiel zu angebote/index.html.': [
    'Start at index.html. Follow up to three links, for example to offers/index.html.',
    'Commencez par index.html. Suivez jusqu’à trois liens, par exemple vers offres/index.html.',
    '从 index.html 开始，最多依次打开三个链接，例如 offers/index.html。', 'Начните с index.html и пройдите не более трёх ссылок, например на offers/index.html.',
  ],
  'Gib lokale HTML-Pfade ohne URL, / am Anfang, .., ? oder # ein. Zwei aufeinanderfolgende Seiten müssen verschieden sein.': [
    'Use local HTML paths without a URL, leading /, .., ? or #. Consecutive pages must differ.',
    'Utilisez des chemins HTML locaux sans URL, / initial, .., ? ou #. Deux pages consécutives doivent être différentes.',
    '请输入本地 HTML 路径，不含网址、开头的 /、..、? 或 #。相邻页面不能相同。', 'Нужны локальные пути HTML без URL, начального /, .., ? и #. Соседние страницы должны быть разными.',
  ],
  'Eigener Test (optional)': ['Your test (optional)', 'Votre test (facultatif)', '自己测试（可选）', 'Ваша проверка (по желанию)'],
  'Nicht selbst geprüft': ['Not tested by me', 'Je n’ai pas vérifié', '未亲自测试', 'Самостоятельно не проверено'],
  'Eigene Beobachtung': ['Your observation', 'Votre observation', '你的观察记录', 'Ваше наблюдение'],
  'Was war tatsächlich zu sehen?': ['What did you actually see?', 'Qu’avez-vous vu exactement ?', '你实际看到了什么？', 'Что вы увидели на самом деле?'],
  'Deine Beobachtungen gehen beim Start an das gewählte Prüfprofil. Sie gelten für eine Prüfung.': [
    'Starting sends your observations to the selected reviewer. They apply to one check only.',
    'Au démarrage, le profil choisi reçoit vos observations. Elles valent pour un seul test.',
    '开始时会将你的观察记录发送给所选检查配置，仅用于本次检查。', 'При запуске выбранный проверяющий получит ваши наблюдения только для этой проверки.',
  ],
  'Eigene Beobachtungen an „{0}“ senden und die Prüfung starten?': [
    'Send your observations to “{0}” and start the check?', 'Envoyer vos observations à « {0} » et lancer la vérification ?',
    '将你的观察记录发送给“{0}”并开始检查吗？', 'Отправить ваши наблюдения профилю «{0}» и начать проверку?',
  ],
  'Beim Ändern dieses Schritts wird deine Beobachtung entfernt. Fortfahren?': [
    'Discard your observation to edit this step?', 'Supprimer votre observation pour modifier cette étape ?',
    '要删除你的观察记录并编辑此步骤吗？', 'Удалить наблюдение и изменить шаг?',
  ],
  'Änderungen an der Reihenfolge entfernen deine Beobachtungen. Fortfahren?': [
    'Discard your observations to change the order?', 'Supprimer vos observations pour changer l’ordre des étapes ?',
    '要删除你的观察记录并更改步骤顺序吗？', 'Удалить наблюдения и изменить порядок шагов?',
  ],
  'Die Karte ist für das Team sichtbar. Sie enthält den Prüfbericht und die Schritte zum Nachstellen.': [
    'The team can see the card, including the report and the steps to reproduce the issue.',
    'L’équipe pourra consulter la carte avec le rapport et les étapes pour reproduire le problème.',
    '团队成员可以看到这张卡片，其中包含检查报告和复现问题的步骤。', 'Команда увидит карточку с отчётом и шагами для воспроизведения ошибки.',
  ],
  'Prüfbericht und Schritte zum Nachstellen als Karte mit dem Team teilen?': [
    'Share the report and reproduction steps with the team in a card?',
    'Partager le rapport et les étapes pour reproduire le problème avec l’équipe dans une carte ?',
    '将检查报告和复现步骤作为卡片与团队共享吗？', 'Поделиться отчётом и шагами для воспроизведения ошибки с командой в виде карточки?',
  ],
  'Stopp angefordert. Bitte prüfen, ob die Testkopie in Studio wieder im Bearbeitungsmodus ist.': [
    'Stop requested. Check that the test copy is back in edit mode in Studio.',
    'Arrêt demandé. Vérifiez que la copie de test est de nouveau en mode édition dans Studio.',
    '已请求停止。请确认 Studio 中的测试副本已返回编辑模式。', 'Остановка запрошена. Убедитесь, что тестовая копия в Studio вернулась в режим редактирования.',
  ],
  'Ergänze die markierten Schritte.': ['Complete the highlighted steps.', 'Complétez les étapes signalées.', '请补全标记的步骤。', 'Заполните отмеченные шаги.'],
  'Übernahmen ändern die Testkopie nicht. Speichere den neuen Stand in Studio und bestätige ihn vor jeder Wiederholung.': [
    'Applying changes does not update the test copy. Save the new version in Studio and confirm it before each repeat.',
    'La copie de test ne se met pas à jour à chaque intégration. Enregistrez la nouvelle version dans Studio et confirmez-la avant chaque nouvel essai.',
    '合并更改不会更新测试副本。请在 Studio 中保存新版本，并在每次复测前确认。', 'После принятия изменений тестовая копия остаётся прежней. Сохраните новую версию в Studio и подтвердите её перед каждой повторной проверкой.',
  ],
  'Ist der aktuelle Stand in „{0}“ gespeichert? Dieselben Schritte jetzt erneut prüfen?': [
    'Is the current version saved in “{0}”? Run the same steps again now?',
    'La version actuelle est-elle enregistrée dans « {0} » ? Vérifier à nouveau les mêmes étapes ?',
    '已将最新版本保存到“{0}”吗？现在用相同步骤复测吗？', 'Актуальная версия сохранена в «{0}»? Повторить те же шаги сейчас?',
  ],
  'Gespeicherten Stand in „{0}“ prüfen?': ['Check the version saved in “{0}”?', 'Vérifier la version enregistrée dans « {0} » ?', '检查“{0}”中保存的版本吗？', 'Проверить версию, сохранённую в «{0}»?'],
  'Die bisherigen Schritte für „{0}“ übernehmen?': ['Keep the previous steps for “{0}”?', 'Conserver les étapes précédentes pour « {0} » ?', '对“{0}”沿用之前的步骤吗？', 'Использовать прежние шаги для «{0}»?'],
  'Früherer Projektstand': ['Earlier project version', 'Version antérieure du projet', '以前的项目版本', 'Предыдущая версия проекта'],
  'Bewertung durch das Prüfprofil fehlt': ['No assessment from the reviewer', 'Évaluation du profil de vérification manquante', '尚无检查配置的评估结果', 'Нет оценки от проверяющего'],
  'Prüfe den aktuellen Stand, bevor du Nacharbeit anlegst.': [
    'Check the current version before creating a follow-up card.', 'Vérifiez la version actuelle avant de créer une carte de suivi.',
    '请先检查当前版本，再创建返工卡片。', 'Проверьте текущую версию перед созданием карточки на доработку.',
  ],
  'Neuer Projektstand. Die Messung gilt für den vorherigen Stand.': [
    'The project has changed. This measurement is for the previous version.', 'Le projet a changé. Cette mesure concerne la version précédente.',
    '项目已更新。此测量结果对应上一个版本。', 'Проект изменился. Замер относится к предыдущей версии.',
  ],
  'Messung gespeichert. Auswertung noch offen.': ['Measurement saved. Assessment pending.', 'Mesure enregistrée. Évaluation en attente.', '已保存测量结果，尚未评估。', 'Замер сохранён. Оценка ещё не готова.'],
  'Bitte die aktualisierte Studio-Testkopie vor dem nächsten Lauf bestätigen.': [
    'Confirm the updated Studio test copy before the next run.', 'Confirmez la copie de test mise à jour dans Studio avant le prochain essai.',
    '请在下次运行前确认更新后的 Studio 测试副本。', 'Подтвердите обновлённую тестовую копию Studio перед следующим запуском.',
  ],
  'Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.': [
    'Codex usage has reached the reserve. Check Settings → Agent runs.', 'La réserve Codex est entamée. Consultez Réglages → Exécutions des agents.',
    'Codex 剩余额度已低于预留值。请查看设置 → 智能体运行。', 'Остаток квоты Codex ниже резерва. Проверьте Настройки → Запуски агентов.',
  ],
  'Codex-Reserve wird aktualisiert. Gleich erneut versuchen.': [
    'Updating the Codex reserve. Try again shortly.', 'Mise à jour de la réserve Codex. Réessayez dans un instant.',
    '正在更新 Codex 预留额度，请稍后重试。', 'Резерв Codex обновляется. Повторите попытку чуть позже.',
  ],
  'Codex-Reserve ohne aktuellen Messwert. Prüfe Einstellungen → Agentenläufe.': [
    'No current reading for the Codex reserve. Check Settings → Agent runs.', 'Aucune mesure récente de la réserve Codex. Consultez Réglages → Exécutions des agents.',
    '暂无 Codex 预留额度的最新数据。请查看设置 → 智能体运行。', 'Нет свежих данных о резерве Codex. Проверьте Настройки → Запуски агентов.',
  ],
  'Erwartet {0} · sichtbar {1}': ['Expected {0} · visible {1}', 'Attendu {0} · affiché {1}', '预期 {0} · 显示 {1}', 'Ожидалось {0} · видно {1}'],
  'Der vollständige sichtbare Text stimmte am angegebenen Ziel exakt überein.': [
    'The entire visible text at the selected target matched exactly.', 'Le texte visible à l’emplacement indiqué correspondait exactement au texte attendu.',
    '指定目标的全部可见文字完全匹配。', 'Весь видимый текст указанного элемента совпал в точности.',
  ],
  'Bitte warten …': ['Please wait…', 'Veuillez patienter…', '请稍候…', 'Подождите…'],
  'Schließen beendet die Prüfung nicht.': ['Closing this window will not stop the check.', 'Fermer cette fenêtre n’arrête pas la vérification.', '关闭窗口不会停止检查。', 'Закрытие окна не остановит проверку.'],
  'Schritte und Budget bleiben gleich.': ['Steps and limits stay the same.', 'Les étapes et les limites restent inchangées.', '步骤和预算保持不变。', 'Шаги и лимиты останутся прежними.'],
  'Ziel oder Profil nicht mehr verfügbar. Wähle eine neue Kombination.': [
    'Target or profile unavailable. Choose a new combination.', 'Cible ou profil indisponible. Modifiez la sélection.',
    '目标或配置已不可用。请选择其他组合。', 'Объект или профиль больше недоступен. Измените выбор.',
  ],
  'Neue Prüfung abbrechen': ['Cancel setup', 'Annuler la préparation', '取消设置', 'Отменить настройку'],
  'Nacharbeit': ['Follow-up', 'Suivi', '返工', 'Доработка'],
  'Nach dem letzten Klick fehlt ein sichtbares Ergebnis zum Prüfen.': [
    'Add a visible result to check after the last click.', 'Ajoutez un résultat visible à vérifier après le dernier clic.',
    '最后一次点击后还需要添加可见结果检查。', 'После последнего нажатия добавьте проверку видимого результата.',
  ],
  'Prüfe eine Kameraveränderung erst nach einem Klick.': [
    'Check for a camera change after a click.', 'Vérifiez le changement de caméra après un clic.',
    '请先点击，再检查相机是否发生变化。', 'Проверяйте изменение камеры после нажатия.',
  ],
  'Damit beginnt ein neuer Prüfauftrag. Den bisherigen Verlauf ersetzen?': [
    'This starts a new check. Replace the previous history?', 'Une nouvelle vérification va commencer. Remplacer l’historique précédent ?',
    '将开始新的检查。要替换之前的记录吗？', 'Начнётся новая проверка. Заменить предыдущую историю?',
  ],
  'Prüfung und automatische Wiederholung gestoppt.': [
    'Check and automatic repeats stopped.', 'Vérification et répétitions automatiques arrêtées.',
    '检查及自动重复已停止。', 'Проверка и автоповтор остановлены.',
  ],
  'Automatik pausiert. Bitte Rechte und Projektstand erneut prüfen.': [
    'Automation paused. Check your permissions and project version again.', 'Automatisation en pause. Vérifiez vos droits et la version du projet.',
    '自动检查已暂停。请重新检查权限和项目版本。', 'Автоповтор приостановлен. Проверьте права и версию проекта.',
  ],
  'Prüfung unterbrochen. Zum Fortsetzen bitte erneut bestätigen.': [
    'Check interrupted. Confirm again to resume.', 'Vérification interrompue. Confirmez à nouveau pour continuer.',
    '检查已中断。请再次确认以继续。', 'Проверка прервана. Подтвердите её повторно, чтобы продолжить.',
  ],
  'Projekt oder Berechtigung geändert. Bitte den aktuellen Stand erneut prüfen.': [
    'Project or permissions changed. Check the current version.', 'Le projet ou les droits ont changé. Vérifiez la version actuelle.',
    '项目或权限已更改。请重新检查当前版本。', 'Проект или права изменены. Проверьте текущую версию.',
  ],
  'Das Prüfprofil hat sich geändert. Bitte erneut auswählen.': [
    'The reviewer profile changed. Choose again.', 'Le profil de contrôle a changé. Sélectionnez-le à nouveau.',
    '检查配置已更改，请重新选择。', 'Профиль проверяющего изменился. Выберите его снова.',
  ],
  'Nacharbeit nicht bestätigt. Bitte das Board vor einem erneuten Versuch prüfen.': [
    'Follow-up unconfirmed. Check the board before trying again.', 'Création de la carte non confirmée. Vérifiez le tableau avant de réessayer.',
    '尚未确认创建返工卡片。请先检查面板再重试。', 'Создание карточки не подтверждено. Перед повтором проверьте доску.',
  ],
  'Prüfung unterbrochen. Der Teamserver hat zu lange nicht geantwortet.': [
    'Check interrupted. The team server took too long to answer.', 'Vérification interrompue. Le serveur d’équipe a mis trop de temps à répondre.',
    '检查已中断。团队服务器响应时间过长。', 'Проверка прервана. Сервер команды слишком долго не отвечал.',
  ],
  'Git hat zu lange gebraucht. Versuch es gleich noch einmal.': [
    'Git took too long. Try again in a moment.', 'Git a mis trop de temps. Réessayez dans un instant.',
    'Git 用时过长。请稍后重试。', 'Git не ответил вовремя. Повторите попытку чуть позже.',
  ],
  'Prüfung unterbrochen. Bitte Profil, Berechtigung und Testziel prüfen.': [
    'Check interrupted. Verify the profile, permissions and target.', 'Vérification interrompue. Vérifiez le profil, les droits et la cible.',
    '检查已中断。请检查配置、权限和测试目标。', 'Проверка прервана. Проверьте профиль, права и объект проверки.',
  ],
  'Es gibt noch keine übernommenen Ergebnisbelege.': [
    'There is no evidence from adopted results yet.', 'Aucun élément des résultats intégrés n’est encore disponible.',
    '尚无已合并结果的证据。', 'Подтверждений принятых результатов пока нет.',
  ],
  'Kein Beleg.': ['No evidence.', 'Aucune preuve.', '没有证据。', 'Нет подтверждения.'],
  'Kein passender direkter Beleg.': ['No matching direct evidence.', 'Aucune preuve directe correspondante.', '没有匹配的直接证据。', 'Нет подходящего прямого подтверждения.'],
  'Bitte 1 bis 48 konkrete Prüfschritte angeben.': ['Specify 1 to 48 steps.', 'Indiquez de 1 à 48 étapes.', '请提供 1 至 48 个检查步骤。', 'Укажите от 1 до 48 шагов проверки.'],
  'Prüfschritt und Ziel passen nicht zusammen.': ['Step and target do not match.', 'L’étape ne correspond pas à la cible.', '检查步骤与目标不匹配。', 'Шаг не соответствует объекту проверки.'],
  'Sensible Angaben in der Projektprüfung. Bitte Ziel und Belege prüfen.': ['Sensitive information found. Check the goal and evidence.', 'Informations sensibles détectées. Vérifiez l’objectif et les éléments fournis.', '检查中包含敏感信息。请检查目标和证据。', 'Обнаружены конфиденциальные данные. Проверьте цель и материалы.'],
  'Der Prüfer lieferte keinen lesbaren Bericht.': ['The report could not be read.', 'Le rapport est illisible.', '无法读取检查报告。', 'Отчёт не удалось прочитать.'],
  'Der Prüfer hat Schritte ausgelassen.': ['The reviewer skipped steps.', 'Certaines étapes ont été omises.', '检查时跳过了步骤。', 'Проверяющий пропустил шаги.'],
  'Unvollständige Rückmeldung aus der Testkopie.': ['The test copy returned incomplete results.', 'Les résultats de la copie de test sont incomplets.', '测试副本返回的结果不完整。', 'Тестовая копия вернула неполные данные.'],
  'Klick an die eindeutige sichtbare Schaltfläche gesendet.': [
    'Click sent to the matching visible button.', 'Clic envoyé au bouton visible identifié.',
    '已点击唯一匹配的可见按钮。', 'Нажатие отправлено единственной видимой кнопке.',
  ],
  'Keine sichtbare, bedienbare Schaltfläche mit dieser Beschriftung oder diesem Namen gefunden.': [
    'No visible, enabled button matched this label or name.', 'Aucun bouton visible et actif ne porte ce texte ou ce nom.',
    '未找到与此标签或名称匹配的可见可用按钮。', 'Нет видимой активной кнопки с таким текстом или именем.',
  ],
  'Das Element war im Spiel sichtbar.': ['The element was visible in the game.', 'L’élément était visible dans le jeu.', '该元素在游戏中可见。', 'Элемент был виден в игре.'],
  'Das erwartete Element war im Spiel nicht sichtbar.': ['The expected element was not visible in the game.', 'L’élément attendu n’était pas visible dans le jeu.', '预期的元素在游戏中不可见。', 'Нужный элемент не был виден в игре.'],
  'Die sichtbare Anzeige enthielt den gesuchten Text.': ['The expected text appeared on screen.', 'L’écran affichait le texte attendu.', '屏幕上显示了预期的文字。', 'На экране появился нужный текст.'],
  'Der gesuchte Text war in der Anzeige nicht sichtbar.': ['The expected text was not visible on screen.', 'Le texte attendu n’était pas visible à l’écran.', '屏幕上未显示预期的文字。', 'На экране не было нужного текста.'],
  'Die Figur saß auf dem geprüften Sitz.': ['The character sat on the specified seat.', 'Le personnage était assis sur le siège indiqué.', '角色坐在指定座位上。', 'Персонаж сидел на указанном месте.'],
  'Die Figur saß nicht wie erwartet.': ['The character was not seated as expected.', 'Le personnage n’était pas assis comme prévu.', '角色未按预期坐下。', 'Персонаж не сидел как ожидалось.'],
  'Die Figur stand auf dem Boden.': ['The character stood on the ground.', 'Le personnage se tenait debout au sol.', '角色站在地面上。', 'Персонаж стоял на земле.'],
  'Die Figur stand nicht auf dem Boden.': ['The character was not standing on the ground.', 'Le personnage ne se tenait pas debout au sol.', '角色没有站在地面上。', 'Персонаж не стоял на земле.'],
  'Die Spielkamera war verfügbar.': ['The game camera was available.', 'La caméra du jeu était disponible.', '游戏摄像机可用。', 'Игровая камера была доступна.'],
  'Die Kamera entsprach nicht der erwarteten Ansicht.': ['The camera view did not match the expected view.', 'La vue de la caméra ne correspondait pas à celle attendue.', '摄像机视角与预期不符。', 'Вид с камеры отличался от ожидаемого.'],
  'Die Spielkamera hat sich seit dem Klick messbar geändert.': ['The camera view changed after the click.', 'La vue de la caméra a changé après le clic.', '点击后摄像机视角发生了变化。', 'Вид с камеры изменился после нажатия.'],
  'Bewegung gemessen.': ['Movement detected.', 'Mouvement détecté.', '已检测到移动。', 'Обнаружено движение.'],
  'Keine Ortsänderung um mindestens 0,1 Studs gemessen.': ['No movement of at least 0.1 studs detected.', 'Aucun déplacement d’au moins 0,1 stud détecté.', '未检测到至少 0.1 stud 的移动。', 'Не обнаружено перемещения на 0,1 студ или больше.'],
  'Bewegung um {0} Studs gemessen.': ['Measured a movement of {0} studs.', 'Déplacement mesuré de {0} studs.', '测得移动距离为 {0} studs。', 'Измерено перемещение на {0} студ.'],
  'Erwartet waren {0} Pkt. Sichtbar waren {1} Pkt.': ['Expected {0} points. The screen showed {1}.', 'Score attendu de {0} points. L’écran indiquait {1}.', '预期为 {0} 分，屏幕显示 {1} 分。', 'Ожидалось {0} очков. На экране было {1}.'],
  'Ein Teil lag mit freier Sichtlinie im Kamerabild.': [
    'An unobstructed part appeared in the camera view.', 'Une pièce était visible sans obstacle dans le champ de la caméra.',
    '摄像机视野中有一个未被遮挡的部件。', 'В поле зрения камеры была деталь, которую ничто не заслоняло.',
  ],
  'Kein passender Teil mit freier Sichtlinie im Kamerabild gefunden.': [
    'No unobstructed matching part appeared in the camera view.', 'Aucune pièce correspondante n’était visible sans obstacle dans le champ de la caméra.',
    '摄像机视野中没有找到未被遮挡的匹配部件。', 'В поле зрения камеры не нашлось подходящей детали, которую ничто не заслоняло.',
  ],
  'Das Studio-Fenster, die Testkopie oder der Spielmodus hat sich geändert. Wähle die lokale Testkopie erneut.': [
    'The Studio window, test copy or play mode changed. Select the local test copy again.',
    'La fenêtre de Studio, la copie de test ou le mode de jeu a changé. Sélectionnez à nouveau la copie locale.',
    'Studio 窗口、测试副本或游戏模式已更改。请重新选择本地测试副本。', 'Изменилось окно Studio, тестовая копия или режим игры. Заново выберите локальную копию.',
  ],
  'Die Spielprobe konnte nicht sicher geprüft werden. Prüfe die Verbindung zu Roblox Studio.': [
    'The playtest could not be verified. Check the connection to Roblox Studio.',
    'Le test en jeu n’a pas pu être vérifié. Vérifiez la connexion à Roblox Studio.',
    '无法确认游戏测试结果。请检查与 Roblox Studio 的连接。', 'Не удалось подтвердить результат игры. Проверьте подключение к Roblox Studio.',
  ],
  'Die Spielprobe wurde angehalten.': ['Playtest stopped.', 'Test en jeu arrêté.', '游戏测试已停止。', 'Игровой тест остановлен.'],
  'Das Ziel wurde gefunden. Im sichtbaren Bildausschnitt ließ es sich nicht bestätigen. Die Suche blieb unvollständig.': [
    'The target was found. It could not be confirmed within the visible area. The search was incomplete.',
    'La cible a été trouvée. Sa présence dans la zone visible n’a pas pu être confirmée. La recherche est restée incomplète.',
    '已找到目标，但无法确认它是否在可见画面内。搜索未完成。',
    'Цель найдена. Подтвердить её присутствие в видимой области не удалось. Поиск не завершён.',
  ],
  'Das Ziel wurde gefunden. Alle geprüften Sichtlinien waren verdeckt. Die Suche blieb unvollständig.': [
    'The target was found. All tested lines of sight were blocked. The search was incomplete.',
    'La cible a été trouvée. Toutes les lignes de visée vérifiées étaient obstruées. La recherche est restée incomplète.',
    '已找到目标，但检查过的所有视线均被遮挡。搜索未完成。',
    'Цель найдена. Все проверенные линии обзора были перекрыты. Поиск не завершён.',
  ],
  'Die Suche endete vorzeitig. Ob das Ziel in der Szene fehlt, ist offen.': [
    'The search ended early. It is unclear whether the target is missing from the scene.',
    'La recherche s’est arrêtée prématurément. On ignore si la cible est absente de la scène.',
    '搜索提前结束。尚无法确定场景中是否缺少目标。',
    'Поиск завершился досрочно. Неизвестно, отсутствует ли цель в сцене.',
  ],
  'Die Sichtprüfung erreichte ihre Grenze von 64 Strahlen. Die Sichtbarkeit bleibt offen.': [
    'The visibility check reached its limit of 64 rays. Visibility remains undetermined.',
    'La vérification de la visibilité a atteint sa limite de 64 rayons. La visibilité reste indéterminée.',
    '可见性检查已达到 64 条射线的上限。尚无法确定目标是否可见。',
    'Достигнут предел проверки видимости в 64 луча. Видимость цели не установлена.',
  ],
  'Mehrere durchsichtige Flächen verhindern eine eindeutige Sichtprüfung.': [
    'Several transparent surfaces prevent a conclusive visibility check.',
    'Plusieurs surfaces transparentes empêchent de déterminer la visibilité avec certitude.',
    '多层透明表面导致无法准确判断目标是否可见。',
    'Из-за нескольких прозрачных поверхностей невозможно однозначно определить видимость цели.',
  ],
  'Die Bewegung ließ sich in der begrenzten Suche nicht bestätigen.': [
    'The limited search could not confirm any movement.',
    'La recherche limitée n’a pas permis de confirmer le mouvement.',
    '在有限的搜索范围内，无法确认目标是否发生了移动。',
    'В ходе ограниченного поиска подтвердить движение не удалось.',
  ],
  'In der geladenen Szene wurde kein Teil oder Modell mit diesem Namen gefunden.': [
    'No part or model with this name was found in the loaded scene.',
    'Aucune pièce ni aucun modèle portant ce nom n’a été trouvé dans la scène chargée.',
    '在已加载的场景中，未找到使用此名称的部件或模型。',
    'В загруженной сцене не найдено ни детали, ни модели с таким именем.',
  ],
  'Die Spielanzeige ist für diese Prüfung zu groß.': [
    'The game interface is too large for this check.',
    'L’interface du jeu est trop volumineuse pour cette vérification.',
    '游戏界面过大，无法执行此项检查。',
    'Игровой интерфейс слишком велик для этой проверки.',
  ],
  'Die Szene oder die Anzeige ist für diese begrenzte Spielprobe zu groß.': [
    'The scene or interface is too large for this playtest.', 'La scène ou l’interface est trop grande pour ce test en jeu.',
    '场景或界面超出了此次游戏测试的范围。', 'Сцена или интерфейс слишком велики для этого игрового теста.',
  ],
  'Die Schaltfläche ist nicht eindeutig erreichbar. Prüfe ihren Namen und die sichtbaren Schaltflächen.': [
    'The button could not be identified unambiguously. Check its name and the visible buttons.',
    'Le bouton est ambigu. Vérifiez son nom et les boutons visibles.',
    '无法唯一确定要点击的按钮。请检查名称和可见按钮。', 'Кнопку нельзя однозначно определить. Проверьте её имя и видимые кнопки.',
  ],
  'Studio hat den Klick nicht bestätigt.': ['Studio did not confirm the click.', 'Studio n’a pas confirmé le clic.', 'Studio 未确认点击。', 'Studio не подтвердила нажатие.'],
  'Figur oder Kamera war noch nicht bereit.': ['The character or camera was not ready.', 'Le personnage ou la caméra n’était pas encore prêt.', '角色或摄像机尚未准备就绪。', 'Персонаж или камера ещё не были готовы.'],
  'Prüfe die ausgewählte lokale Testkopie und die Prüfschritte.': ['Check the selected local copy and test steps.', 'Vérifiez la copie locale choisie et les étapes.', '请检查所选的本地测试副本和步骤。', 'Проверьте выбранную локальную копию и шаги проверки.'],
  'Die Testkopie ist bereits belegt oder konnte nicht reserviert werden.': ['The test copy is in use or could not be reserved.', 'La copie de test est occupée ou sa réservation a échoué.', '测试副本已被占用或无法预留。', 'Тестовая копия занята или её не удалось зарезервировать.'],
  'Studio hat den Spielstart nicht bestätigt. Prüfe den Spielmodus in Studio.': [
    'Studio did not confirm the game started. Check the play mode in Studio.',
    'Studio n’a pas confirmé le démarrage du jeu. Vérifiez le mode de jeu dans Studio.',
    'Studio 未确认游戏已启动。请检查 Studio 中的游戏模式。', 'Studio не подтвердила запуск игры. Проверьте режим игры в Studio.',
  ],
  'Zeit für die Spielprobe abgelaufen.': ['Playtest timed out.', 'Délai du test en jeu dépassé.', '游戏测试超时。', 'Время игрового теста истекло.'],
  'Der Stopp ist unbestätigt. Prüfe die Testkopie in Studio.': [
    'Stop unconfirmed. Check the test copy in Studio.', 'Arrêt non confirmé. Vérifiez la copie de test dans Studio.',
    '尚未确认已停止。请在 Studio 中检查测试副本。', 'Остановка не подтверждена. Проверьте тестовую копию в Studio.',
  ],
  'Nach dem vorherigen Schritt angehalten.': ['Stopped after the previous step.', 'Arrêt après l’étape précédente.', '已在上一步之后停止。', 'Проверка остановлена после предыдущего шага.'],
});
export type CheckText = ReturnType<typeof projectCheckText.speak>;

// Preserve code, user notes and reviewer prose verbatim. Only translate measured output.
export function measuredDetail(t: CheckText, text: string): string {
  const match = /^Vor Übernahme von ([a-f0-9]{12}) bestand (npm run [a-zA-Z0-9:_-]+) \(Exit 0\)\.$/.exec(text);
  if (match) return t('Vor Übernahme von {0} bestand {1} (Exit 0).', match[1]!, match[2]!);
  const screens = text.split(' Mobil ');
  if (screens.length === 2 && screens[0]?.startsWith('Desktop ')) {
    const translate = (prefix: 'Desktop' | 'Mobil', detail: string) => {
      const key = '{0} ' + detail;
      return Object.hasOwn(projectCheckText.book, key) ? t(key as keyof typeof projectCheckText.book, t(prefix)) : prefix + ' ' + detail;
    };
    return translate('Desktop', screens[0].slice(8)) + ' ' + translate('Mobil', screens[1]!);
  }
  const suffix = (['Der Stopp ist unbestätigt. Prüfe die Testkopie in Studio.', 'Die Spielprobe wurde angehalten.'] as const)
    .find(ending => text.endsWith(' ' + ending));
  const measured = suffix ? text.slice(0, -suffix.length - 1) : text;
  const distance = /^Bewegung um (\d+\.\d) Studs gemessen\.$/.exec(measured);
  const score = /^Erwartet waren (\d+) Pkt\. Sichtbar waren (\d+) Pkt\.$/.exec(measured);
  const count = /^Erwartet waren (\d{1,6}) ([A-Za-z.]{1,16}) Sichtbar waren (\d{1,6}) \2$/.exec(measured);
  const value = distance ? t('Bewegung um {0} Studs gemessen.', Number(distance[1]).toLocaleString(t.language, { minimumFractionDigits: 1 })) :
    score ? t('Erwartet waren {0} Pkt. Sichtbar waren {1} Pkt.', score[1]!, score[2]!) :
    count ? t('Erwartet {0} · sichtbar {1}', count[1] + ' ' + count[2], count[3] + ' ' + count[2]) :
    Object.hasOwn(projectCheckText.book, measured) ? t(measured as keyof typeof projectCheckText.book) : measured;
  return suffix ? value + ' ' + t(suffix) : value;
}
