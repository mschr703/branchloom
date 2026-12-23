import { useCallback, useEffect, useRef, useState } from 'react';
import { PenTool } from 'lucide-react';
import type { CardDesignCheck as Check, DesignCheckRequest } from '../../shared/design-check';
import { useDesignCheckText } from './design-check-language';
import './design-check.css';

/** Reads from Git what the finished work changed on the surface. It only suggests, the person decides. */
export function CardDesignCheck({ projectId, cardId, stamp, assigned, writable, onPlan, onCheck }: {
  projectId: string; cardId: string;
  /** Another value means that the card may have new work. */
  stamp: string;
  assigned: boolean; writable: boolean;
  onPlan: () => void;
  onCheck?: (check: Check | undefined) => void;
}) {
  const t = useDesignCheckText();
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const report = useRef(onCheck);
  report.current = onCheck;

  const ask = useCallback(async (request: Extract<DesignCheckRequest, { cardId: string }>) => {
    const own = ++turn.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.designCheck(request);
      if (own !== turn.current || answer.cardId !== request.cardId) return;
      setCheck(answer); report.current?.(answer);
    } catch (reason) {
      if (own !== turn.current) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      setCheck(undefined); report.current?.(undefined);
    } finally { if (own === turn.current) setBusy(false); }
  }, []);

  useEffect(() => {
    setCheck(old => old?.cardId === cardId ? old : undefined);
    void ask({ action: 'card', projectId, cardId });
    return () => { turn.current++; };
  }, [ask, projectId, cardId, stamp]);

  const running = check?.missing === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { if (!document.hidden) void ask({ action: 'card', projectId, cardId }); }, 12_000);
    return () => clearInterval(timer);
  }, [ask, running, projectId, cardId]);

  if (check?.missing === 'no-run') return null;
  const { surface, missing, decision } = check ?? {};
  const offered = !assigned && (decision?.action === 'suggest' || decision?.action === 'review');
  const rest = surface ? surface.files - surface.paths.length : 0;
  const decline = (declined: boolean) => void ask({ action: 'decline', projectId, cardId, declined });
  return <section className="card-design-check" data-review-kind="design" aria-label={t('Änderung am Design')} aria-busy={busy || undefined}>
    <h3><PenTool size={16} aria-hidden="true" />{t('Änderung am Design')}</h3>
    {error && <p className="inline-error" role="alert">{t.message(error)}</p>}
    {!check && !error && <p role="status">{t('Änderung wird aus Git gelesen …')}</p>}
    {missing === 'running' && <p>{t('Die Änderung wird gelesen, sobald der Agent fertig ist.')}</p>}
    {missing === 'unreadable' && <p>{t('Die Änderung dieser Karte lässt sich nicht aus Git lesen.')}</p>}
    {surface && <p>{surface.size === 'none' ? t('Keine Designdateien geändert.') : [
      t('{0} {0|Designdatei|Designdateien} geändert, {1} {1|Zeile|Zeilen}.', surface.files, surface.lines),
      surface.models > 0 && t('{0} {0|neues 3D-Modell|neue 3D-Modelle}.', surface.models),
      offered && t('Eine Designprüfung lohnt sich.'),
      !assigned && decision?.action === 'image' && t('Für so wenig ist keine eigene Designprüfung nötig.'),
    ].filter(Boolean).join(' ')}</p>}
    {check?.mixed && surface?.size !== 'none' && <p>{t('Im selben Ordner liegt auch Arbeit, die nicht sicher von dieser Karte stammt.')}</p>}
    {check?.earlier && <p>{t('Frühere Läufe dieser Karte sind hier nicht enthalten.')}</p>}
    {check?.declined && <p>{t('Für diese Karte ist keine Designprüfung gewünscht.')}</p>}
    {!!surface?.paths.length && <details><summary>{t('Geänderte Designdateien ansehen')}</summary>
      <ul>{surface.paths.map(path => <li key={path}>{path}</li>)}{rest > 0 && <li>{t('und {0} weitere', rest)}</li>}</ul></details>}
    {writable && (offered || check?.declined) && <div className="card-design-check-actions">
      {offered && <button type="button" className="secondary-button small" disabled={busy} onClick={onPlan}>{t('Design vormerken')}</button>}
      <button type="button" className="text-button" disabled={busy} onClick={() => decline(!check!.declined)}>
        {check!.declined ? t('Wieder vorschlagen') : t('Hier nicht nötig')}</button>
    </div>}
  </section>;
}
