import { useEffect, useState } from 'react';
import { cardRequirementView, type RequirementConflictBoard } from '../../shared/requirement-conflicts';
import { failureText } from '../failure-text';
import { useTaskToolText } from './task-tool-phrases-language';
import './requirement-conflicts.css';

export function CardRequirementStatus({ projectId, cardId, onOpenCard }: { projectId: string; cardId: string; onOpenCard: (cardId: string) => void }) {
  const t = useTaskToolText();
  const [board, setBoard] = useState<RequirementConflictBoard | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true; setBoard(null); setError('');
    void window.studio.requirementConflictBoard(projectId).then((value) => { if (live) setBoard(value); })
      .catch((reason: unknown) => { if (live) setError(failureText(reason)); });
    return () => { live = false; };
  }, [projectId, cardId]);
  const { history, open } = board ? cardRequirementView(board, cardId) : { history: [], open: [] };
  if (!history.length && !open.length && !error) return null;
  return <section className="card-requirement-status" aria-label={t('Anforderungswidersprüche')}><h3>{t('Anforderungswidersprüche')}</h3>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {open.map((item) => <p key={item.pairKey}>{t('Hinweis zu {0} · {1}:', item.component, item.scope)} <button type="button" onClick={() => onOpenCard(item.left.cardId === cardId ? item.right.cardId : item.left.cardId)}>{t('Andere Karte öffnen')}</button>{item.current ? '' : ` · ${t('Quellenstand veraltet')}`}</p>)}
    {history.map((item) => <div key={item.id}><small>{item.current ? t('Aktuelle Entscheidung') : t('Historische Entscheidung')} · {t('Kartenstände {0}/{1}', item.leftCardRevision, item.rightCardRevision)}</small><p>{t('„{0}“', item.leftStatement)} / {t('„{0}“', item.rightStatement)}</p><p>{t('{0}: {1}', item.status === 'chosen' ? t('Gewählte Regel: „{0}“', item.winnerStatement ?? '') : t('Hinweis begründet verworfen'), item.reason)}</p><button type="button" onClick={() => onOpenCard(item.leftCardId === cardId ? item.rightCardId : item.leftCardId)}>{t('Andere Karte öffnen')}</button></div>)}
  </section>;
}
