import { Columns3, RotateCcw, Scaling } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { boardSizeDefaults, columnWidths, isDefaultBoardSize, setBoardSize, useBoardSize } from '../board-size';
import { boardSizeText } from '../board-size-language';
import type { LanguagePreference } from '../language';
import { menuButton, useModalDialog } from '../use-modal-dialog';
import { SettingIcon, SettingSwitch } from './SettingRows';
import './board-size-settings.css';

const switches = ['narrowEmpty', 'cardText', 'statusBar', 'runs'] as const;

export function BoardSizeSettings({ language }: { language: LanguagePreference }) {
  const t = boardSizeText(language);
  const size = useBoardSize();
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const own = Object.keys(size.columns).length;
  const plain = isDefaultBoardSize({ ...size, columns: {} });
  function reset(change: Partial<typeof size>) {
    flushSync(() => setBoardSize(change));
    // The button is gone now. Continue at the width that applies again.
    const widths = [...group.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? []];
    (widths.find(input => input.checked) ?? widths[0])?.focus();
  }
  return <div className="board-size-settings" role="group" aria-labelledby={id} ref={group}>
    <SettingIcon icon={Columns3} />
    <div className="board-size-heading">
      <div><h4 id={id}>{t('title')}</h4><p>{t('hint')}</p></div>
      {!plain && <button type="button" className="secondary-button small" onClick={() => reset(boardSizeDefaults)}>
        <RotateCcw size={14} aria-hidden />{t('resetAll')}</button>}
    </div>
    <fieldset><legend>{t('width')}</legend>
      <div className="board-size-widths">{(Object.keys(columnWidths) as (keyof typeof columnWidths)[]).map(name => <label key={name}>
        <input type="radio" name={id + 'width'} checked={size.width === columnWidths[name]} onChange={() => setBoardSize({ width: columnWidths[name] })} />
        <span>{t(name)}<i aria-hidden style={{ width: `${columnWidths[name] / 4.2}%` }} /></span></label>)}</div>
      <p className="board-size-single">{t('single')}</p>
      {own > 0 && <p className="board-size-own">{t('own', own)}
        <button type="button" className="secondary-button small" onClick={() => reset({ columns: {} })}>{t('resetOwn')}</button></p>}
    </fieldset>
    {switches.map(name => <SettingSwitch key={name} label={t(name)} hint={t(`${name}Hint`)} checked={size[name]} onChange={value => setBoardSize({ [name]: value })} />)}
  </div>;
}

/** An entry for the board menu. The board stays visible behind the dialog and follows every change. */
export function BoardSizeButton({ language }: { language: LanguagePreference }) {
  const t = boardSizeText(language);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" className="secondary-button" aria-haspopup="dialog" ref={button} onClick={event => {
      const menu = event.currentTarget.closest('details');
      if (menu) menu.open = false;
      setOpen(true);
    }}><Scaling size={16} aria-hidden />{t('title')}</button>
    {open && <BoardSizeDialog language={language} close={() => setOpen(false)} returnTo={() => menuButton(button.current)} />}
  </>;
}

function BoardSizeDialog({ language, close, returnTo }: { language: LanguagePreference; close: () => void; returnTo: () => HTMLElement | null | undefined }) {
  const t = boardSizeText(language);
  const dialog = useModalDialog(returnTo);
  return createPortal(<dialog ref={dialog} className="board-size-dialog" aria-label={t('title')}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div><BoardSizeSettings language={language} />
      <button type="button" className="primary-button" onClick={close}>{t('done')}</button></div>
  </dialog>, document.body);
}
