import type { DeviceManagerCard } from '../shared/device-manager-cli';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import type { TeamSpecialistPlan, TeamSpecialistReason, TeamSpecialistRole, TeamSpecialistTask } from '../shared/team-manager-specialists';
import type { AgentPreset } from '../shared/types';
import type { CollaborativeTeamBoard, TeamProjectMember } from './team-remote-client';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { isVisualReviewer } from './visual-review-cli';

type Card = CollaborativeTeamBoard['cards'][number];
type Profile = { agent: AgentPreset; plan: TeamSpecialistPlan };
const roles = ['design', 'disclosure'] as const;

// Signals select a planning question, never a defect or a passing test. Do not search drafts or raw descriptions.
const signals: Record<TeamSpecialistRole, RegExp> = {
  design: /(?:^|[^\p{L}\p{N}])(?:ui|ux|design|layout|dialog|navigation|barrierefrei\p{L}*|kontrast|oberfläche|lesbarkeit|tastatur\p{L}*|responsive|accessibility|a11y|screenreader|interface utilisateur|accessibilité|интерфейс|дизайн)(?![\p{L}\p{N}])|界面|设计|无障碍/iu,
  disclosure: /(?:^|[^\p{L}\p{N}])(?:sicherheit|security|datenschutz|privacy|anmeldung|login|zugriff\p{L}*|berechtigung\p{L}*|rechte|auth|oauth|mfa|totp|authentifi\p{L}*|autorisierung|verschlüsselung|authentication|authorization|permissions?|credentials?|sécurité|confidentialité|безопасность|доступ)(?![\p{L}\p{N}])|隐私|安全|权限|登录/iu,
};

// A feature such as "Login" in a progress question is not a request for a security assessment.
const interests: Record<TeamSpecialistRole, RegExp> = {
  design: /(?:^|[^\p{L}])(?:ux|design|bedien\p{L}*|barrierefrei\p{L}*|lesbar\p{L}*|kontrast\p{L}*|tastatur\p{L}*|accessibility|a11y|keyboard|contrast|accessibilité|дизайн)(?!\p{L})|设计|无障碍/iu,
  disclosure: /(?:^|[^\p{L}])(?:sicher\p{L}*|datenschutz\p{L}*|zugriff\p{L}*|berechtigung\p{L}*|personenbezogen\p{L}*|security|secure|permissions?|privacy|sécurité|безопасность)(?!\p{L})|隐私|安全|权限/iu,
};
const requestReview = /(?:^|[^\p{L}])(?:prüf\p{L}*|abnahme\p{L}*|risik\p{L}*|blocker|review|risks?|approval|risques?|приёмка)(?!\p{L})|验收|风险/iu;
const progressQuestion = /(?:^|[^\p{L}])(?:status|stand|wie weit|fertig|wann|termin|fortschritt|deadline|when|progress|avancement|статус)(?!\p{L})|进度/iu;
const normalize = (text: string) => ' ' + text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

function reviewFocus(role: TeamSpecialistRole, question: string): TeamSpecialistTask['focus'] {
  if (role === 'design') {
    if (/tastatur|keyboard|fokus|clavier|键盘|клавиатур/u.test(question)) return 'keyboard';
    if (/kontrast|contrast|lesbar|对比度|контраст/u.test(question)) return 'legibility';
  } else {
    if (/zugriff|berechtigung|permission|access\b|权限|доступ/u.test(question)) return 'access';
    if (/personenbezogen|personal data|datenschutz|privacy|隐私/u.test(question)) return 'data';
  }
}

/** Match locally. A completed run can send a fixed topic, never a member's title or label. */
export function completionFocus(role: TeamSpecialistRole, title: string, labels: string[] = []) {
  const field = [title, ...labels].find(value => signals[role].test(value.normalize('NFKC')));
  if (!field) return;
  const focus = reviewFocus(role, normalize(field)) ?? (role === 'design' ? 'legibility' : 'access');
  return { focus, trigger: field === title ? 'title' as const : 'label' as const };
}

export function specialistStep(card: Card, group?: TeamManagerGroupStatus): TeamSpecialistTask['blocker'] {
  if (card.runGate?.canStart === false) return 'prerequisite';
  if (group && (group.stale || group.expectedCards[card.id] !== card.revision)) return 'changed';
  if (card.coordination?.openQuestions) return 'question';
  if (group?.state === 'failed' || group?.state === 'blocked') return group.state;
  if (card.runningSince || card.memberRun || group?.state === 'running') return 'running';
  if (group?.state === 'unchecked' || (group?.state === 'passed' && !group.combinedTest)) return 'unverified';
  return 'planning';
}

