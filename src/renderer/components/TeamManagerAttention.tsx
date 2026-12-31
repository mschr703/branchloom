import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpRight, GitPullRequestArrow, X } from 'lucide-react';
import { boardNoticesLabel } from './BoardTools';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamManagerCoordinationOverview, TeamManagerProposal } from '../../shared/team-manager-coordination';
import { managerReportKey, managerSignals, type ManagerSignal } from '../team-manager-attention';
import { hintCause, hintLabels, readManagerHints, routineHint as routine, saveManagerHint } from '../manager-hints';
import { boardPreferenceStorage } from '../board-view-preference';
import { useUiLanguage } from '../ui-language';
import { jointLabels } from '../manager-joint-checks';
import { areasForMember } from '../team-work-areas';
import { useAreaExpiry } from './TeamWorkAreas';
import type { TeamWorkAreas } from '../../shared/team-work-areas';
import { TeamJointReview } from './TeamJointResults';
import { TeamManagerCoordination, managerAccessDenied } from './TeamManagerCoordination';
import { useHintText } from './manager-hint-language';
import './team-manager-attention.css';

type Props = {
  workspaceId: string; projectId: string; memberId: string; board: CollaborativeTeamBoard; offline: boolean;
  onOpenCard: (id: string) => void;
  members?: TeamProjectMember[] | null;
  /** A fresh workspace denial overrides an older report. Only a report can grant a review. */
  canManage?: boolean;
  roleRevision?: number;
  /** A timeline already reads this data. null means no confirmed report yet. */
  overview?: TeamManagerCoordinationOverview | null;
  onWorkAreas?: (data: TeamWorkAreas | undefined) => void;
  areaRefresh?: number;
};

const noop = () => {};
type Review = { proposal: TeamManagerProposal; current: boolean; cancel: () => void; saving: (pending: boolean) => void };

function useManagerEvidence({ workspaceId, projectId, memberId, board, offline, overview, onWorkAreas }: Props, refresh: number, close: () => void) {
  const areas = !!onWorkAreas && typeof window.studio?.changeTeamWorkArea === 'function';
  const localRead = overview === undefined && !offline && board.cards.length > (areas ? 0 : 1)
    && typeof window.studio?.teamManagerCoordination === 'function';
  const key = useMemo(() => localRead ? managerReportKey(board) : '', [board, localRead]);
  const [last, setLast] = useState<{ key: string; data: TeamManagerCoordinationOverview } | null>(null);
  useEffect(() => {
    setLast(null);
    if (!localRead) return;
    let active = true;
    let pending = false;
    async function read() {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const data = await window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId,
          ...(areas && { includeWorkAreas: true }) });
        if (!active) return;
        if (data?.workspaceId !== workspaceId || data.projectId !== projectId) { setLast(null); close(); }
        else setLast({ key, data });
      } catch (reason) {
        if (!active) return;
        setLast(null);
        if (managerAccessDenied(reason)) close();
      } finally { pending = false; }
    }
    const start = setTimeout(read, 200);
    const timer = setInterval(read, 20_000);
    document.addEventListener('visibilitychange', read);
    return () => {
      active = false;
      clearTimeout(start); clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [localRead, workspaceId, projectId, memberId, key, refresh, close, areas]);
  if (offline) return null;
  if (overview !== undefined)
    return overview?.workspaceId === workspaceId && overview.projectId === projectId ? overview : null;
  return localRead && last?.key === key ? last.data : null;
}

function signalGroups(signals: ManagerSignal[]) {
  const groups = new Map<string, ManagerSignal[]>();
  for (const signal of signals) {
    // Keep each blocker or decision separate. Suggestions share a heading, never a target or action.
    const key = routine(signal) ? signal.kind + '/' + signal.title : signal.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(signal);
  }
  return [...groups.values()];
}

type Hints = { hidden: ManagerSignal[]; set: (signals: ManagerSignal[], action: 'later' | 'hide' | 'show') => void };

