import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { WhiteboardFreeLine } from '../../shared/types';
import { EdgeAppearancePicker } from './WhiteboardConnector';
import type { WhiteboardFreeLineDraftView } from './WhiteboardFreeLineLayer';
import { useWhiteboardPhrases } from './whiteboard-phrases-language';

/** Saves when the person is done with it: with Enter or on the way to something else. Escape and a refused text bring the saved one back. */
function SavedField({ value, onSave, ...field }: Omit<ComponentProps<'input'>, 'value'> & { value: string; onSave: (value: string) => boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => { if (text !== value && !onSave(text)) setText(value); };
  const leave = useRef(save);
  leave.current = save;
  // A click on the canvas can take the field away while it still has the focus.
  useEffect(() => () => leave.current(), []);
  return <input {...field} value={text} onChange={event => setText(event.target.value)} onBlur={save} onKeyDown={event => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && (event.key !== 'Escape' || text === value))) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Enter') save(); else setText(value);
  }} />;
}

/** Every change to a free line counts at once. Undo takes it back. */
export function WhiteboardLineDetails({ line, disabled, onSave, onRemove }: {
  line: WhiteboardFreeLine; disabled: boolean; onSave: (patch: Partial<WhiteboardFreeLineDraftView>) => boolean; onRemove: () => void;
}) {
  const t = useWhiteboardPhrases();
  return <><h3>{t('Freie Linie')}</h3>
    <label>{t('Bezeichnung, optional')}<SavedField data-wb-field="title" maxLength={120} value={line.label} onSave={label => onSave({ label })} /></label>
    <EdgeAppearancePicker value={line} onChange={onSave} />
    <details className="wb-line-place"><summary>{t('Genaue Lage')}</summary>
      <div className="wb-line-coordinates" role="group" aria-label={t('Linienkoordinaten')} data-wb-field="coordinates" tabIndex={-1}>
        {(['x1', 'y1', 'x2', 'y2'] as const).map(key => <label key={key}>{key.toUpperCase()}<SavedField type="number" min={-100_000} max={100_000} step="1"
          value={String(Math.round(line[key]))} onSave={value => value.trim() !== '' && onSave({ [key]: Number(value) })} /></label>)}
      </div></details>
    <div className="wb-actions"><button className="secondary-button wb-danger" type="button" disabled={disabled} onClick={onRemove}><Trash2 size={14} /> {t('Linie entfernen')}</button></div></>;
}
