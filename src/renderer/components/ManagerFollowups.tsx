import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { DeviceManagerSettings } from '../../shared/device-manager';
import { automaticDailyLimit, followupMinutes, type FollowupAction, type FollowupRole,
  type FollowupSource, type FollowupView } from '../../shared/manager-followup';
import { languageLocale } from '../language';
import { includeTokens } from '../token-usage';
import { withProgram } from './AgentIdentity';
import { useUiLanguage } from '../ui-language';
import { displayTokens } from './activity-language';
import { followupLabels } from './manager-followup-language';
import { remainingDelegations } from '../../shared/manager-delegation';
import { taskLabels } from './review-task-language';
import { ManagerReviewTask } from './ManagerReviewTask';
import { teamSpecialistFocus } from '../../shared/team-manager-specialists';
import { teamManagerText } from './team-manager-language';
import { SpecialistExchange } from './SpecialistExchange';
import './manager-followups.css';

type Props = {
  settings: DeviceManagerSettings;
  board: CollaborativeTeamBoard;
  members?: TeamProjectMember[];
  onOpenCard?: (cardId: string) => void;
  onPrivateAnswers?: (held: boolean) => void;
  onFocusHandoffs?: () => void;
  onOpenRun: (cardId: string, runId: string) => void;
  onBudget: (attempts: number, delegation?: DeviceManagerSettings['delegation']) => void;
  onBusy: (busy: boolean) => void;
};