function HintActions({ signals, set, all }: { signals: ManagerSignal[]; set: Hints['set']; all?: boolean }) {
  const t = hintLabels[useUiLanguage()];
  if (!signals.every(routine)) return null;
  const topic = all ? '' : ': ' + signals[0]!.cards.map(card => card.title).join(', ');
  return <div className="manager-signal-actions">
    <button type="button" className="text-button" title={t.laterHint} aria-label={(all ? t.allLater : t.later) + topic}
      onClick={() => set(signals, 'later')}>{all ? t.allLater : t.later}</button>
    <button type="button" className="text-button" title={t.hideHint} aria-label={(all ? t.allHide : t.hide) + topic}
      onClick={() => set(signals, 'hide')}>{all ? t.allHide : t.hide}</button>
  </div>;
}

function SignalRow({ signal, open, onReview, onResults, shared, hints }: {
  hints: Hints;
  shared?: { reason: boolean; next: boolean };
  onResults: (groupId: string) => void;
  signal: ManagerSignal; open: (id: string) => void; onReview: (proposal: TeamManagerProposal) => void;
}) {
  const { proposal, group } = signal;
  const language = useUiLanguage();
  const t = useHintText();
  return <li>
    {!shared && <strong>{signal.title}</strong>}
    {!shared?.reason && <p>{signal.reason}</p>}
    {!shared?.next && <p>{signal.next}</p>}
    <div className="manager-signal-cards">{signal.cards.map(card => {
      const row = group?.runs.find(r => r.cardId === card.id);
      return <button key={card.id} type="button" className="text-button" onClick={() => open(card.id)}>
        <span>#{card.id.slice(0, 6)}</span><bdi>{card.title}</bdi>
        {row?.runId && <small>{t('Lauf #{0}', row.runId.slice(0, 6))}</small>}
        <ArrowUpRight size={14} aria-hidden="true" />
      </button>;
    })}</div>
    {signal.results && group && typeof window.studio.teamJointOverview === 'function' &&
      <button type="button" className="secondary-button small manager-signal-results" aria-haspopup="dialog"
        onClick={() => onResults(group.groupId)}>
        {signal.results === 'report' ? jointLabels(language).open : t('Ergebnisse ansehen')}
      </button>}
    {proposal && typeof window.studio.saveTeamCoordination === 'function' &&
      <button type="button" className="secondary-button small manager-signal-review" data-signal={signal.id}
        onClick={() => onReview(proposal)}>
        {t('Absprache vorbereiten')}
      </button>}
    <HintActions signals={[signal]} set={hints.set} />
  </li>;
}

