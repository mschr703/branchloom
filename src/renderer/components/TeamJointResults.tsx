import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReviewBaseHistory } from '../../shared/team-review-base';
import { jointMessage } from '../../shared/team-joint-messages';
import { JointBranchActions } from './JointBranchActions';
import { useReviewPromotion, type PromoteReview, type ReviewTransition } from './TeamReviewBaseActions';
import { TeamAgentSetupPanel } from './TeamAgentSetupPanel';
import { jointTest, reviewableGroup as ready } from '../team-manager-evidence';
import { TeamManagerNextStep } from './TeamManagerNextStep';
import { teamCardNumbers } from '../team-card-numbers';
import { projectActivityText } from '../team-project-language';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamFailure } from '../team-failure';
import { failureText, isTransportOutage } from '../failure-text';
import { JointFileLabel, TeamJointProject, useJointDelivery, useJointProject } from './TeamJointProject';
import { JointCheckSummaryView, type SetChecks } from './JointCheckSummaryView';
import type { JointCheckStatus, SetJointCheckStatus } from '../../shared/team-joint-check-status';
import { TeamJointChecks } from './TeamJointChecks';
import { TeamJoinVariant } from './TeamJoinVariant';
import { createPortal, flushSync } from 'react-dom';
import { canLeaveFeedback } from '../trial-feedback-leave';
import { ArrowUpRight, Check, ChevronDown, Files, FolderOpen, GitMerge, PanelsTopLeft, RefreshCw, X } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { JointOverview, JointPart, JointProject, JointResult, JointScope, JointSharePreview, JointWatchState } from '../../shared/team-joint-result';
import type { TeamManagerGroupStatus } from '../../shared/team-manager-coordination';
import { useJointText, type JointPhrase, type JointText } from './joint-phrases-language';
import './team-joint-results.css';

