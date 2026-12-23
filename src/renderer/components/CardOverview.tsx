import { useUiLanguage } from '../ui-language';
import { AgentIdentity } from './AgentIdentity';
import { ResumePausedRun } from './AnswerPause';
import { answerPauseCopy } from './answer-pause-language';
import { ApprovedText } from './TeamCardBrief';
import type { AgentPreset, Card, Column, Session } from '../../shared/types';
import type { ReactNode } from 'react';

interface Props {
  card: Card;
  column: Column | undefined;
  columnAgent: AgentPreset | undefined;
  /** The agent belongs to this card and not to its column. */
  agentFixed?: boolean;
  latestSession: Session | null;
  assigneeContent: ReactNode;
  reviewerContent?: ReactNode;
  whiteboardContent?: ReactNode;
  sourceContent?: ReactNode;
  /** Reads the board again once a paused run continues. */
  onResumed?: () => void | Promise<void>;
}

export function CardOverview({ card, column, columnAgent, agentFixed, latestSession, assigneeContent, reviewerContent, whiteboardContent, sourceContent, onResumed }: Props) {
  const language = useUiLanguage();
  const stage = column?.name ?? 'Spalte unbekannt';
  const pause = latestSession?.answerPausedAt ? answerPauseCopy(language) : null;
  const runState = pause ? pause.paused : latestSession?.state === 'running' ? 'Agent läuft'
    : latestSession?.state === 'failed' ? 'Letzter Lauf fehlgeschlagen'
      : latestSession?.state === 'stopped' ? 'Letzter Lauf gestoppt'
        : latestSession?.state === 'exited' ? 'Letzter Lauf beendet' : null;
  const nextStep = card.archivedAt ? 'Karte wiederherstellen, wenn die Arbeit weitergehen soll.'
    : latestSession?.state === 'running' ? 'Lauf und aktuelle Ausgabe prüfen.'
      : latestSession?.state === 'failed' ? 'Fehler im letzten Lauf prüfen und nächste Aktion wählen.'
        : latestSession?.state === 'stopped' ? 'Gestoppten Lauf und bisherige Änderungen prüfen.'
          : latestSession?.state === 'exited' ? 'Ergebnis, Änderungen und Nachweise prüfen.'
            : !card.description.trim() ? 'Ziel und gewünschtes Ergebnis beschreiben.'
              : columnAgent ? agentFixed ? 'Auftrag und Startvoraussetzungen des fest gewählten Agenten prüfen.' : 'Auftrag und Startvoraussetzungen des Spaltenagenten prüfen.'
                : 'Nächsten Arbeitsschritt planen; für einen Agentenlauf einen Agenten einrichten.';

  return <section className="card-overview" aria-label="Kartenüberblick">
    {card.description.trim() ? <div className="card-overview-purpose"><ApprovedText key={card.id} text={card.description} language={language} /></div>
      : <p className="card-overview-purpose">Noch kein Ziel beschrieben.</p>}
    <dl className="card-overview-facts">
      <div><dt>Stand</dt><dd>{card.archivedAt ? `${stage} · Archiviert` : runState ? `${stage} · ${runState}` : stage}</dd></div>
      <div><dt>Zuständigkeit</dt><dd>{assigneeContent}{columnAgent ? <small>{agentFixed ? 'Fest gewählter Agent' : 'Spaltenagent'} für einen Start: <AgentIdentity agent={columnAgent} /></small> : null}</dd></div>
      {reviewerContent}
      {whiteboardContent}
      {sourceContent}
      {pause && !card.archivedAt ? <div><dt>{pause.openQuestion}</dt><dd>{pause.saved}
        {onResumed && <div className="card-overview-resume"><ResumePausedRun key={latestSession!.id} language={language} sessionId={latestSession!.id} title={card.title} onResumed={onResumed} /></div>}</dd></div> : null}
      {card.nextStep ? <div><dt>Geplanter Schritt</dt><dd>{card.nextStep}</dd></div> : null}
      {!pause || card.archivedAt ? <div><dt>Nächster Hinweis</dt><dd>{nextStep}</dd></div> : null}
    </dl>
  </section>;
}
