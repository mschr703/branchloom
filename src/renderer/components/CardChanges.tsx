import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { CardDiffPreview } from '../../shared/diff-review';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { useAdoption } from '../use-adoption';
import { AdoptionBar } from './AdoptionBar';
import { cardSectionCopy } from './card-sections-language';
import { GitUpload } from './GitUpload';
import { IntegrationQueuePanel } from './IntegrationQueuePanel';
import { TakeBack } from './TakeBack';

const ReviewDiffPanel = lazy(() => import('./ReviewDiffPanel').then(module => ({ default: module.ReviewDiffPanel })));

/** The work of a card: its way into the project on top, then the comparison, then what the whole project shares. */
export function CardChanges({ onCommentDraft, card, snapshot, refusal, round, running, focusComment, areaRef, notice, loading, children, goOn, onGoingOn, onAdopted, onOpenCard, onDraft, onOpenPart }: {
  onCommentDraft?: (dirty: boolean) => void;
  card: Card; snapshot: ProjectSnapshot; /** An independent review did not release this version. Its answer comes before the adoption. */ refusal?: ReactNode; running: boolean; focusComment?: { id: string; token: number } | null;
  /** Another number reads the comparison again. */
  round: number;
  /** The adoption was begun before the card was opened. */
  goOn?: boolean; onGoingOn?: () => void;
  areaRef: Ref<HTMLDivElement>; notice?: ReactNode; loading: string; children: ReactNode;
  onAdopted: () => void; onOpenCard: (cardId: string) => void; onDraft: (text: string) => void; onOpenPart: (part: 'agent' | 'test') => void;
}) {
  const language = useUiLanguage();
  const [shown, setShown] = useState<CardDiffPreview | null>();
  const [again, setAgain] = useState(0), [line, setLine] = useState(0), [rules, setRules] = useState(0);
  const diff = useRef<{ showAll: () => void }>(null);
  const reread = () => setAgain(value => value + 1);
  const [adopted, setAdopted] = useState(false);
  const adoption = useAdoption({ projectId: card.projectId, cardId: card.id, shown, startAtOnce: goOn, onStarted: onGoingOn, refresh: rules, reread,
    onAdopted: () => { setAdopted(true); reread(); onAdopted(); }, onChange: () => setLine(value => value + 1) });
  // What the agent just did is what the person wants to see next.
  const [finished, setFinished] = useState(0), atWork = useRef(running);
  useEffect(() => {
    if (atWork.current && !running) setFinished(value => value + 1);
    atWork.current = running;
  }, [running]);
  /** Out of the project again. Once an agent goes on with the card, only its new work counts. */
  const [taking, setTaking] = useState<'asked' | 'taken'>(), [returned, setReturned] = useState(false);
  useEffect(() => { if (running) setTaking(undefined); }, [running]);
  const nothing = !shown || (shown.scope === 'base' && !shown.files.length && !shown.untracked.count);
  const idle = nothing && !shown?.merge && !adoption.inLine && ['loading', 'open'].includes(adoption.step.kind);
  return <div className="card-changes" ref={areaRef} tabIndex={-1} role="group" aria-label={cardSectionCopy(language)('changes')}>
    {refusal}
    {taking || (idle && !running && shown !== undefined && adoption.step.kind === 'open')
      ? <TakeBack target={{ projectId: card.projectId, cardId: card.id }} offer={!taking} onOpenCard={onOpenCard} onClose={() => { setReturned(true); setTaking(undefined); }}
        onDone={() => { setTaking('taken'); reread(); setLine(value => value + 1); setRules(value => value + 1); onAdopted(); }} />
      : !idle && <AdoptionBar adoption={adoption} language={language} branch={shown?.targetBranch ?? null} running={running} onShowAll={() => diff.current?.showAll()}
        quiet={!!refusal} onDraft={onDraft} onOpenPart={onOpenPart} onTakeBack={() => { setReturned(false); setTaking('asked'); }} returned={returned} />}
    {(adoption.step.kind === 'done' || taking === 'taken') && <GitUpload scope={{ projectId: card.projectId }} fresh={adopted || taking === 'taken'} />}
    {notice}
    <Suspense fallback={<p role="status">{loading}</p>}>
      <ReviewDiffPanel onDraftChange={onCommentDraft} ref={diff} key={card.id} cardId={card.id} projectId={card.projectId} round={`${round}-${again}-${finished}`} focusComment={focusComment} onShown={setShown} />
    </Suspense>
    <div className="card-detail-groups">
      <IntegrationQueuePanel card={card} cards={snapshot.cards} queueState={snapshot.queue.state} revision={line}
        onChanged={() => setRules(value => value + 1)} onOpenCard={onOpenCard} />
      {children}
    </div>
  </div>;
}
