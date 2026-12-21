import { useState } from 'react';
import type { DeviceManagerSettings } from '../../shared/device-manager';
import { validDelegation, type ManagerDelegation } from '../../shared/manager-delegation';
import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  heading: line('Automatische Fachfragen', 'Automatic consultations', 'Consultations automatiques', '自动咨询', 'Автоматические консультации'),
  off: line('Manuell', 'Manual', 'Manuel', '手动', 'Вручную'),
  scope: line('Nur für dieses Projekt auf diesem Gerät. Die Freigabe erlaubt Rückfragen nach Bestätigung der Vorschau oder des Zeitfensters.',
    'Only for this project on this device. Allow consultations after you confirm a preview or a time window.',
    'Pour ce projet sur cet appareil. Autorisez les consultations après confirmation de l’aperçu ou du créneau.',
    '仅适用于本设备上的此项目。在确认预览或时间段后允许咨询。', 'Только для этого проекта на этом устройстве. Запросы разрешены после подтверждения предпросмотра или периода.'),
  question: line('Bei einer Managerfrage', 'When asking the manager', 'Question au gestionnaire', '向管理器提问时', 'При вопросе менеджеру'),
  handoff: line('Nach Übergabe in Review', 'After handoff to review', 'Après transfert en révision', '移交审核后', 'После передачи на проверку'),
  calls: line('Fachaufrufe je 24 Stunden', 'Specialist calls per 24 hours', 'Appels par 24 heures', '每 24 小时的专家调用次数', 'Вызовы за 24 часа'),
  seconds: line('Sekunden pro Anfrage', 'Seconds per request', 'Secondes par demande', '每次请求的秒数', 'Секунд на запрос'),
  repeats: line('Weitere Prüfungen je Karte und Rolle in 24 Stunden', 'Repeat reviews per card and role in 24 hours',
    'Revues supplémentaires par carte et rôle sur 24 heures', '每张卡片每种角色 24 小时内的额外审核次数', 'Повторные проверки одной роли по карточке за 24 часа'),
  cost: line('Die Preise sind unbekannt. Für ein festes Geldlimit lass die automatische Beratung aus.',
    'Prices are unknown. Keep consultations manual if you need a spending limit.',
    'Les tarifs sont inconnus. Pour un plafond de dépenses, restez en mode manuel.',
    '价格未知。如需限制费用，请使用手动模式。', 'Цены неизвестны. Для ограничения расходов оставьте ручной режим.'),
  save: line('Für dieses Projekt erlauben', 'Allow for this project', 'Autoriser pour ce projet', '允许此项目使用', 'Разрешить для проекта'),
  remove: line('Auf manuell umstellen', 'Switch to manual', 'Passer en mode manuel', '切换到手动', 'Перейти на ручной режим'),
  answered: line('Antwort erhalten', 'Answered', 'Réponse reçue', '已收到回答', 'Получен ответ'),
  started: line('Gestartet, Ende offen', 'Started, outcome unknown', 'Démarré, résultat inconnu', '已开始，结果未知', 'Начато, результат неизвестен'),
  stopped: line('Gestoppt', 'Stopped', 'Arrêté', '已停止', 'Остановлено'),
  failed: line('Fehlgeschlagen', 'Failed', 'Échec', '失败', 'Ошибка'),
  unknown: line('Stopp unbestätigt', 'Stop unconfirmed', 'Arrêt non confirmé', '停止未确认', 'Остановка не подтверждена'),
};

const initial: ManagerDelegation = { roles: [], actions: [], seconds: 60, calls: 1, repeats: 0 };
function toggle<T>(values: T[], item: T) {
  return values.includes(item) ? values.filter(value => value !== item) : [...values, item];
}

export function ManagerDelegationControls({ settings, disabled, save }: {
  settings: DeviceManagerSettings; disabled: boolean; save: (policy: ManagerDelegation | null) => void;
}) {
  const language = useUiLanguage();
  const t = (id: keyof typeof copy) => copy[id][language];
  const manager = teamManagerText[language];
  const { delegation } = settings;
  const active = delegation?.policy;
  const [draft, setDraft] = useState(active ?? initial);
  const [open, setOpen] = useState(false);
  const roleName = (role: ManagerDelegation['roles'][number]) => role === 'design' ? manager.designReview : manager.securityReview;
  return <div className="manager-delegation">
    <button type="button" className="text-button" disabled={disabled} aria-expanded={open} onClick={() => setOpen(!open)}>
      {t('heading')} · {active ? (delegation?.used ?? 0) + '/' + active.calls + ' · ' + active.seconds + ' s' : t('off')}
    </button>
    {open && <fieldset className="manager-review-choices" disabled={disabled}>
      <legend>{t('heading')}</legend>
      <p>{t('scope')}</p>
      {(['design', 'disclosure'] as const).map(role => <label key={role}>
        <input type="checkbox" checked={draft.roles.includes(role)}
          onChange={() => setDraft({ ...draft, roles: toggle(draft.roles, role) })} />{roleName(role)}
      </label>)}
      {(['question', 'handoff'] as const).map(action => <label key={action}>
        <input type="checkbox" checked={draft.actions.includes(action)}
          onChange={() => setDraft({ ...draft, actions: toggle(draft.actions, action) })} />{t(action)}
      </label>)}
      {(['calls', 'seconds', 'repeats'] as const).map(field => <label key={field}>
        <select value={draft[field]} onChange={event => setDraft({ ...draft, [field]: Number(event.currentTarget.value) })}>
          {(field === 'calls' ? [1, 2, 3, 4, 5] : field === 'seconds' ? [15, 30, 60, 90, 180] : [0, 1, 2])
            .map(value => <option key={value} value={value}>{value}</option>)}
        </select>{t(field)}
      </label>)}
      <p>{t('cost')}</p>
      <div className="device-manager-actions">
        <button type="button" className="secondary-button small" disabled={!validDelegation(draft) || JSON.stringify(active) === JSON.stringify(draft)}
          onClick={() => save(draft)}>{t('save')}</button>
        {active && <button type="button" className="text-button" onClick={() => save(null)}>{t('remove')}</button>}
      </div>
      {delegation?.recent.map((row, i) => <p key={i}>
        <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleTimeString()}</time>
        {' · '}{roleName(row.role)} · {t(row.action)} · {t(row.status)}
      </p>)}
    </fieldset>}
  </div>;
}
