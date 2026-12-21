import { ArrowUpRight } from 'lucide-react';
import type { TeamSpecialistOffer, TeamSpecialistPlan, TeamSpecialistReply } from '../../shared/team-manager-specialists';
import { teamSpecialistAssignment, teamSpecialistSteps } from '../../shared/team-manager-specialists';
import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { momentCopy } from './manager-moment-language';
import { SpecialistExchange } from './SpecialistExchange';

function Identity({ plan }: { plan: TeamSpecialistPlan }) {
  const t = teamManagerText[useUiLanguage()];
  return <span className="manager-review-identity">
    <strong>{plan.task.role === 'design' ? t.designReview : t.securityReview}</strong>
    <span><bdi>{plan.reviewer.name}</bdi> · {plan.reviewer.model ?? t.default}
      {plan.reviewer.managerProfile && <> · {t.sameProfile}</>}
      {plan.reviewer.profileRole && <> · {t.profileRole} {plan.reviewer.profileRole === 'design' ? 'Design' : 'Review'}</>}</span>
  </span>;
}

function Source({ plan }: { plan: TeamSpecialistPlan }) {
  const t = teamManagerText[useUiLanguage()];
  return <span className="manager-review-source">
    {plan.task.trigger === 'title' ? t.titleSignal : plan.task.trigger === 'label' ? t.labelSignal : t.questionSignal}
    {plan.cardRevision !== undefined && <> · {t.revision} {plan.cardRevision}</>}
    {plan.sourceRunId && <span title={plan.sourceRunId}> · {t.sourceRun} #{plan.sourceRunId.slice(0, 8)}</span>}
    {' · '}{plan.assignee ? <>{t.assignedTo} <bdi>{plan.assignee}</bdi></> : t.noAssignee}
  </span>;
}

type Choices = {
  delegationBlocked?: boolean;
  offers: TeamSpecialistOffer[];
  automatic: boolean;
  onAutomatic: (value: boolean) => void;
  selected: string[];
  change: (value: string[]) => void;
  disabled: boolean;
  remaining: number;
};

export function TeamSpecialistChoices({ offers, automatic, onAutomatic, selected, change, disabled, remaining, delegationBlocked }: Choices) {
  const language = useUiLanguage();
  const t = teamManagerText[language];
  const { label } = momentCopy(useUiLanguage());
  const routed = offers.filter(item => item.automaticReason);
  const count = 1 + (automatic ? routed.length : selected.length);
  const full = remaining <= count;
  const reason = { named: t.namedCard, unique: t.onlyMatch, blocked: t.blockerReview, topic: t.topicReason };
  return <fieldset className="manager-review-choices" disabled={disabled}>
    <legend>{t.specialists}</legend>
    <p>{t.specialistScope}</p>
    {offers.some(item => item.task.criteria?.length || item.task.guidance) && <p>{label('consent')}</p>}
    {routed.length ? <label>
      <input type="checkbox" checked={automatic} disabled={delegationBlocked || remaining < routed.length + 1}
        onChange={event => onAutomatic(event.currentTarget.checked)} />
      <span className="manager-review-body">
        <strong>{t.delegate}</strong>
        <span>{t.upTo} {routed.length + 1} {t.specialistCost}</span>
        {delegationBlocked && <span>{{
          de: 'Automatische Fachfragen pausieren. Prüfe die Projektgrenzen und offene Aufrufe.',
          en: 'Automatic consultations paused. Check project limits and pending calls.',
          fr: 'Consultations automatiques suspendues. Vérifiez les limites du projet et les appels en attente.',
          'zh-CN': '已暂停自动咨询。请检查项目限制和待处理的调用。',
          ru: 'Автоматические запросы приостановлены. Проверьте лимиты проекта и незавершённые вызовы.',
        }[language]}</span>}
      </span>
    </label> : <p>{t.manualReview}</p>}
    {offers.map(offer => {
      const { task, approval } = offer;
      const checked = automatic ? !!offer.automaticReason : selected.includes(approval);
      return <label key={task.role}>
        <input type="checkbox" checked={checked} disabled={automatic || (full && !checked)}
          onChange={event => change(event.currentTarget.checked
            ? [...selected, approval] : selected.filter(item => item !== approval))} />
        <span className="manager-review-body">
          <Identity plan={offer} />
          <span>#{offer.number} · <bdi>{task.title}</bdi></span>
          <Source plan={offer} />
          {offer.automaticReason && <span>{reason[offer.automaticReason]}</span>}
          <span lang="de">{teamSpecialistAssignment(task)}</span>
          {task.guidance && <small dir="auto">{task.guidance}</small>}
          {!!task.criteria?.length && <span className="manager-skill-criteria">
            <strong>{label('criteria')} · {task.criteria.length}</strong>
            {task.criteria.map(text => <span key={text} dir="auto">{text}</span>)}
          </span>}
          <span lang="de">{task.activity} · {teamSpecialistSteps[task.blocker]}</span>
        </span>
      </label>;
    })}
    <p role="status">{count === 1 ? t.managerOnly : count + ' ' + t.specialistCost}
      {!automatic && full && selected.length < offers.length && <> · {t.specialistLimit}</>}</p>
  </fieldset>;
}

type Results = {
  replies: TeamSpecialistReply[];
  disabled: boolean;
  topicCardId?: string | null;
  onOpenCard?: (id: string) => void;
  onPrepareReply?: (draft: string) => void;
};

export function TeamSpecialistResults({ replies, disabled, topicCardId, onOpenCard, onPrepareReply }: Results) {
  const t = teamManagerText[useUiLanguage()];
  return <section className="manager-review-results" aria-label={t.specialists}>
    {replies.map(reply => <div key={reply.task.role} className="manager-review-body">
      <Identity plan={reply} />
      <div className="device-manager-sources">
        {onOpenCard ? <button className="text-button" type="button" disabled={disabled}
          onClick={() => onOpenCard(reply.cardId)}><bdi>{reply.task.title}</bdi><ArrowUpRight size={14} aria-hidden /></button>
          : <bdi>{reply.task.title}</bdi>}
        <Source plan={reply} />
      </div>
      {reply.requestId && reply.finishedAt && <p title={reply.requestId}>{t.request} #{reply.requestId.slice(0, 8)}
        {' · '}<time dateTime={reply.finishedAt}>{new Date(reply.finishedAt).toLocaleString()}</time></p>}
      <SpecialistExchange requester={t.teamManager} assignment={teamSpecialistAssignment(reply.task)} reply={reply} />
      {reply.task.criteria?.map(text => <small key={text} dir="auto">+ {text}</small>)}
      {reply.task.guidance && <small dir="auto">{reply.task.guidance}</small>}
      <p lang="de">{teamSpecialistSteps[reply.task.blocker]}</p>
      <div className="device-manager-sources">
        {onOpenCard && reply.prerequisiteId && <button className="text-button" type="button" disabled={disabled}
          onClick={() => onOpenCard(reply.prerequisiteId!)}>{t.prerequisite}<ArrowUpRight size={14} aria-hidden /></button>}
        {onPrepareReply && (!topicCardId || topicCardId === reply.cardId) && <button className="text-button"
          type="button" disabled={disabled} onClick={() => onPrepareReply(reply.task.title + ' · ' + reply.question)}>
          {t.prepareSpecialist}
        </button>}
      </div>
    </div>)}
    <p>{t.specialistAdvisory}</p>
  </section>;
}
