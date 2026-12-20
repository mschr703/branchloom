import { useEffect, useState, type ReactNode } from 'react';
import { workerStepForCard, type StepRef, type WorkerStep } from '../../shared/team-worker-step';
import type { LanguagePreference } from '../language';
import { AgentRoleMark, agentRoleName } from './AgentIdentity';
import './team-step-start.css';

const text = {
  de: ['Auftrag für Schritt', 'Nur diesen Schritt bearbeiten', 'Auftrag wird geladen …', 'Schritt hat sich geändert. Öffne die Karte erneut.',
    'Ein neuer Start öffnet den bestätigten Schritt erneut. Prüfe danach die Folgeschritte.', 'Auftrag für diesen Lauf übernehmen', 'Erneut laden'],
  en: ['Task for step', 'Work on this step only', 'Loading task…', 'Step changed. Reopen this card.',
    'A new run reopens the confirmed step. Check the following steps afterwards.', 'Include this task in this run', 'Retry'],
  fr: ['Mission pour l’étape', 'Travailler sur cette étape uniquement', 'Chargement…', 'L’étape a changé. Rouvrez la carte.',
    'Un nouveau lancement rouvre cette étape validée. Vérifiez ensuite les étapes suivantes.', 'Inclure cette mission pour ce lancement', 'Réessayer'],
  'zh-CN': ['当前步骤', '仅执行这一步', '正在加载任务…', '步骤已更改。请重新打开卡片。',
    '再次运行会重新打开已确认的步骤。完成后请检查后续步骤。', '本次运行包含这项任务', '重试'],
  ru: ['Задание для шага', 'Выполнить только этот шаг', 'Загрузка задания…', 'Шаг изменился. Откройте карточку заново.',
    'Новый запуск снова откроет подтверждённый шаг. После этого проверьте следующие шаги.', 'Включить это задание в запуск', 'Повторить'],
} as const;

type Props = {
  workspaceId: string; projectId: string; memberId: string | null | undefined;
  cardId: string; revision: number; step?: StepRef; language: LanguagePreference;
  profileId: string; model: string; disabled: boolean;
  children: (approved: WorkerStep | undefined | null) => ReactNode;
};

/** Undefined is a normal card. Null keeps the start locked until the exact step
 * displayed for the selected local profile has been reviewed. */
export function TeamStepStart(props: Props) {
  const { step, workspaceId, projectId, memberId, cardId, revision, profileId, model, disabled } = props;
  if (!step) return props.children(undefined);
  const scope = [workspaceId, projectId, memberId, cardId, revision, step.planId, step.planRevision, step.step,
    step.stepRevision, !!step.reopen, profileId, model, disabled];
  return <SelectedStep key={JSON.stringify(scope)} {...props} step={step} />;
}

function SelectedStep({ step, workspaceId, projectId, memberId, cardId, revision, language, disabled, children }:
  Props & { step: StepRef }) {
  const [detail, setDetail] = useState<WorkerStep | null>(null);
  const [approved, approve] = useState(false);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const t = text[language];
  useEffect(() => {
    let current = true;
    if (memberId && !disabled) {
      void (async () => {
        const library = await window.studio.teamWorkflowPlans({ workspaceId, projectId, expectedMemberId: memberId,
          operation: { action: 'read', select: step.planId } });
        if (library.workspaceId !== workspaceId || library.projectId !== projectId || library.memberId !== memberId
          || !library.supportsConfirmedSteps) throw Error();
        const value = workerStepForCard(library.selected, step, cardId, revision);
        if (current) setDetail(value);
      })().catch(() => { if (current) fail(true); });
    }
    return () => { current = false; };
  }, [attempt]); // The keyed parent resets this read and consent on any scope change.

  return <>
    {memberId && !disabled && <div className="team-step-start">
      <strong>{t[0]} {step.step}{detail?.role && <> · <AgentRoleMark role={detail.role} /> {agentRoleName(detail.role, language)}</>}</strong>
      {detail ? <>
        <p dir="auto">{detail.instruction || t[1]}</p>
        {step.reopen && <p role="status">{t[4]}</p>}
        <label><input type="checkbox" checked={approved} onChange={event => approve(event.currentTarget.checked)} />{t[5]}</label>
      </> : failed ? <p role="alert">{t[3]} <button type="button" className="text-button"
        onClick={() => { fail(false); retry(n => n + 1); }}>{t[6]}</button></p> : <p role="status">{t[2]}</p>}
    </div>}
    {children(!disabled && memberId && approved ? detail : null)}
  </>;
}
