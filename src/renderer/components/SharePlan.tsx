import { useEffect, useRef, useState } from 'react';
import { ArrowRight, GitBranch } from 'lucide-react';
import type { TransferGit, TransferPreview, TransferTemplateRef } from '../../shared/team-plan-transfer';
import type { SharedProjectTarget } from '../use-team-projects';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { useAgentContextText } from './agent-context-language';
import { AgentContextPart } from './AgentContextPart';
import { referenceText } from './card-reference-language';
import { cardTrashText } from './card-trash-language';
import { teamAccessText } from './team-access-language';
import type { AccountTeam } from './AccountDirectory';
import { TransferChoices } from './TransferChoices';
import { TransferTemplates } from './TransferTemplates';

function LocalGit({ git }: { git: TransferGit }) {
  const t = accountText(useUiLanguage());
  return <section>
    <h3><GitBranch size={16} aria-hidden="true" />Git {git.head && <code>{git.head.slice(0, 10)}</code>}</h3>
    <p>{git.remote ? t('gitOnly') : t('noGit')}</p>
    {git.remote && <small>{t('unconfirmed')}</small>}
    {git.head && <>
      {git.remote && <div className="transfer-stat">{t('ahead')}<b>{git.ahead ?? t('unknown')}</b></div>}
      <details>
        <summary>{t('dirty')} · {git.changes ?? t('unknown')}</summary>
        {git.files.map((file, i) => <div key={i}><bdi>{file}</bdi></div>)}
        {(git.changes ?? 0) > git.files.length && '…'}
      </details>
    </>}
  </section>;
}

function WorkflowOrder({ data }: { data: TransferPreview }) {
  const t = accountText(useUiLanguage());
  const order = data.workflow?.order;
  if (data.blocked || !order?.length) return null;
  return <>
    <details open={order.length <= 4}>
      <summary>{t('workflowOrder')} · {order.length}</summary>
      <div className="transfer-text">
        {order.map(({ first, next }, i) => <div key={i}><bdi>{first}</bdi> → <bdi>{next}</bdi></div>)}
      </div>
    </details>
    {!data.pendingChanges && <small>{data.previouslyImported ? t('checkOrder') : t('workflowGates')}</small>}
  </>;
}

function Summary({ data }: { data: TransferPreview }) {
  const language = useUiLanguage();
  const t = accountText(language), reference = referenceText(language);
  const labels = { project: t('plan'), card: t('cards'), criterion: t('cards'), column: t('columns'), idea: t('ideas'),
    section: 'Whiteboard', edge: t('graph'), node: t('elements'), line: 'Whiteboard' };
  const at = data.blockedAt;
  const localTemplates = (data.workflow?.templates ?? 0) - (data.templatePreview?.selected.length ?? 0);
  return <>
    <section>
      <h3>{t('plan')}</h3>
      <div className="transfer-stat"><span>{t('cards')} · {data.archived} {t('archived')}</span><b>{data.cards}</b></div>
      {!!data.references && <div className="transfer-stat">{reference('included')}<b>{data.references}</b></div>}
      <div className="transfer-stat">{t('columns')}<b>{data.columns}</b></div>
      <div className="transfer-stat">{t('criteria')}<b>{data.criteria}</b></div>
      <div className="transfer-stat">{t('depends')}<b>{data.dependencies}</b></div>
      <WorkflowOrder data={data} />
      <div className="transfer-stat">{t('ideas')}<b>{data.ideas}</b></div>
      <div className="transfer-stat">Whiteboard · {t('elements')}<b>{data.nodes + data.lines + data.sections}</b></div>
      {!!data.boards && <div className="transfer-stat">{t('boards')}<b>{data.boards}</b></div>}
      <div className="transfer-stat">{t('graph')}<b>{data.edges}</b></div>
      <div className="transfer-stat">{t('drafts')}<b>{data.drafts}</b></div>
      {data.blocked ? <p className="inline-error" role="alert">{t('secret')} {at && <strong>
        {labels[at.area as keyof typeof labels]} · {at.index}</strong>}</p> :
        <details><summary>{t('review')}</summary><div className="transfer-text">
          {data.review.map((item, index) => <div key={index}><bdi>{item.title}</bdi>{item.detail && <p dir="auto">{item.detail}</p>}</div>)}
        </div></details>}
    </section>
    <section>
      <h3>{t('localOnly')}</h3>
      {localTemplates > 0 && <div className="transfer-stat">{t('localTemplates')}<b>{localTemplates}</b></div>}
      {Object.entries(data.excluded).map(([field, count]) => count > 0 &&
        <div className="transfer-stat" key={field}>{field === 'releases' ? reference('releases')
          : t(field === 'references' ? 'refs' : field as 'images' | 'notes' | 'attachments' | 'automation')}<b>{count}</b></div>)}
      <small>{t('privateMore')}</small>
    </section>
    <LocalGit git={data.git} />
  </>;
}

