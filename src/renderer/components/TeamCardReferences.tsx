import { BookOpen } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CardReferences, ReferenceRequest } from '../../shared/card-reference';
import type { LanguagePreference } from '../language';
import { CardKnowledgeState, KnowledgeDialog, openKnowledge, type KnowledgeSource } from './CardKnowledge';
import { knowledgeText } from './card-knowledge-language';
import { ReferenceDialog, ReferenceMark, type ReferenceAction } from './CardReference';
import { referenceText } from './card-reference-language';

type Change = { action: ReferenceAction; cardIds: string[]; done?: () => void };
type Release = { cardIds: string[]; done?: () => void };
type Options = {
  workspaceId: string; projectId: string; memberId: string | null; language: LanguagePreference;
  /** Only an owner or admin decides this for the project. The server checks it again. */
  canDecide: boolean; queueRunning: boolean; onSaved: (notice: string) => void;
};
type Model = Pick<Options, 'projectId' | 'language' | 'queueRunning' | 'onSaved'> & {
  ids: ReadonlySet<string>; change?: Change; setChange: (change?: Change) => void;
  send: (request: ReferenceRequest) => Promise<CardReferences | undefined>; canChange: boolean;
  knowledge?: KnowledgeSource; release?: Release; setRelease: (release?: Release) => void;
};

const Shared = createContext<Model | null>(null);
const none: ReadonlySet<string> = new Set();

/** The markers of one team project, read apart from the board so that older apps still understand the board. */
export function useTeamCardReferences({ workspaceId, projectId, memberId, language, canDecide, queueRunning, onSaved }: Options): Model {
  const scope = JSON.stringify([workspaceId, projectId, memberId]);
  const [saved, setSaved] = useState<{ scope: string; ids: ReadonlySet<string> }>();
  const [change, setChange] = useState<Change>();
  const [release, setRelease] = useState<Release>();
  const latest = useRef(0);
  const deciding = useRef(false);
  const send = useCallback(async (request: ReferenceRequest) => {
    const turn = ++latest.current;
    const result = await window.studio.teamCardReferences({ workspaceId, expectedMemberId: memberId!, request });
    // A slow list must not bring back the state before a confirmed change.
    if (turn === latest.current) setSaved(result && { scope, ids: new Set(result.items.map(item => item.id)) });
    return result;
  }, [workspaceId, projectId, memberId, scope]);
  useEffect(() => { deciding.current = !!change; }, [change]);
  useEffect(() => {
    setChange(undefined); setRelease(undefined);
    if (!memberId || typeof window.studio.teamCardReferences !== 'function') return;
    const load = async () => {
      if (document.hidden || deciding.current) return;
      try { if (!await send({ action: 'list', projectId })) clearInterval(timer); }
      catch { /* The board reports its own connection. Keep the last confirmed marks. */ }
    };
    const timer = setInterval(() => void load(), 15_000);
    void load();
    return () => { clearInterval(timer); latest.current++; };
  }, [send, memberId, projectId]);
  const known = saved?.scope === scope;
  return { projectId, language, queueRunning, onSaved, send, setChange, ids: known ? saved.ids : none,
    canChange: canDecide && known, change: canDecide && known ? change : undefined, setRelease, release: canDecide && known ? release : undefined,
    knowledge: memberId ? openKnowledge(projectId, { workspaceId, expectedMemberId: memberId }) : undefined };
}

export function TeamReferences({ value, children }: { value: Model; children: ReactNode }) {
  const { change, projectId, language, queueRunning, send, setChange, onSaved, knowledge, release, setRelease } = value;
  return <Shared.Provider value={value}>{children}
    {change && <ReferenceDialog projectId={projectId} cardIds={change.cardIds} action={change.action} language={language}
      queueRunning={queueRunning} shared send={send} onDone={notice => { change.done?.(); onSaved(notice); }}
      dismiss={() => setChange(undefined)} />}
    {release && knowledge && <KnowledgeDialog source={knowledge} cardIds={release.cardIds} language={language}
      onDone={(_, notice) => { release.done?.(); onSaved(notice); }} dismiss={() => setRelease(undefined)} />}
  </Shared.Provider>;
}

/** Null outside of a shared board. */
export const useTeamReferences = () => useContext(Shared);
export const teamReferenceId = (cardId: string) => 'team-reference-' + cardId;

export function TeamReferenceMark({ cardId }: { cardId: string }) {
  const model = useTeamReferences();
  return model?.ids.has(cardId) ? <ReferenceMark language={model.language} id={teamReferenceId(cardId)} /> : null;
}

/** One entry for a menu, a selection and the opened card. Nothing changes before the preview is confirmed. */
export function TeamReferenceButton({ cardIds, className, icon = true, disabled, before, done }: {
  cardIds: string[]; className?: string; icon?: boolean; disabled?: boolean; before?: () => void; done?: () => void;
}) {
  const model = useTeamReferences();
  if (!model?.canChange || !cardIds.length) return null;
  const action = cardIds.every(id => model.ids.has(id)) ? 'restore' : 'convert';
  return <button type="button" className={className} disabled={disabled} aria-haspopup="dialog"
    onClick={() => { before?.(); model.setChange({ action, cardIds, done }); }}>
    {icon && <BookOpen size={15} aria-hidden />}{referenceText(model.language)(action)} …</button>;
}

/** Beside a selection of references only. Each opened card has its own entry. */
export function TeamKnowledgeButton({ cardIds, className, disabled, done }: { cardIds: string[]; className?: string; disabled?: boolean; done?: () => void }) {
  const model = useTeamReferences();
  if (!model?.canChange || !model.knowledge || !cardIds.length || !cardIds.every(id => model.ids.has(id))) return null;
  return <button type="button" className={className} disabled={disabled} aria-haspopup="dialog"
    onClick={() => model.setRelease({ cardIds, done })}>{knowledgeText(model.language)('release')} …</button>;
}

/** Shown on the opened card, where the start button stays disabled. */
export function TeamReferenceNotice({ cardId, revision }: { cardId: string; revision: number }) {
  const model = useTeamReferences();
  if (!model?.ids.has(cardId)) return null;
  return <div className="card-reference-notice" role="note">
    <ReferenceMark language={model.language} /><span>{referenceText(model.language)('locked')}</span>
    <TeamReferenceButton cardIds={[cardId]} className="secondary-button small" icon={false} />
    {model.knowledge && <CardKnowledgeState key={cardId} source={model.knowledge} cardId={cardId} version={revision} language={model.language} canDecide={model.canChange} />}
  </div>;
}
