import { useEffect, useRef, useState } from 'react';
import type { DeviceRunOverview } from '../../shared/device-runs';
import type { ProjectSnapshot, Session } from '../../shared/types';
import { terminalSetup } from '../../shared/claude-setup';
import { CONTINUE_GRACE, type LimitWait } from '../../shared/usage-limit';
import { boardLabels } from '../board-language';
import { notifyInboxChanged } from '../decision-navigation';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useKeptFocus } from '../use-kept-focus';
import { useDeviceRuns } from '../useDeviceRuns';
import { answerPauseCopy } from './answer-pause-language';
import { SettingSwitch } from './SettingRows';
import { standstillName } from './standstill-language';
import { limitTime, usageLimitCopy } from './usage-limit-language';
import './usage-limit.css';

/** One line for places without room for buttons. */
export function limitSummary(language: LanguagePreference, wait: LimitWait): string {
  const t = usageLimitCopy(language);
  return wait.waitsForSlot ? t.slot : wait.resumeAt ? t.continues(limitTime(language, wait.resumeAt)) : t.needsYou;
}

/** What follows, where it is already said that the limit is reached. */
export function limitNext(language: LanguagePreference, wait: LimitWait): string {
  return wait.ask ? usageLimitCopy(language).asks[wait.ask].replace('{program}', wait.program) : limitSummary(language, wait);
}

/** The state word of a run that does not get on by itself: this app ended it without a result, Claude Code asks something first, or nothing shows that it gets anywhere. Null for every other run. */
export function heldRunLabel(language: LanguagePreference, session: Session): string | null {
  if (session.state === 'running') return terminalSetup(session) ? boardLabels(language)('waitingForYou') : session.standstill ? standstillName(language, session.standstill) : null;
  return session.limitWait ? usageLimitCopy(language).reached : session.answerPausedAt ? answerPauseCopy(language).paused : null;
}

const ahead = (value: string | null): value is string => value !== null && Date.parse(value) > Date.now();

export function limitReason(language: LanguagePreference, wait: LimitWait): string {
  const t = usageLimitCopy(language);
  const named = (text: string) => text.replace('{program}', wait.program);
  if (!wait.ask) return named(t.saved);
  return [named(t.asks[wait.ask]), wait.detail && shownFailure(language, wait.detail), ahead(wait.resetsAt) && t.free(limitTime(language, wait.resetsAt))].filter(Boolean).join(' ');
}

/** State and reason in one paragraph. */
export function limitDescription(language: LanguagePreference, wait: LimitWait): string {
  return limitSummary(language, wait) + (language === 'zh-CN' ? '。' : '. ') + limitReason(language, wait);
}

/** The continuation is planned. The person can start it earlier, agree to it, or call it off. */
export function LimitWaitActions({ language, wait, projectId, sessionId, title, onDone }: {
  language: LanguagePreference; wait: LimitWait; projectId: string; sessionId: string; title: string; onDone: () => void | Promise<unknown>;
}) {
  const t = usageLimitCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const surroundings = useRef<HTMLElement | null>(null);
  useKeptFocus(surroundings);
  async function run(action: () => Promise<unknown>, from: HTMLElement) {
    surroundings.current = from.closest<HTMLElement>('[role="dialog"]');
    setBusy(true); setError('');
    try { await action(); notifyInboxChanged(); await onDone(); }
    catch (reason) { setError(`${t.failed} ${shownFailure(language, reason)}`); }
    finally { setBusy(false); }
  }
  const button = (label: string, kind: 'primary' | 'secondary', action: () => Promise<unknown>, hint?: string) =>
    <button type="button" className={`${kind}-button small`} disabled={busy} title={hint} aria-label={`${label}: ${title}`} onClick={event => void run(action, event.currentTarget)}>{label}</button>;
  const plan = !wait.resumeAt && ahead(wait.resetsAt) ? wait.resetsAt : null;
  return <>
    {plan ? button(t.plan(limitTime(language, new Date(Date.parse(plan) + CONTINUE_GRACE).toISOString())), 'primary', () => window.studio.planLimitContinue({ projectId, sessionId })) : null}
    {wait.waitsForSlot ? null : button(t.now, wait.resumeAt || plan ? 'secondary' : 'primary', () => window.studio.resumeCodexSession({ sessionId }))}
    {button(t.end, 'secondary', () => window.studio.endLimitWait({ projectId, sessionId }), t.endHint)}
    {error && <p className="usage-limit-error" role="alert">{error}</p>}
  </>;
}

