import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Box, Headphones, Image, Map as MapIcon, Pause, Play, Shapes, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { fileEnding, madeKind, type Creation, type CreationKind, type CreationScope, type Suggestion } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { useCreationPicture, useCreationPlayer, useCreationSound, useWholePicture } from '../creation-media';
import './creations.css';

/** Only ever as a picture. Inside of the page a drawing could do more. */
export const DrawingImage = ({ svg, name }: { svg: string; name: string }) => <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt={name} draggable={false} />;
export const kindIcons: Record<CreationKind, LucideIcon> = { icon: Shapes, picture: Image, sound: AudioLines, model: Box, map: MapIcon };
export const kindNames = { icon: 'Icon', picture: 'Bild', sound: 'Sound', model: '3D-Modell', map: 'Spielwelt' } as const satisfies Record<CreationKind, string>;

type Thing = Pick<Creation, 'id' | 'kind' | 'name' | 'svg' | 'here' | 'roblox' | 'file' | 'built' | 'model'>;
/** What it looks like, or a sign for its kind while there is nothing to see. */
export function CreationThing({ scope, item, name = '' }: { scope: CreationScope; item: Thing; name?: string }) {
  const url = useCreationPicture(scope, item), Sign = kindIcons[item.kind];
  return item.svg ? <DrawingImage svg={item.svg} name={name} /> : url ? <img src={url} alt={name} draggable={false} data-photo={item.kind === 'picture' || undefined} /> : <Sign className="creation-sign" data-away={item.kind !== 'icon' && !item.here && !item.roblox && !item.built && item.model === undefined || undefined} aria-hidden={!name} aria-label={name || undefined} strokeWidth={1.5} />;
}

export const SuggestionThing = ({ scope, icon: { id, name, svg, model }, icon }: { scope: CreationScope; icon: Suggestion }) => <CreationThing scope={scope} item={{ id, name, svg, model, kind: madeKind(icon), here: true }} name={name} />;

/** A sound on this device plays right here. One that stays at Roblox opens there. */
export function ListenButton({ onOpen, ...sound }: { scope: CreationScope; item: Thing; onOpen(): void; onError(reason: unknown): void }) {
  const t = creationPhrases.useText(), { kind, name, here, roblox } = sound.item, label = t('„{0}“ bei Roblox anhören', name);
  return roblox ? <button type="button" className="creation-play" aria-label={label} title={label} onClick={onOpen}><Headphones size={14} aria-hidden /></button> : kind === 'sound' && here ? <SoundButton {...sound} /> : null;
}

function PlayButton({ name, on, onClick }: { name: string; on: boolean; onClick(): void }) {
  const t = creationPhrases.useText(), label = t(on ? '„{0}“ anhalten' : '„{0}“ anhören', name), Sign = on ? Pause : Play;
  return <button type="button" className="creation-play" aria-label={label} title={label} data-on={on || undefined} onClick={onClick}><Sign size={13} fill="currentColor" aria-hidden /></button>;
}
function SoundButton({ scope, item, onError }: { scope: CreationScope; item: Thing; onError(reason: unknown): void }) {
  const { on, toggle } = useCreationSound(scope, item.id);
  return <PlayButton name={item.name} on={on} onClick={() => void toggle().catch(onError)} />;
}

type LookProps = { scope: CreationScope; item: Thing; onError(reason: unknown): void };
/** One thing by itself, with what helps to judge just this kind of it. */
export function CreationLook(props: LookProps) {
  const { scope, item } = props;
  if (item.kind === 'sound' && item.here) return <SoundLook {...props} />;
  return item.svg || item.kind === 'picture' && item.here ? <PictureLook {...props} /> : <div className="creation-field"><CreationThing scope={scope} item={item} name={item.name} /></div>;
}

const CLOSER = [1, 2, 4, 8], grounds = { light: 'Heller Grund', dark: 'Dunkler Grund', none: 'Karierter Grund' } as const;
/** Closer, and on another ground, because an icon has to work on both and a picture can have holes. */
function PictureLook({ scope, item }: LookProps) {
  const t = creationPhrases.useText(), group = useId(), field = useRef<HTMLDivElement>(null), [step, setStep] = useState(0), zoom = CLOSER[step]!, before = useRef(zoom), whole = useWholePicture(scope, item, step > 0);
  const [ground, setGround] = useState<keyof typeof grounds>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  // What was in the middle stays there.
  useLayoutEffect(() => {
    const at = field.current!, share = zoom / before.current, middle = (from: number, side: number) => (from + side / 2) * share - side / 2;
    before.current = zoom;
    [at.scrollLeft, at.scrollTop] = [middle(at.scrollLeft, at.clientWidth), middle(at.scrollTop, at.clientHeight)];
  }, [zoom]);
  return <div className="creation-look">
    <div ref={field} className="creation-field" data-ground={ground} data-closer={step > 0 || undefined} {...(step > 0 && { tabIndex: 0, role: 'group', 'aria-label': t('„{0}“ vergrößert', item.name) })}>
      <span className="creation-closer" style={{ '--closer': zoom } as CSSProperties}>{whole ? <img src={whole} alt={item.name} draggable={false} data-photo /> : <CreationThing scope={scope} item={item} name={item.name} />}</span></div>
    <div className="creation-look-tools">
      {/* A photo has no holes. */}
      {!(item.file && /^jpe?g$/.test(fileEnding(item.file.file))) && <span className="creation-grounds" role="radiogroup" aria-label={t('Hintergrund')}>{(Object.keys(grounds) as (keyof typeof grounds)[]).map(kind =>
        <label key={kind} data-ground={kind} title={t(grounds[kind])}><input type="radio" name={group} aria-label={t(grounds[kind])} checked={ground === kind} onChange={() => setGround(kind)} /></label>)}</span>}
      <span className="creation-zoom"><button type="button" className="icon-button" aria-label={t('Verkleinern')} title={t('Verkleinern')} disabled={step === 0} onClick={() => setStep(step - 1)}><ZoomOut size={16} aria-hidden /></button>
        <output>{zoom}×</output>
        <button type="button" className="icon-button" aria-label={t('Vergrößern')} title={t('Vergrößern')} disabled={step === CLOSER.length - 1} onClick={() => setStep(step + 1)}><ZoomIn size={16} aria-hidden /></button></span>
    </div>
  </div>;
}

/** The whole length of a sound, to hear a part of it again. */
function SoundLook({ scope, item, onError }: LookProps) {
  const t = creationPhrases.useText(), { on, at, length, toggle, seek } = useCreationPlayer(scope, item.id);
  const said = (seconds: number) => length < 10 ? t('{0} s', seconds.toLocaleString(t.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })) : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  return <div className="creation-look">
    <div className="creation-field"><CreationThing scope={scope} item={item} name={item.name} /><PlayButton name={item.name} on={on} onClick={() => void toggle().catch(onError)} /></div>
    <div className="creation-timeline"><input type="range" min={0} max={length || 1} step="any" value={at} disabled={!length} aria-label={t('Stelle im Sound')} aria-valuetext={said(at)} onChange={event => seek(Number(event.target.value))} />
      {length > 0 && <span aria-hidden>{said(at)} / {said(length)}</span>}</div>
  </div>;
}
