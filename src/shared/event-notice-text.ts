import type { ReminderLanguage } from './background-reminders';
import type { EventKind } from './event-notices';

/** These words can appear on a lock screen. They name the kind of event and nothing about the work. */
export const eventNoticeText: Record<ReminderLanguage, Record<EventKind | 'body', string>> = {
  de: { question: 'Rückfrage von einem Agenten', crash: 'Agentenlauf fehlgeschlagen', check: 'Prüfung fehlgeschlagen',
    waiting: 'Ablauf wartet auf dich', report: 'Der Manager hat etwas gefunden', silent: 'Agent ohne neue Ausgabe', plan: 'Plan ist fertig', free: 'Karte ist frei', done: 'Agentenlauf beendet',
    body: 'In Branchloom ansehen.' },
  en: { question: 'Question from an agent', crash: 'Agent run failed', check: 'Check failed',
    waiting: 'A workflow is waiting for you', report: 'The manager found something', silent: 'Agent without new output', plan: 'Plan is ready', free: 'A card is free to start', done: 'Agent run finished',
    body: 'Open Branchloom to see it.' },
  fr: { question: 'Question d’un agent', crash: 'Échec d’une exécution d’agent', check: 'Échec d’un contrôle',
    waiting: 'Un flux de travail vous attend', report: 'Le manager a trouvé quelque chose', silent: 'Agent sans nouvelle sortie', plan: 'Le plan est prêt', free: 'Une carte est libre', done: 'Exécution d’agent terminée',
    body: 'À consulter dans Branchloom.' },
  'zh-CN': { question: '智能体有问题要问你', crash: '智能体运行失败', check: '检查未通过',
    waiting: '工作流正在等你处理', report: '项目经理发现了问题', silent: '智能体暂无新输出', plan: '计划已完成', free: '有卡片可以开始', done: '智能体运行已结束',
    body: '请在 Branchloom 中查看。' },
  ru: { question: 'Вопрос от агента', crash: 'Запуск агента завершился ошибкой', check: 'Проверка не пройдена',
    waiting: 'Процесс ждёт вашего решения', report: 'Менеджер что-то нашёл', silent: 'Агент без нового вывода', plan: 'План готов', free: 'Карточка свободна', done: 'Запуск агента завершён',
    body: 'Посмотрите в Branchloom.' },
};
