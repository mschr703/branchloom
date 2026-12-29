import { Circle, CircleAlert, CircleHelp, MapPin, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { type ProofCount, type CardProof, type ProofPoint } from '../../shared/run-proof';
import { watchTime } from './ManagerReport';
import { pointProofText } from './point-proof-language';
import './point-proof.css';

type Text = ReturnType<typeof pointProofText.useText>;

/** A pin marks a located source. A check mark is reserved for an actual check. */
export const proofMarks: Record<ProofPoint['state'], LucideIcon> = { shown: MapPin, open: CircleAlert, unproven: CircleHelp, silent: Circle };

function told(t: Text, { state, source, where, why }: ProofPoint): ReactNode {
  if (state === 'silent') return t('Der Agent sagt dazu nichts');
  if (state === 'open') return t('Noch offen, sagt der Agent');
  const place = <b><bdi>{where}</bdi></b>;
  if (state === 'shown') return source === 'command' ? t.rich('{0} lief ohne Fehler', place) : source === 'picture' ? t('Bild zum Lauf vorhanden') : source === 'playtest' ? t('Spieltest aufgezeichnet') : t.rich('Stelle in {0} gefunden', place);
  if (source === 'picture') return t('Für diesen Lauf ist in Branchloom kein Bild gespeichert.');
  if (source === 'playtest') return t('Nicht belegt. Im Spiel lief kein Test');
  if (!where) return t('Nicht belegt. Der Agent nennt keine Stelle');
  return t.rich(why === 'failed' ? 'Nicht belegt. {0} endete mit einem Fehler' : why ? 'Nicht nachgesehen. In einem Terminal liest Branchloom {0} nicht mit' : source === 'command' ? 'Nicht belegt. Der Lauf zeigt das bei {0} nicht' : 'Nicht belegt. In {0} ist die Stelle nicht zu finden', place);
}

/** What the agent showed for one point, and whether it was there. */
export function PointProof({ point }: { point: ProofPoint }) {
  const t = pointProofText.useText(), said = point.state === 'open' || point.source === 'picture' || point.source === 'playtest';
  const missingPicture = point.state === 'unproven' && point.source === 'picture';
  return <div className="point-proof" data-state={point.state}>
    <p>{told(t, point)}{said && point.words ? missingPicture
      ? <><br />{t('Angabe des Agenten')} · <bdi>{point.words}</bdi></>
      : <>: <bdi>{point.words}</bdi></> : null}</p>
    {!said && point.words ? <code>{point.words}</code> : null}
  </div>;
}

/** Counted from the points, with the run that they belong to. */
export function ProofHead({ proof, count }: { proof: CardProof; count: ProofCount }) {
  const t = pointProofText.useText(), { shown, of } = count;
  return <p className="point-proof-head" title={t('Branchloom zählt Fundstellen aus diesem Lauf. Ob die Funktion läuft, erfordert eine eigene Prüfung.')}>
    <strong>{t('Fundstellen für {0} von {1}', shown, of)}</strong> <span><bdi>{t('{0}, {1}', proof.agentName, watchTime(t, proof.at))}</bdi>{proof.outdated ? ` (${t('vor der letzten Arbeit')})` : null}</span></p>;
}

export function ProofList({ points }: { points: ProofPoint[] }) {
  return <ul className="point-proof-list">{points.map((point, index) => {
    const Mark = proofMarks[point.state];
    return <li key={index} data-state={point.state}><Mark size={16} aria-hidden="true" /><div><bdi>{point.text}</bdi><PointProof point={point} /></div></li>;
  })}</ul>;
}