type Props = JointProject & {
  board: CollaborativeTeamBoard;
  members: TeamProjectMember[] | null;
  groupId?: string;
  onCard?: (cardId: string) => void;
};
type Busy = 'loading' | 'reading' | 'sending' | 'withdrawing' | 'building' | 'publishing' | 'opening';
const progress: Record<Busy, JointPhrase> = {
  loading: 'Freigaben werden geladen …', reading: 'Dateien werden lokal geprüft …',
  sending: 'Dateien werden freigegeben …', withdrawing: 'Freigabe wird zurückgezogen …',
  publishing: 'Prüfbericht wird geteilt …',
  building: 'Gemeinsame Git-Kopie wird erstellt und geprüft …', opening: 'Der Ordner wird geprüft …',
};
const date = (t: JointText, time: string) => t.date(time, {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const size = (t: JointText, n: number) => n < 1024 ? n + ' B' : (n / 1024).toLocaleString(languageLocale(t.language), { maximumFractionDigits: 1 }) + ' KiB';
const short = (id: string) => id.slice(0, 8);
const cardNumber = (id: string) => '#' + id.slice(0, 6);
const states = { waiting: 'Wartet', running: 'In Arbeit', blocked: 'Klärung nötig', failed: 'Nacharbeit nötig',
  unchecked: 'Läufe beendet', passed: 'Läufe beendet' } as const satisfies Record<string, JointPhrase>;
function resultLabel(group: TeamManagerGroupStatus): JointPhrase {
  const test = jointTest(group);
  return test ? test.state === 'passed' ? 'Gemeinsamer npm-Test bestanden' : 'Gemeinsamer npm-Test fehlgeschlagen'
    : states[group.state];
}
const safeMessages = new Set<string>(Object.values(jointMessage));
const message = (reason: unknown) => {
  const value = (reason instanceof Error ? reason.message : String(reason))
    .replace(/^Error invoking remote method '[\w:-]+':\s*/, '').replace(/^Error:\s*/, '');
  if (safeMessages.has(value)) return value;
  if (/revoked|not permitted|account changed|unavailable|HTTP 40[13]/i.test(value))
    return 'Prüfe deine Verbindung und die Projektberechtigung.';
  if (/teamserver aktualisieren/i.test(value)) return 'Bitte aktualisiere den Teamserver für die gemeinsame Vorschau.';
  return 'Der aktuelle Stand konnte nicht bestätigt werden. Prüfe die Absprache und lade die Ergebnisse neu.';
};

const silence = (reason: unknown) => isTransportOutage(failureText(reason));

/** Silence refuses nothing. What was read and typed stays in place, but out of sight and out of reach until the team server
 * confirms it again. A refusal or another shared state clears it as always. */
function UntilAnswered({ waiting, children }: { waiting: boolean; children: React.ReactNode }) {
  const t = useJointText();
  return <>
    {waiting && <p role="status">{t('Gerade kommt keine Antwort. Branchloom fragt weiter nach. Angefangenes ist noch da.')}</p>}
    <div hidden={waiting} inert={waiting}>{children}</div>
  </>;
}

export function TeamShareSwitch({ member, onSaved, ...scope }: JointProject & {
  member: TeamProjectMember; onSaved: () => void;
}) {
  const t = useJointText();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>();
  if (typeof member.canShareResult !== 'boolean' || typeof window.studio.setTeamResultSharing !== 'function') return null;
  const grant = !member.canShareResult;
  async function toggle() {
    if (busy) return;
    setBusy(true); setFailed(undefined);
    try {
      await window.studio.setTeamResultSharing({ ...scope, grant, targetId: member.id, expectedRoleRevision: member.roleRevision });
      onSaved();
    } catch (reason) {
      setFailed(reason ?? 'unknown');
      onSaved();
    }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="team-agent-start team-result-grant" role="switch" aria-checked={member.canShareResult}
      aria-label={t('Ergebnisse teilen für {0}', member.displayName)} aria-busy={busy} disabled={busy}
      title={t('Erlaubt, selbst geprüfte Dateien und Git-Pakete mit dem Team-Host zu teilen. Überträgt noch keine Dateien.')}
      aria-description={t('Erlaubt die Weitergabe von Dateien und Git-Paketen nach persönlicher Freigabe. Der Schalter allein überträgt keine Dateien.')}
      onClick={() => void toggle()}><span aria-hidden="true" />{busy ? t('Speichert …') : t('Ergebnisse teilen')}</button>
    {failed !== undefined && <span className="inline-error" role="alert">{String(failed).includes('TEAM_MEMBER_GITHUB_') ? teamFailure(failed, t.language)
      : t('Freigabe nicht bestätigt. Bitte Projektzugang prüfen.')}</span>}
  </>;
}

type WatchProps = { watch: JointWatchState | null; refreshWatch: () => void };
const statusText = { waiting: 'Prüfung vorgemerkt', checking: 'Kopie wird geprüft …', completed: 'Prüfung beendet', stopped: 'Prüfung angehalten' } as const satisfies Record<string, JointPhrase>;

function useWatch({ workspaceId, projectId, memberId }: JointProject, visible: boolean): WatchProps {
  const [watch, setWatch] = useState<JointWatchState | null>(null);
  const [revision, retry] = useState(0);
  useEffect(() => {
    let current = true, pending = false;
    setWatch(null);
    if (!visible || typeof window.studio.teamJointWatch !== 'function') return;
    async function read() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const value = await window.studio.teamJointWatch({ workspaceId, projectId, memberId });
        if (current) setWatch(value);
      } catch { if (current) setWatch(null); }
      finally { pending = false; }
    }
    void read();
    const timer = setInterval(read, 5_000);
    document.addEventListener('visibilitychange', read);
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [workspaceId, projectId, memberId, visible, revision]);
  return { watch, refreshWatch: () => retry(x => x + 1) };
}

function JointNotice({ watch, refreshWatch, workspaceId, projectId, memberId, showGroup }: WatchProps & JointProject & {
  showGroup?: () => void;
}) {
  const t = useJointText();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!watch) return null;
  const { id, state, expiresAt } = watch;
  const pending = state === 'checking' || state === 'waiting';
  async function dismiss() {
    if (busy) return;
    setBusy(true); setProblem('');
    try {
      await window.studio.cancelTeamJointCheck({ workspaceId, projectId, memberId, id });
      refreshWatch();
    } catch (reason) { setProblem(message(reason)); }
    finally { setBusy(false); }
  }
  return <div className="joint-watch joint-notice">
    <p role="status">{state === 'waiting' ? t('Prüfung vorgemerkt bis {0} Uhr.', date(t, expiresAt))
      : state === 'stopped' ? t('Prüfung angehalten. Prüfe die Freigaben vor einem neuen Versuch.')
      : state === 'completed' ? t('Einmalige Prüfung beendet.') : t(statusText.checking)}</p>
    {showGroup && <button type="button" className="text-button" onClick={showGroup}>{t('Zur Absprache')}</button>}
    <button type="button" className="text-button" disabled={busy} onClick={() => void dismiss()}>
      {pending ? t('Prüfung abbrechen') : t('Hinweis schließen')}</button>
    {problem && <p role="alert">{t.message(problem)}</p>}
  </div>;
}

function JointWaitControl({ view, disabled, watch, refreshWatch }: WatchProps & {
  view: JointOverview; disabled: boolean;
}) {
  const t = useJointText();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirm, setConfirm] = useState(false);
  if (!view.owner || typeof window.studio.scheduleTeamJointCheck !== 'function') return null;
  const { workspaceId, projectId, memberId, groupId, revision, selection, parts } = view;
  const pending = watch?.state === 'checking' || watch?.state === 'waiting';
  if (pending || watch?.groupId === groupId || view.fingerprint || !parts.every(part => part.canShare)) return null;
  async function act() {
    if (busy) return;
    setBusy(true); setProblem('');
    try {
      await window.studio.scheduleTeamJointCheck({ workspaceId, projectId, memberId, groupId,
        revision, selection, generations: parts.map(p => p.generation), confirmed: true });
      setConfirm(false);
      refreshWatch();
    } catch (reason) { setProblem(message(reason)); }
    finally { setBusy(false); }
  }
  return <div className="joint-watch">
    {!confirm ? <button type="button" className="text-button" disabled={disabled || busy}
      onClick={() => setConfirm(true)}>{t('Bei letzter Freigabe prüfen …')}</button> : <>
      <p>{t('Nur für diese Läufe darf Branchloom die freigegebenen Dateien einmalig abrufen, lokal zusammenführen und prüfen. Das gilt für eine Stunde, solange die App geöffnet bleibt. Kein Projektcode wird ausgeführt.')}</p>
      <div className="joint-actions">
        <button type="button" className="secondary-button" disabled={disabled || busy}
          onClick={() => void act()}>{t('Einmalige Prüfung erlauben')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(false)}>{t('Abbrechen')}</button>
      </div>
    </>}
    {problem && <p role="alert">{t.message(problem)}</p>}
  </div>;
}

export function TeamJointResults(props: Props) {
  const activity = projectActivityText[useUiLanguage()];
  const t = useJointText();
  const [open, setOpen] = useState(false);
  const shared = !!props.groupId || props.board.cards.some(card => card.coordination);
  const reports = new Map<string, string>();
  for (const { coordination } of props.board.cards) {
    if (coordination?.reportSharedAt) reports.set(coordination.id, coordination.reportSharedAt);
  }
  const latest = [...reports.entries()].sort((a, b) => b[1].localeCompare(a[1]))[0]?.[0];
  const monitoring = useWatch(props, !props.groupId && props.members?.some(m =>
    m.id === props.memberId && m.role === 'owner') === true);
  if ((!shared && !monitoring.watch) || typeof window.studio.teamJointOverview !== 'function') return null;
  return <>
    <button type="button" className="text-button joint-trigger" aria-haspopup="dialog"
      onClick={() => setOpen(true)}><Files size={16} aria-hidden="true" />{props.groupId ? activity.openResult : activity.results}
      {!props.groupId && (monitoring.watch || reports.size > 0) && <span className="joint-watch-label" role="status">
        {monitoring.watch ? t(statusText[monitoring.watch.state]) : t('{0} {0|Prüfbericht|Prüfberichte}', reports.size)}
      </span>}
    </button>
    {open && createPortal(<ResultsDialog key={[props.workspaceId, props.projectId, props.memberId, props.groupId].join('/')}
      {...props} {...monitoring} latest={latest} close={() => setOpen(false)} />, document.body)}
  </>;
}

