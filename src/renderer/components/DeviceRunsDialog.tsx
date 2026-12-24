import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { DevicePaused, DeviceRunning, DeviceWaiting } from '../../shared/device-runs';
import { languageLocale, type LanguagePreference } from '../language';
import { useDeviceRuns } from '../useDeviceRuns';
import { AnswerPauseChoice, ResumePausedRun } from './AnswerPause';
import { answerPauseCopy } from './answer-pause-language';
import { LimitContinueChoice, limitReason, limitSummary, LimitWaitActions } from './UsageLimit';
import { usageLimitCopy } from './usage-limit-language';
import { cardTestText } from './card-test-language';
import { designCheckText } from './design-check-language';
import { deviceRunCopy } from './device-runs-language';
import { DeviceRunLimit } from './DeviceRunLimit';
import { LeftoverProcesses } from './LeftoverProcesses';

/** One recorded place in one local project. */
export interface DeviceRunTarget { kind: 'session' | 'card' | 'workflow' | 'queue' | 'question' | 'project'; projectId: string; sourceId: string }

export function DeviceRunsDialog({ language, onClose, onOpen }: {
  language: LanguagePreference; onClose: () => void; onOpen: (target: DeviceRunTarget) => void;
}) {
  const t = deviceRunCopy(language);
  const pause = answerPauseCopy(language);
  const limit = usageLimitCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const { overview, failed, accept, reload } = useDeviceRuns(5_000);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const time = (value: string) => {
    const date = new Date(value);
    const sameDay = date.toDateString() === new Date().toDateString();
    return <time dateTime={value}>{date.toLocaleString(languageLocale(language),
      sameDay ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' })}</time>;
  };
  const open = (label: string, title: string, target: DeviceRunTarget, primary = false) =>
    <button type="button" className={primary ? 'primary-button small' : 'secondary-button small'} aria-label={`${label}: ${title}`}
      onClick={() => onOpen(target)}>{label}</button>;
  const entry = (id: string, title: string, where: ReactNode, state: ReactNode, action: ReactNode) => <li key={id}>
    <div className="device-run-work"><strong>{title}</strong><small>{where}</small></div>
    <div className="device-run-state">{state}</div>
    {action}
  </li>;

  const running = (run: DeviceRunning) => {
    const title = run.title ?? t.memberRun;
    const own = run.kind === 'session';
    const review = run.kind === 'review';
    return entry(run.id, title,
      <>{[review ? run.look === 'npm' ? cardTestText.text(language, 'Test') : run.look === 'test' ? cardTestText.text(language, 'Testprüfung') : designCheckText.text(language, 'Designprüfung') : run.title && !own ? t.memberRun : null, run.projectName, run.agentName].filter(Boolean).join(' · ')}{own || review || run.projectName ? ' · ' : ''}{t.since} {time(run.startedAt)}</>,
      <>{run.stopping ? <span>{t.stopping}</span>
        : run.question ? <span className="device-run-attention">{t.question}, {t.since} {time(run.question.askedAt)}</span>
          : !own && !run.title ? <span>{t.memberHint}</span> : null}
      {own && !run.stopping ? <small>{run.lastOutputAt ? <>{t.output} {time(run.lastOutputAt)}</> : t.noOutput}{run.wait?.pauseAt ? <> · {pause.planned} {time(run.wait.pauseAt)}</> : null}</small> : null}
      {run.wait?.kept && !run.stopping ? <small>{pause.kept[run.wait.kept]}</small> : null}</>,
      review && run.title ? open(t.open, title, { kind: 'card', projectId: run.projectId, sourceId: run.cardId }) : !own ? null : run.question
        ? open(t.answer, title, { kind: 'question', projectId: run.projectId, sourceId: run.question.id }, true)
        : open(t.open, title, { kind: 'session', projectId: run.projectId, sourceId: run.id }));
  };
  const waiting = (item: DeviceWaiting) => entry(item.id, item.title, item.projectName,
    <><span>{item.detail && item.reason === 'prerequisite' ? item.detail : t.reasons[item.reason]}</span>
      {item.detail && item.reason !== 'prerequisite' ? <small>{item.detail}</small> : null}
      {item.position || item.since || item.behind ? <small>{[item.position ? t.place(item.position) : null, item.behind ? t.behind(item.behind) : null]
        .filter(Boolean).join(' · ')}{item.since ? <>{item.position || item.behind ? ' · ' : ''}{t.since} {time(item.since)}</> : null}</small> : null}</>,
    open(t.open, item.title, item.workflowId ? { kind: 'workflow', projectId: item.projectId, sourceId: item.workflowId }
      : { kind: 'queue', projectId: item.projectId, sourceId: item.projectId }));
  const paused = (item: DevicePaused) => {
    const title = item.title || item.projectName;
    const target: DeviceRunTarget = { kind: item.cardId ? 'card' : item.kind, projectId: item.projectId, sourceId: item.cardId ?? item.sourceId };
    return entry(item.id, title, <>{item.title ? `${item.projectName} · ` : ''}{t.since} {time(item.since)}</>,
      <><span className={item.reason === 'answer' || item.limit?.ask ? 'device-run-attention' : undefined}>{item.limit ? limitSummary(language, item.limit) : t.pauses[item.reason]}</span>{item.detail ? <small>{item.detail}</small> : null}
        {item.wait ? <small>{pause.pausedAfter(item.wait.minutes)}</small> : null}
        {item.limit?.ask ? <small>{limitReason(language, item.limit)}</small> : null}</>,
      item.limit ? <div className="limit-run-actions">
        <LimitWaitActions language={language} wait={item.limit} projectId={item.projectId} sessionId={item.sourceId} title={title} onDone={reload} />
        {open(t.open, title, target)}
      </div> : item.reason === 'answer' ? <div className="device-run-actions">
        <ResumePausedRun language={language} sessionId={item.sourceId} title={title} onResumed={reload} />
        {open(t.open, title, target)}
      </div> : open(t.open, title, target));
  };
  const section = (heading: string, count: number, rows: ReactNode) => count ? <section>
    <h3>{heading} <span>{count}</span></h3><ul>{rows}</ul></section> : null;

  return <dialog ref={dialog} className="device-runs" aria-labelledby="device-runs-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <div><h2 id="device-runs-heading">{t.title}</h2><p>{t.intro}</p></div>
      <button className="icon-button" type="button" aria-label={t.close} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="device-runs-body" aria-busy={!overview && !failed}>
      {failed && <p role="alert">{overview ? t.staleData : t.loadFailed}</p>}
      {overview && <>
        <div className="device-runs-limit">
          <div><strong role="status">{overview.limit === null ? t.unlimited(overview.occupied) : t.occupied(overview.occupied, overview.limit)}</strong>
            <p>{t.limitHint}</p></div>
          <div className="device-runs-choice"><span id="device-runs-limit-label">{t.limit}</span>
            <DeviceRunLimit language={language} overview={overview} onSaved={accept} labelledBy="device-runs-limit-label" /></div>
          <div><strong id="device-runs-pause-label">{pause.title}</strong><p>{pause.hint}</p></div>
          <AnswerPauseChoice language={language} overview={overview} onSaved={accept} labelledBy="device-runs-pause-label" />
          <div><strong>{limit.title}</strong><p id="device-runs-limit-continue">{limit.hint}</p></div>
          <LimitContinueChoice language={language} overview={overview} onSaved={accept} describedBy="device-runs-limit-continue" />
        </div>
        <LeftoverProcesses language={language} items={overview.leftovers} time={time} onEnded={accept} onReload={reload} />
        {section(t.running, overview.running.length, overview.running.map(running))}
        {section(t.waiting, overview.waiting.length, overview.waiting.map(waiting))}
        {section(t.paused, overview.paused.length + overview.morePaused, <>{overview.paused.map(paused)}
          {overview.morePaused ? <li className="device-runs-older">{t.older(overview.morePaused)}</li> : null}</>)}
        {!overview.running.length && !overview.waiting.length && !overview.paused.length && !overview.leftovers.length && <p className="device-runs-idle">{t.idle}</p>}
        {overview.projects.length > 0 && <section data-device-limits><h3>{t.limits}</h3><ul>
          {overview.projects.map(item => <li key={item.projectId}><strong>{item.projectName}</strong>
            <span>{t.atMost(item.effective.value)}</span><small>{t.sources[item.effective.source]} · {t.now(item.running)}</small></li>)}
        </ul></section>}
      </>}
    </div>
  </dialog>;
}
