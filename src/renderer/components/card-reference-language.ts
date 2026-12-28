import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  reference: line('Referenz', 'Reference', 'Référence', '参考资料', 'Справка'),
  collapse: line('Referenz „{cards}“ einklappen', 'Collapse reference “{cards}”', 'Réduire la référence « {cards} »', '折叠参考资料“{cards}”', 'Свернуть справку «{cards}»'),
  expand: line('Referenz „{cards}“ aufklappen', 'Expand reference “{cards}”', 'Développer la référence « {cards} »', '展开参考资料“{cards}”', 'Развернуть справку «{cards}»'),
  references: line('Referenzen', 'References', 'Références', '参考资料', 'Справки'),
  convert: line('Zur Referenz machen', 'Turn into a reference', 'Transformer en référence', '设为参考资料', 'Сделать справкой'),
  restore: line('Wieder zur Aufgabe machen', 'Turn back into a task', 'Redevenir une tâche', '恢复为任务', 'Снова сделать задачей'),
  convertHint: line('Eine Referenz bleibt dieselbe Karte an derselben Stelle. Kein Agent kann sie starten, auch nicht über Warteschlange, Ablauf oder eine Spalte mit Automatik. Du kannst das jederzeit zurücknehmen.',
    'A reference stays the same card in the same place. No agent can start it, not even through the queue, a workflow or an automatic column. You can undo this at any time.',
    'Une référence reste la même carte au même endroit. Aucun agent ne peut la démarrer, ni par la file, ni par un workflow, ni par une colonne automatique. Vous pouvez annuler à tout moment.',
    '参考资料仍是同一张卡片，位置不变。任何智能体都无法启动它，队列、工作流和自动列也不行。你可以随时撤销。',
    'Справка остаётся той же карточкой на том же месте. Ни один агент не сможет её запустить: ни через очередь, ни через маршрут, ни через автоматический столбец. Это можно отменить в любой момент.'),
  restoreHint: line('Danach lässt sich die Karte wieder starten und die Warteschlange kann sie nehmen. Jetzt startet nichts.',
    'The card can then be started again, and the queue can pick it up. Nothing starts now.',
    'La carte pourra ensuite être démarrée et prise par la file. Rien ne démarre maintenant.',
    '之后可以重新启动该卡片，队列也可以领取它。现在不会启动任何任务。',
    'После этого карточку снова можно будет запустить, и очередь сможет её взять. Сейчас ничего не запустится.'),
  shared: line('Das gilt für alle im Projekt.', 'This applies to everyone in the project.', 'Cela vaut pour tous les membres du projet.', '这对项目中的所有人生效。', 'Это действует для всех участников проекта.'),
  changing: line('Wird geändert', 'Will change', 'Sera modifié', '将更改', 'Будет изменено'),
  kept: line('Bleibt Aufgabe', 'Stays a task', 'Reste une tâche', '保持为任务', 'Останется задачей'),
  already: line('Schon Referenz', 'Already a reference', 'Déjà une référence', '已是参考资料', 'Уже справка'),
  waiting: line('Darauf warten: {cards}. Sie bleiben gesperrt, bis du die Abhängigkeit dort entfernst.',
    'Waiting for this card: {cards}. They stay blocked until you remove the dependency there.',
    'Cartes en attente : {cards}. Elles restent bloquées tant que vous n’y supprimez pas la dépendance.',
    '等待此卡片的卡片：{cards}。在你移除其依赖关系之前，它们会保持锁定。',
    'Эту карточку ждут: {cards}. Они останутся заблокированы, пока вы не удалите там зависимость.'),
  runs: line('Frühere Läufe bleiben im Verlauf: {n}', 'Earlier runs stay in the history: {n}', 'Exécutions conservées dans l’historique : {n}',
    '历史记录中保留的运行次数：{n}', 'Прежние запуски остаются в истории: {n}'),
  archived: line('Im Archiv', 'Archived', 'Archivée', '已归档', 'В архиве'),
  running: line('Ein Agent arbeitet daran', 'An agent is working on it', 'Un agent y travaille', '智能体正在处理', 'Над ней работает агент'),
  planned: line('Gehört zu einem offenen Ablauf oder einer Absprache', 'Belongs to an open workflow or an agreement',
    'Fait partie d’un workflow en cours ou d’un accord', '属于未完成的工作流或协作约定', 'Входит в незавершённый маршрут или договорённость'),
  done: line('Bereits erledigt', 'Already done', 'Déjà terminée', '已完成', 'Уже выполнена'),
  reviewed: line('Bereits geprüft oder freigegeben', 'Already reviewed or approved', 'Déjà vérifiée ou approuvée', '已审核或批准', 'Уже проверена или одобрена'),
  checking: line('Karten werden geprüft …', 'Checking cards …', 'Vérification des cartes…', '正在检查卡片…', 'Проверяем карточки…'),
  failed: line('Der Kartenstand hat sich geändert oder ließ sich nicht prüfen. Es wurde nichts übernommen.',
    'The cards have changed or could not be checked. Nothing was saved.',
    'Les cartes ont changé ou n’ont pas pu être vérifiées. Rien n’a été enregistré.',
    '卡片已更改或无法检查。未保存任何内容。', 'Карточки изменились или их не удалось проверить. Ничего не сохранено.'),
  again: line('Neu prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'),
  queue: line('Pausiere zuerst die Warteschlange.', 'Pause the queue first.', 'Mettez d’abord la file en pause.', '请先暂停队列。', 'Сначала приостановите очередь.'),
  converted: line('Zur Referenz gemacht: {n}', 'Turned into references: {n}', 'Transformées en références : {n}', '已设为参考资料：{n}', 'Сделано справками: {n}'),
  restored: line('Wieder Aufgabe: {n}', 'Tasks again: {n}', 'Redevenues des tâches : {n}', '已恢复为任务：{n}', 'Снова задачи: {n}'),
  locked: line('Kein Agent kann diese Karte starten.', 'No agent can start this card.', 'Aucun agent ne peut démarrer cette carte.', '任何智能体都无法启动此卡片。', 'Ни один агент не может запустить эту карточку.'),
  included: line('davon Referenzen', 'of these, references', 'dont références', '其中参考资料', 'из них справки'),
  releases: line('Freigaben als Projektwissen', 'Releases as project knowledge', 'Validations comme connaissances du projet', '项目知识批准', 'Разрешения как знания о проекте'),
  sharing: line('Dieser Teamserver übernimmt noch keine Referenzen. Er muss zuerst aktualisiert werden. Oder du machst sie wieder zu Aufgaben. Du findest sie im Board unter Filter, Status „Referenzen“.',
    'This team server does not take over references yet. It has to be updated first. Or turn them back into tasks. Find them on the board under Filter, status “References”.',
    'Ce serveur d’équipe ne reprend pas encore les références. Il doit d’abord être mis à jour. Vous pouvez aussi en refaire des tâches. Elles se trouvent sur le tableau sous Filtre, statut « Références ».',
    '此团队服务器尚不能接收参考资料。请先更新服务器，或将其恢复为任务。可在看板的筛选中选择状态“参考资料”找到它们。',
    'Этот сервер команды пока не принимает справки. Сначала его нужно обновить. Или снова сделайте их задачами. Они находятся на доске: фильтр, статус «Справки».'),
};

type ReferenceLabel = keyof typeof labels;
export function referenceText(language: LanguagePreference) {
  return (key: ReferenceLabel, values: { n?: number; cards?: string } = {}) =>
    labels[key][language].replace('{n}', () => String(values.n ?? 0)).replace('{cards}', () => values.cards ?? '');
}
