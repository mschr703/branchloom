import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Creation, CreationScope } from '../../shared/creations';
import { modelBytes } from '../creation-media';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import type { createModelScene } from './result-model-scene';
import { useResultModelCamera } from './useResultModelCamera';

const TURN_MS = 700;

/** One model to turn around, in the same light as the models of the results. */
export function ModelStage({ scope, item }: { scope: CreationScope; item: Pick<Creation, 'id' | 'name' | 'model' | 'here'> }) {
  const t = creationPhrases.useText(), [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const { view, controls, canvas, events } = useResultModelCamera(true, item.id, 0, false);
  const scene = useRef<ReturnType<typeof createModelScene>>(undefined), pending = useRef<Promise<void>>(undefined), latest = useRef(view), start = useRef(view), turning = useRef(0);
  const still = () => { cancelAnimationFrame(turning.current); turning.current = 0; };
  useLayoutEffect(() => { latest.current = view; still(); scene.current?.update(view); }, [view]);
  useEffect(() => {
    let gone = false;
    const failed = () => { if (!gone) setState('failed'); };
    pending.current = Promise.all([import('./result-model-scene'), import('./model-photo')]).then(([{ createModelScene }, { PLAIN_LIGHT }]) => { if (!gone) scene.current = createModelScene(canvas.current!, document.createElement('canvas'), latest.current, failed, PLAIN_LIGHT); }).catch(failed);
    return () => { gone = true; still(); scene.current?.dispose(); scene.current = undefined; };
  }, []);
  /** It turns in once, so that everybody sees that it can be turned. */
  const turnIn = () => {
    if (reducedMotion()) return;
    const began = performance.now(), step = (now: number) => {
      const rest = Math.max(0, 1 - (now - began) / TURN_MS);
      scene.current?.update({ ...latest.current, yaw: latest.current.yaw - rest ** 3 * 1.2 });
      if (rest) turning.current = requestAnimationFrame(step);
    };
    step(began);
  };
  useEffect(() => {
    let gone = false;
    setState('loading');
    void pending.current?.then(async () => {
      const bytes = await modelBytes(scope, item);
      if (gone || !scene.current) return;
      if (!bytes) throw new Error('No model');
      await scene.current.select({ kind: 'glb', bytes });
      if (gone) return;
      start.current = latest.current;
      setState(now => now === 'loading' ? 'ready' : now);
      turnIn();
    }).catch(() => { if (!gone) setState('failed'); });
    return () => { gone = true; still(); };
  }, [item.id, item.model]);
  const moved = view.yaw !== start.current.yaw || view.pitch !== start.current.pitch || view.zoom !== start.current.zoom || view.x !== start.current.x || view.y !== start.current.y;

  return <div className="creation-model" data-state={state}>
    <canvas ref={canvas} hidden={state === 'failed'} tabIndex={0} aria-label={t('„{0}“ in 3D', item.name)} aria-description={t('Ziehen oder Pfeiltasten drehen das Modell.')} title={t('Ziehen dreht das Modell')} {...events} onContextMenu={event => event.preventDefault()} />
    {state === 'failed' ? <p role="status">{t('Das Modell lässt sich hier nicht zeigen.')}</p>
      : moved && <button type="button" className="icon-button" aria-label={t('Wieder von vorn ansehen')} title={t('Wieder von vorn ansehen')} onClick={() => { controls.reset(); canvas.current?.focus({ preventScroll: true }); }}><RotateCcw size={15} aria-hidden /></button>}
  </div>;
}
