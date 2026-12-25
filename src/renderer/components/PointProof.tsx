import { Circle, CircleAlert, CircleCheck, CircleHelp, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { proofCount, type CardProof, type ProofPoint } from '../../shared/run-proof';
import { watchTime } from './ManagerReport';
import { pointProofText } from './point-proof-language';
import './point-proof.css';

type Text = ReturnType<typeof pointProofText.useText>;

/** A round tick: the agent named a place and it is there. The plain tick stays with what the manager has checked. */
export const proofMarks: Record<ProofPoint['state'], LucideIcon> = { shown: CircleCheck, open: CircleAlert, unproven: CircleHelp, silent: Circle };

function told(t: Text, { state, source, where, why }: ProofPoint): ReactNode {
  if (state === 'silent') return t('Der Agent sagt dazu nichts');
  if (state === 'open') return t('Noch offen, sagt der Agent');
  const place = <b><bdi>{where}</bdi></b>;
  if (state === 'shown') return source === 'command' ? t.rich('{0} lief ohne Fehler', place) : source === 'picture' ? t('Der Agent hat ein Bild gemacht') : source === 'playtest' ? t('Im Spiel getestet') : t.rich('Zu sehen in {0}', place);
  if (source === 'picture') return t('Nicht belegt. Es gibt kein Bild von diesem Lauf');
  if (source === 'playtest') return t('Nicht belegt. Im Spiel lief kein Test');
  if (!where) return t('Nicht belegt. Der Agent nennt keine Stelle');
  return t.rich(why === 'failed' ? 'Nicht belegt. {0} endete mit einem Fehler' : why ? 'Nicht nachgesehen. In einem Terminal liest Branchloom {0} nicht mit' : source === 'command' ? 'Nicht belegt. Der Lauf zeigt das bei {0} nicht' : 'Nicht belegt. In {0} ist die Stelle nicht zu finden', place);
}

/** What the agent showed for one point, and whether it was there. */
export function PointProof({ point }: { point: ProofPoint }) {
  const t = pointProofText.useText(), said = point.state === 'open' || point.source === 'picture' || point.source === 'playtest';
  return <div className="point-proof" data-state={point.state}>
    <p>{told(t, point)}{said && point.words ? <>: <bdi>{point.words}</bdi></> : null}</p>
    {!said && point.words ? <code>{point.words}</code> : null}
  </div>;
}

/** Counted from the points, with the run that they belong to. */
export function ProofHead({ proof, points = proof.points }: { proof: CardProof; points?: ProofPoint[] }) {
  const t = pointProofText.useText(), { shown, of } = proofCount(points);
  return <p className="point-proof-head" title={t('Der Agent nennt zu jedem Punkt eine Stelle, Branchloom hat sie nachgesehen. Ob es gut ist, entscheidest du.')}>
    <strong>{t('{0} von {1} belegt', shown, of)}</strong> <span><bdi>{t('{0}, {1}', proof.agentName, watchTime(t, proof.at))}</bdi>{proof.outdated ? ` (${t('vor der letzten Arbeit')})` : null}</span></p>;
}

export function ProofList({ points }: { points: ProofPoint[] }) {
  return <ul className="point-proof-list">{points.map((point, index) => {
    const Mark = proofMarks[point.state];
    return <li key={index} data-state={point.state}><Mark size={16} aria-hidden="true" /><div><bdi>{point.text}</bdi><PointProof point={point} /></div></li>;
  })}</ul>;
}
