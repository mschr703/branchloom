import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { SetupHint, SetupHintKind } from '../../shared/setup-hints';
import type { LanguagePreference } from '../language';
import type { SetupHintState } from '../use-setup-hint';
import { setupHintPhrases } from './setup-hint-language';
import './setup-hint.css';

type Speak = ReturnType<typeof setupHintPhrases.speak>;

function wording(t: Speak, { kind, proof }: SetupHint): { title: string; text: string; action: string } {
  if (kind === 'signin') return { title: t('Claude Code ist nicht angemeldet'), action: t('Agenten öffnen'),
    text: t('Der letzte Agent konnte deshalb nicht arbeiten. Unter „Agenten“ steht, wie du dich anmeldest.') };
  if (kind === 'repository') return { title: t('Dein Projektordner hat kein gemeinsames Repository'), action: t('Team öffnen'),
    text: t('Was du übernimmst, kommt so nicht bei deinem Team an. Veröffentliche den Ordner zum Beispiel mit GitHub Desktop.') };
  if (kind === 'commands') return { title: t('Claude Code testet hier noch nichts selbst'), action: t('Zur Einstellung'),
    text: t('In Teamprojekten erlaubst du Befehle auf deinem Computer selbst. Bis dahin ändert dein Agent nur Dateien.') };
  const why = proof?.source === 'cards' ? t('{0} Karten nennen Roblox.', proof.count) : proof?.source === 'name' ? t('Der Projektname nennt Roblox.') : t('In deinem Projektordner liegt ein Roblox-Spiel.');
  return { title: t('Roblox Studio ist hier noch nicht verbunden'), action: t('Zur Einstellung'),
    text: `${why} ${t('Ohne Studio ändern Agenten nur Dateien und können das Spiel nicht selbst testen.')}` };
}

/** The manager points out a setting. It appears once in the corner and then waits in the chat. The person opens the setting, nothing changes by itself. */
export function SetupHintNotice({ place, setup, hidden = false, language, shared, onOpen }: {
  place: 'corner' | 'chat'; setup: SetupHintState; hidden?: boolean; language: LanguagePreference;
  /** Others work in this project too, but the setting belongs to this device. */
  shared: boolean; onOpen: (kind: SetupHintKind) => void;
}) {
  const t = setupHintPhrases.speak(language);
  const { hint } = setup, visible = !!hint && !hidden && (place === 'chat' || setup.appears);
  useEffect(() => { if (visible) setup.shown(place); }, [visible, hint?.kind]);
  if (!hint || !visible) return null;
  const { title, text, action } = wording(t, hint), dismiss = t('Nicht mehr hinweisen');
  return <aside className="setup-hint" data-place={place} role="status">
    <div>
      {place === 'corner' && <span className="setup-hint-from">Branchloom Manager</span>}
      <strong>{title}</strong>
      <p>{text}{shared && ` ${t('Nur du siehst das.')}`}</p>
      <button type="button" className="secondary-button small" onClick={() => { setup.close(); onOpen(hint.kind); }}>{action}</button>
    </div>
    <button type="button" className="setup-hint-dismiss icon-button" aria-label={dismiss} title={dismiss} onClick={setup.dismiss}><X size={16} aria-hidden /></button>
  </aside>;
}
