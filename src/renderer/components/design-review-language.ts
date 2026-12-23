import type { ReviewProblem, ReviewVerdict } from '../../shared/design-review';
import { phraseBook, type Phrases } from '../phrase-book';
import { designCheckMessages } from './design-check-language';

/** Refusals of the main process, by their German wording. */
export const designReviewMessages = {
  'Wähle in den Projekteinstellungen, wer das Design prüft.': ['Choose in the project settings who reviews the design.', 'Choisissez dans les réglages du projet qui vérifie le design.', '请在项目设置中选择由谁检查设计。', 'Выберите в настройках проекта, кто проверяет дизайн.'],
  'Dieser Agent lässt sich nicht auf reines Lesen begrenzen.': ['This agent cannot be limited to reading.', 'Cet agent ne peut pas être limité à la lecture.', '无法将该智能体限制为只读。', 'Этого агента нельзя ограничить чтением.'],
  'Modell oder Denkstufe passt nicht zu diesem Prüfer.': ['The model or reasoning level does not fit this reviewer.', 'Le modèle ou le niveau de réflexion ne convient pas à ce vérificateur.', '模型或思考强度不适用于该审核员。', 'Модель или уровень рассуждений не подходит этому проверяющему.'],
  'Auf dieser Karte hat noch kein Agent gearbeitet.': ['No agent has worked on this card yet.', 'Aucun agent n’a encore travaillé sur cette carte.', '还没有智能体处理过此卡片。', 'Над этой карточкой агент ещё не работал.'],
  'Auf dieser Karte arbeitet gerade ein Agent.': ['An agent is working on this card right now.', 'Un agent travaille en ce moment sur cette carte.', '智能体正在处理此卡片。', 'Над этой карточкой сейчас работает агент.'],
  'Für eine Designprüfung fehlt etwas Sichtbares: keine Designdatei geändert, kein Bild vorhanden.': ['There is nothing visible to review: no design file changed and there is no picture.', 'Il n’y a rien de visible à vérifier : aucun fichier de design modifié et aucune image.', '没有可检查的可见内容：未更改设计文件，也没有图片。', 'Проверять нечего: файлы дизайна не менялись, изображения нет.'],
  'Die Punkte dieser Prüfung lassen sich nicht mehr übergeben. Prüfe die Karte neu.': ['The points of this review can no longer be handed over. Review the card again.', 'Les points de cette vérification ne peuvent plus être transmis. Vérifiez à nouveau la carte.', '此次检查的要点已无法移交。请重新检查该卡片。', 'Замечания этой проверки уже нельзя передать. Проверьте карточку заново.'],
  'Archivierte Karte zuerst wiederherstellen.': ['Restore the archived card first.', 'Restaurez d’abord la carte archivée.', '请先恢复已归档的卡片。', 'Сначала восстановите архивную карточку.'],
  'Branchloom wird gerade beendet.': ['Branchloom is closing.', 'Branchloom est en cours de fermeture.', 'Branchloom 正在关闭。', 'Branchloom завершает работу.'],
} as const satisfies Phrases;

