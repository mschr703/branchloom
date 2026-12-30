import { useEffect, useState } from 'react';
import type { Session } from '../../shared/types';
import type { SessionRunEvidence } from '../../shared/session-evidence';
import { handoffLength, splitHandoff } from '../../shared/run-handoff';
import { handoffLabels, useHandoffText } from './run-handoff-language';
import { readableCardReply } from '../agent-run-reports';
import { useUiLanguage } from '../ui-language';
import { activityFormats, activityText } from './activity-language';
import { feedCopy } from './agent-feed-copy';
import { ModelAnswerText } from './ModelAnswerText';

type Report = Pick<SessionRunEvidence, 'finalMessage' | 'progressMessage' | 'handoffOpen' | 'fileCheckIssue' | 'recentEvents'>;

/** Read the selected local run only. Never infer a reply from terminal or log text. */
function useLocalReport({ projectId, cardId, id, state, exitCode, startedAt, endedAt }: Session) {
  const [report, setReport] = useState<Report>();
  useEffect(() => {
    let active = true, loading = false, again = false;
    let pending: number | undefined;
    const load = async () => {
      if (!active) return;
      if (loading) { again = true; return; }
      loading = true;
      try {
        const row = await window.studio.sessionRunEvidence({ projectId, sessionId: id, overviewCardId: cardId });
        if (!active) return;
        if (row?.projectId !== projectId || row.cardId !== cardId || row.sessionId !== id) {
          setReport({});
          return;
        }
        const closed = state === 'exited' && exitCode === 0 && endedAt && Date.parse(endedAt) >= Date.parse(startedAt);
        const structured = row.launch?.mode === 'one-shot' && row.launch.agentKind === 'codex';
        setReport({
          finalMessage: structured && closed ? row.finalMessage : undefined,
          progressMessage: structured && state === 'running' ? row.progressMessage : undefined,
          handoffOpen: structured && closed ? row.handoffOpen : undefined,
          fileCheckIssue: structured && closed ? row.fileCheckIssue : undefined,
          recentEvents: row.recentEvents,
        });
      } catch {
        if (active) setReport({});
      } finally {
        loading = false;
        if (active && again) { again = false; void load(); }
      }
    };
    void load();
    // A report may arrive just after the exit. A burst of output must never
    // cause a read per line. Older agents may only have timed updates.
    const unsubscribe = window.studio.onSessionEvent?.(e => {
      if (e.type !== 'evidence' || e.sessionId !== id || e.cardId !== cardId || pending !== undefined) return;
      pending = window.setTimeout(() => { pending = undefined; void load(); }, 350);
    });
    const timer = state === 'running' ? window.setInterval(() => { if (!document.hidden) void load(); }, 5000) : undefined;
    return () => { active = false; unsubscribe?.(); window.clearTimeout(pending); window.clearInterval(timer); };
  }, [projectId, cardId, id, state, exitCode, startedAt, endedAt]);
  return report;
}

export function ActivityRunOverview({ session, task }: { session: Session; task?: string }) {
  const language = useUiLanguage(), t = activityText[language], event = feedCopy(language);
  const report = useLocalReport(session);
  const running = session.state === 'running';
  const reply = running ? report?.progressMessage : report?.finalMessage;
  const handoffText = useHandoffText();
  const readable = readableCardReply(reply ?? null, language);
  // A run can finish with just its handoff. Keep the saved reply intact for history.
  const parsed = !running && readable ? splitHandoff(readable) : undefined;
  const notes = parsed && !parsed.rest && handoffLength(parsed.notes) ? parsed.notes : undefined;
  const message = notes ? notes.new : readable;
  const events = report?.recentEvents?.filter(item => Date.parse(item.at) >= Date.parse(session.startedAt)).slice(0, 4);
  const open = !running && (report?.handoffOpen || notes?.open);
  const body = task?.trim();
  return <section className="activity-run-overview" aria-label={t.overview} tabIndex={0}>
    {!running && report?.fileCheckIssue && <div>
      <h3>{t.fileCheck}</h3>
      <p role="status">{report.fileCheckIssue === 'start' ? t.unclearStart : t.missingComparison} {t.checkWholeCard}</p>
    </div>}
    {open && !message?.includes(open) && <div>
      <h3>{t.handoffOpen}</h3>
      <p aria-live="polite"><ModelAnswerText text={open} /></p>
    </div>}
    {message && <div>
      <h3>{running ? t.agentUpdate : event('report')}</h3>
      <p aria-live="polite"><ModelAnswerText text={message} /></p>
    </div>}
    {notes && (['checked', 'use'] as const).map(field => notes[field] && <div key={field}>
      <h3>{handoffText(handoffLabels[field])}</h3>
      <p><ModelAnswerText text={notes[field]} /></p>
    </div>)}
    {!message && !notes && !open && (!running || !events?.length) && <p role="status">{!report ? t.historyLoading : running ? t.noSteps : t.noReport}</p>}
    {!!events?.length && <div>
      <h3>{t.recentSteps}</h3>
      <ol>
        {events.map((item, index) => <li key={item.at + item.kind + index}>
          <time dateTime={item.at} title={activityFormats[language].fullTime.format(new Date(item.at))}>
            {activityFormats[language].eventTime.format(new Date(item.at))}
          </time>
          <span>{item.kind === 'command-finished' && item.result === 'failed' ? t.commandFailed :
            item.kind === 'file-change' && item.result === 'failed' ? t.changeFailed : event(item.kind)}</span>
        </li>)}
      </ol>
    </div>}
    {body && (body.length > 420 || body.split('\n').length > 5
      ? <details><summary>{t.currentTask}</summary><p>{body}</p></details>
      : <div><h3>{t.currentTask}</h3><p>{body}</p></div>)}
  </section>;
}
