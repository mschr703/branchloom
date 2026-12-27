import { projectActivityText } from '../team-project-language';
import type { LanguagePreference } from '../language';
import type { AgentFeedItem } from '../agent-feed-types';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  agents: line('Agenten', 'Agents', 'Agents', '智能体', 'Агенты'),
  project: line('Ergebnisse', 'Results', 'Résultats', '结果', 'Результаты'),
  brief: line('Projektüberblick', 'Project brief', 'Point sur le projet', '项目概览', 'Обзор проекта'),
  missed: line('Was habe ich verpasst?', 'What did I miss?', 'Qu’ai-je manqué ?', '我错过了什么？', 'Что я пропустил?'),
  revise: line('Änderung wünschen', 'Request a change', 'Demander une modification', '请求修改', 'Запросить изменение'),
  seeResult: line('Ergebnis ansehen', 'View result', 'Voir le résultat', '查看结果', 'Посмотреть результат'),
  openCard: line('Karte öffnen', 'Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'),
  why: line('Warum?', 'Why?', 'Pourquoi ?', '为什么？', 'Почему?'),
  hasReport: line('hat einen Bericht abgegeben.', 'submitted a report.', 'a remis un rapport.', '已提交报告。', 'предоставил отчёт.'),
  says: line('schreibt „{excerpt}“', 'wrote “{excerpt}”', 'écrit « {excerpt} »', '报告“{excerpt}”', 'сообщает «{excerpt}»'),
  hasQuestion: line('hat eine Rückfrage.', 'has a question.', 'a une question.', '有一个问题。', 'задаёт вопрос.'),
  runEnded: line('Der Lauf von {agent} ist beendet.', 'The run by {agent} ended.', 'L’exécution de {agent} est terminée.', '{agent} 的运行已结束。', 'Запуск {agent} завершён.'),
  teamEnded: line('Der Agent von {agent} ist fertig.', 'The agent of {agent} has finished.', 'L’agent de {agent} a terminé.', '{agent} 的智能体已完成。', 'Агент участника {agent} завершил работу.'),
  working: line('arbeitet an der Karte.', 'is working on the card.', 'travaille sur la carte.', '正在处理卡片。', 'работает над карточкой.'),
  changesReported: line('hat Dateiänderungen gemeldet.', 'reported file changes.', 'a signalé des modifications de fichiers.',
    '已报告文件更改。', 'сообщает об изменении файлов.'),
  responseReceived: line('hat eine Anfrage abgeschlossen.', 'finished a turn.', 'a terminé une requête.', '已完成一次请求。', 'завершил запрос.'),
  noticeLevel: line('Managerhinweise auf diesem Gerät', 'Manager notices on this device', 'Alertes du gestionnaire sur cet appareil',
    '此设备上的管理器通知', 'Уведомления менеджера на этом устройстве'),
  quiet: line('Ruhig', 'Quiet', 'Discret', '安静', 'Тихий'),
  balanced: line('Ausgewogen', 'Balanced', 'Équilibré', '均衡', 'Сбалансированный'),
  live: line('Live', 'Live', 'En direct', '实时', 'В реальном времени'),
  noticeHint: line('Ruhig meldet Fragen und Probleme. Ausgewogen ergänzt beendete Läufe. Live zeigt auch Starts und Statuswechsel.',
    'Quiet shows questions and problems. Balanced adds ended runs. Live also shows starts and status changes.',
    'Discret signale les questions et problèmes. Équilibré ajoute les fins d’exécution. En direct inclut les démarrages et changements d’état.',
    '安静模式仅提示问题和异常。均衡模式还提示运行结束。实时模式也会提示运行开始和状态变化。',
    'Тихий режим сообщает о вопросах и проблемах. Сбалансированный добавляет завершение запусков. В реальном времени также видны старты и смена статуса.'),
  temporary: line('Die Einstellung gilt nur bis zum Neustart.', 'This setting only lasts until restart.',
    'Ce réglage est valable jusqu’au redémarrage.', '此设置仅在重启前有效。', 'Настройка действует до перезапуска.'),
  dismiss: line('Hinweis ausblenden', 'Dismiss notice', 'Masquer l’alerte', '隐藏通知', 'Скрыть уведомление'),
  checkFailed: line('Prüfung mit Fehlern oder unvollständig', 'Check failed or incomplete', 'Contrôle en échec ou incomplet',
    '检查失败或未完成', 'Проверка с ошибками или не завершена'),
  new: line('Neu', 'New', 'Nouveau', '新消息', 'Новое'),
  since: line('Seit deinem Besuch', 'Since your visit', 'Depuis votre visite', '自上次查看', 'С прошлого визита'),
  source: line('Automatisch aus Laufbelegen', 'From recorded run events', 'D’après les traces des exécutions', '根据执行记录自动整理', 'По данным запусков'),
  next: line('Geplant', 'Planned next', 'Prévu', '下一步', 'В планах'),
  endedOne: line('Lauf beendet', 'Run ended', 'Exécution terminée', '运行已结束', 'Запуск завершён'),
  endedMany: line('Läufe beendet', 'Runs ended', 'Exécutions terminées', '运行已结束', 'Запуски завершены'),
  single: line('Neuer Bericht', 'New report', 'Nouveau rapport', '新报告', 'Новый отчёт'),
  ready: line('Neue Berichte', 'New reports', 'Nouveaux rapports', '新报告', 'Новые отчёты'),
  active: line('In Arbeit', 'In progress', 'En cours', '进行中', 'В работе'),
  attention: line('Braucht dich', 'Needs you', 'À examiner', '需要处理', 'Требует внимания'),
  inactive: line('Hier läuft gerade kein Agent.', 'No agents are running here.', 'Aucun agent en cours ici.', '这里暂无智能体运行。', 'Сейчас здесь нет активных агентов.'),
  noActions: line('Gerade wartet nichts auf dich.', 'Nothing needs your attention right now.', 'Rien en attente de votre part.', '目前没有需要你处理的事项。', 'Сейчас от вас ничего не требуется.'),
  newsOne: line('Zu einer Karte gibt es Neuigkeiten.', 'There’s an update on one card.', 'Une carte a du nouveau.', '有一张卡片更新了。', 'Есть новости по одной карточке.'),
  newsMany: line('Zu {count} Karten gibt es Neuigkeiten.', 'There are updates on {count} cards.', 'Il y a du nouveau sur {count} cartes.', '有 {count} 张卡片更新了。', 'Есть новости по нескольким карточкам ({count}).'),
  progressOne: line('An einer Karte wird gerade gearbeitet.', 'One card is in progress.', 'Une carte est en cours.', '正在处理一张卡片。', 'Сейчас в работе одна карточка.'),
  progressMany: line('An {count} Karten wird gerade gearbeitet.', '{count} cards are in progress.', '{count} cartes sont en cours.', '正在处理 {count} 张卡片。', 'В работе несколько карточек ({count}).'),
  actionOne: line('Schau dir bitte diese Karte an.', 'This card needs your attention.', 'Cette carte nécessite votre attention.', '请查看这张卡片。', 'Обратите внимание на эту карточку.'),
  actionMany: line('Schau dir bitte diese {count} Karten an.', 'These {count} cards need your attention.', 'Ces {count} cartes nécessitent votre attention.', '请查看这 {count} 张卡片。', 'Обратите внимание на эти карточки ({count}).'),
  news: line('Neue Meldungen', 'New updates', 'Nouveautés', '新动态', 'Новые события'),
  caught: line('Keine neuen Meldungen.', 'You’re caught up.', 'Vous êtes à jour.', '暂无新消息。', 'Новых сообщений нет.'),
  all: line('Alle', 'All', 'Tous', '全部', 'Все'),
  recent: line('Neueste zuerst', 'Newest first', 'Plus récents', '最新在前', 'Сначала новые'),
  empty: line('Noch keine Agentenläufe', 'No agent runs yet', 'Aucune exécution', '尚无运行记录', 'Пока нет запусков'),
  compose: line('Schreib unten, woran du arbeiten möchtest. Hier erscheinen Rückfragen und Ergebnisse deiner Agenten.',
    'Describe what you’d like to work on below. Agent questions and results will appear here.',
    'Décrivez votre tâche ci-dessous. Les questions et résultats des agents apparaîtront ici.',
    '在下方输入你想处理的任务。智能体的问题和结果将显示在这里。', 'Опишите задачу ниже. Здесь появятся вопросы и результаты агентов.'),
  first: line('Starte einen Agenten auf einer Karte. Hier siehst du seinen Lauf, Rückfragen und das Ergebnis.',
    'Start an agent on a card to see its work, questions and results here.',
    'Lancez un agent sur une carte pour suivre son travail, ses questions et ses résultats.',
    '在卡片上启动智能体，即可在此查看运行、问题和结果。', 'Запустите агента на карточке, чтобы увидеть его работу, вопросы и результат.'),
  board: line('Zum Board', 'Open board', 'Voir le tableau', '打开看板', 'К доске'),
  waiting: line('Teamaktivität wird geprüft …', 'Checking team activity…', 'Vérification de l’activité…', '正在检查团队活动…', 'Проверяем активность команды…'),
  unavailable: line('Teamaktivität ist momentan nicht verfügbar.', 'Team activity is currently unavailable.', 'Activité de l’équipe indisponible.', '团队活动暂不可用。', 'Активность команды недоступна.'),
  partial: line('Einige lokale Belege fehlen.', 'Some local evidence is unavailable.', 'Certaines preuves locales manquent.', '部分本地凭据不可用。', 'Часть локальных данных недоступна.'),
  earlier: line('Früherer Versuch', 'Earlier attempt', 'Essai précédent', '之前的尝试', 'Предыдущая попытка'),
  evidence: line('Belege', 'Evidence', 'Justificatifs', '依据', 'Подтверждения'),
  status: line('Git-Stand am Ende', 'Git revision at exit', 'Révision Git en fin de tâche', '结束时的 Git 版本', 'Версия Git на момент выхода'),
  run: line('Lauf ansehen', 'View run', 'Voir l’exécution', '查看运行', 'Открыть запуск'),
  reply: line('Privat nachfragen', 'Ask privately', 'Demander en privé', '私下询问', 'Спросить лично'),
  teamReply: line('Im Team besprechen', 'Discuss in team', 'Discuter en équipe', '在团队讨论', 'Обсудить в команде'),
  ask: line('Überblick besprechen', 'Discuss update', 'Discuter du bilan', '讨论进展', 'Обсудить обзор'),
  openQuestion: line('Frage beantworten', 'Answer question', 'Répondre', '回答问题', 'Ответить'),
  checks: line('Prüfung öffnen', 'Open check', 'Voir le contrôle', '打开检查', 'Открыть проверку'),
  local: line('Auf diesem Gerät', 'On this device', 'Sur cet appareil', '本机', 'На этом устройстве'),
  team: line('Team', 'Team', 'Équipe', '团队', 'Команда'),
  more: line('Mehr anzeigen', 'Show more', 'Afficher plus', '显示更多', 'Показать ещё'),
  less: line('Weniger anzeigen', 'Show less', 'Afficher moins', '收起', 'Свернуть'),
  report: line('Agentenbericht', 'Agent report', 'Rapport de l’agent', '智能体报告', 'Отчёт агента'),
  'turn-started': line('Anfrage gestartet', 'Turn started', 'Requête lancée', '请求已开始', 'Запрос начат'),
  'turn-completed': line('Antwort eingegangen', 'Response received', 'Réponse reçue', '已收到回复', 'Ответ получен'),
  'command-started': line('Befehl gestartet', 'Command started', 'Commande lancée', '命令已启动', 'Команда запущена'),
  'command-finished': line('Befehl beendet', 'Command ended', 'Commande terminée', '命令已结束', 'Команда завершена'),
  'file-change': line('Dateiänderung gemeldet', 'File change reported', 'Modification signalée', '已报告文件更改', 'Изменение файла'),
  error: line('Fehler gemeldet', 'Error reported', 'Erreur signalée', '已报告错误', 'Сообщение об ошибке'),
  follow: line('Was wurde hier geändert und was sollte ich als Nächstes prüfen?', 'What changed here and what should I check next?',
    'Qu’est-ce qui a changé et que dois-je vérifier ensuite ?', '这里改了什么？接下来应该检查什么？', 'Что изменилось и что проверить дальше?'),
  followBrief: line('Fasse den Stand dieser Karten zusammen. Was ist belegt, was ist noch offen?',
    'Summarize these cards. What is verified and what is still open?', 'Résume ces cartes. Quels résultats sont vérifiés et que reste-t-il à faire ?',
    '总结这些卡片。哪些结果已核实？还有哪些待办？', 'Подведи итоги по этим карточкам. Что подтверждено и что осталось?'),
  runContext: line('Auftrag und Laufbelege', 'Task and run evidence', 'Demande et justificatifs', '任务和运行记录', 'Задание и подтверждения запуска'),
  previousDraft: line('Erst die offene Nachricht senden oder leeren', 'Send or clear the current draft first',
    'Envoyez ou effacez le brouillon en cours', '请先发送或清空当前草稿', 'Сначала отправьте или очистите черновик'),
  quote: line('Laufangaben zur Einordnung', 'Run details for context', 'Informations sur les exécutions', '运行信息', 'Данные запусков'),
};
export const feedCopy = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];