export const designReviewText = phraseBook({
  'Prüfergebnis': ['Review result', 'Résultat de la vérification', '检查结果', 'Результат проверки'],
  'Jetzt prüfen': ['Review now', 'Vérifier maintenant', '立即检查', 'Проверить сейчас'],
  'Erneut prüfen': ['Review again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'],
  'Nachbessern lassen': ['Have it corrected', 'Faire corriger', '让智能体修改', 'Отдать на доработку'],
  'Die Prüfung startet von selbst, sobald ein Platz frei ist.': ['The review starts by itself as soon as a slot is free.', 'La vérification démarre automatiquement dès qu’une place est libre.', '一有空闲位置，检查就会自动开始。', 'Проверка начнётся сама, как только освободится место.'],
  'Das Nachbessern startet von selbst, sobald ein Platz frei ist.': ['The corrections start by themselves as soon as a slot is free.', 'Les corrections démarrent automatiquement dès qu’une place est libre.', '一有空闲位置，修改就会自动开始。', 'Доработка начнётся сама, как только освободится место.'],
  'Für heute ist die Zahl der Prüfungen erreicht, die von selbst starten.': ['The number of reviews that start by themselves is used up for today.', 'Le nombre de vérifications automatiques est atteint pour aujourd’hui.', '今天自动启动的检查次数已用完。', 'На сегодня число проверок, которые запускаются сами, исчерпано.'],
  'Der Agent arbeitet gerade an diesen Punkten.': ['The agent is working on these points right now.', 'L’agent travaille en ce moment sur ces points.', '智能体正在处理这些要点。', 'Агент сейчас работает над этими замечаниями.'],
  'Das Nachbessern ist gescheitert.': ['The corrections failed.', 'Les corrections ont échoué.', '修改失败。', 'Доработка не удалась.'],
  'Der Agent hat danach nachgebessert.': ['The agent made corrections afterwards.', 'L’agent a ensuite fait des corrections.', '智能体随后进行了修改。', 'После этого агент внёс доработки.'],
  'Der Agent hat danach nachgebessert. Das Ergebnis ist noch nicht geprüft.': ['The agent made corrections afterwards. The result has not been reviewed yet.', 'L’agent a ensuite fait des corrections. Le résultat n’est pas encore vérifié.', '智能体随后进行了修改，结果尚未检查。', 'После этого агент внёс доработки. Результат ещё не проверен.'],
  'Der Agent hat danach gearbeitet, am Design aber nichts geändert.': ['The agent worked on it afterwards but changed nothing in the design.', 'L’agent y a ensuite travaillé, mais n’a rien changé au design.', '智能体随后进行了处理，但没有更改设计。', 'После этого агент работал, но в дизайне ничего не изменил.'],
  'Nachgesehen wurden nur die Punkte der vorigen Prüfung.': ['Only the points of the previous review were checked.', 'Seuls les points de la vérification précédente ont été contrôlés.', '仅检查了上一次检查中的要点。', 'Проверены только замечания прошлой проверки.'],
  'von selbst gestartet': ['started by itself', 'démarrée automatiquement', '自动启动', 'запущена автоматически'],
  'Wer prüft?': ['Who reviews?', 'Qui vérifie ?', '由谁检查？', 'Кто проверяет?'],
  'Bitte wählen': ['Please choose', 'Veuillez choisir', '请选择', 'Выберите'],
  '{0} bekommt nur den Kartentext, die Gestaltungsregeln, die geänderten Designdateien und Bilder der Seite. Geändert wird nichts.': ['{0} only gets the card text, the design rules, the changed design files and pictures of the page. Nothing is changed.', '{0} reçoit seulement le texte de la carte, les règles de design, les fichiers de design modifiés et des images de la page. Rien n’est modifié.', '{0} 只会收到卡片文字、设计规则、更改的设计文件和页面图片，不会做任何更改。', '{0} получает только текст карточки, правила дизайна, изменённые файлы дизайна и изображения страницы. Ничего не меняется.'],
  'Der Prüfer': ['The reviewer', 'Le vérificateur', '审核员', 'Проверяющий'],
  'Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.': ['Codex and Claude Code can review. Enable one of them in “Agents”, without start options of its own.', 'Codex et Claude Code peuvent vérifier. Activez l’un d’eux dans « Agents », sans options de démarrage propres.', 'Codex 和 Claude Code 可以进行检查。请在“智能体”中启用其中一个，且不要设置自定义启动选项。', 'Проверять могут Codex и Claude Code. Включите один из них в разделе «Агенты» без собственных параметров запуска.'],
  '{0} prüft seit {1}': ['{0} has been reviewing since {1}', '{0} vérifie depuis {1}', '{0} 自 {1} 起正在检查', '{0} проверяет с {1}'],
  'Prüfung stoppen': ['Stop the review', 'Arrêter la vérification', '停止检查', 'Остановить проверку'],
  'Wird gestoppt …': ['Stopping …', 'Arrêt en cours …', '正在停止……', 'Останавливается …'],
  'Passt': ['Fits', 'Convient', '合适', 'Подходит'],
  'Nachbessern': ['Improve', 'À améliorer', '需要改进', 'Доработать'],
  'Konnte ich nicht prüfen': ['Could not be judged', 'Impossible à évaluer', '无法判断', 'Не удалось оценить'],
  'Nicht geprüft': ['Not reviewed', 'Non vérifié', '未检查', 'Не проверено'],
  'Das ist eine Einschätzung. Freigeben kannst nur du.': ['This is an assessment. Only you can approve.', 'Ceci est un avis. Vous seul pouvez approuver.', '这只是一项评估。只有您可以批准。', 'Это оценка. Одобрить можете только вы.'],
  'Seit dieser Prüfung hat sich das Design geändert.': ['The design has changed since this review.', 'Le design a changé depuis cette vérification.', '此次检查之后，设计已发生更改。', 'После этой проверки дизайн изменился.'],
  'Ohne Bild der Seite geprüft, nur anhand der Dateien.': ['Reviewed without a picture of the page, from the files alone.', 'Vérifié sans image de la page, d’après les fichiers seulement.', '检查时没有页面图片，仅依据文件。', 'Проверено без изображения страницы, только по файлам.'],
  'Was der Prüfer bekommen hat': ['What the reviewer got', 'Ce que le vérificateur a reçu', '审核员收到的内容', 'Что получил проверяющий'],
  'gekürzt': ['shortened', 'raccourci', '已截短', 'сокращён'],
  'nur der Name': ['only the name', 'nom seulement', '仅名称', 'только имя'],
  'zurückgehalten, enthält vermutlich Zugangsdaten oder einen privaten Pfad': ['held back, probably contains credentials or a private path', 'retenu, contient sans doute des identifiants ou un chemin privé', '已保留，可能包含凭据或私人路径', 'не передан: похоже, содержит данные доступа или личный путь'],
  'Bild der Seite, {0} × {1}': ['Picture of the page, {0} × {1}', 'Image de la page, {0} × {1}', '页面图片，{0} × {1}', 'Изображение страницы, {0} × {1}'],
  'Bild vom Agenten, {0} × {1}': ['Picture by the agent, {0} × {1}', 'Image de l’agent, {0} × {1}', '智能体提供的图片，{0} × {1}', 'Изображение от агента, {0} × {1}'],
  'Der Prüfer hat nicht geantwortet. Prüfe unter „Agenten“ Anmeldung und Modell und ob das Programm aktuell ist.': ['The reviewer did not answer. Check the sign-in and the model in “Agents”, and whether the program is up to date.', 'Le vérificateur n’a pas répondu. Vérifiez dans « Agents » la connexion et le modèle, et que le programme est à jour.', '审核员没有回应。请在“智能体”中检查登录状态和模型，并确认程序是最新版本。', 'Проверяющий не ответил. Проверьте в разделе «Агенты» вход и модель, а также версию программы.'],
  'Der Prüfer war nach fünf Minuten noch nicht fertig.': ['The reviewer had not finished after five minutes.', 'Le vérificateur n’avait pas terminé après cinq minutes.', '审核员在五分钟后仍未完成。', 'Проверяющий не закончил за пять минут.'],
  'Die Prüfung wurde gestoppt.': ['The review was stopped.', 'La vérification a été arrêtée.', '检查已停止。', 'Проверка остановлена.'],
  'Die Antwort des Prüfers war nicht brauchbar.': ['The reviewer’s answer was not usable.', 'La réponse du vérificateur était inutilisable.', '审核员的回答无法使用。', 'Ответ проверяющего оказался непригодным.'],
  'Der Prüfer ließ sich nicht sauber beenden. Sein Prozess oder seine Hilfsdateien können noch auf diesem Gerät sein.': ['The reviewer did not end cleanly. Its process or its helper files may still be on this device.', 'Le vérificateur ne s’est pas arrêté proprement. Son processus ou ses fichiers temporaires sont peut-être encore sur cet appareil.', '审核员未能正常结束。其进程或辅助文件可能仍在此设备上。', 'Проверяющий завершился с ошибкой. Его процесс или временные файлы могли остаться на этом устройстве.'],
  'Branchloom wurde während der Prüfung beendet.': ['Branchloom was closed during the review.', 'Branchloom a été fermé pendant la vérification.', 'Branchloom 在检查期间被关闭。', 'Branchloom закрыли во время проверки.'],
  'Abgebrochen, weil an der Karte weitergearbeitet wird.': ['Cancelled because work on the card goes on.', 'Interrompu, car le travail sur la carte continue.', '由于卡片仍在继续处理，检查已取消。', 'Прервано: работа над карточкой продолжается.'],
  'wird geprüft': ['being reviewed', 'vérification en cours', '正在检查', 'проверяется'],
  'Prüfer: {0}': ['Reviewer: {0}', 'Vérificateur : {0}', '审核员：{0}', 'Проверяющий: {0}'],
  '{0} {0|Punkt|Punkte}': ['{0} {0|point|points}', '{0} {0|point|points}', '{0} 点', '{0} {0|пункт|пункта|пунктов}'],
  'Wer prüft': ['Reviewer', 'Vérificateur', '审核员', 'Кто проверяет'],
  'Noch niemand': ['Nobody yet', 'Personne pour l’instant', '尚未选择', 'Пока никто'],
  'Diese Wahl gilt nur auf diesem Gerät. Der Prüfer liest nur und kann nichts ändern.': ['This choice applies to this device only. The reviewer only reads and cannot change anything.', 'Ce choix ne vaut que sur cet appareil. Le vérificateur ne fait que lire et ne peut rien modifier.', '此选择仅适用于本设备。审核员只能读取，无法更改任何内容。', 'Этот выбор действует только на этом устройстве. Проверяющий только читает и ничего не может изменить.'],
}, { ...designCheckMessages, ...designReviewMessages });

export const useDesignReviewText = designReviewText.useText;

export const verdictText = { fits: 'Passt', improve: 'Nachbessern', unclear: 'Konnte ich nicht prüfen' } as const satisfies Record<ReviewVerdict, string>;
export const problemText = {
  failed: 'Der Prüfer hat nicht geantwortet. Prüfe unter „Agenten“ Anmeldung und Modell und ob das Programm aktuell ist.',
  timeout: 'Der Prüfer war nach fünf Minuten noch nicht fertig.',
  stopped: 'Die Prüfung wurde gestoppt.',
  answer: 'Die Antwort des Prüfers war nicht brauchbar.',
  lingering: 'Der Prüfer ließ sich nicht sauber beenden. Sein Prozess oder seine Hilfsdateien können noch auf diesem Gerät sein.',
  interrupted: 'Branchloom wurde während der Prüfung beendet.',
  changed: 'Abgebrochen, weil an der Karte weitergearbeitet wird.',
} as const satisfies Record<ReviewProblem, string>;
