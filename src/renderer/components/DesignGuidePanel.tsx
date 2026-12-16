import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ModelAnswerText } from './ModelAnswerText';
import { ArrowUp, RefreshCw } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import type { ConversationScope } from '../../shared/conversation-agent';
import { DESIGN_HISTORY_LIMIT, DESIGN_QUESTION_LIMIT, DESIGN_RULE_LIMIT, type DesignDecision, type DesignDiscussion, type DesignGuide, type DesignRules } from '../../shared/design-guide';
import './design-guide.css';

export interface GuideActions {
  load(): Promise<DesignGuide>;
  discuss(input: DesignDiscussion): Promise<DesignGuide>;
  decide(input: DesignDecision): Promise<DesignGuide>;
}

type LocalEdit = { question: string; draft?: DesignRules; revision: number; localProjectId?: string };
// Unsaved input only, bounded to this window. Restore contents only after the current guide has been authorized.
const ownerEdits = new Map<string, LocalEdit>();
export function hasLocalDesignInput(projectId: string): boolean {
  return [...ownerEdits.values()].some(edit => edit.localProjectId === projectId);
}

interface GuideProps {
  projectId: string; actions?: GuideActions; initial?: DesignGuide; onOpenAgents?: () => void; team?: ConversationScope['team'];
  onRefresh?: () => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

export function DesignGuidePanel(props: GuideProps) {
  const { projectId, team } = props;
  const [local, setLocal] = useState<DesignGuide>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (team || props.initial) return;
    let active = true;
    setError(''); setLocal(undefined);
    void window.studio.designGuide(projectId).then(guide => {
      if (guide.projectId !== projectId) throw new Error('Das Projekt hat gewechselt.');
      if (active) setLocal(guide);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [projectId, Boolean(team), Boolean(props.initial), attempt]);
  const initial = props.initial ?? (!team && local?.projectId === projectId ? local : undefined);
  if (!initial) return error ? <div role="alert" className="inline-error">{error}
    <button className="text-button" type="button" onClick={() => setAttempt(value => value + 1)}>Neu laden</button>
  </div> : <p role="status">Regeln laden…</p>;
  const scope = team ? JSON.stringify(['team', team.workspaceId, projectId, team.expectedMemberId])
    : JSON.stringify(['local', initial.workspaceId, projectId]);
  return <GuideEditor key={scope} {...props} scope={scope} initial={initial} />;
}

function GuideEditor({ projectId, actions, initial, onOpenAgents, team, onRefresh, registerLeaveGuard, scope }:
  GuideProps & { initial: DesignGuide; scope: string }) {
  const [restored] = useState(() => ownerEdits.get(scope));
  const [conflict, setConflict] = useState(Boolean(restored?.draft && restored.revision !== initial.revision));
  const [guide, setGuide] = useState(initial);
  const [draft, setDraft] = useState<DesignRules>(restored?.draft ?? initial.draft);
  const [question, setQuestion] = useState(restored?.question ?? '');
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [agentReady, setAgentReady] = useState(false);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(restored ? 'Ungespeicherte Eingaben auf diesem Gerät wiederhergestellt.' : '');
  const transcript = useRef<HTMLDivElement>(null);
  const api = actions ?? {
    load: () => window.studio.designGuide(projectId),
    discuss: (input: DesignDiscussion) => window.studio.discussDesign(input),
    decide: (input: DesignDecision) => window.studio.decideDesignGuide(input),
  };

  async function run(label: string, operation: () => Promise<DesignGuide>, success = '') {
    setPending(label); setError(''); setNotice('');
    try {
      const updated = await operation();
      if (updated.projectId !== projectId || updated.workspaceId !== initial.workspaceId)
        throw new Error('Das Projekt hat gewechselt. Öffne den Designbereich erneut.');
      setGuide(updated); setDraft(updated.draft); setNotice(success);
      return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
    finally { setPending(''); }
  }

  useEffect(() => {
    let active = true;
    void window.studio.agents?.().then(items => { if (active) setAgents(items); })
      .catch(() => { if (active) setError('Agentenprofile konnten nicht geladen werden.'); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const node = transcript.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [guide?.history]);

  const busy = Boolean(pending) || conflict;
  const key = { projectId, workspaceId: guide?.workspaceId ?? null, expectedRevision: guide?.revision ?? 0 };
  const changed = draft.text !== guide?.draft.text || draft.requestScreenshot !== guide?.draft.requestScreenshot
    || Boolean(draft.allowOwnerReview) !== Boolean(guide?.draft.allowOwnerReview);
  const approved = guide?.approved;
  const current = approved && approved.workspaceId === guide?.workspaceId;
  const same = current && approved.text === draft.text && approved.requestScreenshot === draft.requestScreenshot
    && Boolean(approved.allowOwnerReview) === Boolean(draft.allowOwnerReview);

  useLayoutEffect(() => {
    if (!initial || !guide || pending || initial.revision <= guide.revision) return;
    setGuide(initial);
    if (changed) setConflict(true);
    else { setDraft(initial.draft); setNotice('Eine neuere Version wurde geladen.'); }
  }, [initial, guide, pending, changed]);
  useLayoutEffect(() => {
    if (!scope || !guide) return;
    ownerEdits.delete(scope);
    if (!changed && !question) return;
    if (ownerEdits.size >= 24) ownerEdits.delete(ownerEdits.keys().next().value!);
    ownerEdits.set(scope, { question, draft: changed ? draft : undefined, revision: conflict ? -1 : guide.revision,
      localProjectId: team ? undefined : projectId });
  }, [scope, guide, changed, draft, question, conflict, projectId, Boolean(team)]);
  useLayoutEffect(() => registerLeaveGuard?.(() => !pending && (!(changed || question.trim()) ||
    window.confirm('Design verlassen? Deine ungespeicherten Eingaben bleiben vorerst in diesem Fenster.'))),
  [registerLeaveGuard, pending, changed, question]);

  async function ask() {
    if (!guide || !question.trim() || busy || !agentReady) return;
    if (await run('Designagent antwortet…', () => api.discuss({ ...key, question, draft }), 'Antwort und Regelentwurf gespeichert.')) setQuestion('');
  }

  return <section className="design-guide" aria-label="Designgespräch und Projektregeln">
    {error && <div role="alert" className="inline-error">{error}
      <button type="button" className="text-button" disabled={busy} onClick={() => void run('Regeln laden…', api.load)}>
        <RefreshCw size={15} aria-hidden /> Neu laden{changed && guide ? ' und Eingaben im Regelentwurf verwerfen' : ''}
      </button>
    </div>}
    {!guide ? <p role="status">{pending}</p> : <>
      <div className="design-dialogue">
        <header><h2>Designagent</h2>
          {onRefresh && <button className="text-button" type="button" disabled={Boolean(pending)} onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden /> Aktualisieren</button>}
          {guide.history.length > 0 && <button className="text-button" type="button" disabled={busy || changed}
            onClick={() => void run('Gespräch löschen…', () => api.decide({ ...key, action: 'clearHistory' }), 'Gespräch gelöscht. Die Regeln bleiben erhalten.')}>Gespräch löschen</button>}
        </header>
        <div className="design-conversation" ref={transcript} role="log" aria-label="Designgespräch" tabIndex={0}>
          {guide.history.length === 0 ? <div className="design-opening">
            <h3>Wie soll sich dein Projekt anfühlen?</h3>
            <p>Beschreibe eine Szene oder Ansicht. Der Agent schlägt eine Richtung vor und entwickelt mit dir passende Regeln.</p>
          </div> : guide.history.map((item, index) => <article key={index}>
            <strong>Du</strong><p>{item.question}</p><strong>Designagent</strong><p><ModelAnswerText text={item.reply} /></p>
          </article>)}
        </div>
        <ConversationAgentSetup scope={{ projectId, role: 'design', team }} agents={agents}
          onReadyChange={setAgentReady} disabled={busy} onOpenAgents={onOpenAgents} />
        <form onSubmit={event => { event.preventDefault(); void ask(); }}>
          <textarea aria-label="Nachricht an den Designagenten" rows={3} value={question} maxLength={DESIGN_QUESTION_LIMIT}
            disabled={busy} placeholder={guide.history.length ? 'Was möchtest du verfeinern?' : 'Ich baue eine Spielwelt. Wie erkennt man den Markt schon aus der Ferne?'}
            onChange={event => setQuestion(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void ask(); }
            }} />
          <div className="design-guide-actions">
            <span>Codex CLI · Nur lesend</span>
            <button type="submit" className="primary-button" disabled={busy || !agentReady || !question.trim()}><ArrowUp size={16} aria-hidden /> Fragen</button>
          </div>
        </form>
        <details><summary>Welche Daten erhält der Agent?</summary>
          <p>Beim Fragen erhält dein Designagent auf diesem Gerät den Projektnamen, {actions ? '' : 'die README bis 12 KB, '}die Regeln, deine Frage und die letzten drei Gesprächsrunden. Die letzten {DESIGN_HISTORY_LIMIT} Runden bleiben gespeichert. Bilder werden nicht mitgesendet.</p>
        </details>
      </div>
      <div className="design-rules">
        <header><h2>Projektregeln</h2><span>{draft.text.length} / {DESIGN_RULE_LIMIT}</span></header>
        {conflict && <div className="design-rule-conflict" role="alert">
          <strong>{team ? 'Der Entwurf auf dem Teamserver wurde geändert.' : 'Der gespeicherte Entwurf wurde geändert.'}</strong>
          <p>{guide.draft.text || 'Kein Regeltext'} · {guide.draft.requestScreenshot ? 'Mit Screenshot' : 'Ohne Screenshot'}
            {guide.draft.allowOwnerReview && ' · Bildfreigabe möglich'}</p>
          <div className="design-guide-actions">
            <button type="button" className="text-button" onClick={() => { setConflict(false); setError(''); }}>Meinen Entwurf behalten</button>
            <button type="button" className="text-button" onClick={() => {
              setDraft(guide.draft); setConflict(false); setError('');
            }}>{team ? 'Serverentwurf übernehmen' : 'Gespeicherten Entwurf übernehmen'}</button>
          </div>
        </div>}
        <label htmlFor="design-rule-text">Regelentwurf{changed ? ' · ungespeichert' : ''}</label>
        <textarea id="design-rule-text" rows={8} value={draft.text} maxLength={DESIGN_RULE_LIMIT}
          disabled={busy} onChange={event => setDraft({ ...draft, text: event.currentTarget.value })}
          placeholder="Füge eigene Regeln hinzu oder beginne mit einer Frage." />
        <label className="design-proof-choice"><input type="checkbox" checked={draft.requestScreenshot} disabled={busy}
          onChange={event => setDraft({ ...draft, requestScreenshot: event.currentTarget.checked,
            allowOwnerReview: event.currentTarget.checked && draft.allowOwnerReview })} />
          Bei sichtbaren Änderungen einen echten Screenshot anfordern</label>
        {draft.requestScreenshot && <p>Der Agent kann ein PNG abgeben{actions ? '' : ' oder eine freigegebene lokale Browserseite aufnehmen'}. Bilder bleiben zunächst auf dem ausführenden Gerät. Branchloom startet keine App.</p>}
        {guide.workspaceId && draft.requestScreenshot && <>
          <label className="design-proof-choice"><input type="checkbox" checked={Boolean(draft.allowOwnerReview)} disabled={busy}
            onChange={event => setDraft({ ...draft, allowOwnerReview: event.currentTarget.checked })} />
            Mitgliedern erlauben, einzelne Bilder mit dem Owner zu teilen</label>
          <p>Jedes Mitglied prüft und bestätigt das Bild selbst. Die Freigabe endet spätestens sieben Tage nach Laufende oder bei einer neuen Regelversion.</p>
        </>}
        <p>{guide.workspaceId
          ? 'Der Teamserver speichert Gespräch und Entwurf für den Owner. Mitglieder und neue Kartenagenten erhalten nur freigegebene Regeln.'
          : 'Nur freigegebene Regeln gehen an neue Kartenagenten dieses Projekts. Das Gespräch bleibt privat.'}</p>
        <div className="design-guide-actions">
          <button type="button" className="secondary-button" disabled={busy || !changed}
            onClick={() => void run('Regeln speichern…', () => api.decide({ ...key, action: 'save', draft }), 'Entwurf gespeichert.')} >Entwurf speichern</button>
          <button type="button" className="secondary-button" disabled={busy || changed || Boolean(same) || (!draft.text.trim() && !draft.requestScreenshot)}
            onClick={() => void run('Regeln freigeben…', () => api.decide({ ...key, action: 'approve' }), 'Regeln freigegeben.')}>{guide.workspaceId ? 'Für Team freigeben' : 'Für Agenten freigeben'}</button>
        </div>
        <div className="design-approved">
          {approved ? <>
            <header><strong>{current ? 'Freigegeben' : 'Inaktiv nach Projektwechsel'} · Version {approved.revision}</strong>
              <button type="button" className="text-button" disabled={busy || changed}
                onClick={() => void run('Freigabe aufheben…', () => api.decide({ ...key, action: 'revoke' }), 'Freigabe aufgehoben.')}>Freigabe aufheben</button></header>
            {approved.text && !same && <p>{approved.text}</p>}
            {approved.requestScreenshot && <p>Screenshot angefordert{approved.allowOwnerReview ? ' · Einzelfreigabe an Owner möglich' : ''}</p>}
          </> : <p>Noch keine Regeln freigegeben.</p>}
        </div>
        <span role="status">{pending || notice}</span>
      </div>
    </>}
  </section>;
}