function SignalDialog({ scope, signals, limited, close, refresh, onResults, hints }: {
  hints: Hints;
  onResults: (groupId: string) => void;
  scope: Props; signals: ManagerSignal[]; limited: boolean; close: () => void; refresh: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<string | null>(null);
  const title = useId();
  const [draft, setDraft] = useState<TeamManagerProposal | null>(null);
  const [saved, setSaved] = useState('');
  const [saving, setSaving] = useState(false);
  const [denied, setDenied] = useState(false);
  const deny = useCallback(() => { setDraft(null); setSaving(false); setDenied(true); }, []);
  const closeDialog = () => {
    if (saving) return;
    if (draft && !denied) { setDraft(null); return; }
    close();
  };
  const cancel = useCallback(() => setDraft(null), []);
  // The timeline/board may learn of a changed suggestion before the editor's next authenticated read.
  // Without an answer nobody knows of a change, so none is claimed. Saving waits for the next read anyway.
  const current = !!draft && (!!scope.offline || signals.some(({ proposal }) => proposal && proposal.agreement === draft.agreement
    && proposal.reason === draft.reason && proposal.cardIds.length === draft.cardIds.length
    && proposal.cardIds.every(id => draft.cardIds.includes(id) && proposal.expectedCards[id] === draft.expectedCards[id])));
  const review = useMemo<Review | undefined>(() => draft
    ? { proposal: draft, current, cancel, saving: setSaving } : undefined, [draft, current, cancel]);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node) {
      if (!draft && !saved && !denied && returnTo.current) {
        const trigger = [...node.querySelectorAll<HTMLButtonElement>('.manager-signal-review')]
          .find(button => button.dataset.signal === returnTo.current);
        returnTo.current = null;
        if (trigger) { trigger.focus(); return; }
      }
      node.scrollTop = 0;
      (node.querySelector<HTMLElement>('textarea') ?? node.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true });
    }
  }, [draft, saved, denied]);
  const open = (id: string) => { close(); scope.onOpenCard(id); };
  const back = !!draft && !denied;
  const labels = hintLabels[useUiLanguage()];
  const t = useHintText();
  // The row with the button is gone afterwards. Keep the keyboard inside the dialog.
  const settle: Hints = { ...hints, set: (items, action) => {
    hints.set(items, action);
    ref.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  } };
  return <dialog ref={ref} className="manager-signal-dialog" aria-labelledby={title}
    onCancel={e => { e.preventDefault(); closeDialog(); }}>
    <header>
      {back && <button type="button" className="icon-button" disabled={saving} aria-label={t('Zurück zu den Hinweisen')}
        title={t('Zurück zu den Hinweisen')} onClick={closeDialog}><ArrowLeft size={18} aria-hidden="true" /></button>}
      <h2 tabIndex={-1} id={title}>{back ? t('Absprache prüfen') : t('Hinweise des Team-Managers')}</h2>
      {!back && <button type="button" className="icon-button" aria-label={t('Hinweise schließen')}
        onClick={closeDialog}><X size={18} aria-hidden="true" /></button>}
    </header>
    {denied ? <p role="alert">{t('Zugriff nicht bestätigt. Bitte prüfe die Projektfreigabe.')}</p>
      : review ? <TeamManagerCoordination workspaceId={scope.workspaceId} projectId={scope.projectId} memberId={scope.memberId}
        board={scope.board} offline={scope.offline} standalone review={review} refresh={0} cardEditing={false}
        onEditing={noop} onAccessDenied={deny} onSelect={noop} onSaved={id => {
          setSaved(id); setDraft(null); refresh();
        }} />
      : saved ? <div className="manager-signal-saved">
        <p role="status">{t('Die Absprache ist im Projekt gespeichert. Es wurde kein Agent gestartet.')}</p>
        <button type="button" className="secondary-button small" onClick={() => open(saved)}>{t('Zur Karte')}</button>
      </div> : <>
        <p className="manager-signal-source">{t('Aus dem aktuellen Board und bestätigten Meldungen. Für diese Hinweise wird kein Modell aufgerufen.')}</p>
        {limited && <p role="status">{t('Nur ein Teil des Projekts konnte ausgewertet werden.')}</p>}
        {signals.length ? <ul>{signalGroups(signals).map(group => {
          const first = group[0]!;
          const shared = group.length > 1 ? {
            reason: group.every(signal => signal.reason === first.reason),
            next: group.every(signal => signal.next === first.next),
          } : undefined;
          const rows = group.map(s => <SignalRow key={s.id} signal={s} shared={shared} open={open} onResults={onResults} hints={settle}
            onReview={proposal => { returnTo.current = s.id; setDraft(proposal); }} />);
          return !shared ? rows[0] : <li key={first.id} className="manager-signal-group">
            <strong>{first.title} · {group.length}</strong>
            {shared.reason && <p>{first.reason}</p>}
            {shared.next && <p>{first.next}</p>}
            <HintActions signals={group} set={settle.set} all />
            <ul>{rows}</ul>
          </li>;
        })}</ul>
          : <p role="status">{hints.hidden.length ? labels.empty : t('Für den aktuellen Stand liegen keine bestätigten Hinweise vor.')}</p>}
        {hints.hidden.length > 0 && <button type="button" className="text-button manager-signal-restore"
          onClick={() => settle.set(hints.hidden, 'show')}>{labels.restore(hints.hidden.length)}</button>}
      </>}
  </dialog>;
}

