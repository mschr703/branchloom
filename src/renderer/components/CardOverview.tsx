import { useUiLanguage } from '../ui-language';
import { boardLabels } from '../board-language';
import { finishedCardRun } from '../finished-card-run';
import { AgentIdentity } from './AgentIdentity';
import { ResumePausedRun } from './AnswerPause';
import { answerPauseCopy } from './answer-pause-language';
import { standstillLine } from './standstill-language';
import { heldRunLabel, LimitWaitPanel } from './UsageLimit';
import { usageLimitCopy } from './usage-limit-language';
import { ApprovedText } from './TeamCardBrief';
import type { AgentPreset, Card, Column, ProjectSnapshot, Session } from '../../shared/types';
import type { ReactNode } from 'react';
import { ArrowRight, Pencil } from 'lucide-react';
import { cardDetailLabels } from './card-detail-language';
import { cardSectionCopy } from './card-sections-language';
import { useCardText } from './card-phrases-language';
import { startTargetText } from './start-target-language';

interface Props {
  card: Card;
  column: Column | undefined;
  columnAgent: AgentPreset | undefined;
  /** The agent belongs to this card and not to its column. */
  agentFixed?: boolean;
  latestSession: Session | null;
  snapshot?: ProjectSnapshot;
  /** Opens the text of the card for editing. */
  onEdit?: () => void;
  /** Takes the place of the text while it is being edited. */
  editor?: ReactNode;
  editing?: boolean;
  assigneeContent: ReactNode;
  reviewerContent?: ReactNode;
  whiteboardContent?: ReactNode;
  sourceContent?: ReactNode;
  /** How it looked before the last run and since, small at the side. */
  pictures?: ReactNode;
  /** Leads to the part of the card where its next step is. Missing while there is none for a person. */
  onStep?: (part: 'agent' | 'changes') => void;
  /** Reads the board again once a paused run continues. */
  onResumed?: () => void | Promise<void>;
}

export function CardOverview({ snapshot, card, column, columnAgent, agentFixed, latestSession, onEdit, editor, editing, assigneeContent, reviewerContent, whiteboardContent, sourceContent, pictures, onStep, onResumed }: Props) {
  const t = useCardText();
  const language = useUiLanguage();
  const stage = column?.name ?? t('Spalte unbekannt');
  const pause = latestSession?.answerPausedAt ? answerPauseCopy(language) : null;
  const limit = latestSession?.limitWait;
  const outcome = finishedCardRun(snapshot, card, latestSession, column?.name);
  const runState = latestSession && heldRunLabel(language, latestSession) ? heldRunLabel(language, latestSession) : latestSession?.state === 'running' ? t('Agent läuft')
    : latestSession?.state === 'failed' ? t('Letzter Lauf fehlgeschlagen')
      : latestSession?.state === 'stopped' ? t('Letzter Lauf gestoppt')
        : outcome ? boardLabels(language)(outcome) : null;
  const finished = latestSession?.state === 'exited';
  const step = card.archivedAt || pause || limit ? null
    : latestSession?.state === 'running' ? t('Agent ansehen') : card.completedAt && outcome !== 'finishedWaits' ? null
      : latestSession?.state === 'failed' ? t('Nachsehen, was schiefging')
        : latestSession?.state === 'stopped' ? t('Gestoppten Lauf ansehen')
          : finished ? t('Ergebnis ansehen') : startTargetText.text(language, 'Start vorbereiten');

  const edit = onEdit && <button className="text-button card-overview-edit" type="button" onClick={onEdit}>
    <Pencil size={14} aria-hidden />{card.description.trim() ? cardDetailLabels(language)('edit') : cardSectionCopy(language)('describe')}</button>;

  return <section className="card-overview" aria-label={t('Kartenüberblick')}>
    {pictures}
    {editor}
    {editing ? null : card.description.trim() ? <div className="card-overview-purpose"><ApprovedText key={card.id} text={card.description} language={language} />{edit}</div>
      : <div className="card-overview-purpose"><p>{t('Noch kein Ziel beschrieben.')}</p>{edit}</div>}
    {step && onStep && !editing && <div className="card-overview-step"><button className="secondary-button" type="button" onClick={() => onStep(finished ? 'changes' : 'agent')}>{step}<ArrowRight size={15} aria-hidden /></button></div>}
    <dl className="card-overview-facts">
      {/* The title and the column field already name the column. This line is for what else is going on. */}
      {(card.archivedAt || runState || !column) && <div><dt>{t('Stand')}</dt><dd>{card.archivedAt ? `${stage} · ${t('Archiviert')}` : runState ? `${stage} · ${runState}` : stage}
        {latestSession?.standstill && !card.archivedAt ? <small>{standstillLine(language, latestSession.standstill)}</small> : null}</dd></div>}
      {assigneeContent && <div><dt>{t('Zuständigkeit')}</dt><dd>{assigneeContent}</dd></div>}
      {columnAgent && <div><dt>{t('Agent')}</dt><dd><AgentIdentity agent={columnAgent} /> <small>{t(agentFixed ? 'für diese Karte gewählt' : 'von der Spalte')}</small></dd></div>}
      {reviewerContent}
      {whiteboardContent}
      {sourceContent}
      {limit && !card.archivedAt && onResumed ? <div><dt>{usageLimitCopy(language).reached}</dt><dd>
        <LimitWaitPanel key={latestSession!.id} language={language} wait={limit} projectId={card.projectId} sessionId={latestSession!.id} title={card.title} onDone={onResumed} /></dd></div> : null}
      {pause && !card.archivedAt ? <div><dt>{pause.openQuestion}</dt><dd>{pause.saved}
        {onResumed && <div className="card-overview-resume"><ResumePausedRun key={latestSession!.id} language={language} sessionId={latestSession!.id} title={card.title} onResumed={onResumed} /></div>}</dd></div> : null}
      {card.nextStep ? <div><dt>{t('Geplanter Schritt')}</dt><dd>{card.nextStep}</dd></div> : null}
    </dl>
  </section>;
}
