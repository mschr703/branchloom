import { AudioLines, Box, Headphones, Image, Map as MapIcon, Pause, Play, Shapes, type LucideIcon } from 'lucide-react';
import type { Creation, CreationKind, CreationScope } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { useCreationPicture, useCreationSound } from '../creation-media';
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

/** A sound on this device plays right here. One that stays at Roblox opens there. */
export function ListenButton({ onOpen, ...sound }: { scope: CreationScope; item: Thing; onOpen(): void; onError(reason: unknown): void }) {
  const t = creationPhrases.useText(), { kind, name, here, roblox } = sound.item, label = t('„{0}“ bei Roblox anhören', name);
  return roblox ? <button type="button" className="creation-play" aria-label={label} title={label} onClick={onOpen}><Headphones size={14} aria-hidden /></button> : kind === 'sound' && here ? <SoundButton {...sound} /> : null;
}

function SoundButton({ scope, item, onError }: { scope: CreationScope; item: Thing; onError(reason: unknown): void }) {
  const t = creationPhrases.useText(), { on, toggle } = useCreationSound(scope, item.id), label = t(on ? '„{0}“ anhalten' : '„{0}“ anhören', item.name), Sign = on ? Pause : Play;
  return <button type="button" className="creation-play" aria-label={label} title={label} data-on={on || undefined} onClick={() => void toggle().catch(onError)}><Sign size={13} fill="currentColor" aria-hidden /></button>;
}