function Attention(props: Props) {
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  // Publishing a report invalidates the manager summary. Keep its independently authenticated
  // result open across that refresh. Account, role and project changes still unmount Attention.
  const [results, setResults] = useState<string | null>(null);
  const close = useCallback(() => { setOpen(false); setResults(null); }, []);
  const evidence = useManagerEvidence(props, revision + (props.areaRefresh ?? 0), close);
  const data = areasForMember(evidence?.workAreas, props);
  const expiry = useAreaExpiry(data);
  useLayoutEffect(() => {
    props.onWorkAreas?.(data);
    return () => props.onWorkAreas?.(undefined);
  }, [props.onWorkAreas, data]);
  const report = useMemo(() => evidence && { ...evidence, workAreas: data,
    ...(props.canManage === false && { canManage: false, canAnalyze: false }) }, [props.canManage, evidence, data]);
  const language = useUiLanguage();
  const all = useMemo(() => managerSignals(props.board, report, language), [props.board, report, language, expiry]);
  const scope = { workspaceId: props.workspaceId, projectId: props.projectId, memberId: props.memberId };
  const [stored, setStored] = useState(() => readManagerHints(boardPreferenceStorage(), scope, Date.now()));
  const concealed = (signal: ManagerSignal) => {
    const until = stored[hintCause(signal) ?? ''];
    return until !== undefined && (until === 0 || until > Date.now());
  };
  const signals = all.filter(signal => !concealed(signal));
  const hints: Hints = { hidden: all.filter(concealed), set: (items, action) => setStored(saveManagerHint(boardPreferenceStorage(), scope,
    items.flatMap(signal => hintCause(signal) ?? []), action, Date.now())) };
  const top = signals[0];
  const target = top?.cards.find(c => c.id === top.target);
  return <>
    {/* Hints that nobody confirms open nothing new. An agreement in preparation stays, it only waits. */}
    {!props.offline && all.length > 0 && <button className="manager-signal-summary" type="button" aria-haspopup="dialog"
      title={top ? top.title + (target ? ' · ' + target.title : '') : hintLabels[language].empty} onClick={() => setOpen(true)}>
      <GitPullRequestArrow size={16} aria-hidden="true" />
      <span className="manager-signal-name">{boardNoticesLabel(language)}</span>
      {top && <span className="manager-signal-count">{signals.length}</span>}
      {top && <span className={routine(top) ? 'sr-only' : 'manager-signal-reason'}>{top.title}</span>}
      {target && <bdi className="sr-only">{target.title}</bdi>}
    </button>}
    {open && results && <TeamJointReview workspaceId={props.workspaceId} projectId={props.projectId}
      memberId={props.memberId} members={props.members ?? null} board={props.board} groupId={results}
      onCard={id => { close(); props.onOpenCard(id); }} close={() => {
        setResults(null);
        if (report?.groups.some(group => group.groupId === results && group.sharedChecks)) setRevision(r => r + 1);
      }} />}
    {open && !results && createPortal(<SignalDialog key={report?.canManage === false ? 'reader' : 'review'} scope={props} signals={signals} hints={hints}
      limited={props.board.truncated || !!report?.truncated || !report} close={close} onResults={setResults}
      refresh={() => setRevision(r => r + 1)} />, document.body)}
  </>;
}

export function TeamManagerAttention(props: Props) {
  if (!props.memberId || (props.overview &&
    (props.overview.projectId !== props.projectId || props.overview.workspaceId !== props.workspaceId))) return null;
  return <Attention key={[props.workspaceId, props.projectId, props.memberId, props.roleRevision, props.canManage].join('/')} {...props} />;
}
