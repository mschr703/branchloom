import { Check, Pencil } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { DescriptionTarget } from '../../shared/team-card-description';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { cardDetailLabels } from './card-detail-language';
import { ApprovedText, BriefState, detailCopy, useCardBrief } from './TeamCardBrief';
import { TeamCardDraftEditor, type SharedDraftState } from './TeamCardDraftEditor';
import { TeamDescriptionReview } from './TeamDescriptionReview';
import './team-card-description.css';

type Editor = Pick<ComponentProps<typeof TeamCardDraftEditor>, 'cardTitle' | 'canEdit' | 'projectMembers' | 'onCardChanged'>;

/** One place for the description: the approved text, or the shared draft as soon as someone changes it. */
export function TeamCardDescription({ scope, revision, readable, mayStart, reviewable, language, onAccepted, onPending, ...editor }: Editor & {
  scope: DescriptionTarget; revision: number; language: LanguagePreference;
  /** False without a connection or in an archived project. Who may read is decided by the team server alone. */
  readable: boolean;
  mayStart: boolean;
  /** The team server can compare and approve drafts. */
  reviewable: boolean;
  onAccepted: () => void; onPending: (pending: boolean) => void;
}) {
  const t = cardDetailLabels(language), copy = detailCopy(language);
  const { workspaceId, projectId, expectedMemberId, cardId } = scope;
  const [brief, reload] = useCardBrief(readable ? { ...scope, expectedRevision: revision } : null, mayStart);
  const [draft, setDraft] = useState<SharedDraftState>({ text: '', ready: false, saved: false });
  const [start, setStart] = useState<{ token: number; text: string }>();
  const [writing, setWriting] = useState(false);
  const [asked, setAsked] = useState(false);
  const [shown, setShown] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const approved = brief?.state === 'ready' ? brief.text : null;
  const pending = draft.ready && !!draft.text.trim() && approved !== null && draft.text !== approved;
  // Until the first answer nobody knows whether the draft differs. It must not jump into view and away again.
  const collapsed = brief?.state === 'loading' || (!!approved && !pending && !writing) || (!editor.canEdit && !draft.text);
  // Everyone in the project reads the draft. An empty one gets the approved text only after a clear yes.
  const asking = asked && !!approved && collapsed && editor.canEdit && !draft.text;
  const write = (text: string) => { setAsked(false); setWriting(true); setStart({ token: (start?.token ?? 0) + 1, text }); };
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
        onClick={() => { if (draft.text) write(approved); else setAsked(true); }}>
        <Pencil size={14} aria-hidden />{t('edit')}</button>}
      {pending && reviewable && <button type="button" className="secondary-button" aria-haspopup="dialog" disabled={!draft.saved}
        onClick={() => setReviewing(true)}>{t('check')}</button>}
      {pending && approved && <button type="button" className="text-button" aria-expanded={shown}
        onClick={() => setShown(!shown)}>{t(shown ? 'hideApproved' : 'showApproved')}</button>}
    </div>
    {pending && approved && shown && <div className="team-card-approved"><ApprovedText text={approved} language={language} /></div>}
    {reviewing && <TeamDescriptionReview scope={scope} title={editor.cardTitle} language={language} close={() => setReviewing(false)}
      onAccepted={() => { setReviewing(false); setWriting(false); setShown(false); heading.current?.focus(); onAccepted(); }} />}
  </section>;
}