/** State, reason and choices of one waiting run. */
export function LimitWaitPanel(props: Parameters<typeof LimitWaitActions>[0]) {
  return <div className="usage-limit-wait">
    <strong>{limitSummary(props.language, props.wait)}</strong>
    <p>{limitReason(props.language, props.wait)}</p>
    <div><LimitWaitActions {...props} /></div>
  </div>;
}

export function LimitContinueChoice({ language, overview, onSaved }: {
  language: LanguagePreference; overview: DeviceRunOverview | null; onSaved: (next: DeviceRunOverview) => void;
}) {
  const t = usageLimitCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(enabled: boolean) {
    setBusy(true); setError('');
    try { onSaved(await window.studio.setLimitContinue({ enabled })); }
    catch (reason) { setError(`${t.saveFailed} ${shownFailure(language, reason)}`); }
    finally { setBusy(false); }
  }
  return <div className="limit-continue-settings">
    <SettingSwitch label={t.title} hint={t.hint} checked={overview?.limitContinue ?? true} disabled={busy || !overview} onChange={enabled => void save(enabled)} />
    {error && <p role="alert">{error}</p>}
  </div>;
}

/** Only the limits of these programs are known here. */
export function limitedProgramAtWork(snapshot: Pick<ProjectSnapshot, 'sessions' | 'agents'> | null): boolean {
  return !!snapshot && snapshot.sessions.some(session => session.limitWait
    || session.state === 'running' && snapshot.agents.some(agent => agent.id === session.agentId && (agent.kind === 'codex' || agent.kind === 'claude')));
}

const SEEN = 'branchloom:limit-continue-notice:seen';
function seen(): boolean {
  // Without storage the notice would come back with every start.
  try { return localStorage.getItem(SEEN) !== null; } catch { return true; }
}

/** The continuation is on without being asked for, so it is pointed out once, when it can matter for the first time. */
export function LimitContinueNotice({ language, active }: { language: LanguagePreference; active: boolean }) {
  const [open, setOpen] = useState(() => !seen());
  // Once shown it waits for an answer. Coming and going with every run would move the whole page each time.
  const [shown, setShown] = useState(active);
  if (active && !shown) setShown(true);
  return shown && open ? <LimitContinueNoticeRow language={language} onSeen={() => {
    try { localStorage.setItem(SEEN, '1'); } catch { /* It is only shown again after the next start. */ }
    setOpen(false);
  }} /> : null;
}

function LimitContinueNoticeRow({ language, onSeen }: { language: LanguagePreference; onSeen: () => void }) {
  const t = usageLimitCopy(language);
  const { overview, accept } = useDeviceRuns();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const off = overview?.limitContinue === false;
  // Somebody who already chose needs no notice.
  useEffect(() => { if (off) onSeen(); }, [off, onSeen]);
  if (!overview || off) return null;
  async function turnOff() {
    setBusy(true); setError('');
    try { accept(await window.studio.setLimitContinue({ enabled: false })); onSeen(); }
    catch (reason) { setError(`${t.saveFailed} ${shownFailure(language, reason)}`); setBusy(false); }
  }
  return <div className="limit-continue-notice" role="status">
    <p>{t.notice}</p>
    <div><button type="button" className="secondary-button small" disabled={busy} onClick={onSeen}>{t.understood}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void turnOff()}>{t.turnOff}</button></div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
