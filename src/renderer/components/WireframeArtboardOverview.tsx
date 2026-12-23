import type { CardWireframe, WireframeArtboard, WireframeElement } from '../../shared/card-wireframe';
import { WIREFRAME_ARTBOARDS, wireframeColorCss } from '../../shared/card-wireframe';
import { wireframePreviewFontSize } from './wireframe-editing';
import { useDesignToolText } from './design-tool-phrases-language';

interface Props {
  elements: CardWireframe['elements'];
  artboards: CardWireframe['artboards'];
  active: WireframeArtboard;
  disabled: boolean;
  onSelect: (artboard: WireframeArtboard) => void;
}

/** A read-only overview. Editing still happens on the selected artboard below. */
export function WireframeArtboardOverview({ elements, artboards, active, disabled, onSelect }: Props) {
  const t = useDesignToolText();
  return <div className="task-wireframe-overview" role="group" aria-label={t('Zeichenflächen im Überblick')}>
    {(Object.keys(WIREFRAME_ARTBOARDS) as WireframeArtboard[]).map((name) => {
      const canvas = WIREFRAME_ARTBOARDS[name];
      const items: WireframeElement[] | undefined = name === 'desktop' ? elements : artboards[name];
      const present = items !== undefined;
      const countLabel = present ? t('{0} {0|Element|Elemente}', items.length) : t('fehlt');
      return <button
        key={name}
        type="button"
        className={`task-wireframe-overview-card${active === name ? ' active' : ''}`}
        aria-pressed={active === name}
        aria-label={t('{0}, {1} × {2}, {3}, öffnen', t(canvas.label), canvas.width, canvas.height, countLabel)}
        disabled={disabled}
        onClick={() => onSelect(name)}
      >
        <span className="task-wireframe-overview-title"><strong>{t(canvas.label)}</strong><small>{canvas.width} × {canvas.height}</small></span>
        <span className={`task-wireframe-overview-surface${present ? '' : ' is-missing'}`} style={{ width: `${Math.round(72 * canvas.width / canvas.height)}px`, aspectRatio: `${canvas.width} / ${canvas.height}` }} aria-hidden="true">
          {items?.map((item) => <span key={item.id} className={`task-wireframe-overview-element kind-${item.kind} tone-${item.tone}`} style={{ left: `${item.x / canvas.width * 100}%`, top: `${item.y / canvas.height * 100}%`, width: `${item.width / canvas.width * 100}%`, height: `${item.height / canvas.height * 100}%`, backgroundColor: item.kind === 'line' ? undefined : wireframeColorCss(item, 'fill'), borderColor: item.kind === 'line' ? undefined : wireframeColorCss(item, 'stroke'), color: item.kind === 'line' ? wireframeColorCss(item, 'stroke') ?? (item.tone === 'accent' ? 'var(--accent)' : 'var(--text)') : wireframeColorCss(item, 'textColor'), borderRadius: item.kind === 'ellipse' ? '50%' : item.style?.radius, fontSize: wireframePreviewFontSize(item.style?.fontSize, canvas.width), fontWeight: item.style?.fontWeight }}>{item.kind === 'line' ? <svg className="task-wireframe-overview-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="2" y1={item.lineDirection === 'rising' ? '98' : '2'} x2="98" y2={item.lineDirection === 'rising' ? '2' : '98'} /></svg> : item.text}</span>)}
        </span>
        <span className="task-wireframe-overview-status">{present ? countLabel : t('Noch kein Entwurf')}</span>
      </button>;
    })}
  </div>;
}
