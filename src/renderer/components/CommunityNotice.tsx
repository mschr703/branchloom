import { useEffect, useRef, useState } from 'react';
import { CircleDot, Star, X } from 'lucide-react';
import type { Card, Session } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { notificationCopy } from './notification-language';

const SEEN = 'branchloom:community-notice:seen';

export function hasCompletedWork(snapshot: {
  cards: Pick<Card, 'completedAt'>[];
  sessions: Pick<Session, 'state' | 'exitCode' | 'endedAt'>[];
} | null): boolean {
  return !!snapshot && (snapshot.cards.some(card => !!card.completedAt) ||
    snapshot.sessions.some(run => run.state === 'exited' && run.exitCode === 0 && !!run.endedAt));
}

type NoticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

function unseen(storage: NoticeStorage | null) {
  try { return storage?.getItem(SEEN) === null; }
  catch { return false; }
}

export function CommunityNotice({ language, storage, onDismiss }: {
  language: LanguagePreference; storage: NoticeStorage | null; onDismiss: () => void;
}) {
  const t = notificationCopy[language];
  const [visible, setVisible] = useState(() => typeof IntersectionObserver !== 'undefined' && unseen(storage));
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState(false);
  const row = useRef<HTMLElement>(null);

  function remember() {
    try { storage?.setItem(SEEN, '1'); }
    catch { setVisible(false); }
  }

  useEffect(() => {
    const element = row.current;
    if (!element || !visible) return;
    // The footer can be below urgent items. Opening the bell alone isn't a view.
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active) return;
      if (!entries.some(entry => entry.intersectionRatio >= 0.6)) return;
      active = false;
      observer.disconnect();
      if (unseen(storage)) remember();
      else setVisible(false);
    }, { threshold: 0.6 });
    observer.observe(element);
    return () => { active = false; observer.disconnect(); };
  }, [storage, visible]);

  async function visit(page: 'repository' | 'issues') {
    setOpening(true);
    setError(false);
    try { await window.studio.openCommunityPage(page); }
    catch { setError(true); }
    finally { setOpening(false); }
  }

  if (!visible) return null;
  return <aside ref={row} className="notification-community" aria-label={t.community}>
    <strong>{t.community}</strong>
    <button className="icon-button" type="button" aria-label={t.dismissCommunity}
      onClick={() => { remember(); setVisible(false); onDismiss(); }}><X size={15} aria-hidden="true" /></button>
    <button type="button" disabled={opening} onClick={() => void visit('repository')}>
      <Star size={15} aria-hidden="true" />{t.star}
    </button>
    <button type="button" disabled={opening} onClick={() => void visit('issues')}>
      <CircleDot size={15} aria-hidden="true" />{t.contribute}
    </button>
    {error && <p className="notification-error" role="alert">{t.communityError}</p>}
  </aside>;
}