/** Status wording is also safe outside chat. Never interpolate a private answer, question or path. */
export function managerStatus(item: AgentFeedItem, language: LanguagePreference, progress?: 'changesReported' | 'responseReceived') {
  const t = feedCopy(language);
  if (item.source === 'team' && item.reviewMovedAt) {
    const { moved, movedAfter } = projectActivityText[language];
    return item.agentName + ' · ' + (item.detail === movedAfter ? movedAfter : moved);
  }
  const verb = progress ?? (item.questionId ? 'hasQuestion' : item.state === 'running' ? 'working' :
    item.state === 'finished' && item.source === 'team' ? 'teamEnded' : item.report ? 'hasReport' : undefined);
  if (item.stuck && !progress) return item.agentName + ' · ' + item.label;
  if (item.checkFailed) return item.agentName + ' · ' + t('checkFailed');
  if (verb && verb !== 'teamEnded') return item.agentName + (language === 'zh-CN' ? '' : ' ') + t(verb);
  if (item.state === 'finished') return t(verb ?? 'runEnded').replace('{agent}', () => item.agentName);
  return item.agentName + ' · ' + item.label;
}

/** A short excerpt of a projected answer. Do not infer success, edit authorship or integration. */
export function reportTeaser(report: string) {
  const line = report.slice(0, 1000).split(/\r?\n/).map(row => row.trim()).find(row =>
    row && !/^(?:```|#{1,6}\s)/u.test(row)) ?? '';
  const clean = line.replace(/^[-*]\s+/, '').replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
    .replace(/\*\*|`/gu, '').replace(/\s+/gu, ' ').trim();
  return clean.length <= 160 ? clean : clean.slice(0, 159).trimEnd() + '…';
}
