import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Check, CheckCheck, CircleSlash, CircleX, Clock3, Lightbulb, Play, RotateCw, Settings2, Square, SquareCheck, Undo2, UserRoundCheck, X } from 'lucide-react';
import type { BoardReview, BoardReviewer } from '../../shared/board-reviews';
import { boardLabels, boardCount } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { boardPreferenceStorage } from '../board-view-preference';
import { isShortcut } from '../shortcuts';
import { LoaderCircle } from 'lucide-react';
import { verdictIcon } from './DesignReviewResult';
import { reviewCopy } from './board-review-language';
import { reviewTitles, useDesignReviewText } from './design-review-language';
import { BoardReviewPanel, ReviewError, ReviewIcon, type ReviewPanel } from './BoardReviewPanel';
import { FilterChoice } from './FilterMenu';
import { ReviewPicker } from './ReviewPicker';
import type { ReviewCard, ReviewData } from './useBoardReviewData';
import './board-reviews.css';

type Feedback = { message: string; cardId?: string; undo?: { ids: string[]; revision: number } };
type Props = {
  model: ReviewData; cards: ReviewCard[]; visible: ReviewCard[]; columns: { id: string; name: string }[];
  preferenceId: string | null; blocked: boolean; children: ReactNode;
};
type Controls = {
  model: ReviewData; toggle: ReactNode; rail: ReactNode;
  open: (id: string) => void; choose: (id: string) => void;
  /** The card whose reviewers are on screen. */
  shown?: string;
  role?: string; selected: string[]; taken: (id: string) => boolean;
};
const Reviews = createContext<Controls | null>(null);
export const useReviews = () => useContext(Reviews);
export const ReviewToggle = () => useContext(Reviews)?.toggle ?? null;
export const ReviewRail = () => useContext(Reviews)?.rail ?? null;

const reviewStates = ['blank', 'planned', 'ready', 'approved', 'stale'] as const;
export function ReviewFilter({ model }: { model: ReviewData }) {
  if (!model.data) return null;
  return <FilterChoice language={model.language} name={model.t('checks')} label={model.t('checks')} value={model.filter} onChange={model.setFilter}
    options={reviewStates.map(value => ({ value, name: model.t(value) }))} />;
}

/** As a fact of the card, the other checks of the card stand next to its reviewers, also where nobody may assign one. */
export function ReviewCardLink({ id, asFact, worked, children }: { id: string; asFact?: boolean; /** An agent of a member has worked on this shared card, so its device can have it reviewed. */ worked?: boolean; children?: ReactNode }) {
  const ui = useContext(Reviews);
  const t = reviewCopy(useUiLanguage());
  const count = ui ? (ui.model.byCard.get(id)?.length ?? 0) + unplanned(ui.model, id).length : 0;
  const shown = ui?.model.data && (count || ui.model.data.canEdit || ui.model.teamScope && worked) ? ui : null;
  if (asFact) return (shown || children) && <div className="card-overview-reviewers">
    <dt>{t('reviewers')}</dt><dd>{shown && (count ? <ReviewMarks id={id} /> :
      <button type="button" className="text-button" aria-haspopup="dialog" onClick={() => shown.open(id)}>
        <UserRoundCheck size={15} aria-hidden />{t('add')}</button>)}{children}</dd>
  </div>;
  return shown && <button type="button" className="text-button" aria-haspopup="dialog" onClick={() => shown.open(id)}>
    <UserRoundCheck size={16} aria-hidden />{t('reviewers')}{count ? ' · ' + count : ''}</button>;
}

/** What reviewers of members said and which test has failed, although nobody planned a review here. */
const unplanned = (model: ReviewData, id: string) => (model.data?.reviewers ?? []).flatMap(role => {
  const mark = model.markOf(id, role.kind);
  return (mark?.member || mark?.testFailed) && !model.byCard.get(id)?.some(item => item.role === role.id) ? [{ role, mark }] : [];
});

const statusIcons = { planned: Clock3, ready: Play, approved: Check, stale: RotateCw };

