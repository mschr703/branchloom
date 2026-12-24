import type { DeviceManagerPreview } from '../../shared/device-manager';
import type { DeviceManagerDescription } from '../../shared/device-manager-cli';
import { managerDescriptionsText } from './manager-descriptions-language';

const states = {
  complete: 'Ganzer Text', excerpt: 'Ausschnitte zur Frage', empty: 'Ohne Beschreibung', withheld: 'Zurückgehalten, enthält vermutlich Zugangsdaten',
} as const satisfies Record<DeviceManagerDescription['state'], keyof typeof managerDescriptionsText.book>;

export function DescriptionChoice({ checked, disabled, shareable, onChange }: { checked: boolean; disabled: boolean;
  /** The answer can go to the team, readable only for those who may open descriptions. */ shareable: boolean; onChange: (checked: boolean) => void }) {
  const t = managerDescriptionsText.useText();
  return <div className="manager-description-choice">
    <label><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.currentTarget.checked)} />{t('Kartenbeschreibungen mitgeben')}</label>
    <p>{t(shareable ? 'Du siehst jeden Text vor dem Senden. Geht einer mit, können die Antwort im Team nur Mitglieder lesen, die Agenten starten dürfen.'
      : 'Du siehst jeden Text vor dem Senden. Geht einer mit, bleibt die Antwort bei dir.')}</p>
  </div>;
}

/** Every text that goes along, in full. Whoever sends it has to be able to read it first. */
export function SuppliedDescriptions({ preview: { cards, descriptions, descriptionsUnavailable } }: { preview: DeviceManagerPreview }) {
  const t = managerDescriptionsText.useText();
  if (!descriptions) return descriptionsUnavailable ? <div className="manager-descriptions">
    <p role="status">{t('Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.')}</p></div> : null;
  return <div className="manager-descriptions">
    {descriptions.length ? <>
      <strong>{t('Beschreibungen für den Agenten')} · {descriptions.length}</strong>
      <ol tabIndex={0} aria-label={t('Beschreibungen für den Agenten')}>
        {descriptions.map(({ number, state, text }) => <li key={number}>
          <span>#{number}</span><bdi>{cards.find(card => card.number === number)?.title}</bdi>
          <span>{t(states[state])}</span>
          {text && <p><bdi>{text}</bdi></p>}
        </li>)}
      </ol>
    </> : <p role="status">{t('Zu deiner Frage passt keine Beschreibung.')}</p>}
  </div>;
}
