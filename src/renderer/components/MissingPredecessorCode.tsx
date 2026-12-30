import type { ReactNode } from 'react';
import { GitMerge, Play, RefreshCw } from 'lucide-react';
import type { MissingPredecessorCode as Missing } from '../../shared/start-package';
import { useStartPreviewText } from './card-start-language';

const reasons = {
  apart: '„{0}“ ist noch nicht ins Projekt übernommen.',
  uncommitted: '„{0}“ hat im eigenen Arbeitsordner noch Änderungen ohne Commit.',
  project: 'Die Änderungen aus „{0}“ liegen ohne Commit im Projektordner. Ein eigener Arbeitsordner enthält sie erst nach einem Commit.',
  behind: '„{0}“ ist im Projekt, aber der Arbeitsordner dieser Karte ist älter.',
  held: '„{0}“ ist übernommen, aber noch nicht für alle freigegeben. Neue Läufe starten noch vom alten Stand.',
  unknown: 'Git konnte nicht prüfen, ob der Code von „{0}“ schon da ist.',
} as const satisfies Record<Missing['reason'], string>;

/** Every run in a team project starts from the state its owner released for everybody. */
export interface TeamCode {
  /** Null for the owner themselves. */
  owner: string | null;
  /** This card starts from a state of its own. */
  fixed: boolean;
  /** This device has the state the run starts from. Until then it can tell nothing about it. */
  here: boolean;
  /** Leads to the result of the earlier card. */
  onOpen: (cardId: string) => void;
}

function teamReason(reason: Missing['reason'], { owner, fixed }: TeamCode) {
  if (reason === 'unknown') return 'Ob der Code von „{0}“ im gemeinsamen Projektstand ist, lässt sich hier nicht feststellen.';
  if (fixed && reason === 'held') return '„{0}“ ist im Projekt, aber diese Karte startet von einem älteren, festen Stand.';
  return owner === null ? reasons[reason] : 'Der Code von „{0}“ ist noch nicht im gemeinsamen Projektstand.';
}

/** Names the cards whose code this start would not find. A team card starts from a fixed commit, so there the start stays where it is. */
export function MissingCodeNote({ missing, team, blocked, children }: { missing: readonly Missing[]; team?: TeamCode; children?: ReactNode;
  blocked?: { message: string; label: string; refresh: () => void; disabled: boolean } }) {
  const t = useStartPreviewText();
  const guess = missing.every(({ reason }) => reason === 'unknown');
  // A card with a state of its own keeps it, whatever is released.
  const open = team ? missing.filter(({ reason }) => !(team.fixed && reason === 'held')) : [];
  const next = open.find(({ reason }) => reason === 'held') ?? open.find(({ reason }) => reason === 'apart') ?? open[0];
  const step = !team || !next ? '' : team.owner !== null
    ? t(guess ? '{0} weiß, ob das Ergebnis schon übernommen und für alle freigegeben ist.' : '{0} kann das Ergebnis übernehmen und für alle freigeben.', team.owner)
    : next.reason === 'held' ? t('Öffne die Karte und klick auf „Für alle freigeben“.') : '';
  const title = guess ? missing.length === 1 ? t('Vielleicht fehlt Code der Vorgängerkarte') : t('Vielleicht fehlt Code von {0} Vorgängerkarten', missing.length)
    : missing.length === 1 ? t('Code der Vorgängerkarte fehlt') : t('Code von {0} Vorgängerkarten fehlt', missing.length);
  return <section className="missing-code" aria-labelledby="missing-code-title">
    <strong id="missing-code-title" role="status">{title}</strong>
    <ul>{missing.map(({ cardId, title, reason }) => <li key={cardId}>{t(team ? teamReason(reason, team) : reasons[reason], title)}</li>)}</ul>
    {step && <p className="field-help">{step}</p>}
    <p className="field-help">{blocked?.message ?? t(guess ? 'Startest du trotzdem, erfährt der Agent, dass dieser Code fehlen kann.' : 'Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.')}</p>
    {(blocked || (team?.owner === null && next)) && <div className="agent-actions">
      {team?.owner === null && next && <button className="secondary-button" type="button" onClick={() => team.onOpen(next.cardId)}>{t('Karte öffnen')}</button>}
      {blocked && <button className="secondary-button" type="button" disabled={blocked.disabled} onClick={blocked.refresh}>{blocked.label}</button>}
    </div>}
    {children}
  </section>;
}

/** Stands where the start button is while this start would not find the code of an earlier card. */
export function MissingPredecessorCode({ missing, disabled, starting, startLabel, onOpen, onUpdate, onStart, checking, onCheck, children }: {
  missing: readonly Missing[]; disabled: boolean; starting: boolean; startLabel: string;
  /** Leads to the card whose code is not in the project yet. */
  onOpen: (cardId: string) => void;
  /** Leads to the update of this card's own folder. */
  onUpdate: () => void;
  onStart: () => void; children: ReactNode;
  checking: boolean; onCheck: (button: HTMLButtonElement) => void;
}) {
  const t = useStartPreviewText();
  // Loose changes in the project folder need a commit first, and only the person can make that one.
  const open = missing.find(({ reason }) => reason === 'apart' || reason === 'uncommitted');
  const uncertain = missing.find(({ reason }) => reason === 'unknown');
  const behind = !open && missing.some(({ reason }) => reason === 'behind');
  return <MissingCodeNote missing={missing}>
    <div className="agent-actions">
      {open && <button className="primary-button" type="button" disabled={starting} onClick={() => onOpen(open.cardId)}><GitMerge size={16} aria-hidden="true" /> {t('Erst übernehmen')}</button>}
      {behind && <button className="primary-button" type="button" disabled={starting} onClick={onUpdate}><RefreshCw size={16} aria-hidden="true" /> {t('Erst aktualisieren')}</button>}
      {uncertain && <button type="button" className={open || behind ? 'secondary-button' : 'primary-button'} disabled={starting}
        aria-disabled={checking} onClick={e => { if (!checking) onCheck(e.currentTarget); }}>
        <RefreshCw size={16} aria-hidden /> {t(checking ? 'Prüfung läuft …' : 'Erneut prüfen')}</button>}
      {uncertain && !open && !behind && <button className="secondary-button" type="button" disabled={starting}
        onClick={() => onOpen(uncertain.cardId)}>{t('Karte öffnen')}</button>}
      <button className="secondary-button" type="button" disabled={disabled} onClick={onStart}><Play size={16} aria-hidden="true" /> {starting ? startLabel : t('Trotzdem starten')}</button>
      {children}
    </div>
  </MissingCodeNote>;
}