export function ReviewMarks({ id, table }: { id: string; table?: boolean }) {
  const ui = useContext(Reviews);
  const r = useDesignReviewText();
  if (!ui) return null;
  const { t, roles, names, agents, markOf, byCard } = ui.model;
  const planned = byCard.get(id) ?? [], more = unplanned(ui.model, id);
  if (!planned.length && !more.length) return null;
  const entry = (key: string, role: BoardReviewer | undefined, name: string, mark: ReturnType<typeof markOf>, item?: BoardReview) => {
    const failed = mark?.testFailed && t('testFailed');
    const Icon = mark?.state === 'running' ? LoaderCircle : failed ? CircleX : mark?.verdict ? verdictIcon(mark.verdict, mark.cause) : item ? statusIcons[item.status] : CircleSlash;
    const said = mark?.state === 'running' ? r('wird geprüft') : mark?.verdict ? [r(reviewTitles(mark.cause)[mark.verdict]), mark.points > 0 && r('{0} {0|Punkt|Punkte}', mark.points)].filter(Boolean).join(', ') : !item && !failed && r('Nicht geprüft');
    const profile = item && role?.agentId && agents.get(role.agentId);
    const label = [name, failed, profile && profile.name, item && t(item.status), said && r('Prüfer: {0}', said), item && t(item.required ? 'required' : 'optional')].filter(Boolean).join(' · ');
    return <button key={key} type="button" data-review-kind={role?.kind ?? 'custom'} data-test-failed={failed ? '' : undefined} title={label}
      className="review-mark" aria-label={label} tabIndex={ui.role ? -1 : undefined} aria-haspopup="dialog"
      onClick={() => ui.open(id)}>
      <ReviewIcon kind={role?.kind ?? 'custom'} size={14} /><span>{!table && failed || name}</span>
      {table ? ' · ' + (failed || said || item && t(item.status)) : <>{!!mark?.points && <b>{mark.points}</b>}<Icon size={13} aria-hidden /></>}
    </button>;
  };
  // Once a person has approved, the advice before does not matter any more.
  return <span className="review-marks">{planned.map(item => entry(item.id, roles.get(item.role), names.get(item.role) ?? item.role, item.status !== 'approved' ? markOf(id, roles.get(item.role)?.kind) : undefined, item))}
    {more.map(({ role, mark }) => entry('said ' + role.id, role, names.get(role.id) ?? role.name, mark))}</span>;
}

/** Cards keep their normal open and drag handlers outside explicit reviewer selection. */
export function useReviewTargets() {
  const ui = useContext(Reviews);
  return (card: ReviewCard) => {
    if (!ui?.model.data || card.archivedAt) return {};
    const target = { 'data-review-target': card.id };
    if (!ui.role) return { target };
    const taken = ui.taken(card.id);
    const checked = ui.selected.includes(card.id);
    const Icon = taken ? CheckCheck : checked ? SquareCheck : Square;
    return {
      target: {
        ...target, 'data-review-kind': ui.model.roles.get(ui.role)?.kind,
        'data-review-pick': taken ? 'taken' : checked ? 'selected' : 'available',
        onClickCapture: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); ui.choose(card.id); },
      },
      button: {
        'aria-label': [card.title, ui.model.names.get(ui.role), taken ? ui.model.t('already') : ui.model.t('assign')].join(' · '),
        'aria-pressed': checked, 'aria-disabled': taken, 'aria-keyshortcuts': undefined,
        draggable: false, onPointerDown: undefined, onKeyDown: undefined,
      },
      check: <Icon size={17} className="review-selection" aria-hidden />,
    };
  };
}

export function ReviewTarget({ card, children }: {
  card: ReviewCard; children: (props: ReturnType<ReturnType<typeof useReviewTargets>>) => ReactNode;
}) {
  return children(useReviewTargets()(card));
}

function readExpanded(key: string) {
  try { return boardPreferenceStorage()?.getItem(key) === 'open'; }
  catch { return false; }
}