/** Open a particular agreement from a manager hint without a second trigger or a project-wide default. */
export function TeamJointReview(props: Props & { groupId: string; close: () => void }) {
  const monitoring = useWatch(props, props.members?.some(m => m.id === props.memberId && m.role === 'owner') === true);
  return createPortal(<ResultsDialog key={[props.workspaceId, props.projectId, props.memberId, props.groupId].join('/')} {...props} {...monitoring} />, document.body);
}

type DialogProps = Props & WatchProps & { latest?: string; close: () => void };
function ResultsDialog(props: DialogProps) {
  const activity = projectActivityText[useUiLanguage()];
  const t = useJointText();
  const { workspaceId, projectId, memberId, close, board } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const leave = () => canLeaveFeedback(ref.current);
  const dismiss = () => { if (leave()) close(); };
  const heading = useId();
  const [groups, setGroups] = useState<TeamManagerGroupStatus[] | null>(null);
  const [selected, setSelected] = useState(props.groupId ?? props.watch?.groupId ?? props.latest);
  const [failure, setFailure] = useState('');
  const [silent, setSilent] = useState(false);
  // A list of members that did not arrive is no change of their rights. A refusal closes this window from outside.
  const [members, setMembers] = useState(props.members);
  if (props.members && props.members !== members) setMembers(props.members);
  const [reload, setReload] = useState(0);
  const [transition, setTransition] = useState<ReviewTransition | null>(null);
  const [activated, setActivated] = useState<ReviewTransition | null>(null);
  const clearWait = () => { setTransition(null); setActivated(null); };
  const promotion = useReviewPromotion(setTransition);
  useEffect(() => {
    if (!transition || transition.local || activated === transition || !window.studio.teamAgentSetup) return;
    let active = true;
    let pending = false;
    const verify = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const observed = await window.studio.teamAgentSetup({ workspaceId, projectId, expectedMemberId: memberId });
        if (active && observed.kind === 'commit' && observed.commit === transition.commit
          && observed.revision === transition.revision) setActivated(transition);
      } catch { /* The regular authenticated result refresh handles loss of access. */ }
      finally { pending = false; }
    };
    void verify();
    const timer = setInterval(verify, 5_000);
    document.addEventListener('visibilitychange', verify);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', verify); };
  }, [transition, workspaceId, projectId, memberId, activated]);
  const [truncated, setTruncated] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let active = true;
    let pending = false;
    async function read() {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const report = await window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId });
        if (!active) return;
        if (report.workspaceId !== workspaceId || report.projectId !== projectId) throw Error();
        setFailure(''); setSilent(false); setGroups(report.groups); setTruncated(report.truncated);
        setSelected(id => id ?? report.groups[0]?.groupId);
      } catch (reason) {
        if (!active) return;
        const unanswered = silence(reason);
        setFailure(message(reason)); setSilent(unanswered);
        if (!unanswered) setGroups(null);
      }
      finally { pending = false; }
    }
    void read();
    const timer = window.setInterval(read, 8_000);
    document.addEventListener('visibilitychange', read);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [workspaceId, projectId, memberId, reload]);
  const waiting = silent && !!groups;
  const group = groups?.find(item => item.groupId === selected);
  const watched = groups?.find(item => item.groupId === props.watch?.groupId && item.revision === props.watch.revision);
  const names = new Map(board.cards.map(card => [card.id, card.title]));
  const reported = new Set(board.cards.flatMap(card =>
    card.coordination?.reportSharedAt ? [card.coordination.id] : []));
  const label = (id: string) => names.get(id) || t('Karte {0}', cardNumber(id));
  const version = group && [group.groupId, group.revision, ...group.runs.map(run => run.runId),
    ...group.cardIds.map(id => group.expectedCards[id]),
    ...members?.filter(m => m.id === memberId).map(m => [m.roleRevision, m.canShareResult].join(':')) ?? []].join('/');
  return <dialog ref={ref} className="joint-sheet" aria-labelledby={heading} onCancel={event => {
    if (event.target !== event.currentTarget || event.defaultPrevented) return;
    event.preventDefault(); event.stopPropagation(); dismiss();
  }} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <div className="joint-head">
      <div><h2 id={heading}>{activity.jointResults}</h2><p>{board.projectName}</p></div>
      <button className="icon-button" aria-label={activity.closeResults} type="button" onClick={dismiss}><X size={19} /></button>
    </div>
    <div className="joint-body">
      {props.watch && <JointNotice key={props.watch.id} {...props}
        showGroup={watched && watched.groupId !== selected ? () => { if (leave()) setSelected(watched.groupId); } : undefined} />}
      <UntilAnswered waiting={waiting}>
      {failure && !waiting ? <div role="alert">{t.message(failure)} <button type="button" className="text-button"
        onClick={() => setReload(x => x + 1)}>{t('Neu laden')}</button></div>
        : promotion.pending ? <p role="status">{t('Projektstand wird gewechselt und auf diesem Gerät geprüft …')}</p>
        : promotion.error ? <div className="review-base-accepted">
          <p role="alert">{t.message(promotion.error)}</p>
          <TeamAgentSetupPanel workspaceId={workspaceId} projectId={projectId} memberId={memberId} compact />
          <button type="button" className="secondary-button" onClick={() => {
            promotion.reset(); setReload(value => value + 1);
          }}>{t('Zurück zu den Ergebnissen')}</button>
        </div>
        : transition && (transition.local || activated === transition) ? <section className="review-base-accepted">
          <h3 role="status">{t('Der Projektstand wurde geändert')}</h3>
          <p>{t.rich('Der gemeinsame Stand ist jetzt Commit {0}. Die bisherigen Arbeitsordner bleiben erhalten.', <code title={transition.commit}>{short(transition.commit)}</code>)}</p>
          {transition.local ? <p>{t('Deine neue Arbeitskopie ist bereit. Andere Teammitglieder müssen auf ihrem Gerät den Stand bestätigen.')}</p>
            : <TeamAgentSetupPanel workspaceId={workspaceId} projectId={projectId} memberId={memberId} compact />}
          <div className="joint-actions"><button type="button" className="secondary-button" onClick={close}>{t('Schließen')}</button></div>
        </section> : !groups ? <p role="status">{t('Absprachen werden geladen …')}</p>
        : !groups.length ? <p>{t('Aktuell gibt es keine bestätigte Absprache im Projekt.')}</p> : <>
          {(groups.length > 1 || !group) && <label className="joint-choice">{t('Absprache')}
            <select value={selected ?? ''} onChange={event => { if (leave()) { clearWait(); setSelected(event.target.value); } }}>
              {!group && <option value={selected ?? ''}>{t('Absprache nicht mehr verfügbar')}</option>}
              {groups.map(g => <option key={g.groupId} value={g.groupId}>
                {g.cardIds.map(label).join(' · ')} — {ready(g) && reported.has(g.groupId) ? t('Prüfbericht geteilt') : t(resultLabel(g))}
              </option>)}
            </select>
          </label>}
          {truncated && <p>{t('Die 40 zuletzt aktualisierten Absprachen werden angezeigt.')}</p>}
          {group && (ready(group)
            ? <ContributionReview key={version} {...props} members={members} group={group} unconfirmed={waiting} onTransition={setTransition}
                onRecorded={clearWait} onPromote={promotion.promote} />
            : <div className="joint-wait">
              <h3>{board.projectPauseState === 'active' ? t(resultLabel(group)) : t('Projekt pausiert')}</h3>
              {group.combinedTest ? <p>{t('Gemeinsamer Commit')} <code title={group.combinedTest.head}>{short(group.combinedTest.head)}</code>
                {' · '}<time dateTime={group.combinedTest.at}>{date(t, group.combinedTest.at)}</time></p> : <p>{t.message(group.detail)}</p>}
              <TeamManagerNextStep group={group} cards={board.cards}
                onOpenCard={props.onCard ? id => { close(); props.onCard?.(id); } : undefined} />
              <CardRows {...props} members={members} group={group} />
            </div>)}
        </>}
      </UntilAnswered>
    </div>
  </dialog>;
}

