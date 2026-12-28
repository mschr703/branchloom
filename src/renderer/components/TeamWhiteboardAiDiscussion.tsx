import { ChatStamp, useOwnChatPortrait } from './ChatStamp';
import { useEffect, useId, useRef, useState } from 'react';
import { useChatBesideCard } from './useChatPlacement';
import { WhiteboardChatPanel, useSelectionChat, useSelectionLabels } from './WhiteboardChat';
import { WhiteboardProposal, type ProposalReview } from './WhiteboardProposal';
import { useProposalText } from './whiteboard-proposal-language';
import { agentPrograms } from '../../shared/agent-program';
import { agentKindName } from './AgentIdentity';
import { agentSetup } from './AgentSetup';
import { agentSetupText } from './agent-setup-language';
import { chatAgentText } from './chat-agent-language';
import { projectChatText } from './project-chat-language';
import { useWhiteboardManagerText } from './whiteboard-manager-language';
import { recipientChanged, type ProjectChatRecipient } from '../../shared/project-chat';
import type { TeamWhiteboardAiReply, TeamWhiteboardAiTurn, TeamWhiteboardManager, WhiteboardManagerMissing, WhiteboardManagerState } from '../../shared/team-whiteboard-ai';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX, whiteboardManagerChanged } from '../../shared/team-whiteboard-ai';
import type { TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import { failureText } from '../failure-text';
import { useTeamWhiteboardPhrases, type TeamWhiteboardPhrase } from './team-whiteboard-phrases-language';
import { inWords, type Trouble } from './team-whiteboard-trouble';

/** Two refusals of Ollama say here what to do about them. */
function refusal(reason: unknown): string {
  const own = failureText(reason);
  if (own.includes('Local Ollama rejected the question (HTTP 404)'))
    return 'Dieses Modell ist in Ollama nicht installiert. Wähle ein installiertes Modell.' satisfies TeamWhiteboardPhrase;
  if (own.includes('Local Ollama is unavailable or the question timed out'))
    return 'Ollama ist auf diesem Gerät nicht erreichbar oder die Antwort dauerte zu lange. Prüfe Ollama und versuche es erneut.' satisfies TeamWhiteboardPhrase;
  return own;
}

export function TeamWhiteboardAiDiscussion({ workspaceId, projectId, memberId, snapshot, nodeIds, unavailable, canShare, proposal }: {
  workspaceId: string; projectId: string; memberId: string; snapshot: TeamWhiteboardSnapshot;
  nodeIds: string[]; unavailable: boolean; canShare: boolean;
  /** Edits this member can compare on the canvas. Missing where the host or the rights do not allow it. */
  proposal?: { review: ProposalReview; busy: boolean; applied: string; onAsk(): void; onApply(): void; onShow(boxes: string[]): void };
}) {
  const [question, setQuestion] = useState('');
  const chat = useSelectionChat();
  const labels = useSelectionLabels();
  const t = useTeamWhiteboardPhrases();
  const [provider, setProvider] = useState<'' | 'manager' | 'ollama' | 'codex'>('');
  const [manager, setManager] = useState<TeamWhiteboardManager | null>(null);
  const text = useWhiteboardManagerText();
  const [missing, setMissing] = useState<WhiteboardManagerMissing>();
  const [workflow, setWorkflow] = useState<ProjectChatRecipient | null>();
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const checkAgain = () => setAttempt(value => value + 1);
  const [inlineOpen, setInlineOpen] = useState(false);
  const selectedManager = provider === 'manager' ? manager : null;
  const [reviewRevision, setReviewRevision] = useState<number | null>(null);
  const [model, setModel] = useState('qwen3:4b-instruct');
  const [thinkingMode, setThinkingMode] = useState<'fast' | 'standard'>('fast');
  const [models, setModels] = useState<string[]>([]);
  const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [reply, setReply] = useState<TeamWhiteboardAiReply | null>(null);
  const [turns, setTurns] = useState<Array<TeamWhiteboardAiTurn & { askedAt: string; repliedAt: string; agent?: string }>>([]);
  const [shareBody, setShareBody] = useState('');
  const [mutationId, setMutationId] = useState('');
  const [asking, setAsking] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<Trouble>('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const modelRequest = useRef(0);
  const modelTouched = useRef(false);
  const modelListId = useId();
  const idsKey = [...nodeIds].sort().join(':');
  const codex = provider === 'codex' || provider === 'manager';
  const protectedSource = codex && snapshot.nodes.some(node => node.localAttachment && nodeIds.includes(node.id));
  const reviewing = codex && reviewRevision === snapshot.revision && !unavailable && !protectedSource;
  const askDisabled = !provider || checking || (provider === 'manager' && !manager) || (provider === 'codex' && !workflow) || unavailable || asking || sharing || !question.trim() || question.length > 2_000 ||
    (codex ? protectedSource : modelStatus === 'loading' || !model.trim());

  useEffect(() => () => { modelRequest.current += 1; }, []);

  async function loadModels() {
    if (modelStatus === 'loading') return;
    const request = ++modelRequest.current;
    setModelStatus('loading');
    try {
      const available = await window.studio.localOllamaModels();
      if (modelRequest.current !== request) return;
      setModels(available);
      if (!modelTouched.current) setModel(available.includes('qwen3:4b-instruct') ? 'qwen3:4b-instruct' : available[0] ?? '');
      setModelStatus('ready');
    } catch {
      if (modelRequest.current === request) setModelStatus('error');
    }
  }

  useEffect(() => {
    generation.current += 1;
    setReviewRevision(null);
    setReply(null); setTurns([]); setShareBody(''); setMutationId(''); setError(''); setNotice('');
    setAsking(false); setSharing(false);
    return () => { generation.current += 1; };
  }, [workspaceId, projectId, memberId, idsKey]);

  useEffect(() => { setReviewRevision(null); }, [snapshot.revision, unavailable, protectedSource]);

  const proposalText = useProposalText();
  const comparing = !!proposal?.review.open;
  // A floating chat would hide what is being compared. It stays beside the canvas for the rest of this conversation.
  const [comparedInChat, setComparedInChat] = useState(false);
  useEffect(() => { setComparedInChat(old => chat.active && (old || comparing)); }, [chat.active, comparing]);
  const chatCovers = !useChatBesideCard(comparedInChat) && chat.active;
  const applying = !!proposal?.busy, applied = proposal?.applied;
  const visible = chat.hosted ? chat.active : inlineOpen;
  useEffect(() => {
    if (!visible || unavailable) { setReviewRevision(null); setChecking(false); return; }
    let ignore = false;
    setChecking(true);
    const resolve = async (): Promise<WhiteboardManagerState> => window.studio.whiteboardManager({ workspaceId, projectId, memberId });
    void resolve().catch((): WhiteboardManagerState => ({ manager: null, missing: 'unreachable' })).then(({ manager: current, missing: reason }) => {
      if (ignore) return;
      setChecking(false);
      setMissing(reason);
      // Main checks the manager again before sending. A lost connection alone must not end the conversation.
      if (current?.key === manager?.key || (manager && reason === 'unreachable')) return;
      setManager(current);
      if (provider && provider !== 'manager') return;
      chooseProvider(current ? 'manager' : '');
      if (manager && current) setNotice(text.changed);
    });
    return () => { ignore = true; };
  }, [visible, unavailable, workspaceId, projectId, memberId, attempt]);

  useEffect(() => {
    if (provider !== 'codex') return;
    let ignore = false;
    const resolve = async () => (await window.studio.workflowAgentSettings('private')).recipient ?? null;
    void resolve().catch(() => null).then(current => {
      if (ignore) return;
      setWorkflow(current);
      if (!workflow || current?.key === workflow.key) return;
      forgetConversation();
      if (turns.length) setNotice(text.changed);
    });
    return () => { ignore = true; };
  }, [provider, visible, attempt]);

  // A host revision invalidates a visible model draft even if the box remains selected.
  useEffect(() => {
    const sourceReply = turns[0]?.reply;
    if (!sourceReply || applying) return;
    const ids = new Set(sourceReply.sources.map((source) => source.id));
    const currentConnections = snapshot.edges.filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId))
      .map((edge) => ({ id: edge.id, revision: edge.revision, sourceId: edge.sourceId,
        targetId: edge.targetId, label: edge.label })).sort((a, b) => a.id.localeCompare(b.id));
    if (sourceReply.sources.some((source) => {
      const current = snapshot.nodes.find((node) => node.id === source.id);
      return !current || current.revision !== source.revision || current.title !== source.title ||
        current.description !== source.description || current.planState !== source.planState;
    }) || JSON.stringify(currentConnections) !== JSON.stringify(sourceReply.connections)) {
      generation.current += 1;
      setReply(null); setTurns([]); setShareBody(''); setMutationId('');
      setAsking(false); setSharing(false);
      // The person changed these boxes by applying the proposal.
      if (applied) return;
      setQuestion((current) => current || turns[turns.length - 1]?.question || '');
      setError('Die ausgewählten Quellen wurden geändert. Bitte erneut fragen.' satisfies TeamWhiteboardPhrase);
    }
  }, [snapshot, turns, applying, applied]);

  function forgetConversation() {
    generation.current += 1;
    proposal?.review.discard();
    setReviewRevision(null);
    setReply(null); setTurns([]); setShareBody(''); setMutationId('');
  }

  function chooseProvider(next: typeof provider) {
    forgetConversation();
    setProvider(next); setError(''); setNotice('');
    if (next === 'ollama' && modelStatus === 'idle') void loadModels();
  }

  async function ask() {
    if (askDisabled || (codex && !reviewing)) return;
    const scope = generation.current;
    const asked = question.trim();
    const history = turns.slice(-4);
    const current = proposal?.review.chosen ?? [];
    proposal?.onAsk();
    setReviewRevision(null);
    setAsking(true); setReply(null); setShareBody(''); setMutationId(''); setError(''); setNotice('');
    try {
      const askedAt = new Date().toISOString();
      const request = { workspaceId, projectId, nodeIds: [...nodeIds], question: asked,
        ...(history.length ? { history: history.map(({ question, reply }) => ({ question, reply })) } : {}) };
      const result = await window.studio.discussTeamWhiteboardSelection(codex
        ? { ...request, provider: 'codex', ...(selectedManager ? { managerKey: selectedManager.key } : { recipientKey: workflow!.key }), ...(current.length && { proposal: current }), consent: { confirmed: true, expectedMemberId: memberId, expectedBoardRevision: snapshot.revision } }
        : { ...request, model: model.trim(), thinkingMode });
      if (generation.current !== scope) return;
      if (result.workspaceId !== workspaceId || result.projectId !== projectId || result.memberId !== memberId ||
        (result.provider ?? 'ollama') !== (codex ? 'codex' : 'ollama') || result.managerKey !== selectedManager?.key || (!codex && result.model !== model.trim()) ||
        result.sources.map((source) => source.id).sort().join(':') !== idsKey)
        throw new Error('Die Antwort gehört zu einer anderen Team-Auswahl.' satisfies TeamWhiteboardPhrase);
      setReply(result);
      proposal?.review.offer(result.proposal ?? []);
      setTurns([...history.slice(-3), { question: asked, reply: result, askedAt, repliedAt: new Date().toISOString(),
        agent: codex ? (selectedManager ?? workflow)?.name : undefined }]);
      setQuestion('');
      if (result.citedNodeIds.length) setShareBody([t('Zu {0}:', result.sources.map((source) => source.title).join(' / ')), result.answer,
        t('Quellen:') + ' ' + result.sources.filter((source) => result.citedNodeIds.includes(source.id)).map((source) => `${source.title} (${t('Revision {0}', source.revision)})`).join(', ')].join('\n'));
    } catch (reason) {
      if (generation.current !== scope) return;
      const message = refusal(reason);
      setError(message === recipientChanged ? projectChatText[text.language].changedRecipient : message);
      if (message === recipientChanged || message === whiteboardManagerChanged) checkAgain();
    } finally { if (generation.current === scope) setAsking(false); }
  }

  const earlierTurns = reply ? turns.slice(0, -1) : turns;
  const portrait = useOwnChatPortrait(!unavailable && !!turns.length && (!chat.hosted || chat.active), workspaceId, projectId, memberId);

  async function share() {
    if (!reply || !canShare || unavailable || sharing || asking || !reply.citedNodeIds.length ||
      !shareBody.trim() || shareBody.trim().length + TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.length > 2_000) return;
    const scope = generation.current;
    const id = mutationId || crypto.randomUUID();
    setMutationId(id); setSharing(true); setError(''); setNotice('');
    try {
      const result = await window.studio.shareTeamWhiteboardAiDraft({ reply, mutationId: id, body: shareBody.trim() });
      if (generation.current !== scope) return;
      if (result.message.authorId !== memberId || result.message.projectId !== projectId ||
        result.message.mutationId !== id || result.message.body !== TEAM_WHITEBOARD_AI_MESSAGE_PREFIX + shareBody.trim())
        throw new Error('Der Host bestätigte eine andere Nachricht.' satisfies TeamWhiteboardPhrase);
      setMutationId(''); setNotice('Im Teamgespräch als dein AI-Entwurf geteilt. Keine Planfreigabe.' satisfies TeamWhiteboardPhrase);
    } catch (reason) {
      if (generation.current === scope) setError({ reason: refusal(reason),
        wording: '{0} Prüfe das Teamgespräch und die lokale Warteliste. Ein erneuter Klick verwendet dieselbe Nachrichten-ID.' });
    } finally { if (generation.current === scope) setSharing(false); }
  }

  const comparison = proposal && <>
    <WhiteboardProposal team review={proposal.review} busy={applying} blocked={unavailable || asking}
      onReveal={chatCovers ? chat.finish : undefined} onApply={proposal.onApply} onShow={proposal.onShow} />
    {applied && !asking && !reply && <p className="team-wb-ai-notice" role="status">{applied}</p>}</>;
  const recipient = provider === 'manager' ? selectedManager : workflow;
  const program = agentKindName(recipient?.kind ?? 'codex', text.language), company = agentPrograms[recipient?.kind ?? 'codex'].provider;
  const again = <button type="button" data-team-wb-ai="recheck" onClick={checkAgain}>{agentSetupText(text.language)('recheck')}</button>;
  const boxes = nodeIds.length, compact = boxes > 12;
  const sending = proposal
    ? compact ? t('Mit diesem Klick sendest du deine Frage, Titel, Beschreibungen, Planstatus und Lage von {0} Boxen als kompakte Übersicht und bis zu 24 Verbindungen an {1}.', boxes, company)
      : t('Mit diesem Klick sendest du deine Frage, Titel, Beschreibungen, Planstatus und Lage von {0} {0|Box|Boxen} und bis zu 24 Verbindungen an {1}.', boxes, company)
    : compact ? t('Mit diesem Klick sendest du deine Frage, Titel, Beschreibungen und Planstatus von {0} Boxen als kompakte Übersicht und bis zu 24 Verbindungen an {1}.', boxes, company)
      : t('Mit diesem Klick sendest du deine Frage, Titel, Beschreibungen und Planstatus von {0} {0|Box|Boxen} und bis zu 24 Verbindungen an {1}.', boxes, company);
  const content = <>
    <label>{labels[3]}<select data-team-wb-ai="provider" value={provider} disabled={checking || asking || sharing}
      onChange={event => chooseProvider(event.currentTarget.value as typeof provider)}>
      <option value="" disabled>{checking ? labels[6] : labels[3]}</option>
      {manager && <option value="manager">{labels[4]} · {manager.name}</option>}
      <option value="ollama">{t('Ollama auf diesem Gerät')}</option>
      <option value="codex">{t('Workflow-Agent')}</option>
    </select></label>
    {missing && (!provider || provider === 'manager') && <div data-team-wb-ai="missing" className="team-wb-ai-missing" role="status">
      <p>{text.missing(missing)}{!provider && ' ' + text.choose}</p>{again}</div>}
    {codex ? <>
      {recipient ? <p data-team-wb-ai="recipient">{projectChatText[text.language].recipient} · {agentSetup(recipient, text.language)}.
        {' '}{t('{0} nutzt {1}. Die Antwort bleibt privat, bis du sie teilst.', program, company)}</p>
        : <div data-team-wb-ai="recipient" className="team-wb-ai-missing" role="status">
          <p>{workflow === null ? text.workflowMissing : chatAgentText[text.language].checking}</p>{workflow === null && again}</div>}
      {protectedSource && <p role="alert">{t('Entferne lokale Anhänge aus der Auswahl für den Agenten.')}</p>}
    </> : provider === 'ollama' ? <>
    <p>{compact
      ? t('Ollama auf diesem Gerät erhält den Projektnamen, deine Frage, {0} gespeicherte Boxen als kompakte Übersicht und bis zu 24 Verbindungen. Nur du siehst die Antwort, bis du sie teilst.', boxes)
      : t('Ollama auf diesem Gerät erhält den Projektnamen, deine Frage, {0} {0|gespeicherte Box|gespeicherte Boxen} und bis zu 24 Verbindungen. Nur du siehst die Antwort, bis du sie teilst.', boxes)}</p>
    <label>{t('Lokales Ollama-Modell')}<input value={model} list={modelListId} maxLength={100} disabled={asking || sharing} spellCheck={false}
      onChange={(event) => { modelTouched.current = true; setModel(event.currentTarget.value); generation.current += 1;
        setReply(null); setTurns([]); setShareBody(''); setMutationId(''); }} />
      <datalist id={modelListId}>{models.map((name) => <option key={name} value={name} />)}</datalist>
      <small role="status">{modelStatus === 'loading' ? t('Installierte Modelle werden geladen…')
        : modelStatus === 'ready' ? models.length ? t('{0} installierte Modelle zur Auswahl', models.length) : t('Noch kein Modell installiert. Ein Modell in Ollama laden.')
          : modelStatus === 'error' ? t('Ollama derzeit nicht erreichbar. Modellname kann manuell eingegeben werden.')
            : t('Beim Öffnen werden installierte Modelle angezeigt.')}</small>
    </label>
    <label className="team-wb-ai-mode">{t('Antwortmodus')}<select value={thinkingMode} disabled={asking || sharing}
      onChange={(event) => { setThinkingMode(event.currentTarget.value as 'fast' | 'standard'); generation.current += 1;
        setReply(null); setTurns([]); setShareBody(''); setMutationId(''); setError(''); setNotice(''); }}>
      <option value="fast">{t('Schnell')} · {t('ohne Denkphase')}</option>
      <option value="standard">{t('Modellstandard')}</option>
    </select><small>{t('Der Modellstandard kann länger dauern.')}</small></label>
    </> : null}
    {earlierTurns.length ? <ol className="team-wb-ai-history" aria-label={t('Lokaler Gesprächsverlauf')}>
      {earlierTurns.map((turn, index) => <li key={`${turn.reply.sourceFingerprint}-${index}`}>
        <ChatStamp role="user" picture={portrait} name={t('Du')} at={turn.askedAt} before={earlierTurns[index - 1]?.repliedAt} /><p>{turn.question}</p>
        <ChatStamp role={turn.reply.managerKey ? 'manager' : 'agent'} name={turn.agent || turn.reply.model || t('AI')}
          at={turn.repliedAt} before={turn.askedAt} /><p>{turn.reply.answer}</p>
      </li>)}
    </ol> : null}
    {reply && turns.length > 0 && <div className="wb-conversation">
      <ChatStamp role="user" picture={portrait} name={t('Du')} at={turns.at(-1)?.askedAt} before={turns.at(-2)?.repliedAt} />
      <p className="is-user">{turns.at(-1)?.question}</p></div>}
    {reply ? <div className="team-wb-ai-answer" aria-label={t('AI-Planantwort')}>
      <ChatStamp role={reply.managerKey ? 'manager' : 'agent'} name={turns.at(-1)?.agent || reply.model || t('AI')}
        at={turns.at(-1)?.repliedAt} before={turns.at(-1)?.askedAt} />
      <strong>{t('AI-Entwurf')} · {turns.at(-1)?.agent && <>{reply.model} · </>}{t('keine Freigabe')}</strong><p>{reply.answer}</p>
      <small>{t('Quellen:')} {reply.citedNodeIds.length ? reply.sources.filter((source) => reply.citedNodeIds.includes(source.id))
        .map((source) => `${source.title} · ${t('Revision {0}', source.revision)} · ${source.planState === 'draft' ? t('Entwurf') : t('freigegeben')}`).join('; ') : t('keine belegte Antwort')}</small>
      {canShare && reply.citedNodeIds.length ? <details className="team-wb-ai-share">
        <summary>{t('Im Team teilen…')}</summary>
        <label>{t('Dein AI-Entwurf im Teamgespräch')} <small>{t('Fester Vorspann: {0}', TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.trim())}</small><textarea value={shareBody} maxLength={2_000 - TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.length} rows={5} disabled={sharing || Boolean(mutationId && !error)}
          onChange={(event) => { setShareBody(event.currentTarget.value); setMutationId(''); setError(''); }} /></label>
        <button type="button" disabled={unavailable || sharing || !shareBody.trim() || shareBody.trim().length + TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.length > 2_000 || Boolean(notice)}
          onClick={() => void share()}>{sharing ? t('Teilt…') : mutationId ? t('Dieselbe Nachricht erneut senden') : t('Als meinen Entwurf teilen')}</button>
        <small>{t('Erst dieser Klick sendet eine Nachricht. Die AI kann weder Nachrichten senden noch Pläne freigeben.')}</small>
      </details> : null}
    </div> : null}
    {reply?.proposalRefused && <p className="team-wb-ai-error">{proposalText.refused}</p>}
    {(!chat.hosted || chat.active) && comparison}
    {error ? <p className="team-wb-ai-error" role="alert">{inWords(t, error)}</p> : null}
    {notice ? <p className="team-wb-ai-notice" role="status">{t.message(notice)}</p> : null}
    <label>{turns.length ? t('Rückfrage an die AI') : t('Frage an die AI')}<textarea data-team-wb-ai="question" value={question} maxLength={2_000} rows={3} disabled={!provider || checking || asking || sharing}
      onChange={(event) => { setQuestion(event.currentTarget.value); setReviewRevision(null); }} placeholder={proposal && codex ? t('Was sollen wir klären oder umstellen?') : t('Was sollten wir an diesem Plan klären?')} /></label>
    {reviewing ? <div role="group" aria-label={t('Anfrage an {0} prüfen', program)} className="team-wb-ai-share">
      <p>{sending}
        {turns.length > 0 ? ' ' + t('Die letzten Fragen und Antworten dieses Gesprächs werden mitgesendet (maximal vier).') : ''}{comparing ? ' ' + t('Der offene Vorschlag wird mitgesendet.') : ''}</p>
      <button type="button" data-team-wb-ai="confirm" disabled={askDisabled} onClick={() => void ask()}>{t('Einmal an {0} senden', program)}</button>{' '}
      <button type="button" onClick={() => setReviewRevision(null)}>{t('Abbrechen')}</button>
    </div> : codex ? <button type="button" data-team-wb-ai="review" disabled={askDisabled}
      onClick={() => { setReviewRevision(snapshot.revision); setError(''); }}>
      {asking ? t('Prüft Quellen…') : t('Anfrage an {0} prüfen', program)}
    </button> : <button type="button" disabled={askDisabled} onClick={() => void ask()}>
      {asking ? t('Prüft Quellen…') : turns.length ? t('Rückfrage aus Quellen') : t('Antwort aus Quellen')}
    </button>}
  </>;
  return <><WhiteboardChatPanel chat={chat} titles={nodeIds.map(id => snapshot.nodes.find(n => n.id === id)?.title ?? '…')}
    inline={<details className="team-wb-ai-discussion" onToggle={event => setInlineOpen(event.currentTarget.open)}>
      <summary>{t('Auswahl mit AI besprechen')}</summary>{content}</details>}>
    <div className="team-wb-ai-discussion">{content}</div>
  </WhiteboardChatPanel>{chat.hosted && !chat.active && comparison}</>;
}
