import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useUiLanguage } from '../ui-language';
import { cardSectionCopy } from './card-sections-language';

/**
 * The form that starts an agent on a team card, and `run` with what the own agent does or did.
 * After a finished run the result comes first and the form waits folded below it. While an agent works the form is away.
 * It is never taken out of the page, so whatever somebody has chosen in it stays.
 */
export function TeamStartArea({ working, folded, asked, settled, run, children }: {
  working: boolean; folded: boolean;
  /** Changes whenever somebody comes from another part of the card to start an agent. */
  asked?: object | null;
  /** Belongs to the form and stays readable while the form is away or folded. */
  settled?: ReactNode;
  run: ReactNode; children: ReactNode;
}) {
  const language = useUiLanguage();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (asked) setOpen(true); }, [asked]);
  // What was opened for this run folds again behind its result.
  useEffect(() => { if (working) setOpen(false); }, [working]);
  const form = <details key="form" className="team-start" hidden={working} open={!folded || open}>
    <summary hidden={!folded} onClick={event => { event.preventDefault(); setOpen(!open); }}>{cardSectionCopy(language)('freshRun')}</summary>
    {children}
  </details>;
  const own = <Fragment key="run">{(working || (folded && !open)) && settled}{run}</Fragment>;
  return folded ? [own, form] : [form, own];
}
