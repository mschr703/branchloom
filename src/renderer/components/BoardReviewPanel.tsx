import { useLayoutEffect, useRef, useState } from 'react';
import { BadgeCheck, Check, Lightbulb, ListChecks, MousePointerClick, PenTool, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type { BoardReview, BoardReviewer, BoardReviewState, ReviewDiscipline } from '../../shared/board-reviews';
import { levelName } from './AgentSetup';
import { boardLabels } from '../board-language';
import { languageLocale } from '../language';
import type { CardDesignCheck as DesignCheck } from '../../shared/design-check';
import { CardDesignCheck } from './CardDesignCheck';
import { roleCopy } from './role-copy';
import { TeamCardCheck } from './TeamCardCheck';
import { TeamReviewSettings } from './TeamReviewSettings';
import { reviewProfile, type ReviewCard, type ReviewData } from './useBoardReviewData';

export function ReviewIcon({ kind, size = 18 }: { kind: ReviewDiscipline; size?: number }) {
  const Icon = { design: PenTool, ux: MousePointerClick, qa: ListChecks, security: ShieldCheck, custom: BadgeCheck }[kind];
  return <Icon size={size} aria-hidden="true" />;
}

export function ProfileSelect({ role, model }: { role: BoardReviewer; model: ReviewData }) {
  const { t, language, pending, data, agents, names, request } = model;
  const agent = role.agentId ? agents.get(role.agentId) : undefined;
  const unassigned = boardLabels(language)('unassigned');
  // Claude Code reviews finished work. The short text opinions stay with Codex.
  const choices = data?.agents.filter(item => role.kind === 'design' || role.kind === 'qa' || item.kind !== 'claude') ?? [];
  if (role.kind === 'custom' && agent?.kind === 'codex') {
    return <span>{[reviewProfile(agent, language), role.level?.model ?? agent.model,
      role.level?.effort && levelName(role.level.effort, language)].filter(Boolean).join(' · ')}</span>;
  }
  if (role.kind === 'custom' || !model.chooses(role) || !choices.length) {
    return <span>{agent ? reviewProfile(agent, language) : unassigned}</span>;
  }
  return <select disabled={!!pending} aria-label={names.get(role.id) + ' · ' + t('profiles')} value={agent?.id ?? ''}
    onChange={event => void request({ action: 'profile', role: role.id, agentId: event.currentTarget.value || null })}>
    <option value="">{unassigned}</option>
    {choices.map(a => {
      const level = role.agentId === a.id ? role.level : undefined;
      return <option key={a.id} value={a.id}>{[reviewProfile(a, language), level?.model ?? a.model,
        level?.effort && levelName(level.effort, language)].filter(Boolean).join(' · ')}</option>;
    })}
  </select>;
}

export function ReviewError({ model }: { model: ReviewData }) {
  return <div className="review-error" role="alert">{model.t('error')}
    <button className="text-button" type="button" onClick={() => void model.request({ action: 'list' })}>
      {boardLabels(model.language)('reload')}</button></div>;
}

const localDesign = (model: ReviewData) => model.localProjectId && typeof window.studio?.designCheck === 'function' ? model.localProjectId : null;

function RecordEditor({ item, card, model }: { item: BoardReview; card: ReviewCard; model: ReviewData }) {
  const { language, t, roles, names, agents, pending, data, request } = model;
  const text = roleCopy(language);
  const role = roles.get(item.role);
  const name = names.get(item.role) ?? item.role;
  const [instruction, setInstruction] = useState(item.instruction);
  const [required, setRequired] = useState(item.required);
  const [preview, setPreview] = useState(false);
  const [evidence, setEvidence] = useState('');
  const [changeApproval, setChangeApproval] = useState(false);
  if (!data) return null;
  const busy = Boolean(pending);
  const consulting = pending?.action === 'consult' && pending.id === item.id;
  const approved = item.status === 'approved';
  const canEdit = data.canEdit && !card.archivedAt;
  const editable = canEdit && (!approved || changeApproval);
  const canRequire = !card.completedAt && item.canRequire !== false;
  const dirty = instruction.trim() !== item.instruction || required !== item.required;
  const agent = role?.agentId ? agents.get(role.agentId) : undefined;
  const opinion = data.opinions.find(o => o.id === item.id);
  const revision = data.revision;
  const { id, version } = item;
  const kind = role?.kind ?? 'custom';
  // The review above sees the real change. An opinion from the title alone would only compete with it.
  const consultable = agent?.kind === 'codex' && !(kind === 'design' && localDesign(model));
  return <section className="review-record" data-dirty={dirty || Boolean(evidence.trim()) || undefined} data-review-kind={kind}>
    <div className="review-line">
      <span className="review-icon"><ReviewIcon kind={kind} /></span>
      <div><b>{name}</b>
        <small>{t(item.status)}{item.approvedAt && ' · ' + new Date(item.approvedAt).toLocaleString(languageLocale(language))}</small>
      </div>
      {editable && <button type="button" disabled={busy} className="icon-button" aria-label={text('remove') + ' · ' + name}
        onClick={() => {
          if (!approved || window.confirm(t('reset') + '\n' + name + ' · ' + text('remove')))
            void request({ action: 'remove', ids: [id], revision });
        }}><Trash2 size={16} aria-hidden /></button>}
    </div>
    {item.status === 'planned' && <p>{t('waiting')}</p>}
    {item.status === 'stale' && <p>{t('changed')}</p>}
    {editable ? <>
      {approved && <p>{t('reset')}</p>}
      <label>{t('instruction')}
        <textarea rows={2} maxLength={500} disabled={busy} placeholder={t(`${kind}Hint`)}
          value={instruction} onChange={e => { setInstruction(e.currentTarget.value); setPreview(false); }} />
      </label>
      {!canRequire ? <p>{t('optional')}</p> : <label className="review-gate">
        <input type="checkbox" checked={required} disabled={busy} onChange={e => { setRequired(e.currentTarget.checked); setPreview(false); }} />
        <span>{t('required')}{!required && <small>{t('optional')}</small>}</span>
      </label>}
      {(dirty || changeApproval) && <div className="review-line">
        <button type="button" className="primary-button small" disabled={busy || !dirty}
          onClick={() => void request({ action: 'update', id, revision, instruction: instruction.trim(), required: canRequire && required })}>{text('save')}</button>
        <button className="text-button" type="button" disabled={busy}
          onClick={() => { setInstruction(item.instruction); setRequired(item.required); setChangeApproval(false); }}>{text('cancel')}</button>
      </div>}
      {!approved && role && <label>{t('profiles')}<ProfileSelect role={role} model={model} /></label>}
      {consulting ? <button className="secondary-button small" type="button"
        onClick={() => void request({ action: 'stop', id })}>{t('stop')}</button>
        : !approved && !dirty && !model.paused && consultable && (preview ? <div className="review-send">
          <p>{t('preview')}</p>
          <blockquote>{card.title}{'\n'}{role?.name}{item.instruction && '\n' + item.instruction}{role?.mission && '\n' + role.mission}</blockquote>
          <label>{t('evidence')}<textarea rows={3} maxLength={1800} value={evidence} disabled={busy}
            onChange={event => setEvidence(event.currentTarget.value)} /></label>
          <div className="review-line">
            <button type="button" className="primary-button small" disabled={busy}
              onClick={async () => {
                const result = await request({ action: 'consult', id, version, revision, agentId: agent!.id,
                  confirmed: true, ...(evidence.trim() ? { evidence: evidence.trim() } : {}) });
                if (result) { setPreview(false); setEvidence(''); }
              }}>{t('send')}</button>
            <button type="button" disabled={busy} className="text-button" onClick={() => { setPreview(false); setEvidence(''); }}>{text('cancel')}</button>
          </div>
        </div> : <button type="button" disabled={busy} className="secondary-button small"
          onClick={() => setPreview(true)}>{t('consult')}</button>)}
    </> : <>
      {item.instruction && <blockquote>{item.instruction}</blockquote>}
      <p>{item.required ? t('required') : t('optional')}</p>
      {canEdit && approved && <button type="button" className="text-button" disabled={busy}
        onClick={() => setChangeApproval(true)}>{t('edit')}</button>}
    </>}
    {opinion && <div className="review-opinion"><small>{t('opinion')} · {opinion.agentName} · {new Date(opinion.at).toLocaleString(languageLocale(language))}</small>
      <blockquote>{opinion.text}</blockquote></div>}
    {editable && item.canSign && !dirty && !preview && <button type="button" disabled={busy} className="secondary-button small"
      onClick={() => {
        if (window.confirm([card.title, name, item.instruction, t('confirm')].filter(Boolean).join('\n\n')))
          void request({ action: 'sign', id, revision, version, confirmed: true });
      }}><Check size={16} aria-hidden />{t('approve')}</button>}
  </section>;
}

export type ReviewPanel = { cardId: string } | 'ideas' | 'profiles';
type Suggestion = BoardReviewState['suggestions'][number];
export function BoardReviewPanel({ model, panel, show, cards, columns, suggestions, assign, close }: {
  model: ReviewData; panel: ReviewPanel; show: (panel: ReviewPanel) => void; close: () => void;
  cards: Map<string, ReviewCard>; columns: { id: string; name: string }[];
  suggestions: Suggestion[]; assign: (role: string, ids: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { t, data, pending, language, byCard, roles, names } = model;
  const card = typeof panel === 'object' && cards.get(panel.cardId);
  const checks = card && byCard.get(card.id) || [];
  const available = data?.reviewers.filter(role => !checks.some(c => c.role === role.id));
  const writable = data?.canEdit && !(card && card.archivedAt);
  const [design, setDesign] = useState<DesignCheck>();
  // What Git says about the finished work counts more than a word in the title.
  const proposed = design && card && design.cardId === card.id && !design.missing ? suggestions.filter(item => item.cardId !== card.id || item.role !== 'design') : suggestions;
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => { if (node.open) node.close?.(); };
  }, []);
  const dismiss = () => {
    const dirty = dialog.current?.querySelector('[data-dirty="true"]');
    if (!dirty || window.confirm(boardLabels(language)('discard'))) close();
  };
  return <dialog className="review-drawer" ref={dialog} aria-labelledby="review-heading"
    onCancel={e => { e.preventDefault(); dismiss(); }}
    onMouseDown={e => { if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left) dismiss(); }}>
    <div className="review-line review-top">
      <span>{card ? ['#' + card.id.slice(0, 6), columns.find(c => c.id === card.columnId)?.name].filter(Boolean).join(' / ') : t('reviewers')}</span>
      <button type="button" className="icon-button" aria-label={t('close')} onClick={dismiss}><X size={18} aria-hidden /></button>
    </div>
    <div className="review-body">
      <h2 id="review-heading">{card ? card.title : t(panel === 'profiles' ? 'profiles' : 'ideas')}</h2>
      {card && <>
        {card.description && <p>{card.description}</p>}
        {localDesign(model) && <CardDesignCheck projectId={localDesign(model)!} cardId={card.id}
          stamp={[card.updatedAt, card.completedAt, roles.get('design')?.agentId, roles.get('qa')?.agentId].join()} assigned={checks.some(check => check.role === 'design')} testerAssigned={checks.some(check => check.role === 'qa')} writable={Boolean(writable && !pending)}
          onPlan={() => assign('design', [card.id])} onCheck={check => {
            // An agent or a reviewer has begun or ended here, and that is what the entries below wait for.
            if (check && design?.cardId === check.cardId && (design.missing !== check.missing || design.review?.state !== check.review?.state || design.testReview?.state !== check.testReview?.state)) model.refresh();
            setDesign(check); void model.reloadMarks();
          }} onStarted={() => void model.request({ action: 'list' })} />}
        {model.teamScope && <TeamCardCheck scope={model.teamScope} cardId={card.id} revision={card.revision ?? 0} stamp={[card.revision, card.updatedAt, card.completedAt, roles.get('design')?.agentId, roles.get('qa')?.agentId].join()}
          writable={!card.archivedAt && !model.paused && !pending} onChange={model.refresh} />}
        <h3>{t('checks')}</h3>
        {!checks.length && <p>{t('empty')}</p>}
        {checks.map(item => <RecordEditor item={item} card={card} model={model}
          key={JSON.stringify([item.id, item.instruction, item.required, item.status])} />)}
        {writable && !!available?.length && <details>
          <summary><Plus size={16} aria-hidden />{t('add')}</summary>
          {available.map(role => <button key={role.id} type="button" className="review-add" data-review-kind={role.kind}
            disabled={!!pending} onClick={() => assign(role.id, [card.id])}>
            <span className="review-icon"><ReviewIcon kind={role.kind} /></span>{names.get(role.id)}<Plus size={15} aria-hidden />
          </button>)}
        </details>}
      </>}
      {panel === 'profiles' && !data?.agents.length && <p>{t('noProfile')}</p>}
      {panel === 'profiles' ? data?.reviewers.filter(role => data.canEdit || model.chooses(role)).map(role => <label key={role.id} className="review-profile" data-review-kind={role.kind}>
        <span className="review-icon"><ReviewIcon kind={role.kind} /></span>
        <b>{names.get(role.id)}</b><ProfileSelect role={role} model={model} />
      </label>) : <>
        {panel === 'ideas' && <p>{t(suggestions.length ? 'reason' : 'noIdeas')}</p>}
        {proposed.map(({ cardId, role, reason }) => {
          const target = cards.get(cardId);
          if (!target || !roles.has(role) || (card && cardId !== card.id)) return null;
          return <section key={JSON.stringify([cardId, role])} className="review-suggestion">
            <div className="review-line"><Lightbulb size={16} aria-hidden />
              {card ? t('ideas') : <button type="button" className="text-button"
                onClick={() => show({ cardId })}>#{cardId.slice(0, 6)} · {target.title}</button>}
            </div>
            <h3>{names.get(role)}</h3><p>{t(reason)}</p>
            {writable && <button type="button" disabled={!!pending} className="secondary-button small"
              onClick={() => assign(role, [cardId])}><Plus size={15} aria-hidden />{t('assign')}</button>}
          </section>;
        })}
      </>}
      {panel === 'profiles' && model.ownWork && <TeamReviewSettings scope={model.ownWork} stamp={[roles.get('design')?.agentId, roles.get('qa')?.agentId].join()} />}
    </div>
    {pending?.action === 'consult' && !(writable && checks.some(r => r.id === pending.id)) &&
      <button type="button" className="secondary-button small" onClick={() => void model.request({ action: 'stop', id: pending.id })}>{t('stop')}</button>}
    {model.error && <ReviewError model={model} />}
    <footer>{t(writable ? 'noRun' : model.teamScope && !data?.canEdit ? 'adminsPlan' : 'readOnly')}</footer>
  </dialog>;
}