export function BoardReviews({ model, cards, visible, columns, preferenceId, blocked, children }: Props) {
  const { t, language, data, ready, error, request, pending, byCard, roles, names } = model;
  const b = boardLabels(language);
  const key = 'branchloom:reviewers:v1:' + encodeURIComponent(preferenceId ?? '');
  const [expanded, setExpanded] = useState(() => readExpanded(key));
  const [panel, setPanel] = useState<ReviewPanel>();
  const [roleId, setRoleId] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [notice, setNotice] = useState<Feedback>();
  const toggleButton = useRef<HTMLButtonElement>(null);
  const toast = useRef<HTMLDivElement>(null);
  const canChoose = ready && data?.canEdit && !blocked;
  const role = canChoose ? roles.get(roleId) : undefined;
  const availableCards = new Map(cards.map(c => [c.id, c]));
  const taken = (id: string) => Boolean(byCard.get(id)?.some(check => check.role === role?.id));
  const selected = chosen.filter(id => visible.some(card => card.id === id && !card.archivedAt) && !taken(id));
  const ideas = data?.suggestions.filter(s => {
    const card = availableCards.get(s.cardId);
    return card && !card.archivedAt && roles.has(s.role) && !byCard.get(s.cardId)?.some(r => r.role === s.role);
  }) ?? [];
  const busy = Boolean(pending);
  useEffect(() => { setExpanded(readExpanded(key)); setPanel(undefined); setNotice(undefined); clear(); }, [key]);
  useEffect(() => { if (!role && roleId) clear(); }, [role?.id, roleId]);
  useEffect(() => {
    if (!ready || !data || (typeof panel === 'object' && !availableCards.has(panel.cardId))) setPanel(undefined);
    if (!data || (notice?.undo && notice.undo.revision !== data.revision)) setNotice(undefined);
  }, [ready, data, cards, panel, notice]);
  useEffect(() => { if (selected.length !== chosen.length) setChosen(selected); }, [selected.length, chosen.length]);
  useEffect(() => {
    if (!notice || panel || !toast.current) return;
    // Card details can still hide the toast after the reviewer dialog closes.
    let active = true;
    let timer: number | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!active) return;
      window.clearTimeout(timer);
      if (entries.at(-1)?.isIntersecting) timer = window.setTimeout(() => setNotice(undefined), 8_000);
    });
    observer.observe(toast.current);
    return () => { active = false; observer.disconnect(); window.clearTimeout(timer); };
  }, [notice, panel]);

  function clear() { setRoleId(''); setChosen([]); }
  function show(next: ReviewPanel) { clear(); setPanel(next); }
  function toggle() {
    try { boardPreferenceStorage()?.setItem(key, expanded ? 'closed' : 'open'); } catch { /* Session only. */ }
    clear(); setExpanded(!expanded);
  }
  function choose(id: string) {
    if (busy || !role || taken(id)) return;
    if (selected.includes(id)) setChosen(selected.filter(other => other !== id));
    else if (selected.length < 50) setChosen([...selected, id]);
  }
  async function assign(reviewer: string, ids: string[]) {
    if (!data?.canEdit || busy || !roles.has(reviewer)) return;
    const targets = ids.filter(id => {
      const card = availableCards.get(id);
      return card && !card.archivedAt && !byCard.get(id)?.some(check => check.role === reviewer);
    });
    if (!targets.length) return;
    const result = await request({ action: 'assign', role: reviewer, cardIds: targets, revision: data.revision,
      required: !roles.get(reviewer)?.advisoryOnly && targets.some(id => !availableCards.get(id)?.completedAt) });
    if (!result) return;
    const added = result.reviews.filter(item => item.role === reviewer && targets.includes(item.cardId)
      && !data.reviews.some(old => old.id === item.id));
    if (!added.length) { setNotice({ message: t('already') }); return; }
    clear();
    const cardId = added.length === 1 ? added[0]?.cardId : undefined;
    setNotice({ message: [names.get(reviewer), cardId ? '#' + cardId.slice(0, 6) : boardCount(language, 'cards', added.length),
      cardId && added[0] ? t(added[0].status) : t('assigned')].join(' · '),
      cardId, undo: { ids: added.map(item => item.id), revision: result.revision } });
  }
  async function undo() {
    if (!data?.canEdit || !notice?.undo) return;
    if (await request({ action: 'remove', ...notice.undo })) setNotice({ message: t('undone') });
  }
  useEffect(() => {
    if (!role) return;
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || (e.target instanceof Element && e.target.closest('dialog, [role=dialog]'))) return;
      if (e.key === 'Escape') { e.preventDefault(); clear(); toggleButton.current?.focus(); }
      else if (isShortcut('send', e) && selected.length) {
        e.preventDefault(); void assign(role.id, selected);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  });

  const toggleControl = ready && <button className="review-toggle" ref={toggleButton} type="button"
    onClick={toggle} aria-expanded={expanded}><UserRoundCheck size={17} aria-hidden />{t('reviewers')}</button>;
  const rail = ready && expanded && <div className="review-rail-wrap">
    {data && <div className="review-rail">
      <div className="review-intro"><b>{t('plan')}</b><small>{data.canEdit ? (blocked ? b('selectDone') : t('hint')) : t('readOnly')}</small></div>
      <div className="review-pickers">
        {data.reviewers.map(r => <ReviewPicker key={r.id} role={r} model={model}
          selected={role?.id === r.id} disabled={!canChoose || busy || (selected.length > 0 && role?.id !== r.id)}
          activate={() => { setNotice(undefined); setChosen([]); setRoleId(role?.id === r.id ? '' : r.id); }}
          assign={id => { if (!selected.length) void assign(r.id, [id]); else choose(id); }} />)}
      </div>
      <div className="review-tools">
        <button type="button" className="text-button" aria-haspopup="dialog" aria-label={t('ideas') + ' · ' + ideas.length}
          title={t('ideas')} onClick={() => show('ideas')}>
          <Lightbulb size={17} aria-hidden /><span>{t('ideas')}</span> <b>{ideas.length}</b>
        </button>
        {(data.canEdit || model.ownWork) && <button type="button" className="icon-button" aria-haspopup="dialog"
          title={t('profiles')} aria-label={t('profiles')} onClick={() => show('profiles')}><Settings2 size={16} aria-hidden /></button>}
      </div>
    </div>}
    {!data && !error && <span role="status">{t('reviewers')} …</span>}
    {error && !panel && <ReviewError model={model} />}
  </div>;
  const controls = { model, toggle: toggleControl, rail, role: role?.id, selected, taken, choose,
    open: (cardId: string) => show({ cardId }), shown: typeof panel === 'object' ? panel.cardId : undefined };
  return <Reviews.Provider value={ready ? controls : null}>
    {children}
    {ready && panel && data && (typeof panel === 'string' || availableCards.has(panel.cardId)) ?
      <BoardReviewPanel key={typeof panel === 'string' ? panel : panel.cardId} panel={panel} model={model} cards={availableCards}
        columns={columns} suggestions={ideas} assign={assign} show={show} close={() => setPanel(undefined)} /> :
      <div className="review-feedback">
        {error && !expanded && (data || panel) && <ReviewError model={model} />}
        {pending?.action === 'consult' && <button className="secondary-button" type="button"
          onClick={() => void request({ action: 'stop', id: pending.id })}>{t('stop')}</button>}
        {role && <div className="review-batch" data-review-kind={role.kind}>
          <span className="review-icon"><ReviewIcon kind={role.kind} /></span>
          <div><b>{names.get(role.id)}</b><small role="status">{selected.length ? b('selected', selected.length) + ' / 50' : b('selectCards')}</small></div>
          <button type="button" className="primary-button" disabled={busy || !selected.length} aria-keyshortcuts="Control+Enter Meta+Enter"
            onClick={() => void assign(role.id, selected)}>{t('assign')}{selected.length ? ' (' + selected.length + ')' : ''}</button>
          <button type="button" className="icon-button" aria-label={b('clear')} onClick={() => { clear(); toggleButton.current?.focus(); }}><X size={17} aria-hidden /></button>
        </div>}
        {notice && <div ref={toast} className="review-toast" role="status">
          <span>{notice.message}</span>
          {notice.cardId && availableCards.has(notice.cardId) && <button type="button" onClick={() => controls.open(notice.cardId!)}>{t('details')}</button>}
          {data?.canEdit && notice.undo && notice.undo.revision === data.revision && <button type="button" disabled={busy} onClick={() => void undo()}>
            <Undo2 size={15} aria-hidden />{t('undo')}</button>}
        </div>}
      </div>}
  </Reviews.Provider>;
}
