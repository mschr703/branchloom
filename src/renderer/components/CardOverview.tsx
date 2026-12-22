import { useUiLanguage } from '../ui-language';
import { AgentIdentity } from './AgentIdentity';
import { ApprovedText } from './TeamCardBrief';
import type { AgentPreset, Card, Column, Session } from '../../shared/types';
import type { ReactNode } from 'react';

interface Props {
  card: Card;
  column: Column | undefined;
  columnAgent: AgentPreset | undefined;
  latestSession: Session | null;
  assigneeContent: ReactNode;
  reviewerContent?: ReactNode;
  whiteboardContent?: ReactNode;
  sourceContent?: ReactNode;
}

export function CardOverview({ card, column, columnAgent, latestSession, assigneeContent, reviewerContent, whiteboardContent, sourceContent }: Props) {
  const language = useUiLanguage();
  const stage = column?.name ?? 'Spalte unbekannt';
  const runState = latestSession?.state === 'running' ? 'Agent läuft'
    : latestSession?.state === 'failed' ? 'Letzter Lauf fehlgeschlagen'
      : latestSession?.state === 'stopped' ? 'Letzter Lauf gestoppt'
        : latestSession?.state === 'exited' ? 'Letzter Lauf beendet' : null;
  const nextStep = card.archivedAt ? 'Karte wiederherstellen, wenn die Arbeit weitergehen soll.'
    : latestSession?.state === 'running' ? 'Lauf und aktuelle Ausgabe prüfen.'
      : latestSession?.state === 'failed' ? 'Fehler im letzten Lauf prüfen und nächste Aktion wählen.'
        : latestSession?.state === 'stopped' ? 'Gestoppten Lauf und bisherige Änderungen prüfen.'
          : latestSession?.state === 'exited' ? 'Ergebnis, Änderungen und Nachweise prüfen.'
            : !card.description.trim() ? 'Ziel und gewünschtes Ergebnis beschreiben.'
              : columnAgent ? 'Auftrag und Startvoraussetzungen des Spaltenagenten prüfen.'
                : 'Nächsten Arbeitsschritt planen; für einen Agentenlauf einen Agenten einrichten.';

  return <section className="card-overview" aria-label="Kartenüberblick">
    {card.description.trim() ? <div className="card-overview-purpose"><ApprovedText key={card.id} text={card.description} language={language} /></div>
      : <p className="card-overview-purpose">Noch kein Ziel beschrieben.</p>}
    <dl className="card-overview-facts">
      <div><dt>Stand</dt><dd>{card.archivedAt ? `${stage} · Archiviert` : runState ? `${stage} · ${runState}` : stage}</dd></div>
      <div><dt>Zuständigkeit</dt><dd>{assigneeContent}{columnAgent ? <small>Spaltenagent für einen Start: <AgentIdentity agent={columnAgent} /></small> : null}</dd></div>
      {reviewerContent}
      {whiteboardContent}
      {sourceContent}
      {card.nextStep ? <div><dt>Geplanter Schritt</dt><dd>{card.nextStep}</dd></div> : null}
      <div><dt>Nächster Hinweis</dt><dd>{nextStep}</dd></div>
    </dl>
  </section>;
}
