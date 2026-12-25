import { useEffect, useState, type ReactNode } from 'react';
import { useCheckText } from './check-phrases-language';

/**
 * Everything on a card that tests a website. A Roblox game rarely has one, so there it waits folded behind one line.
 * It stays in the page, so a running preview and whatever somebody typed are kept.
 */
export function CardPageTests({ projectId, asked, running = false, children }: {
  projectId: string;
  /** Changes whenever somebody comes from another part of the card to see a report. */
  asked?: object | null | undefined;
  running?: boolean;
  children: ReactNode;
}) {
  const t = useCheckText();
  const [folds, setFolds] = useState<boolean>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    // Whoever saved a start command has a website, whatever else the project is.
    const read = async () => typeof window.studio?.robloxProject === 'function' && await window.studio.robloxProject(projectId)
      && !await window.studio.devEnvironmentProfile(projectId);
    void read().catch(() => false).then(value => { if (live) setFolds(value); });
    return () => { live = false; };
  }, [projectId]);
  useEffect(() => { if (asked || running) setOpen(true); }, [asked, running]);
  return <details className={folds ? 'card-page-tests card-detail-group' : 'card-page-tests'} open={folds === false || open}>
    <summary hidden={!folds} onClick={event => { event.preventDefault(); setOpen(!open); }}>{t('Webseite testen')}</summary>
    {children}
  </details>;
}
