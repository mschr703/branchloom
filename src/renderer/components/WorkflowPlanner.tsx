import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import { keptAgents } from '../../shared/agent-removal';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { deviceManagerEfforts } from '../../shared/device-manager';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ListTree, LoaderCircle } from 'lucide-react';
import type { AgentDetection, ProjectSnapshot, WorkflowAgentSettings, WorkflowProposal } from '../../shared/types';
import { canAdvise, isAdviceProgram } from '../../shared/advice';
import type { ReviewedPlan } from '../../shared/plan-review';
import type { Mutate } from './shared';
import { PlanReviewPanel } from './PlanReviewPanel';
import { ReviewRulesPanel } from './ReviewRulesPanel';
import { WorkflowProposalEditor } from './WorkflowProposalEditor';
import { workflowRevisionRequest } from '../workflow-revision';

interface Props { language?: LanguagePreference; snapshot: ProjectSnapshot; mutate: Mutate; openPlan?: { id: string; token: number } | null; onOpenCard?: (id: string) => void }
const emptySettings: WorkflowAgentSettings = { agentId: null, model: null, effort: null };

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function ProposalPreview({ language: preference, proposal, snapshot, onAccept, accepting, accepted = false, acceptDisabled = false }: {
  language?: LanguagePreference;
  proposal: WorkflowProposal; snapshot: ProjectSnapshot; onAccept: () => void; accepting: boolean; accepted?: boolean; acceptDisabled?: boolean;
}) {
  const currentLanguage = useUiLanguage();
  const t = workflowLabels(preference ?? currentLanguage);
  const route = proposal.columnIds.map((id) => snapshot.columns.find((column) => column.id === id));
  const cited = [...proposal.explanation.matchAll(/\[(card|column):([^\]]+)\]/g)].flatMap((match) => {
    if (match[1] === 'card') {
      const card = snapshot.cards.find((item) => item.id === match[2]);
      return card ? [{ key: `card:${card.id}`, label: t('cardRef', card.title) }] : [];
    }
    const column = snapshot.columns.find((item) => item.id === match[2]);
    return column ? [{ key: `column:${column.id}`, label: t('columnRef', column.name) }] : [];
  });
  return <section className="proposal-preview" aria-label={t('preview')}>
    <div className="proposal-heading"><div><span className="workflow-kicker"><ListTree size={14} /> {t('proposal')}</span><h3>{proposal.title}</h3></div><span className="state-badge">{accepted ? t('accepted') : t('notAccepted')}</span></div>
    <p>{proposal.explanation}</p>
    {cited.length ? <div className="workflow-plan-citations"><strong>{t('references')}</strong><ul>{[...new Map(cited.map((item) => [item.key, item])).values()].map((item) => <li key={item.key}>{item.label}</li>)}</ul></div> : null}
    <div className="proposal-grid"><div><h4>{t('cards')}</h4><ol className="proposal-cards">{proposal.cards.map((card, index) => <li key={index}><strong>{card.title}</strong><span>{card.description}</span></li>)}</ol></div><div><h4>{t('routeAgents')}</h4><div className="proposal-route">{route.map((column, index) => {
      const agent = snapshot.agents.find((item) => item.id === column?.agentId);
      return <span key={`${index}-${column?.id ?? 'missing'}`}><span className="route-number">{index + 1}</span><span><strong>{column?.name ?? t('unknownColumn')}</strong><small>{agent ? <AgentIdentity agent={agent} /> : t('manualStep')} · {column?.autoStart ? t('auto') : t('beforeStart')}</small></span>{index < route.length - 1 ? <ArrowRight size={13} /> : null}</span>;
    })}</div></div></div>
    <div className="proposal-footer"><span>{t('acceptHint')}</span><button className="primary-button" type="button" disabled={accepted || acceptDisabled || accepting || proposal.cards.length === 0 || route.length === 0} onClick={onAccept}>{accepting ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} {t('accept')}</button></div>
  </section>;
}

