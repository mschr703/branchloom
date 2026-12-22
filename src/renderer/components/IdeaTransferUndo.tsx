import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Undo2 } from 'lucide-react';
import type { IdeaTransfer } from '../../shared/idea-transfer';
import type { Idea } from '../../shared/ideas';
import { languageLocale, type LanguagePreference } from '../language';
import { ideaTransferText } from './idea-transfer-language';
import './idea-transfer.css';

type Props = {
  projectId: string; language: LanguagePreference;
  /** A changed collection may have changed what can go back. */
  ideas: Idea[];
  disabled: boolean;
  onBusy(busy: boolean): void;
  onUndone(): Promise<unknown>;
  onOpenCard(cardId: string): void;
  /** Missing where the open notes are already shown. */
  onShowOpen?(): void;
};

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method .*?Error: /, '');

/** Without an answer there is simply no offer. The notes and the board do not depend on it. */
async function lastTransfer(projectId: string): Promise<IdeaTransfer | null> {
  try { return await window.studio.ideaTransfer({ projectId, action: 'read' }); } catch { return null; }
}

/** One quiet line about the last transfer. It names every card before anything leaves the board. */
export function IdeaTransferUndo({ projectId, language, ideas, disabled, onBusy, onUndone, onOpenCard, onShowOpen }: Props) {
  const t = ideaTransferText(language);
  const [transfer, setTransfer] = useState<IdeaTransfer | null>(null);
  const [checking, setChecking] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState('');
  const start = useRef<HTMLButtonElement>(null), heading = useRef<HTMLHeadingElement>(null), result = useRef<HTMLParagraphElement>(null);
  const wasChecking = useRef(false);
  useEffect(() => {
    let active = true;
    void lastTransfer(projectId).then(value => { if (active) setTransfer(value); });
    return () => { active = false; };
  }, [projectId, ideas]);
  useLayoutEffect(() => {
    if (checking !== wasChecking.current) (checking ? heading : done ? result : start).current?.focus({ preventScroll: true });
    wasChecking.current = checking;
  }, [checking, done]);

  async function undo({ stamp, back }: IdeaTransfer) {
    onBusy(true); setError('');
    try {
      await window.studio.ideaTransfer({ projectId, action: 'undo', stamp, confirmed: true });
      setDone(back.length); setChecking(false);
      await onUndone();
    } catch (reason) {
      setError(messageOf(reason));
      setTransfer(await lastTransfer(projectId));
    } finally { onBusy(false); }
  }

  if (done) return <section className="idea-transfer" aria-label={t('heading')}><div className="idea-transfer-line">
    <p role="status" tabIndex={-1} ref={result}>{t('done')}: {done}</p>
    {error && <p role="alert">{error}</p>}
    {onShowOpen && <button className="text-button" type="button" disabled={disabled} onClick={onShowOpen}>{t('showOpen')} <ArrowRight size={14} aria-hidden="true" /></button>}</div></section>;
  if (!transfer) return error ? <p role="alert" className="idea-transfer-lost">{error}</p> : null;
  if (!checking) return <section className="idea-transfer" aria-label={t('heading')}><div className="idea-transfer-line">
    <p>{t('last')}: {transfer.back.length + transfer.stay.length} · <time dateTime={transfer.at}>
      {new Date(transfer.at).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' })}</time></p>
    <button className="text-button" type="button" ref={start} disabled={disabled} onClick={() => { setError(''); setChecking(true); }}>
      <Undo2 size={15} aria-hidden="true" /> {t('undo')}</button></div></section>;
  return <section className="idea-transfer open" aria-label={t('heading')}>
    <h3 tabIndex={-1} ref={heading}>{t('heading')}</h3>
    <p>{t('effect')}</p>
    <div className="idea-transfer-lists">
      <div><h4>{t('back')} ({transfer.back.length})</h4><ul>{transfer.back.map(item => <li key={item.cardId}>{item.title}</li>)}</ul></div>
      {transfer.stay.length > 0 && <div><h4>{t('stay')} ({transfer.stay.length})</h4><ul>{transfer.stay.map(item => <li key={item.cardId}>
        <button className="text-button" type="button" disabled={disabled} onClick={() => onOpenCard(item.cardId)}>{item.title}</button><small>{t(item.reason)}</small></li>)}</ul></div>}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="idea-transfer-foot"><button className="secondary-button" type="button" disabled={disabled} onClick={() => { setError(''); setChecking(false); }}>{t('cancel')}</button>
      <button className="primary-button" type="button" disabled={disabled} onClick={() => void undo(transfer)}>{t('undo')} ({transfer.back.length})</button></div>
  </section>;
}
