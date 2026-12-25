import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { hasUnseenNews } from '../../shared/release-news';
import type { LanguagePreference } from '../language';
import { themeColorScheme, useTheme } from '../theme';
import { notes } from '../whats-new/notes';
import { newsPicture } from '../whats-new/pictures';
import { whatsNewText } from './whats-new-language';
import './whats-new.css';

/** What a release brings, one picture at a time. Everything in here is part of the app, nothing is asked or loaded. */
function WhatsNewWindow({ version, language, onClose }: { version: string; language: LanguagePreference; onClose: () => void }) {
  const t = whatsNewText(language), id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(0);
  const [theme] = useTheme();
  const { items } = notes;
  // Closed before it leaves the page, so the focus goes back to where it was.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Nobody asked for the window after an update, so nothing in it is marked before somebody uses the keyboard.
    element.focus();
    return () => element.close();
  }, []);

  function move(event: KeyboardEvent<HTMLElement>) {
    const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (shown + 1) % items.length
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (shown - 1 + items.length) % items.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setShown(next);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return createPortal(<dialog ref={dialog} className="whats-new" tabIndex={-1} aria-labelledby={`${id}-title`} aria-describedby={`${id}-about`}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id={`${id}-title`}>Branchloom {version}</h2>
      <p id={`${id}-about`}>{notes.version === version ? t('now') : t('since').replace('{version}', notes.version)}</p>
    </header>
    <div className="whats-new-list" role="tablist" aria-orientation="vertical" aria-labelledby={`${id}-title`} onKeyDown={move}>
      {items.map((item, index) => <button key={item.id} type="button" role="tab" id={`${id}-tab-${index}`} aria-controls={`${id}-panel`}
        aria-selected={index === shown} tabIndex={index === shown ? 0 : -1} onClick={() => setShown(index)}>{item.title[language]}</button>)}
    </div>
    <div className="whats-new-item" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${shown}`}>
      {/* All of them lie on one place, so changing between them neither flickers nor moves anything. */}
      <div className="whats-new-pictures">
        {items.map((item, index) => <img key={item.id} src={newsPicture(item.id, language, themeColorScheme(theme))} alt="" data-shown={index === shown} />)}
      </div>
      <div className="whats-new-texts">
        {items.map((item, index) => <p key={item.id} aria-hidden={index !== shown} data-shown={index === shown}>{item.text[language]}</p>)}
      </div>
    </div>
    <button type="button" className="primary-button whats-new-close" onClick={onClose}>{t('close')}</button>
  </dialog>, document.body);
}

export function WhatsNewButton({ version, language }: { version: string; language: LanguagePreference }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="text-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{whatsNewText(language)('open')}</button>
    {open && <WhatsNewWindow version={version} language={language} onClose={() => setOpen(false)} />}</>;
}

/** The version stands beside the name of the app. After an update it opens once by itself. */
export function AppVersion({ language }: { language: LanguagePreference }) {
  const [version, setVersion] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    void window.studio?.releaseNews?.().then(state => {
      if (!active) return;
      setVersion(state.version);
      if (hasUnseenNews(notes.version, state)) setOpen(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  // Only closing it counts. Whoever ends the app before that sees it again at the next start.
  const close = () => { setOpen(false); void window.studio.releaseNewsSeen().catch(() => undefined); };

  if (!version) return null;
  const label = whatsNewText(language)('open');
  return <><button type="button" className="app-version" aria-haspopup="dialog" title={label} aria-label={`Version ${version}, ${label}`} onClick={() => setOpen(true)}>{version}</button>
    {open && <WhatsNewWindow version={version} language={language} onClose={close} />}</>;
}