export function WorkflowPlanner({ language: preference, snapshot, mutate, openPlan, onOpenCard }: Props) {
  const currentLanguage = useUiLanguage();
  const language = preference ?? currentLanguage;
  const t = workflowLabels(language);
  const [settings, setSettings] = useState<WorkflowAgentSettings>(emptySettings);
  const [stored, setStored] = useState<WorkflowAgentSettings>(emptySettings);
  const [loaded, setLoaded] = useState(false);
  const codex = useCodexModels(loaded);
  const [detections, setDetections] = useState<AgentDetection[]>([]);
  const [request, setRequest] = useState('');
  const [feedback, setFeedback] = useState('');
  const [proposalDraft, setProposalDraft] = useState<WorkflowProposal | null>(null);
  const [plans, setPlans] = useState<ReviewedPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'plan' | 'revise' | 'edit' | 'accept' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rulesRevision, setRulesRevision] = useState(0);
  const currentProjectId = useRef(snapshot.project.id);
  const handledPlanToken = useRef<number | null>(null);
  const [pendingPlanFocus, setPendingPlanFocus] = useState<{ id: string; token: number } | null>(null);
  const planReviewElement = useRef<HTMLDivElement>(null);
  currentProjectId.current = snapshot.project.id;

  useEffect(() => {
    let active = true;
    setLoaded(false);
    Promise.all([window.studio.workflowAgentSettings(), window.studio.locateAgents?.({
      profileIds: snapshot.agents.filter(canAdvise).map(agent => agent.id),
    }).catch(() => []) ?? []])
      .then(([saved, available]) => { if (active) { setSettings(saved); setStored(saved); setDetections(available); setLoaded(true); } })
      .catch((reason: unknown) => { if (active) { setError(errorMessage(reason)); setLoaded(true); } });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setPlans([]); setSelectedPlanId(null); setNotice('');
    void window.studio.reviewedPlans(snapshot.project.id).then((items) => {
      if (active) { setPlans(items); setSelectedPlanId(items[0]?.id ?? null); setRequest(items[0]?.request ?? ''); }
    }, (reason) => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [snapshot.project.id]);

  useEffect(() => {
    if (!openPlan || handledPlanToken.current === openPlan.token) return;
    const target = plans.find((item) => item.id === openPlan.id);
    if (!target) return;
    handledPlanToken.current = openPlan.token;
    setSelectedPlanId(target.id);
    setRequest(target.request);
    setPendingPlanFocus({ id: target.id, token: openPlan.token });
  }, [openPlan?.id, openPlan?.token, plans]);

  const planDraft = plans.find((item) => item.id === selectedPlanId) ?? null;
  useEffect(() => { setProposalDraft(planDraft ? structuredClone(planDraft.proposal) : null); setFeedback(''); }, [planDraft?.id]);
  useLayoutEffect(() => {
    if (!pendingPlanFocus || planDraft?.id !== pendingPlanFocus.id || !planReviewElement.current) return;
    planReviewElement.current.focus();
    planReviewElement.current.scrollIntoView({ block: 'center' });
    setPendingPlanFocus(null);
  }, [pendingPlanFocus, planDraft?.id]);
  const changedRequest = Boolean(planDraft && request.trim() !== planDraft.request);
  const changedProposal = Boolean(planDraft && proposalDraft && JSON.stringify(proposalDraft) !== JSON.stringify(planDraft.proposal));

  const selected = snapshot.agents.find((agent) => agent.id === settings.agentId);
  const selectedDetection = selected && detections.find((item) => item.kind === selected.kind && item.command === selected.command);
  const missingCli = selected && selectedDetection?.available === false;
  const needsProof = levelNeedsProof(selected, { model: settings.model ?? '', effort: settings.effort ?? '' }, stored, codex.models, deviceManagerEfforts);
  const unsupportedPlanner = selected && !isAdviceProgram(selected.kind);

  function changeSettings(next: WorkflowAgentSettings) {
    setSettings(next); setNotice(''); setError('');
  }

  async function save() {
    setBusy('save'); setError(''); setNotice('');
    try {
      const saved = await window.studio.saveWorkflowAgentSettings(settings);
      setSettings(saved); setStored(saved); setNotice(t('agentSaved'));
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  }

  async function plan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected?.enabled || unsupportedPlanner || missingCli || !request.trim()) return;
    setBusy('plan'); setError(''); setNotice('');
    const projectId = snapshot.project.id;
    try {
      const saved = await window.studio.saveWorkflowAgentSettings(settings);
      setSettings(saved);
      const result = await window.studio.proposeReviewedWorkflow({ projectId, request: request.trim() });
      if (currentProjectId.current === projectId) {
        const next = await window.studio.reviewedPlans(projectId);
        if (currentProjectId.current === projectId) { setPlans(next); setSelectedPlanId(result.id); }
      }
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  }

  async function accept() {
    if (!planDraft || planDraft.state !== 'open' || changedRequest || changedProposal) return;
    setBusy('accept'); setError(''); setNotice('');
    const created = await mutate(() => window.studio.acceptReviewedPlan({ planId: planDraft.id, fingerprint: planDraft.fingerprint }));
    if (created) {
      const projectId = snapshot.project.id;
      const next = await window.studio.reviewedPlans(projectId);
      if (currentProjectId.current === projectId) { setPlans(next); setNotice(t('created')); }
    }
    setBusy(null);
  }

  async function revise(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!planDraft || planDraft.state !== 'open' || changedRequest || changedProposal || !selected?.enabled || unsupportedPlanner || missingCli || busy || !feedback.trim()) return;
    setBusy('revise'); setError(''); setNotice('');
    const projectId = snapshot.project.id;
    try {
      const revisedRequest = workflowRevisionRequest(planDraft, feedback);
      await window.studio.saveWorkflowAgentSettings(settings);
      const revised = await window.studio.proposeReviewedWorkflow({ projectId, request: revisedRequest });
      if (currentProjectId.current === projectId) {
        setPlans(await window.studio.reviewedPlans(projectId)); setSelectedPlanId(revised.id); setRequest(revised.request);
        setNotice(t('revised'));
      }
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  }

  async function saveEditedProposal() {
    if (!planDraft || !proposalDraft || planDraft.state !== 'open' || changedRequest || !changedProposal || busy) return;
    setBusy('edit'); setError(''); setNotice('');
    try {
      const revised = await window.studio.reviseReviewedPlan({ planId: planDraft.id, fingerprint: planDraft.fingerprint, proposal: proposalDraft });
      if (currentProjectId.current === snapshot.project.id) {
        setPlans(await window.studio.reviewedPlans(snapshot.project.id)); setSelectedPlanId(revised.id); setRequest(revised.request);
        setNotice(t('revisionSaved'));
      }
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  }

  return <section className="workflow-planner panel" aria-label={t('globalAgent')}>
    <div className="planner-head"><div><h3>{t('plan')}</h3><p>{t('planHint')}</p></div></div>
    <div className="planner-settings">
      <label>{t('agent')}<select value={settings.agentId ?? ''} disabled={!loaded || busy !== null} onChange={(event) => { const agentId = event.target.value || null; changeSettings(agentId === stored.agentId ? stored : { agentId, model: null, effort: null }); }}><option value="">{t('chooseAgent')}</option>{keptAgents(snapshot.agents).map((agent) => <option key={agent.id} value={agent.id}>{agentOptionLabel(agent, 'planning', language)}{agent.enabled ? '' : t('disabledOption')}</option>)}</select></label>
      <AgentModelFields profile={selected} model={settings.model ?? ''} effort={settings.effort ?? ''} codex={codex} place={deviceManagerEfforts} disabled={!loaded || busy !== null}
        onModel={(model, effort) => changeSettings({ ...settings, model: model || null, effort: (effort || null) as WorkflowAgentSettings['effort'] })}
        onEffort={(effort) => changeSettings({ ...settings, effort: (effort || null) as WorkflowAgentSettings['effort'] })} />
      <button className="secondary-button" type="button" disabled={!loaded || busy !== null || needsProof} onClick={() => void save()}>{busy === 'save' ? <LoaderCircle className="spin" size={14} /> : null} {t('saveSettings')}</button>
    </div>
    {snapshot.agents.length === 0 ? <p className="planner-hint">{t('noCLI')}</p> : null}
    {selected && !selected.enabled ? <p className="inline-error" role="alert">{t('disabled')}</p> : null}
    {unsupportedPlanner ? <p className="inline-error" role="alert">{t('adviceOnly')}</p> : null}
    {missingCli ? <p className="inline-error" role="alert">{t('missingPrefix')}<AgentIdentity agent={selected} role="planning" />{t('missingSuffix')}</p> : null}
    <form className="planner-request" onSubmit={(event) => void plan(event)}><label htmlFor="workflow-request">{t('goal')}</label><textarea id="workflow-request" rows={4} maxLength={8000} value={request} disabled={busy !== null} onChange={(event) => { setRequest(event.target.value); setNotice(''); }} placeholder={t('goalHint')} /><div className="planner-request-actions"><details className="workflow-context-disclosure"><summary>{t('data')}</summary><p>{t('dataHint')}</p></details><button className="primary-button" type="submit" disabled={!loaded || busy !== null || !selected?.enabled || Boolean(unsupportedPlanner) || Boolean(missingCli) || !request.trim()}>{busy === 'plan' ? <LoaderCircle className="spin" size={15} /> : <ListTree size={15} />} {t('propose')}</button></div></form>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="planner-notice" role="status">{notice}</p> : null}
    {plans.length ? <label className="field-label">{t('savedPlans')}<select value={selectedPlanId ?? ''} onChange={(event) => { const next = plans.find((item) => item.id === event.target.value); setSelectedPlanId(event.target.value); if (next) setRequest(next.request); }}>{plans.map((item) => <option key={item.id} value={item.id}>{item.proposal.title} · {item.state === 'open' ? t('open') : item.state === 'accepted' ? t('acceptedMark') : t('older')}</option>)}</select></label> : null}
    {changedRequest ? <p className="inline-note" role="status">{t('changed')}</p> : null}
    {planDraft ? <div id="workflow-plan-review" ref={planReviewElement} tabIndex={-1} role="region" aria-label={t('savedProposal', planDraft.proposal.title)}>
      <ProposalPreview language={language} proposal={planDraft.proposal} snapshot={snapshot} onAccept={() => void accept()} accepting={busy === 'accept'} accepted={planDraft.state === 'accepted'} acceptDisabled={changedRequest || changedProposal || planDraft.state !== 'open'} />
      {proposalDraft && planDraft.state === 'open' ? <WorkflowProposalEditor proposal={proposalDraft} columns={snapshot.columns} changed={changedProposal} saving={busy === 'edit'} disabled={busy !== null || changedRequest} onChange={setProposalDraft} onSave={() => void saveEditedProposal()} onReset={() => setProposalDraft(structuredClone(planDraft.proposal))} /> : null}
      {planDraft.state === 'open' ? <form className="workflow-revision-chat" aria-label={t('discuss')} onSubmit={(event) => void revise(event)}>
        <div><strong>{t('discussTitle')}</strong><p>{t('discussHint')}</p></div>
        <label htmlFor="workflow-revision-feedback">{t('message')}<textarea id="workflow-revision-feedback" rows={3} maxLength={2000} value={feedback} disabled={busy !== null} onChange={(event) => setFeedback(event.target.value)} placeholder={t('messageHint')} /></label>
        <button className="secondary-button" type="submit" disabled={busy !== null || !selected?.enabled || Boolean(unsupportedPlanner) || Boolean(missingCli) || !feedback.trim() || changedRequest || changedProposal}>{busy === 'revise' ? <LoaderCircle className="spin" size={15} /> : null} {t('send')}</button>
      </form> : null}
      <PlanReviewPanel plan={planDraft} onRuleSaved={() => setRulesRevision((value) => value + 1)} />
    </div> : null}
    <ReviewRulesPanel projectId={snapshot.project.id} refreshKey={rulesRevision} team={Boolean(snapshot.team)} onOpenCard={onOpenCard} />
  </section>;
}
