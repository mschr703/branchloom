import { useEffect, useRef, useState } from 'react';
import type { LanguagePreference } from '../language';
import type { LeftIntegration } from '../../shared/divergent-integration';
import { adoptionText } from './adoption-language';

/** A click right after the one before must not delete anything. */
const READING_TIME = 400;

/** The card goes on without this answer. Whatever is wrong with Git is said there. */
export const leftOf = (cardId: string): Promise<LeftIntegration[]> => Promise.resolve().then(() => window.studio.leftIntegrations(cardId)).catch(() => []);

/** Folders from joining this card that did not go by themselves. Without this line nobody would know about them. */
export function LeftIntegrations({ cardId, at, language, onGone }: {
  cardId: string; language: LanguagePreference;
  /** Changes with every step of the card, because a step can leave a folder behind. */
  at: object; onGone: () => void;
}) {
  const t = adoptionText(language);
  const [left, setLeft] = useState<LeftIntegration[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [answerable, setAnswerable] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const visit = useRef(0);
  const look = async () => {
    const now = ++visit.current, found = await leftOf(cardId);
    if (now === visit.current) setLeft(found);
  };
  useEffect(() => { setLeft([]); setAsking(null); setFailed(false); return () => { visit.current += 1; }; }, [cardId]);
  useEffect(() => { void look(); }, [cardId, at]);
  useEffect(() => {
    setAnswerable(false);
    if (!asking) return;
    const timer = window.setTimeout(() => setAnswerable(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [asking]);

  async function remove({ name, seen }: LeftIntegration) {
    setBusy(true); setFailed(false);
    try {
      const gone = await window.studio.removeLeftIntegration({ cardId, name, seen });
      if (gone) onGone();
      // Something changed in the folder since. What is there now needs a new answer.
      await look();
    } catch { setFailed(true); }
    finally { setBusy(false); setAsking(null); }
  }

  return <>{left.map(folder => <div key={folder.name} className="adoption-more adoption-left">
    <p>{t(folder.ownWork ? 'leftWork' : 'leftFiles')}</p>
    {folder.files.length > 0 && <ul>{folder.files.slice(0, 8).map(file => <li key={file}><code>{file}</code></li>)}{folder.files.length > 8 && <li>+{folder.files.length - 8}</li>}</ul>}
    {failed && <p role="alert">{t('leftBusy')}</p>}
    {asking === folder.name ? <p role="group" aria-label={t('deleteFolder')}><span role="status">{t('deleteAsk')}</span>
      <button key="now" type="button" className="text-button" disabled={busy || !answerable} onClick={() => void remove(folder)}>{t('deleteNow')}</button>
      <button key="back" type="button" className="text-button" autoFocus disabled={busy} onClick={() => setAsking(null)}>{t('back')}</button>
    </p> : <p>
      <button key="open" type="button" className="text-button" onClick={() => void window.studio.openLeftIntegration({ cardId, name: folder.name }).catch(() => look())}>{t('folder')}</button>
      {!folder.ownWork && <button key="delete" type="button" className="text-button" disabled={busy} onClick={() => { setFailed(false); setAsking(folder.name); }}>{t('deleteFolder')}</button>}
    </p>}
  </div>)}</>;
}
