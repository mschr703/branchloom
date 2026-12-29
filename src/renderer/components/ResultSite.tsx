import { useEffect, useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import type { JointProjectFrame } from '../../shared/team-joint-project';
import type { LanguagePreference } from '../language';
import { presentationText } from './presentation-text';
import { projectResultCopy } from './project-result-copy';

export function ResultSite({ active, head, language, projectId }: {
  active: boolean; head: string; language: LanguagePreference; projectId: string;
}) {
  const [mobile, setMobile] = useState(false);
  const [frame, setFrame] = useState<JointProjectFrame>();
  const t = presentationText(language);
  const copy = projectResultCopy(language);

  useEffect(() => {
    if (!active || frame) return;
    let valid = true;
    window.studio.resultWebsiteFrame({ projectId, head, mobile })
      .then(result => { if (valid) setFrame(result); })
      .catch(() => { if (valid) setFrame({ kind: 'failed' }); });
    return () => { valid = false; };
  }, [head, projectId, mobile, active, frame]);

  return <div className="result-site">
    <div className="result-preview-tools">
      <code>index.html</code>
      {[false, true].map(phone => <button key={String(phone)} type="button" aria-pressed={mobile === phone}
        onClick={() => { if (phone !== mobile) { setMobile(phone); setFrame(undefined); } }}>
        {phone ? <><Smartphone size={15} />{t('mobile')}</> : <><Monitor size={15} />Desktop</>}
      </button>)}
    </div>
    {!frame ? <p role="status">{t('wait')}</p> : frame.kind === 'script-shell' ?
      <p role="status">{copy.needsScript} {copy.checkRunning}</p> : frame.kind !== 'image' ? <p role="status">{copy.previewError}</p> : <>
      <div className="result-site-image" tabIndex={0} role="region" aria-label="index.html">
        <img src={frame.image} width={frame.width} height={frame.height} alt={'index.html · ' + head.slice(0, 12)} />
      </div>
      {(frame.incomplete || frame.clipped) && <p role="status">
        {frame.incomplete && <>{copy.stillIncomplete} {copy.checkRunning}</>}
        {frame.clipped && <>{frame.incomplete && ' '}{copy.stillClipped}</>}
      </p>}
    </>}
  </div>;
}
