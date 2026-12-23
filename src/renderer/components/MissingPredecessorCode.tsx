import type { ReactNode } from 'react';
import { GitMerge, Play, RefreshCw } from 'lucide-react';
import type { MissingPredecessorCode as Missing } from '../../shared/start-package';
import { useStartPreviewText } from './card-start-language';

const reasons = {
  apart: '„{0}“ ist noch nicht ins Projekt übernommen.',
  uncommitted: '„{0}“ hat im eigenen Arbeitsordner noch Änderungen ohne Commit.',
  project: 'Die Änderungen aus „{0}“ liegen ohne Commit im Projektordner. Ein eigener Arbeitsordner enthält sie erst nach einem Commit.',
  behind: '„{0}“ ist im Projekt, aber der Arbeitsordner dieser Karte ist älter.',
  unknown: 'Git konnte nicht prüfen, ob der Code von „{0}“ schon da ist.',
} as const satisfies Record<Missing['reason'], string>;

/** Names the cards whose code this start would not find. A team card starts from a fixed commit, so there the note is all. */
export function MissingCodeNote({ missing, children }: { missing: readonly Missing[]; children?: ReactNode }) {
  const t = useStartPreviewText();
  return <section className="missing-code" aria-labelledby="missing-code-title">
    <strong id="missing-code-title" role="status">{missing.length === 1 ? t('Code der Vorgängerkarte fehlt') : t('Code von {0} Vorgängerkarten fehlt', missing.length)}</strong>
    <ul>{missing.map(({ cardId, title, reason }) => <li key={cardId}>{t(reasons[reason], title)}</li>)}</ul>
    <p className="field-help">{t('Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.')}</p>
    {children}
  </section>;
}

/** Stands where the start button is while this start would not find the code of an earlier card. */
export function MissingPredecessorCode({ missing, disabled, starting, startLabel, onOpen, onUpdate, onStart, children }: {
  missing: readonly Missing[]; disabled: boolean; starting: boolean; startLabel: string;
  /** Leads to the card whose code is not in the project yet. */
  onOpen: (cardId: string) => void;
  /** Leads to the update of this card's own folder. */
  onUpdate: () => void;
  onStart: () => void; children: ReactNode;
}) {
  const t = useStartPreviewText();
  // Loose changes in the project folder need a commit first, and only the person can make that one.
  const open = missing.find(({ reason }) => reason === 'apart' || reason === 'uncommitted' || reason === 'unknown');
  const behind = !open && missing.some(({ reason }) => reason === 'behind');
  return <MissingCodeNote missing={missing}>
    <div className="agent-actions">
      {open && <button className="primary-button" type="button" disabled={starting} onClick={() => onOpen(open.cardId)}><GitMerge size={16} aria-hidden="true" /> {t('Erst übernehmen')}</button>}
      {behind && <button className="primary-button" type="button" disabled={starting} onClick={onUpdate}><RefreshCw size={16} aria-hidden="true" /> {t('Erst aktualisieren')}</button>}
      <button className="secondary-button" type="button" disabled={disabled} onClick={onStart}><Play size={16} aria-hidden="true" /> {starting ? startLabel : t('Trotzdem starten')}</button>
      {children}
    </div>
  </MissingCodeNote>;
}
