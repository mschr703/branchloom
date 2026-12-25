import { useEffect, useState } from 'react';
import { MessageSquareText, Mic, SendHorizontal } from 'lucide-react';
import { languageLocale, type LanguagePreference } from '../language';
import { dictationChats } from '../dictation-chat';
import { comboParts, fill, shortcutText, shortcutTitle } from '../shortcut-language';
import { useShortcuts } from '../shortcuts';
import { voiceText } from '../voice-language';
import { saveVoiceSettings, VOICE_TAILS, voiceSettings } from '../voice-settings';
import { DictationLanguageSettings } from './DictationLanguageSettings';
import { SettingIcon } from './SettingRows';
import { ShortcutEditor } from './ShortcutSettings';
import { SpeechModelSettings } from './SpeechModelSettings';
import './shortcut-settings.css';
import './voice-input-settings.css';

type Microphone = { id: string; name: string };
/** Windows lists the preferred device a second and third time under these names. */
const aliases = ['', 'default', 'communications'];

/** Reads the names only. The microphone itself stays off. */
function useMicrophones(): Microphone[] {
  const [found, setFound] = useState<Microphone[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices as MediaDevices | undefined;
    if (!media?.enumerateDevices) return;
    let live = true;
    const read = () => void media.enumerateDevices().then(devices => {
      if (live) setFound(devices.filter(device => device.kind === 'audioinput' && !aliases.includes(device.deviceId)).map(device => ({ id: device.deviceId, name: device.label })));
    }, () => undefined);
    read();
    media.addEventListener('devicechange', read);
    return () => { live = false; media.removeEventListener('devicechange', read); };
  }, []);
  return found;
}

export function VoiceInputSettings({ language }: { language: LanguagePreference }) {
  const t = voiceText(language), s = shortcutText(language);
  const keys = useShortcuts().dictate;
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [{ tail, microphone, detect, send }, setSettings] = useState(voiceSettings);
  const microphones = useMicrophones();
  const save = (change: Parameters<typeof saveVoiceSettings>[0]) => { saveVoiceSettings(change); setSettings(voiceSettings()); };
  const title = shortcutTitle('dictate', language);
  const seconds = (ms: number) => ms ? new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit: 'second', unitDisplay: 'long' }).format(ms / 1000) : t.tailNone;

  return <>
    <SpeechModelSettings language={language} />
    <div className="shortcut-settings voice-key" role="group" aria-labelledby="voice-key-heading">
      <SettingIcon icon={Mic} />
      <h4 id="voice-key-heading">{t.key}</h4>
      <p>{t.keyHint}</p>
      <div className="shortcut-row" data-open={editing || undefined}>
        <span className="shortcut-name">{title}</span>
        <span className="shortcut-keys">{keys.length ? keys.map(combo => <kbd key={combo}>{comboParts(combo, language).join(' ')}</kbd>) : <span className="shortcut-unset">{s.unset}</span>}</span>
        <button type="button" className="text-button" aria-expanded={editing} aria-label={(editing ? s.close : s.change) + ': ' + title}
          onClick={() => { setEditing(!editing); setNotice(''); }}>{editing ? s.close : s.change}</button>
        {editing && <ShortcutEditor id="dictate" keys={keys} language={language} onSaved={setNotice} />}
      </div>
      <p role="status">{notice}</p>
      <div className="voice-settings">
        <label>{t.microphone}<select name="microphone" value={microphone} onChange={event => save({ microphone: event.target.value })}>
          <option value="">{t.microphoneSystem}</option>
          {microphones.map(({ id, name }, index) => <option key={id} value={id}>{name || fill(t.microphoneNumber, { number: String(index + 1) })}</option>)}
          {microphone && !microphones.some(({ id }) => id === microphone) && <option value={microphone}>{t.microphoneGone}</option>}
        </select></label>
        <label>{t.tail}<select name="tail" value={tail} onChange={event => save({ tail: Number(event.target.value) })}>
          {VOICE_TAILS.map(ms => <option key={ms} value={ms}>{seconds(ms)}</option>)}
        </select><small>{t.tailHint}</small></label>
      </div>
    </div>
    <div className="voice-language">
      <DictationLanguageSettings language={language} />
      <div className="voice-detect">
        <label><input type="checkbox" name="detect-language" checked={detect} aria-describedby="voice-detect-hint" onChange={event => save({ detect: event.target.checked })} />{t.detect}</label>
        <p id="voice-detect-hint">{t.detectHint}</p>
      </div>
    </div>
    <fieldset className="voice-send" aria-describedby="voice-send-hint">
      <SettingIcon icon={SendHorizontal} />
      <legend>{t.send}</legend>
      <p id="voice-send-hint">{t.sendHint}</p>
      {dictationChats.map(chat => <label key={chat}><input type="checkbox" name="dictation-send" value={chat} checked={send.includes(chat)}
        onChange={event => save({ send: event.target.checked ? [...send, chat] : send.filter(item => item !== chat) })} />{chat === 'team' ? t.sendTeam : t.sendPrivate}</label>)}
    </fieldset>
    <div className="voice-settings voice-try">
      <SettingIcon icon={MessageSquareText} />
      <label htmlFor="voice-try">{t.tryOut}<small>{t.tryHint}</small></label>
      <textarea id="voice-try" rows={3} placeholder={keys.length ? undefined : t.tryNoKey} />
    </div>
  </>;
}