export function SharePlan({ team, project, busy, onOpen, onStopped }: {
  team: AccountTeam; project: { id: string; name: string; path?: string }; onStopped?: () => void;
  busy: (working: boolean) => void; onOpen: (project: SharedProjectTarget, manage: boolean) => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language], c = useAgentContextText();
  const [data, setData] = useState<TransferPreview | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [retain, setRetain] = useState(false);
  const [shareContext, setShareContext] = useState(true);
  /** The project moved, but what belongs to its agents did not arrive. */
  const [moved, setMoved] = useState<SharedProjectTarget | null>(null);
  const pending = useRef(false);
  const review = useRef<{ scope: string; includeIds: string[]; templates: TransferTemplateRef[];
    inspect?: TransferTemplateRef } | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { workspaceId, memberId: expectedMemberId } = team;
  const projectId = project.id;
  const scope = JSON.stringify([projectId, workspaceId, expectedMemberId]);
  const reviewed = new Set(data?.choices?.filter(item => item.selected).map(item => item.id));
  const selected = picked ?? reviewed;
  const dirty = selected.size !== reviewed.size || [...selected].some(id => !reviewed.has(id));
  const choosing = !!data?.templatePreview?.inspecting;
  const chosenTemplates = data?.templatePreview?.selected.map(({ id, revision }) => ({ id, revision })) ?? [];
  function refresh(templates: TransferTemplateRef[], inspect?: TransferTemplateRef) {
    if (pending.current || data?.canCancel || data?.previouslyImported) return;
    review.current = { scope, includeIds: [...selected], templates, inspect };
    setData(null);
    setAttempt(n => n + 1);
  }
  const fail = (reason: unknown, sent = false) => {
    const code = String(reason).match(/\b(?:PLAN|CLOUD)_[A-Z]+\b/)?.[0] ?? 'FAILED';
    // Without an answer nobody knows yet whether the team received it.
    setError(sent && code === 'CLOUD_UNAVAILABLE' ? 'UNANSWERED' : code);
  };
  useEffect(() => {
    let live = true;
    setError(''); setData(null); setRetain(false); setPicked(null); setMoved(null);
    const chosen = review.current?.scope === scope ? review.current : null;
    review.current = null;
    void window.studio.previewTeamTransfer({ projectId, workspaceId, expectedMemberId,
      ...(chosen ? { includeIds: chosen.includeIds } : {}),
      ...(chosen?.templates.length ? { includeWorkflowTemplates: chosen.templates } : {}),
      ...(chosen?.inspect && { inspectWorkflowTemplate: chosen.inspect }) }).then(result => {
      if (!live) return;
      if (result.projectId !== projectId || result.workspaceId !== workspaceId || result.expectedMemberId !== expectedMemberId)
        setError('CLOUD_CONFLICT');
      else if (!result.blocked && !result.previouslyImported && !result.canCancel &&
        ((result.templatePreview?.selected.length ?? 0) !== (chosen?.templates.length ?? 0) ||
          result.templatePreview?.selected.some(item => !chosen?.templates.some(ref =>
            item.id === ref.id && item.revision === ref.revision)) ||
          chosen?.inspect?.id !== result.templatePreview?.inspecting?.id ||
          chosen?.inspect?.revision !== result.templatePreview?.inspecting?.revision)) setError('PLAN_CHANGED');
      else setData(result);
    }).catch(e => { if (live) fail(e); });
    return () => { live = false; };
  }, [projectId, workspaceId, expectedMemberId, scope, attempt]);
  async function stop() {
    if (!data?.canCancel || data.previouslyImported || pending.current || !onStopped) return;
    pending.current = true;
    busy(true);
    try {
      await window.studio.cancelTeamTransfer({ projectId, workspaceId, expectedMemberId,
        previewId: data.previewId, confirmed: true });
      onStopped();
    } catch (e) { fail(e, true); }
    finally { pending.current = false; busy(false); }
  }
  async function confirm() {
    if (!data || choosing || dirty || pending.current || data.pendingChanges || data.blocked || (data.localChanged && !retain)) return;
    pending.current = true;
    setConfirming(true);
    busy(true);
    try {
      const result = await window.studio.confirmTeamTransfer({ projectId, workspaceId, expectedMemberId,
        previewId: data.previewId, confirmed: true, retainLocalChanges: retain, ...(data.context?.supported && { shareContext }) });
      const target = { workspaceId, workspaceName: team.workspaceName, projectId: result.id, projectName: result.name, expectedMemberId };
      if (result.context === 'open') setMoved(target); else onOpen(target, false);
    } catch (e) { fail(e, true); }
    finally { pending.current = false; busy(false); setConfirming(false); }
  }
  const problem: Record<string, string> = { PLAN_PENDING: t('pending'), PLAN_ACTIVE: t('busy'), PLAN_INVALID: t('bad'),
    PLAN_REFERENCES: referenceText(language)('sharing'), PLAN_TRASH: cardTrashText[language].planLinked, PLAN_TEMPLATES: t('templateUnsupported'), PLAN_SUBBOARDS: t('subBoards'), PLAN_LIMIT: t('templateLimit'),
    PLAN_LINKED: a.alreadyHosted, PLAN_CHANGED: t('updated'), CLOUD_LOCKED: a.ownerOnly, CLOUD_LIMIT: a.limited,
    CLOUD_UPDATE: t('unsupported'), CLOUD_INVALID: t('bad'), CLOUD_FULL: t('full'), CLOUD_EXPIRED: t('changed'),
    CLOUD_UNAVAILABLE: t('transferOffline'), UNANSWERED: t('transferSent').replace('{0}', () => a.retry) };
  if (error) return <div className="account-form"><p role="alert">{problem[error] || t('retry')}</p>
    <button type="button" className="secondary-button" onClick={() => setAttempt(v => v + 1)}>{a.retry}</button></div>;
  if (!data || data.projectId !== projectId || data.workspaceId !== workspaceId || data.expectedMemberId !== expectedMemberId)
    return <p role="status">{t('checking')}</p>;
  if (moved) return <div className="account-form"><p role="alert">{c('Das Projekt ist beim Team. Projektregeln, Dateipfade und Laufberichte sind noch auf diesem Gerät. Unter „{0}“ kannst du sie nachreichen.', t('backup'))}</p>
    <button type="button" className="primary-button" onClick={() => onOpen(moved, false)}>{c('Projekt öffnen')}</button></div>;
  const context = data.context && <AgentContextPart data={data.context}><label className="account-checkbox"><input type="checkbox" checked={shareContext} disabled={confirming}
    onChange={event => setShareContext(event.currentTarget.checked)} />{c('Beim Teilen mitgeben')}</label></AgentContextPart>;
  // The preview counts the paths as handed over.
  const kept = data.context?.supported && !shareContext ? data.context.context.paths.reduce((sum, { entries }) => sum + entries.length, 0) : 0;
  const full = !data.previouslyImported && data.used >= data.limit;
  return <div className="transfer-plan">
    <div className="account-line"><strong>{data.name || project.name}</strong><ArrowRight size={16} /><bdi>{team.label ?? team.workspaceName} · Cloud</bdi></div>
    {project.path && <small className="account-path"><bdi>{project.path}</bdi></small>}
    {data.canCancel && !data.previouslyImported && onStopped && <div className="account-line">
      <span>{data.pendingChanges ? t('edited') : t('notConfirmed')}</span>
      <button type="button" className="secondary-button" onClick={() => void stop()}>{t('stopTransfer')}</button>
    </div>}
    <div className="transfer-stat">{t('slots')}<b>{data.used} / {data.limit}</b></div>
    {full && <p role="alert">{t('full')}</p>}
    {data.previouslyImported ? <>
      <p>{t('receipt')}</p>
      {!!data.workflowTemplateCount && <p>{t('localTemplates')} · {data.workflowTemplateCount}</p>}
      {data.localChanged && <WorkflowOrder data={data} />}
      {data.blocked && <p role="alert">{t('secret')}</p>}
      {data.localChanged && <label className="account-checkbox"><input type="checkbox" checked={retain}
        onChange={event => setRetain(event.currentTarget.checked)} />{t('differs')}</label>}
      {context}
    </> : <>
      <p>{t('access')}</p>
      {!choosing && !!data.choices?.length && <TransferChoices key={data.previewId} choices={data.choices} selected={selected}
        locked={!!data.canCancel || confirming} dirty={dirty} onChange={setPicked} onReview={() => refresh(chosenTemplates)} />}
      {data.templateSupportMissing && <p role="status">{t('templateUnsupported')}</p>}
      {!dirty && !data.blocked && data.templatePreview && <TransferTemplates data={data.templatePreview}
        locked={!!data.canCancel || confirming} onReview={refresh} />}
      {!dirty && !choosing && <>
        <div className="transfer-blocks"><Summary data={{ ...data, excluded: { ...data.excluded, references: data.excluded.references + kept } }} /></div>
        {context}
        <p>{t('afterTransfer')}</p>
      </>}
    </>}
    <button type="button" className="primary-button" disabled={choosing || dirty || confirming || data.blocked || data.pendingChanges || full || (data.localChanged && !retain)}
      onClick={() => void confirm()}>{data.previouslyImported ? t('open') : t('confirmTransfer')}</button>
  </div>;
}