function contributor(board: CollaborativeTeamBoard, members: Props['members'], part: JointPart) {
  const name = members?.find(m => m.id === part.actorId)?.displayName;
  if (name) return name;
  const match = (run: NonNullable<CollaborativeTeamBoard['cards'][number]['lastMemberRun']>) =>
    run.runId === part.runId && run.actorId === part.actorId && run.state === 'succeeded' && run.exitCode === 0 && !run.stopRequestedAt;
  const last = board.cards.find(c => c.id === part.cardId)?.lastMemberRun;
  if (last && match(last)) return last.actorName;
  return board.recentMemberRuns.find(run => run.cardId === part.cardId && match(run))?.actorName;
}

type GroupProps = DialogProps & { group: TeamManagerGroupStatus };
function CardRows({ group, board, members, close, onCard, status, result, action }: GroupProps & {
  status?: JointOverview | null; result?: JointResult | null; action?: (part: JointPart) => React.ReactNode;
}) {
  const activity = projectActivityText[useUiLanguage()];
  const t = useJointText();
  const numbers = teamCardNumbers(board.cards);
  return <ol className="joint-rows">{group.runs.map(run => {
    const card = board.cards.find(row => row.id === run.cardId);
    const part = status?.parts.find(row => row.cardId === run.cardId && row.runId === run.runId);
    const actor = part ? contributor(board, members, part)
      : board.recentMemberRuns.find(item => item.cardId === run.cardId && item.runId === run.runId)?.actorName;
    const commit = result?.contributions.find(item => item.cardId === run.cardId && item.runId === run.runId)?.commit;
    const number = numbers.get(run.cardId) ?? cardNumber(run.cardId);
    const title = card?.title || t('Karte {0}', number);
    return <li key={run.cardId}>
      <div>{card && onCard ? <button className="joint-link" type="button" aria-label={activity.openCard + ' · ' + title + ' · ' + number} onClick={event => {
        if (!canLeaveFeedback(event.currentTarget.closest('dialog'))) return;
        // Remove the confirmed editor before the app checks other panes.
        flushSync(close);
        onCard(run.cardId);
      }}>{title} <ArrowUpRight size={14} aria-hidden="true" /></button> : <strong>{title}</strong>}
        <div className="joint-meta">
          <span title={run.cardId}>{number}</span>
          {actor && <span>{actor}</span>}
          {run.runId && <span title={run.runId}>{activity.run} {short(run.runId)}</span>}
          {commit && <code title={commit}>{short(commit)}</code>}
        </div></div>
      {part && action ? action(part) :
        <span>{{ waiting: t('Offen'), uncertain: t('Unbestätigt'), running: t('Läuft'), failed: t('Fehlgeschlagen'),
          finished: t('Beendet') }[run.state]}</span>}
    </li>;
  })}</ol>;
}

