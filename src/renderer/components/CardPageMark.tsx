import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import type { PageMark } from '../../shared/page-mark';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { pageMarkCopy, pageMarkText } from './page-mark-language';

/** Who would get a note right now. `send` answers false if the message did not arrive. */
export interface MarkTarget {
  running: { name: string; send: (text: string) => Promise<boolean> } | null;
  next: string | null;
  draft: (text: string) => void | Promise<void>;
  /** A shared card has no instructions of its own. The text goes to its conversation or, without the right to write there, to the clipboard. */
  place?: 'talk' | 'copy';
  /** The most the place takes. */
  limit?: number;
}
export interface PageMarks {
  waiting: boolean; mark: PageMark | null; note: string; notice: string; error: string;
  start: (whole: boolean) => void; cancel: () => void; write: (note: string) => void; done: (notice: string) => void;
}

/** One marked spot with its note. It outlives a closed preview, but never the card it belongs to. */
export function usePageMarks(cardId: string): PageMarks {
  const [waiting, setWaiting] = useState(false), [mark, setMark] = useState<PageMark | null>(null), [note, write] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const asked = useRef(0);
  const cancel = useCallback(() => { asked.current += 1; setWaiting(false); void window.studio?.cancelPageMark?.().catch(() => undefined); }, []);
  const done = useCallback((text: string) => { cancel(); setMark(null); write(''); setError(''); setNotice(text); }, [cancel]);
  const start = useCallback((whole: boolean) => {
    const turn = asked.current += 1;
    setWaiting(true); setNotice(''); setError('');
    window.studio.markCardPage({ cardId, whole }).then(found => { if (turn !== asked.current) return; setWaiting(false); if (found) setMark(found); },
      (reason: unknown) => { if (turn === asked.current) { setWaiting(false); setError(failureText(reason)); } });
  }, [cardId]);
  useEffect(() => () => { asked.current += 1; setWaiting(false); setMark(null); write(''); setNotice(''); setError(''); }, [cardId]);
  return { waiting, mark, note, notice, error, start, cancel, write, done };
}

export function PageMarkButton({ marks, disabled }: { marks: PageMarks; disabled: boolean }) {
  const t = pageMarkCopy(useUiLanguage());
  return <button type="button" className="icon-button" aria-label={t('mark')} title={t('mark')} aria-pressed={marks.waiting} disabled={disabled} onClick={() => marks.waiting ? marks.cancel() : marks.start(false)}><MessageSquarePlus size={17} /></button>;
}

/** Shows what would go out and to whom. Nothing leaves without the click on a named button. */
export function PageMarkNote({ marks, target, onDrafted }: { marks: PageMarks; target: MarkTarget; onDrafted: () => void }) {
  const language = useUiLanguage(), t = pageMarkCopy(language), field = useRef<HTMLTextAreaElement>(null), [busy, setBusy] = useState(false), [refused, setRefused] = useState(false);
  const { waiting, mark, note, notice, error } = marks;
  useEffect(() => { setRefused(false); if (mark) field.current?.focus(); }, [mark]);
  if (error) return <p className="card-preview-error" role="alert">{shownFailure(language, error)}</p>;
  if (waiting) return <div className="card-mark-waiting"><p role="status">{t('hint')}</p><button type="button" className="secondary-button small" onClick={() => marks.start(true)}>{t('whole')}</button>
    <button type="button" className="text-button" onClick={marks.cancel}>{t('cancel')}</button></div>;
  if (!mark) return notice ? <p className="card-mark-notice" role="status">{notice}</p> : null;
  const text = pageMarkText(language, mark, note), empty = !note.trim(), { running, next, place, limit } = target, over = limit ? text.length - limit : 0;
  const to = place === 'talk' ? t('toTalk') : place === 'copy' ? t('toCopy') : next ? t('toNext', next) : t('toNobody');
  const send = async () => {
    if (!running || busy) return;
    setBusy(true);
    try { if (await running.send(text)) marks.done(t('sent', running.name)); } finally { setBusy(false); }
  };
  const hand = async () => {
    setBusy(true); setRefused(false);
    try { await target.draft(text); marks.done(t(place === 'talk' ? 'talked' : place === 'copy' ? 'copied' : 'drafted')); if (place !== 'copy') onDrafted(); }
    catch { setRefused(true); } finally { setBusy(false); }
  };
  return <section className="card-mark" aria-label={t('note')}>
    <label>{t('note')}<textarea ref={field} rows={2} maxLength={4000} value={note} placeholder={t('noteHint')} disabled={busy} onChange={event => marks.write(event.target.value)} /></label>
    <div><strong>{t('goes')}</strong><pre tabIndex={0}>{text}</pre></div>
    <p>{running ? t('toRunning', running.name) : to}</p>
    {over > 0 ? <p className="card-preview-error" role="alert">{t('tooLong', String(over))}</p> : refused ? <p className="card-preview-error" role="alert">{t('refused')}</p> : null}
    <div className="card-mark-actions">{running ? <button type="button" className="primary-button small" disabled={empty || busy} onClick={() => void send()}>{t('send', running.name)}</button> : null}
      <button type="button" className={running ? 'secondary-button small' : 'primary-button small'} disabled={empty || busy || over > 0} onClick={() => void hand()}>{t(place ?? 'draft')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => marks.done('')}>{t('drop')}</button></div>
  </section>;
}
