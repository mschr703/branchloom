import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AdvisoryReceipt } from './AdvisoryReceipt';
import { DesignSkillHint } from './ReviewSkills';
import { DesignConversation } from './DesignConversation';
import { DesignRuleChange } from './DesignRuleChange';
import { guideLabels } from './design-guide-language';
import { previewLabels } from './design-preview-language';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { RefreshCw } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import type { ConversationScope } from '../../shared/conversation-agent';
import { DESIGN_RULE_LIMIT, type DesignReply, type DesignDecision, type DesignDiscussion, type DesignGuide, type DesignRules } from '../../shared/design-guide';
import './design-guide.css';

export interface GuideActions {
  load(): Promise<DesignGuide>;
  discuss(input: DesignDiscussion): Promise<DesignReply>;
  decide(input: DesignDecision): Promise<DesignGuide>;
}

type LocalEdit = { question: string; proposal?: string; draft?: DesignRules; revision: number; localProjectId?: string };
// Unsaved input only, bounded to this window. Restore contents only after the current guide has been authorized.
const ownerEdits = new Map<string, LocalEdit>();
export function hasLocalDesignInput(projectId: string): boolean {
  return [...ownerEdits.values()].some(edit => edit.localProjectId === projectId);
}

interface GuideProps {
  projectId: string; actions?: GuideActions; initial?: DesignGuide; onOpenAgents?: () => void; team?: ConversationScope['team'];
  onRefresh?: () => void;
  paused?: boolean; view?: 'chat' | 'rules'; onView?: (view: 'chat' | 'rules') => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

export function DesignGuidePanel(props: GuideProps) {
  const { projectId, team } = props;
  const language = useUiLanguage();
  const t = guideLabels(language), common = previewLabels(language);
  const [local, setLocal] = useState<DesignGuide>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (team || props.initial) return;
    let active = true;
    setError(''); setLocal(undefined);
    void window.studio.designGuide(projectId).then(guide => {
      if (guide.projectId !== projectId) throw new Error(t('changedProject'));
      if (active) setLocal(guide);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [projectId, Boolean(team), Boolean(props.initial), attempt]);
  const initial = props.initial ?? (!team && local?.projectId === projectId ? local : undefined);
  if (!initial) return error ? <div role="alert" className="inline-error">{shownFailure(language, error)}
    <button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>{t('reload')}</button>
  </div> : <p role="status">{common('loadingRules')}</p>;
  const scope = team ? JSON.stringify(['team', team.workspaceId, projectId, team.expectedMemberId])
    : JSON.stringify(['local', initial.workspaceId, projectId]);
  return <GuideEditor key={scope} {...props} scope={scope} initial={initial} />;
}

type Operation = 'thinking' | 'clearing' | 'saving' | 'approving' | 'revoking' | 'loading';

function GuideEditor({ projectId, actions, initial, onOpenAgents, team, onRefresh, registerLeaveGuard, scope,
  view, onView, paused }: GuideProps & { initial: DesignGuide; scope: string }) {
  const language = useUiLanguage();
  const t = guideLabels(language), common = previewLabels(language);
  const [standaloneView, setStandaloneView] = useState<'chat' | 'rules'>('chat');
  const chat = (view ?? standaloneView) === 'chat';
  const [restored] = useState(() => ownerEdits.get(scope));
  const [conflict, setConflict] = useState(Boolean(restored?.draft && restored.revision !== initial.revision));
  const [guide, setGuide] = useState<DesignReply>(initial);
  const [draft, setDraft] = useState<DesignRules>(restored?.draft ?? initial.draft);
  const [proposal, setProposal] = useState(restored?.proposal);
  const [question, setQuestion] = useState(restored?.question ?? '');
  const [agents, setAgents] = useState<AgentPreset[] | null>();
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [agentReady, setAgentReady] = useState(false);
  const [pending, setPending] = useState<Operation>();
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState(restored ? t('restored') : '');
  const running = useRef(false);
  const rules = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const api: GuideActions = actions ?? {
    load: () => window.studio.designGuide(projectId),
    discuss: input => window.studio.discussDesign(input),
    decide: input => window.studio.decideDesignGuide(input),
  };

  const busy = Boolean(pending) || conflict;
  const key = { projectId, workspaceId: guide.workspaceId, expectedRevision: guide.revision };
  const changed = draft.text !== guide.draft.text || draft.requestScreenshot !== guide.draft.requestScreenshot
    || Boolean(draft.allowOwnerReview) !== Boolean(guide.draft.allowOwnerReview);
  const approved = guide.approved;
  const current = approved && approved.workspaceId === guide.workspaceId;
  const same = current && approved.text === draft.text && approved.requestScreenshot === draft.requestScreenshot
    && Boolean(approved.allowOwnerReview) === Boolean(draft.allowOwnerReview);

  function reconcile(next: DesignGuide) {
    if (next.revision <= guide.revision) return;
    setGuide(next);
    if (changed || proposal) setConflict(true);
    else { setDraft(next.draft); setNotice(t('updated')); }
  }
  useLayoutEffect(() => {
    if (!pending) reconcile(initial);
  }, [initial, guide, pending, changed, proposal]);
  useLayoutEffect(() => {
    if (!chat && moveFocus.current) {
      moveFocus.current = false;
      rules.current?.focus({ preventScroll: true });
    }
  }, [chat]);

  useEffect(() => {
    let active = true;
    const request = window.studio.agents?.();
    if (!request) { setAgents(null); return; }
    void request.then(items => { if (active) setAgents(items); })
      .catch(() => { if (active) setAgents(null); });
    return () => { active = false; };
  }, [profileAttempt]);
  useLayoutEffect(() => {
    ownerEdits.delete(scope);
    if (!changed && !question && !proposal) return;
    if (ownerEdits.size >= 24) ownerEdits.delete(ownerEdits.keys().next().value!);
    ownerEdits.set(scope, { question, draft: changed || proposal ? draft : undefined, proposal,
      revision: conflict ? -1 : guide.revision, localProjectId: team ? undefined : projectId });
  }, [scope, guide, changed, draft, question, proposal, conflict, projectId, Boolean(team)]);
  useLayoutEffect(() => registerLeaveGuard?.(() => !running.current && (!(changed || proposal || question.trim()) ||
    window.confirm(t('leave')))), [registerLeaveGuard, changed, proposal, question, language]);

  // A refresh arriving during a request is reconciled after its response. Never replace local edits on reload.
  async function run(kind: Operation, operation: () => Promise<DesignReply>, success = '') {
    if (running.current || conflict) return;
    running.current = true;
    setPending(kind); setError(''); setNotice('');
    if (kind === 'thinking') setFailure('');
    try {
      const updated = await operation();
      if (updated.projectId !== projectId || updated.workspaceId !== initial.workspaceId) throw new Error(t('changedProject'));
      if (kind === 'loading') {
        reconcile(updated);
        setFailure('');
        return;
      }
      if (updated.revision <= guide.revision) throw new Error(t('conflict'));
      setGuide(updated);
      if (kind === 'thinking') {
        setQuestion('');
        // Preview replies persist only the conversation. Manual changes and screenshot consent stay with the editor.
        if (updated.suggestedText !== undefined)
          setProposal(updated.suggestedText === draft.text.trim() ? undefined : updated.suggestedText);
        else setDraft(updated.draft);
      } else {
        setDraft(updated.draft);
        if (kind === 'saving') setProposal(undefined);
        setNotice(success);
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (kind === 'thinking') setFailure(message || t('failed'));
      else setError(message);
    } finally {
      running.current = false;
      setPending(undefined);
    }
  }

  function ask() {
    if (!question.trim() || busy || !agentReady || paused) return;
    void run('thinking', () => api.discuss({ ...key, question, previewChanges: true,
      draft: proposal ? { ...draft, text: proposal } : draft }));
  }
  function save(next: DesignRules) {
    void run('saving', () => api.decide({ ...key, action: 'save', draft: next }), t('saved'));
  }
  function reload() { void run('loading', api.load); }
  function review() {
    moveFocus.current = true;
    (onView ?? setStandaloneView)('rules');
  }
  const status = pending === 'loading' ? common('loadingRules') : pending && pending !== 'thinking' ? t(pending) : notice;
  const captureSummary = (value: DesignRules) => [value.requestScreenshot ? common('requested') : t('noScreenshot'),
    value.allowOwnerReview ? t('sharingAllowed') : ''].filter(Boolean).join(' · ');

  return <section className="design-guide" aria-label={chat ? common('chat') : common('rules')}>
    {error && <div role="alert" className="inline-error">{shownFailure(language, error)}
      <button type="button" className="text-button" disabled={busy} onClick={reload}>
        <RefreshCw size={15} aria-hidden /> {t('reload')}
      </button>
    </div>}
    <DesignConversation receipt={guide.usage && <AdvisoryReceipt usage={guide.usage} />} active={chat} guide={guide} remote={Boolean(team)} paused={paused} busy={busy}
      sending={pending === 'thinking'} ready={agentReady} canClear={!changed} question={question}
      failure={failure} notice={status} proposal={Boolean(proposal)} conflict={conflict}
      onChange={value => { setQuestion(value); setFailure(''); setNotice(''); }}
      onAsk={ask} onClear={() => void run('clearing', () => api.decide({ ...key, action: 'clearHistory' }), t('cleared'))}
      onReview={review} onReload={reload} onRefresh={onRefresh}
      profile={agents === null ? <div className="conversation-agent inline-error" role="alert">{t('loadAgents')}
        <button type="button" className="text-button" disabled={busy}
          onClick={() => { setAgents(undefined); setProfileAttempt(value => value + 1); }}>{t('reload')}</button>
      </div> : agents ? <><ConversationAgentSetup scope={{ projectId, role: 'design', team }} agents={agents}
        onReadyChange={setAgentReady} disabled={busy} onOpenAgents={onOpenAgents} />
        <DesignSkillHint projectId={projectId} team={team} /></> : null} />
    <div className="design-rules" hidden={chat} ref={rules} tabIndex={-1}>
      {conflict && <div className="design-rule-conflict" role="alert">
        <strong>{t(team ? 'teamConflict' : 'conflict')}</strong>
        <p>{guide.draft.text || t('noText')} · {captureSummary(guide.draft)}</p>
        <div className="design-guide-actions">
          <button type="button" className="secondary-button" onClick={() => { setConflict(false); setError(''); }}>{t('keep')}</button>
          <button type="button" className="secondary-button" onClick={() => {
            setDraft(guide.draft); setProposal(undefined); setConflict(false); setError('');
          }}>{t(team ? 'useTeam' : 'useSaved')}</button>
        </div>
      </div>}
      <section className="design-approved">
        <header><h2>{approved ? t(current ? 'approved' : 'inactive', approved.revision) : t('none')}</h2>
          {approved && <button type="button" className="text-button" disabled={busy || changed}
            onClick={() => void run('revoking', () => api.decide({ ...key, action: 'revoke' }), t('revoked'))}>{t('revoke')}</button>}
          {onRefresh && <button type="button" className="text-button" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden />{common('refresh')}</button>}
        </header>
        {approved?.text && <p>{approved.text}</p>}
        {approved?.requestScreenshot && <p>{captureSummary(approved)}</p>}
        <p className="design-guide-note">{t(guide.workspaceId ? 'teamRules' : 'localRules')}</p>
      </section>
      {status && <p role="status">{status}</p>}
      {proposal && <DesignRuleChange before={draft.text} after={proposal} disabled={busy}
        onApply={() => save({ ...draft, text: proposal })}
        onDiscard={() => { setProposal(undefined); setError(''); setNotice(t('discarded')); }} />}
      <section className="design-rule-editor" hidden={Boolean(proposal)}>
        <header>
          <label htmlFor="design-rule-text">{t(changed || !draft.text ? 'draft' : 'savedDraft')}{changed ? ' · ' + t('unsaved') : ''}</label>
          <span>{draft.text.length} / {DESIGN_RULE_LIMIT}</span>
        </header>
        <textarea id="design-rule-text" rows={6} value={draft.text} maxLength={DESIGN_RULE_LIMIT}
          disabled={busy || Boolean(proposal)} onChange={event => { setDraft({ ...draft, text: event.currentTarget.value }); setNotice(''); }}
          placeholder={t('ruleHint')} />
        <label className="design-proof-choice"><input type="checkbox" checked={draft.requestScreenshot} disabled={busy}
          onChange={event => { setNotice(''); setDraft({ ...draft, requestScreenshot: event.currentTarget.checked,
            allowOwnerReview: event.currentTarget.checked && draft.allowOwnerReview }); }} />
          {t('screenshot')}</label>
        {draft.requestScreenshot && <p className="design-guide-note">{!actions && t('localCapture')} {t('capture')}</p>}
        {guide.workspaceId && draft.requestScreenshot && <>
          <label className="design-proof-choice"><input type="checkbox" checked={Boolean(draft.allowOwnerReview)} disabled={busy}
            onChange={event => { setNotice(''); setDraft({ ...draft, allowOwnerReview: event.currentTarget.checked }); }} />
            {t('share')}</label>
          <p className="design-guide-note">{t('shareLimit')}</p>
        </>}
        <div className="design-guide-actions">
          <button type="button" className={changed ? 'primary-button' : 'secondary-button'} disabled={busy || !changed || Boolean(proposal)}
            onClick={() => save(draft)}>{t('save')}</button>
          <button type="button" className={changed ? 'secondary-button' : 'primary-button'}
            disabled={busy || changed || Boolean(proposal) || Boolean(same) || (!draft.text.trim() && !draft.requestScreenshot)}
            onClick={() => void run('approving', () => api.decide({ ...key, action: 'approve' }))}>{t(guide.workspaceId ? 'approveTeam' : 'approve')}</button>
        </div>
      </section>
    </div>
  </section>;
}
