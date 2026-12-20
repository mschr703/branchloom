import type { DeviceManagerScope } from '../../shared/device-manager';
import { useUiLanguage } from '../ui-language';
import './manager-navigation.css';

export const managerEntry = {
  de: {
    go: 'Im Projekt öffnen', card: 'Zur Karte', board: 'Board', activity: 'Hinweise und Blocker',
    handoffs: 'Übergaben und Fachfragen', agents: 'Fachprofile', calendar: 'Kalender', decisions: 'Freigaben',
    marked: 'Markierte Fragen in diesem Thema', chat: 'Zum Teamchat',
    change: 'Ein Profilwechsel entfernt die privaten Antworten aus dieser Ansicht. Profil wechseln?',
    member: 'Fragen im Teamchat', explain: 'Mit Schreibzugriff kannst du eine Frage für den Owner markieren. Das Team sieht sie erst nach dem Senden. Die private Beratung bleibt beim Owner oder der Vertretung.',
    proposal: 'Vorschlag aus der Rücksprache mit dem Manager',
    leave: 'Private Entwürfe und Antworten gehen beim Wechsel verloren. Für laufende Anfragen wird ein Stopp angefordert. Ansicht verlassen?',
    start: 'Erste Aufgaben planen', question: 'Welche drei Aufgaben sollten wir zuerst angehen und wer könnte sie übernehmen? Unser Ziel ist ',
  },
  en: {
    go: 'Open in project', card: 'Open card', board: 'Board', activity: 'Updates and blockers',
    handoffs: 'Handoffs and specialist questions', agents: 'Specialist profiles', calendar: 'Calendar', decisions: 'Approvals',
    marked: 'Flagged questions in this topic', chat: 'Open team chat',
    change: 'Changing profiles clears private answers from this view. Change profile?',
    member: 'Questions in team chat', explain: 'If you can post in team chat, you can flag a question for the owner. The team sees it once you send it. Private advice stays with the owner or deputy.',
    proposal: 'Suggestion from a private manager discussion',
    leave: 'Leaving discards private drafts and replies and requests cancellation of active calls. Leave this view?',
    start: 'Plan the first tasks', question: 'Which three tasks should we tackle first and who could take them on? Our goal is ',
  },
  fr: {
    go: 'Ouvrir dans le projet', card: 'Ouvrir la carte', board: 'Tableau', activity: 'Actualités et blocages',
    handoffs: 'Relais et avis spécialisés', agents: 'Profils spécialisés', calendar: 'Calendrier', decisions: 'Approbations',
    marked: 'Questions signalées dans ce sujet', chat: 'Ouvrir la discussion',
    change: 'Changer de profil effacera les réponses privées de cette vue. Changer de profil ?',
    member: 'Questions dans la discussion', explain: 'Si vous pouvez écrire dans la discussion, vous pouvez signaler une question au propriétaire. L’équipe la verra après votre envoi. Les conseils privés restent chez le propriétaire ou son remplaçant.',
    proposal: 'Proposition issue d’un échange privé avec le gestionnaire',
    leave: 'Les brouillons et réponses privés seront perdus. L’arrêt des demandes en cours sera demandé. Quitter cette vue ?',
    start: 'Planifier les premières tâches', question: 'Quelles sont nos trois premières tâches et qui pourrait les réaliser ? Notre objectif est de ',
  },
  'zh-CN': {
    go: '在项目中打开', card: '打开卡片', board: '看板', activity: '动态和阻碍',
    handoffs: '交接和专家咨询', agents: '专家配置', calendar: '日历', decisions: '审批',
    marked: '本话题中已标记的问题', chat: '打开团队聊天',
    change: '切换配置后，此视图中的私人回复将被清除。确定切换吗？',
    member: '团队聊天中的问题', explain: '如果你有发言权限，可以为所有者标记问题。发送后团队才能看到。私人咨询仅供所有者或代理人本人查看。',
    proposal: '与管理器私下讨论后的建议',
    leave: '离开后将丢失私人草稿和回复，并尝试停止正在进行的请求。要离开吗？',
    start: '规划首批任务', question: '我们应该先做哪三项任务，谁可以负责？我们的目标是',
  },
  ru: {
    go: 'Открыть в проекте', card: 'Открыть карточку', board: 'Доска', activity: 'События и препятствия',
    handoffs: 'Передача работы и вопросы специалистам', agents: 'Профили специалистов', calendar: 'Календарь', decisions: 'Согласования',
    marked: 'Отмеченные вопросы в этой теме', chat: 'Открыть чат команды',
    change: 'При смене профиля личные ответы будут удалены из этого окна. Сменить профиль?',
    member: 'Вопросы в чате команды', explain: 'Если у вас есть право писать в чат, можно отметить вопрос для владельца. Команда увидит его только после отправки. Личная консультация доступна только владельцу или его заместителю.',
    proposal: 'Предложение по итогам личного обсуждения с менеджером',
    leave: 'Личные черновики и ответы будут потеряны. Для активных запросов будет запрошена отмена. Выйти?',
    start: 'Спланировать первые задачи', question: 'Какие три задачи взять в первую очередь и кто мог бы их выполнить? Наша цель — ',
  },
};

export type ManagerDestination = 'board' | 'activity' | 'handoffs' | 'agents' | 'calendar' | 'decisions';
export type ManagerNavigate = (destination: ManagerDestination, scope: DeviceManagerScope) => void;

// Only navigation and the authenticated scope cross this boundary. Private text never does.
export function ManagerNavigation({ scope, navigate, manager, decisions, topic, openCard, blocked, handoffs }: {
  scope: DeviceManagerScope; navigate: ManagerNavigate; manager: boolean; decisions: boolean;
  topic?: string | null; openCard?: (id: string) => void; blocked?: boolean; handoffs?: boolean;
}) {
  const t = managerEntry[useUiLanguage()];
  const routes: ManagerDestination[] = ['board', 'activity'];
  if (manager) {
    if (handoffs && typeof window.studio.deviceManagerFollowup === 'function') routes.push('handoffs');
    routes.push('agents');
  }
  routes.push('calendar');
  if (decisions) routes.push('decisions');
  return <select value="" className="manager-navigation" aria-label={t.go} disabled={blocked}
    onChange={event => {
      const value = event.currentTarget.value;
      if (value === 'card' && topic) openCard?.(topic);
      const destination = routes.find(key => key === value);
      if (destination) navigate(destination, scope);
    }}>
    <option value="" disabled>{t.go} …</option>
    {topic && openCard && <option value="card">{t.card}</option>}
    {routes.map(key => <option key={key} value={key}>{t[key]}</option>)}
  </select>;
}
