import { useEffect, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { cardFieldLabels, lostConnection } from './team-card-fields-language';

const hidden = '[Sensitive planning text hidden]';
type Plan = { planningArea: string | null; nextStep: string | null; revision: number };
type Props = {
  workspaceId: string; projectId: string; expectedMemberId?: string; card: Plan & { id: string };
  canApply: boolean; offline?: boolean; onReload: () => Promise<void>; onSaved?: () => void;
  onEditing?: (dirty: boolean) => void;
};

/** Canonical planning fields are read-only for members without direct approval rights. */
export function TeamCardPlanningControl(props: Props) {
  const { workspaceId, projectId, card } = props;
  const protectedText = card.planningArea === hidden || card.nextStep === hidden;
  return <PlanningFields key={JSON.stringify([workspaceId, projectId, props.expectedMemberId, card.id, props.canApply, protectedText])}
    {...props} protectedText={protectedText} />;
}

function PlanningFields({ workspaceId, projectId, expectedMemberId, card, canApply, offline, onReload, onSaved, onEditing, protectedText }: Props & { protectedText: boolean }) {
  const language = useUiLanguage();
  const t = cardFieldLabels(language);
  const [draft, setDraft] = useState<{ area: string; step: string; base: Plan } | null>(null);
  const [saved, setSaved] = useState<Plan | null>(null);
  const [operation, setOperation] = useState<'saving' | 'loading' | null>(null);
  const [error, setError] = useState('');
  // A lost reply repeats exactly this request, so the host does not save twice.
  const [unconfirmed, setUnconfirmed] = useState<{ mutationId: string; expectedRevision: number } | null>(null);
  const editable = canApply && !protectedText;
  const locked = operation !== null || Boolean(offline);
  // A successful write can arrive before the next board snapshot.
  const current = saved && saved.revision > card.revision ? saved : card;
  const base = draft?.base ?? current;
  const area = draft?.area ?? current.planningArea ?? '';
  const step = draft?.step ?? current.nextStep ?? '';
  const areaChanged = area.trim() !== (base.planningArea ?? '');
  const stepChanged = step.trim() !== (base.nextStep ?? '');
  // Moving the card also raises its revision. Only another plan makes these entries outdated.
  const stale = current.planningArea !== base.planningArea || current.nextStep !== base.nextStep;
  const canSave = editable && !locked && (areaChanged || stepChanged) && (!stale || unconfirmed);
  const dirty = editable && (areaChanged || stepChanged || Boolean(unconfirmed) || operation === 'saving');
  useEffect(() => { onEditing?.(dirty); }, [dirty, onEditing]);
  useEffect(() => () => onEditing?.(false), [onEditing]);

  function edit(values: { area?: string; step?: string }, against?: Plan) {
    if (!editable || locked) return;
    setDraft(previous => {
      const base = against ?? previous?.base ?? current;
      const area = values.area ?? previous?.area ?? base.planningArea ?? '';
      const step = values.step ?? previous?.step ?? base.nextStep ?? '';
      return area === (base.planningArea ?? '') && step === (base.nextStep ?? '') ? null : { area, step, base };
    });
    setUnconfirmed(null); setError('');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    const request = unconfirmed ?? { mutationId: crypto.randomUUID(), expectedRevision: current.revision };
    setOperation('saving'); setError('');
    try {
      const result = await window.studio.setTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        ...(expectedMemberId && { expectedMemberId }),
        planningArea: area.trim() || null, nextStep: step.trim() || null,
        ...request });
      setSaved(result); setDraft(null); setUnconfirmed(null);
      setOperation('loading');
      onSaved?.();
      try { await onReload(); }
      catch { setError(t('planSavedNotLoaded')); }
    } catch (reason) {
      const message = failureText(reason);
      const uncertain = lostConnection(message);
      setUnconfirmed(uncertain ? request : null);
      setError(uncertain ? t('planUncertain') : message.includes('changed') ? t('planConflict') : message);
    } finally { setOperation(null); }
  }
  // The card shows its confirmed next step above. Members who cannot change the plan only need the remaining fact.
  if (!editable) return protectedText || card.planningArea ? <section className="team-card-planning" aria-label={t('planningForm')}>
    {protectedText ? <small>{t('planProtected')}</small> : <dl className="team-card-fact">
      <dt>{t('area')}</dt><dd><bdi>{card.planningArea}</bdi></dd></dl>}
  </section> : null;
  return <form className="team-card-planning" aria-label={t('planningForm')} onSubmit={(event) => void save(event)}>
    <div className="team-card-planning-heading"><strong>{t('planning')}</strong><span>{t('binding')}</span></div>
    <div className="team-card-planning-fields">
      <label>{t('area')}<input aria-label={t('areaField')} value={area} maxLength={80} disabled={locked}
        onChange={(event) => edit({ area: event.currentTarget.value })} placeholder={t('unset')} /></label>
      <label>{t('step')}<input aria-label={t('stepField')} value={step} maxLength={240} disabled={locked}
        onChange={(event) => edit({ step: event.currentTarget.value })} placeholder={t('unset')} /></label>
    </div>
    {stale && !unconfirmed && <div className="inline-note" role="status">
      {t('planChanged')}
      <div>{t('areaTeam')} · <bdi>{current.planningArea || t('unset')}</bdi></div>
      <div>{t('stepTeam')} · <bdi>{current.nextStep || t('unset')}</bdi></div>
      <button type="button" className="text-button" disabled={locked} onClick={() => edit({
        area: areaChanged ? area : current.planningArea ?? '', step: stepChanged ? step : current.nextStep ?? '',
      }, current)}>{t('keepMine')}</button>
      <button type="button" className="text-button" disabled={locked}
        onClick={() => edit({ area: current.planningArea ?? '', step: current.nextStep ?? '' }, current)}>{t('dropMine')}</button>
    </div>}
    <div className="team-card-planning-actions"><button type="submit" className="secondary-button small"
      disabled={!canSave}>{t(unconfirmed ? 'verify' : 'savePlan')}</button></div>
    {error ? <p role="alert" className="inline-error">{shownFailure(language, error)} <button type="button" className="text-button" disabled={locked}
      onClick={() => void onReload().then(() => setError('')).catch(() => setError(t('reloadFailed')))}>{t('reload')}</button></p> : null}
  </form>;
}
