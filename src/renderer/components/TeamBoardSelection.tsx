import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TEAM_MOVE_LIMIT } from '../../shared/team-board-change';
import { boardCount, boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { TEAM_PHASE_APPROVAL } from '../../shared/team-phase-rules';
import { teamFailure } from '../team-failure';
import { teamApproval } from '../team-phase-view';
import { phaseRulesCopy } from './phase-rules-language';
import { cardFieldLabels } from './team-card-fields-language';
import { TeamKnowledgeButton, TeamReferenceButton } from './TeamCardReferences';
import './team-board-selection.css';

type Cards = CollaborativeTeamBoard['cards'];
type Column = CollaborativeTeamBoard['columns'][number];
type Options = {
  scopeKey: string; visibleCards: Cards; columns: Column[]; language: LanguagePreference;
  /** The button then keeps its place, even with nothing to select. */ filtered?: boolean;
  enabled: boolean; busy: boolean; busyCardIds?: readonly string[];
  onMove: (cards: Cards, columnId: string) => Promise<boolean>;
};
type State = { scopeKey: string } & (
  | { step: 'select' | 'review'; cards: Cards; target?: Column }
  | { step: 'sending' | 'failed' | 'changed' }
  | { step: 'done'; count: number; name: string }
);
const labels = {
  all: {
    de: 'Alle verschiebbaren Karten in dieser Ansicht', en: 'All movable cards in this view',
    fr: 'Toutes les cartes déplaçables de cette vue', 'zh-CN': '所有可见且可移动的卡片', ru: 'Все видимые карточки, которые можно переместить',
  },
  limit: {
    de: `Wähle bis zu ${TEAM_MOVE_LIMIT} Karten aus oder grenze die Suche ein.`, en: `Select up to ${TEAM_MOVE_LIMIT} cards or narrow your search.`,
    fr: `Sélectionnez jusqu’à ${TEAM_MOVE_LIMIT} cartes ou affinez la recherche.`, 'zh-CN': `最多选择 ${TEAM_MOVE_LIMIT} 张卡片，或缩小搜索范围。`,
    ru: `Выберите до ${TEAM_MOVE_LIMIT} карточек или сузьте поиск.`,
  },
  manual: {
    de: 'Nur Spalten ohne automatischen Agentenstart sind verfügbar.', en: 'Only columns without automatic agent starts are available.',
    fr: 'Seules les colonnes sans démarrage automatique d’agent sont disponibles.', 'zh-CN': '只能选择不会自动启动智能体的列。',
    ru: 'Доступны только столбцы без автозапуска агента.',
  },
  stays: {
    de: 'Bereits in der Zielspalte', en: 'Already in the destination column', fr: 'Déjà dans la colonne cible',
    'zh-CN': '已在目标列中', ru: 'Уже в целевом столбце',
  },
  changed: {
    de: 'Die Auswahl ist nicht mehr aktuell. Wähle die Karten erneut aus.',
    en: 'The selection is out of date. Select the cards again.',
    fr: 'La sélection n’est plus à jour. Sélectionnez à nouveau les cartes.',
    'zh-CN': '所选卡片已发生变化。请重新选择。', ru: 'Выбор устарел. Выберите карточки заново.',
  },
  failed: {
    de: 'Verschieben nicht bestätigt. Lade das Board neu und prüfe die Karten, bevor du es erneut versuchst.',
    en: 'Move unconfirmed. Reload the board and check the cards before trying again.',
    fr: 'Déplacement non confirmé. Rechargez le tableau et vérifiez les cartes avant de réessayer.',
    'zh-CN': '移动尚未确认。请重新加载看板并检查卡片后再试。',
    ru: 'Перемещение не подтверждено. Обновите доску и проверьте карточки перед повторной попыткой.',
  },
} satisfies Record<string, Record<LanguagePreference, string>>;

function MovePreview({ cards, columns, all, target, busy, language, choose, cancel, confirm }: {
  cards: Cards; columns: Column[]; all: Column[]; target?: Column; busy: boolean; language: LanguagePreference;
  choose: (column?: Column) => void; cancel: () => void; confirm: () => void;
}) {
  const t = boardLabels(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const moving = cards.filter(card => card.columnId !== target?.id);
  const fields = cardFieldLabels(language);
  // An approval counts for one card and the result somebody looked at, never for a whole selection.
  const single = new Set(target ? moving.filter(card => teamApproval(all, card, target.id)).map(card => card.id) : []);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="team-selection-preview" aria-label={t('bulkMove')}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <h3>{t('bulkMove')}</h3>
    <label>{t('destination')}
      <select aria-label={t('bulkDestination')} value={target?.id ?? ''} disabled={busy}
        onChange={event => choose(columns.find(column => column.id === event.currentTarget.value))}>
        <option value="" disabled>{t('choose')}</option>
        {columns.filter(column => cards.some(card => card.columnId !== column.id))
          .map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
      </select>
    </label>
    <ul tabIndex={0} aria-label={t('selected', cards.length)}>
      {cards.map(card => <li key={card.id}><span>#{card.id.slice(0, 6)}</span> <bdi>{card.title}</bdi>
        {card.columnId === target?.id && <small>{labels.stays[language]}</small>}
      {target && card.columnId !== target.id && card.workflowBound && <small>{fields('inWorkflow')}</small>}
        {single.has(card.id) && <small>{phaseRulesCopy(language, true)('markApproval')}</small>}
      </li>)}
    </ul>
    <div role="status">{target && <strong>{boardCount(language, 'cards', moving.length)} → <bdi>{target.name}</bdi></strong>}
      <small>{single.size ? teamFailure(TEAM_PHASE_APPROVAL, language) : labels.manual[language]}</small>
      {target && moving.some(card => card.workflowBound) && <small>{fields('workflowMove')}</small>}
    </div>
    <footer><button type="button" className="text-button" onClick={cancel}>{t('cancel')}</button>
      <button type="button" className="primary-button" disabled={busy || !target || !moving.length || single.size > 0} onClick={confirm}>{t('move')}</button>
    </footer>
  </dialog>;
}

export function useTeamBoardSelection({ scopeKey, visibleCards, filtered, columns, enabled, language, busy, busyCardIds = [], onMove }: Options) {
  const t = boardLabels(language);
  const [state, setState] = useState<State | null>(null);
  const sending = useRef(false);
  const manual = columns.filter(column => !column.startsAgent);
  const movable = visibleCards.filter(card => !card.memberRun && !card.runningSince && !busyCardIds.includes(card.id)
    && manual.some(column => column.id !== card.columnId));
  const available = new Map(movable.map(card => [card.id, card]));
  const selection = state?.step === 'select' || state?.step === 'review' ? state : null;
  const target = selection?.target;
  const cards = selection?.cards ?? [];
  // Never silently shrink a reviewed batch or replace its expected revisions with polled ones.
  const stale = cards.some(card => {
    const live = available.get(card.id);
    return !live || live.revision !== card.revision || live.columnId !== card.columnId || live.title !== card.title
      || !!live.workflowBound !== !!card.workflowBound;
  }) || (target && !manual.some(column => column.id === target.id && column.name === target.name));
  const expired = state && (state.scopeKey !== scopeKey || (!enabled && state.step !== 'sending' && state.step !== 'failed')
    || (selection && !cards.length && !movable.length));
  useLayoutEffect(() => {
    if (expired) setState(null);
    else if (stale) setState({ scopeKey, step: 'changed' });
  }, [scopeKey, expired, stale]);
  useEffect(() => {
    if (state?.step !== 'done') return;
    const timer = setTimeout(() => setState(current => current === state ? null : current), 3200);
    return () => clearTimeout(timer);
  }, [state]);

  const selecting = enabled && !expired && !stale && Boolean(selection || state?.step === 'sending');
  const locked = busy || state?.step === 'sending';
  const checked = new Set(cards.map(card => card.id));
  function select(next: Cards) {
    if (!locked && enabled && next.length <= TEAM_MOVE_LIMIT) setState({ scopeKey, step: 'select', cards: next });
  }
  async function confirm() {
    if (!selecting || selection?.step !== 'review' || !target || locked || sending.current) return;
    const moving = cards.filter(card => card.columnId !== target.id);
    if (!moving.length || moving.length > TEAM_MOVE_LIMIT) return;
    const pending = { scopeKey, step: 'sending' } as const;
    sending.current = true;
    setState(pending);
    let ok = false;
    try { ok = await onMove(moving, target.id); }
    catch { /* A missing reply does not tell us whether the server committed the move. */ }
    finally { sending.current = false; }
    setState(current => current !== pending ? current : ok
      ? { scopeKey, step: 'done', count: moving.length, name: target.name }
      : { scopeKey, step: 'failed' });
  }
  function checkbox(card: Cards[number]) {
    if (!selecting || !selection) return null;
    const selected = checked.has(card.id);
    const atLimit = !selected && cards.length >= TEAM_MOVE_LIMIT;
    const disabled = locked || !available.has(card.id) || atLimit;
    const reason = card.memberRun || card.runningSince || busyCardIds.includes(card.id) ? t('agentActive')
      : !available.has(card.id) ? labels.manual[language] : atLimit ? labels.limit[language] : undefined;
    return <label className="team-selection-card" title={reason} onPointerDown={event => event.stopPropagation()}
      onDragStart={event => { event.preventDefault(); event.stopPropagation(); }} onClick={event => event.stopPropagation()}>
      <input type="checkbox" aria-label={t('selectBulk', card.title)} checked={selected} disabled={disabled}
        onChange={() => select(selected ? cards.filter(item => item.id !== card.id) : [...cards, card])} />
    </label>;
  }
  const toggle = enabled && (movable.length || selecting || filtered) ? <button type="button" className="board-selection-toggle secondary-button"
    aria-pressed={selecting} disabled={locked || !movable.length} onClick={() => selecting ? setState(null) : select([])}>
    {selecting ? t('selectDone') : t('selectCards')}
  </button> : null;
  const toolbar = !expired && <>
    {selecting && selection && <div className="team-selection-tools" role="group" aria-label={t('bulk')}>
      {movable.length > TEAM_MOVE_LIMIT ? <span>{labels.limit[language]}</span> : <label>
        <input type="checkbox" disabled={locked} checked={cards.length === movable.length}
          ref={element => { if (element) element.indeterminate = cards.length > 0 && cards.length < movable.length; }}
          onChange={event => select(event.currentTarget.checked ? movable : [])} />
        {labels.all[language]}
      </label>}
      <strong role="status">{t('selected', cards.length)}</strong>
      {cards.length > 0 && <>
        <button type="button" className="text-button" disabled={locked} onClick={() => select([])}>{t('clear')}</button>
        <button type="button" className="secondary-button" disabled={locked} aria-haspopup="dialog"
          onClick={() => setState({ scopeKey, step: 'review', cards })}>{t('bulkMove')}</button>
        <TeamReferenceButton cardIds={cards.map(card => card.id)} className="secondary-button" disabled={locked} done={() => setState(null)} />
        <TeamKnowledgeButton cardIds={cards.map(card => card.id)} className="secondary-button" disabled={locked} done={() => setState(null)} />
      </>}
      {selection.step === 'review' && <MovePreview cards={cards} columns={manual} all={columns} language={language} busy={locked}
        target={target} choose={column => setState({ ...selection, target: column })}
        cancel={() => setState({ scopeKey, step: 'select', cards })} confirm={confirm} />}
    </div>}
    {state?.step === 'sending' && <p className="inline-note" role="status">{t('saving')}</p>}
    {state?.step === 'failed' && <p className="inline-error" role="alert">{labels.failed[language]}</p>}
    {state?.step === 'changed' && <p className="inline-note" role="status">{labels.changed[language]}</p>}
    {state?.step === 'done' && <p className="inline-note" role="status">{state.count === 1
      ? t('movedOne', state.name) : t('bulkMoved', boardCount(language, 'cards', state.count), state.name)}</p>}
  </>;
  return { toggle, toolbar, checkbox, selecting };
}