function ContributionReview(props: GroupProps & {
  /** The agreements themselves got no answer. Everything here is hidden with them. */
  unconfirmed: boolean;
  onPromote: PromoteReview; onTransition: (value: ReviewTransition) => void; onRecorded: () => void;
}) {
  const t = useJointText();
  const { group, memberId, workspaceId, projectId } = props;
  const { groupId, revision } = group;
  const scope: JointScope = { workspaceId, projectId, memberId, groupId, revision };
  const [status, setStatus] = useState<JointOverview | null>(null);
  const [adopted, setAdopted] = useState<ReviewBaseHistory['entries'][number] | null>(null);
  const [preview, setPreview] = useState<JointSharePreview | null>(null);
  const [result, setResult] = useState<JointResult | null>(null);
  const [withdraw, setWithdraw] = useState<(JointPart & { selection: string }) | null>(null);
  const [busy, setBusy] = useState<Busy | null>('loading');
  const [error, setError] = useState('');
  const [silent, setSilent] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const operation = useRef(false);
  const actionError = useRef(false);
  const focus = useRef<HTMLDivElement>(null);
  const runs = group.runs.map(r => [r.cardId, r.runId].join('/')).join('|');

  function accept(next: JointOverview) {
    if (next.workspaceId !== workspaceId || next.projectId !== projectId || next.memberId !== memberId ||
      next.groupId !== groupId || next.revision !== revision ||
      next.parts.map(p => [p.cardId, p.runId].join('/')).join('|') !== runs) throw Error();
    setStatus(next); setSilent(false);
    setResult(value => value && next.owner && value.fingerprint === next.fingerprint &&
      value.baseCommit === next.baseCommit ? value : null);
    setPreview(value => value && value.selection === next.selection &&
      next.parts.some(p => p.runId === value.runId && p.actorId === memberId && p.generation === value.generation && p.canShare && !p.digest) ? value : null);
    setWithdraw(value => value && value.selection === next.selection && next.parts.some(p =>
      p.runId === value.runId && p.actorId === memberId && p.generation === value.generation && p.digest === value.digest) ? value : null);
  }
  function invalidate(reason: unknown) {
    setSilent(false);
    setStatus(null); setPreview(null); setResult(null); setWithdraw(null); setError(message(reason));
  }
  /** An action without an answer may have arrived. The next read shows what is true, nothing is sent twice by itself. */
  function rejectAction(reason: unknown) {
    if (silence(reason)) { setSilent(true); return; }
    actionError.current = true;
    invalidate(reason);
  }
  function rejectProject(reason: unknown) {
    generation.current++;
    rejectAction(reason);
  }

  useEffect(() => {
    // A confirmed switch retires the file grants. Historical metadata is enough for the
    // selected runs. The parent still checks access and re-keys this view on any new run.
    if (adopted) return;
    let pending = false;
    async function read() {
      if (document.hidden || pending || operation.current) return;
      pending = true;
      const ticket = ++generation.current;
      try {
        const next = await window.studio.teamJointOverview({ workspaceId, projectId, memberId, groupId, revision });
        if (ticket === generation.current) { accept(next); if (!actionError.current) setError(''); }
      } catch (reason) {
        if (ticket !== generation.current) return;
        if (message(reason) === jointMessage.conflict && window.studio.reviewBaseHistory) {
          setStatus(null); setPreview(null); setResult(null); setWithdraw(null); setError(''); setBusy('loading');
          try {
            const history = await window.studio.reviewBaseHistory({ workspaceId, projectId, expectedMemberId: memberId });
            if (ticket !== generation.current) return;
            const receipt = history.projectId === projectId && history.entries.find(entry =>
              entry.groupId === groupId && entry.groupRevision === revision && entry.sources.length === group.runs.length
              && group.runs.every(run => entry.sources.some(s => s.cardId === run.cardId && s.runId === run.runId)));
            if (receipt) {
              // If the historical read wins the race with the peer's setup poll, keep this
              // panel mounted. A late poll must not replace an open checkout confirmation.
              props.onRecorded();
              setAdopted(receipt);
              return;
            }
          } catch { /* Older servers cannot attest to a switch. Keep the original error. */ }
        }
        if (ticket !== generation.current) return;
        if (!silence(reason)) { invalidate(reason); return; }
        setSilent(true);
        if (!actionError.current) setError(message(reason));
      } finally { pending = false; if (ticket === generation.current) setBusy(null); }
    }
    void read();
    const timer = setInterval(read, 5_000);
    document.addEventListener('visibilitychange', read);
    return () => { generation.current++; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [workspaceId, projectId, memberId, groupId, revision, runs, retry, adopted]);
  useLayoutEffect(() => { if (preview || withdraw || result) focus.current?.focus(); }, [preview, withdraw, result]);

  async function act(kind: Busy, part?: JointPart, checks?: SetJointCheckStatus) {
    if (operation.current || !status) return;
    operation.current = true; actionError.current = false;
    const ticket = ++generation.current;
    setError(''); setBusy(kind);
    try {
      if (checks) {
        if (!status.owner || status.fingerprint !== checks.fingerprint || status.report?.commit !== checks.commit ||
          status.checkStatus?.revision !== checks.expectedRevision) throw Error(jointMessage.changed);
        const next = await window.studio.setTeamJointCheckStatus(checks);
        if (ticket === generation.current) accept(next);
      } else if (part && kind === 'reading') {
        const view = await window.studio.previewTeamJointShare({ ...scope, runId: part.runId, cardId: part.cardId });
        if (ticket !== generation.current) return;
        if (view.selection !== status.selection || view.generation !== part.generation || view.memberId !== memberId ||
          view.workspaceId !== workspaceId || view.projectId !== projectId || view.runId !== part.runId ||
          view.cardId !== part.cardId || view.groupId !== groupId || view.revision !== revision) throw Error();
        setPreview(view);
      } else if (kind === 'sending' && preview) {
        const { runId, cardId, selection, digest, approval } = preview;
        const next = await window.studio.confirmTeamJointShare({ ...scope, runId, cardId, selection, digest, approval, confirmed: true });
        if (ticket === generation.current) { accept(next); setPreview(null); }
      } else if (kind === 'withdrawing' && withdraw?.digest) {
        const next = await window.studio.withdrawTeamJointShare({ ...scope, runId: withdraw.runId, cardId: withdraw.cardId,
          digest: withdraw.digest, selection: status.selection, generation: withdraw.generation, confirmed: true });
        if (ticket === generation.current) { accept(next); setWithdraw(null); }
      } else if (kind === 'building' && status.fingerprint && status.owner) {
        const next = await window.studio.prepareTeamJointResult({ ...scope, fingerprint: status.fingerprint,
          ...(prepared ? { localOnly: true as const } : {}), confirmed: true });
        if (ticket !== generation.current) return;
        if (next.fingerprint !== status.fingerprint || next.baseCommit !== status.baseCommit) throw Error();
        setResult(next);
      } else if (kind === 'publishing' && status.owner && status.fingerprint && result && !status.report) {
        const next = await window.studio.publishTeamJointReport({ ...scope, fingerprint: status.fingerprint,
          commit: result.commit, confirmed: true });
        if (ticket === generation.current) accept(next);
      } else if (kind === 'opening' && status.owner && status.fingerprint && result) {
        await window.studio.openTeamJointResult({ ...scope, fingerprint: status.fingerprint, commit: result.commit, confirmed: true });
      }
    } catch (reason) {
      if (ticket === generation.current) rejectAction(reason);
    }
    finally { operation.current = false; if (ticket === generation.current) setBusy(null); }
  }

  const changeStatus: SetChecks | undefined = status?.owner && typeof window.studio.setTeamJointCheckStatus === 'function'
    ? command => void act(command.action === 'share-checks' ? 'publishing' : 'withdrawing', undefined, command)
    : undefined;
  const paused = props.board.projectPauseState !== 'active';
  const awaiting = status?.parts.filter(part => !part.digest) ?? [];
  const own = awaiting.find(part => part.actorId === memberId);
  if (adopted) return <section className="review-base-accepted">
    <h3>{t('Als Projektstand übernommen')}</h3>
    <p>{t('Revision {0}', adopted.revision)} · <code title={adopted.commit}>{adopted.commit.slice(0, 12)}</code>
      {' · '}<time dateTime={adopted.adoptedAt}>{date(t, adopted.adoptedAt)}</time></p>
    <p>{t('Die Dateifreigaben für diese Läufe sind beim Wechsel abgelaufen. Der Beleg bleibt im Verlauf.')}</p>
    <div className="joint-actions">{adopted.sources.map(source => {
      const card = props.board.cards.find(item => item.id === source.cardId);
      return card && <button className="text-button" type="button" disabled={!props.onCard} key={card.id}
        onClick={() => { props.close(); props.onCard?.(card.id); }}>
        {teamCardNumbers(props.board.cards).get(card.id)} · {card.title}</button>;
    })}</div>
    {props.members?.some(m => m.id === memberId && m.canStartAgent) &&
      <TeamAgentSetupPanel workspaceId={workspaceId} projectId={projectId} memberId={memberId} compact />}
  </section>;
  const waiting = silent && !!status;
  const count = status?.parts.length ?? 0;
  const currentWatch = props.watch?.groupId === groupId && props.watch.revision === revision ? props.watch : null;
  const activeCheck = currentWatch?.state === 'waiting' || currentWatch?.state === 'checking';
  const prepared = currentWatch?.state === 'completed' && currentWatch.fingerprint === status?.fingerprint;
  const reportHere = result && status?.report && status.report.commit === result.commit &&
    status.report.checkedAt === result.builtAt && status.report.outcome ===
      (result.fieldTest ? (result.fieldTest.passed ? 'fields-passed' : 'fields-failed') : 'assembled')
    ? status.report : null;
  const canOpenReceipt = props.onCard && result && status?.owner &&
    status.workspaceId === workspaceId && status.projectId === projectId && status.memberId === memberId &&
    status.groupId === groupId && status.revision === revision &&
    status.fingerprint === result.fingerprint && status.baseCommit === result.baseCommit;
  return <UntilAnswered waiting={waiting}>
    {error && <div role="alert" className="joint-error">{t.message(error)}
      {error === jointMessage.conflict && !actionError.current &&
        <span> {t('Die gemeinsame Git-Kopie setzt Mitgliedsläufe voraus. Lokale Projektläufe können hier nicht einbezogen werden.')}</span>}
      <button type="button" className="text-button" disabled={!!busy} onClick={() => { actionError.current = false; setBusy('loading'); setError(''); setRetry(x => x + 1); }}>
        <RefreshCw size={14} aria-hidden="true" />{t('Neu laden')}</button>
    </div>}
    {status && <>
      {paused && <p role="status">{t('Projekt pausiert. Freigaben können weiterhin zurückgezogen werden.')}</p>}
      {status.report && !reportHere && !preview && !withdraw && <div className="joint-shared-report" role="status">
        <GitMerge size={17} aria-hidden="true" />
        <div><strong>{t('Vom Owner gemeldet')} · {status.report.outcome === 'assembled' ? t('Dateien zusammengeführt')
          : status.check?.point ? status.report.outcome === 'fields-passed' ? t('Anschluss geprüft') : t('Anschluss passt nicht')
          : status.report.outcome === 'fields-passed' ? t('JSON-Test bestanden') : t('JSON-Test fehlgeschlagen')}</strong>
          <p>{t('Prüfstand')} <code title={status.report.commit}>{short(status.report.commit)}</code> · {t('geprüft am {0}', date(t, status.report.checkedAt))} · {t('Keine Übernahme ins Projekt')}</p>
        </div></div>}
      {status.report && status.checkStatus?.summary && status.fingerprint && !preview && !withdraw &&
        <JointCheckSummaryView key={[status.fingerprint, status.report.commit, status.checkStatus.revision].join('/')}
          scope={scope} commit={status.report.commit} fingerprint={status.fingerprint} status={status.checkStatus}
          disabled={!!busy} submit={changeStatus} />}
      {!preview && !withdraw && !result && !status.report && <div className="joint-summary">
        <h3>{awaiting.length ? t('{0} von {1} Ergebnissen geteilt', count - awaiting.length, count) : prepared ? t('Gemeinsame Kopie geprüft') : t('Bereit für die gemeinsame Prüfung')}</h3>
        <p>{own ? own.canShare ? t('Prüfe deine Änderungen, bevor du sie mit dem Owner teilst.')
          : t('Der Owner kann bei deinem Namen unter Team → Mitglieder „Ergebnisse teilen“ erlauben.')
          : awaiting.length ? t('Jede Person gibt ihre eigenen Änderungen auf dem Gerät frei, auf dem ihr Agent lief.')
          : prepared ? t('Beim Öffnen werden die Freigaben und der lokale Prüfstand nochmals abgeglichen.')
          : status.owner ? t('Die freigegebenen Dateien kommen in eine eigene Git-Kopie auf deinem Gerät. Das Projekt bleibt unverändert.')
          : t('Der Owner kann die freigegebenen Dateien jetzt in einer eigenen Kopie prüfen.')}</p>
      </div>}
      {preview || withdraw || result ? <div ref={focus} tabIndex={-1} className="joint-focus">
        {preview && <ShareReview preview={preview} title={props.board.cards.find(c => c.id === preview.cardId)?.title}
          disabled={!!busy} paused={paused} onSend={() => void act('sending')} onCancel={() => setPreview(null)} />}
        {withdraw && <div className="joint-summary">
          <h3>{t('Freigabe zurückziehen?')}</h3>
          <p>{t('Der Owner kann deinen Beitrag danach nicht erneut abrufen. Der gemeinsame Bericht entfällt. Bereits erstellte Kopien bleiben bestehen.')}</p>
          <div className="joint-actions">
            <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void act('withdrawing')}>{t('Freigabe zurückziehen')}</button>
            <button type="button" className="text-button" disabled={!!busy} onClick={() => setWithdraw(null)}>{t('Abbrechen')}</button>
          </div>
        </div>}
        {result && <ResultView key={JSON.stringify([scope, paused, result.commit, result.fingerprint, result.contributions, status.parts.map(p => p.actorId)])}
          onCard={canOpenReceipt ? id => { props.close(); props.onCard?.(id); } : undefined}
          scope={scope} board={props.board} members={props.members} overview={status} revisions={group.expectedCards}
          invalidate={rejectProject}
          status={reportHere ? status.checkStatus : undefined} changeStatus={changeStatus} check={status.check}
          result={result} sharedAt={reportHere?.sharedAt} disabled={!!busy || paused} unconfirmed={waiting || props.unconfirmed}
          open={() => void act('opening')}
          publish={!status.report && status.owner && typeof window.studio.publishTeamJointReport === 'function'
            ? () => void act('publishing') : undefined} />}
      </div> : null}
      {!preview && !withdraw && <>
        <CardRows {...props} status={status} result={result} action={part => {
          const mine = part.actorId === memberId;
          if (!part.digest) return !part.canShare ? <span>{t('Recht fehlt')}</span> : !mine ? <span>{t('Freigabe offen')}</span> :
            <button type="button" className="secondary-button small joint-review" disabled={!!busy || paused}
              onClick={() => void act('reading', part)}>{t('Dateien prüfen')}</button>;
          return <div className="joint-part-status">
            <span title={part.digest}><Check size={14} aria-hidden="true" />{part.sharedAt ? t('Geteilt {0}', date(t, part.sharedAt)) : t('Geteilt')}</span>
            {mine && <button type="button" className="text-button" disabled={!!busy}
              onClick={event => {
                if (!canLeaveFeedback(event.currentTarget.closest('dialog'))) return;
                setResult(null); setWithdraw({ ...part, selection: status.selection });
              }}>{t('Zurückziehen')}</button>}
          </div>;
        }} />
        <JointBranchActions status={status} scope={scope} paused={paused} disabled={!!busy}
          names={new Map(props.members?.map(m => [m.id, m.displayName]))} onTransition={props.onTransition} onPromote={props.onPromote}
          viewed={Boolean(reportHere)} onApproved={next => { generation.current++; accept(next); }} onError={rejectProject} />
        {!result && <div className="joint-actions"><span className="joint-base">{t('Git-Basis')} <code title={status.baseCommit}>{short(status.baseCommit)}</code></span>
          {status.fingerprint && status.owner && !activeCheck && <button className="primary-button joint-build" type="button" disabled={!!busy || paused}
            onClick={() => void act('building')}><GitMerge size={16} aria-hidden="true" />{prepared ? t('Prüfbericht ansehen') : t('Zusammenführen und prüfen')}</button>}
        </div>}
        {!result && !props.groupId && <JointWaitControl key={status.selection + ':' + status.parts.map(p => p.generation).join('/') + ':' + paused} view={status} disabled={paused || !!busy}
          watch={currentWatch ?? (props.watch?.state === 'checking' || props.watch?.state === 'waiting' ? props.watch : null)} refreshWatch={props.refreshWatch} />}
      </>}
    </>}
    {busy && <p className="joint-progress" role="status">{t(progress[busy])}</p>}
  </UntilAnswered>;
}

function ShareReview({ preview, title, disabled, paused, onSend, onCancel }: {
  preview: JointSharePreview; title?: string; disabled: boolean; paused: boolean; onSend: () => void; onCancel: () => void;
}) {
  const t = useJointText();
  const [agreed, setAgreed] = useState(false);
  useEffect(() => { if (paused) setAgreed(false); }, [paused]);
  return <section className="joint-summary">
    <h3>{title ?? t('Eigene Änderungen')}</h3>
    <p>{t('Du teilst die vollständigen Textdateien einschließlich unveränderter Abschnitte und die aufgeführten Löschungen. Prüfe jede Datei auf vertrauliche Daten. Die Vorschau gilt fünf Minuten.')}</p>
    <div className="joint-files">{preview.files.map(file =>
      <details key={file.path} open={preview.files.length === 1}>
        <summary><ChevronDown size={15} aria-hidden="true" /><span>{file.path}</span><small>{file.deleted ? t('Gelöscht') : size(t, file.bytes)}</small></summary>
        <pre>{file.deleted ? t('Diese Datei wird in der Vorschau entfernt.') : file.text || t('Leere Datei')}</pre>
      </details>)}</div>
    <label className="joint-consent"><input type="checkbox" checked={agreed && !paused} disabled={disabled || paused}
      onChange={event => setAgreed(event.currentTarget.checked)} />
      <span>{t('Diese Dateien dürfen zum Teamserver und von dort zum Owner. Sie sind 24 Stunden abrufbar. Lokale Kopien können länger bestehen.')}</span>
    </label>
    <div className="joint-actions">
      <button className="primary-button joint-share" type="button" disabled={!agreed || disabled || paused} onClick={onSend}>{t('Für die Vorschau teilen')}</button>
      <button type="button" className="text-button" disabled={disabled} onClick={onCancel}>{t('Abbrechen')}</button>
    </div>
  </section>;
}

function ResultView({ scope, board, members, overview, revisions, result, open, onCard, disabled: blocked, unconfirmed, publish, sharedAt, invalidate, status, changeStatus, check }: {
  board: CollaborativeTeamBoard; members: Props['members']; overview: JointOverview;
  revisions: TeamManagerGroupStatus['expectedCards'];
  onCard?: Props['onCard'];
  check?: JointOverview['check'];
  status?: JointCheckStatus; changeStatus?: SetChecks;
  scope: JointScope; invalidate: (reason: unknown) => void;
  result: JointResult; sharedAt?: string; open: () => void; disabled: boolean; unconfirmed: boolean; publish?: () => void;
}) {
  const t = useJointText();
  const [confirm, setConfirm] = useState(false);
  const test = result.fieldTest;
  const { project, loading, trigger, load, close } = useJointProject(scope, result, invalidate);
  const [checking, setChecking] = useState(false);
  const disabled = blocked || loading || checking || unconfirmed;
  const canPreview = typeof window.studio.previewTeamJointProject === 'function';
  const numbers = teamCardNumbers(board.cards);
  const recipients = result.contributions.flatMap(({ cardId, runId }) => {
    const card = board.cards.find(item => item.id === cardId);
    const part = overview.parts.find(p => p.cardId === cardId && p.runId === runId);
    if (!card || card.revision !== revisions[cardId] || card.memberRun || !part?.digest || !part.canShare) return [];
    const actor = contributor(board, members, part);
    const label = numbers.get(cardId) + ' · ' + card.title + (actor ? ' · ' + t('Beitrag von {0}', actor) : '');
    return [{ cardId, runId, actorId: part.actorId, title: card.title, label }];
  });
  // A prior image cannot authorize sending after withdrawal or a downgrade.
  const canNote = overview.owner && overview.noteVersion === 1 && (!overview.report || overview.report.commit === result.commit) &&
    overview.parts.length === result.contributions.length && overview.parts.every(part =>
      result.contributions.some(item => item.cardId === part.cardId && item.runId === part.runId));
  const delivery = useJointDelivery(canNote ? recipients : [], disabled, project, trigger, onCard);
  if (project) return <>
    <TeamJointProject scope={scope} recipients={recipients} project={project} loading={disabled} unconfirmed={unconfirmed}
      load={load} close={close} delivery={canNote ? delivery : undefined} />
    {delivery.receipt}
  </>;
  return <section className="joint-result">
    {delivery.receipt}
    <div className="joint-summary">
      <h3>{t('Gemeinsamer Prüfstand')}</h3>
      <p>{t('Eigene Git-Kopie')} · {date(t, result.builtAt)} · {t('Keine Übernahme ins Projekt')}</p>
    </div>
    <div className="joint-proof">
      <div><GitMerge size={17} aria-hidden="true" /><span>{t('Git-Basis')} <code title={result.baseCommit}>{short(result.baseCommit)}</code>
        <span aria-hidden="true"> → </span>{t('Prüfstand')} <code title={result.commit}>{short(result.commit)}</code></span></div>
      <div><Check size={17} aria-hidden="true" /><span>{t('{0} {0|Dateiänderung stimmt|Dateiänderungen stimmen} mit den Freigaben überein.', result.files.length)}</span></div>
      {test && <div data-failed={!test.passed}>{test.passed && <Check size={17} aria-hidden="true" />}<span>
        {test.passed && test.kind !== 'join-point' ? `${t('JSON-Test bestanden')} · ${t('{0} {0|Datensatz|Datensätze}, {1} {1|zugeordnetes Feld|zugeordnete Felder}', test.rows, test.fields)}` : t.message(test.detail)}
      </span></div>}
    </div>
    <p>{canPreview ? t('Vergleiche die Dateien und statischen Webseiten mit der Git-Basis. Projektskripte bleiben deaktiviert.')
      : t('Es wurden keine Projektskripte gestartet. Prüfe die Funktionen in deiner Anwendung.')}</p>
    <div className="joint-actions">
      {canPreview && <button className="primary-button joint-project-open" type="button" ref={trigger}
        disabled={disabled} aria-busy={loading} onClick={() => { setConfirm(false); load(); }}>
        <PanelsTopLeft size={16} aria-hidden="true" />{t('Projekt öffnen')}</button>}
      <button type="button" className={(canPreview ? 'secondary-button' : 'primary-button') + ' joint-open'} disabled={disabled}
      onClick={open}><FolderOpen size={16} aria-hidden="true" />{t('Ordner öffnen')}</button>
      {sharedAt && <span className="joint-receipt" role="status"><Check size={15} aria-hidden="true" />
        {t('Prüfbericht mit dem Team geteilt')} · {date(t, sharedAt)}</span>}
      {publish && !confirm && <button className="text-button joint-publish" type="button" disabled={disabled}
        onClick={() => setConfirm(true)}>{t('Prüfbericht teilen …')}</button>}
    </div>
    {loading && <p role="status">{t('Die Kopie und ihre Git-Basis werden lokal verglichen …')}</p>}
    {publish && confirm && <div className="joint-publish-review">
      <p>{t('Das Team sieht den Git- und JSON-Status, den Commit und die Prüfzeit. Details, Bilder und Dateien bleiben lokal. Den Prüfstatus teilst du separat.')}</p>
      <div className="joint-actions">
        <button className="secondary-button joint-publish-confirm" type="button" disabled={disabled} onClick={publish}>
          {t('Mit Team teilen')}</button>
        <button className="text-button" type="button" disabled={disabled} onClick={() => setConfirm(false)}>{t('Abbrechen')}</button>
      </div>
    </div>}
    {check?.kind === 'join-point' && typeof window.studio.checkTeamJointResult === 'function' &&
      <TeamJoinVariant key={JSON.stringify([scope, result.fingerprint, check])} scope={scope} result={result}
        check={check} disabled={disabled} onBusy={setChecking} invalidate={invalidate} />}
    {typeof window.studio.checkTeamJointResult === 'function' && <TeamJointChecks scope={scope} result={result}
      status={status} reported={!!sharedAt} changeStatus={changeStatus}
      disabled={disabled} onBusy={setChecking} invalidate={invalidate} />}
    <div className="joint-files">{result.files.map(file => <details key={file.path}>
      <summary><ChevronDown size={15} aria-hidden="true" /><span>{file.path}</span>
        <JointFileLabel detail={file.deleted ? t('Gelöscht') : size(t, file.bytes)} cardId={file.cardId} recipients={recipients} /></summary>
      <pre>{file.deleted ? t('Gelöscht') : file.excerpt || t('Leere Datei')}</pre>
      {file.truncated && <p>{t('Die vollständige Datei liegt im Vorschauordner.')}</p>}
    </details>)}</div>
  </section>;
}
