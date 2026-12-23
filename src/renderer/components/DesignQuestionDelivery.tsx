import { useEffect, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import type { CardCheckDeliveryPreview, CardCheckDeliveryReceipt } from '../../shared/card-check-delivery';
import type { VisualCheckSource } from '../../shared/card-checks';
import { AgentIdentity } from './AgentIdentity';
import { languageLocale } from '../language';
import { useDesignToolText, type DesignToolPhrase } from './design-tool-phrases-language';

const labels = {
  pending: 'Bereit zum Abruf',
  fetched: 'Abruf registriert',
  cancelled: 'Zurückgezogen',
  expired: 'Ohne Abruf verfallen',
} as const satisfies Record<CardCheckDeliveryReceipt['state'], DesignToolPhrase>;
const unavailable: DesignToolPhrase = 'Status der Rückfrage unklar. Aktualisiere die Zweitmeinung, bevor du es erneut versuchst.';

/** Only the local session may fetch a confirmed question. A fetch is not an answer. */
export function DesignQuestionDelivery({ cardId, reportId, question, finishedAt, disabled }: VisualCheckSource & {
  question: string; finishedAt: string; disabled: boolean;
}) {
  const t = useDesignToolText();
  const [delivery, setDelivery] = useState<CardCheckDeliveryPreview | null>(null);
  const [problem, setProblem] = useState<DesignToolPhrase | ''>('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const locked = useRef(false);
  const pendingId = useRef<string | null>(null);
  const offer = useRef<{ sessionId: string; detach: () => void } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!window.studio.previewDesignDelivery) return;
    const generation = ++sequence.current;
    let timer: ReturnType<typeof setTimeout>;
    // Listen before the first read so a late preview cannot revive a finished run.
    // Only Main can tell whether a previously submitted question was fetched.
    const ended = new Set<string>();
    let unsubscribe = pendingId.current ? undefined : window.studio.onSessionEvent?.(event => {
      if (event.type !== 'state' || event.cardId !== cardId || !event.state || event.state === 'running'
        || generation !== sequence.current) return;
      if (!offer.current) ended.add(event.sessionId);
      else if (offer.current.sessionId === event.sessionId) { detach(); setDelivery(null); }
    });
    function detach() { offer.current = null; unsubscribe?.(); unsubscribe = undefined; }
    async function read() {
      if (locked.current || generation !== sequence.current) return;
      try {
        const current = await window.studio.previewDesignDelivery({ cardId, reportId });
        if (generation !== sequence.current || locked.current) return;
        const matches = current?.cardId === cardId && current.reportId === reportId &&
          current.question === question && current.finishedAt === finishedAt;
        if (pendingId.current && (!matches || current.receipt?.id !== pendingId.current)) {
          detach(); setProblem(unavailable); setDelivery(null); return;
        }
        const closed = matches && !current.receipt && ended.has(current.sessionId);
        if (!matches || closed || !current.approval) detach();
        else offer.current = { sessionId: current.sessionId, detach };
        pendingId.current = matches && current.receipt?.state === 'pending' ? current.receipt.id : null;
        setDelivery(matches && !closed ? current : null);
        setProblem('');
        if (matches && current.receipt?.state === 'pending') timer = setTimeout(read, 3_000);
      } catch {
        if (generation === sequence.current && !locked.current) { detach(); setProblem(unavailable); setDelivery(null); }
      }
    }
    void read();
    return () => { sequence.current++; clearTimeout(timer); detach(); };
  }, [cardId, reportId, question, finishedAt, revision]);

  async function change() {
    if (!delivery || locked.current || busy || disabled) return;
    const { approval, receipt, sessionId } = delivery;
    if (receipt ? receipt.state !== 'pending' : !approval || offer.current?.sessionId !== sessionId) return;
    offer.current?.detach();
    sequence.current++;
    locked.current = true;
    setBusy(true);
    setProblem('');
    try {
      const updated = receipt
        ? await window.studio.cancelDesignDelivery({ cardId, reportId, sessionId, id: receipt.id })
        : await window.studio.submitDesignDelivery({ cardId, reportId, sessionId, approval: approval!, confirmed: true });
      if (updated.cardId !== cardId || updated.reportId !== reportId || updated.sessionId !== sessionId) throw Error();
      pendingId.current = updated.state === 'pending' ? updated.id : null;
      setDelivery({ ...delivery, approval: null, receipt: updated });
      if (pendingId.current) setRevision(current => current + 1);
    } catch {
      setDelivery(null);
      setProblem(unavailable);
    } finally { locked.current = false; setBusy(false); }
  }

  if (problem) return <p role="alert" className="inline-error">{t(problem)}</p>;
  if (!delivery || (!delivery.approval && !delivery.receipt)) return null;
  const { receipt } = delivery;
  return <section className="card-question-delivery" aria-label={t('Rückfrage zum Kartenlauf')}>
    <div><AgentIdentity name={delivery.agentName} kind={delivery.agentKind} />
      <small title={delivery.sessionId}>{t('Lauf #{0}', delivery.sessionId.slice(0, 6))}</small></div>
    {receipt ? <>
      <p role="status">{t(labels[receipt.state])} · <time dateTime={receipt.updatedAt}>
        {new Date(receipt.updatedAt).toLocaleTimeString(languageLocale(t.language))}</time></p>
      {receipt.state === 'pending' && <>
        <small>{t('Der Agent kann die Frage bis zum Ende dieses Laufs abrufen.')}</small>
        <button type="button" className="text-button" disabled={busy || disabled} onClick={() => void change()}>
          <Undo2 size={15} aria-hidden="true" />{t('Frage zurückziehen')}</button>
      </>}
      {receipt.state === 'fetched' && <small>{t('Die Sitzung hat die Frage angefordert. Ob der Agent sie verarbeitet hat, ist offen.')}</small>}
    </> : <>
      <small>{t('Nur die Frage, ohne Bild. Der Agent entscheidet im laufenden Auftrag, ob er sie abruft.')}</small>
      <button type="button" className="secondary-button" disabled={busy || disabled} onClick={() => void change()}>
        {busy ? t('Wird bereitgestellt…') : t('Frage für diesen Lauf bereitstellen')}
      </button>
    </>}
  </section>;
}
