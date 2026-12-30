import type { GlobalInboxItem } from '../../shared/global-inbox';
import type { ReviewInboxItem } from '../../shared/review-inbox';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import { checkText } from './check-phrases-language';

/** What src/main/global-inbox.ts, review-inbox.ts and disclosure-monitor.ts write into an entry. Keep the German wording in step. */
const entryText = phraseBook({
  // Around the words of people
  'Unterbrochener Agentenlauf: {0}': ['Interrupted agent run: {0}', 'Exécution de l’agent interrompue : {0}', '智能体运行中断：{0}', 'Запуск агента прерван: {0}'],
  'Planzeile {0}: {1}': ['Plan line {0}: {1}', 'Ligne de plan {0} : {1}', '计划第 {0} 行：{1}', 'Строка плана {0}: {1}'],
  'Gastfeedback von {0}: {1}': ['Guest feedback from {0}: {1}', 'Avis de {0} (invité) : {1}', '访客 {0} 的反馈：{1}', 'Отзыв гостя {0}: {1}'],
  'Gastfeedback von {0}': ['Guest feedback from {0}', 'Avis de {0} (invité)', '访客 {0} 的反馈', 'Отзыв гостя {0}'],
  'Wartet in „{0}“ auf deine Freigabe zum Start.': ['Waiting in “{0}” for your approval to start.', 'Attend votre accord dans « {0} » pour démarrer.', '正在“{0}”中等待你批准启动。', 'Ждёт в «{0}» вашего одобрения для запуска.'],
  'Wartet in „{0}“ auf deine Freigabe zum Weitergehen.': ['Waiting in “{0}” for your approval to go on.', 'Attend votre accord dans « {0} » pour avancer.', '正在“{0}”中等待你批准继续。', 'Ждёт в «{0}» вашего одобрения для перехода дальше.'],
  'Nutzungslimit erreicht. Entscheide auf der Karte, ob und wann es weitergeht.': ['Usage limit reached. Decide on the card whether and when it continues.', 'Limite d’utilisation atteinte. Décidez sur la carte si et quand cela continue.', '已达到使用上限。请在卡片上决定是否以及何时继续。', 'Лимит использования достигнут. Решите на карточке, продолжать ли и когда.'],
  'Vom Manager angelegt. Starte einen Agenten oder archiviere die Karte.': ['Created by the manager. Start an agent or archive the card.', 'Créée par le manager. Lancez un agent ou archivez la carte.', '由项目经理创建。请启动智能体或归档卡片。', 'Создана менеджером. Запустите агента или отправьте карточку в архив.'],
  'Der Manager vermisst noch etwas: {0}': ['The manager still misses something: {0}', 'Le manager trouve qu’il manque encore quelque chose : {0}', '项目经理认为仍有缺失：{0}', 'Менеджеру ещё чего-то не хватает: {0}'],
  '{0} ist fertig. Sieh dir das Ergebnis an und übernimm es.': ['{0} is done. Look at the result and adopt it.', '{0} a terminé. Regardez le résultat et intégrez-le.', '{0} 已完成。请查看结果并集成。', '{0}: работа готова. Посмотрите результат и перенесите его.'],
  // What somebody brought into the collection
  'Möchte eigene Agenten starten. Du entscheidest, ob das geht.': ['Would like to start their own agents. You decide.', 'Souhaite lancer ses propres agents. À vous de décider.', '想启动自己的智能体，由你决定。', 'Хочет запускать своих агентов. Решать вам.'],
  'Passt dieses Icon?': ['Does this icon fit?', 'Cette icône convient-elle ?', '这个图标合适吗？', 'Подходит ли эта иконка?'],
  'Passt dieses Bild?': ['Does this picture fit?', 'Cette image convient-elle ?', '这张图片合适吗？', 'Подходит ли это изображение?'],
  'Passt dieser Sound?': ['Does this sound fit?', 'Ce son convient-il ?', '这个音效合适吗？', 'Подходит ли этот звук?'],
  'Passt dieses 3D-Modell?': ['Does this 3D model fit?', 'Ce modèle 3D convient-il ?', '这个 3D 模型合适吗？', 'Подходит ли эта 3D-модель?'],
  'Passt diese Spielwelt?': ['Does this map fit?', 'Cette carte convient-elle ?', '这张地图合适吗？', 'Подходит ли эта карта?'],
  // A check in the browser
  'Browser-QA · Fehler: {0}': ['Browser QA · Error: {0}', 'Test du navigateur · Erreur : {0}', '浏览器测试 · 错误：{0}', 'Проверка в браузере · Ошибка: {0}'],
  'Browser-QA · Abbruch: {0}': ['Browser QA · Stopped: {0}', 'Test du navigateur · Interrompu : {0}', '浏览器测试 · 已中止：{0}', 'Проверка в браузере · Прервана: {0}'],
  'Route: {0}': ['Address: {0}', 'Adresse : {0}', '地址：{0}', 'Адрес: {0}'],
  'Fehler gefunden: {0}. {1}': ['Errors found: {0}. {1}', 'Erreurs trouvées : {0}. {1}', '发现错误：{0}。{1}', 'Найдено ошибок: {0}. {1}'],
  'Prüfung nicht abgeschlossen: {0}': ['Check not completed: {0}', 'Vérification non terminée : {0}', '检查未完成：{0}', 'Проверка не завершена: {0}'],
  'Keine Diagnose gespeichert.': ['No diagnosis was saved.', 'Aucun diagnostic enregistré.', '未保存诊断信息。', 'Диагностика не сохранена.'],
  'Diagnose nicht lesbar.': ['The diagnosis cannot be read.', 'Le diagnostic est illisible.', '无法读取诊断信息。', 'Не удаётся прочитать диагностику.'],
  'Keine Details gespeichert.': ['No details were saved.', 'Aucun détail enregistré.', '未保存详细信息。', 'Подробности не сохранены.'],
  // Written by branchloom alone
  'Der Agent ist fertig. Sieh dir das Ergebnis an.': ['The agent is done. Look at the result.', 'L’agent a terminé. Regardez le résultat.', '智能体已完成。请查看结果。', 'Агент закончил. Посмотрите результат.'],
  'Sieh dir das Ergebnis an und schieb die Karte weiter.': ['Look at the result and move the card on.', 'Regardez le résultat et avancez la carte.', '查看结果并移动卡片。', 'Посмотрите результат и передвиньте карточку.'],
  'Automatik pausiert': ['Autopilot paused', 'Automatique en pause', '自动处理已暂停', 'Автоматика на паузе'],
  'Schalte sie am Board wieder ein, wenn es weitergehen soll.': ['Switch it back on at the board when work should go on.', 'Réactivez-la sur le tableau quand le travail doit continuer.', '需要继续时，请在看板上重新开启。', 'Включите её снова на доске, когда работу нужно продолжить.'],
  'Seit dem letzten Startversuch wurde eine Karte übernommen. Prüfe den nächsten Schritt im Workflow.': [
    'A card was adopted since the last start attempt. Check the next step in the workflow.',
    'Une carte a été intégrée depuis la dernière tentative de démarrage. Vérifiez la prochaine étape du workflow.',
    '自上次尝试启动以来，已有一张卡片被采纳。请在工作流中查看下一步。',
    'После последней попытки запуска принята карточка. Проверьте следующий шаг в процессе.',
  ],
  'Workflow ist pausiert; Verlauf vor Fortsetzung prüfen.': ['The workflow is paused. Check the history before you continue.', 'Le workflow est en pause. Vérifiez l’historique avant de reprendre.', '工作流已暂停。继续之前请检查历史记录。', 'Процесс приостановлен. Перед продолжением проверьте историю.'],
  'Gespeicherten Verlauf und Projektdateien prüfen; kein automatischer Neustart.': ['Check the saved history and the project files. Nothing restarts by itself.', 'Vérifiez l’historique enregistré et les fichiers du projet. Rien ne redémarre automatiquement.', '请检查已保存的历史记录和项目文件。不会自动重新启动。', 'Проверьте сохранённую историю и файлы проекта. Автоматического перезапуска нет.'],
  'Neue Aufnahme · {0} · Designprüfung optional': ['New capture · {0} · Design check optional', 'Nouvelle capture · {0} · Vérification du design facultative', '新截图 · {0} · 设计检查可选', 'Новый снимок · {0} · Проверка дизайна по желанию'],
  'Aufnahme · {0}': ['Capture · {0}', 'Capture · {0}', '截图 · {0}', 'Снимок · {0}'],
  'Design prüfen? Du entscheidest, ob du das Bild an ein Modell sendest.': ['Check the design? You decide whether to send the image to a model.', 'Vérifier le design ? Vous décidez si l’image est envoyée à un modèle.', '要检查设计吗？由你决定是否将图片发送给模型。', 'Проверить дизайн? Вы решаете, отправлять ли изображение модели.'],
  'Datenschutz · {0} · {1}': ['Privacy · {0} · {1}', 'Confidentialité · {0} · {1}', '隐私 · {0} · {1}', 'Конфиденциальность · {0} · {1}'],
  'Git-Stand {0}': ['Git state {0}', 'État Git {0}', 'Git 状态 {0}', 'Состояние Git {0}'],
  'Möglicherweise vertrauliche Inhalte gefunden. Prüfe die Commits vor dem Teilen.': ['Possibly confidential content found. Check the commits before you share them.', 'Contenu potentiellement confidentiel trouvé. Vérifiez les commits avant de les partager.', '发现可能涉及机密的内容。共享之前请检查提交。', 'Найдено возможное конфиденциальное содержимое. Проверьте коммиты перед тем, как делиться.'],
  'Ein Teil der Commits ließ sich nicht vollständig prüfen.': ['Some of the commits could not be checked completely.', 'Une partie des commits n’a pas pu être vérifiée entièrement.', '部分提交无法完整检查。', 'Часть коммитов не удалось проверить полностью.'],
  'Die lokale Prüfung ist fehlgeschlagen. Prüfe die Commits erneut.': ['The local check failed. Check the commits again.', 'La vérification locale a échoué. Vérifiez de nouveau les commits.', '本地检查失败。请重新检查提交。', 'Локальная проверка не удалась. Проверьте коммиты ещё раз.'],
});
type Wording = keyof typeof entryText.book;
export const inboxEntries = Object.keys(entryText.book) as Wording[];