export function ManagerFollowups({ settings, board, members = [], onOpenRun, onOpenCard, onBudget, onBusy, onPrivateAnswers, onFocusHandoffs }: Props) {
  const language = useUiLanguage();
  const t = followupLabels(language);
  const task = taskLabels(language);
  const time = (at: string | number) => new Date(at).toLocaleTimeString(languageLocale(language), { timeStyle: 'medium' });
  const [viewId] = useState(() => crypto.randomUUID());
  const { workspaceId, memberId, projectId } = settings;
  const scope = { workspaceId, memberId, projectId, viewId };
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<FollowupView>();
  const [busy, setBusy] = useState<FollowupAction['action']>();
  const [ended, setEnded] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [drafting, setDrafting] = useState<string>();
  const [closing, setClosing] = useState(false);
  const [role, setRole] = useState<FollowupRole>();
  const [count, setCount] = useState<1 | 2>();
  const generation = useRef(0);
  const pending = useRef(false);
  const last = useRef(0);
  const active = view?.window;
  const valid = (source: FollowupSource) => board.cards.some(card => card.id === source.cardId &&
    card.revision === source.revision && card.title === source.title && !card.memberRun && !card.runningSince && !card.completedAt) &&
    Date.parse(board.observedAt) - Date.parse(source.occurredAt) <= followupMinutes * 60_000;
  const offers = view?.offers.filter(valid) ?? [];
  const opinions = view?.opinions.filter(valid) ?? [];
  const held = !!opinions.length;
  const canSuspend = useRef(false);
  canSuspend.current = held && !active && (!busy || busy === 'inspect' || suspended);
  const locked = Boolean(active || busy === 'ask' || busy === 'arm' || held);
  useLayoutEffect(() => {
    onPrivateAnswers?.(held);
    return () => onPrivateAnswers?.(false);
  }, [held, onPrivateAnswers]);
  useLayoutEffect(() => {
    if (drafting && !opinions.some(item => item.runId === drafting)) setDrafting(undefined);
  }, [drafting, opinions]);
  useLayoutEffect(() => {
    onBusy(locked);
    return () => onBusy(false);
  }, [locked, onBusy]);

  function stop(close = false) {
    ++generation.current;
    pending.current = false;
    setSuspended(false);
    setBusy(undefined); setView(undefined); setEnded(!close);
    setDrafting(undefined); setClosing(false);
    setRole(undefined); setCount(undefined);
    if (close) setOpen(false);
    if (!close) void window.studio.deviceManagerFollowup({ ...scope, action: 'stop' }).catch(() => undefined);
  }

  async function send(action: FollowupAction) {
    if (pending.current || document.hidden || (suspended && action.action !== 'inspect')) return;
    pending.current = true;
    const token = ++generation.current;
    setBusy(action.action); setEnded(false);
    try {
      const current = await window.studio.deviceManagerFollowup({ ...scope, ...action });
      if (token !== generation.current) return;
      if (!current || current.viewId !== viewId || current.workspaceId !== workspaceId || current.projectId !== projectId ||
        current.memberId !== memberId || current.managerId !== settings.agentId || current.managerRevision !== settings.revision ||
        current.assignmentId !== settings.deputy?.id || current.assignmentRevision !== settings.assignmentRevision) throw Error();
      if (suspended && current.window) throw Error();
      setView(current); setSuspended(false);
      onBudget(current.attempts, current.delegation);
      last.current = Date.now();
      if (!current.window) { setRole(undefined); setCount(undefined); }
    } catch { if (token === generation.current) stop(); }
    finally { if (token === generation.current) { pending.current = false; setBusy(undefined); } }
  }

  useLayoutEffect(() => {
    if (!open) return;
    const leave = () => {
      if (!canSuspend.current) { stop(); return; }
      const token = ++generation.current;
      pending.current = true;
      setBusy('suspend'); setSuspended(true); setClosing(false);
      setRole(undefined); setCount(undefined);
      void window.studio.deviceManagerFollowup({ ...scope, action: 'suspend' }).then(() => {
        if (token === generation.current) { pending.current = false; setBusy(undefined); }
      }).catch(() => { if (token === generation.current) stop(); });
    };
    const hidden = () => { if (document.hidden) leave(); };
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      ++generation.current;
      window.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', hidden);
      void window.studio.deviceManagerFollowup({ ...scope, action: 'stop' }).catch(() => undefined);
    };
  }, [open, viewId]);

  // Piggyback on authenticated board reads. No unattended scheduler, replay or resume.
  useEffect(() => {
    if (!active || pending.current || Date.now() - last.current < 10_000) return;
    void send({ action: 'poll', permit: active.permit });
  }, [board.observedAt, active?.permit]);
  // A chat shortcut can open the same inspection as the disclosure button, never arm a window.
  useEffect(() => {
    if (!onFocusHandoffs || document.hidden) return;
    toggle.current?.focus();
    onFocusHandoffs();
    if (!open && !pending.current) { setOpen(true); void send({ action: 'inspect' }); }
  }, [onFocusHandoffs, open]);
  useEffect(() => {
    if (!view || suspended) return;
    const remaining = active ? active.expiresAt - Date.now() : 60_000;
    const timer = setTimeout(() => {
      if (held && !pending.current && !drafting) void send({ action: 'inspect' });
      else if (active) stop();
      else if (drafting) return;
      else if (!pending.current) { setView(undefined); setRole(undefined); setCount(undefined); }
    }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [view, held, drafting, suspended]);
  const left = view ? view.limit - view.attempts : 0;
  const permissions = view?.delegation;
  const auto = view ? Math.min(left, automaticDailyLimit - view.automaticAttempts, remainingDelegations(permissions)) : 0;
  const allowed = view?.profiles.filter(profile => permissions?.policy?.actions.includes('handoff') &&
    permissions.policy.roles.includes(profile.role)) ?? [];
  const recheck = view?.recheck;
  const reviewer = allowed.find(profile => profile.role === recheck?.role);
  const expiring = !!settings.deputy && settings.deputy.expiresAt < Date.now() + followupMinutes * 60_000;
  function source(item: FollowupSource) {
    return <>
      <strong><bdi>{item.title}</bdi> · {t(item.focus)}</strong>
      <p>{t(item.trigger === 'title' ? 'cardTitle' : 'label')} · {t('revision')} {item.revision} · Review
        {item.grouped && ' · ' + t('group')} · #{item.sequence} · {time(item.occurredAt)}
        {' '}<button className="text-button" type="button" disabled={!!busy || !!drafting}
          onClick={() => onOpenRun(item.cardId, item.runId)}>{t('open')} #{item.runId.slice(0, 8)}</button></p>
    </>;
  }
  return <section className="manager-followups" aria-label={t('title')}>
    <button ref={toggle} className="text-button" type="button" aria-expanded={open} onClick={() => {
      if (open && held) setClosing(value => !value);
      else if (open) stop(true);
      else { setOpen(true); void send({ action: 'inspect' }); }
    }}>{open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}{t('title')}</button>
    {open && <>
      {closing && held && <div>
        <p>{task('leave')}</p>
        <button type="button" className="secondary-button small" onClick={() => stop(true)}>{task('close')}</button>
        <button type="button" className="text-button" onClick={() => setClosing(false)}>{t('cancel')}</button>
      </div>}
      {ended && <p role="status">{t('ended')}</p>}
      {busy && <p role="status">{t(busy === 'ask' ? 'running' : 'pending')}</p>}
      {suspended && !busy && <button className="secondary-button small" type="button"
        onClick={() => void send({ action: 'inspect' })}>{task('resume')}</button>}
      {!suspended && (active || busy) && <div>
        {active && <strong>{t(active.role)} · {active.remaining} {t('remaining')} {time(active.expiresAt)}</strong>}
        {active?.taskId && <p>{t('recheck')} · <bdi>{board.cards.find(card => card.id === active.taskId)?.title}</bdi></p>}
        {active && held && !busy ? <button className="secondary-button small" type="button"
          onClick={() => void send({ action: 'inspect' })}>{task('stop')}</button>
          : <button className="secondary-button small" type="button" onClick={() => stop()}>{t('stop')}</button>}
      </div>}
      {view && <>
        {!suspended && <>
          <p>{t('scope')}</p>
          <p>{t('quota')} · {view.attempts}/{view.limit} {t('all')} · {t('auto')} {view.automaticAttempts}/{automaticDailyLimit}</p>
        </>}
        {!view.profiles.length ? <p>{t('configure')}</p> : <>
          {!suspended && <>
            {view.profiles.map(profile => <div key={profile.role}>
              <strong>{t(profile.role)} · <bdi>{withProgram(profile.name, profile.kind, language)}</bdi>{profile.model && ' · ' + profile.model}</strong>
              {profile.criteria.map(line => <small key={line} dir="auto">{line}</small>)}
              {profile.guidance && <small dir="auto">{profile.guidance}</small>}
            </div>)}
            <p>{t('warning')}</p>
            {!offers.length && !opinions.length && !active && <p>{t('empty')} {t('route')}</p>}
            {held && <p>{task('hold')}</p>}
          </>}
          {opinions.map(item => <article key={item.runId} hidden={suspended}>
            {!suspended && <>
              {source(item)}
              {item.recheckOf && <p>{t('recheckOf')} #{item.recheckOf.slice(0, 8)}</p>}
              <p>{t(item.role)} · <bdi>{view.profiles.find(p => p.role === item.role)?.name}</bdi>
                {item.automatic && ' · ' + t('automatic')} · {time(item.finishedAt)} · {displayTokens(includeTokens(undefined, item.tokens), 1, language)}</p>
              <SpecialistExchange requester={teamManagerText[language].teamManager}
                assignment={teamSpecialistFocus[item.focus].task} reply={item} />
              <small>{task('until')} {time(Date.parse(item.occurredAt) + followupMinutes * 60_000)}</small>
            </>}
            {!active && <ManagerReviewTask scope={scope} answer={item} board={board} members={members} onOpenCard={onOpenCard}
              suspended={suspended} editing={drafting === item.runId} choose={setDrafting} blocked={!!busy || (!!drafting && drafting !== item.runId)} />}
            {!active && !suspended && !drafting && recheck && reviewer && recheck.sourceRunId === item.runId &&
              reviewer.role === item.role && auto > 0 && !!permissions?.policy?.repeats && recheck.expiresAt > Date.now() &&
              board.cards.some(card => card.id === recheck.taskId && card.title === recheck.title &&
                card.reviewSource?.runId === item.runId && !card.memberRun && !card.runningSince && !card.completedAt) &&
              <div>
                <p><bdi>{recheck.title}</bdi> · <bdi>{reviewer.name}</bdi> · {t('cost')} · {permissions.policy.seconds} s</p>
                <p>{t('recheckTerms')} {time(recheck.expiresAt)}</p>
                <button type="button" className="secondary-button small" disabled={!!busy}
                  onClick={() => void send({ action: 'arm', approval: recheck.approval, taskId: recheck.taskId,
                    confirmed: true, role: item.role, minutes: followupMinutes, attempts: 1 })}>{t('recheck')}</button>
              </div>}
          </article>)}
          {!suspended && !drafting && offers.map(item => <article key={item.approval}>
            {source(item)}
            <button type="button" className="secondary-button small" disabled={!!busy || left < 1}
              onClick={() => void send({ action: 'ask', approval: item.approval, confirmed: true })}>
              {t('ask')} <bdi>{view.profiles.find(p => p.role === item.role)?.name}</bdi> · {t('cost')}
            </button>
          </article>)}
          {!suspended && !active && auto > 0 && expiring && <p>{t('expiry')}</p>}
          {!suspended && !active && auto > 0 && !expiring && !drafting && view.approval && allowed.length > 0 && <details>
            <summary>{t('rule')}</summary>
            <p>{t('terms')}</p>
            <div>
              <label>{t('role')}<select value={role ?? ''} disabled={!!busy}
                onChange={event => setRole(event.target.value as FollowupRole || undefined)}>
                <option value="">{t('choose')}</option>
                {allowed.map(profile => <option key={profile.role} value={profile.role}>
                  {t(profile.role)} · {profile.name}</option>)}
              </select></label>
              <label>{t('count')}<select value={count ?? ''} disabled={!!busy}
                onChange={event => setCount(event.target.value ? Number(event.target.value) as 1 | 2 : undefined)}>
                <option value="">{t('choose')}</option><option value="1">1</option>
                {auto >= 2 && <option value="2">2</option>}
              </select></label>
              <button type="button" className="secondary-button small" disabled={!!busy || !role || !count || count > auto}
                onClick={() => { if (role && count && view.approval) void send({ action: 'arm', approval: view.approval,
                  minutes: followupMinutes, role, attempts: count, confirmed: true }); }}>{t('confirm')}</button>
            </div>
          </details>}
        </>}
      </>}
      {!suspended && !active && !busy && !drafting && <button className="text-button" type="button" onClick={() => void send({ action: 'inspect' })}>
        {t('refresh')}</button>}
    </>}
  </section>;
}