/** Choose one current source per discipline. A named card outranks a blocker, then keep board order. */
export function planTeamSpecialists(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview,
  roster: TeamProjectMember[], cards: DeviceManagerCard[], question: string, manager: AgentPreset,
  agents: AgentPreset[], truncated: boolean, topicId?: string, preferences: import('../shared/review-skills').ReviewerPreference = {},
  selectedTopic?: 'coordination' | TeamSpecialistRole): Profile[] {
  const available = agents.filter(isVisualReviewer);
  const groups = new Map(overview.groups.flatMap(group => group.cardIds.map(id => [id, group] as const)));
  const normalized = normalize(question);
  const requested = roles.filter(role => interests[role].test(normalized));
  const candidates = cards.flatMap(row => {
    const card = board.cards[row.number - 1];
    if (!card || card.completedAt || obviousTerminalColumnName(row.column)) return [];
    const group = groups.get(card.id);
    const blocker = specialistStep(card, group);
    const title = normalize(row.title);
    const named = topicId ? card.id === topicId :
      title.trim().length >= 3 && !row.title.includes('[…]') && !row.title.endsWith('…') && normalized.includes(title);
    const rank = (named ? 4 : 0) + (blocker === 'planning' ? 0 : blocker === 'running' ? 1 : 2);
    return [{ card, row, blocker, rank, named }];
  }).sort((a, b) => b.rank - a.rank);
  const named = candidates.filter(item => item.named);
  return roles.flatMap(role => {
    if (selectedTopic && selectedTopic !== role) return [];
    const matches = (text: string) => signals[role].test(text.normalize('NFKC'));
    const interested = requested.includes(role);
    const eligible = candidates.filter(({ card, row, named }) =>
      matches(row.title) || card.labels?.some(matches) || (interested && named));
    const item = selectedTopic ? named.find(candidate => candidate.card.id === topicId) : eligible[0];
    if (!item) return [];
    const { card, row, blocker } = item;
    const focus = reviewFocus(role, normalized);
    const task: TeamSpecialistTask = { role, title: row.title, activity: row.activity, blocker,
      trigger: matches(row.title) ? 'title' : card.labels?.some(matches) ? 'label' : 'question',
      ...(focus ? { focus } : {}) };
    const eligibleProfiles = available.filter(candidate => candidate.id !== manager.id &&
      candidate.role === (role === 'design' ? 'design' : 'review'));
    // Never charge another profile when a chosen specialist disappeared or several could respond.
    const preferred = preferences[role];
    const agent = (preferred === undefined ? eligibleProfiles.length === 1 ? eligibleProfiles[0] : undefined
      : eligibleProfiles.find(candidate => candidate.id === preferred)) ?? manager;
    if (selectedTopic && agent.id === manager.id) return [];
    let automaticReason: TeamSpecialistReason | undefined;
    // Automatic routing never guesses a source, silently substitutes the manager or interprets a suggestion as consent.
    const review = requestReview.test(normalized);
    if (!selectedTopic && !truncated && agent.id !== manager.id && (!progressQuestion.test(normalized) || review) &&
      (interested || (!requested.length && review))) {
      if (item.named && named.length === 1) {
        if (!topicId) automaticReason = 'named';
        else if (interested || ['prerequisite', 'question', 'failed', 'blocked'].includes(blocker)) automaticReason = 'topic';
      }
      else if (!named.length && eligible.length === 1) {
        if (interested) automaticReason = 'unique';
        else if (['prerequisite', 'question', 'failed', 'blocked'].includes(blocker)) automaticReason = 'blocked';
      }
    }
    const prerequisiteId = card.runGate?.dependencies.find(dep => dep.status === 'blocked')?.prerequisiteCardId;
    const assignee = roster.find(person => person.id === card.assigneeMemberId)?.displayName ?? null;
    const reviewer = { name: agent.name, model: agent.model, managerProfile: agent.id === manager.id,
      ...(agent.id !== manager.id && (agent.role === 'design' || agent.role === 'review') ? { profileRole: agent.role } : {}) };
    return [{ agent, plan: { task, cardId: card.id, number: row.number, reviewer, assignee,
      cardRevision: card.revision, ...(card.memberRun ? { sourceRunId: card.memberRun.runId } : {}),
      ...(automaticReason ? { automaticReason } : {}),
      ...(prerequisiteId && board.cards.some(peer => peer.id === prerequisiteId) ? { prerequisiteId } : {}) } }];
  });
}
