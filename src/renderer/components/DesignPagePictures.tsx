import { useEffect, useState } from 'react';
import type { ReviewedImage } from '../../shared/design-review';
import { useDesignReviewText } from './design-review-language';

const PNG = 'data:image/png;base64,';

/** The page of a finished card in every window size. Pictures an agent took itself are shown with its work. */
export function DesignPagePictures({ cardId, images }: { cardId: string; images: ReviewedImage[] }) {
  const t = useDesignReviewText();
  const shown = images.filter(image => image.from === 'page' && image.report).sort((a, b) => b.width - a.width);
  const key = shown.map(image => image.report).join();
  /** By saved page call. Null means that the picture cannot be shown any more. */
  const [loaded, setLoaded] = useState<Record<string, string | null>>({});
  const [large, setLarge] = useState<string>();

  useEffect(() => {
    let open = true;
    for (const report of key.split(',').filter(Boolean)) void window.studio.cardQaScreenshot({ cardId, reportId: report })
      .then(picture => picture.startsWith(PNG) ? picture : null, () => null)
      .then(picture => { if (open) setLoaded(old => ({ ...old, [report]: picture })); });
    return () => { open = false; setLoaded({}); };
  }, [cardId, key]);

  if (!shown.length) return null;
  const chosen = shown.find(image => image.report === large && loaded[image.report!]);
  const named = ({ width, height }: ReviewedImage) => t('Bild der Seite, {0} × {1}', width, height);
  return <div className="design-pictures" role="group" aria-label={t('Bilder der Seite')}>
    {shown.map(image => {
      const picture = loaded[image.report!];
      return <button key={image.report} type="button" disabled={!picture} aria-expanded={image === chosen} onClick={() => setLarge(image === chosen ? undefined : image.report)}>
        <span className="design-picture">{picture ? <img src={picture} alt={named(image)} /> : picture === null && t('Nicht mehr gespeichert')}</span>
        <small>{image.width} × {image.height}</small></button>;
    })}
    {chosen && <img className="design-picture-large" src={loaded[chosen.report!]!} alt={named(chosen)} />}
  </div>;
}
