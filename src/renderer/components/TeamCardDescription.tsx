import { Check, Pencil } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { DescriptionReview, DescriptionTarget } from '../../shared/team-card-description';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { cardDetailLabels } from './card-detail-language';
import { ApprovedText, BriefState, detailCopy, useCardBrief } from './TeamCardBrief';
import { TeamCardDraftEditor, type SharedDraftState } from './TeamCardDraftEditor';
import { TeamDescriptionReview, descriptionProblem } from './TeamDescriptionReview';
import './team-card-description.css';

type Editor = Pick<ComponentProps<typeof TeamCardDraftEditor>, 'cardTitle' | 'canEdit' | 'projectMembers' | 'onCardChanged'>;

/** One place for the description: the approved text, or the shared draft as soon as someone changes it. */
export function TeamCardDescription({ scope, revision, readable, offline = false, mayStart, mayAccept = false, reviewable, language, onAccepted, onPending, ...editor }: Editor & {
  scope: DescriptionTarget; revision: number; language: LanguagePreference;
  /** False in an archived project. Who may read is decided by the team server alone. */
  readable: boolean;
  /** The card itself says so. The text read last stays, and typing goes on. */
  offline?: boolean;
  mayStart: boolean;
  /** This person approves descriptions. The team server checks it again. */
  mayAccept?: boolean;
  /** The team server can compare and approve drafts. */
  reviewable: boolean;
  onAccepted: () => void; onPending: (pending: boolean) => void;
}) {
  const t = cardDetailLabels(language), copy = detailCopy(language);
  const { workspaceId, projectId, expectedMemberId, cardId } = scope;
  const [brief, reload] = useCardBrief(readable ? { ...scope, expectedRevision: revision } : null, mayStart, offline);
  const [draft, setDraft] = useState<SharedDraftState>({ text: '', ready: false, saved: false });
  const [start, setStart] = useState<{ token: number; text: string }>();
  const [writing, setWriting] = useState(false);
  const [asked, setAsked] = useState(false);
  const [shown, setShown] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  /** Started here from the approved text, so the person has seen both texts. */
  const [own, setOwn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<ReturnType<typeof descriptionProblem> | null>(null);
  const command = useRef<{ review: DescriptionReview; mutationId: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const approved = brief?.state === 'ready' ? brief.text : null;
  const pending = draft.ready && !!draft.text.trim() && approved !== null && draft.text !== approved;
  // Until the first answer nobody knows whether the draft differs. It must not jump into view and away again.
  const collapsed = brief?.state === 'loading' || (!!approved && !pending && !writing) || (!editor.canEdit && !draft.text);
  // Everyone in the project reads the draft. An empty one gets the approved text only after a clear yes.
  const everyoneReads = !!editor.projectMembers?.length && editor.projectMembers.every(member => member.canStartAgent);
  const asking = asked && !!approved && collapsed && editor.canEdit && !draft.text;
  const write = (text: string) => { setAsked(false); setWriting(true); setOwn(!draft.text); setProblem(null); command.current = null; setStart({ token: (start?.token ?? 0) + 1, text }); };
  // The first description of a card stands on this screen as a whole, whoever typed it.
  const direct = (own || approved === '') && mayAccept && pending && reviewable;
  const done = () => { setReviewing(false); setWriting(false); setOwn(false); setShown(false); setProblem(null); command.current = null; heading.current?.focus(); onAccepted(); };
  /** Approves the own correction at once. Anything other than the two texts seen here opens the comparison instead. */
  async function accept() {
    if (saving) return;
    setSaving(true); setProblem(null);
    try {
      if (!command.current) {
        const review = await window.studio.teamCardDescription(scope);
        if (!review.mayAccept || review.locked || review.authors.length > 1 || review.proposed !== draft.text || review.current !== approved) {
          setReviewing(true); return;
        }
        command.current = { review, mutationId: crypto.randomUUID() };
      }
      const { review, mutationId } = command.current;
      await window.studio.acceptTeamCardDescription({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision: review.revision,
        expectedDraftRevision: review.draftRevision, mutationId, confirmed: true });
      done();
    } catch (reason) {
      const found = descriptionProblem(reason, !!command.current);
      // Without an answer the same command runs again. Any other refusal needs a new look.
      if (found !== 'unconfirmed') command.current = null;
      setProblem(found);
    } finally { setSaving(false); }
  }
  useEffect(() => onPending(pending), [pending]);
  const onState = useCallback((state: SharedDraftState) => setDraft(state), []);
  return <section className="team-card-description" aria-label={copy('title')}>
    <header><h4 ref={heading} tabIndex={-1}>{copy('title')}</h4>
      {approved && !pending && <small><Check size={13} aria-hidden />{copy('current')}</small>}
      {pending && <small>{t('pending')}</small>}
    </header>
    {brief && brief.state !== 'ready' && <BriefState state={brief.state} language={language} reload={reload} />}
    {approved === '' && collapsed && <BriefState state="empty" language={language} />}
    {approved && collapsed && <ApprovedText text={approved} language={language} />}
    <TeamCardDraftEditor key={[workspaceId, projectId, cardId, expectedMemberId].join(':')} {...editor} embedded language={language}
      workspaceId={workspaceId} projectId={projectId} cardId={cardId} ownMemberId={expectedMemberId}
      collapsed={collapsed} start={start} onState={onState}>
      {editor.canEdit && <p className="team-card-draft-hint">{t('draftHint')}</p>}
    </TeamCardDraftEditor>
    {asking && <p className="team-card-copy-hint" id={'copy-' + cardId}>{t('copyHint')}</p>}
    <div className="team-card-description-actions">
      {asking && <>
        <button type="button" className="secondary-button" autoFocus aria-describedby={'copy-' + cardId} onClick={() => write(approved)}>{t('copy')}</button>
        <button type="button" className="text-button" onClick={() => { setAsked(false); requestAnimationFrame(() => edit.current?.focus()); }}>
          {boardLabels(language)('cancel')}</button>
      </>}
      {approved && collapsed && editor.canEdit && !asking && <button ref={edit} type="button" className="text-button" disabled={!draft.ready}
        onClick={() => { if (draft.text || everyoneReads) write(approved); else setAsked(true); }}>
        <Pencil size={14} aria-hidden />{t('edit')}</button>}
      {direct && <button type="button" className="secondary-button" disabled={saving || !draft.saved} onClick={() => void accept()}>
        {saving ? boardLabels(language)('saving') : t(problem === 'unconfirmed' ? 'verify' : 'accept')}</button>}
      {pending && reviewable && <button type="button" className={direct ? 'text-button' : 'secondary-button'} aria-haspopup="dialog"
        disabled={saving || !draft.saved} onClick={() => setReviewing(true)}>{t('check')}</button>}
      {writing && !pending && !!approved && <button type="button" className="text-button" onClick={() => {
        setWriting(false); requestAnimationFrame(() => edit.current?.focus()); }}>{boardLabels(language)('cancel')}</button>}
      {pending && approved && !direct && <button type="button" className="text-button" aria-expanded={shown}
        onClick={() => setShown(!shown)}>{t(shown ? 'hideApproved' : 'showApproved')}</button>}
    </div>
    {problem && <p role="alert" className="inline-error">{t(problem)}</p>}
    {pending && approved && shown && <div className="team-card-approved"><ApprovedText text={approved} language={language} /></div>}
    {reviewing && <TeamDescriptionReview scope={scope} title={editor.cardTitle} language={language} close={() => setReviewing(false)}
      onAccepted={done} />}
  </section>;
}
