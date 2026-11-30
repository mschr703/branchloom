import { useEffect, useId, useRef, useState } from 'react';
import type { TeamWhiteboardAiReply, TeamWhiteboardAiTurn } from '../../shared/team-whiteboard-ai';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../shared/team-whiteboard-ai';
import type { TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';

function errorText(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (message.includes('Local Ollama rejected the question (HTTP 404)'))
    return 'Dieses Modell ist in Ollama nicht installiert. Wähle ein installiertes Modell.';
  if (message.includes('Local Ollama is unavailable or the question timed out'))
    return 'Ollama ist auf diesem Gerät nicht erreichbar oder die Antwort dauerte zu lange. Prüfe Ollama und versuche es erneut.';
  return message.replace(/^Error invoking remote method '[^']+': Error: /u, '');
}

export function TeamWhiteboardAiDiscussion({ workspaceId, projectId, memberId, snapshot, nodeIds, unavailable, canShare }: {
  workspaceId: string; projectId: string; memberId: string; snapshot: TeamWhiteboardSnapshot;
  nodeIds: string[]; unavailable: boolean; canShare: boolean;
}) {
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState('qwen3:4b-instruct');
  const [thinkingMode, setThinkingMode] = useState<'fast' | 'standard'>('fast');
  const [models, setModels] = useState<string[]>([]);
  const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [reply, setReply] = useState<TeamWhiteboardAiReply | null>(null);
  const [turns, setTurns] = useState<TeamWhiteboardAiTurn[]>([]);
  const [shareBody, setShareBody] = useState('');
  const [mutationId, setMutationId] = useState('');
  const [asking, setAsking] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const modelRequest = useRef(0);
  const modelTouched = useRef(false);
  const modelListId = useId();
  const idsKey = [...nodeIds].sort().join(':');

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
    setReply(null); setTurns([]); setShareBody(''); setMutationId(''); setError(''); setNotice('');
    setAsking(false); setSharing(false);
    return () => { generation.current += 1; };
  }, [workspaceId, projectId, memberId, idsKey]);

  // A host revision invalidates a visible model draft even if the box remains selected.
  useEffect(() => {
    const sourceReply = turns[0]?.reply;
    if (!sourceReply) return;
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
      setQuestion((current) => current || turns[turns.length - 1]?.question || '');
      setAsking(false); setSharing(false);
      setError('Die ausgewählten Quellen wurden geändert. Bitte erneut fragen.');
    }
  }, [snapshot, turns]);

  async function ask() {
    if (unavailable || asking || sharing || modelStatus === 'loading' || !question.trim() || question.length > 2_000) return;
    const scope = generation.current;
    const asked = question.trim();
    const history = turns.slice(-4);
    setAsking(true); setReply(null); setShareBody(''); setMutationId(''); setError(''); setNotice('');
    try {
      const result = await window.studio.discussTeamWhiteboardSelection({ workspaceId, projectId,
        nodeIds: [...nodeIds], question: asked, model: model.trim(), thinkingMode,
        ...(history.length ? { history } : {}) });
      if (generation.current !== scope) return;
      if (result.workspaceId !== workspaceId || result.projectId !== projectId || result.memberId !== memberId || result.model !== model.trim() ||
        result.sources.map((source) => source.id).sort().join(':') !== idsKey)
        throw new Error('Die Antwort gehört zu einer anderen Team-Auswahl.');
      setReply(result);
      setTurns([...history.slice(-3), { question: asked, reply: result }]);
      setQuestion('');
      if (result.citedNodeIds.length) setShareBody(`Zu ${result.sources.map((source) => source.title).join(' / ')}:\n${result.answer}\nQuellen: ${result.sources.filter((source) => result.citedNodeIds.includes(source.id)).map((source) => `${source.title} (Revision ${source.revision})`).join(', ')}`);
    } catch (reason) { if (generation.current === scope) setError(errorText(reason)); }
    finally { if (generation.current === scope) setAsking(false); }
  }

  const earlierTurns = reply ? turns.slice(0, -1) : turns;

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
        throw new Error('Der Host bestätigte eine andere Nachricht.');
      setMutationId(''); setNotice('Im Teamgespräch als dein AI-Entwurf geteilt. Keine Planfreigabe.');
    } catch (reason) {
      if (generation.current === scope) setError(`${errorText(reason)} Prüfe das Teamgespräch und die lokale Warteliste. Ein erneuter Klick verwendet dieselbe Nachrichten-ID.`);
    } finally { if (generation.current === scope) setSharing(false); }
  }

  return <details className="team-wb-ai-discussion" onToggle={(event) => {
    if (event.currentTarget.open && modelStatus === 'idle') void loadModels();
  }}>
    <summary>Auswahl mit AI besprechen</summary>
    <p>Projektname, Frage, diese {nodeIds.length} gespeicherte{nodeIds.length === 1 ? '' : 'n'} Box{nodeIds.length === 1 ? '' : 'en'} und ihre direkte Verbindung werden an Ollama auf diesem Gerät übergeben. Rückfragen behalten höchstens vier lokale Gesprächsrunden. Dieser Pfad stellt dem Modell keine Datei- oder Teamwerkzeuge bereit. Entwürfe bleiben ungeprüft.</p>
    <label>Lokales Ollama-Modell<input value={model} list={modelListId} maxLength={100} disabled={asking || sharing} spellCheck={false}
      onChange={(event) => { modelTouched.current = true; setModel(event.currentTarget.value); generation.current += 1;
        setReply(null); setTurns([]); setShareBody(''); setMutationId(''); }} />
      <datalist id={modelListId}>{models.map((name) => <option key={name} value={name} />)}</datalist>
      <small role="status">{modelStatus === 'loading' ? 'Installierte Modelle werden geladen…'
        : modelStatus === 'ready' ? models.length ? `${models.length} installierte Modelle zur Auswahl` : 'Noch kein Modell installiert. Ein Modell in Ollama laden.'
          : modelStatus === 'error' ? 'Ollama derzeit nicht erreichbar. Modellname kann manuell eingegeben werden.'
            : 'Beim Öffnen werden installierte Modelle angezeigt.'}</small>
    </label>
    <label className="team-wb-ai-mode">Antwortmodus<select value={thinkingMode} disabled={asking || sharing}
      onChange={(event) => { setThinkingMode(event.currentTarget.value as 'fast' | 'standard'); generation.current += 1;
        setReply(null); setTurns([]); setShareBody(''); setMutationId(''); setError(''); setNotice(''); }}>
      <option value="fast">Schnell · ohne Denkphase</option>
      <option value="standard">Modellstandard</option>
    </select><small>Der Modellstandard kann länger dauern.</small></label>
    {earlierTurns.length ? <ol className="team-wb-ai-history" aria-label="Lokaler Gesprächsverlauf">
      {earlierTurns.map((turn, index) => <li key={`${turn.reply.sourceFingerprint}-${index}`}>
        <p><strong>Du</strong> {turn.question}</p><p><strong>AI</strong> {turn.reply.answer}</p>
      </li>)}
    </ol> : null}
    <label>{turns.length ? 'Rückfrage an die AI' : 'Frage an die AI'}<textarea value={question} maxLength={2_000} rows={3} disabled={asking || sharing}
      onChange={(event) => setQuestion(event.currentTarget.value)} placeholder="Was sollten wir an diesem Plan klären?" /></label>
    <button type="button" disabled={unavailable || asking || sharing || modelStatus === 'loading' || !question.trim() || !model.trim()} onClick={() => void ask()}>
      {asking ? 'Prüft Quellen…' : turns.length ? 'Rückfrage aus Quellen' : 'Antwort aus Quellen'}
    </button>
    {reply ? <div className="team-wb-ai-answer" aria-label="AI-Planantwort">
      <strong>AI-Entwurf · {reply.model} · keine Freigabe</strong><p>{reply.answer}</p>
      <small>Quellen: {reply.citedNodeIds.length ? reply.sources.filter((source) => reply.citedNodeIds.includes(source.id))
        .map((source) => `${source.title} · Revision ${source.revision} · ${source.planState === 'draft' ? 'Entwurf' : 'freigegeben'}`).join('; ') : 'keine belegte Antwort'}</small>
      {canShare && reply.citedNodeIds.length ? <div className="team-wb-ai-share">
        <label>Dein AI-Entwurf im Teamgespräch <small>Fester Vorspann: AI-Entwurf · Team-Whiteboard</small><textarea value={shareBody} maxLength={2_000 - TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.length} rows={5} disabled={sharing || Boolean(mutationId && !error)}
          onChange={(event) => { setShareBody(event.currentTarget.value); setMutationId(''); setError(''); }} /></label>
        <button type="button" disabled={unavailable || sharing || !shareBody.trim() || shareBody.trim().length + TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.length > 2_000 || Boolean(notice)}
          onClick={() => void share()}>{sharing ? 'Teilt…' : mutationId ? 'Dieselbe Nachricht erneut senden' : 'Als meinen Entwurf teilen'}</button>
        <small>Erst dieser Klick sendet eine Nachricht. Die AI kann weder Nachrichten senden noch Pläne freigeben.</small>
      </div> : null}
    </div> : null}
    {error ? <p className="team-wb-ai-error" role="alert">{error}</p> : null}
    {notice ? <p className="team-wb-ai-notice" role="status">{notice}</p> : null}
  </details>;
}