/** The text in this language, by the first wording it follows. The words of people in it stay as they are. */
const retold = (language: LanguagePreference, text: string, wordings: readonly Wording[], report?: (value: string) => string) => {
  for (const wording of wordings) {
    const said = entryText.retell(language, wording, text, report);
    if (said !== undefined) return said;
  }
  return undefined;
};

/** A report of branchloom, which holds no words of people. */
const reported = (language: LanguagePreference) => function report(text: string): string {
  return retold(language, text, inboxEntries, report) ?? checkText.message(language, text);
};

/** Title and detail of an entry from all projects. */
export function inboxEntry(language: LanguagePreference, { kind, title, detail }: GlobalInboxItem): { title: string; detail: string } {
  const report = reported(language);
  switch (kind) {
    case 'queue': return { title: report(title), detail: report(detail) };
    case 'workflow': case 'look': case 'creation': case 'agentRequest': case 'design': case 'disclosure': return { title, detail: report(detail) };
    case 'session': return { title: retold(language, title, ['Unterbrochener Agentenlauf: {0}']) ?? title, detail: report(detail) };
    case 'plan': return { title, detail: retold(language, detail, ['Planzeile {0}: {1}']) ?? detail };
    case 'guest': return { title, detail: retold(language, detail, ['Gastfeedback von {0}: {1}']) ?? detail };
    case 'card': return { title, detail: retold(language, detail, ['Wartet in „{0}“ auf deine Freigabe zum Start.', 'Wartet in „{0}“ auf deine Freigabe zum Weitergehen.']) ?? detail };
    case 'teamResult': return { title, detail: retold(language, detail, ['{0} ist fertig. Sieh dir das Ergebnis an und übernimm es.']) ?? detail };
    case 'managerCard': return { title, detail: retold(language, detail, ['Vom Manager angelegt. Starte einen Agenten oder archiviere die Karte.', 'Der Manager vermisst noch etwas: {0}']) ?? detail };
    case 'qa': return { title, detail: retold(language, detail, ['Browser-QA · Fehler: {0}', 'Browser-QA · Abbruch: {0}'], report) ?? detail };
    case 'diff': return { title, detail };
  }
}

/** Place and text of an entry in the reviews of a project. */
export function reviewEntry(language: LanguagePreference, { kind, location, body }: ReviewInboxItem): { location: string; body: string } {
  const report = reported(language);
  switch (kind) {
    case 'design': case 'disclosure': return { location: report(location), body: report(body) };
    case 'plan': return { location: retold(language, location, ['Planzeile {0}: {1}']) ?? location, body };
    case 'guest': return { location: retold(language, location, ['Gastfeedback von {0}']) ?? location, body };
    case 'qa': return { location: retold(language, location, ['Route: {0}']) ?? location,
      body: retold(language, body, ['Fehler gefunden: {0}. {1}', 'Prüfung nicht abgeschlossen: {0}'], report) ?? body };
    case 'diff': return { location, body };
  }
}
