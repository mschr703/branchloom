import { useState } from 'react';
import { X } from 'lucide-react';
import type { FeedbackText } from '../feedback-round-language';
import { usePictureUrl } from '../use-feedback-round';
import { useModalDialog } from '../use-modal-dialog';

/** A small picture that opens large. */
export function FeedbackPicture({ id, number, load, t, onRemove, removeLabel, locked }: {
  id: string; /** As the person counts them in the round or on the card. */ number: number; load: () => Promise<Uint8Array>; t: FeedbackText;
  onRemove?: () => void; removeLabel?: string; locked?: boolean;
}) {
  const url = usePictureUrl(id, load), [large, setLarge] = useState(false);
  return <figure className="feedback-picture">
    <button type="button" className="feedback-picture-open" disabled={!url} aria-label={t('Bild {0} vergrößern', number)} title={t('Bild {0} vergrößern', number)} onClick={() => setLarge(true)}>
      {url ? <img src={url} alt="" decoding="async" /> : url === null ? <small>{t('Das Bild lässt sich nicht anzeigen.')}</small> : null}
    </button>
    {onRemove && <button type="button" className="feedback-picture-remove" disabled={locked} aria-label={removeLabel} title={removeLabel} onClick={onRemove}><X size={13} aria-hidden /></button>}
    {large && url && <LargePicture url={url} name={t('Bild {0}', number)} close={t('Schließen')} onClose={() => setLarge(false)} />}
  </figure>;
}

function LargePicture({ url, name, close, onClose }: { url: string; name: string; close: string; onClose: () => void }) {
  const dialog = useModalDialog();
  // The card below listens for Escape too and would close with the picture.
  return <dialog ref={dialog} className="feedback-large" aria-label={name} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} onClick={onClose}>
    <img src={url} alt={name} />
    <button type="button" className="icon-button" aria-label={close} title={close} onClick={onClose}><X size={18} aria-hidden /></button>
  </dialog>;
}
