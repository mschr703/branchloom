import { useWorkspaceText } from '../workspace-language';
import { useUiLanguage } from '../ui-language';
import { languageLocale } from '../language';
import { failureText } from '../failure-text';
import { useDesignToolText } from './design-tool-phrases-language';
import { useEffect, useRef, useState } from 'react';
import type { DesignViewportResult } from '../../shared/design-viewports';
import './design-viewport-canvas.css';

const names = { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Mobile' } as const;

export function DesignViewportCanvas({ projectId, ready, themePreviewActive, revision }: {
  projectId: string; ready: boolean; themePreviewActive: boolean; revision: number;
}) {
  const language = useUiLanguage();
  const tx = useWorkspaceText();
  const { message } = useDesignToolText();
  const pendingCapture = useRef<number | null>(null);
  const [result, setResult] = useState<DesignViewportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const cancelRequested = useRef(false);
  const captureButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    generation.current++;
    setResult(null); setBusy(false); setCanceling(false); setError('');
    return () => {
      generation.current++;
      // A mounted canvas need not own an active preview. Cancel only our unfinished request.
      if (pendingCapture.current === null) return;
      pendingCapture.current = null;
      if (!cancelRequested.current) void window.studio.designViewportCancel(projectId).catch(() => undefined);
    };
  }, [projectId, revision, ready, themePreviewActive]);

  async function capture() {
    if (!ready || busy || themePreviewActive || pendingCapture.current !== null) return;
    const current = ++generation.current;
    pendingCapture.current = current;
    cancelRequested.current = false;
    setResult(null); setError(''); setBusy(true); setCanceling(false);
    try {
      const fresh = await window.studio.designViewportCapture(projectId);
      if (generation.current === current && !cancelRequested.current) setResult(fresh);
    } catch (reason) {
      if (generation.current === current && !cancelRequested.current) setError(failureText(reason));
    } finally {
      if (pendingCapture.current === current) pendingCapture.current = null;
      if (generation.current === current) {
        setBusy(false);
        setCanceling(false);
        if (cancelRequested.current) setError(tx('Größenaufnahme abgebrochen.'));
      }
    }
  }

  function cancel() {
    if (pendingCapture.current === null || cancelRequested.current) return;
    cancelRequested.current = true;
    setCanceling(true);
    void window.studio.designViewportCancel(projectId).catch((reason: unknown) => setError(failureText(reason)));
    captureButton.current?.focus();
  }

  function close() {
    setResult(null);
    captureButton.current?.focus();
  }

  return <section className="design-viewport-canvas" aria-label={tx('Design in drei Größen')}>
    <div className="design-viewport-canvas-head"><div><h3>{tx('Drei Größen prüfen')}</h3><p>{tx('Eine manuelle Aufnahme lädt dieselbe lokale Route nacheinander in drei frischen, getrennten Browsern. Es sind Momentaufnahmen, keine gleichzeitig laufenden Seiten.')}</p></div>
      <div className="design-viewport-canvas-actions"><button ref={captureButton} type="button" className="secondary-button" disabled={!ready || busy || themePreviewActive} onClick={() => void capture()}>{tx('Größen aufnehmen')}</button>
        {busy ? <button type="button" className="secondary-button" disabled={canceling} onClick={cancel}>{canceling ? tx('Bricht ab…') : tx('Abbrechen')}</button> : null}</div>
    </div>
    {themePreviewActive ? <p className="inline-note">{tx('Setze die flüchtige Design-Vorschau vor der Aufnahme zurück. Die neuen Browser übernehmen sie nicht.')}</p> : null}
    {!ready ? <p className="section-copy">{tx('Öffne oben zuerst eine lokale Design-Vorschau.')}</p> : null}
    {busy ? <p role="status" className="section-copy">{tx('Desktop, Tablet und Mobile werden nacheinander geladen. Bis zu drei lokale Seitenaufrufe sind nötig.')}</p> : null}
    {error ? <p className="inline-error" role="alert">{message(error)}</p> : null}
    {result ? <div className="design-viewport-canvas-result" role="group" aria-label={tx('Aufnahmen in drei Größen')}><p className="design-viewport-source">{tx('Route')}: {result.sourceUrl}</p>
      <div className="design-viewport-canvas-grid">{result.captures.map((item) => <figure key={item.size}>
        <figcaption><strong>{tx(names[item.size])}</strong><span>{item.width} × {item.height} px</span></figcaption>
        {item.image ? <img src={item.image} alt={tx('{size}-Aufnahme der lokalen Vorschau').replace('{size}', tx(names[item.size]))} /> : <p className="design-viewport-missing">{item.error ? message(item.error) : tx('Keine Aufnahme verfügbar.')}</p>}
        {item.sourceUrl !== result.sourceUrl ? <span className="design-viewport-loaded">{tx('Geladen')}: {item.sourceUrl}</span> : null}
        {item.capturedAt ? <time dateTime={item.capturedAt}>{new Date(item.capturedAt).toLocaleString(languageLocale(language))}</time> : null}
      </figure>)}</div>
      <div className="design-viewport-canvas-foot"><p>{tx('Bilder bleiben nur in dieser geöffneten Ansicht. Seitenskripte wurden beim Laden ausgeführt; Interaktionen und Layoutqualität sind nicht automatisch geprüft.')}</p><button type="button" className="secondary-button small" onClick={close}>{tx('Aufnahmen schließen')}</button></div>
    </div> : null}
  </section>;
}
